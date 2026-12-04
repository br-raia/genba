/**
 * What only Genba keeps, in its data folder: what it last pushed for each
 * line, which line it stopped and why, and the tries it started. Everything
 * else is read again from Sensei and from `lines/`.
 *
 * The Sensei key is never written here.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PausedBy, TryEstimate } from "../shared/api.js";
import type { May } from "../shared/lines.js";
import type { Compiled, CompiledStart, StationRef } from "../lines/compile.js";
import { appendLine, readJson, readLines, writeJson } from "./files.js";

export interface Pushed {
  at: string;
  /** The compiled line's digest when it was pushed. */
  digest: string;
  name: string;
  may: May;
  /** Each saved agent's name and the version Sensei answered with. */
  agents: Record<string, number>;
  start: CompiledStart;
  rule_id: string | null;
  schedule_id: string | null;
  /** The schedule as Sensei wrote it back: Sensei may reword `when`. */
  schedule_cron: string | null;
  stations: StationRef[];
  request: Compiled["request"];
  takes_issue: boolean;
}

export interface LineRecord {
  pushed: Pushed | null;
  /** Whether what starts the line is on Sensei. */
  on: boolean;
  paused: { by: PausedBy; at: string; why: string } | null;
  /** Failures before this do not count toward "the same failure three times". */
  failures_after: string | null;
}

export interface TryRecord {
  id: string;
  line: string;
  at: string;
  /** Issue number to the run that tries it. */
  runs: Record<string, string>;
  estimate: TryEstimate;
  /** Whether the usage event with its results was recorded. */
  told: boolean;
}

export interface HistoryEntry {
  at: string;
  line: string;
  what: string;
  sentence: string;
}

interface StateFile {
  version: 1;
  lines: Record<string, LineRecord>;
  tries: TryRecord[];
}

const MAX_TRIES = 30;
const HISTORY_BYTES = 512_000;
const EMPTY_LINE: LineRecord = { pushed: null, on: false, paused: null, failures_after: null };

export class DataFolder {
  readonly dir: string;
  #state: StateFile;

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true });
    // The folder ignores itself, so it is never committed by accident.
    writeFileSync(join(dir, ".gitignore"), "*\n");
    const read = readJson<Partial<StateFile>>(this.#stateFile, {});
    this.#state = { version: 1, lines: read.lines ?? {}, tries: read.tries ?? [] };
  }

  get #stateFile(): string {
    return join(this.dir, "state.json");
  }

  path(...parts: string[]): string {
    return join(this.dir, ...parts);
  }

  line(id: string): LineRecord {
    return this.#state.lines[id] ?? { ...EMPTY_LINE };
  }

  /** The ids of every line Genba has a record of, with or without a file. */
  known(): string[] {
    return Object.keys(this.#state.lines);
  }

  setLine(id: string, change: Partial<LineRecord>): LineRecord {
    const next = { ...this.line(id), ...change };
    this.#state.lines[id] = next;
    this.#save();
    return next;
  }

  forgetLine(id: string): void {
    delete this.#state.lines[id];
    this.#save();
  }

  tries(): TryRecord[] {
    return this.#state.tries;
  }

  try(id: string): TryRecord | undefined {
    return this.#state.tries.find((one) => one.id === id);
  }

  saveTry(record: TryRecord): void {
    const others = this.#state.tries.filter((one) => one.id !== record.id);
    this.#state.tries = [...others, record].slice(-MAX_TRIES);
    this.#save();
  }

  /** Writes down something that happened to a line itself. Only Genba keeps this. */
  note(line: string, what: string, sentence: string, at: string): void {
    appendLine(join(this.dir, "history.jsonl"), { at, line, what, sentence } satisfies HistoryEntry, HISTORY_BYTES);
  }

  history(line: string, limit = 20): HistoryEntry[] {
    return readLines<HistoryEntry>(join(this.dir, "history.jsonl"))
      .filter((entry) => entry.line === line)
      .slice(-limit)
      .reverse();
  }

  #save(): void {
    writeJson(this.#stateFile, this.#state);
  }
}
