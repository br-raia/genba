/**
 * Whether a line's newest items failed the same way, decided only from
 * what Sensei gives: the station, the kind of failure, and the reason.
 * Nothing here calls Sensei or keeps anything. `docs/stage-3.md` says the
 * rule in words.
 */
import type { StopRecord } from "../data/state.js";
import type { StationRef } from "../lines/compile.js";
import { STOP_AFTER } from "../shared/rules.js";
import { codeOf } from "./read.js";
import { brief, type Item } from "./store.js";

/** How an item failed, in the three parts that are compared. */
export interface Failure {
  /** The step that failed, as Sensei names it. */
  step: string | null;
  /** The code the item's own error starts with. */
  kind: string;
  /** The reason's code, when the failed step's error starts with one. */
  code: string | null;
  /** The reason's whole text, when it starts with no code. Compared letter for letter. */
  text: string | null;
}

export function failureOf(item: Item): Failure | null {
  if (item.state !== "failed" || !item.failed) return null;
  const reason = item.failed.reason;
  const code = codeOf(reason);
  return { step: item.failed.step, kind: item.failed.kind, code, text: code === null && reason ? reason : null };
}

/** The same step, the same kind, and the same reason: its code, else its text exactly, else none on both. */
export function sameFailure(a: Failure, b: Failure): boolean {
  return a.step === b.step && a.kind === b.kind && a.code === b.code && a.text === b.text;
}

export type Row =
  /** Nothing to stop for. */
  | { stop: false; unread: string[] }
  | { stop: true; items: Item[]; failure: Failure; count: number; late: boolean };

/**
 * Looks at a line's finished items, newest first. Cancelled items are left
 * out, and only items Sensei made after `after` count. The newest three
 * must each have failed, and failed the same way. `unread` names the
 * failed items whose failed step was not read yet: the reason is in there.
 */
export function rowOf(recent: Item[], after: string, lastStop: StopRecord | undefined): Row {
  const counted = recent.filter((item) => item.state !== "cancelled" && !item.try && item.started_at > after);
  const newest = counted.slice(0, STOP_AFTER);
  if (newest.length < STOP_AFTER || !newest.every((item) => item.state === "failed")) return { stop: false, unread: [] };
  const unread = newest.filter((item) => !item.failed?.read).map((item) => item.id);
  if (unread.length > 0) return { stop: false, unread };
  const first = failureOf(newest[0]);
  if (!first) return { stop: false, unread: [] };
  // The row goes on for as long as the items before failed the same way. Those further back are counted when they were read.
  let count = 0;
  for (const item of counted) {
    const failure = item.failed?.read ? failureOf(item) : null;
    if (!failure || !sameFailure(first, failure)) break;
    count += 1;
  }
  if (count < STOP_AFTER) return { stop: false, unread: [] };
  // Never twice for the same items: a row that shares one with the last stop is not new.
  const stopped = new Set(lastStop?.items.map((item) => item.id));
  if (newest.some((item) => stopped.has(item.id))) return { stop: false, unread: [] };
  // Had Genba been open when the third one ended, it would have stopped the line then.
  return { stop: true, items: newest, failure: first, count, late: newest[0].ended_unseen };
}

const TIMES = ["", "once", "twice", "three times"];

/** Why the line stopped, in one sentence, for the station it stopped at. */
export function whyOf(stationName: string, failure: Failure, count: number, late: boolean): string {
  const times = TIMES[count] ?? `${count} times`;
  const closed = late ? " while Genba was closed" : "";
  const named = failure.code ?? (failure.kind !== "step_failed" && failure.kind !== "unknown" ? failure.kind : null);
  if (named) return `${stationName} failed the same way ${times}${closed} (${named}).`;
  if (failure.text !== null) return `${stationName} failed the same way ${times}${closed}.`;
  return `${stationName} failed ${times}${closed}, and Sensei gave no reason.`;
}

export function stopRecord(row: Extract<Row, { stop: true }>, stations: StationRef[], at: string): StopRecord {
  const { failure } = row;
  // A step of Sensei's that Genba has no step of the line for is named by its id, as Sensei names it.
  const station = stations.find((one) => one.kind !== "person" && one.step === failure.step);
  const name = station?.name ?? (failure.step ? `The step ${failure.step}` : "A step");
  return {
    at,
    station: station?.id ?? null,
    step: failure.step,
    kind: failure.kind,
    code: failure.code,
    reason: failure.code !== null ? "code" : failure.text !== null ? "text" : "none",
    count: row.count,
    items: row.items.map((item) => ({ id: item.id, ref: brief(item).ref })),
    late: row.late,
    why: whyOf(name, failure, row.count, row.late),
  };
}
