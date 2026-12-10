/**
 * A line that stops itself: what counts as the same failure, what a row of
 * three is, and what is kept of a stop. One test for each condition.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sendItem } from "../src/actions/items.js";
import { pauseLine, planLine, resumeLine, turnOff, turnOn } from "../src/actions/lines.js";
import type { StopRecord } from "../src/data/state.js";
import type { Engine } from "../src/engine/engine.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import { floorLine } from "../src/floor/lines.js";
import { lineDetail, needsYou } from "../src/floor/pages.js";
import { failureOf, rowOf, sameFailure, whyOf, type Failure } from "../src/floor/stops.js";
import type { Item } from "../src/floor/store.js";
import { STOP_AFTER } from "../src/shared/rules.js";
import { engineFor, fakeWith, shapeLine } from "./help.js";

const LINE = "issues-to-prs";
const TRIAGE = "genba-issues-to-prs--triage";
const BUILD = "genba-issues-to-prs--build";

async function ready(issues = 12, limits: { at_once?: number; an_item?: number } = { at_once: 5 }) {
  const fake = fakeWith({}, issues);
  const engine = engineFor(fake);
  await engine.connect();
  engine.ctx.folder.write(LINE, shapeLine({ limits }).text);
  await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
  return { fake, engine };
}

/** Lets the fake work for a while, then lets Genba look until it has read what it saw. */
async function pass(fake: FakeSensei, engine: Engine, seconds = 200): Promise<void> {
  fake.advance(seconds);
  for (let round = 0; round < 3; round++) await engine.watcher.round();
}

/** Sends issues to the line one after the other, each finished before the next. */
async function send(fake: FakeSensei, engine: Engine, ...issues: number[]): Promise<void> {
  for (const issue of issues) {
    fake.label("acme/app", issue, "genba");
    await pass(fake, engine);
  }
}

const shown = (engine: Engine) => floorLine(engine.ctx, engine.ctx.line(LINE)!);
const stops = (engine: Engine): StopRecord[] => engine.ctx.data.line(LINE).stops ?? [];
const paused = (fake: FakeSensei): boolean => fake.rules.list()[0].paused;

/** A finished item as the store holds it, with only what the rule looks at. */
function item(id: string, over: Partial<Item> = {}): Item {
  return {
    id,
    state: "failed",
    try: false,
    number: Number(id),
    started_at: `2026-12-04T10:${id.padStart(2, "0")}:00.000Z`,
    finished_at: `2026-12-04T10:${id.padStart(2, "0")}:30.000Z`,
    failed: { step: "build", kind: "step_failed", reason: "tests_failed: 3 of 40", read: true },
    ended_unseen: false,
    ...over,
  } as Item;
}

const failure = (over: Partial<Failure> = {}): Failure => ({ step: "build", kind: "step_failed", code: "tests_failed", text: null, ...over });

