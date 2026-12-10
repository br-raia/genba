/**
 * The pressure table of `docs/stage-3.md`, one test or more for each row.
 * A test's name starts with the row's words, so it is found from the row.
 * The last tests check that this stays so.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { changeLevel, changeRules, considerOffer, declineOffer, planLevel } from "../src/actions/levels.js";
import { sendItem } from "../src/actions/items.js";
import { pauseLine, planLine, resumeLine, turnOn } from "../src/actions/lines.js";
import { judgeLine } from "../src/actions/stops.js";
import type { Engine } from "../src/engine/engine.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import { floor } from "../src/floor/lines.js";
import { standing } from "../src/floor/levels.js";
import { lineDetail, needsYou } from "../src/floor/pages.js";
import { rowOf } from "../src/floor/stops.js";
import { FloorStore } from "../src/floor/store.js";
import type { StationRef } from "../src/lines/compile.js";
import { explain } from "../src/refusal.js";
import type { Run } from "../src/sensei/types.js";
import { settings } from "../src/server/views.js";
import { OFFER_AFTER, RECENT_ITEMS, STOPS_KEPT } from "../src/shared/rules.js";
import { engineFor, fakeWith, shapeLine, startGenba } from "./help.js";
import { BUILD, comeOut, events, fail, level, LINE, pass, paused, policyOnSensei, range, ready, record, send, shown, stateFile, TRIAGE, type Stage } from "./stage3.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const DESIGN = readFileSync(join(HERE, "..", "docs", "stage-3.md"), "utf8");

const SINGLE = /^GET \/v1\/runs\/[^/]+$/;
/** What was changed on Sensei. Usage events are not a change to anything. */
const WRITES = (fake: FakeSensei, from = 0): string[] => fake.seen.slice(from).filter((call) => !call.startsWith("GET ") && call !== "POST /v1/client-events");

/** The same folder and sign-in, opened by another Genba, or by the same one later. */
function another(stage: Stage, options: Parameters<typeof engineFor>[1] = {}): Engine {
  return engineFor(stage.fake, { dir: stage.engine.ctx.dir, home: stage.engine.ctx.home, ...options });
}

async function rounds(engine: Engine, times: number): Promise<void> {
  for (let round = 0; round < times; round++) await engine.watcher.round();
}

/** Lets the fake work on issues with nobody looking: the label, the work, and a yes at Review where it asks. */
function unseen(fake: FakeSensei, issues: number[], approve: boolean): void {
  for (const issue of issues) {
    fake.label("acme/app", issue, "genba");
    fake.advance(200);
    if (!approve) continue;
    const waiting = [...fake.world.runs.values()].find((kept) => kept.kind === "steps" && kept.run.status === "waiting");
    if (waiting) fake.runs.answer(waiting.run.id, "approve", undefined);
    fake.advance(200);
  }
}

async function refusal(work: Promise<unknown>): Promise<{ code: string; sentence: string } | null> {
  try {
    await work;
    return null;
  } catch (thrown) {
    const why = explain(thrown);
    return { code: why.code, sentence: why.sentence };
  }
}

describe("Genba closed for a week", () => {
  it("Genba closed for a week: a line whose three newest items failed the same way meanwhile is stopped when Genba opens, and the floor says it was closed", async () => {
    const stage = await ready();
    await pass(stage, 1);
    stage.engine.close();
    stage.fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." });
    unseen(stage.fake, [1, 2, 3], false);
    stage.fake.advance(7 * 24 * 3600);
    expect(paused(stage.fake)).toBe(false);

    const again = another(stage);
    await again.connect();
    const from = stage.fake.seen.length;
    await rounds(again, 5);
    expect(paused(stage.fake)).toBe(true);
    const line = shown(again);
    expect(line.stopped).toMatchObject({ late: true, station: "build", sentence: "Build failed the same way three times while Genba was closed (tests_failed)." });
    expect(line.sentence).toBe("This line stopped itself: Build failed the same way three times while Genba was closed (tests_failed). Look at the last issue, then resume the line.");
    expect(record(again).stops).toHaveLength(1);
    expect(events(again, "line.stopped_itself")[0].data).toMatchObject({ late: true });
    // The past is read once: one pause, and each of the three items once.
    expect(WRITES(stage.fake, from)).toEqual([expect.stringMatching(/^POST \/v1\/rules\/[^/]+\/pause$/)]);
    const single = stage.fake.seen.slice(from).filter((call) => SINGLE.test(call));
    expect(new Set(single).size).toBe(single.length);

    // Open on, it is not stopped a second time for those three.
    await rounds(again, 5);
    expect(record(again).stops).toHaveLength(1);
  });

  it("Genba closed for a week: failures that Genba saw are not said to have happened while it was closed", async () => {
    const stage = await ready();
    await fail(stage, 1, 2, 3);
    expect(shown(stage.engine).stopped).toMatchObject({ late: false });
    expect(shown(stage.engine).sentence).not.toContain("closed");
  });

  it("Genba closed for a week: an offer is counted from the items that came out meanwhile, and nothing is raised", async () => {
    const stage = await ready({ offer_after: 5 });
    await pass(stage, 1);
    stage.engine.close();
    unseen(stage.fake, range(1, 5), true);
    stage.fake.advance(7 * 24 * 3600);

    const again = another(stage);
    await again.connect();
    await rounds(again, 8);
    expect(level(again)).toMatchObject({ now: "asks", offer: { to: "draft", numbers: { in_a_row: 5, out: 5, corrected: 0 } } });
    expect(policyOnSensei(stage.fake)).toMatchObject({ approve_before_push: true });
  });
});

