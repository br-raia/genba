/**
 * Reading a run of Sensei as an item on a line. Two depths:
 *
 * - the outline, from the run as a list gives it: where the item is and
 *   how it ended. Cheap, and enough for the floor and the numbers.
 * - the detail, from the run with its steps: each station's own run, the
 *   question a person is asked, the size of the change.
 *
 * Nothing here calls Sensei or keeps anything.
 */
import type { Change, ChangedFile, Choice, Fate, ItemState, ItemStation, PullRequestView, Question, StationRunState } from "../shared/api.js";
import type { StationRef } from "../lines/compile.js";
import { mergeOf, revertedOf } from "../sensei/merge.js";
import type { PullRequest, Run, RunEvent } from "../sensei/types.js";
import { isFinished } from "../sensei/types.js";

/** Text from Sensei is cut before it is kept, so one long answer cannot fill the memory. */
export function cut(text: unknown, most: number): string | null {
  if (typeof text !== "string" || text === "") return null;
  return text.length > most ? `${text.slice(0, most - 3)}...` : text;
}

/** A code at the start of an error, as Sensei writes one: `step_failed: build`, `budget_usd`. */
const ERROR_CODE = /^([a-z][a-z0-9_]{1,39})(?=:|$)/;

/** The code an error starts with, or null when it is plain words or nothing. */
export function codeOf(error: unknown): string | null {
  return typeof error === "string" ? (ERROR_CODE.exec(error)?.[1] ?? null) : null;
}

/**
 * The pull request of a run as Sensei gives it: the run's own, else that of
 * the last of its steps that has one. Anything that is not the shape Sensei
 * says is read as far as it goes: a pull request with no address is none.
 */
export function pullOf(run: Pick<Run, "pull_request" | "steps">): PullRequest | null {
  const given = [run.pull_request, ...[...(Array.isArray(run.steps) ? run.steps : [])].reverse().map((step) => step?.pull_request)].find(
    (one) => typeof one === "object" && one !== null && typeof (one as { url?: unknown }).url === "string" && (one as { url: string }).url !== "",
  ) as Partial<Record<keyof PullRequest, unknown>> | undefined;
  if (!given) return null;
  const word = (value: unknown): string => (typeof value === "string" && value !== "" ? value.slice(0, 40) : "unread");
  const time = (value: unknown): string | null => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null);
  return {
    url: cut(given.url, 300) ?? "",
    number: typeof given.number === "number" && Number.isInteger(given.number) ? given.number : null,
    state: word(given.state),
    checks: word(given.checks),
    merged_at: time(given.merged_at),
    closed_at: time(given.closed_at),
    read_at: time(given.read_at),
  };
}

export interface Outline {
  state: ItemState;
  /** The station the item is on, or where it stopped. */
  station: string | null;
  /** Each step Sensei ran or will run, and where it stands. */
  steps: [id: string, status: string][];
  /** Why a station sent it back or failed, as far as the list says. */
  why: string | null;
  /** For an item that failed: the step that failed, as Sensei names it. */
  failed_step: string | null;
  pr_url: string | null;
}

interface StepLine {
  id: string;
  status?: string;
  output?: unknown;
}

function stepLines(run: Run): StepLine[] {
  const steps = run.result?.kind === "steps" ? run.result.steps : null;
  return Array.isArray(steps) ? (steps as StepLine[]) : [];
}

/** Sensei shows a parent as `queued` for a moment each time a step moves. Read it as what it was. */
export function settled(run: Pick<Run, "status" | "waiting_for" | "started_at">): "waiting" | "working" | "queued" | "finished" {
  if (run.status === "waiting") return "waiting";
  if (run.status === "running") return "working";
  if (run.status === "queued") {
    if (run.waiting_for === "step" || run.waiting_for === "ask" || run.waiting_for === "approval") return "waiting";
    return run.waiting_for === "steps" || run.started_at ? "working" : "queued";
  }
  return "finished";
}

