/**
 * A try as its page shows it: what each issue is at while it runs, and when
 * it has ended what it found, what it did not do, and the one thing to do
 * next. Built on demand from the store. Nothing here calls Sensei.
 */
import type { ItemStation, PathAction, StationRunState, TryItem, TryRow, TryStep, TryView } from "../shared/api.js";
import type { TryRecord } from "../data/state.js";
import type { Context, KnownLine } from "../engine/context.js";
import { outlineStations } from "./items.js";
import { count, floorLine, money, sourceOf } from "./lines.js";
import { cut } from "./read.js";
import { brief, isLive, type Item } from "./store.js";

const round = (usd: number): number => Math.round(usd * 100) / 100;

/** `40 seconds`, `3 minutes`: how long something took, said the way a person would. */
export function about(seconds: number): string {
  if (seconds < 90) return count(Math.max(1, Math.round(seconds)), "second");
  return count(Math.round(seconds / 60), "minute");
}

/** A line's last try. */
export function lastTry(ctx: Context, line: string): TryRecord | undefined {
  return ctx.data
    .tries()
    .filter((one) => one.line === line)
    .sort((a, b) => a.at.localeCompare(b.at))
    .at(-1);
}

/** How a try went, in numbers. `known` is false while Genba has not seen every one of its issues yet. */
export interface TryTally {
  issues: number;
  worked: number;
  stopped: number;
  failed: number;
  cancelled: number;
  working: number;
  done: boolean;
}

export function tryTally(ctx: Context, record: TryRecord): TryTally {
  const tally: TryTally = { issues: 0, worked: 0, stopped: 0, failed: 0, cancelled: 0, working: 0, done: false };
  for (const id of Object.values(record.runs)) {
    const item = ctx.store.get(id);
    tally.issues += 1;
    if (!item || isLive(item)) tally.working += 1;
    else if (item.state === "out") tally.worked += 1;
    else if (item.state === "sent_back") tally.stopped += 1;
    else if (item.state === "cancelled") tally.cancelled += 1;
    else tally.failed += 1;
  }
  tally.done = tally.working === 0;
  return tally;
}

/** `Tried on 3 issues: 3 of 3 worked.` */
export function triedWords(tally: TryTally): string {
  if (!tally.done) return `A try is running on ${count(tally.issues, "issue")}.`;
  if (tally.issues === 1) return tally.worked === 1 ? "Tried on 1 issue: it worked." : "Tried on 1 issue: it did not work.";
  return `Tried on ${tally.issues} issues: ${tally.worked === 0 ? "none" : tally.worked} of ${tally.issues} worked.`;
}

/** The tries Genba keeps, newest first: of one line, or of all. */
export function triesOf(ctx: Context, line?: string): TryRow[] {
  return ctx.data
    .tries()
    .filter((one) => !line || one.line === line)
    .sort((a, b) => b.at.localeCompare(a.at))
    .map((one) => {
      const tally = tryTally(ctx, one);
      return { id: one.id, line: one.line, line_name: ctx.line(one.line)?.name ?? one.line, at: one.at, said: triedWords(tally), running: !tally.done, worked: tally.worked, issues: tally.issues };
    });
}

const STEP_WORDS: Record<StationRunState, string> = {
  passed: "done",
  working: "working",
  waiting_to_start: "waits to start",
  asks: "asks a person",
  sent_back: "stopped here",
  failed: "failed here",
  cancelled: "cancelled",
  skipped: "skipped",
  ahead: "ahead",
};

/** The steps of one tried issue, each with the words a card shows beside it. */
export function stepsOf(item: Pick<Item, "state" | "station">, stations: ItemStation[], ended: boolean): TryStep[] {
  return stations.map((station) => {
    // A try asks nobody: the step where a person decides is never reached.
    // Sensei's short account of an issue that got through says every step is done, and it is all Genba has before the steps are read: this one was not asked.
    const notAsked = station.kind === "person" && (station.state === "ahead" || station.state === "skipped" || station.state === "passed");
    // Before Sensei's own account of the steps is read, the step the issue is at says what the issue says.
    const here = station.id === item.station && (station.state === "ahead" || station.state === "waiting_to_start");
    // A step last read as working on an issue that was cancelled since was cancelled with it.
    const stopped = item.state === "cancelled" && (here || station.state === "working" || station.state === "waiting_to_start");
    const read: StationRunState = stopped ? "cancelled" : here && item.state === "working" ? "working" : station.state;
    const state: StationRunState = notAsked && read === "passed" ? "skipped" : read;
    return {
      id: station.id,
      name: station.name,
      kind: station.kind,
      state,
      seconds: state === "passed" ? station.seconds : null,
      words: notAsked ? "not asked in a try" : state === "ahead" && ended ? "not reached" : STEP_WORDS[state],
    };
  });
}

/**
 * The proof to show under an issue: from the step that made the change,
 * else from the step it ended at. What an earlier step checked is not
 * proof of where it ended, so it is not shown under it.
 */