describe("Two Genbas open on the same folder", () => {
  it("Two Genbas open on the same folder: a stop is recorded once, whichever of them sees the row", async () => {
    const stage = await ready();
    const other = another(stage);
    await other.connect();
    stage.fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." });
    for (const issue of [1, 2, 3]) {
      stage.fake.label("acme/app", issue, "genba");
      stage.fake.advance(200);
      await Promise.all([rounds(stage.engine, 3), rounds(other, 3)]);
    }
    await Promise.all([rounds(stage.engine, 3), rounds(other, 3)]);
    expect(paused(stage.fake)).toBe(true);
    expect(stateFile(stage.engine).lines[LINE].stops).toHaveLength(1);
    expect(events(stage.engine, "line.stopped_itself").length + events(other, "line.stopped_itself").length).toBe(1);
    // Both say the same on the floor.
    expect(shown(stage.engine).stopped?.sentence).toBe(shown(other).stopped?.sentence);
    other.close();
  });

  it("Two Genbas open on the same folder: an offer is made once and answered once", async () => {
    const stage = await ready({ offer_after: 5 });
    const other = another(stage);
    await other.connect();
    for (const issue of range(1, 5)) {
      stage.fake.label("acme/app", issue, "genba");
      stage.fake.advance(200);
      await Promise.all([rounds(stage.engine, 3), rounds(other, 3)]);
      const waiting = stage.engine.ctx.store.allLive().find((item) => item.state === "needs_person")!;
      stage.fake.runs.answer(waiting.id, "approve", undefined);
      stage.fake.advance(200);
      await Promise.all([rounds(stage.engine, 3), rounds(other, 3)]);
    }
    const file = stateFile(stage.engine).lines[LINE];
    expect(file.offers_made).toBe(1);
    expect(file.offer.id).toBe(`${LINE}-o1`);
    expect(events(stage.engine, "level.offered").length + events(other, "level.offered").length).toBe(1);
    expect(level(stage.engine).offer?.id).toBe(level(other).offer?.id);

    // A person says yes in each of them, to the same offer and the same plan.
    const offer = file.offer.id as string;
    const plans = await Promise.all([planLevel(stage.engine, LINE, "draft"), planLevel(other, LINE, "draft")]);
    const answers = await Promise.all([
      refusal(changeLevel(stage.engine, LINE, { to: "draft", digest: plans[0].digest, offer })),
      refusal(changeLevel(other, LINE, { to: "draft", digest: plans[1].digest, offer })),
    ]);
    expect(answers.filter((answer) => answer === null)).toHaveLength(1);
    expect(answers.find((answer) => answer !== null)).toEqual({ code: "offer_answered", sentence: "This offer was answered already, or taken back. Look at the line again." });
    const after = stateFile(stage.engine).lines[LINE];
    expect(after.offer).toBeNull();
    expect(after.levels.filter((change: { by: string }) => change.by === "offer")).toHaveLength(1);
    expect(after.level).toBe("draft");
    other.close();
  });
});

describe("Sensei unreachable, or answering 429 or 500, in the middle of pausing", () => {
  it.each([
    ["unreachable", 0],
    ["answering 429", 429],
    ["answering 500", 500],
  ])("Sensei unreachable, or answering 429 or 500, in the middle of pausing (%s): nothing is written down, the floor says so, Genba asks once a round, and the stop is made once Sensei takes it", async (_what, status) => {
    let unreachable = false;
    const fake = fakeWith({}, 12);
    const pause = /\/v1\/rules\/[^/]+\/pause$/;
    const stage = await ready({
      use: fake,
      engine: {
        fetch: async (url, init) => {
          if (unreachable && pause.test(new URL(url).pathname)) {
            fake.seen.push(`POST ${new URL(url).pathname}`);
            throw new TypeError("fetch failed");
          }
          return fake.fetch(url, init);
        },
      },
    });
    await fail(stage, 1, 2);
    if (status === 0) unreachable = true;
    else fake.failing = { times: 1000, status, only: /^POST \/v1\/rules\/[^/]+\/pause$/ };

    await fail(stage, 3);
    expect(paused(fake)).toBe(false);
    expect(record(stage.engine).paused).toBeNull();
    expect(record(stage.engine).stops ?? []).toEqual([]);
    expect(events(stage.engine, "line.stopped_itself")).toEqual([]);
    const line = shown(stage.engine);
    expect(line.stopping).toBe(true);
    expect(line.sentence).toBe("Genba is stopping this line, but Sensei has not taken the pause yet. Genba asks again shortly.");

    // It asks again each round, once, for as long as Sensei refuses.
    const from = fake.seen.length;
    await rounds(stage.engine, 6);
    expect(fake.seen.slice(from).filter((call) => pause.test(call))).toHaveLength(6);
    expect(record(stage.engine).stops ?? []).toEqual([]);

    // Sensei is back.
    unreachable = false;
    fake.failing = null;
    await rounds(stage.engine, 1);
    expect(paused(fake)).toBe(true);
    expect(record(stage.engine).stops).toHaveLength(1);
    expect(record(stage.engine).paused).toMatchObject({ by: "itself" });
    expect(shown(stage.engine)).toMatchObject({ stopping: false, state: "stopped" });
    expect(events(stage.engine, "line.stopped_itself")).toHaveLength(1);
    const then = fake.seen.length;
    await rounds(stage.engine, 4);
    expect(fake.seen.slice(then).filter((call) => pause.test(call))).toEqual([]);
  });

  it("Sensei unreachable, or answering 429 or 500, in the middle of pausing: a person who resumes the line meanwhile is not overruled", async () => {
    const stage = await ready();
    await fail(stage, 1, 2);
    stage.fake.failing = { times: 1000, status: 500, only: /^POST \/v1\/rules\/[^/]+\/pause$/ };
    await fail(stage, 3);
    expect(shown(stage.engine).stopping).toBe(true);
    // The person looks, and starts the line again: what failed before does not count again.
    await resumeLine(stage.engine, LINE);
    stage.fake.failing = null;
    await rounds(stage.engine, 4);
    expect(paused(stage.fake)).toBe(false);
    expect(shown(stage.engine)).toMatchObject({ stopping: false });
    expect(record(stage.engine).stops ?? []).toEqual([]);
  });
});