/** The station a step is, for a person: the one after it when that is a person and the step waits. */
function stationOf(stations: StationRef[], step: string | undefined, waits: boolean): string | null {
  if (!step) return null;
  const person = waits ? stations.find((station) => station.kind === "person" && station.step === step) : undefined;
  return (person ?? stations.find((station) => station.kind !== "person" && station.step === step))?.id ?? null;
}

const sentBack = (line: StepLine): boolean =>
  typeof line.output === "object" && line.output !== null && (line.output as { passes?: unknown }).passes === false;

export function outline(run: Run, stations: StationRef[]): Outline {
  const lines = stepLines(run);
  const steps = lines.map((line): [string, string] => [line.id, line.status ?? "pending"]);
  const prUrl = cut((lines.map((line) => (line.output as { pr_url?: unknown } | undefined)?.pr_url).find(Boolean) as string | undefined) ?? pullOf(run)?.url, 300);
  const at = settled(run);
  const first = stations.find((station) => station.kind !== "person")?.id ?? null;

  if (at === "queued") return { state: "waiting_to_start", station: first, steps, why: null, failed_step: null, pr_url: prUrl };
  if (at === "waiting") {
    const waiting = lines.find((line) => line.status === "waiting") ?? lines.find((line) => line.status === "running");
    return { state: "needs_person", station: stationOf(stations, waiting?.id, true), steps, why: null, failed_step: null, pr_url: prUrl };
  }
  if (at === "working") {
    const working = lines.find((line) => line.status === "running" || line.status === "waiting") ?? lines.find((line) => line.status === "pending");
    return { state: "working", station: stationOf(stations, working?.id, false) ?? first, steps, why: null, failed_step: null, pr_url: prUrl };
  }

  const ran = lines.filter((line) => line.status !== "skipped" && line.status !== "pending");
  const last = ran.at(-1);
  const station = stationOf(stations, last?.id, false);
  if (run.status === "cancelled") return { state: "cancelled", station, steps, why: null, failed_step: null, pr_url: prUrl };
  if (run.status === "failed") {
    // Sensei names the step that failed in the error, which is all there is when the steps were left out.
    const named = /^step_failed: ?([A-Za-z0-9_]+)/.exec(run.error ?? "")?.[1];
    return { state: "failed", station: stationOf(stations, named, false) ?? station, steps, why: cut(run.error, 200), failed_step: named ?? last?.id ?? null, pr_url: prUrl };
  }
  // It ended without a failure. A station that did not pass it, or steps left out after one, means it was sent back.
  const stopper = lines.find(sentBack);
  if (stopper || lines.some((line) => line.status === "skipped") || run.status === "unverified") {
    const why = stopper ? cut((stopper.output as { why?: unknown }).why, 200) : run.status === "unverified" ? "The change did not pass its check." : null;
    return { state: "sent_back", station: stationOf(stations, (stopper ?? last)?.id, false), steps, why, failed_step: null, pr_url: prUrl };
  }
  return { state: "out", station: stations.at(-1)?.id ?? station, steps, why: null, failed_step: null, pr_url: prUrl };
}

/** What changes when anything Genba shows of a run changes. Compared, so a run that did not move is not read again. */
export function fingerprint(run: Run): string {
  const steps = stepLines(run)
    .map((line) => line.status ?? "")
    .join(",");
  const pull = pullOf(run);
  const merge = mergeOf(run);
  const reverted = revertedOf(run);
  // What became of the pull request comes last, after a mark, so it can be told apart from the rest.
  // Its merge and whether it was reverted belong there too: the stations say nothing new when those move.
  const fate = [pull?.state ?? "", pull?.checks ?? ""];
  if (merge || reverted) fate.push(merge?.state ?? "", merge?.of ?? "", merge?.allowed_at ?? "", merge?.sha ?? "", reverted?.state ?? "", String(reverted?.pull_request?.number ?? ""));
  return `${[run.status, run.waiting_for, run.finished_at, run.usage?.usd, run.outcome, steps].join("|")}#${fate.join("|")}`;
}

