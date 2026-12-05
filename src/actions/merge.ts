/**
 * What a person does about a merge: allow it, take the allowance back, and
 * ask for a merged change to be taken back. And what Genba does by itself
 * when Sensei says a change was taken back: count it, and lower the line.
 *
 * Each of the three goes to Sensei with the key of the person who pressed
 * the button, so Sensei records them: on a server never with the server's
 * own key. Nothing here merges anything. GitHub does, once a person
 * allowed it and the checks pass.
 *
 * There is no command for any of this: only a person at a page.
 */
import type { MergeDone, MergeRequest } from "../shared/api.js";
import { isLevel, type Level } from "../shared/rules.js";
import { REVERTS_KEPT } from "../shared/rules.js";
import type { HeldRecord, LineRecord, RevertRecord } from "../data/state.js";
import type { Engine } from "../engine/engine.js";
import { does, levelNow, standing } from "../floor/levels.js";
import { mergeOfItem } from "../floor/merges.js";
import { capital, NO_NAME, youAre } from "../floor/people.js";
import { pullOf } from "../floor/read.js";
import { brief, type Item } from "../floor/store.js";
import { levelBelowMerge } from "../lines/levels.js";
import { Refusal } from "../refusal.js";
import { WITHOUT } from "../sensei/abilities.js";
import { toProblem } from "../sensei/errors.js";
import { MERGE_REFUSALS, MERGE_STALE, mergeOf, revertedOf, type MergeOf } from "../sensei/merge.js";
import { mustItem } from "./items.js";

const noMerging = (): Refusal => new Refusal("no_merge", WITHOUT.merge, 409);

const UNCLEAR = "Sensei answered, but did not say what became of it. Nothing is shown as allowed until Sensei says so. Look at the item again in a moment.";

/** The codes that say something about the repository, after which what Sensei says of it is read again. */
const ABOUT_THE_REPOSITORY = new Set(["repository_does_not_allow_merging", "connection_cannot_merge"]);

/**
 * What Sensei's no becomes for a person: the contract's own code with a
 * sentence they can act on. A Sensei that does not know the route cannot
 * merge. One that did not answer may still have taken it, so the item is
 * read again, and nothing is shown as allowed meanwhile.
 */
function refused(engine: Engine, id: string, thrown: unknown, what: string): unknown {
  const { ctx } = engine;
  if (thrown instanceof Refusal) return thrown;
  const problem = toProblem(thrown, "");
  if (problem.missing && problem.code !== "run_not_found") {
    if (ctx.have.merge !== false) {
      ctx.have.merge = false;
      ctx.hub.changed("abilities", "floor", "needs_you", `item:${id}`);
    }
    return noMerging();
  }
  if (problem.code in MERGE_REFUSALS) {
    if (MERGE_STALE.has(problem.code)) {
      engine.watcher.again(id);
      engine.watcher.soon();
    }
    if (ABOUT_THE_REPOSITORY.has(problem.code)) void engine.watcher.readRepos();
    // Genba answers 403 only for a person whose level here is too low. What Sensei refuses is a 409 here, with Sensei's own code.
    return new Refusal(problem.code, MERGE_REFUSALS[problem.code], problem.status >= 500 ? 502 : 409);
  }
  if (problem.passing) {
    engine.watcher.again(id);
    engine.watcher.soon();
    return new Refusal(problem.status === 0 ? "sensei_unreachable" : `sensei_${problem.code}`, `${problem.message} ${what}`, problem.status === 0 ? 503 : 502);
  }
  return problem;
}

function done(engine: Engine, item: Item, sentence: string): MergeDone {
  const { ctx } = engine;
  ctx.hub.changed("floor", "needs_you", "numbers", `item:${item.id}`, `line:${item.line}`);
  engine.watcher.soon();
  return { ok: true, item: brief(item), sentence, ...mergeOfItem(ctx, item) };
}

const nameOf = (who: { name: string | null } | null | undefined): string => capital(who?.name ?? NO_NAME);

/**
 * Allows the merge of an item's pull request, or of the one that takes its
 * change back. GitHub merges it once its checks pass. Asking twice is
 * safe: Sensei answers with the allowance there is.
 */
