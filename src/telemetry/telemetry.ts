/**
 * Usage events: what was done in Genba, never what it was done to. An
 * event holds a kind, ids, and a few numbers and short codes. Text from an
 * issue or a pull request, code, file names, instructions, what a person
 * typed, addresses and the key cannot get in: `data` is built from a list
 * of allowed fields, and anything else is left out.
 *
 * Events are kept in the data folder and sent to Sensei in batches. Sending
 * never holds anything up. `docs/telemetry.md` is the full account.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Page, SentState, TelemetryEventView, TelemetryState } from "../shared/api.js";
import { EVENT_KINDS, type EventData, type EventKind, type TelemetryEvent } from "../shared/telemetry.js";
import { readJson, writeJson } from "../data/files.js";
import type { SenseiClient } from "../sensei/client.js";
import { toProblem } from "../sensei/errors.js";

/** The fields `data` may hold, for each kind. A value is a number, true or false, or a short code. */
const ALLOWED: Record<EventKind, readonly string[]> = {
  "genba.started": ["demo", "lines", "version", "node", "platform"],
  "line.created": ["shape", "stations", "starts"],
  "line.changed": ["stations", "starts", "problems"],
  "line.turned_on": ["stations", "starts", "created", "changed", "removed"],
  "line.turned_off": [],
  "line.paused": ["by", "kept_on"],
  "line.resumed": ["kept_on", "after", "stopped_s"],
  "line.stopped_itself": ["kind", "code", "reason", "count", "late", "kept_on"],
  "level.offered": ["from", "to", "in_a_row", "out", "corrected", "merged", "closed", "open"],
  "level.accepted": ["from", "to", "waited_s", "in_a_row"],
  "level.declined": ["from", "to", "waited_s"],
  "level.lowered": ["from", "to"],
  "level.raised": ["from", "to"],
  "level.merge_set": ["from", "by"],
  "level.lowered_by_revert": ["from", "to"],
  "merge.allowed": ["of", "again", "already"],
  "merge.taken_back": ["of", "waited_s"],
  "merge.merged": ["of", "waited_s"],
  "merge.refused": ["of"],
  "merge.lapsed": ["of", "because"],
  "revert.asked": ["already"],
  "revert.seen": ["asked_here", "lowered"],
  "command.used": ["command", "ok"],
  "line.tried": ["phase", "items", "would_open", "stopped", "failed", "usd", "seconds"],
  "line.drafted": ["phase", "result", "code", "filled", "noted", "usd", "seconds"],
  "item.sent": ["by"],
  "item.answered": ["decision", "waited_s"],
  "item.asked": ["waited_s", "with_note", "handed", "people"],
  "item.said": [],
  "item.cancelled": [],
  "item.outcome": ["turned_out"],
  stop_all: ["paused", "could_not", "still_working"],
  "limit.changed": ["limit", "value"],
  "shape.picked": ["shape"],
  "page.viewed": ["page"],
  "error.shown": ["code"],
  "team.signed_in": ["level", "people"],
  "team.signed_out": ["reached"],
  "team.sign_in_refused": ["code"],
  "team.level_lowered": ["to"],
  "team.refused": ["needs", "has"],
  "lines.read": ["ok", "lines", "changed", "problems", "sent"],
  "line.asked": ["from"],
};

const CODE = /^[a-z0-9][a-z0-9_.:-]{0,39}$/;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const KEPT = 1000;
const BATCH = 200;
const MINUTE = 60_000;
/** Sensei takes six calls a minute from a key. Genba makes five at most, and a batch that is not full waits this long after the last call. */
const CALLS_A_MINUTE = 5;
const GAP = 30_000;

export interface About {
  line?: string | null;
  rule_id?: string | null;
  run_id?: string | null;
  station?: string | null;
}

interface Stored extends TelemetryEvent {
  sent: SentState;
}

interface Settings {
  install: string;
  /** What the switch in Settings says. Null: never touched. */
  switch_on: boolean | null;
  recorded: number;
  sent: number;
  dropped: number;
  last_sent_at: string | null;
}

