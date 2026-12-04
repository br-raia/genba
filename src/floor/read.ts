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
import type { Change, ChangedFile, Choice, ItemState, ItemStation, PullRequestView, Question, StationRunState } from "../shared/api.js";
import type { StationRef } from "../lines/compile.js";
import type { Run, RunEvent } from "../sensei/types.js";
import { isFinished } from "../sensei/types.js";

/** Text from Sensei is cut before it is kept, so one long answer cannot fill the memory. */
export function cut(text: unknown, most: number): string | null {
  if (typeof text !== "string" || text === "") return null;
  return text.length > most ? `${text.slice(0, most - 3)}...` : text;
}

export interface Outline {
  state: ItemState;
  /** The station the item is on, or where it stopped. */
  station: string | null;
  /** Each step Sensei ran or will run, and where it stands. */
  steps: [id: string, status: string][];
  /** Why a station sent it back or failed, as far as the list says. */
  why: string | null;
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
  const prUrl = cut((lines.map((line) => (line.output as { pr_url?: unknown } | undefined)?.pr_url).find(Boolean) as string | undefined) ?? run.pull_request?.url, 300);
  const at = settled(run);
  const first = stations.find((station) => station.kind !== "person")?.id ?? null;

  if (at === "queued") return { state: "waiting_to_start", station: first, steps, why: null, pr_url: prUrl };
  if (at === "waiting") {
    const waiting = lines.find((line) => line.status === "waiting") ?? lines.find((line) => line.status === "running");
    return { state: "needs_person", station: stationOf(stations, waiting?.id, true), steps, why: null, pr_url: prUrl };
  }
  if (at === "working") {
    const working = lines.find((line) => line.status === "running" || line.status === "waiting") ?? lines.find((line) => line.status === "pending");
    return { state: "working", station: stationOf(stations, working?.id, false) ?? first, steps, why: null, pr_url: prUrl };
  }

  const ran = lines.filter((line) => line.status !== "skipped" && line.status !== "pending");
  const last = ran.at(-1);
  const station = stationOf(stations, last?.id, false);
  if (run.status === "cancelled") return { state: "cancelled", station, steps, why: null, pr_url: prUrl };
  if (run.status === "failed") {
    // Sensei names the step that failed in the error, which is all there is when the steps were left out.
    const named = /^step_failed: ?([A-Za-z0-9_]+)/.exec(run.error ?? "")?.[1];
    return { state: "failed", station: stationOf(stations, named, false) ?? station, steps, why: cut(run.error, 200), pr_url: prUrl };
  }
  // It ended without a failure. A station that did not pass it, or steps left out after one, means it was sent back.
  const stopper = lines.find(sentBack);
  if (stopper || lines.some((line) => line.status === "skipped") || run.status === "unverified") {
    const why = stopper ? cut((stopper.output as { why?: unknown }).why, 200) : run.status === "unverified" ? "The change did not pass its check." : null;
    return { state: "sent_back", station: stationOf(stations, (stopper ?? last)?.id, false), steps, why, pr_url: prUrl };
  }
  return { state: "out", station: stations.at(-1)?.id ?? station, steps, why: null, pr_url: prUrl };
}

/** What changes when anything Genba shows of a run changes. Compared, so a run that did not move is not read again. */
export function fingerprint(run: Run): string {
  const steps = stepLines(run)
    .map((line) => line.status ?? "")
    .join(",");
  const pull = run.pull_request;
  return [run.status, run.waiting_for, run.finished_at, run.usage?.usd, run.outcome, pull?.state, pull?.checks, steps].join("|");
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
  /** True when a person said no to the change: the item was sent back, it did not break. */
  rejected: boolean;
  /** Why it failed or was sent back, from the station's own run. */
  why: string | null;
  waiting_since: string | null;
  /** Seconds it has waited for a person so far, from the events. Null when the events were not read. */
  waited_s: number | null;
}

const APPROVAL: Choice[] = [
  { decision: "approve", label: "Open it", key: "A", needs_text: false },
  { decision: "correct", label: "Say what to change", key: "C", needs_text: true },
  { decision: "reject", label: "Do not open it", key: "R", needs_text: false },
];
const ACTION: Choice[] = [
  { decision: "approve", label: "Let it", key: "A", needs_text: false },
  { decision: "correct", label: "Say what to do instead", key: "C", needs_text: true },
  { decision: "reject", label: "Do not let it", key: "R", needs_text: false },
];

