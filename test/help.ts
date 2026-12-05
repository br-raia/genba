/**
 * What the tests share: a folder that is thrown away, a fake Sensei with a
 * repository and some issues, and a line from a starting shape.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NewLineRequest } from "../src/shared/api.js";
import type { Line } from "../src/shared/lines.js";
import { FAKE_KEY, FakeSensei, type FakeOptions } from "../src/fake/sensei.js";
import { parseLine } from "../src/lines/schema.js";
import { shapeText } from "../src/lines/shapes.js";
import { Engine, type EngineOptions } from "../src/engine/engine.js";
import { GenbaServer } from "../src/server/server.js";
import { SenseiClient } from "../src/sensei/client.js";
import { Limiter } from "../src/sensei/limiter.js";
import { saveKey } from "../src/signin/config.js";
import type { ServerConfig } from "../src/team/config.js";

export const START = Date.parse("2026-12-04T10:00:00Z");

export function tempDir(name = "genba-test-"): string {
  return mkdtempSync(join(tmpdir(), name));
}

/** A fake Sensei with `acme/app` connected and issues 1 to `issues`. */
export function fakeWith(options: FakeOptions = {}, issues = 6): FakeSensei {
  const fake = new FakeSensei({ start: START, ...options });
  fake.repo("acme/app");
  for (let number = 1; number <= issues; number++) {
    fake.issue("acme/app", { number, title: `Issue ${number}`, body: `What is wrong in issue ${number}.`, labels: ["bug"] });
  }
  return fake;
}

/** A client that reaches the fake and never waits: tests have no time to lose. */
export function clientFor(fake: FakeSensei, key = FAKE_KEY): SenseiClient {
  return new SenseiClient({
    key,
    url: "http://127.0.0.1:1",
    fetch: fake.fetch,
    limiter: new Limiter({ perSecond: 10_000, burst: 10_000 }),
    sleep: async () => undefined,
  });
}

export function shapeLine(request: Partial<NewLineRequest> = {}): { text: string; line: Line } {
  const text = shapeText({
    shape: "fix-it",
    name: "Issues to pull requests",
    repo: "acme/app",
    starts_when: { issue_labeled: "genba" },
    ...request,
  });
  const parsed = parseLine(text, "issues-to-prs", "lines/issues-to-prs.yaml");
  if (!parsed.line) throw new Error(parsed.problems.map((problem) => problem.sentence).join(" "));
  return { text, line: parsed.line };
}

/** Writes a line's file into a folder's `lines/`. */
export function writeLine(root: string, id: string, text: string): void {
  mkdirSync(join(root, "lines"), { recursive: true });
  writeFileSync(join(root, "lines", `${id}.yaml`), text);
}

/**
 * A Genba that talks to the fake: its key is in a home folder of its own,
 * where the `sensei` command would keep it, and its clock is the fake's.
 */
export function engineFor(fake: FakeSensei, options: Partial<EngineOptions> = {}): Engine {
  const dir = options.dir ?? tempDir();
  const home = options.home ?? tempDir("genba-test-home-");
  if (!options.home) saveKey(home, fake.key, "http://127.0.0.1:1");
  return new Engine({
    dir,
    dataDir: join(dir, ".genba"),
    demo: false,
    version: "0.0.0-test",
    env: {},
    home,
    fetch: fake.fetch,
    limiter: new Limiter({ perSecond: 10_000, burst: 10_000 }),
    now: () => new Date(fake.world.clock.now),
    ...options,
  });
}

/** Every file under a folder, with its text. */
export function filesUnder(root: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (statSync(path).isDirectory()) out.push(...filesUnder(path));
    else out.push({ path, text: readFileSync(path, "utf8") });
  }
  return out;
}

export interface Answer {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  /** The body as JSON, or undefined when it is not JSON. */
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- a test reads whatever came back
}