/** True when two fingerprints differ only in what became of the pull request: the stations say nothing new then. */
export function onlyFateMoved(before: string, after: string): boolean {
  return before !== after && before.slice(0, before.lastIndexOf("#")) === after.slice(0, after.lastIndexOf("#"));
}

// ---------------------------------------------------------------- the detail

export interface Detail {
  read_at: string;
  stations: ItemStation[];
  question: Question | null;
  change: Change | null;
  /** The station run that holds the change's text. */
  patch_run: string | null;
  pr_url: string | null;
  /**
   * Whether the pull request was opened as a draft: what the station run
   * that opened it carries in its own policy. Null: no station run opened
   * one, or Sensei gave it no policy. Sensei does not say whether a person
   * marked it ready for review on GitHub since.
   */
  draft: boolean | null;
  /** True when a person said no to the change: the item was sent back, it did not break. */
  rejected: boolean;
  /** Why it failed or was sent back, from the station's own run. */
  why: string | null;
  /** For an item that failed: the error of the step that failed, as Sensei gave it. Null: Sensei gave none. */
  failed_with: string | null;
  /** True when a station worked on it more than once: a person said what to change. */
  corrected: boolean;
  waiting_since: string | null;
  /** Seconds it has waited for a person so far, from the events. Null when the events were not read. */
  waited_s: number | null;
  /** Who the item waits for, from the events of the station run that waits. Null: it does not wait, or its events were not read. */
  waits_for: WaitsFor | null;
  /** The person who started the run that waits, when Sensei says. An item nobody handed on waits for them. */
  started_by: string | null;
  /**
   * True: the station run that waits carries who it asks in its own policy,
   * so this wait is Sensei's to ask about. Sensei asked that person when the
   * wait began, or nobody when they had left by then. Genba hands nothing on.
   */
  sensei_asks?: boolean;
  /**
   * True: the steps were read and none of them waits for a person. Sensei
   * shows the whole run as waiting for a moment after its question was
   * answered. Nothing can be answered then, so the issue is not asked about.
   */
  none_waits?: boolean;
}

/** Who a waiting station run waits for, as Sensei defines it. */
export interface WaitsFor {
  /** The station run that waits. Its events say who was asked. */
  run: string;
  /** The person of the newest `asked` event after the newest `waiting` event, else the person who started the run. Null: Sensei named nobody. */
  person: string | null;
  /** When that person was asked. Null: nobody handed the question on in this wait. */
  asked_at: string | null;
  /** How often this wait was handed on. A new wait starts at none. */
  handed: number;
}

/**
 * Who a run waits for, from its events: the person of the newest `asked`
 * after the newest `waiting`, else whoever started the run. An `asked`
 * from before the newest `waiting` belongs to an older wait and counts for nothing.
 */
export function askedOf(events: RunEvent[], startedBy: string | null): Omit<WaitsFor, "run"> {
  const wait = events.findLastIndex((event) => event.kind === "waiting");
  const since = wait < 0 ? [] : events.slice(wait + 1).filter((event) => event.kind === "asked" && typeof event.data?.user_id === "string");
  const newest = since.at(-1);
  if (!newest) return { person: startedBy, asked_at: null, handed: 0 };
  return { person: (newest.data.user_id as string).slice(0, 64), asked_at: newest.at ?? null, handed: since.length };
}

/** The item's own errors that end its steps without anyone saying no: Sensei stopped it at a limit. */
const OVER = ["budget_usd", "budget_minutes", "out_of_credits"];

