/**
 * What a line may do, as a page shows it: the steps, the one the line is
 * on, how far it is from an offer of the next, and the offer. Counted from
 * the line's last finished items, which Genba holds already. Nothing here
 * calls Sensei or writes anything.
 */
import type { LevelChangeView, LevelNumbers, LevelStep, LevelView, OfferView, StopView } from "../shared/api.js";
import { isLevel, LEVEL_WORDS, LEVELS, levelAbove, offerRule, type Level } from "../shared/rules.js";
import type { LevelChange, OfferRecord, StopRecord } from "../data/state.js";
import type { Context, KnownLine } from "../engine/context.js";
import { levelOf } from "../lines/levels.js";
import { drift } from "../lines/plan.js";
import { baseOf } from "../lines/compile.js";
import { WITHOUT } from "../sensei/abilities.js";
import { fateOf } from "./read.js";
import type { Item } from "./store.js";

/**
 * The level a line is on: what was last sent to Sensei, else what its file
 * says. A word in the data file that is not a level here, from a newer
 * Genba, is not shown as one.
 */
export function levelNow(line: KnownLine): Level | null {
  if (line.record.pushed && isLevel(line.record.level)) return line.record.level;
  return levelOf(line.line);
}

/** `Opens a draft pull request` becomes `opens a draft pull request`, to end a sentence with. */
export function does(level: Level): string {
  const name = LEVEL_WORDS[level].name;
  return name.charAt(0).toLowerCase() + name.slice(1);
}

/** What an offer asks, for each level it can be for. */
const ASKS: Partial<Record<Level, string>> = {
  draft: "Let this line open a draft pull request without asking first?",
  opens: "Let this line open pull requests that are ready for review?",
};

/** What breaks a row, said of one item. Null: the item is good. "skip": it does not count either way. */
function judge(item: Item, persons: number, firstChange: number, order: Map<string, number>): "good" | "bad" | "skip" {
  if (item.state === "cancelled") return "skip";
  if (item.state === "sent_back") {
    // A station before the change turned the item away: the line was right not to change anything.
    const at = item.station === null ? -1 : (order.get(item.station) ?? -1);
    return at >= 0 && at < firstChange ? "skip" : "bad";
  }
  if (item.state !== "out") return "bad";
  if (needed(item, persons)) return "bad";
  const fate = fateOf(item.pull);
  return fate === "closed" || fate === "checks_failing" ? "bad" : "good";
}

/** Whether an item needed a correction: a person corrected it, or was asked more often than the line has people. */
function needed(item: Item, persons: number): boolean {
  return item.corrected === true || !item.asked_known || item.asked > persons;
}

export interface Standing {
  now: Level | null;
  /** The level an offer would be for. Null at the top, and from the lowest step, which a person takes by hand. */
  next: Level | null;
  numbers: LevelNumbers;
  /** How many in a row an offer needs. */
  after: number;
  /** Whether Sensei says how often a person was asked, told by the newest item. Without it nothing can be counted. */
  countable: boolean;
  /** Why the line's level cannot be changed now. Null when it can. */
  locked: string | null;
}

/** Where a line stands toward an offer, from the items made after `level_after`. */
export function standing(ctx: Context, line: KnownLine): Standing {
  const now = levelNow(line);
  const after = ctx.data.rules().offer_after;
  const persons = line.stations.filter((station) => station.kind === "person").length;
  const order = new Map(line.stations.map((station, index) => [station.id, index]));
  const firstChange = line.stations.findIndex((station) => station.kind === "repo");
  const fates = ctx.have.pull_request_fate === true;
  const numbers: LevelNumbers = { in_a_row: 0, looked_at: 0, out: 0, corrected: 0, merged: fates ? 0 : null, closed: fates ? 0 : null, open: fates ? 0 : null };
  const since = line.record.level_after ?? "";
  let unbroken = true;
  let countable = true;
  for (const item of ctx.store.recent(line.id)) {
    if (item.started_at <= since) continue;
    const said = judge(item, persons, firstChange, order);
    if (said === "skip") continue;
    // The newest item says what this Sensei gives now. An older one without it only breaks the row there.
    if (numbers.looked_at === 0) countable = item.asked_known;
    numbers.looked_at += 1;
    if (item.state === "out") {
      numbers.out += 1;
      if (needed(item, persons)) numbers.corrected += 1;
    }
    if (fates && item.pr_url) {
      const fate = fateOf(item.pull);
      if (fate === "merged") numbers.merged = (numbers.merged ?? 0) + 1;
      else if (fate === "closed") numbers.closed = (numbers.closed ?? 0) + 1;
      else if (fate === "open" || fate === "checks_failing") numbers.open = (numbers.open ?? 0) + 1;
    }
    if (unbroken && said === "good") numbers.in_a_row += 1;
    else unbroken = false;
  }
  const above = now ? levelAbove(now) : null;
  return { now, next: now === "proposes" ? null : above, numbers, after, countable, locked: lockedOf(line) };
}