export async function allowMerge(engine: Engine, id: string, request: MergeRequest): Promise<MergeDone> {
  const { ctx } = engine;
  const asked = request?.of;
  if (asked !== undefined && asked !== "change" && asked !== "revert") throw new Refusal("bad_request", "Say of: change or of: revert, or leave it out.");
  const of: MergeOf = asked ?? "change";
  await mustItem(engine, id);
  return ctx.turn(`merge:${id}`, async () => {
    if (ctx.have.merge === false) throw noMerging();
    const item = ctx.store.get(id);
    const line = item ? ctx.line(item.line) : undefined;
    if (!item || !line) throw new Refusal("not_found", "Genba does not have an item of that id.", 404);
    // The merge of a line's own pull request is offered only while the line may merge. A change is taken back whatever the line may do.
    const level = levelNow(line);
    if (of === "change" && level !== "merge") {
      throw new Refusal("line_may_not_merge", `This line ${level ? does(level) : "changes no repository"}, so the merge of its pull requests is not offered here. A person merges them on GitHub.`, 409);
    }
    const before = item.merge && item.merge.of === of ? item.merge : null;
    let answer;
    try {
      answer = await ctx.write((client) => client.allowMerge(id, of));
    } catch (thrown) {
      throw refused(engine, id, thrown, "Genba does not know whether Sensei took it, so nothing is shown as allowed. The item is read again.");
    }
    const merge = mergeOf({ merge: answer?.merge } as never);
    if (!merge) {
      engine.watcher.again(id);
      engine.watcher.soon();
      throw new Refusal("sensei_unclear", UNCLEAR, 502);
    }
    const pull = pullOf({ pull_request: answer.pull_request ?? null, steps: [] } as never);
    // Only the item's own pull request is kept on the item: the one that takes it back is named by `reverted`.
    const now = ctx.store.setMerging(id, { merge, ...(of === "change" && pull ? { pull } : {}) }, line.stations) ?? item;
    const me = youAre(ctx);
    // Sensei answers with the allowance there is: the same one as before, or one someone else gave a moment ago.
    const already = (before?.state === "waiting" && before.allowed_at === merge.allowed_at) || (me !== null && merge.allowed_by !== null && merge.allowed_by.id !== me);
    ctx.telemetry.record("merge.allowed", { line: line.id, run_id: id }, { of, again: before !== null && before.state !== "waiting", already });
    const sentence =
      merge.state === "waiting"
        ? already
          ? `${nameOf(merge.allowed_by)} allowed this merge already. GitHub merges it once its checks pass.`
          : "The merge is allowed. GitHub merges it once its checks pass."
        : (mergeOfItem(ctx, now).merge?.sentence ?? "Sensei took it.");
    return done(engine, now, sentence);
  });
}

/** Takes a waiting allowance back, so GitHub does not merge until a person allows it again. */
export async function takeBackMerge(engine: Engine, id: string): Promise<MergeDone> {
  const { ctx } = engine;
  await mustItem(engine, id);
  return ctx.turn(`merge:${id}`, async () => {
    if (ctx.have.merge === false) throw noMerging();
    const item = ctx.store.get(id);
    const line = item ? ctx.line(item.line) : undefined;
    if (!item || !line) throw new Refusal("not_found", "Genba does not have an item of that id.", 404);
    const before = item.merge;
    let answer;
    try {
      answer = await ctx.write((client) => client.takeBackMerge(id));
    } catch (thrown) {
      throw refused(engine, id, thrown, "Genba does not know whether Sensei took it. The item is read again.");
    }
    const merge = mergeOf({ merge: answer?.merge } as never);
    if (!merge) {
      engine.watcher.again(id);
      engine.watcher.soon();
      throw new Refusal("sensei_unclear", UNCLEAR, 502);
    }
    const now = ctx.store.setMerging(id, { merge }, line.stations) ?? item;
    const waited = before?.allowed_at ? Math.max(0, Math.round((ctx.now().getTime() - Date.parse(before.allowed_at)) / 1000)) : null;
    ctx.telemetry.record("merge.taken_back", { line: line.id, run_id: id }, { of: merge.of, waited_s: waited });
    return done(engine, now, "The allowance was taken back. GitHub does not merge it until a person allows it again.");
  });
}

/**
 * Asks Sensei to open the pull request that takes a merged change back.
 * That pull request is merged the same way: a person allows it, in Needs
 * you. Asking twice is safe: Sensei answers with the one that is open.
 */