const APPROVAL: Choice[] = [
  { decision: "approve", label: "Open it", key: "A", needs_text: false, does: "Sensei opens a pull request on GitHub with this change." },
  { decision: "correct", label: "Say what to change", key: "C", needs_text: true, does: "Sensei works on it again with your words, then asks you again." },
  { decision: "reject", label: "Do not open it", key: "R", needs_text: false, does: "The change is dropped and nothing is opened. The issue stays as it is." },
];
/** The same question about a change that goes onto a pull request that is already open. */
const ONTO: Choice[] = [
  { ...APPROVAL[0], label: "Add it", does: "Sensei adds this change to the pull request on GitHub." },
  APPROVAL[1],
  { ...APPROVAL[2], label: "Do not add it", does: "The change is dropped. The pull request stays as it is." },
];
const ACTION: Choice[] = [
  { decision: "approve", label: "Let it", key: "A", needs_text: false, does: "The step does it and goes on." },
  { decision: "correct", label: "Say what to do instead", key: "C", needs_text: true, does: "The step does what you say instead." },
  { decision: "reject", label: "Do not let it", key: "R", needs_text: false, does: "The step does not do it." },
];

/** What Sensei says of the check of a change, on the run that made it. */
interface Check {
  /** The check did not hold: tests fail with the change, or the check could not be made. */
  failed: boolean;
  /** Sensei's own sentence about the check: what ran, and what it showed. */
  said: string | null;
  /** The tests that were there pass, and nothing checks the new code. */
  unproven: boolean;
}

/**
 * Sensei puts the check of a change in `verification`: its `status`
 * (`verified`, `failed` or `unverified`), a sentence, and for a verified
 * change how far that goes (`level`). A run that changed nothing has none.
 */
function checkOf(result: Run["result"]): Check | null {
  const check = result?.verification as { ok?: unknown; status?: unknown; summary?: unknown; level?: unknown } | null | undefined;
  if (typeof check !== "object" || check === null) return null;
  return {
    failed: check.ok === false || check.status === "failed" || check.status === "unverified",
    said: cut(check.summary, 300),
    unproven: check.level === "existing_only",
  };
}

const NOT_PASSED = "The change did not pass its check.";
/** That the check did not hold, with what Sensei said of it. */
const notPassed = (check: Check | null): string => (check?.said ? `${NOT_PASSED} ${check.said}` : NOT_PASSED);

function question(child: Run, station: string | null, since: string | null): Question | null {
  if (child.status !== "waiting") return null;
  if (child.waiting_for === "ask") {
    const ask = child.ask ?? child.result?.ask;
    return {
      kind: "action",
      text: "A step wants to do something that needs your yes.",
      why: cut(ask?.why, 500),
      action: cut([ask?.tool, ask?.action].filter(Boolean).join("."), 120),
      station,
      since,
      choices: ACTION,
    };
  }
  if (child.waiting_for !== "approval") return null;
  const check = checkOf(child.result);
  const onPull = typeof child.policy?.pr === "number";
  return {
    kind: "approval",
    text: onPull ? "Add this change to the pull request?" : "Open the pull request?",
    why: check?.failed ? notPassed(check) : null,
    action: null,
    station,
    since,
    choices: onPull ? ONTO : APPROVAL,
  };
}

const STATE: Record<string, StationRunState> = {
  queued: "waiting_to_start",
  running: "working",
  waiting: "asks",
  done: "passed",
  verified: "passed",
  unverified: "sent_back",
  failed: "failed",
  cancelled: "cancelled",
};

/** Counts lines in and out of each file of a unified diff. */
export function filesOf(patch: string): ChangedFile[] {
  const files: ChangedFile[] = [];
  let file: ChangedFile | undefined;
  for (const line of patch.split("\n")) {
    const start = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (start) {
      file = { path: start[2], added: 0, removed: 0 };
      files.push(file);
    } else if (file && line.startsWith("+") && !line.startsWith("+++")) file.added += 1;
    else if (file && line.startsWith("-") && !line.startsWith("---")) file.removed += 1;
  }
  return files;
}

const MOST_FILES = 50;

