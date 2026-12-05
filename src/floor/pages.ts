/**
 * What the other pages read: Needs you, Numbers, a station, a line, a try.
 * Built on demand from the store. Nothing here calls Sensei.
 */
import type {
  DayOut,
  FloorLine,
  LineDetail,
  Need,
  NeedsYouResponse,
  NumbersResponse,
  StationChart,
  StationDetail,
  TryItem,
  TryView,
} from "../shared/api.js";
import type { TryRecord } from "../data/state.js";
import type { Context, KnownLine } from "../engine/context.js";
import { questionOf } from "./items.js";
import { levelView, stopView } from "./levels.js";
import { count, dotsOf, floorLine, lastDays, limitsOf, money, pausedOf, sourceOf } from "./lines.js";
import { mergeNeeds, mergeWaits, WHO_CAN_MERGE } from "./merges.js";
import { forOther, mayAnswer, waitsView, whoWord } from "./people.js";
import { brief, dayOf, isLive, type Bucket, type Item } from "./store.js";

// ---------------------------------------------------------------- needs you

export function needsYou(ctx: Context, limit: number, cursor: number): NeedsYouResponse {
  const lines = new Map<string, FloorLine>();
  const waits = mergeWaits(ctx);
  const lineOf = (id: string): FloorLine | undefined => {
    if (!lines.has(id)) {
      const known = ctx.line(id);
      if (known) lines.set(id, floorLine(ctx, known, waits));
    }
    return lines.get(id);
  };
  const needs: Need[] = [];
  for (const item of ctx.store.allLive()) {
    const question = questionOf(item);
    const line = question && !item.try ? lineOf(item.line) : undefined;
    if (!question || !line) continue;
    const station = line.stations.find((one) => one.id === item.station)?.name ?? "a station";
    const waits = waitsView(ctx, item);
    needs.push({
      kind: "item",
      id: item.id,
      line: line.id,
      line_name: line.name,
      since: item.since,
      sentence: `${brief(item).ref} waits for ${whoWord(waits)} at ${station}.`,
      dots: line.stations.map((one) => (one.id === item.station ? "asks" : line.stations.indexOf(one) < line.stations.findIndex((s) => s.id === item.station) ? "done" : "idle")),
      item: brief(item),
      question,
      waits_for: waits,
      can_ask: ctx.have.ask_someone === true && mayAnswer(ctx),
    });
  }
  for (const known of ctx.lines()) {
    const line = lineOf(known.id);
    if (!line?.needs || line.needs.item !== null) continue;
    const other = forOther(ctx, line.stopped ? (known.record.stops?.at(-1)?.asks ?? null) : null);
    needs.push({
      kind: "line",
      id: line.id,
      line: line.id,
      line_name: line.name,
      since: line.needs.since,
      sentence: line.needs.sentence,
      dots: dotsOf(line.stations),
      stopped: line.stopped,
      ...(other ? { for_other: other } : {}),
    });
  }
  for (const known of ctx.lines()) {
    // An offer waits for a yes or a no. Nothing is raised until a person says so.
    const offer = known.record.offer ? lineOf(known.id)?.offer : null;
    const line = lineOf(known.id);
    if (!offer || !line) continue;
    // The last step is one a developer may take too. The steps below it are an admin's.
    const other = offer.to === "merge" ? (mayAnswer(ctx) ? null : WHO_CAN_MERGE) : forOther(ctx, null);
    needs.push({ kind: "offer", id: offer.id, line: line.id, line_name: line.name, since: offer.at, sentence: offer.sentence, dots: dotsOf(line.stations), offer, ...(other ? { for_other: other } : {}) });
  }
  // A merge waits for a person to allow it. Nothing merges until one does.
  needs.push(
    ...mergeNeeds(ctx, (id) => {
      const line = lineOf(id);
      return line ? { id: line.id, name: line.name, dots: dotsOf(line.stations) } : undefined;
    }),
  );
  // The one that has waited longest comes first. An offer holds nothing up, so offers come after what does,
  // and with them the merges: a pull request that is open holds no item up.
  // What waits for someone else comes last: it is here to be seen, and can still be answered, but it is not yours to do.
  // So does a merge nobody can allow here yet.
  const others = (need: Need): boolean =>
    need.kind === "item" ? !need.waits_for.you : need.kind === "merge" ? need.for_other !== undefined || need.merge.not_possible !== null : need.for_other !== undefined;
  const rank = (need: Need): number => (others(need) ? 2 : need.kind === "offer" || need.kind === "merge" ? 1 : 0);
  needs.sort((a, b) => rank(a) - rank(b) || (a.since ?? "").localeCompare(b.since ?? ""));
  const forOthers = needs.filter((need) => rank(need) === 2).length;
  return {
    items: needs.slice(cursor, cursor + limit),
    next: cursor + limit < needs.length ? String(cursor + limit) : null,
    total: needs.length,
    demo: ctx.demo,
    for_you: needs.length - forOthers,
    for_others: forOthers,
  };
}

