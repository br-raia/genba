/**
 * How work is said in a list and on a try: the colour and words of a row,
 * the pill of a try by how it went, and the choices of the Work page.
 * Plain functions, so their answers are held by tests.
 */
import type { ItemDetail, LineState, WorkEnded, WorkRow } from "../../shared/api.js";
import type { Tone } from "./format.js";

/** The ways Work is filtered by how a piece of work ended, in the order shown. */
export const ENDED_CHOICES: { id: "all" | WorkEnded; name: string }[] = [
  { id: "all", name: "All" },
  { id: "going", name: "Not ended yet" },
  { id: "finished", name: "Finished" },
  { id: "stopped", name: "Stopped" },
  { id: "failed", name: "Failed" },
  { id: "cancelled", name: "Cancelled" },
];

const RESULT_TONE: Record<WorkRow["result"], Tone> = { working: "work", waiting: "ask", pull_request: "done", done: "done", stopped: "ask", failed: "bad", cancelled: "idle" };

/** The colour of a row of work. A try that ended is grey whatever came of it: nothing was opened, so it does not read as a result. */
export function workTone(row: Pick<WorkRow, "result"> & { item: { try: boolean } }): Tone {
  if (row.item.try && row.result !== "working" && row.result !== "waiting") return "idle";
  return RESULT_TONE[row.result];
}

/** The words of a row without `A try: ` in front, for a row that already carries the mark of a try. */
export function withoutTry(words: string): string {
  const rest = words.replace(/^A try: /, "");
  return rest === words ? words : `${rest.charAt(0).toUpperCase()}${rest.slice(1)}`;
}

/** When a row last moved, in words: `4 min ago`, `just now`, and for work that has not ended `for 4 min`. */
export function whenWords(waited: string | null, going: boolean): string {
  if (!waited) return "";
  if (waited === "now") return "just now";
  return going ? `for ${waited}` : `${waited} ago`;
}

/**
 * The pill at the top of a try. A try that ended is not a success by
 * ending: green only when every issue worked, red when none did.
 */
export function tryPill(done: boolean, worked: number, issues: number, cancelled = 0): { tone: Tone; words: string } {
  if (!done) return { tone: "work", words: "A try: running" };
  if (issues > 0 && cancelled === issues) return { tone: "idle", words: "A try: cancelled" };
  if (worked === 0) return { tone: "bad", words: issues === 1 ? "A try: it did not work" : "A try: none worked" };
  if (worked === issues) return { tone: "done", words: issues === 1 ? "A try: it worked" : "A try: all worked" };
  return { tone: "ask", words: `A try: ${worked} of ${issues} worked` };
}

/**
 * The pill of the card "Is it on?" on a line's page. It answers that
 * question and nothing else: how the line stands (working, needs a
 * person) is said at the top of the page.
 */
/** Whether Sensei has a line of this name that this Genba did not send: the file tab says so, and so does every page. */
export function fromElsewhere(line: { sync: { state: string; pushed_at: string | null } }): boolean {
  return line.sync.state === "sensei_changed" && line.sync.pushed_at === null;
}

export function onPill(state: LineState, paused: boolean, stoppedItself: boolean, elsewhere = false): { tone: Tone; word: string } {
  // Sensei has it from another Genba, where it may be on: only that it is not run from here is known.
  if (state === "not_pushed" && elsewhere) return { tone: "idle", word: "Not run from here" };
  if (state === "not_pushed") return { tone: "idle", word: "Not turned on yet" };
  if (state === "off") return { tone: "idle", word: "Off" };
  if (stoppedItself) return { tone: "bad", word: "Stopped itself" };
  if (paused) return { tone: "bad", word: "Paused" };
  return { tone: "done", word: "On" };
}

/**
 * Whether opening the pull request on GitHub is an issue's main button.
 * Only while reading and merging it there is what is left: where its merge
 * is allowed in Genba the card of the merge has the main button, and once
 * it is merged, closed or gone nothing is left to do.
 */
export function mainIsPull(item: Pick<ItemDetail, "try" | "pull_request" | "merge" | "revert">): boolean {
  const pull = item.pull_request;
  if (!pull || item.try) return false;
  if (pull.fate !== "open" && pull.fate !== "checks_failing" && pull.fate !== "not_known") return false;
  return !(item.merge?.can.allow || item.merge?.can.take_back || item.revert?.merge?.can.allow);
}

/**
 * The pill above an issue's headline. Once its pull request is no longer
 * open the pill says what became of it, so a merged or reverted change
 * does not still read "Pull request opened".
 */
export function storyPill(item: Pick<ItemDetail, "try" | "pull_request" | "revert">, tone: Tone, word: string): { tone: Tone; words: string } {
  const pull = item.pull_request;
  if (!pull || item.try) return { tone, words: word };
  if (item.revert?.state === "done") return { tone: "idle", words: "Merged, then reverted" };
  if (pull.fate === "merged") return { tone: "done", words: "Merged" };
  if (pull.fate === "closed") return { tone: "idle", words: "Closed without merging" };
  if (pull.fate === "missing") return { tone: "idle", words: "Pull request gone" };
  return { tone, words: word };
}

/**
 * What the list of a step says when it is empty. A step lists the issues
 * that are at it now and those that ended at it. One that passed it has
 * moved on, so the sentence does not say that none reached it.
 */
export const STEP_EMPTY = "No issue is at this step now, and none ended here. An issue that passed it has moved on.";

/** A way out of a page that could not be shown. */
export type WayOut = { do: "retry"; label: string } | { do: "go"; label: string; to: string };

/**
 * The ways out of a page that could not be shown. Asking again helps when
 * something went wrong on the way. It does not help when the thing is not
 * there (an old address, a line that was removed): then the page leads to
 * the list where such things are, and home.
 */
export function waysOut(code: string, back: { label: string; to: string } | null): WayOut[] {
  const home: WayOut = { do: "go", label: "Go home", to: "/" };
  if (code !== "not_found") return [{ do: "retry", label: "Try again" }, home];
  return back ? [{ do: "go", ...back }, home] : [home];
}

/**
 * What the open panel of Needs you does with an issue: ask its question, or
 * say what became of it. The list is read a moment after an answer, and the
 * issue itself sooner, so for that moment the issue is newer than the list.
 * An issue Genba knows does not wait any more is not asked about again.
 */
export function askOf<Asked>(listed: Asked, read: { question: Asked | null; headline: string } | null | undefined): { ask: Asked } | { ask: null; says: string } {
  if (!read) return { ask: listed };
  return read.question ? { ask: read.question } : { ask: null, says: read.headline };
}

/** Under the heading of Lines. Someone who may not change a line is not told they can. */
export function linesSub(mayChange: boolean): string {
  return mayChange ? "A line takes issues through its steps. Open one to see it, or to change how it works." : "A line takes issues through its steps. Open one to see it.";
}

/** What the Work page says under its title: how many, and of what. */
export function workSub(total: number, everything: number, filtered: boolean): string {
  if (everything === 0) return "Everything the lines worked on, newest first.";
  const all = `${everything} ${everything === 1 ? "issue" : "issues"}`;
  return filtered ? `${total} of ${all} fit. Newest first.` : `${all} the lines worked on, newest first. A try is marked as a try.`;
}