function changeOf(child: Run): Change | null {
  const result = child.result;
  if (!result || (result.patch === undefined && result.diff_stat === undefined)) return null;
  let files = typeof result.patch === "string" ? filesOf(result.patch) : [];
  if (files.length === 0 && Array.isArray(result.changed_files)) {
    files = (result.changed_files as unknown[]).filter((path): path is string => typeof path === "string").map((path) => ({ path, added: 0, removed: 0 }));
  }
  let added = files.reduce((sum, file) => sum + file.added, 0);
  let removed = files.reduce((sum, file) => sum + file.removed, 0);
  if (typeof result.diff_stat === "string" && added + removed === 0) {
    added = Number(/(\d+) insertion/.exec(result.diff_stat)?.[1] ?? 0);
    removed = Number(/(\d+) deletion/.exec(result.diff_stat)?.[1] ?? 0);
  }
  return {
    files: files.slice(0, MOST_FILES).map((file) => ({ ...file, path: cut(file.path, 300) ?? "" })),
    total_files: files.length,
    added,
    removed,
    branch: cut(result.branch, 200),
  };
}

function texts(list: unknown): string[] {
  return Array.isArray(list) ? list.slice(0, 12).flatMap((one) => cut(one, 300) ?? []) : [];
}

/** How long a station's run has waited for a person, from its `waiting` events and the answer to each. */
export function waits(events: RunEvent[], now: number): { since: string | null; seconds: number } {
  let since: string | null = null;
  let seconds = 0;
  for (const event of events) {
    if (event.kind === "waiting" && since === null) since = event.at;
    else if (since !== null && (event.kind === "answer" || event.kind === "done")) {
      seconds += Math.max(0, (Date.parse(event.at ?? since) - Date.parse(since)) / 1000);
      since = null;
    }
  }
  if (since !== null) seconds += Math.max(0, (now - Date.parse(since)) / 1000);
  return { since, seconds: Math.round(seconds) };
}

/** What a station's run last said it is doing. */
function doingNow(events: RunEvent[] | undefined): string | null {
  const note = events?.findLast((event) => event.kind === "note");
  return cut(note?.data.text, 160);
}

/**
 * `run` is the item's run with `steps`. `events` holds the events of the
 * station runs that were read: the ones that asked a person, and the one
 * that works now.
 */