// ---------------------------------------------------------------- numbers

const round = (usd: number): number => Math.round(usd * 100) / 100;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** How many lines the fates of pull requests are listed for. */
const FATE_LINES = 4;

export function numbers(ctx: Context, days: number, lineId: string | null): NumbersResponse {
  const known = ctx.lines().filter((line) => line.record.pushed);
  const chosen = lineId ? known.filter((line) => line.id === lineId) : known;
  const names = lastDays(ctx.now(), days);
  const fate = ctx.have.pull_request_fate === true;
  const each = (day: string): Bucket[] => chosen.flatMap((line) => ctx.store.bucket(line.id, day) ?? []);
  const sum = (
    buckets: Bucket[],
    key: "items" | "out" | "sent_back" | "stopped" | "usd" | "prs" | "merged" | "closed" | "open" | "checks_failing" | "pr_unknown" | "reverted" | "pr_usd" | "worked_s" | "waited_person_s" | "waited_other_s",
  ): number =>
    buckets.reduce((total, bucket) => total + bucket[key], 0);

  const outEachDay: DayOut[] = [];
  const spend: { day: string; usd: number }[] = [];
  const prCost: { day: string; usd: number | null }[] = [];
  const all: Bucket[] = [];
  for (const day of names) {
    const buckets = each(day);
    all.push(...buckets);
    outEachDay.push({ day, out: sum(buckets, "out"), merged: fate ? sum(buckets, "merged") : null, sent_back: sum(buckets, "sent_back"), stopped: sum(buckets, "stopped") });
    spend.push({ day, usd: round(sum(buckets, "usd")) });
    const prs = sum(buckets, fate ? "merged" : "prs");
    // With the fate known, the day's whole spend is set against what was merged: work that was closed cost money too.
    prCost.push({ day, usd: prs > 0 ? round(sum(buckets, fate ? "usd" : "pr_usd") / prs) : null });
  }

  // Stations are summed by name, so lines of the same shape read as one.
  const stations = new Map<string, { name: string; reached: number; stopped_here: number }>();
  for (const line of chosen) {
    for (const station of line.stations) {
      const into = stations.get(station.name) ?? { name: station.name, reached: 0, stopped_here: 0 };
      for (const day of names) {
        const counted = ctx.store.bucket(line.id, day)?.stations[station.id];
        into.reached += counted?.reached ?? 0;
        into.stopped_here += counted?.stopped ?? 0;
      }
      stations.set(station.name, into);
    }
  }

  // What became of the pull requests, line by line. The few lines that opened the most are named, the rest counted.
  const fates = chosen
    .map((line) => {
      const buckets = names.flatMap((day) => ctx.store.bucket(line.id, day) ?? []);
      return {
        id: line.id,
        name: line.name,
        opened: sum(buckets, "prs"),
        merged: sum(buckets, "merged"),
        closed: sum(buckets, "closed"),
        open: sum(buckets, "open"),
        checks_failing: sum(buckets, "checks_failing"),
        not_known: sum(buckets, "pr_unknown"),
        reverted: sum(buckets, "reverted"),
      };
    })
    .filter((line) => line.opened > 0)
    .sort((a, b) => b.opened - a.opened || a.name.localeCompare(b.name));
  const opened = sum(all, "prs");
  const merged = sum(all, "merged");
  const closed = sum(all, "closed");
  const open = sum(all, "open");

  const items = sum(all, "items");
  const working = sum(all, "worked_s");
  const person = sum(all, "waited_person_s");
  const other = sum(all, "waited_other_s");
  const total = working + person + other;
  const share = (part: number): string => (total > 0 ? `${Math.round((part / total) * 100)}%` : "0%");
  return {
    days,
    line: lineId,
    lines: known.map((line) => ({ id: line.id, name: line.name })),
    out_each_day: outEachDay,
    spend_each_day: spend,
    where_items_go: {
      came_in: items,
      stations: [...stations.values()],
      came_out: sum(all, "out"),
      merged: fate ? sum(all, "merged") : null,
    },
    cost_of_a_pull_request: {
      typical_usd: median(prCost.flatMap((day) => day.usd ?? [])),
      each_day: prCost,
      counts: fate ? "merged" : "opened",
      sentence: fate
        ? "What was spent each day, for each pull request that was merged."
        : "What each pull request that was opened cost. This Sensei cannot say which were merged yet.",
    },
    where_the_time_goes: {
      working_s: working,
      waiting_for_a_person_s: person,
      waiting_to_start_s: other,
      sentence:
        total > 0
          ? `${share(working)} of an item's time is work, ${share(person)} is waiting for a person.`
          : "No item has finished in these days yet.",
    },
    pull_requests: {
      known: fate,
      opened,
      merged,
      closed,
      open,
      checks_failing: sum(all, "checks_failing"),
      not_known: sum(all, "pr_unknown"),
      reverted: ctx.have.merge === true ? sum(all, "reverted") : null,
      lines: fates.slice(0, FATE_LINES),
      more_lines: Math.max(0, fates.length - FATE_LINES),
      sentence: !fate
        ? "This Sensei cannot say what became of a pull request yet."
        : opened === 0
          ? "No pull request was opened in these days."
          : `Of ${count(opened, "pull request")}, ${merged} ${merged === 1 ? "was" : "were"} merged, ${closed} closed without merging, and ${open} ${open === 1 ? "is" : "are"} still open.${ctx.have.merge === true && sum(all, "reverted") > 0 ? ` ${count(sum(all, "reverted"), "merged change")} ${sum(all, "reverted") === 1 ? "was" : "were"} taken back.` : ""}`,
    },
    built_from: {
      items,
      sentence: `Built from ${count(items, "item")} that finished in the last ${days} days. Sensei lists the newest 200 items of a line, so older ones are not counted.`,
    },
  };
}