function lockedOf(line: KnownLine): string | null {
  if (!line.record.pushed) return "This line is not on Sensei yet. Turn it on, then what it may do can be changed here.";
  if (!line.record.on) return "This line is off. Turn it on, then what it may do can be changed here.";
  if (!line.line || !line.compiled) return line.file === null ? "This line has no file here, so what it may do cannot be changed here." : "The line's file has problems. Fix them first.";
  if (line.compiled.digest !== line.record.pushed.digest) return "The file changed since the line was sent to Sensei. Turn the line on again first.";
  return null;
}

/** Whether an offer may be made now: the line runs as its file says, and Sensei can take the next level. */
export function mayOffer(ctx: Context, line: KnownLine, stand: Standing): boolean {
  if (stand.locked !== null || stand.next === null || line.record.paused) return false;
  if (ctx.have.step_policy !== true) return false;
  const sync = drift(line.record.pushed, line.compiled?.digest ?? null, ctx.lists, line.record.on, line.parent, line.compiled ? baseOf(line.compiled) : null);
  return sync.state === "in_sync" && stand.numbers.in_a_row >= stand.after;
}

export function offerView(line: KnownLine, offer: OfferRecord, after: number): OfferView {
  const row = offer.numbers.in_a_row;
  return {
    id: offer.id,
    line: line.id,
    from: offer.from,
    to: offer.to,
    at: offer.at,
    sentence: `The last ${row} items came out without a correction. ${ASKS[offer.to] ?? `Let this line do more: ${does(offer.to)}?`}`,
    rule: offerRule(after),
    numbers: offer.numbers,
  };
}

/** The open offer of a line, when the line can still take it. */
export function openOffer(ctx: Context, line: KnownLine): OfferView | null {
  const offer = line.record.offer;
  if (!offer || !line.record.pushed || !line.record.on || levelNow(line) !== offer.from || !isLevel(offer.to)) return null;
  return offerView(line, offer, ctx.data.rules().offer_after);
}

function changeView(change: LevelChange): LevelChangeView {
  const now = `The line ${change.from === null ? "" : "now "}${does(change.to)}.`;
  const raised = change.from !== null && LEVELS.indexOf(change.to) > LEVELS.indexOf(change.from);
  const sentence =
    change.by === "offer"
      ? `A person accepted the offer. ${now}`
      : change.by === "person"
        ? `A person ${raised ? "raised" : "lowered"} it. ${now}`
        : change.from === null
          ? `The line was turned on. ${now}`
          : `The line's file changed. ${now}`;
  return { at: change.at, from: change.from, to: change.to, by: change.by, sentence, numbers: change.numbers };
}

export function levelView(ctx: Context, line: KnownLine): LevelView | null {
  const stand = standing(ctx, line);
  const now = stand.now;
  if (!now) return null;
  const offer = openOffer(ctx, line);
  const policy = ctx.have.step_policy === true;
  const at = LEVELS.indexOf(now);
  const steps: LevelStep[] = LEVELS.map((id, index) => {
    const words = LEVEL_WORDS[id];
    let can: LevelStep["can"] = null;
    if (stand.locked === null) {
      // Without a station's own rules, Sensei can only be told to propose.
      if (index < at && (policy || id === "proposes")) can = "lower";
      else if (index === at + 1 && offer?.to === id) can = "accept";
      else if (index === at + 1 && now === "proposes" && policy) can = "raise";
    }
    return { id, name: words.name, sentence: words.sentence, at: index < at ? "below" : index === at ? "now" : "above", can };
  });
  const toward = stand.next && stand.countable && !offer ? { next: stand.next, in_a_row: Math.min(stand.numbers.in_a_row, stand.after), needed: stand.after } : null;
  const sentence = offer
    ? offer.sentence
    : now === "proposes"
      ? "Step up when you are ready. On the next step every change still waits for a person."
      : stand.next === null
        ? "This is the top step."
        : !stand.countable
          ? "This Sensei does not say how often a person was asked, so Genba cannot count toward an offer."
          : `${toward?.in_a_row ?? 0} of ${stand.after} items in a row came out without a correction.`;
  return {
    now,
    steps,
    offer,
    toward,
    sentence,
    numbers: stand.numbers,
    rule: offerRule(stand.after),
    locked: stand.locked ?? (!policy && now !== "proposes" ? WITHOUT.step_policy : null),
    // A change to or from a level this Genba does not know, written by a newer one, is left out.
    history: [...(line.record.levels ?? [])]
      .filter((change) => isLevel(change.to) && (change.from === null || isLevel(change.from)))
      .reverse()
      .map(changeView),
  };
}

export function stopView(stop: StopRecord, told?: string | null): StopView {
  return {
    at: stop.at,
    station: stop.station,
    sentence: stop.why,
    count: stop.count,
    code: stop.code ?? (stop.kind !== "step_failed" && stop.kind !== "unknown" ? stop.kind : null),
    late: stop.late,
    items: stop.items,
    ...(told ? { told } : {}),
  };
}

/** The numbers behind an offer or a level, in one or two sentences. */
export function numbersSentence(numbers: LevelNumbers): string {
  const items = `Of the last ${numbers.looked_at} ${numbers.looked_at === 1 ? "item" : "items"}, ${numbers.out} came out and ${numbers.corrected} needed a correction.`;
  if (numbers.merged === null || numbers.closed === null || numbers.open === null) return items;
  return `${items} Pull requests: ${numbers.merged} merged, ${numbers.closed} closed without merging, ${numbers.open} still open.`;
}
