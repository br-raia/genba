/**
 * What the tests of merging and reverts share: a line that may merge, on a
 * fake Sensei whose repository an admin switched on, and ways to bring an
 * item to each state.
 */
import { allowMerge, askRevert } from "../src/actions/merge.js";
import type { FakeOptions, FakeSensei } from "../src/fake/sensei.js";
import { itemDetail } from "../src/floor/items.js";
import { needsYou } from "../src/floor/pages.js";
import type { Item } from "../src/floor/store.js";
import { levelText } from "../src/lines/levels.js";
import { explain } from "../src/refusal.js";
import { session } from "../src/server/views.js";
import type { ItemDetail, Need } from "../src/shared/api.js";
import type { Level } from "../src/shared/rules.js";
import { fakeWith, shapeLine } from "./help.js";
import { pass, ready, send, type ReadyOptions, type Stage } from "./stage3.js";

export const REPO = "acme/app";

/** The line "Issues to pull requests" with no person station, at a level: Triage, then Build opens the pull request. */
export function textAt(level: Level): string {
  const opens = levelText(shapeLine({ limits: { at_once: 5 } }).text, "opens");
  return level === "opens" ? opens : levelText(opens, level);
}

export interface MergingOptions extends ReadyOptions {
  /** False: no admin switched merging on for the repository. */
  switched?: boolean;
  /** The level the line's file says. `merge` unless given. */
  level?: Level;
}

/** A fake Sensei that merges, with the repository switched on unless told otherwise. */
export function mergingFake(options: FakeOptions = {}, issues = 40, switched = true): FakeSensei {
  const fake = fakeWith(options, issues);
  if (switched) fake.merging.switch(REPO);
  return fake;
}

/** A Genba in front of the fake, with a line that may merge turned on. */
export async function merging(options: MergingOptions = {}): Promise<Stage> {
  const { switched, level, ...rest } = options;
  const fake = rest.use ?? mergingFake(rest.fake ?? {}, rest.issues ?? 40, switched !== false);
  return ready({ ...rest, use: fake, text: rest.text ?? textAt(level ?? "merge") });
}

/** Issues that each come out as an open pull request. Its checks are as told: `pending` keeps an allowed merge waiting. */
export async function out(stage: Stage, checks: "passed" | "pending" | "failing", ...issues: number[]): Promise<Item[]> {
  const items: Item[] = [];
  for (const issue of issues) {
    const item = await send(stage, issue);
    if (!item.pr_url) throw new Error(`Issue ${issue} opened no pull request.`);
    if (checks !== "passed") stage.fake.pull(item.pr_url, null, checks);
    items.push(item);
  }
  await pass(stage, 1);
  return items.map((item) => stage.engine.ctx.store.get(item.id) as Item);
}

/** An item whose pull request a person merged on GitHub, by hand. */
export async function mergedByHand(stage: Stage, ...issues: number[]): Promise<Item[]> {
  const items = await out(stage, "passed", ...issues);
  for (const item of items) stage.fake.pull(item.pr_url as string, null, "merged");
  await pass(stage, 1);
  return items.map((item) => stage.engine.ctx.store.get(item.id) as Item);
}

/** An item whose merge a person allowed here, and GitHub merged: at once, since its checks pass. */
export async function mergedHere(stage: Stage, issue: number): Promise<Item> {
  const [item] = await out(stage, "passed", issue);
  await allowMerge(stage.engine, item.id, {});
  await pass(stage, 60);
  return stage.engine.ctx.store.get(item.id) as Item;
}

/** An item whose merge a person allowed here, and that waits for its checks. */
export async function waiting(stage: Stage, issue: number): Promise<Item> {
  const [item] = await out(stage, "pending", issue);
  await allowMerge(stage.engine, item.id, {});
  return stage.engine.ctx.store.get(item.id) as Item;
}

/** A merged change reverted through Genba: the revert asked, allowed and merged. */
export async function reverted(stage: Stage, id: string): Promise<void> {
  await askRevert(stage.engine, id);
  await pass(stage, 90);
  await allowMerge(stage.engine, id, { of: "revert" });
  await pass(stage, 60);
}

export const detail = (stage: Stage, id: string): ItemDetail => itemDetail(stage.engine.ctx, stage.engine.ctx.store.get(id) as Item);
export const needs = (stage: Stage, limit = 200, cursor = 0): Need[] => needsYou(stage.engine.ctx, limit, cursor).items;
export const mergeNeeds = (stage: Stage): Extract<Need, { kind: "merge" }>[] => needs(stage).filter((need): need is Extract<Need, { kind: "merge" }> => need.kind === "merge");
export const badge = (stage: Stage): number => session(stage.engine.ctx, "http://127.0.0.1:1", "t").needs_you;

/** What a person reads when Genba says no. Null: it said yes. */
export async function refusal(work: Promise<unknown>): Promise<{ code: string; sentence: string; status: number } | null> {
  try {
    await work;
    return null;
  } catch (thrown) {
    const { code, sentence, status } = explain(thrown);
    return { code, sentence, status };
  }
}

/** The calls to Sensei's four routes of merging since `from`. */
export function mergeCalls(fake: FakeSensei, from = 0): string[] {
  return fake.seen.slice(from).filter((call) => /\/v1\/runs\/[^/]+\/(merge|revert)$/.test(call));
}