export interface Genba {
  engine: Engine;
  server: GenbaServer;
  address: string;
  /** Everything Genba answered and printed, for tests that look for what must never be there. */
  said: string[];
  /** A request as Genba's own page would send it: the token and JSON on a write. */
  api(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>;
  /** A request with only the headers given. */
  raw(method: string, path: string, headers?: Record<string, string>, body?: string): Promise<Answer>;
  close(): Promise<void>;
}

/** A request to Genba on this machine's port, with only the headers given, and what was answered noted in `said`. */
function rawFor(port: () => number, said: string[]): Genba["raw"] {
  return (method, path, headers = {}, body) =>
    new Promise((done, fail) => {
      const sent = request({ host: "127.0.0.1", port: port(), method, path, headers }, (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json: unknown;
          try {
            json = JSON.parse(text);
          } catch {
            json = undefined;
          }
          said.push(`${method} ${path} ${response.statusCode} ${JSON.stringify(response.headers)} ${text}`);
          done({ status: response.statusCode ?? 0, headers: response.headers, text, json });
        });
      });
      sent.on("error", fail);
      // The length is said for every method, so a body with DELETE is read as a body.
      if (body !== undefined) sent.setHeader("content-length", Buffer.byteLength(body));
      sent.end(body);
    });
}

/** Genba over HTTP on a free port, in front of the fake. */
export async function startGenba(fake: FakeSensei, options: Partial<EngineOptions> = {}, webDir = tempDir("genba-test-web-")): Promise<Genba> {
  const engine = engineFor(fake, options);
  await engine.connect();
  const said: string[] = [];
  const server = new GenbaServer(engine, { webDir, onProblem: (where, kind) => said.push(`problem at ${where} (${kind})`) });
  const address = await server.listen(0);
  const port = Number(new URL(address).port);
  const raw = rawFor(() => port, said);

  const api: Genba["api"] = (method, path, body, headers = {}) => {
    const write = method !== "GET";
    return raw(
      method,
      path,
      {
        ...(write ? { "content-type": "application/json", "x-genba-token": server.token, origin: address, "sec-fetch-site": "same-origin" } : {}),
        ...headers,
      },
      write ? JSON.stringify(body ?? {}) : undefined,
    );
  };

  return {
    engine,
    server,
    address,
    said,
    api,
    raw,
    close: async () => {
      engine.close();
      await server.close();
    },
  };
}

// ---------------------------------------------------------------- Genba on a server, for a team

/** A secret for tests. It is nobody's. */
export const TEAM_SECRET = "0123456789abcdefghijklmnopqrstuvwxyz-for-tests";

/** A server at https://genba.test, as it is told when it starts. */
export function teamConfig(over: Partial<ServerConfig> = {}): ServerConfig {
  return { url: "https://genba.test", origin: "https://genba.test", host: "genba.test", https: true, secret: TEAM_SECRET, behindProxy: false, repo: null, ...over };
}

