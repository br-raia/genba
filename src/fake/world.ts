/**
 * What the fake Sensei holds, all in memory: agents, runs, events, pull
 * requests, repositories and their issues. The parts that act on it are in
 * `runs.ts`, `rules.ts` and `schedules.ts`.
 */
import type { Schedule } from "@senselab-ai/sensei";
import type { Merge, Reverted } from "../sensei/merge.js";
import type { Definition, PullRequest, Repo, Run, RunEvent, RunItem } from "../sensei/types.js";
import { isFinished } from "../sensei/types.js";
import { createHash } from "node:crypto";
import { Clock } from "./clock.js";
import { draftScript } from "./draft.js";

/** A commit in full, as GitHub names one: forty letters of hex that begin with the short name a run gives. */
export function fullSha(short: string): string {
  const hex = /^[0-9a-f]{1,40}$/.test(short) ? short : "";
  return (hex + createHash("sha1").update(short).digest("hex")).slice(0, 40);
}

/** The contract's parts, each of which a test can switch off. */
export interface Parts {
  /** A1 and A2: a step's `policy`, and `pr_number` and `commit` in what a step hands on. */
  step_policy: boolean;
  /** B1 and B2. */
  sources: boolean;
  /** B3 and B4. */
  rules: boolean;
  /** C: `GET /v1/me`. */
  me: boolean;
  /** C: `pull_request` on a run. */
  pull_request: boolean;
  /** D. */
  client_events: boolean;
  /** `GET /v1/people` and `POST /v1/runs/{id}/ask`: handing a waiting run's question to someone else. */
  people: boolean;
  /** `merge` and `reverted` on a run, the routes that allow a merge and ask for a revert, and `can.merge` on a repository. Off: a Sensei without merging, or one whose deployment turned it off. */
  merge: boolean;
  /** `because` on `merge`: why an allowance lapsed or was refused, as a code. Off: a Sensei from before that key. */
  merge_because: boolean;
  /** `asks` in a run's policy, on a rule and on a step: Sensei asks that person itself when the run waits. */
  asks_policy: boolean;
  /** `title` in a step's policy: the title of the pull request and its commit. Off: a Sensei from before that key, which refuses a definition that has it. */
  title_policy: boolean;
}

export const ALL_PARTS: Parts = {
  step_policy: true,
  sources: true,
  rules: true,
  me: true,
  pull_request: true,
  client_events: true,
  people: true,
  merge: true,
  merge_because: true,
  asks_policy: true,
  title_policy: true,
};

export interface ScriptFile {
  path: string;
  added: number;
  removed: number;
}

/** What one station does with one item. Everything has a default. */
export interface StepScript {
  /** How long it works. */
  seconds?: number;
  usd?: number;
  /**
   * `send_back`: an agent station says the item does not pass.
   * `unverified`: a change that did not pass its check, so it waits for a person.
   * `ask`: an agent stops before a tool action.
   */
  end?: "pass" | "send_back" | "fail" | "unverified" | "ask";
  /** For `send_back` the reason handed on, for `fail` the error. */
  why?: string;
  summary?: string;
  /** Fields of the output, by name. */
  output?: Record<string, unknown>;
  /**
   * What the model hands in, whatever shape the definition asks for. Sensei
   * holds it against the shape: one that does not fit is sent back to the
   * model, and a model that never hands in one that fits uses up its steps,
   * so the run fails with `budget_steps` and has no output.
   */
  raw?: unknown;
  /**
   * With `raw`: the output is handed back as it is, unchecked. The Sensei
   * Genba was held against never does this. It is here so that Genba's own
   * check of what comes back is tested too.
   */
  unchecked?: boolean;
  /** What it checked and what it is not sure of. Only of a step that does not change a repository: Sensei gives a change its check instead. */
  evidence?: string[];
  not_sure?: string[];
  /**
   * For a change to a repository: what Sensei says of its check, as the
   * run's `verification` carries it. `level` is how far a verified check
   * goes: `proven` when a test shows the new code works, `existing_only`
   * when the tests that were there pass and nothing checks the new code.
   */
  check?: { summary?: string; level?: "proven" | "existing_only"; label?: string };
  files?: ScriptFile[];
  patch?: string;
  ask?: { tool: string; action: string; arguments?: Record<string, unknown>; why?: string };
  /** What it says it is doing, in order, spread over the time it works. */
  doing?: string[];
  /** What becomes of the pull request it opens: merged or closed after a while, or its checks fail from the start. */
  fate?: { after_s: number; state: "merged" | "closed" } | { checks: "failing" };
  /** For `fail`: the reason as a code, written before the words as Sensei writes one (`tests_failed: ...`). */
  code?: string;
}