describe("The line changed on Sensei by someone else", () => {
  it("The line changed on Sensei by someone else: resumed there, Genba drops its note and counts from the newest item", async () => {
    const stage = await ready();
    await fail(stage, 1, 2, 3);
    expect(record(stage.engine).paused).toMatchObject({ by: "itself" });
    stage.fake.rules.resume(stage.fake.rules.list()[0].id);
    stage.fake.advance(30);
    await rounds(stage.engine, 6);
    expect(record(stage.engine).paused).toBeNull();
    expect(shown(stage.engine).state).not.toBe("stopped");
    expect(paused(stage.fake)).toBe(false);
    expect(record(stage.engine).stops).toHaveLength(1);

    await fail(stage, 4, 5);
    expect(paused(stage.fake)).toBe(false);
    await fail(stage, 6);
    expect(paused(stage.fake)).toBe(true);
    expect(record(stage.engine).stops?.at(-1)?.items.map((item) => item.ref)).toEqual(["#6", "#5", "#4"]);
  });

  it("The line changed on Sensei by someone else: paused there, Genba does not stop it again", async () => {
    const stage = await ready();
    await fail(stage, 1, 2);
    stage.fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." }, 3);
    stage.fake.label("acme/app", 3, "genba");
    stage.fake.rules.pause(stage.fake.rules.list()[0].id);
    const from = stage.fake.seen.length;
    await pass(stage);
    await rounds(stage.engine, 4);
    expect(stage.engine.ctx.store.all().filter((item) => item.state === "failed")).toHaveLength(3);
    expect(record(stage.engine).stops ?? []).toEqual([]);
    expect(WRITES(stage.fake, from)).toEqual([]);
    expect(shown(stage.engine).paused).not.toBeNull();
    expect(shown(stage.engine).stopped ?? null).toBeNull();
  });

  it("The line changed on Sensei by someone else: its rule gone, there is nothing to pause, and the line says part of it is gone from Sensei", async () => {
    const stage = await ready();
    await fail(stage, 1, 2);
    stage.fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." }, 3);
    stage.fake.label("acme/app", 3, "genba");
    stage.fake.rules.remove(stage.fake.rules.list()[0].id);
    const from = stage.fake.seen.length;
    await pass(stage);
    await rounds(stage.engine, 6);
    expect(stage.engine.ctx.store.all().filter((item) => item.state === "failed")).toHaveLength(3);
    // At most one pause is tried, when the rule went after Genba last read the list. It is not asked again.
    expect(WRITES(stage.fake, from).length).toBeLessThanOrEqual(1);
    expect(record(stage.engine).stops ?? []).toEqual([]);
    expect(record(stage.engine).paused).toBeNull();
    const then = stage.fake.seen.length;
    await rounds(stage.engine, 6);
    expect(WRITES(stage.fake, then)).toEqual([]);
    const line = shown(stage.engine);
    expect(line.stopping).toBe(false);
    expect(line.sync).toMatchObject({ state: "missing_on_sensei", sentence: "Part of this line is gone from Sensei. Turn it on again to put it back." });
  });

  it("The line changed on Sensei by someone else: its rule gone and Genba has read so, no pause is tried at all", async () => {
    const stage = await ready();
    await fail(stage, 1, 2);
    stage.fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." }, 3);
    stage.fake.label("acme/app", 3, "genba");
    stage.fake.rules.remove(stage.fake.rules.list()[0].id);
    // Genba reads the lists while the third item is still at work.
    await rounds(stage.engine, 4);
    expect(shown(stage.engine).sync.state).toBe("missing_on_sensei");
    const from = stage.fake.seen.length;
    await pass(stage);
    await rounds(stage.engine, 4);
    expect(stage.engine.ctx.store.all().filter((item) => item.state === "failed")).toHaveLength(3);
    expect(WRITES(stage.fake, from)).toEqual([]);
    expect(record(stage.engine).stops ?? []).toEqual([]);
  });

  it("The line changed on Sensei by someone else: its rule gone since Genba last read, the one pause Sensei refuses is not asked again", async () => {
    const stage = await ready();
    await fail(stage, 1, 2);
    stage.fake.failing = { times: 1000, status: 500, only: /^POST \/v1\/rules\/[^/]+\/pause$/ };
    await fail(stage, 3);
    expect(shown(stage.engine).stopping).toBe(true);
    stage.fake.failing = null;
    // The rule goes, and Genba decides before it has read the lists again.
    stage.fake.rules.remove(stage.fake.rules.list()[0].id);
    const from = stage.fake.seen.length;
    await judgeLine(stage.engine, LINE);
    expect(WRITES(stage.fake, from)).toEqual([expect.stringMatching(/\/pause$/)]);
    expect(record(stage.engine).stops ?? []).toEqual([]);
    expect(record(stage.engine).paused).toBeNull();
    await rounds(stage.engine, 6);
    expect(WRITES(stage.fake, from)).toHaveLength(1);
    expect(shown(stage.engine)).toMatchObject({ stopping: false, sync: { state: "missing_on_sensei" } });
  });

  it("The line changed on Sensei by someone else: resumed there after a person paused it here, only items made after that count", async () => {
    const stage = await ready();
    await fail(stage, 1, 2);
    await pauseLine(stage.engine, LINE);
    stage.fake.rules.resume(stage.fake.rules.list()[0].id);
    stage.fake.advance(60);
    await rounds(stage.engine, 6);
    expect(record(stage.engine).paused).toBeNull();
    // One more failure makes three in a row in all, but only one since the line runs again.
    await fail(stage, 3);
    expect(paused(stage.fake)).toBe(false);
    expect(record(stage.engine).stops ?? []).toEqual([]);
    await fail(stage, 4, 5);
    expect(paused(stage.fake)).toBe(true);
    expect(record(stage.engine).stops?.[0].items.map((item) => item.ref)).toEqual(["#5", "#4", "#3"]);
  });

  it("The line changed on Sensei by someone else: a step Genba has no station for is named by its id", async () => {
    const stage = await ready();
    await fail(stage, 1, 2);
    const kept = record(stage.engine);
    stage.engine.ctx.data.setLine(LINE, { pushed: { ...kept.pushed!, stations: kept.pushed!.stations.map((one) => (one.step === "build" ? { ...one, id: "made", step: "made" } : one)) } });
    await fail(stage, 3);
    expect(record(stage.engine).stops?.at(-1)).toMatchObject({ station: null, step: "build", why: "The step build failed the same way three times (tests_failed)." });
  });
});

const STATIONS: StationRef[] = [
  { id: "triage", name: "Triage", kind: "agent", step: "triage" },
  { id: "build", name: "Build", kind: "repo", step: "build" },
];