/** A person signed in on one browser. */
export interface Seated {
  /** The person's id on Sensei. */
  id: string;
  /** The session cookie, as the browser sends it back: `name=value`. */
  cookie: string;
  /** The token the pages of this session send with a write. */
  token: string;
  /** A request as this person's page would send it. */
  api(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer>;
}

export interface TeamGenba extends Genba {
  fake: FakeSensei;
  config: ServerConfig;
  dir: string;
  /** The first step of the sign-in: where Genba sends the browser, and the cookie it gives it. */
  begin(next?: string): Promise<{ location: string; flow: string }>;
  /** The last step: the browser comes back from Sensei with this address. */
  callback(address: string, flow: string | null): Promise<Answer>;
  /** The whole sign-in for a person of the fake, the way a browser goes through it. */
  signIn(person: string, next?: string): Promise<Seated>;
  /** A session from its cookie: reads the token, as a page does. */
  seated(id: string, cookie: string): Promise<Seated>;
}

/** The `name=value` of the cookies an answer set, by name. A cookie that was taken away has an empty value. */
export function cookiesSet(answer: Answer): Map<string, string> {
  const set = answer.headers["set-cookie"];
  const out = new Map<string, string>();
  for (const one of Array.isArray(set) ? set : set ? [set] : []) {
    const pair = one.split(";")[0];
    out.set(pair.slice(0, pair.indexOf("=")), pair);
  }
  return out;
}

export type TeamOptions = Partial<EngineOptions> & { config?: Partial<ServerConfig> };

/** A Genba in server mode in front of the fake: its own key comes from the environment, and it reads no home folder's key. */
export function teamEngine(fake: FakeSensei, options: TeamOptions = {}): Engine {
  const { config, ...rest } = options;
  const dir = rest.dir ?? tempDir();
  return new Engine({
    dir,
    dataDir: join(dir, ".genba"),
    demo: false,
    version: "0.0.0-test",
    env: { SENSEI_API_KEY: fake.key, SENSEI_RUNS_URL: "http://127.0.0.1:1" },
    home: tempDir("genba-test-home-"),
    fetch: fake.fetch,
    limiter: new Limiter({ perSecond: 10_000, burst: 10_000 }),
    now: () => new Date(fake.world.clock.now),
    server: teamConfig(config),
    ...rest,
  });
}

/** Genba as a server over HTTP on a free port, in front of the fake. Requests name its public host, as a proxy would pass it on. */
export async function startTeam(fake: FakeSensei, options: TeamOptions = {}, webDir = tempDir("genba-test-web-")): Promise<TeamGenba> {
  const engine = teamEngine(fake, options);
  const config = engine.ctx.team!.config;
  await engine.connect();
  const said: string[] = [];
  const server = new GenbaServer(engine, { webDir, onProblem: (where, kind) => said.push(`problem at ${where} (${kind})`) });
  const address = await server.listen(0, true, "127.0.0.1");
  const port = Number(new URL(address).port);
  const plain = rawFor(() => port, said);
  const raw: Genba["raw"] = (method, path, headers = {}, body) => plain(method, path, { host: config.host, ...headers }, body);
  const names = config.https ? { session: "__Host-genba", flow: "__Host-genba-flow" } : { session: "genba", flow: "genba-flow" };

  const seated: TeamGenba["seated"] = async (id, cookie) => {
    const session = await raw("GET", "/api/session", { cookie });
    const token: string = session.json?.token ?? "";
    return {
      id,
      cookie,
      token,
      api: (method, path, body, headers = {}) => {
        const write = method !== "GET";
        return raw(
          method,
          path,
          { cookie, ...(write ? { "content-type": "application/json", "x-genba-token": token, origin: config.origin, "sec-fetch-site": "same-origin" } : {}), ...headers },
          write ? JSON.stringify(body ?? {}) : undefined,
        );
      },
    };
  };

  const begin: TeamGenba["begin"] = async (next) => {
    const answer = await raw("GET", `/auth/sign-in${next === undefined ? "" : `?next=${encodeURIComponent(next)}`}`);
    return { location: String(answer.headers.location ?? ""), flow: cookiesSet(answer).get(names.flow) ?? "" };
  };
  const callback: TeamGenba["callback"] = (to, flow) => {
    const url = new URL(to);
    return raw("GET", `${url.pathname}${url.search}`, flow ? { cookie: flow } : {});
  };

  return {
    engine,
    server,
    address,
    said,
    fake,
    config,
    dir: engine.ctx.dir,
    raw,
    // Without a person: what a page that nobody is signed in on can send.
    api: (method, path, body, headers = {}) => {
      const write = method !== "GET";
      return raw(method, path, { ...(write ? { "content-type": "application/json", origin: config.origin, "sec-fetch-site": "same-origin" } : {}), ...headers }, write ? JSON.stringify(body ?? {}) : undefined);
    },
    begin,
    callback,
    seated,
    signIn: async (person, next) => {
      const started = await begin(next);
      const back = await callback(fake.oauth.approve(started.location, person), started.flow);
      const cookie = cookiesSet(back).get(names.session) ?? "";
      if (back.status !== 302 || cookie.endsWith("=") || !cookie) throw new Error(`The sign-in of ${person} was refused: ${String(back.headers.location)}`);
      return seated(person, cookie);
    },
    close: async () => {
      engine.close();
      await server.close();
    },
  };
}
