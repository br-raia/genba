/**
 * The HTTP server: the API under `/api`, one stream of changes, and the
 * built pages. On one machine it listens on that machine only. On a server
 * it listens where it is told, and every request but the sign-in needs a
 * person who signed in with Sensei. Either way every request is checked
 * (see `safety.ts`) before anything else looks at it.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import type { ApiError, StreamEvent } from "../shared/api.js";
import type { Engine } from "../engine/engine.js";
import { explain, Refusal } from "../refusal.js";
import type { PersonLevel } from "../shared/team.js";
import { DEMO_SENSEI } from "../team/config.js";
import { safeNext, SESSION_FOR_MS, SignInRefusal, type Seat, type Team } from "../team/team.js";
import { RateLimit } from "./limit.js";
import { ROUTES, STREAM_LEVEL, type Method } from "./routes.js";
import {
  bindProblem,
  cameInClear,
  checkHost,
  checkPublicHost,
  checkRead,
  checkServerRead,
  checkServerWrite,
  checkWrite,
  clientOf,
  cookie,
  cookieNames,
  cookiesOf,
  HSTS,
  LOOPBACK,
  newToken,
  SAFE_HEADERS,
  tokenOf,
} from "./safety.js";

export interface ServerOptions {
  /** Where the built pages are. */
  webDir: string;
  /** Where the documents a page links to are: `telemetry.md`. Left out: none is served. */
  docsDir?: string;
  /** Told when Genba had a problem of its own, with where and what kind. Never with a request's text. */
  onProblem?: (where: string, kind: string) => void;
  /**
   * For the demo of a server: answers the pages of the made-up Sensei,
   * which the demo keeps under Genba's own address. Null: not one of them.
   */
  demoSensei?: (method: string, path: string, query: URLSearchParams) => { status: number; html?: string; location?: string } | null;
}

/** The largest body a write may come with. */
const BODY_MOST = 1_000_000;
/** How many pages may listen for changes at once. */
const STREAMS_MOST = 16;
/** On a server: how many in all, and how many of one person. */
export const SERVER_STREAMS_MOST = 400;
export const STREAMS_EACH = 4;
/** On a server: how long a request's headers, and the whole of it, may take to arrive. */
export const HEADERS_TIMEOUT_MS = 10_000;
export const REQUEST_TIMEOUT_MS = 30_000;
/** On a server: how many sign-ins and callbacks a minute, from one address and from all. */
export const SIGN_INS_EACH = 20;
export const SIGN_INS_ALL = 300;
const HEARTBEAT_MS = 25_000;
/** How many ports after the first are tried when the first is taken. */
const PORTS_TRIED = 20;

const WRITES: readonly string[] = ["POST", "PUT", "PATCH", "DELETE"];
/** How long the browser keeps the session cookie: as long as the session lasts. */
const SESSION_SECONDS = SESSION_FOR_MS / 1000;

const signedOut = (): Refusal => new Refusal("signed_out", "Sign in to use this Genba.", 401);

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
};

/** The documents a page may link to, by their address. Nothing else under `docs/` is served. */
const DOCS: Record<string, string> = { "/docs/telemetry.md": "telemetry.md" };

function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((done, fail) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      // Too much is read to its end and thrown away, so the sender hears why. Far too much is cut off.
      if (size > BODY_MOST * 8) request.destroy();
      else if (size <= BODY_MOST) chunks.push(chunk);
    });
    request.on("error", () => fail(new Refusal("bad_request", "The request did not arrive whole. Try again.")));
    request.on("close", () => fail(new Refusal("bad_request", "The request did not arrive whole. Try again.")));
    request.on("end", () => {
      if (size > BODY_MOST) return fail(new Refusal("too_large", "That is more than Genba takes at once.", 413));
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) return done({});
      try {
        const value: unknown = JSON.parse(text);
        if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
        done(value as Record<string, unknown>);
      } catch {
        fail(new Refusal("not_json", "Send a JSON object.", 400));
      }
    });
  });
}

export class GenbaServer {
  readonly token = newToken();
  readonly #engine: Engine;
  readonly #options: ServerOptions;
  readonly #server: Server;
  /** Each open stream, and on a server the person it is of. */
  readonly #streams = new Map<ServerResponse, string | null>();
  readonly #team: Team | null;
  readonly #signIns: RateLimit;
  #address = "";