/** A finished run as Sensei's list gives it. */
function listed(n: number, status: "verified" | "failed"): Run {
  const at = new Date(Date.UTC(2026, 10, 1) + n * 60_000).toISOString();
  return {
    id: `run-${String(n).padStart(6, "0")}`,
    object: "run",
    agent: "genba-a-line",
    status,
    waiting_for: null,
    created_at: at,
    started_at: at,
    finished_at: new Date(Date.parse(at) + 30_000).toISOString(),
    input: { issue: { number: n, title: `Issue ${n}` } },
    usage: { usd: 0.5, seconds: 20 },
    policy: {},
    result: {
      kind: "steps",
      steps: [
        { id: "triage", status: "done", output: { passes: true } },
        { id: "build", status: status === "failed" ? "failed" : "verified" },
      ],
    },
    error: status === "failed" ? "step_failed: build" : null,
  } as unknown as Run;
}

describe("A line with thousands of items", () => {
  it("A line with thousands of items: a stop and an offer look at the last 60 at most, whatever the line has made", () => {
    const store = new FloorStore();
    for (let n = 0; n < 5000; n++) store.take("a-line", listed(n, n % 7 === 0 ? "failed" : "verified"), STATIONS, "2026-11-01T00:00:00Z");
    const recent = store.recent("a-line");
    expect(recent.length).toBe(RECENT_ITEMS);
    expect(recent[0].id).toBe("run-004999");
    // Newest first, so the three a stop looks at are the first three.
    expect(recent.map((item) => item.id)).toEqual([...recent.map((item) => item.id)].sort().reverse());
    const began = performance.now();
    for (let times = 0; times < 1000; times++) rowOf(recent, "", undefined);
    expect(performance.now() - began).toBeLessThan(500);
    expect(OFFER_AFTER).toBeLessThanOrEqual(RECENT_ITEMS);
  });

  it("A line with thousands of items: the calls of a round do not grow with the items, and deciding asks Sensei for nothing", async () => {
    const stage = await ready({ issues: 1500, line: { limits: { at_once: 20 } } });
    const { fake, engine } = stage;
    fake.script(TRIAGE, { end: "send_back", why: "Not clear." });
    for (let issue = 1; issue <= 1500; issue++) {
      fake.label("acme/app", issue, "genba");
      fake.advance(40);
      // Genba looks now and then, as it would over days.
      if (issue % 150 === 0) await rounds(engine, 2);
    }
    fake.advance(400);
    await rounds(engine, 20);
    expect(fake.world.order.length).toBeGreaterThanOrEqual(1500);
    expect(engine.ctx.store.recent(LINE).length).toBeLessThanOrEqual(RECENT_ITEMS);

    // Ten quiet rounds cost what they cost in Stage 1 with forty items: the list each time, the rules every other time, the four other lists once.
    // The fake keeps its last few thousand calls, so the count starts from none.
    fake.seen.length = 0;
    await rounds(engine, 10);
    const quiet = [...fake.seen];
    expect(quiet.filter((call) => call === "GET /v1/runs")).toHaveLength(10);
    expect(quiet.filter((call) => SINGLE.test(call))).toEqual([]);
    expect(quiet.length).toBeLessThanOrEqual(10 + 5 + 2 * 4);

    // Deciding a stop and an offer, a hundred times over: nothing is asked.
    const asked = fake.seen.length;
    for (let times = 0; times < 100; times++) {
      await judgeLine(engine, LINE);
      considerOffer(engine, LINE);
    }
    expect(fake.seen.length).toBe(asked);

    // Three more fail the same way: one pause, and no more single reads than Stage 1 allows a round.
    fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." });
    for (const issue of [1, 2, 3]) {
      fake.issue("acme/app", { number: 2000 + issue, title: `Late issue ${issue}`, body: "It is wrong.", labels: ["bug"] });
      fake.script(TRIAGE, {}, 2000 + issue);
      fake.label("acme/app", 2000 + issue, "genba");
      fake.advance(200);
      const from = fake.seen.length;
      await engine.watcher.round();
      expect(fake.seen.slice(from).filter((call) => SINGLE.test(call)).length).toBeLessThanOrEqual(4);
      await rounds(engine, 2);
    }
    expect(paused(fake)).toBe(true);
    expect(fake.seen.slice(asked).filter((call) => /\/pause$/.test(call))).toHaveLength(1);
    expect(record(engine).stops?.at(-1)?.items.map((item) => item.ref)).toEqual(["#2003", "#2002", "#2001"]);
  }, 120_000);

  it("A line with thousands of items: with hundreds of lines a quiet round asks no more, and a line is looked at only when one of its items finished", async () => {
    const fake = fakeWith({}, 6);
    const judged: string[] = [];
    const considered: string[] = [];
    const engine: Engine = engineFor(fake, {
      watch: {
        judge: (id) => (judged.push(id), judgeLine(engine, id)),
        offer: (id) => (considered.push(id), considerOffer(engine, id)),
      },
    });
    await engine.connect();
    // Sensei allows a project 20 rules, so hundreds of lines are lines a person starts by hand.
    const LINES = 300;
    const idOf = (n: number): string => `line-${String(n).padStart(3, "0")}`;
    for (let n = 0; n < LINES; n++) {
      engine.ctx.folder.write(idOf(n), shapeLine({ name: `Line ${n}`, starts_when: { by_hand: true } }).text);
      await turnOn(engine, idOf(n), (await planLine(engine, idOf(n))).digest);
    }
    expect(engine.ctx.lines().filter((line) => line.record.on)).toHaveLength(LINES);
    await rounds(engine, 6);
    expect(floor(engine.ctx, { cursor: 0, limit: 50 })).toMatchObject({ total: LINES, counts: { all: LINES } });

    // While Genba reads each line's older items for the first time, one line a round, a round asks for two lists of runs and no more.
    fake.seen.length = 0;
    await rounds(engine, 10);
    expect(fake.seen.filter((call) => call === "GET /v1/runs").length).toBeLessThanOrEqual(20);
    expect(fake.seen.length).toBeLessThanOrEqual(20 + 5 + 2 * 4);
    await rounds(engine, LINES);
    // Each line was looked at once, when its past was first read, and that asked Sensei for nothing more.
    expect(judged.length).toBe(new Set(judged).size);
    expect(judged.length).toBeLessThanOrEqual(LINES);
    judged.length = 0;

    // After that a quiet round costs what it costs with one line, and no line is looked at.
    fake.seen.length = 0;
    await rounds(engine, 10);
    const quiet = [...fake.seen];
    expect(quiet.filter((call) => call === "GET /v1/runs")).toHaveLength(10);
    expect(quiet.filter((call) => /^GET \/v1\/runs\/.+/.test(call))).toEqual([]);
    expect(quiet.length).toBeLessThanOrEqual(10 + 5 + 2 * 4);
    expect(judged).toEqual([]);

    // One line's items fail. Only that line is looked at, and only it is stopped.
    considered.length = 0;
    fake.script(`genba-${idOf(7)}--build`, { end: "fail", code: "tests_failed", why: "It broke." });
    for (const issue of [1, 2, 3]) {
      await sendItem(engine, idOf(7), issue);
      fake.advance(200);
      await rounds(engine, 3);
    }
    expect(new Set(judged)).toEqual(new Set([idOf(7)]));
    expect(new Set(considered)).toEqual(new Set([idOf(7)]));
    expect(engine.ctx.data.line(idOf(7)).paused).toMatchObject({ by: "itself" });
    expect(engine.ctx.lines().filter((line) => line.record.paused)).toHaveLength(1);
    engine.close();
  }, 120_000);

  it("A line with thousands of items: the stops and the changes of level that are kept do not grow without end", async () => {
    const stage = await ready();
    const { data } = stage.engine.ctx;
    for (let n = 0; n < 200; n++) {
      data.changeLine(LINE, (kept) => ({
        stops: [...(kept.stops ?? []), { at: `2026-12-04T10:00:${String(n % 60).padStart(2, "0")}Z`, station: "build", step: "build", kind: "step_failed", code: "tests_failed", reason: "code", count: 3, items: [{ id: `r${n}`, ref: `#${n}` }], late: false, why: "Build failed." }],
        levels: [...(kept.levels ?? []), { at: "2026-12-04T10:00:00Z", from: "asks", to: "proposes", by: "person", numbers: null }],
      }));
    }
    expect(record(stage.engine).stops).toHaveLength(STOPS_KEPT);
    expect(record(stage.engine).stops?.at(-1)?.items[0].id).toBe("r199");
    expect(record(stage.engine).levels).toHaveLength(50);
    expect(lineDetail(stage.engine.ctx, stage.engine.ctx.line(LINE)!).stops.length).toBeLessThanOrEqual(STOPS_KEPT);
  });
});

