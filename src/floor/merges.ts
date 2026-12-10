/**
 * The merge of a pull request and the revert of a change, as a page shows
 * them: what it is, where it stands, and what the person looking can do.
 * Read from what Genba holds of an item already. Nothing here calls
 * Sensei or writes anything.
 *
 * A person allows each merge, and GitHub does it once its checks pass. A
 * line that may merge is one where the merge is offered. It never merges
 * by itself.
 *
 * Two words, for two things. Taking back is for an allowance that still
 * waits. Reverting is for a change that was merged.
 */
import type { Dot, ItemDetail, MergeNowView, MergeState, MergeView, Need, PullRequestView, RevertView } from "../shared/api.js";
import type { Context, KnownLine } from "../engine/context.js";
import { WITHOUT } from "../sensei/abilities.js";
import { ALLOWANCE_HOURS, MERGE_STATES, type Merge, type MergeBecause, type MergeMethod, type MergeOf } from "../sensei/merge.js";
import { levelNow, mergingOf } from "./levels.js";
import { mayAnswer, NO_NAME, youAre } from "./people.js";
import { cut, fateOf, pullRequestView } from "./read.js";
import { brief, isLive, type Item } from "./store.js";

/** How much of GitHub's words a card shows. The rest is one press away. */
export const WHY_SHOWN = 160;

/** Who can allow a merge, for someone who cannot. */
export const WHO_CAN_MERGE = "an admin or a developer";

const CHECKS: Record<PullRequestView["checks"], string> = {
  passed: "Its checks pass.",
  pending: "Its checks are running.",
  failing: "Its checks fail.",
  failed: "Its checks fail.",
  none: "It has no checks.",
  not_known: "Genba does not know how its checks stand.",
};

const WORDS: Record<MergeState, string> = {
  none: "Not allowed yet",
  waiting: "Waiting for its checks",
  merged: "Merged",
  refused: "GitHub refused",
  lapsed: "Lapsed",
  taken_back: "Allowance taken back",
  not_known: "Not known",
};

/** Why no merge can be allowed on this line now, whoever asks. Null when one can. */
export function notPossible(ctx: Context, line: KnownLine | undefined): string | null {
  if (ctx.have.merge !== true) return WITHOUT.merge;
  return mergingOf(ctx, line).why;
}

/** True when the merge of this line's pull requests is offered: the line is on the top step, and this Sensei can merge. */
export function offersMerge(ctx: Context, line: KnownLine | undefined): boolean {
  return line !== undefined && ctx.have.merge === true && levelNow(line) === "merge";
}

/** On a server: the words for who can, when the person looking cannot allow a merge. */
export function mergeForOther(ctx: Context): string | undefined {
  return mayAnswer(ctx) ? undefined : WHO_CAN_MERGE;
}

const named = (who: { name: string | null } | null | undefined): string | null => (who ? (who.name ?? NO_NAME) : null);

function stateOf(merge: Merge | null): MergeState {
  if (!merge) return "none";
  return (MERGE_STATES as readonly string[]).includes(merge.state) ? (merge.state as MergeState) : "not_known";
}

/** A commit by the short name people say it with. */
const shortSha = (sha: string | null | undefined): string | null => (sha ? sha.slice(0, 7) : null);

/** What the name line says. A rebase makes no merge commit, so nothing in the repository carries the name. */
export const NAME_WRITTEN = "Your name is written in the merge commit.";
export const NAME_NOT_WRITTEN = "It is merged by rebase, so no merge commit carries your name. Sensei keeps who allowed it.";

/** What allowing does, as a few short lines. */
function will(of: MergeOf, about: { draft: boolean; passing: boolean; commit: string | null; method: MergeMethod | null }): string[] {
  const what = of === "revert" ? "the pull request that reverts the change" : "it";
  return [
    about.passing ? `Its checks pass, so GitHub can merge ${what} at once.` : `GitHub merges ${what} once its checks pass.`,
    ...(about.draft ? ["It is a draft. Sensei marks it ready for review."] : []),
    `The allowance is for ${about.commit ? `commit ${about.commit}` : "this commit"} and ends in ${ALLOWANCE_HOURS} hours.`,
    about.method === "rebase" ? NAME_NOT_WRITTEN : NAME_WRITTEN,
  ];
}

