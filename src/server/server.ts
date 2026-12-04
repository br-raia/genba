/**
 * The HTTP server: the API under `/api`, one stream of changes, and the
 * built pages. It listens on this machine only, and checks every request
 * (see `safety.ts`) before it does anything with it.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import type { ApiError, StreamEvent } from "../shared/api.js";
import type { Engine } from "../engine/engine.js";
import { explain, Refusal } from "../refusal.js";
import { ROUTES, type Method } from "./routes.js";
import { bindProblem, checkHost, checkRead, checkWrite, LOOPBACK, newToken, SAFE_HEADERS } from "./safety.js";

export interface ServerOptions {
  /** Where the built pages are. */
  webDir: string;
  /** Where the documents a page links to are: `telemetry.md`. Left out: none is served. */
  docsDir?: string;
  /** Told when Genba had a problem of its own, with where and what kind. Never with a request's text. */
  onProblem?: (where: string, kind: string) => void;
}

/** The largest body a write may come with. */
const BODY_MOST = 1_000_000;
/** How many pages may listen for changes at once. */
const STREAMS_MOST = 16;
const HEARTBEAT_MS = 25_000;
/** How many ports after the first are tried when the first is taken. */
const PORTS_TRIED = 20;

const WRITES: readonly string[] = ["POST", "PUT", "PATCH", "DELETE"];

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
  readonly #streams = new Set<ServerResponse>();
  #address = "";

  constructor(engine: Engine, options: ServerOptions) {
    this.#engine = engine;
    this.#options = options;
    this.#server = createServer((request, response) => void this.#handle(request, response));
  }

  /** `http://127.0.0.1:<port>`, once it listens. */
  get address(): string {
    return this.#address;
  }

  /**
   * Listens on 127.0.0.1. With `fixed`, only on the port given; otherwise
   * on the next free port when the first is taken.
   */
  async listen(port: number, fixed = false, host: string = LOOPBACK): Promise<string> {
    const problem = bindProblem(host);
    if (problem) throw new Refusal("wrong_bind", problem);
    for (let tried = port; ; tried++) {
      try {
        await new Promise<void>((done, fail) => {
          this.#server.once("error", fail);
          this.#server.listen(tried, LOOPBACK, () => {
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
    this.#address = `http://${LOOPBACK}:${typeof bound === "object" && bound ? bound.port : port}`;
    return this.#address;
  }

  close(): Promise<void> {
    for (const stream of this.#streams) stream.end();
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
    try {
      checkHost(request);
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
        response.setHeader("cache-control", "no-store");
        if (this.#engine.ctx.demo) response.setHeader("x-genba-demo", "1");
        await this.#api(request, response, method, url, at);
      } else {
        this.#page(response, method, url.pathname);
      }
    } catch (thrown) {
      const { code, sentence, status, problems } = explain(thrown);
      if (code === "genba_problem") this.#options.onProblem?.(at.where, thrown instanceof Error ? thrown.name : "unknown");
      const body: ApiError = { error: { code, sentence, ...(problems ? { problems } : {}) } };
      this.#json(response, status, body);
    }
  }

  #json(response: ServerResponse, status: number, body: unknown): void {
    if (response.headersSent) return void response.end();
    const text = JSON.stringify(body);
    response.writeHead(status, { "content-type": "application/json; charset=utf-8", "content-length": Buffer.byteLength(text) });
    response.end(text);
  }

  async #api(request: IncomingMessage, response: ServerResponse, method: string, url: URL, at: { where: string }): Promise<void> {
    const write = WRITES.includes(method);
    if (write) checkWrite(request, this.token);
    else if (method === "GET") checkRead(request);
    else throw new Refusal("not_allowed", "Genba does not answer that kind of request.", 405);

    if (url.pathname === "/api/events") {
      at.where = "GET /api/events";
      return this.#stream(request, response);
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
    const body = write ? await readBody(request) : {};
    const answer = await route.handler({ engine: this.#engine, params, query: url.searchParams, body, address: this.#address, token: this.token });
    this.#json(response, 200, answer);
  }

  /** The one stream: tells a page which things changed, so it reads those again. */
  #stream(request: IncomingMessage, response: ServerResponse): void {
    if (this.#streams.size >= STREAMS_MOST) {
      throw new Refusal("too_many_pages", "Too many Genba pages are open. Close one and load this page again.", 503);
    }
    const { ctx } = this.#engine;
    response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" });
    const send = (event: StreamEvent): void => void response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    send({ type: "hello", demo: ctx.demo, version: ctx.version });
    const stop = ctx.hub.listen(send);
    const beat = setInterval(() => response.write(": still here\n\n"), HEARTBEAT_MS);
    beat.unref();
    this.#streams.add(response);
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