export function detail(run: Run, stations: StationRef[], now: Date, events: Map<string, RunEvent[]>): Detail {
  const children = run.steps ?? [];
  const lines = stepLines(run);
  let waitedS: number | null = 0;
  let waitingSince: string | null = null;
  let waitsFor: WaitsFor | null = null;
  let startedBy: string | null = null;
  let senseiAsks = false;
  for (const child of children) {
    const asked = ((child.usage?.asked as number | undefined) ?? 0) > 0 || child.status === "waiting";
    if (!asked) continue;
    const read = events.get(child.id);
    if (!read) {
      waitedS = null;
      continue;
    }
    if (child.status === "waiting") {
      startedBy = cut(child.started_by ?? run.started_by, 64);
      waitsFor = { run: child.id, ...askedOf(read, startedBy) };
      senseiAsks = typeof child.policy?.asks === "string" && child.policy.asks !== "";
    }
    const waited = waits(read, now.getTime());
    if (waitedS !== null) waitedS += waited.seconds;
    waitingSince = waited.since ?? waitingSince;
  }
  let asked: Question | null = null;
  let change: Change | null = null;
  let patchRun: string | null = null;
  let prUrl: string | null = null;
  let draft: boolean | null = null;
  let rejected = false;
  let why: string | null = null;
  // The reason is the error of the step that failed, whether or not the line has a station for that step.
  const named = /^step_failed: ?([A-Za-z0-9_]+)/.exec(run.error ?? "")?.[1];
  const broke = children.filter((one) => one.status === "failed");
  const failedWith = run.status === "failed" ? cut((broke.find((one) => one.step === named) ?? broke.at(-1))?.error, 300) : null;
  // A station that worked on the item more than once was told what to change.
  const corrected = children.some((one) => (one.attempts ?? 1) > 1);

  const views = stations.map((station): ItemStation => {
    const child = children.find((one) => one.step === station.step);
    const skipped = lines.find((line) => line.id === station.step)?.status === "skipped";
    const view: ItemStation = {
      id: station.id,
      name: station.name,
      kind: station.kind,
      state: skipped ? "skipped" : "ahead",
      run_id: null,
      on_sensei: null,
      started_at: null,
      finished_at: null,
      seconds: null,
      cost_usd: null,
      tries: 0,
      doing: null,
      progress: null,
      summary: null,
      evidence: [],
      not_sure: [],
      why: null,
    };
    if (!child) return view;
    const approval = child.status === "waiting" && child.waiting_for === "approval";
    const personAfter = stations.some((other) => other.kind === "person" && other.step === station.step);

    if (station.kind === "person") {
      // A person station has no run of its own: it is the wait on the change of the station before.
      if (approval) {
        view.state = "asks";
        view.started_at = waitingSince;
        asked = question(child, station.id, waitingSince);
      } else if (child.status === "cancelled" && run.status !== "cancelled" && !OVER.includes(codeOf(run.error) ?? "")) {
        view.state = "sent_back";
        view.why = "A person said no to the change.";
        view.finished_at = child.finished_at;
        rejected = true;
        why = view.why;
      } else if (isFinished(child) && child.status !== "failed" && child.status !== "cancelled" && run.policy?.dry_run !== true) {
        view.state = "passed";
        view.finished_at = child.finished_at;
      }
      return view;
    }

    view.run_id = child.id;
    view.on_sensei = child.url;
    view.started_at = child.started_at;
    view.finished_at = child.finished_at;
    view.seconds = child.usage?.seconds ?? null;
    view.cost_usd = child.usage?.usd ?? null;
    view.tries = child.attempts ?? 1;
    view.summary = cut(child.result?.summary, 600);
    view.evidence = texts(child.result?.evidence);
    view.not_sure = texts(child.result?.not_sure);
    // The check of a change is its proof. One that only shows the old tests still pass is said as what it is: not sure of the new code.
    const check = checkOf(child.result);
    if (check?.said && !check.failed) (check.unproven ? view.not_sure : view.evidence).unshift(check.said);
    // A run that was cancelled ends at once. Its step is told to stop and says so a moment later, when nothing is read any more: it is not working.
    const stopped = run.status === "cancelled" && !isFinished(child);
    view.state = stopped ? "cancelled" : (STATE[child.status] ?? "ahead");
    if (child.status === "running" && !stopped) view.doing = doingNow(events.get(child.id));
    if (stopped) return view;
    if (approval && personAfter) view.state = "passed";
    else if (child.status === "waiting") asked = question(child, station.id, waitingSince);
    if (child.status === "cancelled" && personAfter && run.status !== "cancelled") view.state = "passed";
    const output = child.result?.output as { passes?: unknown; why?: unknown } | undefined;
    if (view.state === "passed" && output?.passes === false) {
      view.state = "sent_back";
      view.why = cut(output.why, 300);
      why = view.why;
    } else if (child.status === "unverified") {
      view.why = notPassed(check);
      why = view.why;
    } else if (approval && check?.failed) {
      // It waits for a person although its check did not hold: the step says so, as the question does.
      view.why = notPassed(check);
    } else if (child.status === "failed") {
      // A change whose own tests fail ends as failed with no error: the check says why.
      view.why = cut(child.error, 300) ?? (check?.failed ? notPassed(check) : null);
      why = view.why;
    }
    const size = changeOf(child);
    if (size) {
      change = size;
      patchRun = child.id;
    }
    prUrl = cut(child.result?.pr_url, 300) ?? prUrl;
    // The station that opened the pull request says how. One that worked on a pull request already open opened none.
    if (cut(child.result?.pr_url, 300) && child.policy && child.policy.pr === undefined) draft = child.policy.draft === true;
    return view;
  });

  return {
    read_at: now.toISOString(),
    stations: views,
    question: asked,
    change,
    patch_run: patchRun,
    pr_url: prUrl ?? pullOf(run)?.url ?? null,
    draft,
    rejected,
    why,
    failed_with: failedWith,
    corrected,
    waiting_since: waitingSince,
    waited_s: waitedS,
    waits_for: waitsFor,
    started_by: startedBy,
    ...(senseiAsks ? { sensei_asks: true } : {}),
    ...(run.steps !== undefined && run.waiting_for !== "ask" && run.waiting_for !== "approval" && !children.some((one) => one.status === "waiting") ? { none_waits: true } : {}),
  };
}