export interface SavedAgent {
  name: string;
  versions: { version: number; definition: Definition; text: string; source: string; created_at: string }[];
}

export interface Issue {
  number: number;
  title: string;
  body: string;
  labels: string[];
  assignees: string[];
  author: string | null;
  author_may_ask: boolean;
  why_not: string | null;
  comments: { author: string | null; body: string }[];
  created_at: string;
  updated_at: string;
}

/** A pull request as it is on GitHub, and beside it what Sensei last read of it. */
export interface Pull extends PullRequest {
  where: string;
  branch: string;
  draft: boolean;
  closes: number | null;
  /** What Sensei read when it last looked. Null: it has not looked yet, and a run says `unread`. */
  seen: Pick<PullRequest, "state" | "checks" | "merged_at" | "closed_at"> | null;
  read_at: string | null;
  /** Its head commit in full, and the branch it would merge into. */
  head: string;
  base: string;
  title: string | null;
  /** The latest allowance to merge it, or to merge the pull request that reverts it. */
  allowance: Merge | null;
  /** Whether its change was reverted, once it is merged. */
  reverted: Reverted | null;
  /** Set on a pull request that reverts another: that one's address. */
  reverts: string | null;
  conflicts: boolean;
  /** What the merge commit says, once Sensei merged it. */
  message: string | null;
}

/**
 * When Sensei reads a pull request again. `at_once`: before it answers, so
 * a run always shows it as it is. `late`: after it answers, so a run shows
 * what was read the time before, and `unread` the first time. `never`: a
 * run always says `unread`.
 */
export type PullReads = "at_once" | "late" | "never";

/** A run and what the fake needs to move it. */
export interface Kept {
  run: Run;
  kind: "steps" | "repo" | "agent";
  definition: Definition;
  script: StepScript;
  /** Raised whenever the run changes course, so what was due for the old course is dropped. */
  phase: number;
  /** For a run with steps: the index of the step it is at, each step's run, and what steps handed on. */
  at_step: number;
  children: Record<string, string>;
  scope: Record<string, unknown>;
  summary: { id: string; status: string; runs?: string[]; output?: unknown }[];
  /** The address of the pull request it opened or worked on. */
  pull: string | null;
  /** When it last began to work, on the fake's clock. */
  working_since?: number;
  /** The child whose wait the parent has already written a `waiting` event for. */
  told_waiting: string | null;
  rule_id: string | null;
  item: RunItem | null;
}

/** A person of the account. `name` is as it was typed: one that is an email address is never answered. */
export interface FakePerson {
  id: string;
  name: string | null;
  /** A raw word: `admin`, `developer`, `user`, `ops`, `security`. */
  role: string;
  removed: boolean;
  /** Set for a person of another account than the fake's own: they can sign in, and are in no list here. */
  account?: string;
}

/** A key the fake takes, beside the one it was made with: the key the sign-in made for a person. */
export interface FakeKey {
  id: string;
  key: string;
  person: string;
  kind: "person";
  name: string | null;
  /** When it ends, on the fake's clock. */
  until: number;
  /** True: it was switched off, by a newer key of the same grant, on the Keys page, or at sign out. */
  off: boolean;
  grant: string | null;
  /** The project it is for: the account's default when it was made. Null: the account had none. */
  project: { id: string; name: string; slug: string } | null;
}

