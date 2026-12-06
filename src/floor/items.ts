/**
 * An item as its page shows it, and the lists of items. Built from what the
 * store holds. Nothing here calls Sensei.
 */
import type { ItemBrief, ItemDetail, ItemStation, Page, PullRequestView, Question, StationRunState, WaitsFor } from "../shared/api.js";
import type { TryRecord } from "../data/state.js";
import type { Context, KnownLine } from "../engine/context.js";
import { sourceOf } from "./lines.js";
import { capital, mayAnswer, waitsView, whoWord } from "./people.js";
import { mergeOfItem } from "./merges.js";
import { cut, DRAFT_LEFT, pullRequestView } from "./read.js";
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
export function outlineStations(item: Item, line: KnownLine): ItemStation[] {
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

/** What a person is asked when the steps were not read yet: only that the issue waits. */
function plainQuestion(item: Item): Question {
  return {
    kind: "approval",
    text: "This issue waits for an answer.",
    why: null,
    action: null,
    station: item.station,
    since: item.since,
    choices: [
      { decision: "approve", label: "Yes", key: "A", needs_text: false, does: "Sensei goes on." },
      { decision: "correct", label: "Say what to change", key: "C", needs_text: true, does: "Sensei works on it again with your words." },
      { decision: "reject", label: "No", key: "R", needs_text: false, does: "Sensei stops here." },
    ],
  };
}

export function questionOf(item: Item): Question | null {
  if (item.state !== "needs_person") return null;
  return item.detail?.question ?? plainQuestion(item);
}

function sentenceOf(item: Item, station: string | null, who: string): string {
  const at = station ?? "a step";
  switch (item.state) {
    case "waiting_to_start":
      return "It waits to start.";
    case "working":
      return `${at} is working on it.`;
    case "needs_person":
      return `It waits for ${who} at ${at}.`;
    case "out":
      if (item.try) return item.detail?.change ? "A try: it would open a pull request. Nothing was opened." : "A try: it got through every step. Nothing was opened.";
      return item.pr_url ? "A pull request was opened for it." : "It is done. No pull request was needed.";
    case "sent_back":
      return `${at} stopped it.`;
    case "failed":
      return `It stopped at ${at}.`;
    case "cancelled":
      return "It was cancelled.";
  }
}

/** The try an item is of. Undefined: it is the line's own work, or the try is no longer kept. */
export function tryOf(ctx: Context, item: Pick<Item, "id" | "try">): TryRecord | undefined {
  if (!item.try) return undefined;
  return ctx.data.tries().find((one) => Object.values(one.runs).includes(item.id));
}

/**
 * Whether an issue's pull request opened as a draft that a person has to
 * mark ready for review on GitHub. Null: its stations were not read, or
 * its merge is offered here or was allowed, and Sensei marks it ready then.
 */
export function draftLeft(ctx: Context, item: Item): boolean | null {
  return mergeOfItem(ctx, item).merge === null ? item.draft : null;
}

/** The top of an item's page: its state in plain words, what that means, and what is left to do or happens by itself. */
export function storyOf(
  item: Item,
  line: KnownLine | undefined,
  station: string | null,
  waits: WaitsFor,
  pull: PullRequestView | null,
  acts = true,
  merging: Pick<ItemDetail, "merge" | "revert"> = { merge: null, revert: null },
): Pick<ItemDetail, "headline" | "means" | "after"> {
  const { merge, revert: back } = merging;
  const at = station ?? "a step";
  const asks = line?.stations.some((one) => one.kind === "person") === true;
  const opens = line?.stations.some((one) => one.kind === "repo") === true;
  const on = line !== undefined && line.record.pushed !== null && line.record.on;
  const rehearsal = "This is a try: a rehearsal. Nothing changes on GitHub whatever it does.";
  const forReal = on ? "The line is on. Give it this issue to have the work done for real." : "To have this done for real, turn the line on and give it this issue.";
  const why = cut(item.why, 300);
  switch (item.state) {
    case "waiting_to_start":
      return { headline: "It waits to start.", means: item.try ? rehearsal : "Sensei starts on it when the line has room.", after: null };
    case "working":
      // A person said no a moment ago. Sensei has not said yet that it stopped.
      if (item.detail?.rejected && item.detail.none_waits) {
        return { headline: "A person said no. Sensei is stopping it.", means: item.try ? rehearsal : "Nothing was opened. There is nothing to do.", after: null };
      }
      return {
        headline: `Sensei is working on it, at ${at}.`,
        means: item.try ? rehearsal : "There is nothing to do. This page updates by itself.",
        after: item.try ? null : asks ? "When the change is ready it waits for a person here, before any pull request is opened." : opens ? "When the change is ready Sensei opens a pull request." : null,
      };
    case "needs_person": {
      const action = item.detail?.question?.kind === "action";
      return {
        headline: waits.you && acts ? "It is waiting for you." : waits.you ? "It is waiting for a person." : `It is waiting for ${whoWord(waits)}.`,
        means: action ? "A step wants to do something that needs a yes first." : "Sensei made a change and stopped before opening anything. It asks first.",
        // Someone who may only see is not told they can answer.
        after: item.try ? rehearsal : waits.you && acts ? "Nothing happens until you answer." : acts ? "Nothing happens until it is answered. You can answer it too." : "Nothing happens until it is answered.",
      };
    }
    case "out":
      if (item.try) {
        return {
          headline: "This was a try, and it worked.",
          means: opens ? "Sensei made the change as a rehearsal. Nothing changed on GitHub: no pull request was opened and the issue is as it was." : "Sensei got through every step as a rehearsal. Nothing changed outside Genba.",
          after: forReal,
        };
      }
      if (pull) {
        const number = pull.number !== null ? ` #${pull.number}` : "";
        if (pull.fate === "merged") {
          // A merged change that is being reverted, or was: the story says so first.
          if (back?.state === "done") return { headline: "Its change was merged, then reverted.", means: back.sentence, after: null };
          if (back?.state === "proposed") {
            const allowed = back.merge?.state === "waiting";
            return {
              headline: "Its change was merged. A pull request that reverts it is open.",
              means: back.sentence,
              after: allowed ? "The revert is allowed. GitHub merges it once its checks pass." : back.merge?.can.allow ? "Nothing is reverted until a person allows that merge. The card below has the button." : "Nothing is reverted until a person allows that merge.",
            };
          }
          return { headline: `Its pull request${number} was merged.`, means: "The change is in the repository.", after: back?.can.ask ? "There is nothing to do. If the change turns out wrong, it can be reverted from the card below." : null };
        }
        if (pull.fate === "closed") return { headline: `Its pull request${number} was closed without merging.`, means: "The change did not go in.", after: null };
        if (pull.fate === "missing") return { headline: `Its pull request${number} is gone from GitHub.`, means: pull.sentence, after: null };
        const open = pull.fate === "checks_failing" ? "The pull request is open on GitHub and its checks fail." : "The pull request is open on GitHub.";
        // On a line that offers the merge, what is left is not on GitHub: a person allows the merge here.
        if (merge?.state === "waiting") return { headline: `The merge of pull request${number} is allowed.`, means: merge.sentence, after: "There is nothing to do. This page says so when GitHub has merged it." };
        if (merge && (merge.can.allow || merge.for_other)) {
          return {
            headline: merge.can.allow ? `Pull request${number} waits for you to allow its merge.` : `Pull request${number} waits for a person to allow its merge.`,
            means: merge.state === "none" ? `${open} Nobody has allowed the merge yet.` : merge.sentence,
            after: merge.can.allow ? "Nothing is merged until a person allows it. The card below shows the commit and has the button." : "Nothing is merged until a person allows it.",
          };
        }
        if (merge?.not_possible) return { headline: `It opened pull request${number}.`, means: open, after: merge.not_possible };
        return {
          headline: `It opened ${pull.draft ? "draft " : ""}pull request${number}.`,
          means: open,
          // GitHub merges no draft, so a person is not told to merge one.
          after: pull.draft ? DRAFT_LEFT : "What is left is yours: read it and merge it on GitHub. The issue closes then.",
        };
      }
      return { headline: "It got through every step.", means: "This line opens no pull request.", after: null };
    case "sent_back":
      return {
        headline: item.try ? `This was a try. ${capital(at)} stopped it.` : item.rejected ? "A person said no to the change." : `${capital(at)} stopped it.`,
        means: `${item.rejected ? "" : why ? `${why} ` : ""}${item.try ? "Nothing changed on GitHub." : "No pull request was opened. The issue is as it was."}`,
        // A no cannot be taken back. The way on, for someone who pressed it by mistake, is to give the issue again.
        after: item.try ? "Change the line or pick another issue, then try again." : item.rejected && on ? "If that was not meant, give the line this issue again. Sensei starts over." : null,
      };
    case "failed":
      return {
        headline: item.try ? `This was a try. It failed at ${at}.` : `It failed at ${at}.`,
        means: `${cut(item.failed?.reason, 300) ?? why ?? "Sensei did not say why."} ${item.try ? "Nothing changed on GitHub." : "No pull request was opened."}`,
        after: null,
      };
    case "cancelled":
      return { headline: item.try ? "This was a try. It was cancelled." : "It was cancelled.", means: "Sensei stopped work on it. Nothing was opened.", after: null };
  }
}

/**
 * The step an issue is at, as its page says it. For one that is being worked
 * on that is the step working now. Between two steps, when the last one read
 * has passed and the next has not been read yet, it is the next one, so the
 * sentence and the picture of the steps never say different things.
 */
export function stepNow(item: Item, stations: ItemStation[]): ItemStation | undefined {
  const at = stations.findIndex((station) => station.id === item.station);
  if (item.state !== "working") return stations[at];
  return stations.find((station) => station.state === "working") ?? (stations[at]?.state === "passed" ? (stations[at + 1] ?? stations[at]) : stations[at]);
}

/**
 * What an issue cost and how long Sensei worked on it. While it is on its way
 * Sensei's own total trails its steps, so the page would say `$0` under a
 * step that cost money. It never says less than the steps it lists.
 */
export function totalsOf(item: Pick<Item, "cost_usd" | "worked_s">, stations: ItemStation[]): { cost_usd: number; worked_s: number } {
  const agents = stations.filter((station) => station.kind === "agent");
  const cost = agents.reduce((sum, station) => sum + (station.cost_usd ?? 0), 0);
  const seconds = agents.reduce((sum, station) => sum + (station.seconds ?? 0), 0);
  return { cost_usd: Math.max(item.cost_usd, Math.round(cost * 100) / 100), worked_s: Math.max(item.worked_s, Math.round(seconds)) };
}

export function itemDetail(ctx: Context, item: Item): ItemDetail {
  const line = ctx.line(item.line);
  const stations = item.detail?.stations ?? (line ? outlineStations(item, line) : []);
  const now = stepNow(item, stations);
  const stationName = now?.name ?? null;
  const source = line ? sourceOf(ctx, line) : null;
  const pull = pullRequestView(item.pr_url, ctx.have.pull_request_fate === true ? (item.pull ?? undefined) : undefined, item.outcome, draftLeft(ctx, item));
  const finished = !isLive(item);
  const waits = waitsView(ctx, item);
  const lasted = finished && item.finished_at ? (Date.parse(item.finished_at) - Date.parse(item.started_at)) / 1000 : null;
  // The wait was measured when the stations were read. An item that still waits has waited on since.
  const since = item.state === "needs_person" && item.detail?.waiting_since ? Math.max(0, Math.round((ctx.now().getTime() - Date.parse(item.detail.read_at)) / 1000)) : 0;
  const measured = item.detail && item.detail.waited_s !== null ? item.detail.waited_s + since : null;
  // On a server, a person who can only see is offered nothing to do with an item.
  const acts = mayAnswer(ctx);
  const totals = isLive(item) ? totalsOf(item, stations) : { cost_usd: item.cost_usd, worked_s: item.worked_s };
  const merging = mergeOfItem(ctx, item);
  return {
    ...brief(item),
    cost_usd: totals.cost_usd,
    station: now?.id ?? item.station,
    line_name: line?.name ?? item.line,
    sentence: sentenceOf(item, stationName, whoWord(waits)),
    ...storyOf(item, line, stationName, waits, pull, mayAnswer(ctx), merging),
    try_id: tryOf(ctx, item)?.id ?? null,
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
    worked_s: totals.worked_s,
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
    ...merging,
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