// ---------------------------------------------------------------- a pull request

const STATES = ["open", "merged", "closed", "missing"];
const CHECKS = ["none", "pending", "passed", "failing", "failed"];

/** What became of a pull request in one word, for a picture. A word Sensei uses that Genba does not know is `not_known`. */
export function fateOf(pull: Pick<PullRequest, "state" | "checks"> | null | undefined): Fate {
  if (!pull || !STATES.includes(pull.state)) return "not_known";
  if (pull.state !== "open") return pull.state as Fate;
  return pull.checks === "failing" || pull.checks === "failed" ? "checks_failing" : "open";
}

const FATE_WORDS: Record<Fate, string> = {
  open: "Open",
  checks_failing: "Checks failing",
  merged: "Merged",
  closed: "Closed without merging",
  missing: "Gone from GitHub",
  not_known: "Not known",
};

/** What is left for a person when the pull request opened as a draft: GitHub merges none until it is marked ready. */
export const DRAFT_LEFT = "What is left is yours: read it, press Ready for review on GitHub, then merge it. The issue closes then.";

export function pullRequestView(
  url: string | null,
  known: Run["pull_request"] | undefined,
  outcome: Run["outcome"] | undefined,
  /** Whether it opened as a draft a person has to mark ready. Null: Genba has not read that. */
  opened: boolean | null = null,
): PullRequestView | null {
  const address = url ?? known?.url ?? null;
  if (!address) return null;
  const number = known?.number ?? (Number(/\/pull\/(\d+)/.exec(address)?.[1]) || null);
  if (known && known.state !== "unread") {
    const checks = CHECKS.includes(known.checks) ? (known.checks as PullRequestView["checks"]) : "not_known";
    const state = STATES.includes(known.state) ? (known.state as PullRequestView["state"]) : "not_known";
    const fate = fateOf(known);
    const sentence = {
      open: fate === "checks_failing" ? "The pull request is open and its checks fail." : "The pull request is open.",
      merged: "The pull request was merged.",
      closed: "The pull request was closed without merging.",
      missing: "The pull request is gone from GitHub.",
      not_known: "Sensei says something about this pull request that this Genba does not know.",
    }[state];
    // Merged, closed or gone, it is no draft to mark ready any more.
    const draft = opened === true ? state === "open" || state === "not_known" : opened;
    return { url: address, number, state, checks, fate, word: FATE_WORDS[fate], merged_at: known.merged_at, closed_at: known.closed_at, read_at: known.read_at ?? null, sentence, draft };
  }
  const said = outcome === "success" ? "A person said it was merged." : outcome === "failure" ? "A person said it was closed." : null;
  return {
    url: address,
    number,
    draft: opened === true ? said === null : opened,
    state: "not_known",
    checks: "not_known",
    fate: "not_known",
    word: FATE_WORDS.not_known,
    merged_at: null,
    closed_at: null,
    read_at: null,
    sentence: said ?? (known ? "Sensei has not read this pull request yet." : "Sensei cannot say what became of this pull request yet. Say how it turned out."),
  };
}
