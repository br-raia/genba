/**
 * A line as the pages show it: its state in one sentence, its steps and
 * what is at each, what it finished, its limits and who keeps them.
 * Built on demand from what the store and the context hold. Nothing here
 * calls Sensei.
 */
import type {
  Dot,
  FloorCounts,
  FloorLine,
  FloorResponse,
  FloorStation,
  Lamp,
  LineLimits,
  LineSource,
  LineState,
  LimitView,
  StopView,
} from "../shared/api.js";
import type { Context, KnownLine } from "../engine/context.js";
import type { CompiledStart } from "../lines/compile.js";
import { drift } from "../lines/plan.js";
import { baseOf } from "../lines/compile.js";
import { levelNow, openOffer, stopView } from "./levels.js";
import { mergeForOther, mergeNeedsCount, mergeWaits, type MergeWaits } from "./merges.js";
import { forOther, mayAnswer, nameOf, waitsFor, whoWord } from "./people.js";
import { brief, dayOf, type Item } from "./store.js";

const BOXES = 4;

export function money(usd: number): string {
  return Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`;
}

/** `3 issues`, `1 issue`. */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The last `days` days in this machine's time, oldest first, ending today. */
export function lastDays(now: Date, days: number): string[] {
  const out: string[] = [];
  for (let back = days - 1; back >= 0; back--) {
    out.push(dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, 12)));
  }
  return out;
}

/** What starts a line on Sensei: as pushed, else as the file would have it. */
export function startOf(line: KnownLine): CompiledStart | null {
  return line.record.pushed?.start ?? line.compiled?.start ?? null;
}

export function sourceOf(ctx: Context, line: KnownLine): LineSource {
  const start = startOf(line);
  // On a Sensei that cannot start a line from a label, such a line starts by hand, and the floor says so.
  if (start?.kind === "rule" && ctx.have.rules !== false) {
    return { kind: "github", text: "GitHub Issues", label: start.rule.when.label, waiting: ctx.starts(line).rule?.today.waiting ?? null };
  }
  if (start?.kind === "schedule") {
    const when = start.schedule.when;
    return { kind: "schedule", text: when.charAt(0).toUpperCase() + when.slice(1), label: null, waiting: null };
  }
  return { kind: "hand", text: "By hand", label: null, waiting: null };
}

/** What a line's finished and live items cost today and this month, as Genba counted it. */
function countedSpend(ctx: Context, line: KnownLine): { today: number; month: number } {
  const now = ctx.now();
  const today = dayOf(now);
  let day = 0;
  let month = 0;
  for (const name of lastDays(now, now.getDate())) {
    const usd = ctx.store.bucket(line.id, name)?.usd ?? 0;
    month += usd;
    if (name === today) day += usd;
  }
  for (const id of ctx.store.live(line.id)) {
    const cost = ctx.store.get(id)?.cost_usd ?? 0;
    day += cost;
    month += cost;
  }
  return { today: Math.round(day * 100) / 100, month: Math.round(month * 100) / 100 };
}

export function limitsOf(ctx: Context, line: KnownLine): LineLimits {
  const start = startOf(line);
  const pushedRule = line.record.pushed?.start.kind === "rule" ? line.record.pushed.start.rule : null;
  const limits = line.line?.limits ?? {
    at_once: pushedRule?.at_once ?? 3,
    a_day: pushedRule?.a_day_usd ?? null,
    a_month: pushedRule?.a_month_usd ?? null,
    an_item: pushedRule?.an_item_usd ?? line.record.pushed?.request.budget_usd ?? null,
  };
  const rule = ctx.starts(line).rule;
  const counted = rule ? null : countedSpend(ctx, line);
  const by = start?.kind === "rule" ? "sensei" : start?.kind === "schedule" ? "nobody" : "genba";

  const cap = (value: number | null, each: "day" | "month"): LimitView => {
    if (value === null) return { value, kept_by: "nobody", sentence: `This line has no limit for a ${each}.` };
    if (by === "sensei") return { value, kept_by: "sensei", sentence: `Sensei starts nothing more on this line once ${money(value)} is spent in a ${each}.` };
    if (by === "genba") return { value, kept_by: "genba", sentence: `Genba gives this line nothing more once ${money(value)} is spent in a ${each}. Sensei does not keep this limit.` };
    return { value, kept_by: "nobody", sentence: `Sensei has no limit for a ${each} on a line that starts on a schedule, so this one is not kept.` };
  };
  const atOnce: LimitView =
    by === "sensei"
      ? { value: limits.at_once, kept_by: "sensei", sentence: `Sensei works on at most ${count(limits.at_once, "issue")} of this line at once. The rest wait in order.` }
      : by === "genba"
        ? { value: limits.at_once, kept_by: "genba", sentence: `Genba gives this line at most ${count(limits.at_once, "issue")} at once. Sensei does not keep this limit.` }
        : { value: 1, kept_by: "sensei", sentence: "A schedule starts one issue at a time." };
  const spentDay = rule?.today.spent_usd ?? counted?.today ?? null;
  const spentMonth = rule?.month.spent_usd ?? counted?.month ?? null;
  return {
    at_once: atOnce,
    a_day: { ...cap(limits.a_day, "day"), spent_usd: spentDay, reached: limits.a_day !== null && spentDay !== null && spentDay >= limits.a_day },
    a_month: { ...cap(limits.a_month, "month"), spent_usd: spentMonth, reached: limits.a_month !== null && spentMonth !== null && spentMonth >= limits.a_month },
    an_item:
      limits.an_item === null
        ? { value: null, kept_by: "sensei", sentence: "Sensei stops work on an issue at its own limit, $5 unless the account says otherwise." }
        : { value: limits.an_item, kept_by: "sensei", sentence: `Sensei stops work on an issue at ${money(limits.an_item)}.` },
  };
}

/** Who paused a line, from Genba's own record and from what Sensei says of its rule or schedule. */
export function pausedOf(ctx: Context, line: KnownLine): FloorLine["paused"] {
  const kept = line.record.paused;
  if (kept) {
    const sentence =
      kept.by === "itself"
        ? `This line stopped itself: ${kept.why} Look at the last issue, then resume the line.`
        : kept.by === "person"
          ? "This line is paused. Resume it when you are ready."
          : `Sensei paused this line: ${kept.why}`;
    return { by: kept.by, since: kept.at, sentence };
  }
  if (!line.record.on) return null;
  const { rule, schedule } = ctx.starts(line);
  if (rule?.paused) {
    const person = !rule.paused_why || rule.paused_why === "by a person";
    return {
      by: person ? "person" : "sensei",
      since: rule.updated_at ?? null,
      sentence: person
        ? "This line is paused. Resume it when you are ready."
        : rule.paused_why === "its source lapsed"
          ? `Sensei paused this line because it lost access to ${rule.source?.where ?? "the repository"}. Connect it again on Sensei, then resume the line.`
          : `Sensei paused this line: ${rule.paused_why}.`,
    };
  }
  if (schedule && !schedule.enabled) {
    return {
      by: schedule.paused_reason ? "sensei" : "person",
      since: null,
      sentence: schedule.paused_reason ? `Sensei paused this line: ${schedule.paused_reason}.` : "This line is paused. Resume it when you are ready.",
    };
  }
  return null;
}

/**
 * Who a station waits for, when nothing on it waits for you: one name, or
 * a name and how many others. Null when something waits for you, so the
 * station reads as it always did.
 */
function whoOf(ctx: Context, asking: Item[]): string | null {
  const names: string[] = [];
  for (const item of asking) {
    const who = waitsFor(ctx, item);
    if (who.name === null) return null;
    if (!names.includes(who.name)) names.push(who.name);
  }
  if (names.length === 0) return null;
  return names.length === 1 ? names[0] : `${names[0]} and ${count(names.length - 1, "other")}`;
}

function stationsOf(ctx: Context, line: KnownLine, live: Item[], stoppedAt: string | null): FloorStation[] {
  return line.stations.map((station) => {
    const here = live.filter((item) => item.station === station.id).sort((a, b) => (a.since ?? "").localeCompare(b.since ?? ""));
    const lamp: Lamp =
      stoppedAt === station.id
        ? "stopped"
        : here.some((item) => item.state === "needs_person")
          ? "asks"
          : here.some((item) => item.state === "working")
            ? "working"
            : "idle";
    const who = lamp === "asks" ? whoOf(ctx, here.filter((item) => item.state === "needs_person")) : null;
    return { id: station.id, name: station.name, kind: station.kind, lamp, on: here.length, items: here.slice(0, BOXES).map(brief), waits_for: who };
  });
}

/** The stop a line is in now, when it stopped itself. */
function stoppedOf(ctx: Context, line: KnownLine, paused: FloorLine["paused"], lastFailed: Item | undefined): StopView | null {
  const kept = line.record.paused;
  if (!kept || kept.by !== "itself" || paused?.by !== "itself") return null;
  const stop = line.record.stops?.at(-1);
  if (stop && stop.at === kept.at) return stopView(stop, ctx.team && stop.asks ? nameOf(ctx, stop.asks) : null);
  // A stop written down before Genba kept each one: what is known of it is the sentence and the item that failed last.
  return { at: kept.at, station: lastFailed?.station ?? null, sentence: kept.why, count: 3, code: null, late: false, items: lastFailed ? [{ id: lastFailed.id, ref: brief(lastFailed).ref }] : [] };
}

/** What a line says of the merges that wait on it. */
function mergesOf(ctx: Context, waits: MergeWaits | undefined): FloorLine["merges"] {
  if (!waits) return null;
  const other = mergeForOther(ctx);
  return {
    to_allow: waits.count,
    first: waits.first,
    since: waits.since || null,
    sentence: waits.count === 1 ? "1 pull request waits for a person to allow its merge." : `${waits.count} pull requests wait for a person to allow their merge.`,
    ...(other ? { for_other: other } : {}),
  };
}

/** How far back in a line's history a turning on is looked for, for a line from before Genba wrote it down. */
const HISTORY_READ = 500;

/**
 * True when the line was turned on at some time, whether or not it is on
 * now. A try sends a line to Sensei too, so having been sent is not it.
 * Genba writes it down when a line is turned on. A line from before it did
 * has its own work and its history to go by: only a line that was on worked
 * on an issue that was no try, and the store keeps a try apart from them.
 */
export function wasOn(ctx: Context, line: KnownLine): boolean {
  if (!line.record.pushed) return false;
  if (line.record.on || line.record.was_on === true) return true;
  if (ctx.store.recent(line.id).length > 0 || ctx.store.live(line.id).length > 0) return true;
  // A line that was only tried can be taken off Sensei too, so having been turned off does not say it.
  return ctx.data.history(line.id, HISTORY_READ).some((one) => one.what === "turned_on");
}

/**
 * True when Sensei has a line of this name that this Genba has no record of
 * sending: another Genba sent it, or the data folder here is new. It may be
 * on there and working. Genba does nothing to it, a try included, until a
 * person takes it over by turning it on from here. Read from the lists of
 * the last round, so false until Sensei was heard from.
 */
export function elsewhere(ctx: Context, line: KnownLine): boolean {
  return line.record.pushed === null && (ctx.lists.agents?.some((agent) => agent.name === line.parent) ?? false);
}

/** What is said of such a line wherever its state is said in one sentence. */
export const ELSEWHERE = "Sensei already has a line of this name, which this Genba did not send. Turning it on here takes it over.";

/** `waits`: the merges that wait, by line, when the caller counted them once for many lines. */
export function floorLine(ctx: Context, line: KnownLine, waits: Map<string, MergeWaits> = mergeWaits(ctx)): FloorLine {
  const store = ctx.store;
  const now = ctx.now();
  const pushed = line.record.pushed;
  const live = store.live(line.id).flatMap((id) => store.get(id) ?? []);
  const paused = pushed ? pausedOf(ctx, line) : null;
  const lastFailed = paused?.by === "itself" ? store.recent(line.id).find((item) => item.state === "failed") : undefined;
  const stopped = stoppedOf(ctx, line, paused, lastFailed);
  const stoppedAt = stopped?.station ?? lastFailed?.station ?? null;
  const stations = stationsOf(ctx, line, live, stoppedAt);
  const stopping = pushed && line.record.on && !paused ? ctx.stopping.get(line.id) : undefined;
  const source = sourceOf(ctx, line);
  const limits = limitsOf(ctx, line);
  // What waits for you comes before what waits for someone else, then the one that waited longest.
  const whos = new Map(live.filter((item) => item.state === "needs_person").map((item) => [item, waitsFor(ctx, item)]));
  const waiting = [...whos.keys()].sort((a, b) => Number(!whos.get(a)?.you) - Number(!whos.get(b)?.you) || (a.since ?? "").localeCompare(b.since ?? ""));
  const first = waiting[0];
  const firstWho = first ? (whos.get(first) ?? null) : null;
  const firstStation = first ? (line.stations.find((station) => station.id === first.station)?.name ?? "a step") : null;
  const days = lastDays(now, 7);
  const held = line.record.held ?? null;

  let state: LineState;
  let sentence: string;
  // A try sends a line to Sensei too. A line that was tried and never turned on is not one that was turned off.
  const neverOn = !wasOn(ctx, line);
  if (neverOn) {
    state = "not_pushed";
    sentence =
      line.problems.length > 0
        ? `The file has ${count(line.problems.length, "problem")}, so this line cannot be turned on.`
        : elsewhere(ctx, line)
          ? ELSEWHERE
          : pushed
          ? "This line was tried and has not been turned on yet. Turn it on to have Sensei work for real."
          : "This line has not been turned on yet. Try it on a few issues, then turn it on.";
  } else if (!line.record.on) {
    state = "off";
    sentence = "This line is off. Nothing starts it.";
  } else if (paused) {
    state = "stopped";
    sentence = paused.sentence;
  } else if (first) {
    state = "needs_person";
    const more = waiting.length === 2 ? ", and 1 more waits" : waiting.length > 2 ? `, and ${waiting.length - 1} more wait` : "";
    sentence = `${brief(first).ref} waits for ${whoWord(firstWho ?? { name: null })} at ${firstStation}${more}.`;
  } else if (live.length > 0) {
    state = "flowing";
    sentence = live.length === 1 ? "1 issue is being worked on." : `${live.length} issues are being worked on.`;
  } else {
    state = "quiet";
    sentence = limits.a_day.reached
      ? `The line has spent its ${money(limits.a_day.value ?? 0)} for today. It starts again tomorrow.`
      : limits.a_month.reached
        ? `The line has spent its ${money(limits.a_month.value ?? 0)} for this month.`
        : source.kind === "github"
          ? `Nothing is being worked on. It starts when an issue gets the label ${source.label}.`
          : source.kind === "schedule"
            ? `Nothing is being worked on. It starts ${source.text.charAt(0).toLowerCase()}${source.text.slice(1)}.`
            : "Nothing is being worked on. It starts when you give it an issue.";
  }
  // Genba decided to stop the line and Sensei has not taken the pause: say so, it is asked again each round.
  if (stopping !== undefined) sentence = "Genba is stopping this line, but Sensei has not taken the pause yet. Genba asks again shortly.";
  if (line.file === null && pushed) {
    sentence = line.record.on ? "This line's file is gone from lines/. It still runs on Sensei. Turn it off to stop it." : "This line's file is gone from lines/. It is off.";
  }

  return {
    id: line.id,
    name: line.name,
    repo: line.line?.repo ?? (pushed?.start.kind === "rule" ? pushed.start.repo : null),
    file: line.file,
    state,
    sentence,
    source,
    stations,
    on_the_line: live.length,
    out_today: store.bucket(line.id, days[6])?.out ?? 0,
    week: days.map((day) => store.bucket(line.id, day)?.out ?? 0),
    limits,
    sync: drift(pushed, line.compiled?.digest ?? null, ctx.lists, line.record.on, line.parent, line.compiled ? baseOf(line.compiled) : null),
    may: line.line?.may ?? pushed?.may ?? null,
    paused,
    stopped,
    stopping: stopping !== undefined,
    offer: openOffer(ctx, line),
    needs: first
      ? {
          item: brief(first),
          station: first.station,
          since: first.since,
          sentence: `${brief(first).ref} waits for ${whoWord(firstWho ?? { name: null })} at ${firstStation}.`,
          for_you: firstWho?.you !== false,
        }
      : paused && paused.by !== "person"
        ? { item: null, station: stoppedAt, since: paused.since, sentence: paused.sentence, for_you: true }
        : null,
    problems: line.problems,
    merges: mergesOf(ctx, waits.get(line.id)),
    lowered: held && levelNow(line) !== "merge" ? `The change of ${held.ref} was reverted, so this line opens pull requests again and its merges are not offered.` : null,
  };
}

/** One dot a station: a small picture of a line. */
export function dotsOf(stations: FloorStation[]): Dot[] {
  return stations.map((station) => (station.lamp === "asks" ? "asks" : station.lamp === "working" ? "working" : station.lamp === "stopped" ? "stopped" : "idle"));
}

/**
 * How many things wait for you: items that ask, lines that stopped without
 * a person stopping them, and offers. An item that waits for someone else
 * is not counted. When Sensei does not say who you are, every item counts.
 */
export function needsCount(ctx: Context, lines: FloorLine[], waits: Map<string, MergeWaits> = mergeWaits(ctx)): number {
  const items = ctx.store.allLive().filter((item) => item.state === "needs_person" && !item.try && waitsFor(ctx, item).you).length;
  const toldOf = (line: FloorLine): string | null => ctx.line(line.id)?.record.stops?.at(-1)?.asks ?? null;
  // On a server a stopped line counts for the person it names, else for who can resume it. An offer counts for who can say yes.
  const stopped = lines.filter((line) => line.needs !== null && line.needs.item === null && forOther(ctx, line.stopped ? toldOf(line) : null) === null).length;
  // The offer of the last step counts for a developer too, and so does each merge that waits to be allowed.
  const offers = lines.filter((line) => line.offer !== null && (line.offer.to === "merge" ? mayAnswer(ctx) : forOther(ctx, null) === null)).length;
  return items + stopped + offers + mergeNeedsCount(ctx, waits);
}

/** The same, for every line there is: the number beside Needs you. */
export function needsYouCount(ctx: Context): number {
  const waits = mergeWaits(ctx);
  return needsCount(
    ctx,
    ctx.lines().map((line) => floorLine(ctx, line, waits)),
    waits,
  );
}

export interface FloorQuery {
  state?: string;
  q?: string;
  limit: number;
  cursor: number;
}

/** Lines that need someone come first, then by name. */
const ORDER: LineState[] = ["needs_person", "stopped", "flowing", "quiet", "not_pushed", "off"];

export function floor(ctx: Context, query: FloorQuery): FloorResponse {
  // The merges that wait are counted once for all the lines.
  const waits = mergeWaits(ctx);
  const all = ctx.lines().map((line) => floorLine(ctx, line, waits));
  const counts: FloorCounts = { all: all.length, flowing: 0, needs_person: 0, stopped: 0, quiet: 0, off: 0, not_pushed: 0 };
  for (const line of all) counts[line.state] += 1;
  const q = query.q?.trim().toLowerCase();
  const found = all
    .filter((line) => (!query.state || line.state === query.state) && (!q || line.name.toLowerCase().includes(q) || line.id.includes(q) || (line.repo ?? "").toLowerCase().includes(q)))
    .sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || a.name.localeCompare(b.name));
  const items = found.slice(query.cursor, query.cursor + query.limit);
  return {
    items,
    next: query.cursor + query.limit < found.length ? String(query.cursor + query.limit) : null,
    total: found.length,
    demo: ctx.demo,
    counts,
    needs_you: needsCount(ctx, all, waits),
    read_at: ctx.read_at,
    stale: ctx.stale,
  };
}