// ---------------------------------------------------------------- a line, a station

export function lineDetail(ctx: Context, line: KnownLine): LineDetail {
  return {
    ...floorLine(ctx, line),
    definition: line.line,
    level: levelView(ctx, line),
    stops: [...(line.record.stops ?? [])].reverse().map((stop) => stopView(stop)),
    history: ctx.data.history(line.id).map(({ at, what, sentence }) => ({ at, what, sentence })),
  };
}

function chart(values: (number | null)[]): StationChart {
  const series = values.map((value) => (value === null ? null : round(value)));
  const typical = median(series.flatMap((value) => value ?? []));
  return { typical: typical === null ? null : round(typical), series };
}

export function stationDetail(ctx: Context, line: KnownLine, stationId: string): StationDetail | null {
  const station = line.stations.find((one) => one.id === stationId);
  if (!station) return null;
  const store = ctx.store;
  const now = ctx.now();
  const view = floorLine(ctx, line);
  const here = store.live(line.id).flatMap((id) => store.get(id) ?? []).filter((item) => item.station === stationId);
  const fileStation = line.line?.stations.find((one) => one.id === stationId);
  const today = dayOf(now);
  const index = line.stations.indexOf(station);
  const wentPast = (item: Item): boolean => item.station !== stationId && line.stations.findIndex((one) => one.id === item.station) > index;
  const recent = store.recent(line.id);
  const further = store.live(line.id).flatMap((id) => store.get(id) ?? []).filter(wentPast);
  const passed = [...further, ...recent.filter((item) => item.state === "out" || wentPast(item))];
  // The day's numbers count finished items. Items that passed here today and are still on the line count too.
  const furtherToday = further.filter((item) => dayOf(item.started_at) === today).length;
  const sentBack = recent.filter((item) => (item.state === "sent_back" || item.state === "failed") && item.station === stationId);
  const days = lastDays(now, 7);
  const counts = days.map((day) => store.bucket(line.id, day)?.stations[stationId]);
  const whys = new Map<string, number>();
  for (const day of days) {
    for (const [why, times] of Object.entries(store.bucket(line.id, day)?.whys[stationId] ?? {})) whys.set(why, (whys.get(why) ?? 0) + times);
  }
  const todayCount = store.bucket(line.id, today)?.stations[stationId];
  // How many reached this station on a day. Today's also counts the items that passed here and are still on the line.
  const reachedOn = (at: number): number => (counts[at]?.reached ?? 0) + (at === days.length - 1 ? furtherToday : 0);
  const instructions = fileStation?.kind === "agent" ? fileStation.instructions : null;

  return {
    line: { id: line.id, name: line.name, state: view.state, stations: view.stations, source: view.source },
    station: {
      id: station.id,
      name: station.name,
      kind: station.kind,
      lamp: view.stations[index].lamp,
      does:
        station.kind === "person"
          ? "A person looks at the change and says whether the pull request is opened."
          : (instructions?.split(/(?<=[.!?])\s/)[0]?.trim() ?? null),
      passes_when: fileStation?.kind === "agent" ? fileStation.passes_when : null,
    },
    waiting: here.filter((item) => item.state !== "working").map((item) => ({ ...brief(item), waits_for: item.state === "needs_person" ? waitsView(ctx, item) : null })),
    on_the_bench: here
      .filter((item) => item.state === "working")
      .map((item) => {
        const read = item.detail?.stations.find((one) => one.id === stationId);
        return {
          ...brief(item),
          doing: read?.doing ?? null,
          progress: null,
          tries: read?.tries ?? 1,
          minutes: Math.max(0, Math.round((now.getTime() - Date.parse(read?.started_at ?? item.since ?? item.started_at)) / 60_000)),
        };
      }),
    passed: { today: Math.max(0, (todayCount?.reached ?? 0) - (todayCount?.stopped ?? 0)) + furtherToday, recent: passed.slice(0, 8).map(brief) },
    sent_back: { today: todayCount?.stopped ?? 0, recent: sentBack.slice(0, 8).map(brief) },
    controls: {
      running: line.record.on && pausedOf(ctx, line) === null,
      asks_a_person: station.kind === "person" || line.stations.some((other) => other.kind === "person" && other.step === station.step),
      limits: limitsOf(ctx, line),
    },
    charts: {
      passes: chart(
        counts.map((one, at) => {
          const reached = reachedOn(at);
          return reached > 0 ? (reached - (one?.stopped ?? 0)) / reached : null;
        }),
      ),
      minutes_for_an_item: chart(counts.map((one) => (one && one.timed > 0 ? Math.round((one.seconds / one.timed / 60) * 10) / 10 : null))),
      cost_of_an_item: chart(counts.map((one) => (one && one.timed > 0 ? round(one.usd / one.timed) : null))),
      why_it_sends_back: [...whys].map(([why, times]) => ({ why, count: times })).sort((a, b) => b.count - a.count).slice(0, 6),
      built_from: counts.reduce((total, _one, at) => total + reachedOn(at), 0),
    },
  };
}

