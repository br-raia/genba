/**
 * Genba's own data is plain files in one folder: JSON, and JSON lines for
 * logs. No database, so `npx @senselab-ai/genba` needs nothing built for the machine.
 */
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** What only the one who runs Genba may read or write: a file, and a folder. */
export const OWNER_FILE = 0o600;
export const OWNER_FOLDER = 0o700;

/** Sets who may read a file or a folder. Where the system has no such thing, nothing is done. */
export function onlyOwner(path: string, mode: number): void {
  try {
    chmodSync(path, mode);
  } catch {
    // A file system without modes, or a file that went away: there is nothing to set.
  }
}

/**
 * Writes beside the file and moves it over, so a reader never sees half of
 * it. With `mode`, the file is never there with more than that: the one
 * beside it is made with it, and set to it before it is moved.
 */
export function writeJson(file: string, value: unknown, mode?: number): void {
  mkdirSync(dirname(file), { recursive: true });
  const beside = `${file}.${process.pid}.tmp`;
  writeFileSync(beside, `${JSON.stringify(value, null, 2)}\n`, mode === undefined ? {} : { mode });
  // One left behind by a crash keeps the mode it had: set, not assumed.
  if (mode !== undefined) onlyOwner(beside, mode);
  renameSync(beside, file);
}

export function readJson<T>(file: string, otherwise: T): T {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    // Missing or broken: start from nothing. Sensei and `lines/` hold what matters.
    return otherwise;
  }
}

/**
 * Adds one line to a log. When the log passes `maxBytes` it becomes
 * `<file>.1` (replacing the one before), so a log never grows past twice that.
 */
export function appendLine(file: string, value: unknown, maxBytes: number): void {
  mkdirSync(dirname(file), { recursive: true });
  if (existsSync(file) && statSync(file).size >= maxBytes) renameSync(file, `${file}.1`);
  appendFileSync(file, `${JSON.stringify(value)}\n`);
}

/** The lines of a log and of the one before it, oldest first. A broken line is skipped. */
export function readLines<T>(file: string): T[] {
  const out: T[] = [];
  for (const part of [`${file}.1`, file]) {
    let text: string;
    try {
      text = readFileSync(part, "utf8");
    } catch {
      continue;
    }
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        out.push(JSON.parse(line) as T);
      } catch {
        // A line cut short by a crash.
      }
    }
  }
  return out;
}