export interface TelemetryOptions {
  /** Genba's data folder. */
  dir: string;
  env: Record<string, string | undefined>;
  demo: boolean;
  version: string;
  now?: () => Date;
  /** Told when an event was recorded, so a page that shows them can read again. */
  onRecord?: () => void;
}

export class Telemetry {
  readonly #options: TelemetryOptions;
  readonly #now: () => Date;
  #settings: Settings;
  #events: Stored[];
  #writeTimer: NodeJS.Timeout | undefined;
  #sending = false;
  #retryAt = 0;
  #wait = MINUTE;
  /** When the calls of the last minute were made. */
  #calls: number[] = [];

  constructor(options: TelemetryOptions) {
    this.#options = options;
    this.#now = options.now ?? (() => new Date());
    const read = readJson<Partial<Settings>>(this.#settingsFile, {});
    this.#settings = {
      install: read.install ?? randomUUID(),
      switch_on: read.switch_on ?? null,
      recorded: read.recorded ?? 0,
      sent: read.sent ?? 0,
      dropped: read.dropped ?? 0,
      last_sent_at: read.last_sent_at ?? null,
    };
    this.#events = readJson<Stored[]>(this.#eventsFile, []);
  }

  get #settingsFile(): string {
    return join(this.#options.dir, "telemetry.json");
  }

  get #eventsFile(): string {
    return join(this.#options.dir, "telemetry-events.json");
  }