/**
 * Why an allowance ended without a merge, one sentence for each of
 * Sensei's codes, each saying what a person can do. Written from the code:
 * the words Sensei sends beside it are shown as they are, never read.
 */
function ended(because: MergeBecause, who: string | null, byYou: boolean): string {
  switch (because) {
    case "expired":
      return `The allowance ended after ${ALLOWANCE_HOURS} hours without a merge. It is asked again.`;
    case "head_moved":
      return "The pull request got a new commit, so the allowance ended. Look at the new commit, then allow the merge again.";
    case "sensei_pushed":
      return "Sensei pushed a new commit, so the allowance ended. Look at the new commit, then allow the merge again.";
    case "closed":
      return "The pull request was closed without merging, so the allowance ended.";
    case "base_changed":
      return "The branch it goes into was changed, so the allowance ended. Look at where it goes now, then allow the merge again.";
    case "repository":
      return "An admin switched merging off for this repository, or it was disconnected, so the allowance ended. An admin switches it on in Sensei, under Runs, Connections.";
    case "person":
      return byYou
        ? "You allowed the merge and are no longer able to, so the allowance ended. An admin or a developer allows it again."
        : `${who ? `${capital(who)} allowed the merge and` : "The person who allowed the merge"} is no longer able to, so the allowance ended. It is asked again.`;
    case "github":
      return "GitHub would not merge it.";
  }
}

/** The same, as a few words after a need's sentence. */
const LAST_TIME: Record<MergeBecause, string> = {
  expired: ` The last allowance ended after ${ALLOWANCE_HOURS} hours.`,
  head_moved: " It got a new commit after it was last allowed.",
  sensei_pushed: " Sensei pushed a new commit after it was last allowed.",
  closed: "",
  base_changed: " The branch it goes into changed after it was last allowed.",
  repository: " Merging into its repository was switched off after it was last allowed.",
  person: " The person who last allowed it is no longer able to.",
  github: " GitHub refused it last time.",
};

/**
 * The merge of an item's own pull request (`change`) or of the one that
 * reverts it (`revert`). Null when there is no such pull request.
 * `offered`: whether a merge may be allowed here at all, by someone.
 * `now`: what Sensei just read of it from GitHub, for the one card that is
 * open. A list is drawn without it.
 */
