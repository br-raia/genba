#!/usr/bin/env node
/**
 * The `genba` command. With nothing after it, it starts Genba in this
 * folder and opens it in the browser. The few commands after it talk to
 * Sensei directly and print one or two lines.
 */
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { sendItem } from "../actions/items.js";
import { pauseLine, resumeLine, stopAll } from "../actions/lines.js";
import { startDemo } from "../demo/demo.js";
import { Engine } from "../engine/engine.js";
import { floor } from "../floor/lines.js";
import { explain, Refusal } from "../refusal.js";
import { GenbaServer } from "../server/server.js";
import { readServerConfig } from "../team/config.js";
import type { LineState } from "../shared/api.js";
import { HELP, parseArgs, type Args, type Command } from "./args.js";
import { commandCode, lineNamed, runCommand, type Io } from "./commands.js";

/** The port Genba asks for first. */
const USUAL_PORT = 4747;

/** The package's own folder, whether this runs from `dist/` or from `src/`. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const VERSION = (createRequire(import.meta.url)(join(ROOT, "package.json")) as { version: string }).version;

/** A line's state in the words its page uses. */
const STATE_WORDS: Record<LineState, string> = {
  flowing: "working",
  needs_person: "needs a person",
  stopped: "stopped",
  quiet: "on",
  off: "off",
  not_pushed: "not turned on yet",
};

function folderOf(args: Args): string {
  const dir = resolve(args.dir ?? process.cwd());
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Refusal("no_folder", `There is no folder ${dir}.`);
  return dir;
}

function engineFor(dir: string): Engine {
  return new Engine({ dir, dataDir: join(dir, ".genba"), demo: false, version: VERSION, env: process.env, home: homedir() });
}

