import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { planLine, turnOn } from "../src/actions/lines.js";
import { HELP, parseArgs } from "../src/cli/args.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import { saveKey } from "../src/signin/config.js";
import { engineFor, fakeWith, shapeLine, tempDir } from "./help.js";

const MAIN = fileURLToPath(new URL("../src/cli/main.ts", import.meta.url));

describe("reading what was typed", () => {
  it("starts Genba when nothing is said", () => {
    expect(parseArgs([])).toEqual({ command: { name: "serve" }, dir: null, port: null, demo: null, open: true });
    expect(parseArgs(["--dir", "/tmp/x", "--port", "4800", "--no-open"])).toEqual({ command: { name: "serve" }, dir: "/tmp/x", port: 4800, demo: null, open: false });
    expect(parseArgs(["--port=4800", "--demo"])).toMatchObject({ port: 4800, demo: "floor" });
    expect(parseArgs(["--demo=many"])).toMatchObject({ demo: "many" });
  });

  it("reads the commands", () => {
    expect(parseArgs(["status"])).toMatchObject({ command: { name: "status" } });
    expect(parseArgs(["send", "issues-to-prs", "482"])).toMatchObject({ command: { name: "send", line: "issues-to-prs", issue: 482 } });
    expect(parseArgs(["send", "issues-to-prs", "#482"])).toMatchObject({ command: { name: "send", issue: 482 } });
    expect(parseArgs(["send", "nightly"])).toMatchObject({ command: { name: "send", line: "nightly", issue: null } });
    expect(parseArgs(["pause", "issues-to-prs", "--dir", "x"])).toMatchObject({ command: { name: "pause", line: "issues-to-prs" }, dir: "x" });
    expect(parseArgs(["resume", "issues-to-prs"])).toMatchObject({ command: { name: "resume", line: "issues-to-prs" } });
    expect(parseArgs(["stop-all"])).toMatchObject({ command: { name: "stop-all" } });
    expect(parseArgs(["--help"])).toMatchObject({ command: { name: "help" } });
    expect(parseArgs(["--version"])).toMatchObject({ command: { name: "version" } });
  });

  it("says in one sentence what it could not read", () => {
    expect(parseArgs(["--port", "80"])).toEqual({ problem: "Give a port from 1024 to 65535 after --port." });
    expect(parseArgs(["--port"])).toEqual({ problem: "Give a port from 1024 to 65535 after --port." });
    expect(parseArgs(["--dir"])).toEqual({ problem: "Give a folder after --dir." });
    expect(parseArgs(["--demo=big"])).toEqual({ problem: "The demo is --demo, --demo=many, --demo=first or --demo=team." });
    expect(parseArgs(["--verbose"])).toEqual({ problem: "Genba does not know --verbose. Try genba --help." });
    expect(parseArgs(["deploy"])).toEqual({ problem: "Genba does not know the command deploy. Try genba --help." });
    expect(parseArgs(["pause"])).toEqual({ problem: "Say which line: genba pause <line>" });
    expect(parseArgs(["send"])).toEqual({ problem: "Say which line: genba send <line> <issue>" });
    expect(parseArgs(["send", "a-line", "soon"])).toEqual({ problem: "The issue is a number, such as 482." });
    expect(parseArgs(["send", "a-line", "1; rm -rf /"])).toEqual({ problem: "The issue is a number, such as 482." });
    expect(parseArgs(["status", "now"])).toEqual({ problem: "genba status takes nothing after it." });
    expect(parseArgs(["stop-all", "--demo"])).toEqual({ problem: "A demo has nothing on Sensei to act on. Leave out --demo." });
  });

  it("has a help text that names every flag and command", () => {
    for (const word of ["genba status", "genba send <line> <issue>", "genba pause <line>", "genba resume <line>", "genba stop-all", "--dir", "--port", "--demo", "--no-open"]) {
      expect(HELP).toContain(word);
    }
    expect(HELP).not.toMatch(/[—!]/);
  });
});

/** Runs the command as a person would, with a home of its own and nothing of this machine's Sensei in reach. */
function genba(args: string[], env: Record<string, string>): { done: Promise<{ code: number | null; out: string; err: string }>; kill: () => void; out: () => string } {
  let out = "";
  let err = "";
  const child = spawn(process.execPath, ["--import", "tsx", MAIN, ...args], {
    // Not this process's environment: only what the command needs to run.
    env: { PATH: process.env.PATH ?? "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
  const done = new Promise<{ code: number | null; out: string; err: string }>((resolve) => child.on("close", (code) => resolve({ code, out, err })));
  return { done, kill: () => child.kill("SIGTERM"), out: () => out };
}

function freePort(): Promise<number> {
  return new Promise((done) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => done(port));
    });
  });
}

