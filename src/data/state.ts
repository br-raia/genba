/**
 * What only Genba keeps, in its data folder: what it last pushed for each
 * line, which line it stopped and why, what each line may do and why, and
 * the tries it started. Everything else is read again from Sensei and from
 * `lines/`.
 *
 * Two Genbas can run on one folder. Each change reads the file again first,
 * under a lock file, so one never writes over what the other just wrote.
 * What a newer Genba wrote and this one does not know is kept as it is.
 *
 * The Sensei key is never written here.
 */
import { closeSync, mkdirSync, openSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import type { LevelNumbers, PausedBy, TryEstimate } from "../shared/api.js";
import type { May } from "../shared/lines.js";
import { LEVELS_KEPT, OFFER_AFTER, OFFER_AFTER_LEAST, OFFER_AFTER_MOST, REVERTS_KEPT, STOPS_KEPT, type Level } from "../shared/rules.js";
import type { Compiled, CompiledStart, StationRef } from "../lines/compile.js";
import { appendLine, onlyOwner, OWNER_FILE, OWNER_FOLDER, readJson, readLines, writeJson } from "./files.js";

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
  /** Who Sensei asks at each step, as it was sent: by the step's id. Left out when nobody is. */
  asks?: Record<string, string>;
  /** The digest with nobody asked. Left out when nobody is: it is the digest then. */
  base?: string;
  /** How the Genba that sent this read the file: `READS`. Left out by a Genba from before there was more than one way. */
  reads?: number;
}

/** One time a line stopped itself. */
export interface StopRecord {
  at: string;
  /** The id of the station that failed. Null when the line has no station for the step. */
  station: string | null;
  /** The step that failed, as Sensei names it. */
  step: string | null;
  /** The kind of failure: the code the item's error starts with. */
  kind: string;
  /** The reason's code, when the step's error starts with one. */
  code: string | null;
  /** What the reason was compared by. */
  reason: "code" | "text" | "none";
  /** How many items in a row failed the same way. */
  count: number;
  /** The three newest of them, newest first. A line is not stopped again for a row that shares one. */
  items: { id: string; ref: string }[];
  /** True when the failures happened while Genba was closed. */
  late: boolean;
  /** Why, in one sentence. */
  why: string;
  /** On a server: the person the line's file names, who is told it stopped. Their id. */
  asks?: string | null;
}

export interface OfferRecord {
  id: string;
  from: Level;
  to: Level;
  /** When it was first made. */
  at: string;
  numbers: LevelNumbers;
}

export interface LevelChange {
  at: string;
  from: Level | null;
  to: Level;
  /** `revert`: Genba lowered the line because a change it made was reverted. */
  by: "offer" | "person" | "file" | "revert";
  numbers: LevelNumbers | null;
  /** For `revert`: the number of the item whose change was reverted, as `#482` is said. Null when it has none. */
  item?: string | null;
}

/** One change of a line that was reverted, as Genba counted it. Each is counted once, by the item's id. */
export interface RevertRecord {
  /** The item's run on Sensei. */
  run: string;
  /** How the item is named on a page: `#482`. */
  ref: string;
  /** When Sensei says it was reverted, and when Genba saw it. */
  at: string | null;
  seen_at: string;
  /** True when this one lowered the line. */
  lowered: boolean;
}

/** A line a revert holds below the top step, until a person raises it again. */
export interface HeldRecord {
  at: string;
  /** The item whose change was reverted. */
  run: string;
  ref: string;
  from: Level;
  to: Level;
  /** The line's numbers when it was lowered, before the count started again. Left out by an older Genba. */
  numbers?: LevelNumbers | null;
}

