/**
 * More of the first use: the path off its plain way, Home's limits, what
 * Work finds, each state of a line's own page, and the small words. Each
 * test here is of one rule: take the rule out and it fails.
 */
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { askSomeone } from "../src/actions/ask.js";
import { answerItem, cancelItem, sendItem } from "../src/actions/items.js";
import { pauseLine, planLine, turnOff, turnOn } from "../src/actions/lines.js";
import { tryLine, tryState } from "../src/actions/try.js";
import type { Engine } from "../src/engine/engine.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import { home } from "../src/floor/home.js";
import { itemDetail } from "../src/floor/items.js";
import { lineNow } from "../src/floor/line.js";
import { floorLine, needsYouCount } from "../src/floor/lines.js";
import { lineDetail, needsYou } from "../src/floor/pages.js";
import { path, pathOfLine } from "../src/floor/path.js";
import { detail } from "../src/floor/read.js";
import { triesOf } from "../src/floor/tries.js";
import { workPage } from "../src/floor/work.js";
import type { LineNow, PathView } from "../src/shared/api.js";
import { lineTone } from "../src/web/lib/format.js";
import { commands, results, workCommands } from "../src/web/lib/palette.js";
import { hiddenOf, hide, show, stripHidden, stripShown } from "../src/web/lib/path.js";
import { parse } from "../src/web/lib/route.js";
import { keptSetupOf } from "../src/web/lib/setup.js";
import { askOf } from "../src/web/lib/work.js";
import { waiting } from "./asking.js";
import { engineFor, fakeWith, shapeLine, type Seated } from "./help.js";
import { merging, out } from "./merging.js";
import { comeOut, fail, pass as passStage, range, ready as readyOn, send, shown, type Stage } from "./stage3.js";
import { closeAll, team } from "./teaming.js";

const LINE = "issues-to-prs";

/** What starts the line, as one person is told it: on Home, on the path, in the line's headline and on its card. */
async function read(who: Seated): Promise<string[]> {
  const home = (await who.api("GET", "/api/home")).json;
  const line = (await who.api("GET", `/api/lines/${LINE}`)).json;
  return [home.working.idle, home.path.means, line.now.means, line.starts];
}
const TRIAGE = "genba-issues-to-prs--triage";
const BUILD = "genba-issues-to-prs--build";

afterEach(closeAll);

async function ready(on = false, issues = 12): Promise<{ fake: FakeSensei; engine: Engine }> {
  const fake = fakeWith({}, issues);
  const engine = engineFor(fake);
  await engine.connect();
  engine.ctx.folder.write(LINE, shapeLine().text);
  if (on) await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
  return { fake, engine };
}

async function pass(fake: FakeSensei, engine: Engine, seconds: number): Promise<void> {
  fake.advance(seconds);
  await engine.watcher.round();
  await engine.watcher.round();
}

/** A line that is on, with its first pull request behind it and nothing being worked on. */
async function past(): Promise<{ fake: FakeSensei; engine: Engine }> {
  const stage = await ready(true);
  await sendItem(stage.engine, LINE, 1);
  await pass(stage.fake, stage.engine, 200);
  await answerItem(stage.engine, idOf(stage.engine, 1), { decision: "approve" });
  await pass(stage.fake, stage.engine, 200);
  return stage;
}

const at = (engine: Engine): PathView => pathOfLine(engine.ctx, engine.ctx.line(LINE)!);
const states = (view: PathView): string => view.steps.map((step) => `${step.id}:${step.state}`).join(" ");
const idOf = (engine: Engine, number: number): string => engine.ctx.store.all().find((item) => item.number === number && !item.try)!.id;
const now = (engine: Engine): LineNow => {
  const line = engine.ctx.line(LINE)!;
  return lineNow(engine.ctx, line, floorLine(engine.ctx, line));
};
const refs = (engine: Engine, over: Partial<Parameters<typeof workPage>[1]> = {}): string[] =>
  workPage(engine.ctx, { limit: 50, cursor: 0, ...over }).items.map((row) => `${row.item.ref}${row.item.try ? " try" : ""}`);