describe("The clock moved", () => {
  /** A Genba whose machine's clock is off by so much from Sensei's. */
  async function offBy(ms: { value: number }, options: Parameters<typeof ready>[0] = {}): Promise<Stage> {
    const fake = fakeWith({}, 40);
    return ready({ ...options, use: fake, engine: { now: () => new Date(fake.world.clock.now + ms.value) } });
  }

  it.each([
    ["a day ahead", 24 * 3600_000],
    ["a day behind", -24 * 3600_000],
  ])("The clock moved (%s): which items are new after a resume is told by Sensei's clock, so three new failures stop the line again and two do not", async (_what, off) => {
    const ms = { value: 0 };
    const stage = await offBy(ms);
    await fail(stage, 1, 2, 3);
    expect(paused(stage.fake)).toBe(true);
    ms.value = off;
    await resumeLine(stage.engine, LINE);
    // The note is the time Sensei made the newest item at, not what this machine says the time is.
    expect(record(stage.engine).failures_after).toBe(stage.engine.ctx.store.newest(LINE));
    await rounds(stage.engine, 4);
    expect(paused(stage.fake)).toBe(false);
    await fail(stage, 4, 5);
    expect(paused(stage.fake)).toBe(false);
    await fail(stage, 6);
    expect(paused(stage.fake)).toBe(true);
    expect(record(stage.engine).stops).toHaveLength(2);
  });

  it("The clock moved: put back a day while an offer waits and a line is stopped, how long each waited is never below zero", async () => {
    const ms = { value: 0 };
    const stage = await offBy(ms, { offer_after: 5 });
    await comeOut(stage, ...range(1, 5));
    const offer = level(stage.engine).offer!;
    ms.value = -24 * 3600_000;
    await declineOffer(stage.engine, LINE, { offer: offer.id });
    expect(events(stage.engine, "level.declined")[0].data.waited_s).toBe(0);

    ms.value = 0;
    await fail(stage, 6, 7, 8);
    expect(paused(stage.fake)).toBe(true);
    ms.value = -24 * 3600_000;
    await resumeLine(stage.engine, LINE);
    expect(events(stage.engine, "line.resumed")[0].data.stopped_s).toBe(0);
  });

  it("The clock moved: an offer counts only items Sensei made after the line reached its level, whatever this machine's clock says", async () => {
    const ms = { value: 7 * 24 * 3600_000 };
    const stage = await offBy(ms, { offer_after: 5 });
    await comeOut(stage, ...range(1, 5));
    expect(level(stage.engine).offer).toMatchObject({ numbers: { in_a_row: 5 } });
    await declineOffer(stage.engine, LINE, { offer: level(stage.engine).offer!.id });
    // After a no the count starts at the newest item, by Sensei's clock: four more are not enough, five are.
    await comeOut(stage, ...range(6, 9));
    expect(level(stage.engine).offer).toBeNull();
    await comeOut(stage, 10);
    expect(level(stage.engine).offer).toMatchObject({ id: `${LINE}-o2` });
  });

  it.each([
    ["put back an hour", -3600_000],
    ["put ahead an hour", 3600_000],
  ])("The clock moved (%s) after a pause: a resume made on Sensei is seen at the next reading of the rules, with no wait", async (_what, off) => {
    const ms = { value: 0 };
    const stage = await offBy(ms);
    await pauseLine(stage.engine, LINE);
    expect(record(stage.engine).paused).toMatchObject({ by: "person" });
    ms.value = off;
    stage.fake.rules.resume(stage.fake.rules.list()[0].id);
    // No time passes on Sensei, and this machine's clock is wrong: only the order of what was read counts.
    await rounds(stage.engine, 2);
    expect(record(stage.engine).paused).toBeNull();
    expect(shown(stage.engine).state).not.toBe("stopped");
  });

  it("The clock moved: a list of rules that was on its way when the line was paused is older than the pause, so it does not undo it", async () => {
    const fake = fakeWith({}, 40);
    const held: { engine?: Engine } = {};
    let slow = false;
    // The answer to one reading of the rules is held back, and the line is paused before it arrives.
    const fetch: typeof fake.fetch = async (url, init) => {
      const answer = await fake.fetch(url, init);
      if (slow && new URL(url).pathname === "/v1/rules" && (init?.method ?? "GET") === "GET") {
        slow = false;
        await pauseLine(held.engine!, LINE);
      }
      return answer;
    };
    const stage = await ready({ use: fake, engine: { fetch, now: () => new Date(fake.world.clock.now + 24 * 3600_000) } });
    const engine = (held.engine = stage.engine);
    await rounds(engine, 2);
    slow = true;
    await rounds(engine, 2);
    expect(slow).toBe(false);
    expect(paused(fake)).toBe(true);
    expect(record(engine).paused).toMatchObject({ by: "person" });
    // The next list is newer than the pause, and agrees with it.
    await rounds(engine, 4);
    expect(record(engine).paused).toMatchObject({ by: "person" });
    expect(shown(engine).state).toBe("stopped");
  });
});