export const ACCOUNT_ID = "00000000-0000-4000-8000-0000000acc01";
export const USER_ID = "00000000-0000-4000-8000-00000000a11a";
export const PROJECT_ID = "00000000-0000-4000-8000-0000000b0b0b";

export class World {
  readonly clock: Clock;
  readonly parts: Parts;
  readonly agents = new Map<string, SavedAgent>();
  readonly runs = new Map<string, Kept>();
  /** Every run's id, oldest first. */
  readonly order: string[] = [];
  /** The runs with no parent that have not finished. */
  readonly open = new Set<string>();
  /**
   * Every computer is taken. Sensei has four on a host, and a run that
   * needs one stays queued until one is free, for as long as that takes.
   * A run with steps holds none.
   */
  computers_full = false;
  readonly events = new Map<string, RunEvent[]>();
  readonly pulls = new Map<string, Pull>();
  readonly scripts = new Map<string, StepScript>();
  readonly repos: Repo[] = [];
  readonly issues = new Map<string, Issue[]>();
  readonly schedules = new Map<string, Schedule>();
  /** The account's people. The first made the key. */
  readonly people: FakePerson[] = [{ id: USER_ID, name: "Ana Lima", role: "admin", removed: false }];
  /** The person who made the key. Null: nobody did. */
  keyMaker: string | null = USER_ID;
  /** The keys the sign-in made, by their text. */
  readonly keys = new Map<string, FakeKey>();
  /** The person whose own key the call at hand came with. Null: it came with the fake's first key. */
  acting: string | null = null;
  readonly project = { id: PROJECT_ID, name: "Acme", slug: "acme" };
  /** The account's default project: the one a key the sign-in makes is for. Null: the account has none. */
  defaultProject: { id: string; name: string; slug: string } | null = this.project;
  /** Seconds a wait takes to show on a run's timeline. More than none: a question asked at once is refused, as on a slow Sensei. */
  waitShowsAfter_s = 0;
  credits_usd = 212.4;
  pullReads: PullReads = "at_once";
  /** Called when a run that has no parent finishes. */
  onEnd: (kept: Kept) => void = () => undefined;
  /** Called when a pull request changed on GitHub: its state, its checks, or its head commit (`sensei_head` when Sensei itself pushed). */
  onPull: (pull: Pull, how: "state" | "checks" | "head" | "sensei_head") => void = () => undefined;
  /** Called before a run's pull request is said: what Sensei's worker would have found by now is settled. */
  onRead: (pull: Pull) => void = () => undefined;
  #ids = 0;
  #pullNumbers = new Map<string, number>();

  constructor(start: number, parts: Parts) {
    this.clock = new Clock(start);
    this.parts = parts;
  }

  /** Ids look like Sensei's and are the same on every start, so tests can name them. */
  id(): string {
    this.#ids += 1;
    return `00000000-0000-4000-8000-${this.#ids.toString(16).padStart(12, "0")}`;
  }

