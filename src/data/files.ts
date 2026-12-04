/**
 * Genba's own data is plain files in one folder: JSON, and JSON lines for
 * logs. No database, so `npx genba` needs nothing built for the machine.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Writes beside the file and moves it over, so a reader never sees half of it. */
export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  const beside = `${file}.${process.pid}.tmp`;
  writeFileSync(beside, `${JSON.stringify(value, null, 2)}\n`);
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
