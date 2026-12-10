import { describe, expect, it } from "vitest";
import { planLine, turnOn } from "../src/actions/lines.js";
import type { Engine } from "../src/engine/engine.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import { itemDetail, itemsPage } from "../src/floor/items.js";
import { floor, floorLine } from "../src/floor/lines.js";
import { needsYou, numbers, stationDetail } from "../src/floor/pages.js";
import { outline, settled } from "../src/floor/read.js";
import type { Run } from "../src/sensei/types.js";
import { engineFor, fakeWith, shapeLine, tempDir } from "./help.js";

const LINE = "issues-to-prs";
const TRIAGE = "genba-issues-to-prs--triage";
const BUILD = "genba-issues-to-prs--build";

async function floorOf(options: Parameters<typeof shapeLine>[0] = {}, issues = 12) {
  const fake = fakeWith({}, issues);
  const engine = engineFor(fake);
  await engine.connect();
  engine.ctx.folder.write(LINE, shapeLine(options).text);
  return { fake, engine };
}

async function on(engine: Engine): Promise<void> {
  await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
}

/** Moves the fake's clock, then lets Genba look twice: once to see, once to read what it saw. */
async function pass(fake: FakeSensei, engine: Engine, seconds: number): Promise<void> {
  fake.advance(seconds);
  await engine.watcher.round();
  await engine.watcher.round();
}

const line = (engine: Engine) => floorLine(engine.ctx, engine.ctx.line(LINE)!);

describe("reading a run", () => {
  it("reads a parent that flickers to queued while a step waits as waiting", () => {
    const run = { status: "queued", waiting_for: "step", started_at: "2026-12-04T10:00:00Z" } as Run;
    expect(settled(run)).toBe("waiting");
    expect(settled({ ...run, waiting_for: "steps" } as Run)).toBe("working");
    expect(settled({ status: "queued", waiting_for: null, started_at: null } as Run)).toBe("queued");
    expect(settled({ status: "verified", waiting_for: null, started_at: "x" } as Run)).toBe("finished");
  });

  it("knows only the outline of a run it has not opened, and says so with nulls", () => {
    const stations = [
      { id: "triage", name: "Triage", kind: "agent" as const, step: "triage" },
      { id: "build", name: "Build", kind: "repo" as const, step: "build" },
      { id: "review", name: "Review", kind: "person" as const, step: "build" },
    ];
    const run = { id: "r", status: "failed", waiting_for: null, started_at: "x", error: "step_failed: build", result: null } as unknown as Run;
    expect(outline(run, stations)).toMatchObject({ state: "failed", station: "build" });
  });
});