// ---------------------------------------------------------------- a try

function tryItem(ctx: Context, number: number, runId: string, opens: boolean): TryItem {
  const item = ctx.store.get(runId);
  const base = { number, item_id: item?.id ?? null, ref: `#${number}`, title: item?.title ?? null, station: item?.station ?? null };
  if (!item || isLive(item)) return { ...base, result: "working", sentence: "It is still on the line.", change: null, checked: null };
  const change = item.detail?.change ?? null;
  const checked = item.detail?.stations.flatMap((station) => station.evidence)[0] ?? null;
  const station = ctx.line(item.line)?.stations.find((one) => one.id === item.station)?.name ?? "A station";
  if (item.state === "out") {
    const size = change ? ` with ${count(change.total_files, "file")} changed` : "";
    return { ...base, result: "would_open", sentence: opens ? `It would open a pull request${size}.` : "It got through every station.", change, checked };
  }
  if (item.state === "sent_back") return { ...base, result: "stopped", sentence: `${station} would send it back.`, change, checked };
  return { ...base, result: "failed", sentence: item.state === "cancelled" ? "It was cancelled." : `It stopped at ${station}.`, change, checked };
}

export function tryView(ctx: Context, record: TryRecord): TryView | null {
  const line = ctx.line(record.line);
  if (!line) return null;
  const opens = line.stations.some((station) => station.kind === "repo");
  const items = Object.entries(record.runs).map(([number, runId]) => tryItem(ctx, Number(number), runId, opens));
  const kept = Object.values(record.runs).flatMap((id) => ctx.store.get(id) ?? []);
  const done = items.every((item) => item.result !== "working");
  const cost = round(kept.reduce((sum, item) => sum + item.cost_usd, 0));
  const tally = (result: TryItem["result"]): number => items.filter((item) => item.result === result).length;
  const parts = [
    tally("would_open") > 0 ? `${tally("would_open")} of ${items.length} ${opens ? "would open a pull request" : "got through every station"}` : "",
    tally("stopped") > 0 ? `${tally("stopped")} would be sent back` : "",
    tally("failed") > 0 ? `${tally("failed")} stopped` : "",
    tally("working") > 0 ? `${tally("working")} still on the line` : "",
  ].filter(Boolean);
  const finished = kept.filter((item) => !isLive(item));
  const view = floorLine(ctx, line);
  return {
    id: record.id,
    line: line.id,
    line_name: line.name,
    started_at: record.at,
    done,
    estimate: record.estimate,
    cost_usd: cost,
    seconds: kept.reduce((sum, item) => sum + item.worked_s, 0),
    source: sourceOf(ctx, line),
    stations: view.stations.map((station) => {
      // On a try's page the stations show the tried items, not the line's own.
      const on = kept.filter((item) => isLive(item) && item.station === station.id);
      return { ...station, lamp: on.length > 0 ? "working" : "idle", on: on.length, items: on.map(brief) };
    }),
    items,
    summary: `${parts.join(". ")}. Nothing was opened or changed.`,
    from_here: finished.length > 0 ? `An item of this line costs about ${money(round(finished.reduce((sum, item) => sum + item.cost_usd, 0) / finished.length))}.` : "What an item costs is known once one has finished.",
  };
}