export function proofOf(stations: ItemStation[], endedAt: string | null): string | null {
  const made = stations.find((station) => station.kind === "repo" && station.evidence.length > 0);
  return (made ?? stations.find((station) => station.id === endedAt))?.evidence[0] ?? null;
}

/**
 * What the step that made the change is not sure of, when it has no proof
 * to show: Sensei's own sentence about a check that only shows the tests
 * that were there still pass. Shown where the proof would be, as what it is.
 */
export function unprovenOf(stations: ItemStation[]): string | null {
  const made = stations.find((station) => station.kind === "repo" && (station.evidence.length > 0 || station.not_sure.length > 0));
  return made && made.evidence.length === 0 ? (made.not_sure[0] ?? null) : null;
}

function tryItem(ctx: Context, line: KnownLine, number: number, runId: string, opens: boolean): TryItem {
  const item = ctx.store.get(runId);
  const base = { number, item_id: item?.id ?? null, ref: `#${number}`, title: item?.title ?? null, station: item?.station ?? null, change: null, checked: null, unproven: null, doing: null, step_since: null, did: null, why: null };
  if (!item) return { ...base, result: "working", sentence: "It waits to start.", steps: [] };
  const stations = item.detail?.stations ?? outlineStations(item, line);
  const at = stations.find((one) => one.id === item.station);
  const name = at?.name ?? "A step";
  if (isLive(item)) {
    const working = item.state === "working";
    return {
      ...base,
      result: "working",
      sentence: working ? `${name} is working on it.` : item.state === "needs_person" ? `${name} asks a person.` : "It waits to start.",
      doing: working ? (at?.doing ?? null) : null,
      step_since: working ? (at?.started_at ?? item.since) : item.since,
      steps: stepsOf(item, stations, false),
    };
  }
  const change = item.detail?.change ?? null;
  const made = stations.find((one) => one.kind === "repo" && one.summary) ?? at;
  const ended = { ...base, change, checked: proofOf(stations, item.station), unproven: unprovenOf(stations), steps: stepsOf(item, stations, true), did: cut(made?.summary, 220), why: cut(item.why, 220) };
  if (item.state === "out") {
    const size = change && change.total_files > 0 ? ` in ${count(change.total_files, "file")}` : "";
    return { ...ended, result: "would_open", sentence: opens ? `Sensei made the change${size}. For real, it would open a pull request.` : "It got through every step." };
  }
  if (item.state === "sent_back") return { ...ended, result: "stopped", sentence: `${name} stopped it.` };
  if (item.state === "cancelled") return { ...ended, result: "cancelled", sentence: "It was cancelled." };
  return { ...ended, result: "failed", sentence: `It failed at ${name}.` };
}

function headline(tally: TryTally, name: string): string {
  if (!tally.done) {
    const ended = tally.issues - tally.working;
    const so = ended > 0 ? ` ${ended} of ${tally.issues} ${ended === 1 ? "is" : "are"} done.` : "";
    return `Sensei is trying ${name} on ${count(tally.issues, "issue")}.${so}`;
  }
  if (tally.cancelled === tally.issues) return "The try was cancelled.";
  if (tally.issues === 1) return tally.worked === 1 ? "It worked on the issue." : "It did not work on the issue.";
  if (tally.worked === 0) return `It worked on none of the ${tally.issues} issues.`;
  return `It worked on ${tally.worked} of ${tally.issues} issues.`;
}

function means(tally: TryTally, opens: boolean): string {
  if (!tally.done) return "Nothing changes on GitHub during a try. This page updates by itself.";
  const parts: string[] = [];
  if (tally.worked > 0) {
    const each = tally.worked === 1 ? (tally.issues === 1 ? "" : "For 1, ") : tally.worked === tally.issues ? "For each, " : `For ${tally.worked}, `;
    const what = opens ? "Sensei made a change that passed the line's checks" : "Sensei got through every step";
    parts.push(`${each}${each ? what : `${what.charAt(0).toUpperCase()}${what.slice(1)}`}.`);
  }
  if (tally.stopped > 0) parts.push(`${tally.stopped} ${tally.stopped === 1 ? "was" : "were"} stopped by a step of the line.`);
  if (tally.failed > 0) parts.push(`${tally.failed} failed.`);
  if (tally.cancelled > 0 && tally.cancelled < tally.issues) parts.push(`${tally.cancelled} ${tally.cancelled === 1 ? "was" : "were"} cancelled.`);
  if (tally.cancelled === tally.issues) parts.push("Sensei stopped work on every issue of it.");
  if (tally.stopped + tally.failed > 0) parts.push(tally.stopped + tally.failed === 1 ? "Its card says why." : "Each card says why.");
  return parts.join(" ");
}

function nextOf(line: KnownLine, tally: TryTally, asks: boolean): PathAction | null {
  if (!tally.done) return null;
  if (line.record.pushed && line.record.on) {
    return { label: "Give it an issue", does: "The line is on. You pick open issues and Sensei starts on them for real.", do: "go", to: { page: "setup", line: line.id }, needs: "answer" };
  }
  if (tally.worked === 0) {
    return { label: "Try other issues", does: "Opens the setup of this line, where you pick issues for another try. You can change the line first.", do: "go", to: { page: "setup", line: line.id }, needs: "change" };
  }
  return {
    label: "Turn the line on",
    does: asks ? "From then on Sensei works for real on each issue you give it, and asks you before it opens a pull request." : "From then on Sensei works for real on each issue you give it.",
    do: "turn_on",
    to: { page: "setup", line: line.id },
    needs: "change",
  };
}

