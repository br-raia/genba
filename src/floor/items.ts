/**
 * An item as its page shows it, and the lists of items. Built from what the
 * store holds. Nothing here calls Sensei.
 */
import type { ItemBrief, ItemDetail, ItemStation, Page, Question, StationRunState } from "../shared/api.js";
import type { Context, KnownLine } from "../engine/context.js";
import { sourceOf } from "./lines.js";
import { mayAnswer, waitsView, whoWord } from "./people.js";
import { mergeOfItem } from "./merges.js";
import { pullRequestView } from "./read.js";
import { brief, isLive, type Item } from "./store.js";

const FROM_STATUS: Record<string, StationRunState> = {
  pending: "ahead",
  running: "working",
  waiting: "asks",
  done: "passed",
  verified: "passed",
  unverified: "sent_back",
  skipped: "skipped",
  failed: "failed",
};

/** The stations of an item whose stations were not read from Sensei: only where each stands. */
function outlineStations(item: Item, line: KnownLine): ItemStation[] {
  const status = new Map(item.steps);
  return line.stations.map((station) => {
    const ran = status.get(station.step) ?? "pending";
    const personAfter = line.stations.some((other) => other.kind === "person" && other.step === station.step);
    let state: StationRunState = FROM_STATUS[ran] ?? "ahead";
    if (station.kind === "person") {
      state = ran === "waiting" ? "asks" : ran === "verified" || ran === "done" ? "passed" : ran === "skipped" ? "skipped" : "ahead";
    } else if (ran === "waiting" && personAfter) {
      state = "passed";
    }
    if (item.state === "sent_back" && item.station === station.id && state === "passed") state = "sent_back";
    return {
      id: station.id,
      name: station.name,
      kind: station.kind,
      state,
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
      why: item.station === station.id ? item.why : null,
    };
  });
}

/** What a person is asked when the stations were not read yet: only that the item waits. */
function plainQuestion(item: Item): Question {
  return {
    kind: "approval",
    text: "This item waits for an answer.",
    why: null,
    action: null,
    station: item.station,
    since: item.since,
    choices: [
      { decision: "approve", label: "Yes", key: "A", needs_text: false },
      { decision: "correct", label: "Say what to change", key: "C", needs_text: true },
      { decision: "reject", label: "No", key: "R", needs_text: false },
    ],
  };
}

export function questionOf(item: Item): Question | null {
  if (item.state !== "needs_person") return null;
  return item.detail?.question ?? plainQuestion(item);
}

function sentenceOf(item: Item, station: string | null, who: string): string {
  const at = station ?? "a station";
  switch (item.state) {
    case "waiting_to_start":
      return "It waits to start.";
    case "working":
      return `${at} is working on it.`;
    case "needs_person":
      return `It waits for ${who} at ${at}.`;
    case "out":
      if (item.try) return item.detail?.change ? "A try: it would open a pull request. Nothing was opened." : "A try: it got through every station. Nothing was opened.";
      return item.pr_url ? "It came out as a pull request." : "It came out of the line.";
    case "sent_back":
      return `${at} sent it back.`;
    case "failed":
      return `It stopped at ${at}.`;
    case "cancelled":
      return "It was cancelled.";
  }
}

export function itemDetail(ctx: Context, item: Item): ItemDetail {
  const line = ctx.line(item.line);
  const stations = item.detail?.stations ?? (line ? outlineStations(item, line) : []);
  const stationName = stations.find((station) => station.id === item.station)?.name ?? null;
  const source = line ? sourceOf(ctx, line) : null;
  const pull = pullRequestView(item.pr_url, ctx.have.pull_request_fate === true ? (item.pull ?? undefined) : undefined, item.outcome);
  const finished = !isLive(item);
  const waits = waitsView(ctx, item);
  const lasted = finished && item.finished_at ? (Date.parse(item.finished_at) - Date.parse(item.started_at)) / 1000 : null;
  // The wait was measured when the stations were read. An item that still waits has waited on since.
  const since = item.state === "needs_person" && item.detail?.waiting_since ? Math.max(0, Math.round((ctx.now().getTime() - Date.parse(item.detail.read_at)) / 1000)) : 0;
  const measured = item.detail && item.detail.waited_s !== null ? item.detail.waited_s + since : null;
  // On a server, a person who can only see is offered nothing to do with an item.
  const acts = mayAnswer(ctx);
  return {
    ...brief(item),
    line_name: line?.name ?? item.line,
    sentence: sentenceOf(item, stationName, whoWord(waits)),
    source: {
      kind: item.number !== null ? "github" : (source?.kind ?? "hand"),
      text: item.number !== null ? `Issue #${item.number}` : (source?.text ?? "By hand"),
      url: item.url,
    },
    stations,
    question: questionOf(item),
    change: item.detail?.change ?? null,
    pull_request: pull,
    outcome: item.outcome ? { said: item.outcome === "success" ? "right" : "wrong", note: item.outcome_note, at: item.outcome_at } : null,
    on_sensei: item.on_sensei,
    worked_s: item.worked_s,
    waited_s: measured ?? (lasted !== null && item.asked > 0 ? Math.max(0, Math.round(lasted - item.worked_s)) : null),
    read_at: item.detail && item.detail_print === item.fingerprint ? item.detail.read_at : null,
    waits_for: item.state === "needs_person" ? waits : null,
    can: {
      answer: acts && item.state === "needs_person",
      // A person can still answer an item they handed to someone else.
      ask: acts && item.state === "needs_person" && !item.try && ctx.have.ask_someone === true,
      say: acts && item.state === "working",
      cancel: acts && isLive(item),
      // Only when Sensei does not know what became of the pull request, and nobody has said yet.
      say_outcome: acts && finished && item.state !== "cancelled" && !item.try && item.pr_url !== null && pull?.state === "not_known" && item.outcome === null,
    },
    ...mergeOfItem(ctx, item),
  };
}

export interface ItemsQuery {
  line?: string;
  state?: string;
  station?: string;
  q?: string;
  /** True: tries only. False or left out: no tries. */
  tries?: boolean;
  limit: number;
  cursor: number;
}

/** Items newest first, a page at a time. `q` finds by issue number, title or line. */
export function itemsPage(ctx: Context, query: ItemsQuery): Page<ItemBrief> {
  const q = query.q?.trim().toLowerCase().replace(/^#/, "");
  const found = ctx.store.all().filter(
    (item) =>
      item.try === (query.tries ?? false) &&
      (!query.line || item.line === query.line) &&
      (!query.state || item.state === query.state) &&
      (!query.station || item.station === query.station) &&
      (!q || String(item.number ?? "") === q || (item.title ?? "").toLowerCase().includes(q) || item.line.includes(q)),
  );
  const items = found.slice(query.cursor, query.cursor + query.limit).map(brief);
  return { items, next: query.cursor + query.limit < found.length ? String(query.cursor + query.limit) : null, total: found.length };
}
