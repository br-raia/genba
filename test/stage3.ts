/**
 * What the tests of a line that stops itself, of what a line may do, of a
 * pull request's fate and of the commands share: a line that is on, and
 * ways to send it items that come out, need a correction, or fail.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { changeRules } from "../src/actions/levels.js";
import { planLine, turnOn } from "../src/actions/lines.js";
import type { LineRecord } from "../src/data/state.js";
import type { Engine, EngineOptions } from "../src/engine/engine.js";
import type { FetchLike } from "@senselab-ai/sensei";
import type { FakeOptions, FakeSensei } from "../src/fake/sensei.js";
import { floorLine } from "../src/floor/lines.js";
import { lineDetail } from "../src/floor/pages.js";
import type { Item } from "../src/floor/store.js";
import type { FloorLine, LevelView } from "../src/shared/api.js";
import type { NewLineRequest } from "../src/shared/api.js";
import type { TelemetryEventView } from "../src/shared/api.js";
import { engineFor, fakeWith, shapeLine } from "./help.js";

export const LINE = "issues-to-prs";
export const TRIAGE = "genba-issues-to-prs--triage";
export const BUILD = "genba-issues-to-prs--build";
export const PARENT = "genba-issues-to-prs";

export interface Stage {
  fake: FakeSensei;
  engine: Engine;
}

export interface ReadyOptions {
  issues?: number;
  fake?: FakeOptions;
  /** A fake the test made itself, when it must have it before the Genba is there. */
  use?: FakeSensei;
  engine?: Partial<EngineOptions>;
  line?: Partial<NewLineRequest>;
  /** The line's file, when the starting shape is not what the test is about. */
  text?: string;
  /** After how many items in a row the next level is offered. The tests use the least, to stay short. */
  offer_after?: number;
  /** Changes every run Sensei answers with, and each of its steps, before Genba reads it: a Sensei that is behind, or ahead. */
  change?: (run: Record<string, unknown>) => void;
}

/** The fake as a `fetch`, with each run it answers changed on the way. */
export function changing(fake: FakeSensei, change: (run: Record<string, unknown>) => void): FetchLike {
  return async (url, init) => {
    const answer = await fake.fetch(url, init);
    if (!new URL(url).pathname.startsWith("/v1/runs") || answer.status !== 200) return answer;
    const body = JSON.parse(await answer.text()) as Record<string, unknown> & { data?: Record<string, unknown>[] };
    const each = (one: Record<string, unknown>): void => {
      change(one);
      for (const step of Array.isArray(one.steps) ? (one.steps as Record<string, unknown>[]) : []) change(step);
    };
    if (Array.isArray(body.data)) body.data.forEach(each);
    else each(body);
    return { status: answer.status, body: null, text: async () => JSON.stringify(body) };
  };
}

/** A Genba in front of the fake, with the line "Issues to pull requests" (Triage, Build, Review) turned on. */
export async function ready(options: ReadyOptions = {}): Promise<Stage> {
  const fake = options.use ?? fakeWith(options.fake ?? {}, options.issues ?? 40);
  const engine = engineFor(fake, { ...options.engine, ...(options.change ? { fetch: changing(fake, options.change) } : {}) });
  await engine.connect();
  engine.ctx.folder.write(LINE, options.text ?? shapeLine({ limits: { at_once: 5 }, ...options.line }).text);
  await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
  if (options.offer_after !== undefined) changeRules(engine, { offer_after: options.offer_after });
  return { fake, engine };
}

/** Lets the fake work for a while, then lets Genba look until it has read what it saw. */
export async function pass({ fake, engine }: Stage, seconds = 200, rounds = 3): Promise<void> {
  fake.advance(seconds);
  for (let round = 0; round < rounds; round++) await engine.watcher.round();
}

/** Puts the label on an issue and lets the line work on it. Answers with the item. */
export async function send(stage: Stage, issue: number): Promise<Item> {
  stage.fake.label("acme/app", issue, "genba");
  await pass(stage);
  const item = stage.engine.ctx.store.all().find((one) => one.number === issue && !one.try);
  if (!item) throw new Error(`Issue ${issue} made no item.`);
  return item;
}

/** Answers the item that waits, as a person on Sensei would, and lets the line go on. */
export async function answer(stage: Stage, item: Item, decision: "approve" | "correct" | "reject", text?: string): Promise<void> {
  stage.fake.runs.answer(item.id, decision, text);
  await pass(stage, 200);
}

/** Issues that each come out without a correction: sent, then approved at Review. */
export async function comeOut(stage: Stage, ...issues: number[]): Promise<Item[]> {
  const items: Item[] = [];
  for (const issue of issues) {
    const item = await send(stage, issue);
    await answer(stage, item, "approve");
    items.push(stage.engine.ctx.store.get(item.id) as Item);
  }
  return items;
}

/** An issue that comes out after a person said what to change. */
export async function comeOutCorrected(stage: Stage, issue: number): Promise<Item> {
  const item = await send(stage, issue);
  await answer(stage, item, "correct", "Keep the old name.");
  await answer(stage, item, "approve");
  return stage.engine.ctx.store.get(item.id) as Item;
}

/** Issues that each fail at Build, for the same reason. */
export async function fail(stage: Stage, ...issues: number[]): Promise<void> {
  for (const issue of issues) {
    stage.fake.script(BUILD, { end: "fail", code: "tests_failed", why: "3 of 40 tests fail" }, issue);
    await send(stage, issue);
  }
}

export const range = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, at) => from + at);

export const shown = (engine: Engine): FloorLine => floorLine(engine.ctx, engine.ctx.line(LINE)!);
export const level = (engine: Engine): LevelView => lineDetail(engine.ctx, engine.ctx.line(LINE)!).level as LevelView;
export const record = (engine: Engine): LineRecord => engine.ctx.data.line(LINE);
export const paused = (fake: FakeSensei): boolean => fake.rules.list()[0].paused;
export const events = (engine: Engine, kind: string): TelemetryEventView[] => engine.ctx.telemetry.list(200, 0).items.filter((event) => event.kind === kind);
export const fileText = (engine: Engine): string => readFileSync(join(engine.ctx.dir, "lines", `${LINE}.yaml`), "utf8");
export const stateFile = (engine: Engine): any => JSON.parse(readFileSync(join(engine.ctx.data.dir, "state.json"), "utf8")); // eslint-disable-line @typescript-eslint/no-explicit-any -- the file as it is on disk

/** The policy Sensei holds for the step that changes the repository. */
export function policyOnSensei(fake: FakeSensei): Record<string, unknown> {
  const definition = fake.world.agents.get(PARENT)?.versions.at(-1)?.definition as unknown as { steps?: { name?: string; id?: string; policy?: Record<string, unknown> }[] } | undefined;
  const step = definition?.steps?.find((one) => (one.id ?? one.name) === "build");
  return step?.policy ?? {};
}

/** How often each path of Sensei was called since `from`. */
export function callsSince(fake: FakeSensei, from: number): string[] {
  return fake.seen.slice(from);
}