describe("the same failure", () => {
  it("is the same step, the same kind and the same reason", () => {
    expect(sameFailure(failure(), failure())).toBe(true);
  });

  it("is not the same when the step differs", () => {
    expect(sameFailure(failure(), failure({ step: "triage" }))).toBe(false);
  });

  it("is not the same when the kind differs", () => {
    expect(sameFailure(failure(), failure({ kind: "budget_usd" }))).toBe(false);
  });

  it("is not the same when the reason's code differs", () => {
    expect(sameFailure(failure(), failure({ code: "install_failed" }))).toBe(false);
  });

  it("compares a reason without a code letter for letter, never loosely", () => {
    const text = (words: string): Failure => failure({ code: null, text: words });
    expect(sameFailure(text("The tests could not start."), text("The tests could not start."))).toBe(true);
    expect(sameFailure(text("The tests could not start."), text("the tests could not start."))).toBe(false);
    expect(sameFailure(text("The tests could not start."), text("The tests could not start. "))).toBe(false);
    expect(sameFailure(text("The tests could not start."), text("The tests could not start"))).toBe(false);
  });

  it("is not the same when one has a reason and the other has none", () => {
    expect(sameFailure(failure({ code: null, text: null }), failure({ code: null, text: "Something." }))).toBe(false);
    expect(sameFailure(failure({ code: null, text: null }), failure({ code: null, text: null }))).toBe(true);
  });

  it("reads the reason's code from the start of the step's error, and the text only when there is no code", () => {
    expect(failureOf(item("1"))).toEqual({ step: "build", kind: "step_failed", code: "tests_failed", text: null });
    expect(failureOf(item("1", { failed: { step: "build", kind: "step_failed", reason: "The tests could not start.", read: true } }))).toEqual({
      step: "build",
      kind: "step_failed",
      code: null,
      text: "The tests could not start.",
    });
    expect(failureOf(item("1", { failed: { step: "build", kind: "step_failed", reason: null, read: true } }))).toMatchObject({ code: null, text: null });
    expect(failureOf(item("1", { state: "out", failed: null }))).toBeNull();
  });
});

describe("three in a row", () => {
  const three = [item("3"), item("2"), item("1")];

  it("stops for the three newest finished items when each failed the same way", () => {
    expect(STOP_AFTER).toBe(3);
    expect(rowOf(three, "", undefined)).toMatchObject({ stop: true, count: 3, late: false, failure: { step: "build", code: "tests_failed" } });
  });

  it("does not stop for two", () => {
    expect(rowOf(three.slice(0, 2), "", undefined)).toEqual({ stop: false, unread: [] });
  });

  it("does not stop when one of the three failed another way", () => {
    const other = item("2", { failed: { step: "build", kind: "step_failed", reason: "install_failed: exit 1", read: true } });
    expect(rowOf([item("3"), other, item("1")], "", undefined)).toEqual({ stop: false, unread: [] });
  });

  it("does not stop when an item that came out or was sent back is among the three", () => {
    expect(rowOf([item("4"), item("3"), item("2", { state: "out", failed: null }), item("1")], "", undefined).stop).toBe(false);
    expect(rowOf([item("4"), item("3"), item("2", { state: "sent_back", failed: null }), item("1")], "", undefined).stop).toBe(false);
  });

  it("leaves cancelled items and tries out of the row", () => {
    const row = [item("5"), item("4", { state: "cancelled", failed: null }), item("3"), item("2", { try: true, state: "out", failed: null }), item("1")];
    expect(rowOf(row, "", undefined)).toMatchObject({ stop: true, count: 3 });
  });

  it("counts only items Sensei made after the note", () => {
    expect(rowOf(three, three[2].started_at, undefined).stop).toBe(false);
    expect(rowOf(three, "2026-12-04T10:00:59.000Z", undefined).stop).toBe(true);
  });

  it("asks for the failed step to be read before it says anything", () => {
    const unread = item("2", { failed: { step: "build", kind: "step_failed", reason: null, read: false } });
    expect(rowOf([item("3"), unread, item("1")], "", undefined)).toEqual({ stop: false, unread: ["2"] });
  });

  it("does not stop again for a row that shares an item with the last stop", () => {
    const last = { items: [{ id: "3", ref: "#3" }, { id: "2", ref: "#2" }, { id: "1", ref: "#1" }] } as StopRecord;
    expect(rowOf(three, "", last).stop).toBe(false);
    expect(rowOf([item("4"), ...three.slice(0, 2)], "", last).stop).toBe(false);
    expect(rowOf([item("6"), item("5"), item("4"), ...three], "", last)).toMatchObject({ stop: true, count: 6 });
  });

  it("says a stop is late when the newest of the row ended before Genba looked", () => {
    expect(rowOf([item("3", { ended_unseen: true }), item("2"), item("1")], "", undefined)).toMatchObject({ stop: true, late: true });
    expect(rowOf([item("3"), item("2", { ended_unseen: true }), item("1", { ended_unseen: true })], "", undefined)).toMatchObject({ stop: true, late: false });
  });

  it("says why in one sentence: the code when there is one, and that there was no reason when there was none", () => {
    expect(whyOf("Build", failure(), 3, false)).toBe("Build failed the same way three times (tests_failed).");
    expect(whyOf("Build", failure({ code: null, text: "It broke." }), 3, false)).toBe("Build failed the same way three times.");
    expect(whyOf("Build", failure({ code: null, text: null }), 3, false)).toBe("Build failed three times, and Sensei gave no reason.");
    expect(whyOf("Build", failure({ kind: "budget_usd", code: null, text: null }), 3, false)).toBe("Build failed the same way three times (budget_usd).");
    expect(whyOf("Build", failure(), 4, true)).toBe("Build failed the same way 4 times while Genba was closed (tests_failed).");
  });
});