export function mergeView(ctx: Context, item: Item, of: MergeOf, offered: boolean, now: (MergeNowView & { base: string | null; draft: boolean | null }) | null = null): MergeView | null {
  const line = ctx.line(item.line);
  const own = pullRequestView(item.pr_url, ctx.have.pull_request_fate === true ? (item.pull ?? undefined) : undefined, item.outcome);
  const other = item.reverted?.pull_request ?? null;
  if (of === "change" ? !own : !other) return null;
  // Once Sensei's `merge` is about the pull request that reverts it, the change's own allowance is what Genba saw of it.
  const allowance = item.merge && item.merge.of === of ? item.merge : of === "change" ? item.allowed : null;
  const said = stateOf(allowance);
  const because = (said === "lapsed" || said === "refused") && allowance ? allowance.because : null;
  // What GitHub says of the pull request comes first: one merged or closed by hand is that, whatever was allowed.
  // An allowance that says merged is merged too: Sensei's answer can carry the pull request as it last read it, still open.
  const merged = said === "merged" || (of === "change" ? own?.state === "merged" : item.reverted?.state === "done");
  const closed = !merged && (because === "closed" || (of === "change" ? own?.state === "closed" || own?.state === "missing" : false));
  const state: MergeState = merged ? "merged" : closed && said !== "lapsed" ? "none" : said;
  const who = named(allowance?.allowed_by);
  const byYou = allowance?.allowed_by?.id !== undefined && allowance.allowed_by.id === youAre(ctx);
  const by = byYou ? "You" : who ? capital(who) : "A person";
  const cannot = notPossible(ctx, line);
  const acts = mayAnswer(ctx);
  const open = !merged && !closed;
  const asks = open && offered && state !== "waiting" && state !== "not_known";
  const whole = allowance?.why ?? null;
  const number = of === "change" ? (own?.number ?? null) : (other?.number ?? null);
  const what = of === "revert" ? `Pull request${number ? ` #${number}` : ""} reverts the change.` : null;

  const sentence = ((): string => {
    if (merged) {
      if (of === "revert") return "The change was reverted.";
      return said === "merged" ? `GitHub merged it. ${by} allowed it.` : "It was merged on GitHub.";
    }
    if (closed && because === null) return "The pull request was closed without merging, so there is nothing to merge.";
    // A code says why it ended. A Sensei that sends none gets one plain sentence, with its words beside it.
    if (because !== null && !(because === "github" && state !== "refused")) return ended(because, who, byYou);
    switch (state) {
      case "waiting":
        return `${by} allowed the merge. GitHub merges it once its checks pass.`;
      case "refused":
        return "GitHub would not merge it.";
      case "lapsed":
        return "The allowance ended before GitHub merged it. It is asked again.";
      case "taken_back":
        return `${by} allowed the merge, and the allowance was taken back before GitHub merged it.`;
      case "not_known":
        return "Sensei says something about this merge that this Genba does not know.";
      default:
        return what ?? (offered ? "Nobody has allowed the merge yet." : "A person merges it on GitHub.");
    }
  })();

  // Until Sensei read it for the card that is open, a draft is what the line's own text says it opens.
  const draft = now?.draft ?? (of === "change" && line?.line?.stations.some((station) => station.kind === "agent" && station.changes_repo && station.draft) === true);
  const forOther = asks || state === "waiting" ? mergeForOther(ctx) : undefined;
  const could = asks && cannot === null && acts;
  // Other people's words are shown where they say what Genba cannot: GitHub's when it refused, Sensei's when it sent
  // no code for a lapse, and Sensei's on a merge (GitHub merged another commit than the one allowed).
  const words = state === "refused" || (state === "lapsed" && because === null) || (state === "merged" && said === "merged");
  const checks = of === "change" ? (own?.checks ?? "not_known") : "not_known";
  return {
    of,
    pull: {
      url: of === "change" ? (own?.url ?? "") : (other?.url ?? ""),
      number,
      branch: of === "change" ? (item.detail?.change?.branch ?? null) : null,
      base: now?.base ?? null,
      draft: now?.draft ?? null,
      checks,
      checks_words: of === "change" ? CHECKS[checks] : "Its checks show on GitHub.",
    },
    state,
    word: WORDS[state],
    sentence,
    allowed_by: who,
    by_you: byYou,
    allowed_at: allowance?.allowed_at ?? null,
    ends_at: state === "waiting" ? endsAt(allowance?.allowed_at) : null,
    merged_at: of === "change" ? (own?.merged_at ?? allowance?.merged_at ?? null) : (allowance?.merged_at ?? null),
    because,
    why: words ? cut(whole, WHY_SHOWN) : null,
    why_whole: words && whole !== null && whole.length > WHY_SHOWN ? whole : null,
    // What would be allowed now comes first. Else the commit an allowance that waits or merged was for.
    commit: shortSha(now?.sha) ?? (state === "waiting" || state === "merged" ? shortSha(allowance?.sha) : null),
    now: now ? { can: now.can, code: now.code, why: now.why, sha: now.sha, method: now.method, read_at: now.read_at } : null,
    // Said to the person who can allow it: the last line is about their own name.
    will: could && now?.can !== "no" ? will(of, { draft, passing: checks === "passed", commit: shortSha(now?.sha), method: now?.method ?? null }) : [],
    can: {
      // Once Sensei was asked, only what it says can be allowed now is.
      allow: could && (now === null || now.can === "yes"),
      take_back: open && state === "waiting" && ctx.have.merge === true && acts,
    },
    not_possible: asks ? cannot : null,
    ...(forOther ? { for_other: forOther } : {}),
  };
}