/** Opens the address in the person's browser. The address is Genba's own, never text from elsewhere. */
function openBrowser(address: string): void {
  const [command, args] =
    process.platform === "darwin" ? ["open", [address]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", address]] : ["xdg-open", [address]];
  try {
    const child = spawn(command, args, { stdio: "ignore", detached: true });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // No browser to open: the address is printed, and that is enough.
  }
}

/** The first port from `port` on that nothing on this machine listens on. With `fixed`, only that one. */
async function freePort(port: number, fixed: boolean): Promise<number> {
  for (let tried = port; tried < port + 50; tried++) {
    const free = await new Promise<boolean>((done) => {
      const probe = createServer();
      probe.once("error", () => done(false));
      probe.listen(tried, "127.0.0.1", () => probe.close(() => done(true)));
    });
    if (free) return tried;
    if (fixed) throw new Refusal("port_taken", `Port ${tried} is taken. Give another with --port.`);
  }
  throw new Refusal("port_taken", `No port from ${port} on is free. Give one with --port.`);
}

async function serve(args: Args): Promise<void> {
  // The demo of a server signs people in through its own address, so the port is found before the demo starts.
  const team = args.demo === "team" ? await freePort(args.port ?? USUAL_PORT, args.port !== null) : null;
  const demo = args.demo
    ? await startDemo({
        scene: args.demo,
        version: VERSION,
        env: process.env,
        ...(team === null ? {} : { address: `http://127.0.0.1:${team}`, kept: process.env.GENBA_DEMO_LINES === "git" ? ("git" as const) : ("folder" as const) }),
      })
    : null;
  const engine = demo?.engine ?? engineFor(folderOf(args));
  if (!demo) await engine.connect();
  const server = new GenbaServer(engine, {
    webDir: join(ROOT, "dist", "web"),
    docsDir: join(ROOT, "docs"),
    onProblem: (where, kind) => console.error(`Genba had a problem of its own at ${where} (${kind}).`),
    demoSensei: demo?.senseiPage,
  });
  let address: string;
  try {
    address = await server.listen(team ?? args.port ?? USUAL_PORT, team !== null || args.port !== null);
  } catch (thrown) {
    demo?.stop();
    throw thrown;
  }
  engine.start();

  const { ctx } = engine;
  const telemetry = ctx.telemetry.state();
  console.log(`Genba is at ${address}`);
  if (demo) console.log("This is a demo. Everything shown is made up, and nothing reaches Sensei.");
  else if (ctx.signIn.state !== "ok") console.log(ctx.signIn.sentence);
  if (!telemetry.on) console.log(telemetry.sentence);
  else if (demo) console.log("Usage events are kept here so you can see them, and are never sent.");
  else console.log(`${telemetry.sentence} Turn them off with GENBA_TELEMETRY=off.`);
  if (args.open) openBrowser(address);

  const stop = (): void => {
    void server.close().then(() => {
      if (demo) demo.stop();
      else engine.close();
      process.exit(0);
    });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

/**
 * `genba serve`: Genba on a server, for a team. Everything it needs comes
 * from the environment, and a thing that is missing is one sentence. None of
 * what it is given is ever printed: not the secret, not the key, not a token.
 */
async function serveTeam(args: Args): Promise<void> {
  const read = readServerConfig(process.env);
  if ("problem" in read) throw new Refusal("server_config", read.problem);
  if (!(process.env.SENSEI_API_KEY ?? "").trim()) {
    throw new Refusal("server_config", "A server needs SENSEI_API_KEY, a key of the project on Sensei that an admin made.");
  }
  const dir = folderOf(args);
  const dataDir = join(dir, ".genba");
  // The data folder stands in for the home folder: a server never reads a key a person saved on the machine.
  const engine = new Engine({ dir, dataDir, demo: false, version: VERSION, env: process.env, home: dataDir, server: read.config });
  await engine.connect();
  const server = new GenbaServer(engine, {
    webDir: join(ROOT, "dist", "web"),
    docsDir: join(ROOT, "docs"),
    onProblem: (where, kind) => console.error(`Genba had a problem of its own at ${where} (${kind}).`),
  });
  const host = args.host ?? "0.0.0.0";
  const port = args.port ?? USUAL_PORT;
  await server.listen(port, true, host);
  const { ctx } = engine;
  console.log(`Genba is at ${read.config.url}, listening on ${host}:${port}`);
  console.log(ctx.signIn.sentence);
  // A Sensei has sign-in on only when its deployment turns it on. Where it is off, that is said here once, and Genba runs.
  if (await ctx.team?.signInOff()) console.log(ctx.team?.offSentence);
  if (ctx.team?.notice) console.log(ctx.team.notice);
  if (ctx.repo) {
    const lines = await engine.readLines();
    console.log(lines?.ok ? `Read ${lines.lines} ${lines.lines === 1 ? "line" : "lines"} from ${ctx.repo.shown}.` : (lines?.problem ?? ""));
  } else {
    console.log(`Lines are kept in ${join(dir, "lines")}.`);
  }
  if (read.config.behindProxy) console.log("It believes the proxy in front of it about https and addresses.");
  const telemetry = ctx.telemetry.state();
  console.log(telemetry.on ? `${telemetry.sentence} An admin can turn them off in Settings.` : telemetry.sentence);
  engine.start();

  const stop = (): void => {
    void server.close().then(() => {
      engine.close();
      process.exit(0);
    });
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

/** Asks yes or no in the terminal. Anything but y or yes is a no. */
async function ask(question: string): Promise<boolean> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await terminal.question(`${question} (y/n) `)).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally {
    terminal.close();
  }
}

const IO: Io = {
  say: (line) => console.log(line),
  // Only a person at a terminal is asked. A script passes --yes.
  ask: process.stdin.isTTY && process.stdout.isTTY ? ask : null,
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
};

async function act(args: Args, command: Exclude<Command, { name: "serve" | "server" | "help" | "version" }>): Promise<void> {
  const engine = engineFor(folderOf(args));
  let ok = false;
  try {
    await engine.connect();
    const { ctx } = engine;
    if (ctx.signIn.state !== "ok") throw new Refusal("not_signed_in", ctx.signIn.sentence, 409);
    // One look at Sensei, so what is said and what is refused go by how things are now.
    await engine.watcher.round();
    // A line whose last items failed while no Genba was open is stopped now, as a Genba that stays open would: that takes a look or two more, for the reason.
    for (let more = 0; more < 2 && engine.watcher.deciding; more++) await engine.watcher.round();
    if (ctx.stale) throw new Refusal("sensei_unreachable", ctx.stale, 503);
    switch (command.name) {
      case "status": {
        const lines = floor(ctx, { limit: 200, cursor: 0 }).items;
        if (lines.length === 0) console.log("There are no lines in lines/ yet. Start genba to make one.");
        const wide = Math.max(0, ...lines.map((line) => line.id.length));
        for (const line of lines) console.log(`${line.id.padEnd(wide)}  ${STATE_WORDS[line.state].padEnd(17)}  ${line.sentence}`);
        break;
      }
      case "send":
        console.log((await sendItem(engine, lineNamed(engine, command.line), command.issue ?? undefined)).sentence);
        break;
      case "pause":
        console.log((await pauseLine(engine, lineNamed(engine, command.line))).sentence);
        break;
      case "resume":
        console.log((await resumeLine(engine, lineNamed(engine, command.line))).sentence);
        break;
      case "stop-all": {
        const result = await stopAll(engine);
        console.log(result.sentence);
        for (const one of result.could_not) console.log(`${one.name}: ${one.sentence}`);
        if (result.could_not.length > 0) process.exitCode = 1;
        break;
      }
      default:
        await runCommand(engine, command, IO);
    }
    ok = process.exitCode === undefined || process.exitCode === 0;
  } finally {
    // Which command, and whether it went through. Never what was typed after it.
    engine.ctx.telemetry.record("command.used", {}, { command: commandCode(command), ok });
    engine.close();
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if ("problem" in args) {
    console.error(args.problem);
    process.exitCode = 2;
    return;
  }
  const { command } = args;
  try {
    if (command.name === "help") console.log(HELP);
    else if (command.name === "version") console.log(VERSION);
    else if (command.name === "serve") await serve(args);
    else if (command.name === "server") await serveTeam(args);
    else await act(args, command);
  } catch (thrown) {
    // A person reads this: one sentence, never a stack trace.
    console.error(explain(thrown).sentence);
    process.exitCode = 1;
  }
}

void main();