export async function askRevert(engine: Engine, id: string): Promise<MergeDone> {
  const { ctx } = engine;
  await mustItem(engine, id);
  return ctx.turn(`merge:${id}`, async () => {
    if (ctx.have.merge === false) throw noMerging();
    const item = ctx.store.get(id);
    const line = item ? ctx.line(item.line) : undefined;
    if (!item || !line) throw new Refusal("not_found", "Genba does not have an item of that id.", 404);
    const before = item.reverted;
    let answer;
    try {
      answer = await ctx.write((client) => client.askRevert(id));
    } catch (thrown) {
      throw refused(engine, id, thrown, "Genba does not know whether Sensei opened the pull request. The item is read again.");
    }
    const reverted = revertedOf({ reverted: answer?.reverted } as never);
    if (!reverted) {
      engine.watcher.again(id);
      engine.watcher.soon();
      throw new Refusal("sensei_unclear", UNCLEAR, 502);
    }
    const now = ctx.store.setMerging(id, { reverted }, line.stations) ?? item;
    const me = youAre(ctx);
    const already = before?.state === "proposed" || (me !== null && reverted.asked_by !== null && reverted.asked_by.id !== me) || reverted.asked_by === null;
    ctx.telemetry.record("revert.asked", { line: line.id, run_id: id }, { already });
    const number = reverted.pull_request?.number ? ` #${reverted.pull_request.number}` : "";
    const sentence =
      reverted.state === "done"
        ? "This change was taken back already."
        : already
          ? `Pull request${number} that takes this change back is open already. It waits in Needs you for a person to allow its merge.`
          : `Pull request${number} takes this change back. It waits in Needs you for a person to allow its merge.`;
    return done(engine, now, sentence);
  });
}

// ---------------------------------------------------------------- a change that was taken back

/** True when this revert was counted already. With the list full, one not newer than the oldest kept is taken as counted. */
function counted(record: LineRecord, run: string, at: string | null): boolean {
  const kept = record.reverts ?? [];
  if (kept.some((one) => one.run === run)) return true;
  return kept.length >= REVERTS_KEPT && (at ?? "") <= (kept[0].at ?? "");
}

/**
 * Sensei says an item's change was taken back, whoever did it. Genba
 * counts it once, and when its line may merge, lowers the line to opening
 * pull requests: its merges are no longer offered until a person raises it
 * again. Only Genba's own record changes: the line's file and Sensei stay
 * as they are, since toward Sensei the line opened pull requests all along.
 *
 * Called each time such an item is read. A revert that was counted is not
 * counted or acted on again, so a line a person raised again is not
 * lowered by the same revert. A revert from before the line was last set
 * to merge is counted and lowers nothing.
 */
export function seeRevert(engine: Engine, item: Item): void {
  const { ctx } = engine;
  const reverted = item.reverted;
  if (!reverted || reverted.state !== "done" || item.try) return;
  const line = ctx.line(item.line);
  if (!line || counted(line.record, item.id, reverted.at)) return;
  const now = ctx.now().toISOString();
  const ref = brief(item).ref;
  let lowered: { from: Level; to: Level } | null = null;
  // The line's numbers as they stand with this change taken back, before the count starts again.
  const numbers = standing(ctx, line).numbers;
  const changed = ctx.data.changeLine(line.id, (kept) => {
    // Another Genba on this folder may have counted it a moment ago.
    if (counted(kept, item.id, reverted.at)) return null;
    const level = kept.pushed && isLevel(kept.level) ? kept.level : null;
    const since = kept.level_after ?? "";
    const after = reverted.at === null || since === "" || reverted.at > since;
    const below = levelBelowMerge(line.line) ?? "opens";
    const lowers = level === "merge" && after && below !== "merge";
    const record: RevertRecord = { run: item.id, ref, at: reverted.at, seen_at: now, lowered: lowers };
    const reverts = [...(kept.reverts ?? []), record].sort((a, b) => (a.at ?? a.seen_at).localeCompare(b.at ?? b.seen_at));
    if (!lowers) return { reverts };
    lowered = { from: "merge", to: below };
    const held: HeldRecord = { at: now, run: item.id, ref, from: "merge", to: below, numbers };
    return {
      reverts,
      level: below,
      held,
      // The count toward the next offer starts again from here.
      level_after: ctx.store.newest(line.id) || (kept.level_after ?? null),
      offer: null,
      levels: [...(kept.levels ?? []), { at: now, from: "merge" as const, to: below, by: "revert" as const, numbers, item: ref }],
    };
  });
  if (!changed) return;
  const about = { line: line.id, rule_id: line.record.pushed?.rule_id, run_id: item.id };
  const fell = lowered as { from: Level; to: Level } | null;
  ctx.telemetry.record("revert.seen", about, { asked_here: reverted.asked_by !== null, lowered: fell !== null });
  if (fell) {
    ctx.data.note(line.id, "lowered_by_revert", `The change of ${ref} was taken back, so Genba lowered the line. It ${does(fell.to)}, and its merges are no longer offered.`, now);
    ctx.telemetry.record("level.lowered_by_revert", about, { from: fell.from, to: fell.to });
  } else {
    ctx.data.note(line.id, "reverted", `The change of ${ref} was taken back.`, now);
  }
  ctx.hub.changed("floor", "needs_you", "numbers", `line:${line.id}`, `item:${item.id}`);
}
