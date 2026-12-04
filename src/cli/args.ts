/**
 * Reads what was typed after `genba`. Small on purpose: a handful of flags
 * and five commands, and a plain sentence for anything else.
 */
import { SCENE_NAMES, type SceneName } from "../demo/scenes.js";
import { bindProblem } from "../server/safety.js";

export type Command =
  | { name: "serve" }
  | { name: "status" }
  | { name: "send"; line: string; issue: number | null }
  | { name: "pause"; line: string }
  | { name: "resume"; line: string }
  | { name: "stop-all" }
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
}

export const HELP = `genba                      start Genba here and open it in the browser
genba status               say how each line is doing
genba send <line> <issue>  send one issue to a line
genba pause <line>         pause a line
genba resume <line>        resume a line
genba stop-all             pause every line

  --dir <folder>   the folder with lines/ in it (default: this folder)
  --port <number>  the port to listen on (default: 4747, or the next free one)
  --demo           show a made-up floor, with no Sensei key
  --demo=many      the same, with seventeen lines
  --demo=first     the first run: no sign-in yet, and no lines
  --no-open        do not open the browser
  --version        say which Genba this is`;

const COMMANDS = ["status", "send", "pause", "resume", "stop-all"];

/** What was asked for, or a sentence that says why it cannot be read. */
export function parseArgs(argv: string[]): Args | { problem: string } {
  const args: Args = { command: { name: "serve" }, dir: null, port: null, demo: null, open: true };
  const words: string[] = [];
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
      case "--demo": {
        const scene = joined ?? "floor";
        if (!SCENE_NAMES.includes(scene as SceneName)) return { problem: "The demo is --demo, --demo=many or --demo=first." };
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
        // There is no choosing the address in this version. The flag is read only to say so plainly.
        const problem = bindProblem(value() ?? "");
        if (problem) return { problem };
        break;
      }
      default:
        if (flag.startsWith("-")) return { problem: `Genba does not know ${flag}. Try genba --help.` };
        words.push(flag);
    }
  }
  if (words.length === 0) return args;

  const [name, line, issue, ...more] = words;
  if (!COMMANDS.includes(name)) return { problem: `Genba does not know the command ${name}. Try genba --help.` };
  if (args.demo) return { problem: "A demo has nothing on Sensei to act on. Leave out --demo." };
  if (name === "status" || name === "stop-all") {
    if (line !== undefined) return { problem: `genba ${name} takes nothing after it.` };
    return { ...args, command: { name } };
  }
  if (!line) return { problem: `Say which line: genba ${name} <line>${name === "send" ? " <issue>" : ""}` };
  if (name === "send") {
    if (more.length > 0) return { problem: "genba send takes a line and one issue number." };
    if (issue === undefined) return { ...args, command: { name, line, issue: null } };
    const number = Number(issue.replace(/^#/, ""));
    if (!Number.isInteger(number) || number < 1) return { problem: "The issue is a number, such as 482." };
    return { ...args, command: { name, line, issue: number } };
  }
  if (issue !== undefined) return { problem: `genba ${name} takes one line.` };
  return { ...args, command: { name: name as "pause" | "resume", line } };
}

function splitFlag(text: string): [string, string | undefined] {
  const at = text.indexOf("=");
  return at === -1 ? [text, undefined] : [text.slice(0, at), text.slice(at + 1)];
}