/** The data file as Stage 1 wrote it: no stops, no levels, no rules, and this machine's time as the note. */
function asStageOne(engine: Engine, failuresAfter: string | null): void {
  const file = stateFile(engine);
  const line = file.lines[LINE];
  const old = { version: 1, lines: { [LINE]: { pushed: line.pushed, on: line.on, paused: line.paused, failures_after: failuresAfter } }, tries: file.tries };
  writeFileSync(join(engine.ctx.data.dir, "state.json"), JSON.stringify(old, null, 2));
}

describe("A data file from Stage 1 that has none of the new fields", () => {
  it("A data file from Stage 1 that has none of the new fields: it loads, every page reads, and the rules run with their defaults", async () => {
    const stage = await ready();
    await pass(stage, 1);
    stage.engine.close();
    asStageOne(stage.engine, "2026-12-04T10:00:00.000Z");

    const again = another(stage);
    await again.connect();
    await rounds(again, 3);
    expect(record(again)).toMatchObject({ on: true, paused: null });
    expect(record(again).stops).toBeUndefined();
    expect(again.ctx.data.rules()).toEqual({ offer_after: OFFER_AFTER });
    expect(again.ctx.data.newer).toBe(false);
    // The pages read without the new fields.
    const line = shown(again);
    expect(line).toMatchObject({ state: "quiet", stopped: null, stopping: false, offer: null });
    const detail = lineDetail(again.ctx, again.ctx.line(LINE)!);
    expect(detail.stops).toEqual([]);
    expect(detail.level).toMatchObject({ now: "asks", toward: { next: "draft", in_a_row: 0, needed: OFFER_AFTER }, offer: null, history: [] });
    expect(needsYou(again.ctx, 50, 0).items).toEqual([]);
    expect(floor(again.ctx, { cursor: 0, limit: 50 }).items).toHaveLength(1);
    expect(settings(again.ctx, "http://127.0.0.1:1").rules.offer.after).toBe(OFFER_AFTER);

    // And the new rules work on it: three failures stop it, and the stop is written into the old file.
    await fail({ fake: stage.fake, engine: again }, 1, 2, 3);
    expect(paused(stage.fake)).toBe(true);
    expect(stateFile(again).lines[LINE].stops).toHaveLength(1);
    expect(stateFile(again).version).toBe(1);
  });

  it("A data file from Stage 1 that has none of the new fields: failures_after is read as before, so only items after it count", async () => {
    const stage = await ready();
    await fail(stage, 1, 2);
    const note = new Date(stage.fake.world.clock.now + 1000).toISOString();
    stage.engine.close();
    asStageOne(stage.engine, note);
    stage.fake.advance(60);

    const again = another(stage);
    await again.connect();
    const next = { fake: stage.fake, engine: again };
    await rounds(again, 3);
    // One more failure makes three in all, but only one after the note.
    await fail(next, 3);
    expect(paused(stage.fake)).toBe(false);
    await fail(next, 4, 5);
    expect(paused(stage.fake)).toBe(true);
    expect(record(again).stops?.[0].items.map((item) => item.ref)).toEqual(["#5", "#4", "#3"]);
  });

  it("A data file from Stage 1 that has none of the new fields: an offer is counted and can be accepted", async () => {
    const stage = await ready();
    await pass(stage, 1);
    stage.engine.close();
    asStageOne(stage.engine, null);
    const again = another(stage);
    await again.connect();
    const next = { fake: stage.fake, engine: again };
    changeRules(again, { offer_after: 5 });
    await comeOut(next, ...range(1, 5));
    const offer = level(again).offer!;
    expect(offer).toMatchObject({ from: "asks", to: "draft" });
    await changeLevel(again, LINE, { to: "draft", digest: (await planLevel(again, LINE, "draft")).digest, offer: offer.id });
    expect(stateFile(again).lines[LINE]).toMatchObject({ level: "draft", offer: null });
    expect(stateFile(again).rules).toEqual({ offer_after: 5 });
  });
});