  constructor(engine: Engine, options: ServerOptions) {
    this.#engine = engine;
    this.#options = options;
    this.#team = engine.ctx.team;
    this.#signIns = new RateLimit(SIGN_INS_EACH, SIGN_INS_ALL, () => engine.ctx.now().getTime());
    this.#server = createServer((request, response) => void this.#handle(request, response));
    if (this.#team) {
      // A request that dribbles in is closed, so a slow sender cannot hold the server.
      this.#server.headersTimeout = HEADERS_TIMEOUT_MS;
      this.#server.requestTimeout = REQUEST_TIMEOUT_MS;
      // A person who is signed out has their open pages closed.
      this.#team.onGone = (person) => {
        for (const [stream, of] of this.#streams) if (of === person) stream.end();
      };
    }
  }

  /** `http://127.0.0.1:<port>`, once it listens. On a server: where it listens, which is not the address people type. */
  get address(): string {
    return this.#address;
  }

  /** How long a request's headers, and the whole of it, may take to arrive. On a server both are short. */
  get timeouts(): { headers_ms: number; request_ms: number } {
    return { headers_ms: this.#server.headersTimeout, request_ms: this.#server.requestTimeout };
  }

  /** How many pages listen for changes now. */
  get streams(): number {
    return this.#streams.size;
  }

  /**
   * Listens on 127.0.0.1. With `fixed`, only on the port given; otherwise
   * on the next free port when the first is taken.
   */
  async listen(port: number, fixed = false, host: string = LOOPBACK): Promise<string> {
    // Only a server, where people sign in, may listen anywhere but on this machine.
    const problem = this.#team ? null : bindProblem(host);
    if (problem) throw new Refusal("wrong_bind", problem);
    const where = this.#team ? host : LOOPBACK;
    for (let tried = port; ; tried++) {
      try {
        await new Promise<void>((done, fail) => {
          this.#server.once("error", fail);
          this.#server.listen(tried, where, () => {
            this.#server.off("error", fail);
            done();
          });
        });
        break;
      } catch (thrown) {
        const taken = (thrown as NodeJS.ErrnoException).code === "EADDRINUSE";
        if (taken && fixed) throw new Refusal("port_taken", `Port ${port} is taken. Give another with --port, or leave it out and Genba finds one.`, 409);
        if (!taken || tried - port >= PORTS_TRIED || port === 0) {
          throw new Refusal("no_port", `Genba could not listen on port ${tried}. Give another with --port.`, 409);
        }
      }
    }
    const bound = this.#server.address();
    this.#address = `http://${where.includes(":") ? `[${where}]` : where}:${typeof bound === "object" && bound ? bound.port : port}`;
    return this.#address;
  }

  close(): Promise<void> {
    for (const stream of this.#streams.keys()) stream.end();
    this.#streams.clear();
    return new Promise((done) => {
      this.#server.close(() => done());
      this.#server.closeAllConnections();
    });
  }

  // ---------------------------------------------------------------- one request

  async #handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    for (const [name, value] of Object.entries(SAFE_HEADERS)) response.setHeader(name, value);
    const method = request.method ?? "GET";
    // Where a problem of Genba's own happened: the route, never the request's own text.
    const at = { where: method };
    const team = this.#team;
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      // Asked by whatever keeps the server running, by any name. It says that Genba answers, and nothing of the account.
      if (team && url.pathname === "/healthz" && (method === "GET" || method === "HEAD")) {
        response.setHeader("cache-control", "no-store");
        return this.#json(response, 200, { ok: true });
      }
      if (!team) {
        checkHost(request);
      } else {
        checkPublicHost(request, team.config);
        if (team.config.https) response.setHeader("strict-transport-security", HSTS);
        if (team.config.https && cameInClear(request, team.config.behindProxy)) {
          // The proxy says the request came to it without TLS: a page is sent to the same place over https, and nothing else is answered.
          if (method !== "GET" && method !== "HEAD") throw new Refusal("not_https", "Genba answers over https only.", 400);
          response.writeHead(308, { location: `${team.config.url}${url.pathname}${url.search}`, "content-length": 0 });
          return void response.end();
        }
      }
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        response.setHeader("cache-control", "no-store");
        if (this.#engine.ctx.demo) response.setHeader("x-genba-demo", "1");
        await this.#api(request, response, method, url, at);
      } else if (team && url.pathname.startsWith("/auth/")) {
        response.setHeader("cache-control", "no-store");
        await this.#auth(request, response, method, url, team, at);
      } else if (team && this.#options.demoSensei && url.pathname.startsWith(`${DEMO_SENSEI}/`)) {
        this.#demoSensei(response, method, url);
      } else {
        this.#page(response, method, url.pathname);
      }
    } catch (thrown) {
      const { code, sentence, status, problems, said } = explain(thrown);
      if (code === "genba_problem") this.#options.onProblem?.(at.where, thrown instanceof Error ? thrown.name : "unknown");
      const body: ApiError = { error: { code, sentence, ...(problems ? { problems } : {}), ...(said ? { said } : {}) } };
      this.#json(response, status, body);
    }
  }

  #json(response: ServerResponse, status: number, body: unknown): void {
    if (response.headersSent) return void response.end();
    const text = JSON.stringify(body);
    response.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text) });
    response.end(text);
  }

  // ---------------------------------------------------------------- signing in, on a server

  /**
   * The two addresses of the sign-in. Neither is part of the API: a browser
   * is sent to them and away again. Whatever goes wrong, the person lands
   * on the sign-in page with a code in the address, and the page reads the
   * sentence for that code from Genba. Nothing Sensei sent is passed on.
   */
  async #auth(request: IncomingMessage, response: ServerResponse, method: string, url: URL, team: Team, at: { where: string }): Promise<void> {
    if (method !== "GET") throw new Refusal("not_allowed", "Genba does not answer that kind of request.", 405);
    const names = cookieNames(team.config);
    const away = (location: string, cookies: string[]): void => {
      response.writeHead(302, { location, "content-length": 0, ...(cookies.length > 0 ? { "set-cookie": cookies } : {}) });
      response.end();
    };
    // `next`: the page the person was going to. The sign-in page is shown there, so signing in again goes on to it.
    const refused = (thrown: unknown, cookies: string[], next = "/"): void => {
      const { code } = explain(thrown);
      if (code === "genba_problem") this.#options.onProblem?.(at.where, thrown instanceof Error ? thrown.name : "unknown");
      this.#engine.ctx.telemetry.record("team.sign_in_refused", {}, { code });
      const to = new URL(next, "http://genba.invalid");
      to.searchParams.set("sign_in", code);
      // A sentence that names a project is sealed for this person, and goes with the code. The page shows neither as it came.
      if (thrown instanceof SignInRefusal) to.searchParams.set("note", thrown.note);
      away(`${to.pathname}${to.search}${to.hash}`, cookies);
    };
    const forget = cookie(names.flow, "", 0, team.config);
    if (url.pathname !== "/auth/sign-in" && url.pathname !== "/auth/callback") throw new Refusal("not_found", "Genba has nothing at that address.", 404);
    at.where = `GET ${url.pathname}`;
    if (!this.#signIns.take(clientOf(request, team.config.behindProxy))) {
      return refused(new Refusal("sign_in_too_often", "Too many sign-ins came from here. Wait a minute, then sign in again.", 429), []);
    }
    if (url.pathname === "/auth/sign-in") {
      // Someone signed in already goes where they were going: a second tab, or the button pressed twice, asks Sensei nothing.
      if (team.seatOf(cookiesOf(request).get(names.session) ?? null)) return away(safeNext(url.searchParams.get("next")), []);
      try {
        const { location, flow } = await team.begin(url.searchParams.get("next"));
        away(location, [cookie(names.flow, flow, 600, team.config)]);
      } catch (thrown) {
        refused(thrown, [forget], safeNext(url.searchParams.get("next")));
      }
      return;
    }
    const flow = cookiesOf(request).get(names.flow) ?? null;
    try {
      // The cookie is taken away with the answer it was for: the same address a second time finds none.
      const { session, next } = await team.finish(url.searchParams, flow);
      away(next, [forget, cookie(names.session, session, SESSION_SECONDS, team.config)]);
    } catch (thrown) {
      // An answer for another sign-in leaves the cookie: a second tab began after this one, and its own answer is still to come.
      if (explain(thrown).code === "sign_in_other") return refused(thrown, []);
      refused(thrown, [forget], team.nextOf(flow));
    }
  }

  /** The made-up Sensei's own pages, in the demo of a server. */
  #demoSensei(response: ServerResponse, method: string, url: URL): void {
    const answer = method === "GET" ? this.#options.demoSensei?.(method, url.pathname.slice(DEMO_SENSEI.length), url.searchParams) : null;
    if (!answer) throw new Refusal("not_found", "Genba has nothing at that address.", 404);
    if (answer.location) {
      response.writeHead(answer.status, { location: answer.location, "content-length": 0, "cache-control": "no-store" });
      return void response.end();
    }
    const html = answer.html ?? "";
    response.writeHead(answer.status, { "content-type": "text/html; charset=utf-8", "content-length": Buffer.byteLength(html), "cache-control": "no-store" });
    response.end(html);
  }

  /**
   * What the sign-in page says to someone who is not signed in: that this
   * Sensei has sign-in off, why their last sign-in was refused (by the code
   * in the address they landed on), or why the one before it ended.
   */
  async #nobody(request: IncomingMessage, team: Team, query: URLSearchParams): Promise<{ problem: string | null; off: string | null }> {
    const off = (await team.signInOff()) ? team.offSentence : null;
    const code = query.get("sign_in");
    const refused = code && code !== "sign_in_off" ? team.sentenceOf(code, query.get("note")) : null;
    return { problem: refused ?? team.endedSentence(cookiesOf(request).get(cookieNames(team.config).session) ?? null), off };
  }

  /** On a server: the person a request is from. Null: nobody is signed in on it. */
  #seat(request: IncomingMessage, team: Team, needs: PersonLevel): Promise<Seat | null> {
    return team.seat(cookiesOf(request).get(cookieNames(team.config).session) ?? null, needs);
  }

  async #api(request: IncomingMessage, response: ServerResponse, method: string, url: URL, at: { where: string }): Promise<void> {
    const write = WRITES.includes(method);
    const team = this.#team;
    if (!write && method !== "GET") throw new Refusal("not_allowed", "Genba does not answer that kind of request.", 405);
    if (team) {
      if (write) checkServerWrite(request, team.config);
      else checkServerRead(request, team.config);
    } else if (write) checkWrite(request, this.token);
    else checkRead(request);

    if (url.pathname === "/api/events") {
      at.where = "GET /api/events";
      if (!team) return this.#stream(request, response, null);
      const seat = await this.#seat(request, team, STREAM_LEVEL);
      if (!seat) throw signedOut();
      return this.#stream(request, response, seat);
    }
    const matching = ROUTES.filter((route) => route.pattern.test(url.pathname));
    const route = matching.find((one) => one.method === (method as Method));
    if (!route) {
      if (matching.length > 0) throw new Refusal("not_allowed", "Genba does not answer that kind of request there.", 405);
      throw new Refusal("not_found", "Genba has nothing at that address.", 404);
    }
    at.where = `${route.method} ${route.path}`;
    let params: string[];
    try {
      params = (route.pattern.exec(url.pathname) ?? []).slice(1).map(decodeURIComponent);
    } catch {
      throw new Refusal("not_found", "Genba has nothing at that address.", 404);
    }
    if (!team) {
      const body = write ? await readBody(request) : {};
      const answer = await route.handler({ engine: this.#engine, params, query: url.searchParams, body, address: this.#address, token: this.token, seat: null });
      return this.#json(response, 200, answer);
    }

    // On a server. Who asks is found first, then what they may do, and only then is the request's body read.
    if (route.level === "local") {
      throw new Refusal("not_on_a_server", "A Genba on a server takes its key from SENSEI_API_KEY when it starts, not from a page.", 404);
    }
    const seat = await this.#seat(request, team, route.level === "open" ? "see" : route.level);
    if (route.level !== "open") {
      if (!seat) throw signedOut();
      // A write carries the token of the person's own session, which only a page Genba gave that session can know.
      if (write && !team.sealer.tokenFits(seat.session, tokenOf(request))) {
        throw new Refusal("no_token", "This page is from an earlier sign-in. Load it again.", 403);
      }
      team.must(seat, route.level);
    }
    const body = write ? await readBody(request) : {};
    const nobody = !seat && route.path === "/api/session" ? await this.#nobody(request, team, url.searchParams) : undefined;
    const call = { engine: this.#engine, params, query: url.searchParams, body, address: team.config.url, token: "", seat, nobody };
    // What the views say as "you" is the person this request is from, and nobody else for as long as it runs.
    const answer = await (seat ? this.#engine.ctx.viewer.run({ id: seat.id, name: seat.name, role: seat.role, level: seat.level, lowered: seat.lowered }, () => route.handler(call)) : route.handler(call));
    // A person who signed out takes no cookie with them.
    if (route.path === "/api/session/sign-out") response.setHeader("set-cookie", cookie(cookieNames(team.config).session, "", 0, team.config));
    this.#json(response, 200, answer);
  }

  /** The one stream: tells a page which things changed, so it reads those again. */
  #stream(request: IncomingMessage, response: ServerResponse, seat: Seat | null): void {
    const own = seat ? [...this.#streams.values()].filter((person) => person === seat.id).length : 0;
    if (this.#streams.size >= (seat ? SERVER_STREAMS_MOST : STREAMS_MOST) || own >= STREAMS_EACH) {
      throw new Refusal("too_many_pages", "Too many Genba pages are open. Close one and load this page again.", 503);
    }
    const { ctx } = this.#engine;
    response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" });
    const send = (event: StreamEvent): void => void response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    send({ type: "hello", demo: ctx.demo, version: ctx.version });
    const stop = ctx.hub.listen(send);
    const team = this.#team;
    const cookieOf = seat && team ? (cookiesOf(request).get(cookieNames(team.config).session) ?? null) : null;
    const beat = setInterval(() => {
      // A session that ended meanwhile hears nothing more.
      if (seat && team && !team.seatOf(cookieOf)) return void response.end();
      response.write(": still here\n\n");
    }, HEARTBEAT_MS);
    beat.unref();
    this.#streams.set(response, seat?.id ?? null);
    request.on("close", () => {
      clearInterval(beat);
      stop();
      this.#streams.delete(response);
    });
    // A page is looking now, so Genba asks Sensei sooner.
    this.#engine.watcher.soon();
  }

  // ---------------------------------------------------------------- the pages

  #page(response: ServerResponse, method: string, pathname: string): void {
    if (method !== "GET" && method !== "HEAD") throw new Refusal("not_allowed", "Genba does not answer that kind of request.", 405);
    const root = resolve(this.#options.webDir);
    let path: string;
    try {
      path = decodeURIComponent(pathname);
    } catch {
      throw new Refusal("not_found", "Genba has nothing at that address.", 404);
    }
    const doc = this.#options.docsDir ? DOCS[path] : undefined;
    if (doc && this.#options.docsDir) {
      // The account of usage events, as text, so the page that shows the events can link to it.
      const text = resolve(this.#options.docsDir, doc);
      if (!existsSync(text) || !statSync(text).isFile()) throw new Refusal("not_found", "Genba has nothing at that address.", 404);
      response.writeHead(200, { "content-type": TYPES[".md"], "content-length": statSync(text).size, "cache-control": "no-cache" });
      if (method === "HEAD") return void response.end();
      return void createReadStream(text).pipe(response);
    }
    let file = resolve(root, `.${path}`);
    // Nothing outside the built pages is ever served.
    if (path.includes("\0") || (file !== root && !file.startsWith(root + sep))) {
      throw new Refusal("not_found", "Genba has nothing at that address.", 404);
    }
    const isFile = (name: string): boolean => existsSync(name) && statSync(name).isFile();
    if (!isFile(file)) {
      // An address of a page, not of a file: the pages find their own way from the first one.
      if (extname(path)) throw new Refusal("not_found", "Genba has nothing at that address.", 404);
      file = resolve(root, "index.html");
    }
    if (!isFile(file)) {
      const text = "Genba is running, but its pages are not built. Run: npm run build\n";
      response.writeHead(503, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      return void response.end(method === "HEAD" ? undefined : text);
    }
    const hashed = path.startsWith("/assets/");
    response.writeHead(200, {
      "content-type": TYPES[extname(file)] ?? "application/octet-stream",
      "content-length": statSync(file).size,
      "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
    });
    if (method === "HEAD") return void response.end();
    createReadStream(file).pipe(response);
  }
}