/** When an allowance ends by itself. Null when Sensei gave no time that can be read. */
function endsAt(allowed: string | null | undefined): string | null {
  const at = allowed ? Date.parse(allowed) : Number.NaN;
  return Number.isNaN(at) ? null : new Date(at + ALLOWANCE_HOURS * 3600_000).toISOString();
}

function capital(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Whether an item's merged change was reverted, and what can be done. Null for an item whose change is not merged. */
export function revertView(ctx: Context, item: Item): RevertView | null {
  if (item.try || fateOf(item.pull) !== "merged") return null;
  const reverted = item.reverted;
  // On a Sensei that cannot merge there is nothing to say and nothing to ask for.
  if (!reverted && ctx.have.merge !== true) return null;
  const line = ctx.line(item.line);
  const cannot = notPossible(ctx, line);
  const acts = mayAnswer(ctx);
  const pull = reverted?.pull_request ?? null;
  const number = pull?.number ? ` #${pull.number}` : "";
  const asked = named(reverted?.asked_by);
  if (!reverted) {
    const forOther = mergeForOther(ctx);
    return {
      state: "none",
      word: "Stands",
      sentence: "This change was merged and stands.",
      pull: null,
      asked_by: null,
      at: null,
      merge: null,
      can: { ask: cannot === null && acts },
      not_possible: cannot,
      ...(forOther && cannot === null ? { for_other: forOther } : {}),
    };
  }
  const state: RevertView["state"] = reverted.state === "proposed" ? "proposed" : reverted.state === "done" ? "done" : "not_known";
  const sentence =
    state === "done"
      ? `This change was reverted.${asked ? ` ${capital(asked)} asked for it through Sensei.` : ""}`
      : state === "proposed"
        ? `Pull request${number} would revert this change. ${asked ? `${capital(asked)} asked for it through Sensei.` : "Someone opened it on GitHub."}`
        : "Sensei says something about this change that this Genba does not know.";
  return {
    state,
    word: state === "done" ? "Reverted" : state === "proposed" ? "Revert open" : "Not known",
    sentence,
    pull,
    asked_by: asked,
    at: reverted.at,
    // A revert is offered whatever the line may do: it should not wait for a level.
    merge: state === "proposed" ? mergeView(ctx, item, "revert", ctx.have.merge === true) : null,
    can: { ask: false },
    not_possible: null,
  };
}

/** What an item's page shows of merging: the merge of its pull request, and whether its change was reverted. */
export function mergeOfItem(ctx: Context, item: Item): Pick<ItemDetail, "merge" | "revert"> {
  if (item.try || isLive(item)) return { merge: null, revert: null };
  const offered = offersMerge(ctx, ctx.line(item.line));
  // Shown where the merge is offered, and wherever someone allowed one: what was allowed stays said after a line is lowered.
  const about = item.merge?.of === "change" ? item.merge : item.allowed;
  // Sensei now speaks of the pull request that reverts it, and this Genba did not see who allowed the change: it says nothing rather than "nobody".
  const unseen = item.merge?.of === "revert" && about === null;
  const view = !unseen && (offered || about !== null) ? mergeView(ctx, item, "change", offered) : null;
  return { merge: view, revert: revertView(ctx, item) };
}

/** What became of the last allowance, as a few words after a need's sentence. From Sensei's code where it sent one. */
function lastTime(view: MergeView): string {
  if (view.state !== "refused" && view.state !== "lapsed") return "";
  const because = view.because as MergeBecause | null;
  if (because !== null && !(because === "github" && view.state !== "refused")) return LAST_TIME[because];
  return view.state === "refused" ? " GitHub refused it last time." : " The last allowance ended.";
}

/** True when a merge waits for a person to allow it: nobody did, or what was allowed did not end in a merge. */
const asksAgain = (view: MergeView | null): view is MergeView => view !== null && view.state !== "waiting" && view.state !== "merged" && view.state !== "not_known" && (view.can.allow || view.not_possible !== null || view.for_other !== undefined);

/**
 * The merges that wait for a person, for Needs you: the open pull requests
 * of lines that may merge, and every open pull request that reverts a
 * change. One that is allowed and waits for its checks is not here:
 * nothing about it waits for a person.
 */
export function mergeNeeds(ctx: Context, lineOf: (id: string) => { id: string; name: string; dots: Dot[] } | undefined): Extract<Need, { kind: "merge" }>[] {
  if (ctx.have.merge !== true) return [];
  const needs: Extract<Need, { kind: "merge" }>[] = [];
  for (const item of ctx.store.withOpenPull()) {
    const known = ctx.line(item.line);
    const line = lineOf(item.line);
    if (!known || !line) continue;
    const revert = item.reverted?.state === "proposed";
    const view = revert ? mergeView(ctx, item, "revert", true) : offersMerge(ctx, known) ? mergeView(ctx, item, "change", true) : null;
    if (!asksAgain(view)) continue;
    const ref = brief(item).ref;
    const number = view.pull.number ? ` #${view.pull.number}` : "";
    const again = lastTime(view);
    needs.push({
      kind: "merge",
      id: `${revert ? "revert" : "merge"}:${item.id}`,
      line: line.id,
      line_name: line.name,
      since: revert ? (item.reverted?.at ?? item.finished_at) : item.finished_at,
      sentence: revert ? `Pull request${number} reverts ${ref}. It waits for a person to allow its merge.${again}` : `Pull request${number} was opened for ${ref}. It waits for a person to allow its merge.${again}`,
      // Its issue went through every step. What waits is after the line: the merge.
      dots: [...line.dots.map((): Dot => "done"), view.state === "refused" ? "stopped" : "asks"],
      item: brief(item),
      merge: view,
      ...(view.for_other ? { for_other: view.for_other } : {}),
    });
  }
  return needs;
}

/** The merges that wait on one line: how many, and the one that waited longest. */
export interface MergeWaits {
  count: number;
  /** The id of the need that waited longest, as Needs you lists it. */
  first: string;
  since: string;
}

/**
 * The merges that wait for a person to allow them, counted by line, where
 * someone can allow them. Read from the items with an open pull request
 * only, so it holds at any number of items.
 */
export function mergeWaits(ctx: Context): Map<string, MergeWaits> {
  const waits = new Map<string, MergeWaits>();
  if (ctx.have.merge !== true) return waits;
  // Whether a line offers merges, and whether one can be allowed on it, is the same for all its items.
  const lines = new Map<string, { offers: boolean; possible: boolean } | null>();
  for (const item of ctx.store.withOpenPull()) {
    if (!lines.has(item.line)) {
      const known = ctx.line(item.line);
      lines.set(item.line, known ? { offers: offersMerge(ctx, known), possible: notPossible(ctx, known) === null } : null);
    }
    const line = lines.get(item.line);
    if (!line || !line.possible) continue;
    const revert = item.reverted?.state === "proposed";
    if (!revert && !line.offers) continue;
    const of = revert ? "revert" : "change";
    const latest = item.merge && item.merge.of === of ? item.merge : null;
    const allowance = latest?.state ?? "none";
    // One that waits or merged asks nothing of a person, and neither does one Sensei says was closed.
    if (allowance === "waiting" || allowance === "merged" || latest?.because === "closed") continue;
    if (!revert && fateOf(item.pull) !== "open" && fateOf(item.pull) !== "checks_failing") continue;
    const since = (revert ? (item.reverted?.at ?? item.finished_at) : item.finished_at) ?? "";
    const id = `${revert ? "revert" : "merge"}:${item.id}`;
    const before = waits.get(item.line);
    if (!before) waits.set(item.line, { count: 1, first: id, since });
    else {
      before.count += 1;
      if (since < before.since) Object.assign(before, { first: id, since });
    }
  }
  return waits;
}

/** How many merges wait for the person looking: those they can allow. */
export function mergeNeedsCount(ctx: Context, waits: Map<string, MergeWaits> = mergeWaits(ctx)): number {
  if (!mayAnswer(ctx)) return 0;
  let count = 0;
  for (const one of waits.values()) count += one.count;
  return count;
}
