/**
 * What Genba remembers of the items it has seen, in memory. It is bounded:
 * at most `maxItems` items, the detail of only the newest few, and every
 * text cut short. What an item added to a day's numbers stays in the
 * numbers when the item itself is let go.
 */
import type { ItemBrief, ItemState } from "../shared/api.js";
import type { StationRef } from "../lines/compile.js";
import { RECENT_ITEMS } from "../shared/rules.js";
import { mergeOf, revertedOf, type Merge, type Reverted } from "../sensei/merge.js";
import type { PullRequest, Run } from "../sensei/types.js";
import { codeOf, cut, fateOf, fingerprint, onlyFateMoved, outline, pullOf, type Detail } from "./read.js";

/** How an item failed, from what Sensei gives. */
export interface Failed {
  /** The step that failed, as Sensei names it. */
  step: string | null;
  /** The code the item's own error starts with: `step_failed`, `budget_usd`. `unknown` when it starts with none. */
  kind: string;
  /** The error of the step that failed, as Sensei gave it. Null: it gave none, or the step was not read yet. */
  reason: string | null;
  /** Whether the step that failed was read, so `reason` is what Sensei has. */
  read: boolean;
}

export interface Item {
  id: string;
  line: string;
  number: number | null;
  /** Other people's text, cut short. */
  title: string | null;
  url: string | null;
  state: ItemState;
  station: string | null;
  since: string | null;
  cost_usd: number;
  worked_s: number;
  asked: number;
  /** False when Sensei did not say how often a person was asked. */
  asked_known: boolean;
  /** True when a station worked on it again after a person said what to change. Null: its stations were not read. */
  corrected: boolean | null;
  /** Set on an item that failed. */
  failed: Failed | null;
  /** True when the item had already ended when Genba first saw it. */
  ended_unseen: boolean;
  /** True when a person said no to its change. Kept on the item, so it holds when the detail is let go. */
  rejected: boolean;
  try: boolean;
  started_at: string;
  run_started_at: string | null;
  finished_at: string | null;
  on_sensei: string | null;
  steps: [id: string, status: string][];
  why: string | null;
  pr_url: string | null;
  /** Whether its pull request opened as a draft. Kept on the item, so it holds when the detail is let go. Null: its stations were not read. */
  draft: boolean | null;
  pull: PullRequest | null;
  /** The latest allowance of a merge, as Sensei says it. Null: none, or this Sensei has no merging. */
  merge: Merge | null;
  /**
   * The latest allowance of the item's own pull request that Genba saw.
   * Sensei's `merge` turns to the pull request that reverts the change
   * once that one is allowed, so who allowed the change is kept here.
   * In memory only: a Genba opened later does not have it.
   */
  allowed: Merge | null;
  /** Whether the change was reverted, as Sensei says it. */
  reverted: Reverted | null;
  outcome: "success" | "failure" | null;
  outcome_note: string | null;
  outcome_at: string | null;
  rule_id: string | null;
  schedule_id: string | null;
  fingerprint: string;
  detail: Detail | null;
  /** The fingerprint the detail was read at. A different one means the detail is old. */
  detail_print: string | null;
  /** What this item added to its day, so it can be taken out again when the item is read anew. */
  counted: Counted | null;
}

export interface StationCount {
  reached: number;
  stopped: number;
  /** Of the items whose station run was read: how many, and their seconds and cost. */
  timed: number;
  seconds: number;
  usd: number;
}

/** One line's numbers for one day. */
export interface Bucket {
  items: number;
  out: number;
  sent_back: number;
  stopped: number;
  cancelled: number;
  usd: number;
  prs: number;
  merged: number;
  /** Pull requests closed without merging, still open, open with failing checks, and with a fate Sensei has not said. */
  closed: number;
  open: number;
  checks_failing: number;
  pr_unknown: number;
  /** Of those merged: reverted afterwards. */
  reverted: number;
  pr_usd: number;
  worked_s: number;
  /** Idle seconds of items that asked a person, and of items that did not. */
  waited_person_s: number;
  waited_other_s: number;
  stations: Record<string, StationCount>;
  /** Why stations sent items back: station id, then reason, then how often. Bounded. */
  whys: Record<string, Record<string, number>>;
}

interface Counted {
  day: string;
  add: Bucket;
}

export interface StoreOptions {
  maxItems?: number;
  maxDetails?: number;
  /** How many days of numbers are kept. */
  days?: number;
}

