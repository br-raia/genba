/**
 * Reads what was typed after `genba`. Small on purpose: a handful of flags,
 * the commands, and a plain sentence for anything else.
 */
import { SCENE_NAMES, type SceneName } from "../demo/scenes.js";
import { bindProblem } from "../server/safety.js";
import { isLevel, LEVELS, type Level } from "../shared/rules.js";

export type Command =
  | { name: "serve" }
  | { name: "server" }
  | { name: "status" }
  | { name: "send"; line: string; issue: number | null }
  | { name: "pause"; line: string }
  | { name: "resume"; line: string }
  | { name: "stop-all" }
  | { name: "needs" }
  | { name: "answer"; item: string; decision: "approve" | "correct" | "reject"; text: string }
  | { name: "people" }
  | { name: "ask"; item: string; person: string; note: string }
  | { name: "plan"; line: string }
  | { name: "push"; line: string; yes: boolean }
  | { name: "try"; line: string; issues: number[]; yes: boolean }
  | { name: "numbers"; line: string }
  | { name: "may"; line: string; act: "show" | "accept" | "decline" | "raise"; yes: boolean }
  | { name: "may"; line: string; act: "lower"; to: Level | null; yes: boolean }
  | { name: "draft"; sentence: string; save: boolean; yes: boolean }
  | { name: "help" }
  | { name: "version" };

export interface Args {
  command: Command;
  /** The folder Genba runs in. Null: the folder the command was typed in. */
  dir: string | null;
  /** Null: the usual port, or the next free one. */
  port: number | null;
  demo: SceneName | null;
  open: boolean;
  /** Only with `genba serve`: the address to listen on. Left out: every address of the machine. */
  host?: string;
}

export const HELP = `genba                      start Genba here and open it in the browser
genba serve                start Genba as a server for a team: docs/server.md
genba status               say how each line is doing
genba needs                list what waits for you
genba answer <issue> approve|correct|reject [words]
                           answer an issue that waits
genba people               list who can be asked about an issue that waits
genba ask <issue> <person> [note words]
                           hand an issue's question to someone else
genba send <line> <issue>  give a line one issue
genba pause <line>         pause a line
genba resume <line>        start a line again, also one that stopped itself
genba stop-all             pause every line
genba plan <line>          check a line's file against Sensei
genba push <line>          show the plan, ask, then send the line to Sensei
genba try <line> <issue>...
                           try a line on 1 to 5 issues, opening nothing
genba numbers <line>       say a line's numbers
genba may <line>           say what a line may do, and the offer if it has one
genba may <line> accept    say yes to the offer
genba may <line> decline   say no to the offer
genba may <line> lower [level]
                           let the line do less
genba may <line> raise     let a line that only proposes do more
genba draft <sentence>     draft a line from one sentence and print it
genba draft <sentence> --save
                           the same, and save the draft as a line's file

  --yes            do not ask before a change, or before a draft is paid for
  --dir <folder>   the folder with lines/ in it (default: this folder)
  --port <number>  the port to listen on (default: 4747, or the next free one)
  --demo           show four made-up lines, with no Sensei key
  --demo=many      the same, with seventeen lines
  --demo=first     the first run: no sign-in yet, and no lines
  --demo=team      the same lines on a server: people sign in, each with a level
  --host <address> with genba serve: where to listen (default: 0.0.0.0)
  --no-open        do not open the browser
  --version        say which Genba this is`;

const COMMANDS = ["status", "send", "pause", "resume", "stop-all", "needs", "answer", "people", "ask", "plan", "push", "try", "numbers", "may", "draft"];
/** The commands that ask before they change something or spend something, so `--yes` goes with them. */
const ASKING = ["push", "try", "may", "draft"];
const YES_GOES_WITH = "--yes goes with genba push, genba try, genba may and genba draft.";
const DECISIONS = ["approve", "correct", "reject"] as const;