function question(child: Run, station: string | null, since: string | null): Question | null {
  if (child.status !== "waiting") return null;
  if (child.waiting_for === "ask") {
    const ask = child.ask ?? child.result?.ask;
    return {
      kind: "action",
      text: "A station wants to do something that needs your yes.",
      why: cut(ask?.why, 500),
      action: cut([ask?.tool, ask?.action].filter(Boolean).join("."), 120),
      station,
      since,
      choices: ACTION,
    };
  }
  if (child.waiting_for !== "approval") return null;
  const failed = (child.result?.verification as { ok?: unknown } | undefined)?.ok === false;
  const onPull = typeof child.policy?.pr === "number";
  return {
    kind: "approval",
    text: onPull ? "Add this change to the pull request?" : "Open the pull request?",
    why: failed ? "The change did not pass its check." : null,
    action: null,
    station,
    since,
    choices: onPull ? APPROVAL.map((choice) => ({ ...choice, label: choice.label.replace("Open it", "Add it").replace("Do not open it", "Do not add it") })) : APPROVAL,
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
  for (const child of children) {
    const asked = ((child.usage?.asked as number | undefined) ?? 0) > 0 || child.status === "waiting";
    if (!asked) continue;
    const read = events.get(child.id);
    if (!read) {
      waitedS = null;
      continue;
    }
    const waited = waits(read, now.getTime());
    if (waitedS !== null) waitedS += waited.seconds;
    waitingSince = waited.since ?? waitingSince;
  }
  let asked: Question | null = null;
  let change: Change | null = null;
  let patchRun: string | null = null;
  let prUrl: string | null = null;
  let rejected = false;
  let why: string | null = null;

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
      } else if (child.status === "cancelled" && run.status !== "cancelled") {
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
    view.state = STATE[child.status] ?? "ahead";
    if (child.status === "running") view.doing = doingNow(events.get(child.id));
    if (approval && personAfter) view.state = "passed";
    else if (child.status === "waiting") asked = question(child, station.id, waitingSince);
    if (child.status === "cancelled" && personAfter && run.status !== "cancelled") view.state = "passed";
    const output = child.result?.output as { passes?: unknown; why?: unknown } | undefined;
    if (view.state === "passed" && output?.passes === false) {
      view.state = "sent_back";
      view.why = cut(output.why, 300);
      why = view.why;
    } else if (child.status === "unverified") {
      view.why = "The change did not pass its check.";
      why = view.why;
    } else if (child.status === "failed") {
      view.why = cut(child.error, 300);
      why = view.why;
    }
    const size = changeOf(child);
    if (size) {
      change = size;
      patchRun = child.id;
    }
    prUrl = cut(child.result?.pr_url, 300) ?? prUrl;
    return view;
  });

  return {
    read_at: now.toISOString(),
    stations: views,
    question: asked,
    change,
    patch_run: patchRun,
    pr_url: prUrl ?? cut(run.pull_request?.url, 300),
    rejected,
    why,
    waiting_since: waitingSince,
    waited_s: waitedS,
  };
}

// ---------------------------------------------------------------- a pull request

export function pullRequestView(
  url: string | null,
  known: Run["pull_request"] | undefined,
  outcome: Run["outcome"] | undefined,
): PullRequestView | null {
  const address = url ?? known?.url ?? null;
  if (!address) return null;
  const number = known?.number ?? (Number(/\/pull\/(\d+)/.exec(address)?.[1]) || null);
  if (known && known.state !== "unread") {
    const checks = ["none", "pending", "passed", "failing", "failed"].includes(known.checks) ? (known.checks as PullRequestView["checks"]) : "not_known";
    const state = ["open", "merged", "closed", "missing"].includes(known.state) ? (known.state as PullRequestView["state"]) : "not_known";
    const sentence = {
      open: checks === "failing" || checks === "failed" ? "The pull request is open and its checks fail." : "The pull request is open.",
      merged: "The pull request was merged.",
      closed: "The pull request was closed without merging.",
      missing: "The pull request is gone from GitHub.",
      not_known: "Sensei has not read this pull request yet.",
    }[state];
    return { url: address, number, state, checks, merged_at: known.merged_at, closed_at: known.closed_at, sentence };
  }
  const said = outcome === "success" ? "A person said it was merged." : outcome === "failure" ? "A person said it was closed." : null;
  return {
    url: address,
    number,
    state: "not_known",
    checks: "not_known",
    merged_at: null,
    closed_at: null,
    sentence: said ?? (known ? "Sensei has not read this pull request yet." : "Sensei cannot say what became of this pull request yet. Say how it turned out."),
  };
}
