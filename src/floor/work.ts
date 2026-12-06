/**
 * Work: everything that ran, across lines, newest first. An issue a line
 * works on for real and an issue of a try are both here, and a try says it
 * is one. Built on demand from the store. Nothing here calls Sensei.
 */
import type { WorkEnded, WorkResponse, WorkRow } from "../shared/api.js";
import type { Context } from "../engine/context.js";
import { didOf } from "./home.js";
import { waitsView, whoWord } from "./people.js";
import { workOf } from "./path.js";
import { brief, isLive, type Item } from "./store.js";

export const WORK_ENDED: readonly WorkEnded[] = ["going", "finished", "stopped", "failed", "cancelled"];

export interface WorkQuery {
  line?: string;
  /** How it ended. Left out: everything. */
  ended?: string;
  /** Finds by the issue's number or a word of its title. */
  q?: string;
  /** True: only issues of tries. */
  tries?: boolean;
  limit: number;
  cursor: number;
}

/** When a piece of work last moved: when it ended, else when it began. */
const movedAt = (item: Item): string => item.finished_at ?? item.started_at;

function endedAs(item: Item): WorkEnded {
  if (isLive(item)) return "going";
  return item.state === "out" ? "finished" : item.state === "sent_back" ? "stopped" : item.state === "cancelled" ? "cancelled" : "failed";
}

/** One piece of work as a row: what it is, where it stands in a few words, and why when it did not get through. */
export function workRow(ctx: Context, item: Item): WorkRow {
  if (!isLive(item)) {
    const did = didOf(ctx, item);
    return { item: did.item, line_name: did.line_name, ended: endedAs(item), result: did.result, words: did.words, why: did.why, pull: did.pull, try_id: did.try_id, at: movedAt(item) };
  }
  const work = workOf(ctx, item);
  const tried = item.try ? "A try: " : "";
  const at = work.step ?? "a step";
  const words =
    item.state === "needs_person"
      ? `${tried}${tried ? "waiting" : "Waiting"} for ${whoWord(waitsView(ctx, item))} at ${at}`
      : item.state === "working"
        ? `${tried}${tried ? "being" : "Being"} worked on at ${at}`
        : `${tried}${tried ? "waits" : "Waits"} to start`;
  return { item: brief(item), line_name: work.line_name, ended: "going", result: item.state === "needs_person" ? "waiting" : "working", words, why: null, pull: null, try_id: work.try_id, at: movedAt(item) };
}

/** Why the list is empty, in one sentence. Null: it is not. */
function emptyWords(ctx: Context, total: number, filtered: boolean): string | null {
  if (total > 0) return null;
  if (filtered) return "Nothing fits that.";
  if (ctx.lines().length === 0) return "Nothing has run yet, because there is no line yet. Work is listed here once a line is tried or given an issue.";
  return "Nothing has run yet. Work is listed here once a line is tried or given an issue.";
}

/** Everything that ran, newest first, a page at a time. */
export function workPage(ctx: Context, query: WorkQuery): WorkResponse {
  const q = query.q?.trim().toLowerCase().replace(/^#/, "");
  const names = new Map(ctx.lines().map((line) => [line.id, line.name.toLowerCase()]));
  const all = ctx.store.all();
  const found = all
    .filter(
      (item) =>
        (!query.tries || item.try) &&
        (!query.line || item.line === query.line) &&
        (!query.ended || endedAs(item) === query.ended) &&
        (!q || String(item.number ?? "") === q || (item.title ?? "").toLowerCase().includes(q) || (names.get(item.line) ?? item.line).includes(q)),
    )
    .sort((a, b) => movedAt(b).localeCompare(movedAt(a)));
  const filtered = Boolean(query.tries || query.line || query.ended || q);
  return {
    items: found.slice(query.cursor, query.cursor + query.limit).map((item) => workRow(ctx, item)),
    next: query.cursor + query.limit < found.length ? String(query.cursor + query.limit) : null,
    total: found.length,
    lines: ctx.lines().map((line) => ({ id: line.id, name: line.name })),
    everything: all.length,
    empty: emptyWords(ctx, found.length, filtered && all.length > 0),
  };
}