/** How long one issue of this line took before, from the ones that finished: its own, and those of its tries. */
function usualOf(ctx: Context, line: string, kept: Item[]): string | null {
  const tried = ctx.data
    .tries()
    .filter((one) => one.line === line)
    .sort((a, b) => a.at.localeCompare(b.at))
    .slice(-5)
    .flatMap((one) => Object.values(one.runs).flatMap((id) => ctx.store.get(id) ?? []));
  const took = [...new Set([...kept, ...tried, ...ctx.store.recent(line).slice(0, 20)])]
    .filter((item) => !isLive(item) && item.finished_at && item.state !== "cancelled")
    .map((item) => (Date.parse(item.finished_at as string) - Date.parse(item.run_started_at ?? item.started_at)) / 1000)
    .filter((seconds) => seconds > 0)
    .sort((a, b) => a - b);
  if (took.length === 0) return null;
  return `One issue of this line took about ${about(took[took.length >> 1])}.`;
}

export function tryView(ctx: Context, record: TryRecord): TryView | null {
  const line = ctx.line(record.line);
  if (!line) return null;
  const opens = line.stations.some((station) => station.kind === "repo");
  const asks = line.stations.some((station) => station.kind === "person");
  const items = Object.entries(record.runs).map(([number, runId]) => tryItem(ctx, line, Number(number), runId, opens));
  const kept = Object.values(record.runs).flatMap((id) => ctx.store.get(id) ?? []);
  const tally = tryTally(ctx, record);
  const cost = round(kept.reduce((sum, item) => sum + item.cost_usd, 0));
  const parts = [
    tally.worked > 0 ? `${tally.worked} of ${items.length} ${opens ? "would open a pull request" : "got through every step"}` : "",
    tally.stopped > 0 ? `${tally.stopped} stopped by a step` : "",
    tally.failed > 0 ? `${tally.failed} failed` : "",
    tally.cancelled > 0 ? `${tally.cancelled} cancelled` : "",
    tally.working > 0 ? `${tally.working} still being worked on` : "",
  ].filter(Boolean);
  // A cancelled issue did not run to its end, so it says nothing of what one costs.
  const finished = kept.filter((item) => !isLive(item) && item.state !== "cancelled");
  const view = floorLine(ctx, line);
  const order = new Map(line.stations.map((station, at) => [station.id, at]));
  return {
    id: record.id,
    line: line.id,
    line_name: line.name,
    started_at: record.at,
    done: tally.done,
    estimate: record.estimate,
    cost_usd: cost,
    seconds: kept.reduce((sum, item) => sum + item.worked_s, 0),
    source: sourceOf(ctx, line),
    stations: view.stations.map((station, at) => {
      // On a try's page the stations show the tried issues, not the line's own.
      const on = kept.filter((item) => isLive(item) && item.station === station.id);
      const past = kept.filter((item) => (item.state === "out" && station.kind !== "person") || (order.get(item.station ?? "") ?? -1) > at).length;
      // What ended at this station is said too, so a station where an issue failed never reads as not reached.
      const ended = (state: Item["state"]): number => kept.filter((item) => item.state === state && item.station === station.id).length;
      const here = [
        on.length > 0 ? `${on.length} here` : "",
        past > 0 ? (on.length > 0 ? `${past} done` : `${past} of ${items.length} done`) : "",
        ended("sent_back") > 0 ? `${ended("sent_back")} stopped` : "",
        ended("failed") > 0 ? `${ended("failed")} failed` : "",
        ended("cancelled") > 0 ? `${ended("cancelled")} cancelled` : "",
      ].filter(Boolean);
      const said = station.kind === "person" ? "not asked in a try" : here.length > 0 ? here.join(", ") : tally.done ? "not reached" : "none yet";
      return { ...station, lamp: on.length > 0 ? "working" : "idle", on: on.length, items: on.map(brief), waits_for: null, said, got_through: past };
    }),
    items,
    summary: `${parts.join(". ")}. Nothing was opened or changed.`,
    from_here: finished.length > 0 ? `An issue of this line costs about ${money(round(finished.reduce((sum, item) => sum + item.cost_usd, 0) / finished.length))}.` : "What an issue costs is known once one has finished.",
    headline: headline(tally, line.name),
    means: means(tally, opens),
    did_not: !tally.done
      ? null
      : opens
        ? "Nothing changed on GitHub. No pull request was opened and the issues are as they were. A try is a rehearsal."
        : "Nothing changed outside Genba. A try is a rehearsal.",
    usual: tally.done ? null : (usualOf(ctx, line.id, kept) ?? "A try usually takes a few minutes for each issue."),
    next: nextOf(line, tally, asks),
    line_on: line.record.pushed !== null && line.record.on,
  };
}