export interface LineRecord {
  pushed: Pushed | null;
  /** Whether what starts the line is on Sensei. */
  on: boolean;
  /**
   * True once the line was turned on, and it stays true when it is turned
   * off. A try sends a line to Sensei too, so `pushed` alone does not say
   * it. A file from before this field has none: the line's history and its
   * own work say it then.
   */
  was_on?: boolean;
  paused: { by: PausedBy; at: string; why: string } | null;
  /**
   * Only items Sensei made after this count toward "the same failure three
   * times": the `created_at` of the line's newest item when it was last
   * turned on or resumed. A file from before Stage 3 holds this machine's time here.
   */
  failures_after: string | null;
  /** The last times the line stopped itself, oldest first. */
  stops?: StopRecord[];
  /** What the line may do, as last pushed. */
  level?: Level | null;
  /** Only items Sensei made after this count toward an offer. */
  level_after?: string | null;
  /** The open offer to let the line do more. */
  offer?: OfferRecord | null;
  /** How many offers this line was made, so each has an id of its own. */
  offers_made?: number;
  /** What the line was allowed and why, oldest first. */
  levels?: LevelChange[];
  /** The line's changes that were reverted, oldest first. An id that is here is not counted or acted on again. */
  reverts?: RevertRecord[];
  /** Set while a revert holds the line below the top step. A person raising the line again takes it away. */
  held?: HeldRecord | null;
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

/** The numbers of the rules a person can change in Settings. */
export interface Rules {
  offer_after: number;
}

/** A person who signed in to a Genba on a server. */
export interface TeamPerson {
  id: string;
  name: string | null;
  /** The person's Sensei key and refresh token, encrypted. Null: they are asked to sign in again. */
  kept: string | null;
  /** When the key ends, as Sensei said it. */
  key_until: string | null;
  role: string | null;
  /** What Sensei last said this person may do. */
  can: { change: boolean; admin: boolean };
  /** When Sensei was last asked what they may do. */
  read_at: string;
  /** When they first signed in here. */
  since: string;
}

export interface TeamSession {
  person: string;
  made: string;
  until: string;
}

/** A sign-in that Sensei ended. `theirs`: for `project`, the name of the project the key was for, or null for none. */
export interface TeamEnded {
  why: "over" | "role" | "project";
  at: string;
  theirs?: string | null;
}

/** What a Genba on a server keeps of its team. A Genba on one machine has none of it. */
export interface TeamState {
  /** A word encrypted with the secret, to learn whether the secret is still the same. */
  check?: string;
  /** Genba's registration with Sensei. The secret is encrypted. */
  client?: { id: string; secret: string; redirect: string; sensei: string; scope?: string } | null;
  people: Record<string, TeamPerson>;
  /** By a hash of the session id. The id itself is only in the cookie. */
  sessions: Record<string, TeamSession>;
  /** The people an admin lowered to seeing only. */
  lowered: Record<string, { at: string }>;
  /** The waits a line handed on already: the item's run, and the wait it was. */
  handed: Record<string, string>;
  /** Why a session ended that Genba ended itself, by the session's hash: for the one sentence its browser reads next. */
  ended: Record<string, TeamEnded>;
  /** What a newer Genba wrote and this one does not know. */
  [other: string]: unknown;
}

const record = <T>(value: unknown): Record<string, T> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, T>) : {};

/** The team as kept, with every part this Genba reads in place. What it does not know stays. */
function teamOf(kept: unknown): TeamState {
  const read = record<unknown>(kept);
  return {
    ...read,
    people: record<TeamPerson>(read.people),
    sessions: record<TeamSession>(read.sessions),
    lowered: record<{ at: string }>(read.lowered),
    handed: record<string>(read.handed),
    ended: record<TeamEnded>(read.ended),
  } as TeamState;
}

interface StateFile {
  version: number;
  lines: Record<string, LineRecord>;
  tries: TryRecord[];
  rules?: Partial<Rules>;
  team?: unknown;
  /** What a newer Genba wrote and this one does not know. */
  [other: string]: unknown;
}

/** The version of the file this Genba writes. A higher one was written by a newer Genba. */
const VERSION = 1;
const MAX_TRIES = 30;
const HISTORY_BYTES = 512_000;
const EMPTY_LINE: LineRecord = { pushed: null, on: false, paused: null, failures_after: null };

/** How often the file is looked at for another Genba's changes when nothing is being changed. */
const LOOK_EVERY_MS = 200;
/** How long a lock is waited for, in tries of ten milliseconds, and how old a lock is taken to be left behind. */
const LOCK_TRIES = 200;
const LOCK_STALE_MS = 5000;

const pause = new Int32Array(new SharedArrayBuffer(4));

export class DataFolder {
  readonly dir: string;
  #state: StateFile;
  /** The file as it was when it was last read or written here. */
  #stamp = "";
  #lookedAt = -Infinity;
  /** How deep in changes this is, so a change inside a change takes the lock once. */
  #held = 0;

  constructor(dir: string) {
    this.dir = dir;
    mkdirSync(dir, { recursive: true, mode: OWNER_FOLDER });
    // On a server the state holds each person's key, encrypted. Only the one who runs Genba reads the folder and the file,
    // also when an older Genba made them for everyone to read.
    onlyOwner(dir, OWNER_FOLDER);
    onlyOwner(join(dir, "state.json"), OWNER_FILE);
    // The folder ignores itself, so it is never committed by accident.
    writeFileSync(join(dir, ".gitignore"), "*\n");
    this.#state = this.#read();
  }