/** A day in this machine's time, as `2026-12-04`. */
export function dayOf(time: string | number | Date): string {
  const date = new Date(time);
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

const emptyBucket = (): Bucket => ({
  items: 0,
  out: 0,
  sent_back: 0,
  stopped: 0,
  cancelled: 0,
  usd: 0,
  prs: 0,
  merged: 0,
  closed: 0,
  open: 0,
  checks_failing: 0,
  pr_unknown: 0,
  reverted: 0,
  pr_usd: 0,
  worked_s: 0,
  waited_person_s: 0,
  waited_other_s: 0,
  stations: {},
  whys: {},
});

const LIVE: ItemState[] = ["waiting_to_start", "working", "needs_person"];
const MOST_WHYS = 12;
const MOST_RECENT = RECENT_ITEMS;

export const isLive = (item: Pick<Item, "state">): boolean => LIVE.includes(item.state);

export function brief(item: Item): ItemBrief {
  return {
    id: item.id,
    line: item.line,
    ref: item.number !== null ? `#${item.number}` : item.started_at.slice(0, 16).replace("T", " "),
    title: item.title,
    state: item.state,
    station: item.station,
    since: item.since,
    cost_usd: item.cost_usd,
    try: item.try,
    started_at: item.started_at,
    finished_at: item.finished_at,
  };
}

/** A change a person rejected stopped at that person's station, not at the station that made it. */
function rejectedAt(stations: StationRef[], station: string | null): string | null {
  return stations.find((one) => one.kind === "person" && one.step === station)?.id ?? station;
}

export class FloorStore {
  readonly #maxItems: number;
  readonly #maxDetails: number;
  readonly #days: number;
  readonly #items = new Map<string, Item>();
  /** Each line's items that have not finished. */
  readonly #live = new Map<string, Set<string>>();
  readonly #liveTries = new Set<string>();
  /** Each line's last finished items, newest first. A few, for what a line did lately. */
  readonly #recent = new Map<string, string[]>();
  /** Line, then day, then that day's numbers. */
  readonly #buckets = new Map<string, Map<string, Bucket>>();
  /** For each line: items started before this were let go, and are not taken in again. */
  readonly #letGoBefore = new Map<string, string>();
  /** Finished items whose pull request is open, or whose change someone proposes to revert: a merge may be theirs to allow. */
  readonly #open = new Set<string>();
  /** Ids of items with a detail, oldest read first. */
  #detailed: string[] = [];
  #sorted: Item[] | null = null;

  constructor(options: StoreOptions = {}) {
    this.#maxItems = options.maxItems ?? 5000;
    this.#maxDetails = options.maxDetails ?? 300;
    this.#days = options.days ?? 90;
  }

  get size(): number {
    return this.#items.size;
  }

  get detailed(): number {
    return this.#detailed.length;
  }

  get(id: string): Item | undefined {
    return this.#items.get(id);
  }

  /** The ids of a line's items that have not finished. */
  live(line: string): string[] {
    return [...(this.#live.get(line) ?? [])];
  }

  /** A line's last finished items, newest first. Tries are not among them. */
  recent(line: string): Item[] {
    return (this.#recent.get(line) ?? []).flatMap((id) => this.#items.get(id) ?? []);
  }

  /** The `created_at` of the newest item of a line that Genba holds. Empty when it holds none. */
  newest(line: string): string {
    let newest = "";
    for (const id of [...this.live(line), ...(this.#recent.get(line) ?? [])]) {
      const at = this.#items.get(id)?.started_at ?? "";
      if (at > newest) newest = at;
    }
    return newest;
  }

  /** Every item that has not finished, over all lines, tries among them. */
  allLive(): Item[] {
    const out: Item[] = [];
    for (const ids of [...this.#live.values(), this.#liveTries]) {
      for (const id of ids) out.push(this.#items.get(id) as Item);
    }
    return out;
  }

  /** Finished items with an open pull request, or with one open that reverts their change. Tries are not among them. */
  withOpenPull(): Item[] {
    return [...this.#open].flatMap((id) => this.#items.get(id) ?? []);
  }

  /** Every item, newest first. Sorted once, and again only after something came or went. */
  all(): Item[] {
    this.#sorted ??= [...this.#items.values()].sort((a, b) => b.started_at.localeCompare(a.started_at));
    return this.#sorted;
  }

  /**
   * Takes in a run as a list gives it. Returns the item and whether
   * anything about it changed, or null for a run that is not kept.
   */
  take(
    line: string,
    run: Run,
    stations: StationRef[],
    seenAt: string,
    opening = false,
  ): { item: Item; changed: boolean; fresh: boolean; /** Only what became of the pull request moved. */ fate_only: boolean } | null {
    const before = this.#items.get(run.id);
    const print = fingerprint(run);
    if (before && before.fingerprint === print) return { item: before, changed: false, fresh: false, fate_only: false };
    const fateOnly = before !== undefined && onlyFateMoved(before.fingerprint, print);
    if (!before && run.created_at <= (this.#letGoBefore.get(line) ?? "")) return null;

    const read = outline(run, stations);
    const issue = run.item ?? null;
    const input = (run.input?.issue ?? null) as { number?: unknown; title?: unknown; url?: unknown } | null;
    const number = issue?.number ?? (typeof input?.number === "number" ? input.number : null);
    const rejected = (before?.rejected === true || before?.detail?.rejected === true) && read.state === "failed";
    const state = rejected ? "sent_back" : read.state;
    const since =
      state === before?.state && read.station === before.station
        ? before.since
        : run.finished_at ?? (state === "working" ? (run.started_at ?? seenAt) : state === "waiting_to_start" ? run.created_at : seenAt);
    // A Sensei that leaves the key out of one answer has not said the allowance is gone.
    const merge = mergeOf(run) ?? ("merge" in run ? null : (before?.merge ?? null));
    const item: Item = {
      id: run.id,
      line,
      number,
      title: cut(issue?.title ?? input?.title, 200),
      url: cut(issue?.url ?? input?.url, 300),
      state,
      station: rejected ? rejectedAt(stations, read.station) : read.station,
      since,
      cost_usd: run.usage?.usd ?? 0,
      worked_s: run.usage?.seconds ?? 0,
      asked: (run.usage?.asked as number | undefined) ?? 0,
      asked_known: typeof run.usage?.asked === "number",
      corrected: before?.corrected ?? null,
      failed: state === "failed" ? { step: read.failed_step, kind: codeOf(run.error) ?? "unknown", reason: before?.failed?.reason ?? null, read: before?.failed?.read ?? false } : null,
      ended_unseen: before ? before.ended_unseen : opening && !LIVE.includes(state),
      rejected,
      try: run.policy?.dry_run === true,
      started_at: run.created_at,
      run_started_at: run.started_at,
      finished_at: run.finished_at,
      on_sensei: cut(run.url, 300),
      steps: read.steps,
      why: before?.detail?.why ?? read.why,
      pr_url: read.pr_url ?? before?.pr_url ?? null,
      draft: before?.draft ?? null,
      // A Sensei that leaves the key out of one answer has not said the pull request is gone.
      pull: pullOf(run) ?? ("pull_request" in run ? null : (before?.pull ?? null)),
      // The same holds for the two keys of merging: left out of one answer is not taken back.
      merge,
      allowed: merge === null ? null : merge.of === "change" ? merge : (before?.allowed ?? null),
      reverted: revertedOf(run) ?? ("reverted" in run ? null : (before?.reverted ?? null)),
      outcome: run.outcome ?? null,
      outcome_note: cut(run.outcome_note, 300),
      outcome_at: run.outcome_at ?? null,
      rule_id: run.rule_id ?? null,
      schedule_id: run.schedule_id ?? null,
      fingerprint: print,
      detail: before?.detail ?? null,
      // A pull request that was merged or closed leaves what was read of the stations as good as it was.
      detail_print: fateOnly && before.detail_print === before.fingerprint ? print : (before?.detail_print ?? null),
      counted: before?.counted ?? null,
    };
    this.#items.set(item.id, item);
    this.#index(item);
    this.#count(item, stations);
    if (!before) {
      this.#sorted = null;
      this.#trim();
    } else if (this.#sorted) {
      this.#sorted[this.#sorted.indexOf(before)] = item;
    }
    return { item, changed: true, fresh: !before, fate_only: fateOnly };
  }

  /** Keeps what was read of an item's stations. */
  setDetail(id: string, detail: Detail, stations: StationRef[]): Item | undefined {
    const item = this.#items.get(id);
    if (!item) return undefined;
    item.detail = detail;
    item.detail_print = item.fingerprint;
    item.pr_url = detail.pr_url ?? item.pr_url;
    item.draft = detail.draft ?? item.draft;
    if (detail.why) item.why = detail.why;
    item.corrected = detail.corrected;
    if (detail.rejected && item.state === "failed") {
      item.state = "sent_back";
      item.station = rejectedAt(stations, item.station);
      item.failed = null;
      item.rejected = true;
    }
    if (item.failed) item.failed = { ...item.failed, reason: detail.failed_with, read: true };
    if (item.state === "needs_person" && detail.none_waits === true) {
      // Its question was answered a moment ago and Sensei has not said yet that the run goes on. No step waits, so it is not asked about again.
      const at = stations.find((one) => one.id === item.station);
      item.state = "working";
      item.station = stations.find((one) => one.kind !== "person" && one.step === at?.step)?.id ?? item.station;
      item.since = detail.read_at;
    }
    if (item.state === "needs_person" && detail.waiting_since) item.since = detail.waiting_since;
    if (detail.question?.station) item.station = detail.question.station;
    this.#count(item, stations);
    this.#detailed = this.#detailed.filter((other) => other !== id);
    this.#detailed.push(id);
    while (this.#detailed.length > this.#maxDetails) {
      // The oldest detail goes, but never that of an item that is still on a line.
      const index = this.#detailed.findIndex((other) => !isLive(this.#items.get(other) ?? { state: "out" }));
      if (index < 0) break;
      const [gone] = this.#detailed.splice(index, 1);
      const old = this.#items.get(gone);
      if (old) old.detail = null;
    }
    return item;
  }

  /**
   * Keeps what Sensei just answered about an item's merge or its taking
   * back, so the page shows it before the next round reads the item.
   */
  setMerging(id: string, said: { merge?: Merge | null; reverted?: Reverted | null; pull?: PullRequest | null }, stations: StationRef[]): Item | undefined {
    const item = this.#items.get(id);
    if (!item) return undefined;
    if (said.merge !== undefined) item.merge = said.merge;
    if (said.merge !== undefined && said.merge?.of !== "revert") item.allowed = said.merge;
    if (said.reverted !== undefined) item.reverted = said.reverted;
    if (said.pull) item.pull = said.pull;
    this.#index(item);
    this.#count(item, stations);
    return item;
  }

  #index(item: Item): void {
    let live = this.#live.get(item.line);
    if (!live) {
      live = new Set();
      this.#live.set(item.line, live);
    }
    // A try is followed until it ends, but it is not on the line.
    const into = item.try ? this.#liveTries : live;
    if (isLive(item)) into.add(item.id);
    else into.delete(item.id);
    const fate = fateOf(item.pull);
    const open = item.pr_url !== null && (fate === "open" || fate === "checks_failing");
    if (!item.try && !isLive(item) && (open || item.reverted?.state === "proposed")) this.#open.add(item.id);
    else this.#open.delete(item.id);
    if (isLive(item) || item.try || !item.finished_at) return;
    const recent = (this.#recent.get(item.line) ?? []).filter((id) => id !== item.id && this.#items.has(id));
    recent.push(item.id);
    recent.sort((a, b) => (this.#items.get(b)?.finished_at ?? "").localeCompare(this.#items.get(a)?.finished_at ?? ""));
    this.#recent.set(item.line, recent.slice(0, MOST_RECENT));
  }

  // ---------------------------------------------------------------- numbers

  bucket(line: string, day: string): Bucket | undefined {
    return this.#buckets.get(line)?.get(day);
  }

  /** What a line's finished items came to over every day kept: how many ended, how many got through, how many opened a pull request. */
  totals(line: string): { items: number; out: number; prs: number } {
    const totals = { items: 0, out: 0, prs: 0 };
    for (const bucket of this.#buckets.get(line)?.values() ?? []) {
      totals.items += bucket.items;
      totals.out += bucket.out;
      totals.prs += bucket.prs;
    }
    return totals;
  }

  /** The lines that have numbers. */
  counted(): string[] {
    return [...this.#buckets.keys()];
  }

  #count(item: Item, stations: StationRef[]): void {
    if (item.counted) {
      this.#apply(item.line, item.counted.day, item.counted.add, -1);
      item.counted = null;
    }
    // A try is not the line's work, and an item is counted once it has ended.
    if (item.try || isLive(item) || !item.finished_at) return;
    const add = emptyBucket();
    add.items = 1;
    if (item.state === "out") add.out = 1;
    else if (item.state === "sent_back") add.sent_back = 1;
    else if (item.state === "failed") add.stopped = 1;
    else add.cancelled = 1;
    add.usd = item.cost_usd;
    if (item.pr_url) {
      add.prs = 1;
      add.pr_usd = item.cost_usd;
      const fate = fateOf(item.pull);
      if (fate === "merged") add.merged = 1;
      else if (fate === "closed") add.closed = 1;
      else if (fate === "open" || fate === "checks_failing") {
        add.open = 1;
        if (fate === "checks_failing") add.checks_failing = 1;
      } else add.pr_unknown = 1;
      if (item.reverted?.state === "done") add.reverted = 1;
    }
    add.worked_s = item.worked_s;
    const lasted = (Date.parse(item.finished_at) - Date.parse(item.started_at)) / 1000;
    const idle = Math.max(0, Math.round(lasted - item.worked_s));
    if (item.asked > 0) add.waited_person_s = idle;
    else add.waited_other_s = idle;

    const status = new Map(item.steps);
    for (const station of stations) {
      const ran = status.get(station.step);
      const reached =
        station.kind === "person"
          ? ran === "verified" || ran === "done" || item.detail?.stations.some((one) => one.id === station.id && one.state !== "ahead") === true
          : ran !== undefined && ran !== "pending" && ran !== "skipped";
      if (!reached) continue;
      const count: StationCount = { reached: 1, stopped: 0, timed: 0, seconds: 0, usd: 0 };
      if ((item.state === "sent_back" || item.state === "failed") && item.station === station.id) {
        count.stopped = 1;
        if (item.why) add.whys[station.id] = { [item.why]: 1 };
      }
      const read = item.detail?.stations.find((one) => one.id === station.id);
      if (read && read.seconds !== null && read.cost_usd !== null) {
        count.timed = 1;
        count.seconds = read.seconds;
        count.usd = read.cost_usd;
      }
      add.stations[station.id] = count;
    }
    item.counted = { day: dayOf(item.finished_at), add };
    this.#apply(item.line, item.counted.day, add, 1);
  }

  #apply(line: string, day: string, add: Bucket, sign: 1 | -1): void {
    let days = this.#buckets.get(line);
    if (!days) {
      days = new Map();
      this.#buckets.set(line, days);
    }
    let bucket = days.get(day);
    if (!bucket) {
      bucket = emptyBucket();
      days.set(day, bucket);
      // Days come and go in order, so the oldest is the first.
      while (days.size > this.#days) days.delete([...days.keys()].sort()[0]);
    }
    for (const key of ["items", "out", "sent_back", "stopped", "cancelled", "usd", "prs", "merged", "closed", "open", "checks_failing", "pr_unknown", "reverted", "pr_usd", "worked_s", "waited_person_s", "waited_other_s"] as const) {
      bucket[key] = Math.max(0, bucket[key] + sign * add[key]);
    }
    for (const [id, count] of Object.entries(add.stations)) {
      const into = (bucket.stations[id] ??= { reached: 0, stopped: 0, timed: 0, seconds: 0, usd: 0 });
      for (const key of ["reached", "stopped", "timed", "seconds", "usd"] as const) into[key] = Math.max(0, into[key] + sign * count[key]);
    }
    for (const [id, whys] of Object.entries(add.whys)) {
      const into = (bucket.whys[id] ??= {});
      for (const [why, times] of Object.entries(whys)) {
        if (!(why in into) && Object.keys(into).length >= MOST_WHYS) continue;
        into[why] = Math.max(0, (into[why] ?? 0) + sign * times);
        if (into[why] === 0) delete into[why];
      }
    }
  }

  // ---------------------------------------------------------------- staying small

  /** Lets go of the oldest finished items once there are too many. Their numbers stay. */
  #trim(): void {
    if (this.#items.size <= this.#maxItems) return;
    const finished = [...this.#items.values()].filter((item) => !isLive(item)).sort((a, b) => a.started_at.localeCompare(b.started_at));
    const tooMany = this.#items.size - Math.floor(this.#maxItems * 0.9);
    for (const item of finished.slice(0, tooMany)) {
      this.#items.delete(item.id);
      this.#open.delete(item.id);
      if (item.started_at > (this.#letGoBefore.get(item.line) ?? "")) this.#letGoBefore.set(item.line, item.started_at);
    }
    this.#detailed = this.#detailed.filter((id) => this.#items.has(id));
    this.#sorted = null;
  }

  /** Forgets a line's items and numbers: the line is gone. */
  forget(line: string): void {
    for (const item of [...this.#items.values()]) {
      if (item.line !== line) continue;
      this.#items.delete(item.id);
      this.#open.delete(item.id);
    }
    this.#live.delete(line);
    this.#recent.delete(line);
    for (const id of this.#liveTries) {
      if (!this.#items.has(id)) this.#liveTries.delete(id);
    }
    this.#buckets.delete(line);
    this.#letGoBefore.delete(line);
    this.#detailed = this.#detailed.filter((id) => this.#items.has(id));
    this.#sorted = null;
  }
}