  /** What turned usage events off, or null when they are on. The environment wins over the switch. */
  #offBy(): TelemetryState["off_by"] {
    const env = this.#options.env;
    if ((env.GENBA_TELEMETRY ?? "").toLowerCase() === "off") return "GENBA_TELEMETRY";
    if (env.DO_NOT_TRACK === "1") return "DO_NOT_TRACK";
    return this.#settings.switch_on === false ? "switch" : null;
  }

  get on(): boolean {
    return this.#offBy() === null;
  }

  /** Records one event. Does nothing when usage events are off. */
  record(kind: EventKind, about: About = {}, data: Record<string, unknown> = {}): void {
    if (!this.on || !EVENT_KINDS.includes(kind)) return;
    const event: Stored = {
      id: randomUUID(),
      at: this.#now().toISOString(),
      kind,
      line: id(about.line),
      rule_id: id(about.rule_id),
      run_id: id(about.run_id),
      station: id(about.station),
      data: allowed(kind, data),
      sent: this.#options.demo ? "kept_here" : "waiting",
    };
    this.#events.push(event);
    this.#settings.recorded += 1;
    while (this.#events.length > KEPT) {
      // The oldest goes. One that was never sent is counted as dropped.
      if (this.#events.shift()?.sent === "waiting") this.#settings.dropped += 1;
    }
    this.#saveSoon();
    this.#options.onRecord?.();
  }

  state(): TelemetryState {
    const offBy = this.#offBy();
    const waiting = this.#events.filter((event) => event.sent === "waiting").length;
    const demo = this.#options.demo;
    return {
      on: offBy === null,
      off_by: offBy,
      can_switch: offBy === null || offBy === "switch",
      never_sent: demo,
      sentence:
        offBy === "switch"
          ? "Usage events are off. Nothing is recorded and nothing is sent."
          : offBy !== null
            ? `Usage events are off because ${offBy} is set. Nothing is recorded and nothing is sent.`
            : demo
              ? "This is a demo. Usage events are recorded here so you can see them, and are never sent."
              : "Usage events are on. They say what was done in Genba, never what was in an issue, a change or the code.",
      install: this.#settings.install,
      recorded: this.#settings.recorded,
      sent: this.#settings.sent,
      waiting,
      dropped: this.#settings.dropped,
      last_sent_at: this.#settings.last_sent_at,
    };
  }

  /** The events kept here, newest first. */
  list(limit: number, cursor: number): Page<TelemetryEventView> {
    const newest = [...this.#events].reverse();
    const items = newest.slice(cursor, cursor + limit);
    return { items, next: cursor + limit < newest.length ? String(cursor + limit) : null, total: newest.length };
  }

  /** The switch in Settings. Turning it off also lets go of what was waiting to be sent. */
  setSwitch(on: boolean): void {
    this.#settings.switch_on = on;
    if (!on) {
      for (const event of this.#events) {
        if (event.sent === "waiting") {
          event.sent = "dropped";
          this.#settings.dropped += 1;
        }
      }
    }
    this.save();
  }

  /**
   * Sends what waits, one batch. Never throws: when Sensei has no route for
   * events yet, or cannot be reached, they stay and are tried again later,
   * each time after a longer wait. When Sensei refuses them they are dropped.
   * Answers whether anything was tried.
   */
  async flush(client: SenseiClient | null): Promise<boolean> {
    if (!client || !this.on || this.#options.demo || this.#sending) return false;
    if (this.#now().getTime() < this.#retryAt) return false;
    const batch = this.#events.filter((event) => event.sent === "waiting").slice(0, BATCH);
    if (batch.length === 0) return false;
    // A backlog goes in full batches, a few a minute. A handful of events waits for more to send with.
    const now = this.#now().getTime();
    this.#calls = this.#calls.filter((at) => now - at < MINUTE);
    if (this.#calls.length >= CALLS_A_MINUTE) return false;
    const last = this.#calls.at(-1);
    if (batch.length < BATCH && last !== undefined && now - last < GAP) return false;
    this.#calls.push(now);
    this.#sending = true;
    try {
      const events = batch.map(({ sent: _sent, ...event }) => event);
      const answer = await client.sendEvents({ client: "genba", version: this.#options.version, install: this.#settings.install, events });
      const dropped = Math.min(batch.length, Math.max(0, answer?.dropped ?? 0));
      // Sensei says how many it did not keep, not which. Only when it kept none is each one known to be dropped.
      for (const event of batch) event.sent = dropped === batch.length ? "dropped" : "sent";
      this.#settings.sent += batch.length - dropped;
      this.#settings.dropped += dropped;
      this.#settings.last_sent_at = this.#now().toISOString();
      this.#wait = MINUTE;
      // The account has usage events off on Sensei: nothing is kept there, so Genba asks again only after an hour.
      if (answer?.off === true) this.#retryAt = now + 60 * MINUTE;
    } catch (thrown) {
      const problem = toProblem(thrown, "");
      if (problem.missing || problem.passing) {
        this.#retryAt = this.#now().getTime() + this.#wait;
        this.#wait = Math.min(this.#wait * 2, 60 * MINUTE);
      } else {
        for (const event of batch) event.sent = "dropped";
        this.#settings.dropped += batch.length;
      }
    } finally {
      this.#sending = false;
      this.save();
    }
    return true;
  }

  #saveSoon(): void {
    if (this.#writeTimer) return;
    this.#writeTimer = setTimeout(() => this.save(), 500);
    this.#writeTimer.unref();
  }

  /** Writes what is kept to the data folder now. */
  save(): void {
    clearTimeout(this.#writeTimer);
    this.#writeTimer = undefined;
    writeJson(this.#settingsFile, this.#settings);
    writeJson(this.#eventsFile, this.#events);
  }
}

/** Nothing that looks like a key is ever kept, wherever it came from. */
const looksSecret = (value: string): boolean => /^(amfs|sk|ghp|gho|ghs|github_pat)_/i.test(value);

function id(value: string | null | undefined): string | null {
  return typeof value === "string" && ID.test(value) && !looksSecret(value) ? value : null;
}

/** Only the fields the kind may hold, and only numbers, true or false, and short codes. */
function allowed(kind: EventKind, data: Record<string, unknown>): EventData {
  const out: EventData = {};
  for (const field of ALLOWED[kind]) {
    const value = data[field];
    if (typeof value === "boolean") out[field] = value;
    else if (typeof value === "number" && Number.isFinite(value)) out[field] = Math.round(value * 100) / 100;
    else if (typeof value === "string" && CODE.test(value) && !looksSecret(value)) out[field] = value;
  }
  return out;
}

/** The fields each kind of event may hold, for `docs/telemetry.md` and its test. */
export const ALLOWED_FIELDS: Readonly<Record<EventKind, readonly string[]>> = ALLOWED;