describe("the floor", () => {
  it("shows a line through its states", async () => {
    const { fake, engine } = await floorOf();
    expect(line(engine)).toMatchObject({ state: "not_pushed", out_today: 0, on_the_line: 0 });

    await on(engine);
    await pass(fake, engine, 0);
    expect(line(engine)).toMatchObject({ state: "quiet", sentence: "Nothing is being worked on. It starts when an issue gets the label genba." });

    fake.label("acme/app", 1, "genba");
    await pass(fake, engine, 5);
    expect(line(engine)).toMatchObject({ state: "flowing", on_the_line: 1, sentence: "1 issue is being worked on." });
    expect(line(engine).stations.map((station) => [station.id, station.lamp, station.on])).toEqual([
      ["triage", "working", 1],
      ["build", "idle", 0],
      ["review", "idle", 0],
    ]);

    await pass(fake, engine, 60);
    expect(line(engine).stations.map((station) => station.lamp)).toEqual(["idle", "working", "idle"]);

    await pass(fake, engine, 120);
    expect(line(engine)).toMatchObject({ state: "needs_person", sentence: "#1 waits for you at Review." });
    expect(line(engine).stations.map((station) => station.lamp)).toEqual(["idle", "idle", "asks"]);
    expect(line(engine).needs).toMatchObject({ station: "review", item: { ref: "#1", state: "needs_person" } });
    expect(floor(engine.ctx, { limit: 50, cursor: 0 }).needs_you).toBe(1);
  });

  it("counts what came out today and what it cost", async () => {
    const { fake, engine } = await floorOf();
    await on(engine);
    for (const issue of [1, 2]) {
      fake.script(TRIAGE, { usd: 0.1 }, issue);
      fake.script(BUILD, { usd: 0.9 }, issue);
      fake.label("acme/app", issue, "genba");
    }
    await pass(fake, engine, 200);
    const waiting = itemsPage(engine.ctx, { limit: 50, cursor: 0, state: "needs_person" });
    expect(waiting.total).toBe(2);
    for (const item of waiting.items) fake.runs.answer(item.id, "approve", undefined);
    await pass(fake, engine, 10);

    const shown = line(engine);
    expect(shown).toMatchObject({ state: "quiet", out_today: 2 });
    expect(shown.week).toEqual([0, 0, 0, 0, 0, 0, 2]);
    expect(shown.limits.a_day).toMatchObject({ value: 25, kept_by: "sensei", spent_usd: 2, reached: false });

    const figures = numbers(engine.ctx, 7, null);
    expect(figures.out_each_day.at(-1)).toMatchObject({ out: 2, sent_back: 0, stopped: 0 });
    expect(figures.spend_each_day.at(-1)?.usd).toBe(2);
    expect(figures.where_items_go).toMatchObject({ came_in: 2, came_out: 2 });
    expect(figures.built_from.items).toBe(2);
    expect(figures.where_the_time_goes.working_s).toBeGreaterThan(0);
  });

  it("tells an item a station sent back from one that broke", async () => {
    const { fake, engine } = await floorOf();
    await on(engine);
    fake.script(TRIAGE, { end: "send_back", why: "The issue does not say what is wanted." }, 1);
    fake.script(BUILD, { end: "fail", why: "The tests could not start." }, 2);
    fake.label("acme/app", 1, "genba");
    fake.label("acme/app", 2, "genba");
    await pass(fake, engine, 200);
    const items = itemsPage(engine.ctx, { limit: 50, cursor: 0 }).items;
    expect(items.find((item) => item.ref === "#1")).toMatchObject({ state: "sent_back", station: "triage" });
    expect(items.find((item) => item.ref === "#2")).toMatchObject({ state: "failed", station: "build" });

    const sentBack = itemDetail(engine.ctx, engine.ctx.store.get(items.find((item) => item.ref === "#1")!.id)!);
    expect(sentBack.stations.map((station) => station.state)).toEqual(["sent_back", "skipped", "skipped"]);
    expect(sentBack.stations[0].why).toBe("The issue does not say what is wanted.");
    expect(sentBack.sentence).toMatch(/Triage/);
  });

  it("shows the question, the change and the wait of an item that needs a person", async () => {
    const { fake, engine } = await floorOf();
    await on(engine);
    fake.script(BUILD, { files: [{ path: "src/total.ts", added: 9, removed: 2 }], check: { summary: "214 existing tests pass. 1 new test passes, and fails without the change.", level: "proven" } }, 3);
    fake.label("acme/app", 3, "genba");
    await pass(fake, engine, 150);
    await pass(fake, engine, 38 * 60);

    const needs = needsYou(engine.ctx, 50, 0);
    expect(needs.items).toHaveLength(1);
    const need = needs.items[0];
    expect(need).toMatchObject({ kind: "item", line: LINE, dots: ["done", "done", "asks"] });
    const detail = itemDetail(engine.ctx, engine.ctx.store.get(need.id)!);
    expect(detail.question).toMatchObject({ kind: "approval", station: "review", text: "Open the pull request?" });
    expect(detail.question?.choices.map((choice) => [choice.decision, choice.key])).toEqual([
      ["approve", "A"],
      ["correct", "C"],
      ["reject", "R"],
    ]);
    expect(detail.change).toMatchObject({ total_files: 1, added: 9, removed: 2, files: [{ path: "src/total.ts", added: 9, removed: 2 }] });
    expect(detail.stations[1]).toMatchObject({ id: "build", state: "passed", evidence: ["214 existing tests pass. 1 new test passes, and fails without the change."], not_sure: [] });
    expect(detail.waited_s).toBeGreaterThanOrEqual(38 * 60);
    expect(detail.waited_s).toBeLessThan(41 * 60);
    expect(detail.can).toMatchObject({ answer: true, cancel: true });
    expect(detail.pull_request).toBeNull();
  });

  it("shows an agent that asks before it acts", async () => {
    const { fake, engine } = await floorOf();
    await on(engine);
    fake.script(TRIAGE, { end: "ask", ask: { tool: "github", action: "create_comment", why: "It wants to ask the author a question." } }, 4);
    fake.label("acme/app", 4, "genba");
    await pass(fake, engine, 60);
    const need = needsYou(engine.ctx, 50, 0).items[0];
    expect(need).toMatchObject({ kind: "item", dots: ["asks", "idle", "idle"] });
    const detail = itemDetail(engine.ctx, engine.ctx.store.get(need.id)!);
    expect(detail.question).toMatchObject({ kind: "action", station: "triage", action: "github.create_comment", why: "It wants to ask the author a question." });
  });

  it("stops a line that fails the same way three times, on Sensei", async () => {
    const { fake, engine } = await floorOf({ limits: { at_once: 5 } });
    await on(engine);
    fake.script(BUILD, { end: "fail", why: "Installing the dependencies failed with exit code 1." });
    for (const issue of [1, 2, 3]) {
      fake.label("acme/app", issue, "genba");
      await pass(fake, engine, 200);
    }
    await pass(fake, engine, 1);
    const shown = line(engine);
    expect(shown.state).toBe("stopped");
    expect(shown.paused).toMatchObject({ by: "itself" });
    expect(shown.sentence).toMatch(/^This line stopped itself: Build failed the same way three times\./);
    expect(shown.stations.map((station) => station.lamp)).toEqual(["idle", "stopped", "idle"]);
    // The pause is on Sensei, so it holds when Genba is closed.
    expect(fake.rules.list()[0].paused).toBe(true);
    expect(fake.label("acme/app", 4, "genba")).toBe("refused");
    expect(needsYou(engine.ctx, 50, 0).items).toMatchObject([{ kind: "line", line: LINE }]);
  });

  it("does not stop a line whose three failures differ", async () => {
    const { fake, engine } = await floorOf({ limits: { at_once: 5 } });
    await on(engine);
    ["One thing broke.", "Another thing broke.", "A third thing broke."].forEach((why, index) => {
      fake.script(BUILD, { end: "fail", why }, index + 1);
      fake.label("acme/app", index + 1, "genba");
    });
    await pass(fake, engine, 200);
    await pass(fake, engine, 1);
    expect(line(engine).state).toBe("quiet");
    expect(fake.rules.list()[0].paused).toBe(false);
  });

  it("shows how many wait to start and when a limit for the day is reached", async () => {
    const { fake, engine } = await floorOf({ limits: { at_once: 1, a_day: 1 } });
    await on(engine);
    fake.script(BUILD, { usd: 1.2 });
    expect(fake.label("acme/app", 1, "genba")).toBe("started");
    expect(fake.label("acme/app", 2, "genba")).toBe("waits");
    await pass(fake, engine, 5);
    expect(line(engine).source).toMatchObject({ kind: "github", label: "genba", waiting: 1 });

    await pass(fake, engine, 200);
    const [first] = itemsPage(engine.ctx, { limit: 5, cursor: 0, state: "needs_person" }).items;
    fake.runs.answer(first.id, "reject", undefined);
    await pass(fake, engine, 5);
    // The first item spent the day's dollar, so the second never starts.
    const shown = line(engine);
    expect(shown.limits.a_day).toMatchObject({ value: 1, reached: true });
    expect(shown.limits.a_day.sentence).toBe("Sensei starts nothing more on this line once $1 is spent in a day.");
  });

  it("gives a station its waiting, working and finished items", async () => {
    const { fake, engine } = await floorOf({ limits: { at_once: 5 } });
    await on(engine);
    fake.script(TRIAGE, { end: "send_back", why: "Not clear." }, 1);
    for (const issue of [1, 2, 3]) fake.label("acme/app", issue, "genba");
    await pass(fake, engine, 60);
    const station = stationDetail(engine.ctx, engine.ctx.line(LINE)!, "build");
    expect(station?.station).toMatchObject({ id: "build", kind: "repo", lamp: "working", passes_when: "the tests pass" });
    expect(station?.on_the_bench.map((item) => item.ref).sort()).toEqual(["#2", "#3"]);
    expect(station?.on_the_bench[0].doing).toEqual(expect.any(String));
    const triage = stationDetail(engine.ctx, engine.ctx.line(LINE)!, "triage");
    expect(triage?.passed.today).toBe(2);
    expect(triage?.sent_back).toMatchObject({ today: 1, recent: [{ ref: "#1" }] });
    expect(triage?.charts.why_it_sends_back).toEqual([{ why: "Not clear.", count: 1 }]);
    // Two of three passed today. A day with nothing to count is null, not zero.
    expect(triage?.charts.passes).toEqual({ typical: 0.67, series: [null, null, null, null, null, null, 0.67] });
    expect(stationDetail(engine.ctx, engine.ctx.line(LINE)!, "nope")).toBeNull();
  });

  it("fills a station's time and cost from items that finished before Genba was looking", async () => {
    const fake = fakeWith({}, 12);
    const dir = tempDir();
    const engine = engineFor(fake, { dir });
    await engine.connect();
    engine.ctx.folder.write(LINE, shapeLine({ limits: { at_once: 5 } }).text);
    await on(engine);
    fake.script(TRIAGE, { seconds: 30, usd: 0.1 });
    fake.script(BUILD, { seconds: 300, usd: 0.9 });
    for (const issue of [1, 2, 3]) fake.label("acme/app", issue, "genba");
    fake.advance(400);
    for (const run of fake.runs.list({ agent: "genba-issues-to-prs", status: "waiting" })) fake.runs.answer(run.id, "approve", undefined);
    fake.advance(60);

    // A Genba started afterwards, in the same folder: it never saw these three on the line.
    const later = engineFor(fake, { dir });
    await later.connect();
    const build = () => stationDetail(later.ctx, later.ctx.line(LINE)!, "build")!.charts;
    await later.watcher.round();
    await later.watcher.round();
    expect(build().built_from).toBe(3);
    // Their stations are read two a round, once nothing else is asked for.
    for (let round = 0; round < 4; round++) await later.watcher.round();
    expect(build().minutes_for_an_item.typical).toBe(5);
    expect(build().cost_of_an_item.typical).toBe(0.9);
    const asked = fake.seen.length;
    for (let round = 0; round < 4; round++) await later.watcher.round();
    // Each is read once: later rounds ask for no item again.
    expect(fake.seen.slice(asked).filter((call) => /^GET \/v1\/runs\/[^/?]+$/.test(call))).toEqual([]);
  });

  it("pages and searches lines and items", async () => {
    const fake = fakeWith({}, 30);
    const engine = engineFor(fake);
    await engine.connect();
    for (const name of ["Alpha", "Beta", "Gamma"]) engine.ctx.folder.write(name.toLowerCase(), shapeLine({ name, starts_when: { issue_labeled: name } }).text);
    const first = floor(engine.ctx, { limit: 2, cursor: 0 });
    expect(first).toMatchObject({ total: 3, next: "2", counts: { all: 3, not_pushed: 3 } });
    expect(floor(engine.ctx, { limit: 2, cursor: 2 }).items.map((one) => one.id)).toEqual(["gamma"]);
    expect(floor(engine.ctx, { limit: 50, cursor: 0, q: "bet" }).items.map((one) => one.id)).toEqual(["beta"]);

    await turnOn(engine, "alpha", (await planLine(engine, "alpha")).digest);
    fake.rules.update(fake.rules.list()[0].id, { at_once: 20 });
    for (let issue = 1; issue <= 12; issue++) fake.label("acme/app", issue, "Alpha");
    fake.advance(30);
    await engine.watcher.round();
    const page = itemsPage(engine.ctx, { limit: 5, cursor: 0, line: "alpha" });
    expect(page).toMatchObject({ total: 12, next: "5" });
    expect(itemsPage(engine.ctx, { limit: 5, cursor: 10, line: "alpha" })).toMatchObject({ next: null });
    expect(itemsPage(engine.ctx, { limit: 5, cursor: 0, q: "#7" }).items.map((item) => item.ref)).toEqual(["#7"]);
    expect(itemsPage(engine.ctx, { limit: 50, cursor: 0, q: "issue 1" }).items.map((item) => item.ref).sort()).toEqual(["#1", "#10", "#11", "#12"]);
  });

  it("reads the account again now and then, so the credit shown follows what the lines spend", async () => {
    const { fake, engine } = await floorOf();
    expect(engine.ctx.me?.credits_usd).toBe(212.4);
    await engine.watcher.round();
    fake.world.credits_usd = 180.15;
    const before = fake.seen.filter((call) => call === "GET /v1/me").length;
    for (let round = 0; round < 10; round++) await engine.watcher.round();
    expect(engine.ctx.me?.credits_usd).toBe(180.15);
    // Once in ten rounds, not every round.
    expect(fake.seen.filter((call) => call === "GET /v1/me").length - before).toBe(1);

    // A Sensei that cannot say who you are is not asked again.
    const without = fakeWith({ parts: { me: false } });
    const other = engineFor(without);
    await other.connect();
    const asked = without.seen.filter((call) => call === "GET /v1/me").length;
    for (let round = 0; round < 12; round++) await other.watcher.round();
    expect(without.seen.filter((call) => call === "GET /v1/me").length).toBe(asked);
    expect(other.ctx.me).toBeNull();
  });
});