  get #stateFile(): string {
    return join(this.dir, "state.json");
  }

  path(...parts: string[]): string {
    return join(this.dir, ...parts);
  }

  #stampNow(): string {
    try {
      const stat = statSync(this.#stateFile);
      return `${stat.mtimeMs}:${stat.size}:${stat.ino}`;
    } catch {
      return "";
    }
  }

  #read(): StateFile {
    const read = readJson<Partial<StateFile>>(this.#stateFile, {});
    this.#stamp = this.#stampNow();
    this.#lookedAt = performance.now();
    const lines = typeof read.lines === "object" && read.lines !== null && !Array.isArray(read.lines) ? read.lines : {};
    return { ...read, version: typeof read.version === "number" ? read.version : VERSION, lines, tries: Array.isArray(read.tries) ? read.tries : [] };
  }

  /** Reads the file again when another Genba changed it. Looked at now and then, and before every change. */
  #fresh(now = false): void {
    if (!now && performance.now() - this.#lookedAt < LOOK_EVERY_MS) return;
    this.#lookedAt = performance.now();
    if (this.#stampNow() !== this.#stamp) this.#state = this.#read();
  }

  /** Takes the lock file. One left behind by a Genba that died is taken over. */
  #lock(): void {
    const file = join(this.dir, "state.lock");
    for (let tries = 0; ; tries++) {
      try {
        closeSync(openSync(file, "wx"));
        return;
      } catch {
        let stale = tries >= LOCK_TRIES;
        try {
          stale ||= Date.now() - statSync(file).mtimeMs > LOCK_STALE_MS;
        } catch {
          // It went away meanwhile: try again.
        }
        if (stale) rmSync(file, { force: true });
        else Atomics.wait(pause, 0, 0, 10);
      }
    }
  }

  /** Makes one change to the state: the file is read again first, and written after, with nobody else in between. */
  #change<T>(work: (state: StateFile) => T): T {
    if (this.#held > 0) return work(this.#state);
    this.#lock();
    this.#held += 1;
    try {
      this.#fresh(true);
      const out = work(this.#state);
      writeJson(this.#stateFile, this.#state, OWNER_FILE);
      this.#stamp = this.#stampNow();
      return out;
    } finally {
      this.#held -= 1;
      rmSync(join(this.dir, "state.lock"), { force: true });
    }
  }

  /** True when the file was written by a newer Genba. What this one does not know in it is kept. */
  get newer(): boolean {
    this.#fresh();
    return this.#state.version > VERSION;
  }

  line(id: string): LineRecord {
    this.#fresh();
    return this.#state.lines[id] ?? { ...EMPTY_LINE };
  }

  /** The ids of every line Genba has a record of, with or without a file. */
  known(): string[] {
    this.#fresh();
    return Object.keys(this.#state.lines);
  }

  setLine(id: string, change: Partial<LineRecord>): LineRecord {
    return this.#change((state) => {
      const next = { ...(state.lines[id] ?? EMPTY_LINE), ...change };
      state.lines[id] = next;
      return next;
    });
  }

  /**
   * Changes a line's record by what it holds now, read fresh from the file.
   * `decide` answers the change, or null to change nothing. Two Genbas that
   * decide the same thing at once: the second sees what the first wrote.
   */
  changeLine(id: string, decide: (record: LineRecord) => Partial<LineRecord> | null): LineRecord | null {
    return this.#change((state) => {
      const before = state.lines[id] ?? { ...EMPTY_LINE };
      const change = decide(before);
      if (!change) return null;
      const next = { ...before, ...change };
      if (next.stops) next.stops = next.stops.slice(-STOPS_KEPT);
      if (next.levels) next.levels = next.levels.slice(-LEVELS_KEPT);
      if (next.reverts) next.reverts = next.reverts.slice(-REVERTS_KEPT);
      state.lines[id] = next;
      return next;
    });
  }

  forgetLine(id: string): void {
    this.#change((state) => {
      delete state.lines[id];
    });
  }

  tries(): TryRecord[] {
    this.#fresh();
    return this.#state.tries;
  }

  try(id: string): TryRecord | undefined {
    return this.tries().find((one) => one.id === id);
  }

  saveTry(record: TryRecord): void {
    this.#change((state) => {
      const others = state.tries.filter((one) => one.id !== record.id);
      state.tries = [...others, record].slice(-MAX_TRIES);
    });
  }

  /** The numbers of the rules, each within what it may be. */
  rules(): Rules {
    this.#fresh();
    const after = this.#state.rules?.offer_after;
    const whole = typeof after === "number" && Number.isInteger(after) ? Math.min(OFFER_AFTER_MOST, Math.max(OFFER_AFTER_LEAST, after)) : OFFER_AFTER;
    return { offer_after: whole };
  }

  setRules(rules: Partial<Rules>): Rules {
    this.#change((state) => {
      state.rules = { ...state.rules, ...rules };
    });
    return this.rules();
  }

  /** What is kept of the team. Empty on a Genba that never ran as a server. */
  team(): TeamState {
    this.#fresh();
    return teamOf(this.#state.team);
  }

  /** Changes what is kept of the team, read fresh from the file first. */
  changeTeam<T>(work: (team: TeamState) => T): T {
    return this.#change((state) => {
      const team = teamOf(state.team);
      const out = work(team);
      state.team = team;
      return out;
    });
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
}