  nextPull(where: string): number {
    const issues = this.issues.get(where) ?? [];
    const highest = issues.reduce((most, issue) => Math.max(most, issue.number), 0);
    const next = Math.max(this.#pullNumbers.get(where) ?? 0, highest) + 1;
    this.#pullNumbers.set(where, next);
    return next;
  }

  definition(name: string): Definition | undefined {
    return this.agents.get(name)?.versions.at(-1)?.definition;
  }

  /** Why a person cannot be asked: nobody of this account has the id (or they were removed), or their role answers nothing. Null: they can. */
  cannotAnswer(id: string): "no_person" | "cannot_answer" | null {
    const found = this.people.find((one) => one.id.toLowerCase() === id.toLowerCase() && !one.removed && !one.account);
    if (!found) return "no_person";
    return found.role === "admin" || found.role === "developer" ? null : "cannot_answer";
  }

  /** What an agent with no script of its own does. The demo sets it, so a line made in it has work to show. */
  unscripted: ((kind: "agent" | "repo" | "steps", issue: number | null) => StepScript) | undefined;

  /**
   * What a run of a definition sent with the request does: the definition
   * has no name, so no script is kept under one. Genba sends one such run,
   * to draft a line from a sentence.
   */
  oneOff: (input: Record<string, unknown>) => StepScript = draftScript;

  /** The script for a station's agent on an item: the item's own, else the agent's, else nothing set. */
  script(agent: string, issue: number | null, kind: "agent" | "repo" | "steps" = "agent"): StepScript {
    return (issue !== null ? this.scripts.get(`${agent}#${issue}`) : undefined) ?? this.scripts.get(agent) ?? this.unscripted?.(kind, issue) ?? {};
  }

  emit(runId: string, kind: string, data: Record<string, unknown>): RunEvent {
    const list = this.events.get(runId) ?? [];
    const event: RunEvent = { seq: list.length + 1, kind, attempt: this.runs.get(runId)?.run.attempts ?? 1, data, at: this.clock.iso() };
    list.push(event);
    this.events.set(runId, list);
    return event;
  }

  /** The run as the API answers it. Fields of a part that is off are left out, as on a Sensei without it. */
  public(kept: Kept, withSteps = false): Run {
    const run: Run = { ...kept.run, ask: kept.run.status === "waiting" ? kept.run.ask : null };
    if (this.parts.rules) {
      run.rule_id = kept.rule_id;
      run.item = kept.item;
    }
    if (this.parts.pull_request) run.pull_request = this.#pullOf(kept);
    if (this.parts.merge) {
      // The two keys are on a run and on each of its steps. Without a pull request both are null.
      const pull = kept.pull ? this.pulls.get(kept.pull) : undefined;
      if (pull) this.onRead(pull);
      run.merge = pull?.allowance ? this.sayMerge(pull.allowance) : null;
      run.reverted = pull?.reverted ? { ...pull.reverted } : null;
    }
    // A queued run that needs a computer says what it waits on. A run with steps holds none.
    if (run.status === "queued" && kept.kind !== "steps") run.waiting_on = "computer";
    if (withSteps && kept.kind === "steps") {
      run.steps = Object.values(kept.children).map((id) => this.public(this.runs.get(id) as Kept));
    }
    return run;
  }

  /** An allowance as Sensei says it. A Sensei from before `because` sends no such key. */
  sayMerge(merge: Merge): Record<string, unknown> {
    const { because, ...rest } = merge;
    return this.parts.merge_because ? { ...rest, because } : rest;
  }

  /** A run's pull request as Sensei says it: what it last read, read again when a client reads the run. */
  #pullOf(kept: Kept): PullRequest | null {
    const pull = kept.pull ? this.pulls.get(kept.pull) : undefined;
    if (!pull) return null;
    const look = (): void => {
      pull.seen = { state: pull.state, checks: pull.checks, merged_at: pull.merged_at, closed_at: pull.closed_at };
      pull.read_at = this.clock.iso();
    };
    if (this.pullReads === "at_once") look();
    const seen = pull.seen;
    const answer: PullRequest = seen
      ? { url: pull.url, number: pull.number, ...seen, read_at: pull.read_at }
      : { url: pull.url, number: pull.number, state: "unread", checks: "unread", merged_at: null, closed_at: null, read_at: null };
    if (this.pullReads === "late") look();
    return answer;
  }

  /** Runs with no parent that are queued or running: what Sensei's limit of 20 counts. */
  busy(): number {
    let count = 0;
    for (const id of this.open) {
      const status = this.runs.get(id)?.run.status;
      if (status === "queued" || status === "running") count += 1;
    }
    return count;
  }

  /** Call after a run with no parent changed: keeps `open` right and tells who listens when it ended. */
  settled(kept: Kept): void {
    if (kept.run.parent_run_id || !isFinished(kept.run)) return;
    this.open.delete(kept.run.id);
    this.onEnd(kept);
  }
}