describe("A data file written by a newer Genba", () => {
  it("A data file written by a newer Genba: what this one does not know is kept as it is and written back, and Settings says so", async () => {
    const stage = await ready({ offer_after: 5 });
    await pass(stage, 1);
    stage.engine.close();
    const file = stateFile(stage.engine);
    file.version = 7;
    file.teams = { payments: ["dana", "eli"] };
    file.rules = { ...file.rules, merge_after: 40 };
    file.lines[LINE].owner = "dana";
    file.lines[LINE].stops = [{ at: "2026-12-01T10:00:00.000Z", station: "build", step: "build", kind: "step_failed", code: "x", reason: "code", count: 3, items: [{ id: "old-1", ref: "#901" }], late: false, why: "Build failed the same way three times (x).", reverted: 2 }];
    file.lines[LINE].level = "merges";
    writeFileSync(join(stage.engine.ctx.data.dir, "state.json"), JSON.stringify(file, null, 2));

    const again = another(stage);
    await again.connect();
    const next = { fake: stage.fake, engine: again };
    await rounds(again, 3);
    expect(again.ctx.data.newer).toBe(true);
    const said = settings(again.ctx, "http://127.0.0.1:1");
    expect(said.data).toMatchObject({ newer: true, sentence: "These notes were written by a newer Genba. This one keeps what it does not know as it is. Update Genba to see all of it." });
    // A level this Genba does not know is not shown as one: the page goes by what the line's file says.
    expect(level(again).now).toBe("asks");
    expect(() => floor(again.ctx, { cursor: 0, limit: 50 })).not.toThrow();
    expect(() => needsYou(again.ctx, 50, 0)).not.toThrow();
    expect(lineDetail(again.ctx, again.ctx.line(LINE)!).stops).toHaveLength(1);

    // This Genba changes the file: a stop, an offer answered, a rule's number.
    await fail(next, 1, 2, 3);
    await resumeLine(again, LINE);
    changeRules(again, { offer_after: 6 });
    const after = stateFile(again);
    expect(after.version).toBe(7);
    expect(after.teams).toEqual({ payments: ["dana", "eli"] });
    expect(after.rules).toEqual({ offer_after: 6, merge_after: 40 });
    expect(after.lines[LINE].owner).toBe("dana");
    expect(after.lines[LINE].stops).toHaveLength(2);
    expect(after.lines[LINE].stops[0].reverted).toBe(2);
  });
});

describe("A failure whose reason is missing", () => {
  it("A failure whose reason is missing: on all three, the station and the kind decide, and the sentence says Sensei gave no reason", async () => {
    const stage = await ready();
    stage.fake.script(BUILD, { end: "fail", why: "" });
    for (const issue of [1, 2, 3]) await send(stage, issue);
    expect(paused(stage.fake)).toBe(true);
    expect(record(stage.engine).stops?.[0]).toMatchObject({ reason: "none", code: null, kind: "step_failed", station: "build", why: "Build failed three times, and Sensei gave no reason." });
    expect(shown(stage.engine).sentence).toBe("This line stopped itself: Build failed three times, and Sensei gave no reason. Look at the last issue, then resume the line.");
    const told = events(stage.engine, "line.stopped_itself")[0].data;
    expect(told).toMatchObject({ reason: "none", kind: "step_failed", count: 3 });
    expect(told.code ?? null).toBeNull();
  });

  it("A failure whose reason is missing: on one of three only, it is not the same failure as one with a reason", async () => {
    const stage = await ready();
    stage.fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." }, 1);
    stage.fake.script(BUILD, { end: "fail", why: "" }, 2);
    stage.fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." }, 3);
    for (const issue of [1, 2, 3]) await send(stage, issue);
    expect(paused(stage.fake)).toBe(false);
    expect(record(stage.engine).stops ?? []).toEqual([]);
  });

  it("A failure whose reason is missing: when Sensei leaves the error out of the item and of the step, nothing breaks and the three still count as the same", async () => {
    const stage = await ready({
      change: (run) => {
        if (run.status === "failed") delete run.error;
      },
    });
    stage.fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." });
    for (const issue of [1, 2, 3]) await send(stage, issue);
    expect(stage.engine.ctx.store.all().filter((item) => item.state === "failed")).toHaveLength(3);
    expect(paused(stage.fake)).toBe(true);
    expect(record(stage.engine).stops?.[0]).toMatchObject({ reason: "none", code: null, count: 3 });
    expect(record(stage.engine).stops?.[0].why).toMatch(/failed three times, and Sensei gave no reason\.$/);
  });
});

describe("A person starting the line again at the moment Genba decides to stop it", () => {
  /** What Sensei has and what Genba wrote down must say the same. */
  function agree(stage: Stage): void {
    const note = record(stage.engine).paused;
    expect(note !== null, `Sensei paused: ${paused(stage.fake)}, Genba's note: ${JSON.stringify(note)}`).toBe(paused(stage.fake));
  }

  /** Three items failed the same way and were read, and Genba has not stopped the line yet: Sensei refused the pause so far. */
  async function aboutToStop(): Promise<Stage> {
    const stage = await ready();
    await fail(stage, 1, 2);
    stage.fake.failing = { times: 1000, status: 500, only: /^POST \/v1\/rules\/[^/]+\/pause$/ };
    await fail(stage, 3);
    expect(shown(stage.engine).stopping).toBe(true);
    stage.fake.failing = null;
    return stage;
  }

  it("A person starting the line again at the moment Genba decides to stop it: the stop first, then the resume, and the line runs with its stop kept", async () => {
    const stage = await aboutToStop();
    const { engine, fake } = stage;
    await Promise.all([judgeLine(engine, LINE), resumeLine(engine, LINE)]);
    agree(stage);
    expect(paused(fake)).toBe(false);
    expect(record(engine).stops).toHaveLength(1);
    expect(events(engine, "line.resumed")[0].data).toMatchObject({ after: "itself" });
    // Open on: the same three items do not stop it a second time.
    await rounds(engine, 5);
    agree(stage);
    expect(paused(fake)).toBe(false);
    expect(record(engine).stops).toHaveLength(1);
    expect(shown(engine).stopping).toBe(false);
  });

  it("A person starting the line again at the moment Genba decides to stop it: the resume first, then the stop finds nothing new to stop for", async () => {
    const stage = await aboutToStop();
    const { engine, fake } = stage;
    await Promise.all([resumeLine(engine, LINE), judgeLine(engine, LINE)]);
    agree(stage);
    expect(paused(fake)).toBe(false);
    expect(record(engine).stops ?? []).toEqual([]);
    await rounds(engine, 5);
    agree(stage);
    expect(paused(fake)).toBe(false);
    expect(shown(engine).stopping).toBe(false);
  });

  it("A person starting the line again at the moment Genba decides to stop it: many of both at once never leave Sensei and Genba saying different things", async () => {
    const stage = await ready();
    const { engine } = stage;
    await fail(stage, 1, 2, 3);
    const all: Promise<unknown>[] = [];
    for (let n = 0; n < 10; n++) {
      all.push(judgeLine(engine, LINE), resumeLine(engine, LINE));
    }
    await Promise.all(all);
    agree(stage);
    expect(record(engine).stops).toHaveLength(1);
    await rounds(engine, 5);
    agree(stage);
  });
});