describe("a line that stops itself", () => {
  it("pauses the line on Sensei, says why at the station, and keeps what it stopped for", async () => {
    const { fake, engine } = await ready();
    fake.script(BUILD, { end: "fail", code: "tests_failed", why: "3 of 40 tests fail" });
    await send(fake, engine, 1, 2);
    expect(paused(fake)).toBe(false);
    await send(fake, engine, 3);

    expect(paused(fake)).toBe(true);
    const line = shown(engine);
    expect(line.state).toBe("stopped");
    expect(line.sentence).toBe("This line stopped itself: Build failed the same way three times (tests_failed). Look at the last issue, then resume the line.");
    expect(line.stopped).toMatchObject({ station: "build", sentence: "Build failed the same way three times (tests_failed).", count: 3, code: "tests_failed", late: false });
    expect(line.stopped?.items.map((one) => one.ref)).toEqual(["#3", "#2", "#1"]);
    expect(line.stations.map((station) => station.lamp)).toEqual(["idle", "stopped", "idle"]);

    // What it stopped for is in Genba's data file, and in the line's history.
    expect(stops(engine)).toHaveLength(1);
    expect(stops(engine)[0]).toMatchObject({ station: "build", step: "build", kind: "step_failed", code: "tests_failed", reason: "code", count: 3, late: false });
    const file = JSON.parse(readFileSync(join(engine.ctx.data.dir, "state.json"), "utf8"));
    expect(file.lines[LINE].stops[0].items).toHaveLength(3);
    expect(lineDetail(engine.ctx, engine.ctx.line(LINE)!).stops).toHaveLength(1);
    expect(engine.ctx.data.history(LINE)[0]).toMatchObject({ what: "paused", sentence: "The line stopped itself: Build failed the same way three times (tests_failed)." });

    // Needs you holds it until a person starts the line again.
    expect(needsYou(engine.ctx, 50, 0).items).toMatchObject([{ kind: "line", line: LINE, stopped: { station: "build" } }]);
  });

  it("goes by the reason's code, not by the words after it", async () => {
    const { fake, engine } = await ready();
    [1, 2, 3].forEach((issue) => fake.script(BUILD, { end: "fail", code: "tests_failed", why: `${issue} of 40 tests fail` }, issue));
    await send(fake, engine, 1, 2, 3);
    expect(paused(fake)).toBe(true);
  });

  it("does not stop when the codes differ", async () => {
    const { fake, engine } = await ready();
    ["tests_failed", "install_failed", "tests_failed"].forEach((code, index) => fake.script(BUILD, { end: "fail", code, why: "It broke." }, index + 1));
    await send(fake, engine, 1, 2, 3);
    expect(paused(fake)).toBe(false);
    expect(stops(engine)).toEqual([]);
  });

  it("does not stop when words without a code differ by one letter", async () => {
    const { fake, engine } = await ready();
    ["The tests could not start.", "The tests could not start", "The tests could not start."].forEach((why, index) => fake.script(BUILD, { end: "fail", why }, index + 1));
    await send(fake, engine, 1, 2, 3);
    expect(paused(fake)).toBe(false);
  });

  it("does not stop when two stations failed, though each for the same reason", async () => {
    const { fake, engine } = await ready();
    fake.script(TRIAGE, { end: "fail", code: "timeout", why: "It took too long." }, 2);
    fake.script(BUILD, { end: "fail", code: "timeout", why: "It took too long." });
    await send(fake, engine, 1, 2, 3);
    expect(paused(fake)).toBe(false);
    await send(fake, engine, 4, 5);
    // Three in a row at Build now: #3, #4, #5.
    expect(paused(fake)).toBe(true);
    expect(stops(engine)[0].items.map((one) => one.ref)).toEqual(["#5", "#4", "#3"]);
  });

  it("does not stop when an item came out in between", async () => {
    const { fake, engine } = await ready();
    for (const issue of [1, 2, 4]) fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." }, issue);
    await send(fake, engine, 1, 2);
    fake.label("acme/app", 3, "genba");
    await pass(fake, engine);
    const waiting = engine.ctx.store.allLive().find((one) => one.state === "needs_person")!;
    fake.runs.answer(waiting.id, "approve", undefined);
    await pass(fake, engine, 30);
    expect(engine.ctx.store.get(waiting.id)?.state).toBe("out");
    await send(fake, engine, 4);
    expect(paused(fake)).toBe(false);
  });

  it("stops when the reason is missing on all three, and says Sensei gave none", async () => {
    const { fake, engine } = await ready();
    fake.script(BUILD, { end: "fail", why: "" });
    await send(fake, engine, 1, 2, 3);
    expect(paused(fake)).toBe(true);
    expect(stops(engine)[0]).toMatchObject({ reason: "none", code: null, why: "Build failed three times, and Sensei gave no reason." });
  });

  it("stops for the kind of failure when Sensei stopped each item at its limit", async () => {
    const { fake, engine } = await ready(12, { at_once: 5, an_item: 1 });
    fake.script(TRIAGE, { usd: 1.5 });
    await send(fake, engine, 1, 2, 3);
    expect(paused(fake)).toBe(true);
    // Sensei stops the step at what the item has left, and the item says which step failed: the step's own error says why.
    expect(stops(engine)[0]).toMatchObject({ kind: "step_failed", code: "budget_usd", why: expect.stringContaining("(budget_usd)") });
  });

  it("does not stop a line twice for the same three items", async () => {
    const { fake, engine } = await ready();
    fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." });
    await send(fake, engine, 1, 2, 3);
    expect(stops(engine)).toHaveLength(1);
    // Someone resumes the rule on Sensei itself. Genba sees it, and does not stop the line for what it already stopped it for.
    fake.rules.resume(fake.rules.list()[0].id);
    fake.advance(30);
    for (let round = 0; round < 6; round++) await engine.watcher.round();
    expect(paused(fake)).toBe(false);
    expect(shown(engine).state).not.toBe("stopped");
    expect(stops(engine)).toHaveLength(1);
  });

  it("does not stop a line a person started again until three new items failed", async () => {
    const { fake, engine } = await ready();
    fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." });
    await send(fake, engine, 1, 2, 3);
    expect(paused(fake)).toBe(true);

    expect((await resumeLine(engine, LINE)).sentence).toBe("The line runs again.");
    for (let round = 0; round < 4; round++) await engine.watcher.round();
    expect(paused(fake)).toBe(false);

    await send(fake, engine, 4, 5);
    expect(paused(fake)).toBe(false);
    expect(stops(engine)).toHaveLength(1);

    await send(fake, engine, 6);
    expect(paused(fake)).toBe(true);
    expect(stops(engine)).toHaveLength(2);
    expect(stops(engine)[1].items.map((one) => one.ref)).toEqual(["#6", "#5", "#4"]);
  });

  it("stops a line whose items failed while Genba was closed, when it is next open, and says so", async () => {
    const { fake, engine } = await ready();
    await pass(fake, engine, 1);
    engine.close();
    fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." });
    for (const issue of [1, 2, 3]) {
      fake.label("acme/app", issue, "genba");
      fake.advance(200);
    }
    fake.advance(7 * 24 * 3600);
    expect(paused(fake)).toBe(false);

    const again = engineFor(fake, { dir: engine.ctx.dir, home: engine.ctx.home });
    await again.connect();
    for (let round = 0; round < 5; round++) await again.watcher.round();
    expect(paused(fake)).toBe(true);
    expect(shown(again).stopped).toMatchObject({ late: true, sentence: "Build failed the same way three times while Genba was closed (tests_failed)." });
    expect(shown(again).sentence).toContain("while Genba was closed");
  });

  it("leaves a line alone that a person paused", async () => {
    const { fake, engine } = await ready();
    fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." });
    await send(fake, engine, 1, 2);
    fake.label("acme/app", 3, "genba");
    await pauseLine(engine, LINE);
    await pass(fake, engine);
    expect(shown(engine).paused).toMatchObject({ by: "person" });
    expect(stops(engine)).toEqual([]);
  });

  it("leaves a line alone that was turned off, though its last items failed the same way", async () => {
    const fake = fakeWith({}, 12);
    const engine = engineFor(fake);
    await engine.connect();
    // A line a person starts by hand has nothing on Sensei that could be paused: only Genba's own note would say it stopped.
    engine.ctx.folder.write(LINE, shapeLine({ starts_when: { by_hand: true } }).text);
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." });
    for (const issue of [1, 2]) {
      await sendItem(engine, LINE, issue);
      await pass(fake, engine);
    }
    await sendItem(engine, LINE, 3);
    await turnOff(engine, LINE);
    await pass(fake, engine);
    expect(engine.ctx.store.all().filter((one) => one.state === "failed")).toHaveLength(3);
    expect(stops(engine)).toEqual([]);
    expect(engine.ctx.data.line(LINE).paused).toBeNull();
  });

  it("records a usage event with the station, the codes and how many, and nothing a person wrote", async () => {
    const { fake, engine } = await ready();
    fake.script(BUILD, { end: "fail", code: "tests_failed", why: "The discount test fails in src/billing/round.ts" });
    await send(fake, engine, 1, 2, 3);
    const events = engine.ctx.telemetry.list(50, 0).items;
    const stopped = events.find((event) => event.kind === "line.stopped_itself");
    expect(stopped).toMatchObject({ line: LINE, station: "build", data: { kind: "step_failed", code: "tests_failed", reason: "code", count: 3, late: false, kept_on: "sensei" } });
    expect(JSON.stringify(events)).not.toContain("discount");

    await resumeLine(engine, LINE);
    const resumed = engine.ctx.telemetry.list(50, 0).items.find((event) => event.kind === "line.resumed");
    expect(resumed?.data).toMatchObject({ kept_on: "sensei", after: "itself" });
    expect(resumed?.data.stopped_s).toBeGreaterThanOrEqual(0);
  });

  it("names the step by its id when the line has no station for it", async () => {
    const { fake, engine } = await ready();
    fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." });
    await send(fake, engine, 1, 2);
    // The line's record no longer knows the step that fails: someone changed the line on Sensei.
    const record = engine.ctx.data.line(LINE);
    engine.ctx.data.setLine(LINE, { pushed: { ...record.pushed!, stations: record.pushed!.stations.map((one) => (one.id === "build" ? { ...one, step: "made", id: "made" } : one.step === "build" ? { ...one, step: "made" } : one)) } });
    await send(fake, engine, 3);
    expect(stops(engine).at(-1)).toMatchObject({ station: null, step: "build", why: "The step build failed the same way three times (tests_failed)." });
  });
});
