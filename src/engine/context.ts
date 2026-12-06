/**
 * Everything one running Genba holds: the folder it runs in, its data
 * folder, the sign-in, the client, what Sensei can do, and what it last
 * read from Sensei. The read model and the actions all work on this.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { Schedule } from "@senselab-ai/sensei";
import type { SignIn } from "../shared/api.js";
import type { Viewer } from "../shared/team.js";
import type { LinesSource } from "../lines/git.js";
import type { Team } from "../team/team.js";
import type { Line, Problem } from "../shared/lines.js";
import { DataFolder, type LineRecord } from "../data/state.js";
import type { KeptPeople } from "../floor/people.js";
import { FloorStore } from "../floor/store.js";
import { compile, type Compiled, type CompileFor, type StationRef } from "../lines/compile.js";
import { LinesFolder } from "../lines/folder.js";
import { lineAgent } from "../lines/names.js";
import { stepAsks, waitsAt } from "../lines/who.js";
import { notSignedIn, Refusal } from "../refusal.js";
import { describe, NOTHING_KNOWN, type Have } from "../sensei/abilities.js";
import type { SenseiClient } from "../sensei/client.js";
import type { Agent, Me, Repo, Rule, Source } from "../sensei/types.js";
import type { Env } from "../signin/config.js";
import { Telemetry } from "../telemetry/telemetry.js";
import { Hub } from "./hub.js";

export interface ContextOptions {
  /** The folder Genba runs in. Lines are in `lines/` under it. */
  dir: string;
  /** Genba's own data folder. */
  dataDir: string;
  demo: boolean;
  version: string;
  env: Env;
  home: string;
  now?: () => Date;
  /** Where the lines are read from, when that is not `dir`: the copy of a lines repository. */
  linesDir?: string;
}

/** A line as Genba knows it: its file, what it compiles to, and what Genba keeps of it. */
export interface KnownLine {
  id: string;
  name: string;
  /** Null: there is no file here. The line is known from what was pushed. */
  file: string | null;
  line: Line | null;
  problems: Problem[];
  compiled: Compiled | null;
  record: LineRecord;
  /** The line's saved agent on Sensei. */
  parent: string;
  /** The stations items are read by: what was pushed, else what the file says. */
  stations: StationRef[];
}

export class Context {
  readonly dir: string;
  readonly demo: boolean;
  readonly version: string;
  readonly env: Env;
  readonly home: string;
  readonly data: DataFolder;
  readonly folder: LinesFolder;
  readonly telemetry: Telemetry;
  readonly store = new FloorStore();
  readonly hub = new Hub();
  readonly now: () => Date;

  /** The team, on a server. Null on one machine: there everything is allowed and nobody signs in to Genba. */
  team: Team | null = null;
  /** On a server: the person the request at hand is from. Views read it to say "you". */
  readonly viewer = new AsyncLocalStorage<Viewer>();
  /** Set when the lines are kept in a git repository the server reads. */
  repo: LinesSource | null = null;

  signIn: SignIn;
  client: SenseiClient | null = null;
  me: Me | null = null;
  have: Have = { ...NOTHING_KNOWN };
  checked_at: string | null = null;

  /** What Genba last read of Sensei's own lists. Null: not read, or Sensei has no such list. */
  lists: { agents: Agent[] | null; rules: Rule[] | null; schedules: Schedule[] | null; sources: Source[] | null } = {
    agents: null,
    rules: null,
    schedules: null,
    sources: null,
  };
  /** The repositories as Sensei lists them, read for one thing: whether merging is switched on for each. Null: not read. */
  repos: Repo[] | null = null;
  /** The account's people, as last read. Null: not read, or Sensei has no such list. */
  people: KeptPeople | null = null;
  /** Names Sensei gave for people its list does not hold: the few asked from here beyond the 200 listed. Bounded. */
  named = new Map<string, string | null>();
  /** When Genba last heard from Sensei. */
  read_at: string | null = null;
  /** Set while Sensei cannot be reached: what is shown may be old. */
  stale: string | null = null;
  /** Lines Genba is trying to stop, where Sensei has not taken the pause yet: the line, and what Sensei said. */
  readonly stopping = new Map<string, string>();
  /** Lines Genba tried to send again by itself, as it was sent and how often: it tries a few times, then leaves it to a person. */
  readonly reread = new Map<string, number>();
  /** Set once this Sensei refused `title` in a step's policy: lines are compiled without it while the server runs. */
  noTitle = false;

  /** For each line: what is being done to it now, so the next thing waits its turn. */
  #turns = new Map<string, Promise<unknown>>();

  #compiled = new Map<string, { text: string; for: string; compiled: Compiled }>();

  constructor(options: ContextOptions) {
    this.dir = options.dir;
    this.demo = options.demo;
    this.version = options.version;
    this.env = options.env;
    this.home = options.home;
    this.now = options.now ?? (() => new Date());
    this.data = new DataFolder(options.dataDir);
    this.folder = new LinesFolder(options.linesDir ?? options.dir);
    this.telemetry = new Telemetry({
      dir: options.dataDir,
      env: options.env,
      demo: options.demo,
      version: options.version,
      now: this.now,
      onRecord: () => this.hub.changed("telemetry"),
    });
    this.signIn = { state: "no_key", sentence: "Genba has no Sensei key yet. Save a key in Settings.", key_from: null, sensei_url: "" };
    this.folder.refresh();
  }