describe("the command", () => {
  let fake: FakeSensei | undefined;
  afterEach(async () => {
    await fake?.close();
    fake = undefined;
  });

  /** A folder with one line that is on, a home with the fake's key, and the fake listening on this machine. */
  async function ready(): Promise<{ dir: string; env: Record<string, string>; fake: FakeSensei }> {
    fake = fakeWith();
    const url = await fake.listen();
    const home = tempDir("genba-test-home-");
    saveKey(home, fake.key, url);
    const dir = tempDir();
    const engine = engineFor(fake, { dir, home });
    await engine.connect();
    engine.ctx.folder.write("issues-to-prs", shapeLine().text);
    await turnOn(engine, "issues-to-prs", (await planLine(engine, "issues-to-prs")).digest);
    engine.close();
    return { dir, env: { HOME: home, USERPROFILE: home, GENBA_TELEMETRY: "off" }, fake };
  }

  it("says how each line is doing, pauses one, sends to one, and stops all, straight on Sensei", async () => {
    const { dir, env, fake } = await ready();
    const run = async (...args: string[]) => genba([...args, "--dir", dir], env).done;

    let said = await run("status");
    expect(said).toMatchObject({ code: 0, err: "" });
    expect(said.out).toBe("issues-to-prs  on                 Nothing is being worked on. It starts when an issue gets the label genba.\n");

    said = await run("pause", "Issues to pull requests");
    expect(said).toMatchObject({ code: 0, out: "The line is paused on Sensei. It stays paused when Genba is closed. Issues being worked on finish.\n" });
    expect(fake.rules.list()[0].paused).toBe(true);
    expect((await run("status")).out).toContain("stopped");
    expect(await run("send", "issues-to-prs", "2")).toMatchObject({ code: 1, out: "", err: "This line is paused. Resume it, then give it an issue.\n" });

    said = await run("resume", "issues-to-prs");
    expect(said.code).toBe(0);
    expect(fake.rules.list()[0].paused).toBe(false);

    said = await run("send", "issues-to-prs", "2");
    expect(said).toMatchObject({ code: 0, out: "#2 is being worked on.\n" });
    expect(fake.world.runs.size).toBe(1);

    said = await run("stop-all");
    expect(said).toMatchObject({ code: 0, out: "1 line was paused. The 1 issue being worked on finishes.\n" });
    expect(fake.rules.list()[0].paused).toBe(true);

    expect(await run("pause", "no-such-line")).toMatchObject({ code: 1, err: "There is no line no-such-line here. genba status lists the lines.\n" });
    expect(await genba(["status", "--dir", `${dir}/missing`], env).done).toMatchObject({ code: 1, out: "" });
    expect(await genba(["--frobnicate"], env).done).toMatchObject({ code: 2, out: "", err: "Genba does not know --frobnicate. Try genba --help.\n" });
  }, 60_000);

  it("says of a line that was never turned on that it was not turned on yet", async () => {
    fake = fakeWith();
    const url = await fake.listen();
    const home = tempDir("genba-test-home-");
    saveKey(home, fake.key, url);
    const dir = tempDir();
    const engine = engineFor(fake, { dir, home });
    await engine.connect();
    engine.ctx.folder.write("issues-to-prs", shapeLine().text);
    engine.close();
    const said = await genba(["status", "--dir", dir], { HOME: home, USERPROFILE: home, GENBA_TELEMETRY: "off" }).done;
    expect(said).toMatchObject({ code: 0, err: "" });
    expect(said.out).toBe("issues-to-prs  not turned on yet  This line has not been turned on yet. Try it on a few issues, then turn it on.\n");
  }, 60_000);

  it("says so in one sentence when there is no key, or Sensei does not take it", async () => {
    const { dir, fake } = await ready();
    const empty = tempDir("genba-test-home-");
    expect(await genba(["status", "--dir", dir], { HOME: empty, USERPROFILE: empty }).done).toMatchObject({ code: 1, out: "", err: "Genba has no Sensei key yet. Save a key in Settings.\n" });
    const wrong = "amfs_a_key_that_this_sensei_does_not_know_000000";
    const refused = await genba(["status", "--dir", dir], { HOME: empty, USERPROFILE: empty, SENSEI_API_KEY: wrong, SENSEI_RUNS_URL: await fake.listen() }).done;
    expect(refused).toMatchObject({ code: 1, out: "", err: "Sensei did not accept the key. Save a new key in Settings.\n" });
    expect(refused.err).not.toContain(wrong);
  }, 60_000);

  it("starts on 127.0.0.1, prints its address and one line about usage events, and stops when asked", async () => {
    const { dir, env, fake } = await ready();
    const port = await freePort();
    const started = genba(["--dir", dir, "--port", String(port), "--no-open"], { ...env, GENBA_TELEMETRY: "" });
    const until = Date.now() + 20_000;
    while (!started.out().includes("Usage events") && Date.now() < until) await new Promise((done) => setTimeout(done, 50));
    expect(started.out()).toBe(
      `Genba is at http://127.0.0.1:${port}\nUsage events are on. They say what was done in Genba, never what was in an issue, a change or the code. Turn them off with GENBA_TELEMETRY=off.\n`,
    );
    const session = (await (await fetch(`http://127.0.0.1:${port}/api/session`)).json()) as { sign_in: { state: string }; demo: boolean };
    expect(session).toMatchObject({ demo: false, sign_in: { state: "ok" } });
    const floor = (await (await fetch(`http://127.0.0.1:${port}/api/floor`)).json()) as { items: { id: string; state: string }[] };
    expect(floor.items).toMatchObject([{ id: "issues-to-prs", state: "quiet" }]);

    // A second Genba told to use the same port says why it cannot.
    expect(await genba(["--dir", dir, "--port", String(port), "--no-open"], env).done).toMatchObject({
      code: 1,
      out: "",
      err: `Port ${port} is taken. Give another with --port, or leave it out and Genba finds one.\n`,
    });

    started.kill();
    const ended = await started.done;
    expect(ended.code).toBe(0);
    expect(ended.err).toBe("");
    expect(ended.out).not.toContain(fake.key);
    await expect(fetch(`http://127.0.0.1:${port}/api/session`)).rejects.toThrow();
  }, 60_000);

  it("starts a server only when it is told its address, a secret and a key, and says in one sentence what is missing", async () => {
    const empty = tempDir("genba-test-home-");
    const dir = tempDir();
    const secret = "a-secret-for-tests-0123456789-abcdefghij";
    const key = "amfs_a_key_that_is_only_for_this_test_0000000000";
    const base = { HOME: empty, USERPROFILE: empty, GENBA_TELEMETRY: "off" };
    const serve = async (env: Record<string, string>) => genba(["serve", "--dir", dir, "--host", "127.0.0.1"], { ...base, ...env }).done;
    const all = { GENBA_URL: "https://genba.example.com", GENBA_SECRET: secret, SENSEI_API_KEY: key };
    const without = (name: keyof typeof all): Record<string, string> => Object.fromEntries(Object.entries(all).filter(([one]) => one !== name));
    const cases: [Record<string, string>, string][] = [
      [without("GENBA_URL"), "A server needs GENBA_URL, the address people open it at, such as https://genba.example.com."],
      [{ ...all, GENBA_URL: "http://genba.example.com" }, "GENBA_URL must start with https://. Only an address on this machine may be http://."],
      [without("GENBA_SECRET"), "A server needs GENBA_SECRET to sign sessions and encrypt what it keeps. Make one with: openssl rand -base64 32"],
      [{ ...all, GENBA_SECRET: "too-short-a-secret" }, "GENBA_SECRET is too short. It needs 32 characters or more. Make one with: openssl rand -base64 32"],
      [without("SENSEI_API_KEY"), "A server needs SENSEI_API_KEY, a key of the project on Sensei that an admin made."],
      [{ ...all, GENBA_LINES_REPO: "https://x-access-token:ghp_secret0123456789@github.com/acme/lines" }, "GENBA_LINES_REPO must not hold a name or a token. Give the token as GENBA_LINES_TOKEN."],
      [{ ...all, SENSEI_RUNS_URL: "http://sensei.example.com" }, "SENSEI_RUNS_URL must start with https://. Only a Sensei on this machine may be http://, such as http://127.0.0.1:8000."],
    ];
    for (const [env, sentence] of cases) {
      const said = await serve(env);
      expect(said).toMatchObject({ code: 1, out: "", err: `${sentence}\n` });
      for (const held of [secret, key, "too-short-a-secret", "ghp_secret0123456789"]) expect(said.err).not.toContain(held);
    }
  }, 60_000);

  it("runs as a server at the address it is given, answers the health check, lets nobody in who is not signed in, and prints nothing it holds", async () => {
    const { fake } = await ready();
    const empty = tempDir("genba-test-home-");
    const dir = tempDir();
    const port = await freePort();
    const secret = "a-secret-for-tests-0123456789-abcdefghij";
    const address = `http://127.0.0.1:${port}`;
    const sensei = await fake.listen();
    const started = genba(["serve", "--dir", dir, "--host", "127.0.0.1", "--port", String(port)], {
      HOME: empty,
      USERPROFILE: empty,
      GENBA_URL: address,
      GENBA_SECRET: secret,
      SENSEI_API_KEY: fake.key,
      SENSEI_RUNS_URL: sensei,
    });
    const until = Date.now() + 20_000;
    while (!started.out().includes("Usage events") && Date.now() < until) await new Promise((done) => setTimeout(done, 50));
    expect(started.out()).toBe(
      [
        `Genba is at ${address}, listening on 127.0.0.1:${port}`,
        "Works for Acme on Sensei.",
        `Lines are kept in ${dir}/lines.`,
        "Usage events are on. They say what was done in Genba, never what was in an issue, a change or the code. An admin can turn them off in Settings.",
        "",
      ].join("\n"),
    );
    const health = await fetch(`${address}/healthz`);
    expect([health.status, await health.text()]).toEqual([200, '{"ok":true}']);
    const session = (await (await fetch(`${address}/api/session`)).json()) as { where: { kind: string }; version: string; project: unknown; server: { viewer: unknown } };
    expect(session).toMatchObject({ where: { kind: "server" }, version: "", project: null, server: { viewer: null } });
    expect((await fetch(`${address}/api/floor`)).status).toBe(401);
    const signIn = await fetch(`${address}/auth/sign-in`, { redirect: "manual" });
    expect(signIn.status).toBe(302);
    expect(signIn.headers.get("location")?.startsWith(`${sensei}/authorize?`)).toBe(true);
    started.kill();
    const ended = await started.done;
    expect(ended.code).toBe(0);
    expect(ended.err).toBe("");
    for (const held of [secret, fake.key]) expect(ended.out).not.toContain(held);
  }, 60_000);

  it("runs against a Sensei that has sign-in off: it says so in one line when it starts, and on its sign-in page, and goes on running", async () => {
    const { fake } = await ready();
    fake.oauth.on = false;
    const empty = tempDir("genba-test-home-");
    const dir = tempDir();
    const port = await freePort();
    const address = `http://127.0.0.1:${port}`;
    const sensei = await fake.listen();
    const started = genba(["serve", "--dir", dir, "--host", "127.0.0.1", "--port", String(port)], {
      HOME: empty,
      USERPROFILE: empty,
      GENBA_URL: address,
      GENBA_SECRET: "a-secret-for-tests-0123456789-abcdefghij",
      SENSEI_API_KEY: fake.key,
      SENSEI_RUNS_URL: sensei,
    });
    const until = Date.now() + 20_000;
    while (!started.out().includes("Usage events") && Date.now() < until) await new Promise((done) => setTimeout(done, 50));
    const off = "Sign-in is not turned on on this Sensei yet, so nobody can sign in to this Genba until whoever runs Sensei turns it on.";
    expect(started.out().split("\n").slice(0, 3)).toEqual([`Genba is at ${address}, listening on 127.0.0.1:${port}`, "Works for Acme on Sensei.", off]);
    const session = (await (await fetch(`${address}/api/session`)).json()) as { server: { problem: unknown; sign_in_off: unknown } };
    expect(session.server).toMatchObject({ problem: null, sign_in_off: off });
    const signIn = await fetch(`${address}/auth/sign-in`, { redirect: "manual" });
    expect([signIn.status, signIn.headers.get("location")]).toEqual([302, "/?sign_in=sign_in_off"]);
    expect((await fetch(`${address}/healthz`)).status).toBe(200);
    started.kill();
    const ended = await started.done;
    expect([ended.code, ended.err]).toEqual([0, ""]);
  }, 60_000);

  it("starts a demo with no key at all, and says it is one", async () => {
    const home = tempDir("genba-test-home-");
    const port = await freePort();
    const started = genba(["--demo", "--port", String(port), "--no-open"], { HOME: home, USERPROFILE: home });
    const until = Date.now() + 20_000;
    while (!started.out().includes("Usage events") && Date.now() < until) await new Promise((done) => setTimeout(done, 50));
    expect(started.out()).toBe(
      `Genba is at http://127.0.0.1:${port}\nThis is a demo. Everything shown is made up, and nothing reaches Sensei.\nUsage events are kept here so you can see them, and are never sent.\n`,
    );
    const answer = await fetch(`http://127.0.0.1:${port}/api/floor`);
    expect(answer.headers.get("x-genba-demo")).toBe("1");
    const floor = (await answer.json()) as { demo: boolean; items: { id: string }[] };
    expect(floor.demo).toBe(true);
    // Sorted: which line comes first depends on how far Genba has read by now.
    expect(floor.items.map((line) => line.id).sort()).toEqual(["bugs-reproduced-first", "dependency-updates", "fix-failing-checks", "issues-to-prs"]);
    started.kill();
    expect((await started.done).code).toBe(0);
  }, 60_000);
});
