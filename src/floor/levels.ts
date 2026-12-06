/**
 * What a line may do, as a page shows it: the steps, the one the line is
 * on, how far it is from an offer of the next, and the offer. Counted from
 * the line's last finished items, which Genba holds already. Nothing here
 * calls Sensei or writes anything.
 */
import type { LevelChangeView, LevelNumbers, LevelStep, LevelView, OfferView, StopView } from "../shared/api.js";
import { isLevel, LEVEL_WORDS, LEVELS, levelAbove, offerRule, REVERT_RULE, type Level } from "../shared/rules.js";
import type { LevelChange, OfferRecord, StopRecord } from "../data/state.js";
import type { Context, KnownLine } from "../engine/context.js";
import { levelOf } from "../lines/levels.js";
import { drift } from "../lines/plan.js";
import { baseOf } from "../lines/compile.js";
import { WITHOUT } from "../sensei/abilities.js";
import { repoCanMerge } from "../sensei/merge.js";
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
  merge: "Offer the merge of this line's pull requests in Needs you? A person still allows each one.",
};

/**
 * Whether merging is switched on for a line's repository, as Sensei last
 * said, and why no merge can be allowed on the line now. `why` is null
 * when one can, or when Sensei has not said.
 */
export function mergingOf(ctx: Context, line: KnownLine | undefined): { can: boolean | null; why: string | null } {
  if (ctx.have.merge !== true) return { can: ctx.have.merge, why: ctx.have.merge === false ? WITHOUT.merge : null };
  const where = line?.line?.repo ?? null;
  const repo = where ? ctx.repos?.find((one) => typeof one.url === "string" && one.url.toLowerCase().replace(/\.git$/, "").endsWith(`github.com/${where.toLowerCase()}`)) : undefined;
  const said = repo ? repoCanMerge(repo) : { can: null, why: null };
  if (said.can !== false) return { can: said.can, why: null };
  const words = said.why && said.why.length > 200 ? `${said.why.slice(0, 197)}...` : said.why;
  // Sensei's own words say where it is allowed, or what else is in the way. Without them Genba says the usual place.
  return { can: false, why: `Sensei does not merge into ${where} yet.${words ? ` Sensei says: ${words}` : " An admin allows it in Sensei, under Runs, Connections."}` };
}