  /**
   * Does one thing to a line at a time. Stopping a line, resuming it and
   * changing what it may do each wait for the one before, so the second
   * sees what the first did.
   */
  turn<T>(line: string, work: () => Promise<T>): Promise<T> {
    const before = this.#turns.get(line) ?? Promise.resolve();
    const mine = before.then(work, work);
    const settled = mine.then(
      () => undefined,
      () => undefined,
    );
    this.#turns.set(line, settled);
    void settled.then(() => {
      if (this.#turns.get(line) === settled) this.#turns.delete(line);
    });
    return mine;
  }

  /** The client, or a refusal a person can read when there is no sign-in. */
  must(): SenseiClient {
    if (!this.client) throw notSignedIn();
    return this.client;
  }

  /**
   * Does what a person does to an item on Sensei: answer, say, ask someone,
   * cancel, say how it turned out, send an item. On one machine that is the
   * one client. On a server it goes out with the key of the person the
   * request is from, and with no other: without a person it is refused, so
   * a person's write can never go out as the server.
   */
  write<T>(work: (client: SenseiClient) => Promise<T>): Promise<T> {
    if (!this.team) return work(this.must());
    const viewer = this.viewer.getStore();
    if (!viewer) return Promise.reject(new Refusal("sign_in_again", "Sign in to do this.", 401));
    return this.team.as(viewer.id, work);
  }

  /**
   * Lines compile for the Sensei there is. Until Genba has asked, it
   * compiles for one that has the contract: the plan is checked again
   * before anything is pushed.
   */
  get stepPolicy(): boolean {
    return this.have.step_policy !== false;
  }

  /**
   * Who Sensei is told to ask at each step of a line, and what to say when
   * it is not told. Only on a server, for a line that names someone, and
   * only where Sensei asks by itself. While Genba does not know that, or
   * has not read the people, what was sent last stands: a line does not
   * read as changed because Sensei could not be reached.
   */
  #asks(id: string, line: Line): { asks: Record<string, string>; note?: string } {
    if (!this.team || !line.asks?.length) return { asks: {} };
    const can = this.stepPolicy ? this.have.asks_policy : false;
    if (can === true && this.people) return { asks: stepAsks(this, line) };
    const note = can === true ? undefined : describe(this.have).find((one) => one.id === "asks_policy")?.sentence;
    if (can === false) return { asks: {}, note };
    const steps = new Set(waitsAt(line).map((one) => one.step));
    const sent = Object.entries(this.data.line(id).pushed?.asks ?? {}).filter(([step]) => steps.has(step));
    return { asks: Object.fromEntries(sent), note };
  }

  /** What a line of this Genba is compiled for: the Sensei there is, and who it asks. */
  compileFor(id: string, line: Line): CompileFor {
    const { asks, note } = this.#asks(id, line);
    return { step_policy: this.stepPolicy, ...(Object.keys(asks).length > 0 ? { asks } : {}), ...(note ? { asks_note: note } : {}), ...(this.noTitle ? { title: false } : {}) };
  }

  #compile(id: string, text: string, line: Line): Compiled {
    const kept = this.#compiled.get(id);
    const sensei = this.compileFor(id, line);
    const key = JSON.stringify(sensei);
    if (kept && kept.text === text && kept.for === key) return kept.compiled;
    const compiled = compile(line, sensei);
    this.#compiled.set(id, { text, for: key, compiled });
    return compiled;
  }

  line(id: string): KnownLine | undefined {
    const file = this.folder.get(id);
    const record = this.data.line(id);
    if (!file && !record.pushed) return undefined;
    const compiled = file?.line ? this.#compile(id, file.text, file.line) : null;
    return {
      id,
      name: file?.line?.name ?? record.pushed?.name ?? id,
      file: file?.file ?? null,
      line: file?.line ?? null,
      problems: file?.problems ?? [],
      compiled,
      record,
      parent: lineAgent(id),
      stations: record.pushed?.stations ?? compiled?.stations ?? [],
    };
  }

  /** Every line with a file here, then every line that was pushed and has no file any more. */
  lines(): KnownLine[] {
    const ids = new Set(this.folder.all().map((file) => file.id));
    for (const id of this.data.known()) {
      if (this.data.line(id).pushed) ids.add(id);
    }
    return [...ids].sort().flatMap((id) => this.line(id) ?? []);
  }

  /** The rule and the schedule Sensei has for a line, from what was last read. */
  starts(line: KnownLine): { rule: Rule | null; schedule: Schedule | null } {
    return {
      rule: this.lists.rules?.find((rule) => rule.start?.agent === line.parent) ?? null,
      schedule: this.lists.schedules?.find((schedule) => schedule.agent === line.parent) ?? null,
    };
  }
}