describe("The same offer shown twice", () => {
  it("The same offer shown twice: looking again, on any page and any number of times, makes no second offer and records no second event", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 5));
    const first = level(engine).offer!;
    const file = JSON.stringify(stateFile(engine));
    for (let times = 0; times < 20; times++) {
      considerOffer(engine, LINE);
      floor(engine.ctx, { cursor: 0, limit: 50 });
      needsYou(engine.ctx, 50, 0);
      lineDetail(engine.ctx, engine.ctx.line(LINE)!);
      await engine.watcher.round();
    }
    engine.watcher.reconsider();
    expect(level(engine).offer).toEqual(first);
    expect(JSON.stringify(stateFile(engine))).toBe(file);
    expect(events(engine, "level.offered")).toHaveLength(1);
    expect(needsYou(engine.ctx, 50, 0).items.filter((need) => need.kind === "offer")).toHaveLength(1);
    expect(record(engine).offers_made).toBe(1);
  });

  it("The same offer shown twice: more items coming out, and Genba opened again, keep the one offer with its id", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, ...range(1, 5));
    const first = level(stage.engine).offer!;
    await comeOut(stage, 6, 7);
    expect(level(stage.engine).offer?.id).toBe(first.id);
    stage.engine.close();
    const again = another(stage);
    await again.connect();
    await rounds(again, 6);
    expect(level(again).offer?.id).toBe(first.id);
    expect(record(again).offers_made).toBe(1);
    // The usage events are kept across a restart: still the one.
    expect(events(again, "level.offered")).toHaveLength(1);
    expect(standing(again.ctx, again.ctx.line(LINE)!).numbers.in_a_row).toBe(7);
  });
});

describe("An offer accepted in two tabs", () => {
  it("An offer accepted in two tabs: the second yes is refused in one sentence, and the line is raised once", async () => {
    const fake = fakeWith({}, 40);
    const genba = await startGenba(fake);
    const stage = { fake, engine: genba.engine };
    genba.engine.ctx.folder.write(LINE, shapeLine({ limits: { at_once: 5 } }).text);
    await turnOn(genba.engine, LINE, (await planLine(genba.engine, LINE)).digest);
    changeRules(genba.engine, { offer_after: 5 });
    await comeOut(stage, ...range(1, 5));
    const offer = level(genba.engine).offer!;

    // Each tab has the dialog open, with the same plan.
    const plans = await Promise.all([genba.api("GET", `/api/lines/${LINE}/level/plan?to=draft`), genba.api("GET", `/api/lines/${LINE}/level/plan?to=draft`)]);
    expect(plans[0].json.digest).toBe(plans[1].json.digest);
    const pushes = fake.seen.length;
    const answers = await Promise.all(plans.map((plan) => genba.api("POST", `/api/lines/${LINE}/level`, { to: "draft", digest: plan.json.digest, offer: offer.id })));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
    const refused = answers.find((answer) => answer.status === 409)!;
    expect(refused.json.error).toEqual({ code: "offer_answered", sentence: "This offer was answered already, or taken back. Look at the line again." });
    expect(level(genba.engine)).toMatchObject({ now: "draft", offer: null });
    expect(record(genba.engine).levels?.filter((change) => change.by === "offer")).toHaveLength(1);
    expect(events(genba.engine, "level.accepted")).toHaveLength(1);
    // Sensei was written to for one change, not two.
    const saved = fake.seen.slice(pushes).filter((call) => /^(PUT|POST|PATCH) \/v1\/agents/.test(call));
    expect(new Set(saved).size).toBe(saved.length);

    // A third tab, later, with the old dialog still open.
    const late = await genba.api("POST", `/api/lines/${LINE}/level`, { to: "draft", digest: plans[0].json.digest, offer: offer.id });
    expect(late.status).toBe(409);
    expect(late.json.error).toMatchObject({ code: "offer_answered" });
    expect(late.json.error.sentence).not.toContain("\n");
    await genba.close();
  });

  it("An offer accepted in two tabs: a yes in one and a no in the other, and only one of them counts", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 5));
    const offer = level(engine).offer!;
    const plan = await planLevel(engine, LINE, "draft");
    const [yes, no] = await Promise.all([refusal(changeLevel(engine, LINE, { to: "draft", digest: plan.digest, offer: offer.id })), refusal(declineOffer(engine, LINE, { offer: offer.id }))]);
    expect([yes, no].filter((answer) => answer === null)).toHaveLength(1);
    expect([yes, no].find((answer) => answer !== null)?.code).toBe("offer_answered");
    expect(events(engine, "level.accepted").length + events(engine, "level.declined").length).toBe(1);
    expect(level(engine).now).toBe(yes === null ? "draft" : "asks");
    expect(level(engine).offer).toBeNull();
  });
});

describe("the pressure table and its tests", () => {
  const rows = DESIGN.slice(DESIGN.indexOf("## Pressure tests"))
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| What happens") && !line.startsWith("| ---"))
    .map((line) => line.split("|")[1].trim());
  const names = [...readFileSync(join(HERE, "pressure.test.ts"), "utf8").matchAll(/^\s*(?:it|\]\))\("([^"]+)"|^\s*\]\)\("([^"]+)"/gm)].map((hit) => hit[1] ?? hit[2]);

  it("has the twelve rows the piece was asked to hold against", () => {
    expect(rows).toHaveLength(12);
  });

  it.each(rows)("has a test whose name starts with the row's words: %s", (row) => {
    expect(names.filter((name) => name.startsWith(row)).length).toBeGreaterThanOrEqual(1);
  });

  it("says in the document what is not fully closed", () => {
    expect(DESIGN).toContain("**Not fully closed.**");
  });

  it("has no long dash in the document, and names no real Sensei", () => {
    expect(DESIGN).not.toMatch(/[\u2014\u2013]/);
    expect(DESIGN).toContain("None of it has run against a real Sensei.");
  });
});
