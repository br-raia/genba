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

/** Genba over HTTP on a free port, in front of the fake. */
export async function startGenba(fake: FakeSensei, options: Partial<EngineOptions> = {}, webDir = tempDir("genba-test-web-")): Promise<Genba> {
  const engine = engineFor(fake, options);
  await engine.connect();
  const said: string[] = [];
  const server = new GenbaServer(engine, { webDir, onProblem: (where, kind) => said.push(`problem at ${where} (${kind})`) });
  const address = await server.listen(0);
  const port = Number(new URL(address).port);

  const raw: Genba["raw"] = (method, path, headers = {}, body) =>
    new Promise((done, fail) => {
      const sent = request({ host: "127.0.0.1", port, method, path, headers }, (response) => {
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