function issueOf(text: string): number | null {
  const number = Number(text.replace(/^#/, ""));
  return Number.isInteger(number) && number >= 1 ? number : null;
}

/** What was asked for, or a sentence that says why it cannot be read. */
export function parseArgs(argv: string[]): Args | { problem: string } {
  const args: Args = { command: { name: "serve" }, dir: null, port: null, demo: null, open: true };
  const words: string[] = [];
  let yes = false;
  let save = false;
  let host: string | undefined;
  for (let at = 0; at < argv.length; at++) {
    const [flag, joined] = argv[at].startsWith("--") ? splitFlag(argv[at]) : [argv[at], undefined];
    const value = (): string | undefined => joined ?? argv[++at];
    switch (flag) {
      case "--help":
      case "-h":
        return { ...args, command: { name: "help" } };
      case "--version":
      case "-v":
        return { ...args, command: { name: "version" } };
      case "--no-open":
        args.open = false;
        break;
      case "--yes":
      case "-y":
        yes = true;
        break;
      case "--save":
        save = true;
        break;
      case "--demo": {
        const scene = joined ?? "floor";
        if (!SCENE_NAMES.includes(scene as SceneName)) return { problem: "The demo is --demo, --demo=many, --demo=first or --demo=team." };
        args.demo = scene as SceneName;
        break;
      }
      case "--dir": {
        const dir = value();
        if (!dir) return { problem: "Give a folder after --dir." };
        args.dir = dir;
        break;
      }
      case "--port": {
        const port = Number(value());
        if (!Number.isInteger(port) || port < 1024 || port > 65535) return { problem: "Give a port from 1024 to 65535 after --port." };
        args.port = port;
        break;
      }
      case "--host": {
        // Only a server chooses its address. What it is good for is looked at once the command is known.
        host = value() ?? "";
        break;
      }
      default:
        if (flag.startsWith("-")) return { problem: `Genba does not know ${flag}. Try genba --help.` };
        words.push(flag);
    }
  }
  const [name, line, issue, ...more] = words;
  if (name === "serve") {
    if (words.length > 1) return { problem: "genba serve takes nothing after it." };
    if (yes) return { problem: YES_GOES_WITH };
    if (args.demo) return { problem: "A server is not a demo. For a made-up server use genba --demo=team." };
    if (host !== undefined && !/^[A-Za-z0-9.:-]{1,253}$/.test(host)) return { problem: "Give an address of this machine after --host, such as 0.0.0.0 or 127.0.0.1." };
    return { ...args, command: { name: "server" }, ...(host === undefined ? {} : { host }), open: false };
  }
  // On one machine Genba holds a person's own key, so it listens on that machine and nowhere else.
  const problem = host === undefined ? null : bindProblem(host);
  if (problem) return { problem };
  if (yes && !ASKING.includes(name ?? "")) return { problem: YES_GOES_WITH };
  if (save && name !== "draft") return { problem: "--save goes with genba draft." };
  if (words.length === 0) return args;

  if (!COMMANDS.includes(name)) return { problem: `Genba does not know the command ${name}. Try genba --help.` };
  if (args.demo) return { problem: "A demo has nothing on Sensei to act on. Leave out --demo." };
  if (name === "draft") {
    // The words after the command are the sentence, in quotes or not. What is wrong with it is said when it is drafted.
    const sentence = words.slice(1).join(" ").trim();
    if (!sentence) return { problem: 'Say what the line should do: genba draft "Fix issues labelled bug in acme/app"' };
    return { ...args, command: { name, sentence, save, yes } };
  }
  if (name === "ask") {
    if (!line || !issue) return { problem: "Say which issue and who to ask: genba ask <issue> <person> [note words]. Put a name of two words in quotes." };
    return { ...args, command: { name, item: line, person: issue, note: more.join(" ").trim() } };
  }
  if (name === "status" || name === "stop-all" || name === "needs" || name === "people") {
    if (line !== undefined) return { problem: `genba ${name} takes nothing after it.` };
    return { ...args, command: { name } };
  }
  if (name === "answer") {
    const decision = DECISIONS.find((one) => one === issue);
    if (!line || !decision) return { problem: "Say which issue and what to answer: genba answer <issue> approve|correct|reject [words]" };
    const text = more.join(" ").trim();
    if (decision === "correct" && !text) return { problem: "Say what to change after correct." };
    return { ...args, command: { name, item: line, decision, text } };
  }
  if (!line) return { problem: `Say which line: genba ${name} <line>${name === "send" ? " <issue>" : name === "try" ? " <issue>..." : ""}` };
  if (name === "try") {
    const issues = [issue, ...more].flatMap((one) => (one === undefined ? [] : [issueOf(one)]));
    if (issues.length < 1 || issues.length > 5 || issues.some((one) => one === null)) return { problem: "Give 1 to 5 issue numbers after the line, such as 482 483." };
    return { ...args, command: { name, line, issues: issues as number[], yes } };
  }
  if (name === "may") {
    if (issue === undefined) {
      if (yes) return { problem: "genba may <line> only looks. --yes goes with accept, lower and raise." };
      return { ...args, command: { name, line, act: "show", yes } };
    }
    if (issue === "lower") {
      if (more.length > 1 || (more[0] !== undefined && !isLevel(more[0]))) return { problem: `Say which level to lower it to: ${LEVELS.join(", ")}.` };
      return { ...args, command: { name, line, act: "lower", to: (more[0] as Level | undefined) ?? null, yes } };
    }
    if ((issue !== "accept" && issue !== "decline" && issue !== "raise") || more.length > 0) {
      return { problem: "After the line say accept, decline, lower or raise." };
    }
    return { ...args, command: { name, line, act: issue, yes } };
  }
  if (name === "send") {
    if (more.length > 0) return { problem: "genba send takes a line and one issue number." };
    if (issue === undefined) return { ...args, command: { name, line, issue: null } };
    const number = Number(issue.replace(/^#/, ""));
    if (!Number.isInteger(number) || number < 1) return { problem: "The issue is a number, such as 482." };
    return { ...args, command: { name, line, issue: number } };
  }
  if (issue !== undefined) return { problem: `genba ${name} takes one line.` };
  if (name === "push") return { ...args, command: { name, line, yes } };
  return { ...args, command: { name: name as "pause" | "resume" | "plan" | "numbers", line } };
}

function splitFlag(text: string): [string, string | undefined] {
  const at = text.indexOf("=");
  return at === -1 ? [text, undefined] : [text.slice(0, at), text.slice(at + 1)];
}