/** What breaks a row, said of one item. Null: the item is good. "skip": it does not count either way. */
function judge(item: Item, persons: number, firstChange: number, order: Map<string, number>): "good" | "bad" | "skip" | "wait" {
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
  const merging = ctx.have.merge === true;
  const numbers: LevelNumbers = { in_a_row: 0, looked_at: 0, out: 0, corrected: 0, merged: fates ? 0 : null, closed: fates ? 0 : null, open: fates ? 0 : null, reverted: merging ? 0 : null };
  const since = line.record.level_after ?? "";
  // The last step is earned by what people did with the pull requests: merged, and not reverted.
  const byMerges = now === "opens" || now === "merge";
  let unbroken = true;
  let countable = true;
  for (const item of ctx.store.recent(line.id)) {
    if (item.started_at <= since) continue;
    let said = judge(item, persons, firstChange, order);
    if (said === "skip") continue;
    const takenBack = item.reverted?.state === "done";
    if (takenBack && merging) numbers.reverted = (numbers.reverted ?? 0) + 1;
    if (byMerges && said === "good") {
      // A change that was reverted breaks the row. One nobody has merged yet neither adds to it nor breaks it.
      said = takenBack ? "bad" : fateOf(item.pull) === "merged" ? "good" : "wait";
    }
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
    if (said === "wait") continue;
    if (unbroken && said === "good") numbers.in_a_row += 1;
    else unbroken = false;
  }
  const above = now ? levelAbove(now) : null;
  // What became of pull requests must be said for the last step to be counted at all.
  if (byMerges && !fates) countable = false;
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
  if (stand.next === "merge") {
    // Offered only where a merge could be allowed: this Sensei merges, says what became of pull requests, and the repository is not switched off.
    if (!stand.countable || ctx.have.merge !== true || mergingOf(ctx, line).can === false) return false;
  } else if (ctx.have.step_policy !== true) return false;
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
    sentence:
      offer.to === "merge"
        ? `The last ${row} pull requests of this line were merged by a person, and none was reverted. ${ASKS.merge}`
        : `The last ${row} issues finished without a correction. ${ASKS[offer.to] ?? `Let this line do more: ${does(offer.to)}?`}`,
    rule: offerRule(after, offer.to),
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
    change.by === "revert"
      ? `The change of ${change.item ?? "an issue"} was reverted, so Genba lowered the line. ${now}`
      : change.by === "offer"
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
  // Set while a revert holds the line below the top step.
  const held = now !== "merge" && line.record.held ? line.record.held : null;
  const steps: LevelStep[] = LEVELS.map((id, index) => {
    const words = LEVEL_WORDS[id];
    let can: LevelStep["can"] = null;
    if (stand.locked === null) {
      // Without a station's own rules, Sensei can only be told to propose.
      if (index < at && (policy || id === "proposes")) can = "lower";
      else if (index === at + 1 && offer?.to === id) can = "accept";
      else if (index === at + 1 && now === "proposes" && policy) can = "raise";
      // A line a revert lowered is raised again by a person, with no offer to wait for.
      else if (id === "merge" && index > at && held) can = "raise";
    }
    return { id, name: words.name, sentence: words.sentence, at: index < at ? "below" : index === at ? "now" : "above", can };
  });
  const merging = mergingOf(ctx, line);
  // Toward the last step is counted only where a merge could be allowed.
  const counts = stand.countable && (stand.next !== "merge" || (ctx.have.merge === true && merging.can !== false));
  const toward = stand.next && counts && !offer ? { next: stand.next, in_a_row: Math.min(stand.numbers.in_a_row, stand.after), needed: stand.after } : null;
  const towardMerge =
    ctx.have.merge !== true
      ? ctx.have.merge === false
        ? WITHOUT.merge
        : "Genba will know whether this Sensei can merge once a line has worked on an issue."
      : merging.can === false
        ? (merging.why ?? "")
        : !stand.countable
          ? "This Sensei does not say what became of pull requests, so Genba cannot count toward an offer."
          : `${toward?.in_a_row ?? 0} of ${stand.after} pull requests in a row were merged by a person, with none reverted.`;
  const sentence = offer
    ? offer.sentence
    : now === "proposes"
      ? "Let it do more when you are ready. On the next level every change still waits for a person."
      : stand.next === null
        ? "This is the top level. The merge of each pull request is offered in Needs you, and a person allows it."
        : stand.next === "merge"
          ? towardMerge
          : !stand.countable
            ? "This Sensei does not say how often a person was asked, so Genba cannot count toward an offer."
            : `${toward?.in_a_row ?? 0} of ${stand.after} issues in a row finished without a correction.`;
  const who = ctx.team ? "An admin or a developer can raise it again." : "You can raise it again.";
  return {
    now,
    steps,
    offer,
    toward,
    sentence,
    numbers: stand.numbers,
    rule: now === "merge" ? REVERT_RULE : offerRule(stand.after, stand.next),
    locked: stand.locked ?? (!policy && now !== "proposes" && now !== "merge" ? WITHOUT.step_policy : null),
    // A change to or from a level this Genba does not know, written by a newer one, is left out.
    history: [...(line.record.levels ?? [])]
      .filter((change) => isLevel(change.to) && (change.from === null || isLevel(change.from)))
      .reverse()
      .map(changeView),
    lowered: held
      ? {
          at: held.at,
          sentence: `The change of ${held.ref} was reverted, so Genba lowered this line. It ${does(now)}, and its merges are no longer offered.`,
          who,
          item: { id: held.run, ref: held.ref },
          numbers: held.numbers ?? null,
        }
      : null,
    // Said only where merging is what the line is set to.
    merge_note: now === "merge" || held ? merging.why : null,
    reverts: line.record.reverts?.length ?? 0,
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
  const items = `Of the last ${numbers.looked_at} ${numbers.looked_at === 1 ? "issue" : "issues"}, ${numbers.out} finished and ${numbers.corrected} needed a correction.`;
  if (numbers.merged === null || numbers.closed === null || numbers.open === null) return items;
  const back = numbers.reverted ? `, ${numbers.reverted} reverted` : "";
  return `${items} Pull requests: ${numbers.merged} merged${back}, ${numbers.closed} closed without merging, ${numbers.open} still open.`;
}