describe("the path, off its plain way", () => {
  it("no longer follows a line that was left for two weeks, and still follows one nobody touched", async () => {
    const { fake, engine } = await ready();
    // Never tried, never turned on: Genba cannot say when it was left, so the path stays.
    await pass(fake, engine, 20 * 24 * 3600);
    expect(path(engine.ctx).path).toMatchObject({ line: LINE, at: "made" });
    await tryLine(engine, LINE, { items: [1] });
    await pass(fake, engine, 200);
    expect(path(engine.ctx).path).toMatchObject({ line: LINE, at: "tried" });
    await pass(fake, engine, 15 * 24 * 3600);
    expect(path(engine.ctx)).toEqual({ path: null, others: [], more: 0 });
    // The line's own page and its setup still say where it is.
    expect(at(engine).at).toBe("tried");
  });

  it("says who an issue waits for when that is someone else, with no main button, and Home lists only what is yours", async () => {
    const stage = await waiting();
    const read = (): PathView => pathOfLine(stage.engine.ctx, stage.engine.ctx.line(LINE)!);
    expect(read()).toMatchObject({ at: "waiting", headline: "#1 is waiting for you.", action: { label: "Look at #1" } });
    expect(home(stage.engine.ctx).needs).toMatchObject({ for_you: 1, for_others: 0 });
    expect(home(stage.engine.ctx).needs.items).toHaveLength(1);

    await askSomeone(stage.engine, stage.item, { person: stage.dara });
    const view = read();
    expect(view).toMatchObject({
      at: "waiting_other",
      headline: "#1 is waiting for Dara Okafor.",
      means: "Sensei made a change and stopped before opening anything. Nothing happens until it is answered. You can answer it too.",
      action: null,
      second: { label: "Open #1", do: "go", to: { page: "item", id: stage.item }, needs: null },
      next: "#1 is waiting for Dara Okafor.",
    });
    expect(states(view)).toBe("make:done try:skipped turn_on:done give:done decide:now result:ahead");
    // It is not yours to do, so Home counts it and does not list it.
    const front = home(stage.engine.ctx);
    expect(front.needs).toMatchObject({ for_you: 0, for_others: 1, items: [] });
  });

  it("says a line that is on and paused is paused, and leads to the line", async () => {
    const { engine } = await ready(true);
    await pauseLine(engine, LINE);
    const view = at(engine);
    expect(view).toMatchObject({
      at: "held",
      headline: "Issues to pull requests is paused.",
      action: { label: "Open the line", does: "Opens the line's page, where it is resumed.", do: "go", to: { page: "line", id: LINE }, needs: null },
      second: null,
      next: "Issues to pull requests is paused.",
    });
    expect(states(view)).toBe("make:done try:skipped turn_on:done give:now decide:ahead result:ahead");
  });

  it("says a problem in the file before a try, and leads to the file", async () => {
    const { engine } = await ready();
    writeFileSync(join(engine.ctx.dir, "lines", `${LINE}.yaml`), shapeLine().text.replace("name: Issues to pull requests", "name: Issues to pull requests\nzebra: 1"));
    engine.ctx.folder.refresh();
    expect(at(engine)).toMatchObject({
      at: "problems",
      means: "It cannot be tried or turned on until that is fixed.",
      action: { label: "Open its file", to: { page: "line", id: LINE, tab: "rules" } },
      second: null,
    });
    expect(at(engine).headline).toMatch(/ has 1 problem in its file\.$/);
  });

  it("has no step You decide on a line that asks nobody, and says when its first pull request is merged", async () => {
    const stage = await merging({ level: "opens" });
    const read = (): PathView => pathOfLine(stage.engine.ctx, stage.engine.ctx.line(LINE)!);
    expect(states(read())).toBe("make:done try:skipped turn_on:done give:now result:ahead");
    expect(read().steps.map((step) => step.name)).toEqual(["Make a line", "Try it", "Turn it on", "Give it an issue", "Pull request"]);

    const [item] = await out(stage, "passed", 1);
    expect(read()).toMatchObject({ at: "done", means: "What is left is yours: read it and merge it on GitHub. The issue closes then." });
    expect(read().after[0]).toBe("From now on, put the label genba on an issue, or start one from the line's page. Sensei works on it and opens a pull request.");
    stage.fake.pull(item.pr_url as string, null, "merged");
    await passStage(stage, 1);
    expect(read()).toMatchObject({ at: "done", means: "It is merged. Nothing is left to do." });
  });

  it("ends at First issue done on a line that opens no pull request", async () => {
    const stage = await readyOn({ line: { shape: "only-sort" } });
    const read = (): PathView => pathOfLine(stage.engine.ctx, stage.engine.ctx.line(LINE)!);
    expect(read().steps.map((step) => step.name)).toEqual(["Make a line", "Try it", "Turn it on", "Give it an issue", "First issue done"]);
    const item = await send(stage, 1);
    const view = read();
    expect(view).toMatchObject({
      at: "done",
      headline: "Issues to pull requests finished its first issue: #1.",
      means: "This line opens no pull request. Its result is on the issue's page.",
      action: { label: "Open #1", to: { page: "item", id: item.id } },
      pull: null,
    });
    expect(view.steps.at(-1)).toMatchObject({ id: "result", name: "First issue done", state: "done", said: "#1 is done." });
  });

  it("leads with the line that moved last, lists three others each with its next step, and counts the rest", async () => {
    const fake = fakeWith({}, 4);
    const engine = engineFor(fake);
    await engine.connect();
    for (const name of ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot"]) engine.ctx.folder.write(name.toLowerCase(), shapeLine({ name }).text);
    let answer = path(engine.ctx);
    // None was tried or turned on, so none moved: they go by name.
    expect(answer.path?.line).toBe("alpha");
    expect(answer.others).toEqual([
      { line: "bravo", line_name: "Bravo", next: "Next: try Bravo on a few issues.", to: { page: "setup", line: "bravo" } },
      { line: "charlie", line_name: "Charlie", next: "Next: try Charlie on a few issues.", to: { page: "setup", line: "charlie" } },
      { line: "delta", line_name: "Delta", next: "Next: try Delta on a few issues.", to: { page: "setup", line: "delta" } },
    ]);
    expect(answer.more).toBe(2);

    const started = await tryLine(engine, "echo", { items: [1] });
    await engine.watcher.round();
    answer = path(engine.ctx);
    expect(answer.path).toMatchObject({ line: "echo", at: "trying" });
    expect(answer.others.map((row) => row.line)).toEqual(["alpha", "bravo", "charlie"]);
    expect(answer.more).toBe(2);
    expect(started.try_id).toBeTruthy();
  });
});

describe("Home, at its limits", () => {
  it("does not list an issue that waits for a person under Working now", async () => {
    const { fake, engine } = await ready(true);
    await sendItem(engine, LINE, 1);
    await pass(fake, engine, 1);
    expect(home(engine.ctx).working.items.map((work) => work.item.ref)).toEqual(["#1"]);
    await pass(fake, engine, 200);
    const front = home(engine.ctx);
    expect(front.needs.for_you).toBe(1);
    expect(front.working.items).toEqual([]);
  });

  it("lists the last eight that ended, newest first", async () => {
    const { fake, engine } = await ready();
    await tryLine(engine, LINE, { items: [1, 2, 3, 4, 5] });
    await pass(fake, engine, 200);
    await tryLine(engine, LINE, { items: [6, 7, 8, 9, 10] });
    await pass(fake, engine, 200);
    const did = home(engine.ctx).did.items;
    expect(did).toHaveLength(8);
    // The five of the second try are among them, and only three of the first.
    expect(did.filter((one) => Number(one.item.ref.slice(1)) >= 6)).toHaveLength(5);
    const ended = did.map((one) => one.at ?? "");
    expect([...ended].sort().reverse()).toEqual(ended);
  });

  it("lists six issues under Working now and counts the rest", async () => {
    const { fake, engine } = await ready();
    engine.ctx.folder.write("second-line", shapeLine({ name: "Second line" }).text);
    await tryLine(engine, LINE, { items: [1, 2, 3, 4] });
    await tryLine(engine, "second-line", { items: [5, 6, 7, 8] });
    await pass(fake, engine, 1);
    const front = home(engine.ctx);
    expect(front.working.items).toHaveLength(6);
    expect(front.working.more).toBe(2);
  });

  it("puts an issue Sensei works on before one that waits to start, however long that one waited", async () => {
    const { fake, engine } = await ready(true);
    await sendItem(engine, LINE, 1);
    await pass(fake, engine, 1);
    await sendItem(engine, LINE, 2);
    await pass(fake, engine, 1);
    expect(home(engine.ctx).working.items.map((work) => work.item.ref)).toEqual(["#1", "#2"]);
    // As when Sensei has no room for the older one: it is put back to waiting in what Genba holds.
    engine.ctx.store.get(idOf(engine, 1))!.state = "waiting_to_start";
    const working = home(engine.ctx).working.items;
    expect(working.map((work) => [work.item.ref, work.sentence])).toEqual([
      ["#2", "Triage is working on it."],
      ["#1", "It waits to start."],
    ]);
  });

  it("tells someone who may only see that nothing is asked of them", async () => {
    const stage = await team({ issues: 4 });
    const admin = await stage.genba.signIn(stage.ana);
    expect((await admin.api("GET", "/api/home")).json.needs.idle).toBe("Sensei asks here when a change is ready and it needs your answer.");
    await stage.genba.signIn(stage.sam);
    expect((await admin.api("POST", `/api/team/people/${stage.sam}/level`, { level: "see" })).status).toBe(200);
    const viewer = await stage.genba.signIn(stage.sam);
    expect((await viewer.api("GET", "/api/home")).json.needs.idle).toBe("You can see what the lines do. Nothing is asked of you.");
  });

  it("does not tell someone who may only see that they can give a line an issue", async () => {
    const stage = await team({ issues: 4 });
    const admin = await stage.genba.signIn(stage.ana);
    await stage.genba.signIn(stage.sam);
    expect((await admin.api("POST", `/api/team/people/${stage.sam}/level`, { level: "see" })).status).toBe(200);
    const viewer = await stage.genba.signIn(stage.sam);
    // On, with no issue yet: Home, the path and the line's page each say what starts it.
    expect(await read(admin)).toEqual([
      "Nothing is being worked on. Issues to pull requests starts when an issue gets the label genba, or when you give it one.",
      "It starts by itself when an issue gets the label genba on GitHub. You can also start one from here.",
      "It starts by itself when an issue gets the label genba on GitHub. You can also start one from here.",
      "It starts when an issue gets the label genba on GitHub. You can also give it one from here.",
    ]);
    expect(await read(viewer)).toEqual([
      "Nothing is being worked on. Issues to pull requests starts when an issue gets the label genba.",
      "It starts by itself when an issue gets the label genba on GitHub.",
      "It starts by itself when an issue gets the label genba on GitHub.",
      "It starts when an issue gets the label genba on GitHub.",
    ]);
    // With work behind it and nothing under way, the line's own headline says what starts it.
    const { engine } = stage;
    await comeOut({ fake: stage.fake, engine }, 1);
    const idle = async (who: Seated): Promise<string[]> => {
      const line = (await who.api("GET", `/api/lines/${LINE}`)).json;
      return [line.now.headline, line.now.means];
    };
    expect(await idle(admin)).toEqual(["Issues to pull requests is on. Nothing is being worked on.", "It starts when an issue gets the label genba on GitHub. You can also give it one from here."]);
    expect(await idle(viewer)).toEqual(["Issues to pull requests is on. Nothing is being worked on.", "It starts when an issue gets the label genba on GitHub."]);
    // Off, it says what will start it once it is on, in the same words for both.
    await turnOff(engine, LINE);
    expect((await viewer.api("GET", `/api/lines/${LINE}`)).json.starts).toBe("It is off, so nothing starts it. Once it is on: it starts when an issue gets the label genba on GitHub.");
  });

  it("says of a line that starts by hand that it is given an issue, to someone who cannot give one", async () => {
    // A Sensei that cannot start a line from a label: the line starts by hand.
    const fake = fakeWith({}, 4);
    fake.world.parts.rules = false;
    const stage = await team({ use: fake });
    const admin = await stage.genba.signIn(stage.ana);
    await stage.genba.signIn(stage.sam);
    expect((await admin.api("POST", `/api/team/people/${stage.sam}/level`, { level: "see" })).status).toBe(200);
    const viewer = await stage.genba.signIn(stage.sam);
    expect(await read(admin)).toEqual([
      "Nothing is being worked on. Issues to pull requests starts when you give it an issue.",
      "It starts when you give it an issue.",
      "It starts when you give it an issue.",
      "It starts when you give it an issue.",
    ]);
    expect(await read(viewer)).toEqual([
      "Nothing is being worked on. Issues to pull requests starts when it is given an issue.",
      "It starts when it is given an issue.",
      "It starts when it is given an issue.",
      "It starts when it is given an issue.",
    ]);
    await turnOff(stage.engine, LINE);
    expect((await admin.api("GET", `/api/lines/${LINE}`)).json.starts).toBe("It is off, so nothing starts it. Once it is on: it starts when you give it an issue.");
    expect((await viewer.api("GET", `/api/lines/${LINE}`)).json.starts).toBe("It is off, so nothing starts it. Once it is on: it starts when it is given an issue.");
  });

  it("says a no from a person as one, on Home, on the path and on the issue, with the way on for a no that was not meant", async () => {
    const { fake, engine } = await ready(true);
    await sendItem(engine, LINE, 1);
    await pass(fake, engine, 200);
    const id = idOf(engine, 1);
    // Needs you asks the question of an issue that waits. The one the issue itself has is the fuller one.
    const listed = { text: "This issue waits for an answer." };
    const waits = itemDetail(engine.ctx, engine.ctx.store.get(id)!);
    expect(waits.question).not.toBeNull();
    expect(askOf<unknown>(listed, null)).toEqual({ ask: listed });
    expect(askOf<unknown>(listed, waits)).toEqual({ ask: waits.question });
    await answerItem(engine, id, { decision: "reject" });
    await pass(fake, engine, 200);
    // Once it is answered the list may still hold it for a moment. It is not asked about again: the panel says what became of it.
    expect(askOf<unknown>(listed, itemDetail(engine.ctx, engine.ctx.store.get(id)!))).toEqual({ ask: null, says: "A person said no to the change." });
    expect(home(engine.ctx).did.items[0]).toMatchObject({ item: { ref: "#1" }, result: "stopped", words: "A person said no to the change", why: null });
    expect(at(engine)).toMatchObject({ at: "stopped", headline: "A person said no to the change of #1.", means: "No pull request was opened." });
    expect(itemDetail(engine.ctx, engine.ctx.store.get(id)!)).toMatchObject({
      headline: "A person said no to the change.",
      means: "No pull request was opened. The issue is as it was.",
      after: "If that was not meant, give the line this issue again. Sensei starts over.",
    });
    // That way on is there: the line takes the same issue again.
    expect((await sendItem(engine, LINE, 1)).sentence).toBe("#1 is being worked on.");
    // On a line that is off the issue cannot be given, so the page does not say to.
    await pass(fake, engine, 200);
    await answerItem(engine, engine.ctx.store.live(LINE)[0], { decision: "reject" });
    await pass(fake, engine, 200);
    await turnOff(engine, LINE);
    expect(itemDetail(engine.ctx, engine.ctx.store.get(id)!).after).toBeNull();
  });

  it("does not ask again about an issue in the moment after its answer, while Sensei still shows it as waiting", async () => {
    const { fake, engine } = await ready(true);
    await sendItem(engine, LINE, 1);
    await sendItem(engine, LINE, 2);
    await pass(fake, engine, 200);
    const [yes, no] = [idOf(engine, 1), idOf(engine, 2)];
    const asked = (): string[] => needsYou(engine.ctx, 50, 0).items.map((need) => need.id);
    expect(asked().sort()).toEqual([yes, no].sort());
    // A yes. Nothing passes: Sensei has not looked at the run again, and still shows it as waiting.
    const said = await answerItem(engine, yes, { decision: "approve" });
    expect(fake.world.runs.get(yes)?.run).toMatchObject({ status: "queued", waiting_for: "step" });
    expect(said.item.state).toBe("working");
    expect(itemDetail(engine.ctx, engine.ctx.store.get(yes)!)).toMatchObject({ state: "working", question: null, headline: "Sensei is working on it, at Build." });
    expect(asked()).toEqual([no]);
    expect(needsYouCount(engine.ctx)).toBe(1);
    // A no: it is being stopped, and nobody is asked either.
    await answerItem(engine, no, { decision: "reject" });
    expect(itemDetail(engine.ctx, engine.ctx.store.get(no)!)).toMatchObject({
      state: "working",
      question: null,
      headline: "A person said no. Sensei is stopping it.",
      means: "Nothing was opened. There is nothing to do.",
      after: null,
    });
    expect(asked()).toEqual([]);
    // Then Sensei says what became of each.
    await pass(fake, engine, 200);
    expect(engine.ctx.store.get(yes)?.state).toBe("out");
    expect(engine.ctx.store.get(no)?.state).toBe("sent_back");
  });

  it("goes on asking about an issue whose step waits, and one whose steps Sensei did not give", async () => {
    const { fake, engine } = await ready(true);
    await sendItem(engine, LINE, 1);
    await pass(fake, engine, 200);
    const id = idOf(engine, 1);
    const item = engine.ctx.store.get(id)!;
    expect(item.detail?.none_waits).toBeUndefined();
    expect(item.state).toBe("needs_person");
    // Only steps that were read, none of which waits, say that nothing waits. A run that waits itself has no steps to say it.
    const run = await engine.ctx.must().run(id);
    const stations = engine.ctx.line(LINE)!.stations;
    const read = (changed: Partial<typeof run>): boolean | undefined => detail({ ...run, ...changed }, stations, new Date(), new Map()).none_waits;
    const moved = run.steps!.map((step) => (step.status === "waiting" ? { ...step, status: "queued" as const, waiting_for: null } : step));
    expect(run.steps!.some((step) => step.status === "waiting")).toBe(true);
    expect(read({})).toBeUndefined();
    expect(read({ steps: moved })).toBe(true);
    expect(read({ steps: undefined })).toBeUndefined();
    expect(read({ steps: [], waiting_for: "approval" })).toBeUndefined();
    expect(read({ steps: [], waiting_for: "ask" })).toBeUndefined();
    // The steps were not read: all that is known is that it waits.
    engine.ctx.store.setDetail(id, { ...item.detail!, question: null }, engine.ctx.line(LINE)!.stations);
    expect(engine.ctx.store.get(id)?.state).toBe("needs_person");
    expect(itemDetail(engine.ctx, engine.ctx.store.get(id)!).question?.text).toBe("This issue waits for an answer.");
  });
});

describe("Work, what it finds", () => {
  it("orders by when a piece of work last moved, not by when it began", async () => {
    const { fake, engine } = await ready(true);
    await sendItem(engine, LINE, 3);
    await pass(fake, engine, 200);
    // A try begins after #3 began, and ends before #3 does.
    await tryLine(engine, LINE, { items: [1] });
    await pass(fake, engine, 200);
    await answerItem(engine, idOf(engine, 3), { decision: "approve" });
    await pass(fake, engine, 200);
    expect(refs(engine)).toEqual(["#3", "#1 try"]);
  });

  it("finds by the number of an issue and by a word of its title", async () => {
    const fake = fakeWith({}, 4);
    fake.issue("acme/app", { number: 40, title: "Dark mode flickers", body: "It flickers.", labels: ["bug"] });
    const engine = engineFor(fake);
    await engine.connect();
    engine.ctx.folder.write(LINE, shapeLine().text);
    await tryLine(engine, LINE, { items: [40, 1] });
    await pass(fake, engine, 1);
    expect(refs(engine)).toHaveLength(2);
    // The title of #40 has no 40 in it, and the line's name has none of these words.
    expect(refs(engine, { q: "40" })).toEqual(["#40 try"]);
    expect(refs(engine, { q: "flickers" })).toEqual(["#40 try"]);
    expect(refs(engine, { q: "DARK mode" })).toEqual(["#40 try"]);
  });

  it("says a cancelled one was cancelled, not that it failed", async () => {
    const { fake, engine } = await ready(true);
    fake.script(BUILD, { seconds: 900 }, 1);
    await sendItem(engine, LINE, 1);
    await pass(fake, engine, 30);
    await cancelItem(engine, idOf(engine, 1));
    // Sensei ends the issue at once, and its step says a moment later that it stopped. The story does not say the step is working.
    const steps = (): string[] => itemDetail(engine.ctx, engine.ctx.store.get(idOf(engine, 1))!).stations.map((one) => `${one.name}: ${one.state}`);
    expect(Object.values(fake.world.runs.get(idOf(engine, 1))!.children).map((id) => fake.world.runs.get(id)!.run.status)).toContain("running");
    expect(steps()).toEqual(["Triage: passed", "Build: cancelled", "Review: ahead"]);
    await pass(fake, engine, 5);
    expect(steps()).toEqual(["Triage: passed", "Build: cancelled", "Review: ahead"]);
    expect(refs(engine, { ended: "cancelled" })).toEqual(["#1"]);
    expect(refs(engine, { ended: "failed" })).toEqual([]);
    expect(workPage(engine.ctx, { limit: 5, cursor: 0 }).items[0]).toMatchObject({ ended: "cancelled", result: "cancelled", words: "Cancelled" });
  });
});

describe("a line's own page, in each state", () => {
  it("says a problem in the file of a line that runs, and that the file of one is gone", async () => {
    const { engine } = await past();
    const file = join(engine.ctx.dir, "lines", `${LINE}.yaml`);
    writeFileSync(file, shapeLine().text.replace("name: Issues to pull requests", "name: Issues to pull requests\nzebra: 1"));
    engine.ctx.folder.refresh();
    expect(now(engine)).toMatchObject({
      means: "It still runs as it was when it was turned on. A change to it takes effect once the file is right.",
      action: { label: "Open its file", to: { page: "line", id: LINE, tab: "rules" } },
      second: null,
    });
    expect(now(engine).headline).toMatch(/ has 1 problem in its file\.$/);

    rmSync(file);
    engine.ctx.folder.refresh();
    const gone = now(engine);
    expect(gone.headline).toMatch(/^The file of .+ is gone\.$/);
    expect(gone).toMatchObject({ means: "This line's file is gone from lines/. It still runs on Sensei. Turn it off to stop it.", action: null, second: null });
  });

  it("says it is stopping while Sensei has not taken the pause", async () => {
    const stage = await readyOn();
    stage.fake.failing = { times: 1000, status: 500, only: /^POST \/v1\/rules\/[^/]+\/pause$/ };
    await fail(stage, 1, 2, 3);
    expect(shown(stage.engine).stopping).toBe(true);
    expect(now(stage.engine)).toEqual({
      headline: "Issues to pull requests is stopping.",
      means: "Genba is stopping this line, but Sensei has not taken the pause yet. Genba asks again shortly.",
      action: null,
      second: null,
    });
  });

  it("says it stopped itself, leads to the last issue that failed, and resuming is the second thing", async () => {
    const stage = await readyOn();
    await fail(stage, 1, 2, 3);
    const last = stage.engine.ctx.store.all().find((item) => item.number === 3)!;
    expect(now(stage.engine)).toEqual({
      headline: "Issues to pull requests stopped itself.",
      means: "Build failed the same way three times (tests_failed). It starts nothing until a person resumes it.",
      action: { label: "Look at #3", does: "Opens the last issue that failed, with what each step did.", do: "go", to: { page: "item", id: last.id }, needs: null },
      second: { label: "Resume the line", does: "The line starts on issues again. Nothing that already ended is run again.", do: "resume", to: { page: "line", id: LINE }, needs: "change" },
    });
  });

  it("says a line that was turned off is off, and its one action turns it on", async () => {
    const { engine } = await past();
    await turnOff(engine, LINE);
    expect(now(engine)).toEqual({
      headline: "Issues to pull requests is off.",
      means: "Nothing starts it. What it did before is still listed below.",
      action: { label: "Turn the line on", does: "From then on Sensei works for real on each issue the line is given.", do: "turn_on", to: { page: "line", id: LINE }, needs: "change" },
      second: null,
    });
  });

  it("says of a line turned off with work under way that nothing new starts, and that what it had begun is still listed", async () => {
    const { fake, engine } = await past();
    fake.script(BUILD, { seconds: 900 }, 2);
    await sendItem(engine, LINE, 2);
    await pass(fake, engine, 30);
    await turnOff(engine, LINE);
    expect(engine.ctx.store.live(LINE)).toHaveLength(1);
    expect(now(engine)).toMatchObject({ headline: "Issues to pull requests is off.", means: "Nothing new starts on it. The 1 issue it had begun is still listed below, where each stands." });
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    await sendItem(engine, LINE, 3);
    await pass(fake, engine, 30);
    await turnOff(engine, LINE);
    expect(now(engine).means).toBe("Nothing new starts on it. The 2 issues it had begun are still listed below, where each stands.");
  });

  it("has no main action for an issue that waits for someone else", async () => {
    const stage = await waiting();
    await answerItem(stage.engine, stage.item, { decision: "approve" });
    await passStage(stage);
    const second = await send(stage, 2);
    expect(now(stage.engine)).toMatchObject({ headline: "#2 is waiting for you.", action: { label: "Look at #2" } });
    await askSomeone(stage.engine, second.id, { person: stage.dara });
    expect(now(stage.engine)).toEqual({
      headline: "#2 waits for Dara Okafor at Review.",
      means: "Nothing happens on it until it is answered. The line goes on with its other issues.",
      action: null,
      second: { label: "Open #2", does: "Opens the issue with what was done and the proof.", do: "go", to: { page: "item", id: second.id }, needs: null },
    });
  });

  it("says an offer of a level and leads to it, and lists its six newest issues", async () => {
    const stage: Stage = await readyOn({ offer_after: 5 });
    await comeOut(stage, ...range(1, 7));
    const offer = shown(stage.engine).offer;
    expect(offer).not.toBeNull();
    expect(now(stage.engine)).toMatchObject({
      headline: "Issues to pull requests can be allowed to do more.",
      means: offer?.sentence,
      action: { label: "See the offer", do: "go", to: { page: "line", id: LINE, tab: "may" }, needs: null },
      second: { label: "Give it an issue" },
    });
    const detail = lineDetail(stage.engine.ctx, stage.engine.ctx.line(LINE)!);
    expect(detail.recent.map((row) => row.item.ref)).toEqual(["#7", "#6", "#5", "#4", "#3", "#2"]);
  });

  it("says a line that spent its limit for the day has, and offers nothing to give it", async () => {
    const stage = await readyOn({ line: { limits: { at_once: 1, a_day: 1 } } });
    stage.fake.script(BUILD, { usd: 1.2 });
    await comeOut(stage, 1);
    expect(shown(stage.engine).limits.a_day.reached).toBe(true);
    expect(now(stage.engine)).toEqual({
      headline: "Issues to pull requests is on, and has spent its limit.",
      means: "The line has spent its $1 for today. It starts again tomorrow.",
      action: null,
      second: null,
    });
  });
});

describe("a try and its issues, in the words of the pages", () => {
  it("says how many issues of a running try are done, and that an issue of it is a rehearsal while it is worked on", async () => {
    const { fake, engine } = await ready();
    fake.script(TRIAGE, { end: "send_back", why: "Not clear." }, 1);
    fake.script(BUILD, { seconds: 900 }, 2);
    const started = await tryLine(engine, LINE, { items: [1, 2] });
    await pass(fake, engine, 60);
    const view = tryState(engine, started.try_id!);
    expect(view).toMatchObject({ done: false, headline: "Sensei is trying Issues to pull requests on 2 issues. 1 of 2 is done." });
    const live = view.items.find((item) => item.number === 2)!.item_id!;
    const read = () => itemDetail(engine.ctx, engine.ctx.store.get(live)!);
    expect(read()).toMatchObject({ headline: "Sensei is working on it, at Build.", means: "This is a try: a rehearsal. Nothing changes on GitHub whatever it does.", after: null });
    await cancelItem(engine, live);
    await pass(fake, engine, 5);
    expect(read()).toMatchObject({ headline: "This was a try. It was cancelled.", means: "Sensei stopped work on it. Nothing was opened." });
  });

  it("says a try of one issue in the singular in every list, and that a failed issue of it was a try", async () => {
    const { fake, engine } = await ready();
    fake.script(BUILD, { end: "fail", why: "The install step ended with an error." }, 3);
    const failed = await tryLine(engine, LINE, { items: [3] });
    await pass(fake, engine, 200);
    expect(triesOf(engine.ctx)[0]).toMatchObject({ id: failed.try_id, said: "Tried on 1 issue: it did not work.", worked: 0, issues: 1 });
    const item = tryState(engine, failed.try_id!).items[0].item_id!;
    expect(itemDetail(engine.ctx, engine.ctx.store.get(item)!)).toMatchObject({ headline: "This was a try. It failed at Build.", after: null });
    expect(itemDetail(engine.ctx, engine.ctx.store.get(item)!).means).toMatch(/Nothing changed on GitHub\.$/);
    const worked = await tryLine(engine, LINE, { items: [4] });
    await pass(fake, engine, 200);
    expect(triesOf(engine.ctx)[0]).toMatchObject({ id: worked.try_id, said: "Tried on 1 issue: it worked." });
  });
});

describe("small words and what the browser keeps", () => {
  it("says of a line that was never turned on that it was not turned on yet, not that it is off", () => {
    expect(lineTone("not_pushed")).toEqual({ tone: "idle", word: "Not turned on yet" });
    expect(lineTone("off").word).toBe("Off");
  });

  it("keeps the newest fifty lines a person hid, and shows one again when asked", () => {
    let hidden = hiddenOf(null);
    for (let n = 1; n <= 60; n++) hidden = hide(hidden, "strip", `line-${n}`);
    expect(hidden.strip).toHaveLength(50);
    expect(hidden.strip[0]).toBe("line-11");
    expect(hidden.strip.at(-1)).toBe("line-60");
    const made = { line: "line-60", at: "made", action: null, second: null } as unknown as PathView;
    const work = parse("/work", "");
    expect(stripShown(made, work, hidden)).toBe(false);
    // Home says that it is hidden, and has the way back.
    expect(stripHidden(made, hidden)).toBe(true);
    expect(stripHidden({ ...made, line: "another" }, hidden)).toBe(false);
    expect(stripHidden({ ...made, at: "done" }, hidden)).toBe(false);
    expect(stripHidden(null, hidden)).toBe(false);
    const again = show(hidden, "strip", "line-60");
    expect(again.strip).toHaveLength(49);
    expect(stripHidden(made, again)).toBe(false);
    expect(stripShown(made, work, again)).toBe(true);
    // What was closed of finished paths is left as it was.
    expect(show(hide(hidden, "done", "line-1"), "strip", "line-60").done).toEqual(["line-1"]);
  });

  it("keeps nothing of a setup when what the browser holds is not a setup", () => {
    for (const kept of [null, "", "null", "[1]", '"fix-it"', "7", "true", "{}", '{"shape":7}', "{not json"]) expect(keptSetupOf(kept), String(kept)).toBeNull();
    expect(keptSetupOf('{"shape":"fix-it","focus":2}')).toEqual({ focus: 2, source: null, repoTyped: "", shape: "fix-it", label: null, name: null });
  });

  it("puts the issue first in the palette when a number is typed, and names Settings for what it is on a server", () => {
    const facts = { lines: [], needsYou: 0, usageOn: false, usageCanSwitch: false, tries: [{ id: "t1", line: LINE, line_name: "Issues to pull requests", said: "Tried on 3 issues: 2 of 3 worked." }] };
    const list = commands(facts);
    const work = workCommands([{ item: { id: "i3", ref: "#3", title: "Issue 3", try: false }, line_name: "Issues to pull requests" }]);
    // The try fits a typed 3 too. The issue of that number comes before it.
    expect(results(list, work, "3").map((one) => one.id)).toEqual(["issue-i3", "try-t1"]);
    expect(results(list, work, "#3")[0].id).toBe("issue-i3");
    // Words: pages, lines and tries first, then the work.
    const byWords = results(list, work, "issues").map((one) => one.id);
    expect(byWords[0]).toBe("try-t1");
    expect(byWords.at(-1)).toBe("issue-i3");

    expect(list.find((one) => one.id === "go-settings")?.label).toBe("Settings");
    expect(commands({ ...facts, server: true }).find((one) => one.id === "go-settings")?.label).toBe("Team and server");
  });

  it("offers in the palette only what the person may do: no new line where lines are not made, nothing that changes a line to someone who only sees", () => {
    const facts = { lines: [], needsYou: 0, usageOn: false, usageCanSwitch: true };
    const does = (list: ReturnType<typeof commands>): string[] => list.filter((one) => one.kind === "Do").map((one) => one.id);
    expect(does(commands(facts))).toEqual(["do-new", "do-stop", "do-usage-on"]);
    // A server that keeps its lines in a folder nobody writes to from here: the rest stays.
    expect(does(commands({ ...facts, mayWrite: false }))).toEqual(["do-stop", "do-usage-on"]);
    expect(does(commands({ ...facts, mayChange: false }))).toEqual([]);
    // They still go everywhere.
    expect(commands({ ...facts, mayChange: false }).filter((one) => one.kind === "Go to").length).toBe(commands(facts).filter((one) => one.kind === "Go to").length);
  });
});
