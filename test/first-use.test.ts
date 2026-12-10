/**
 * The first use: the path from no line to the first pull request, Home on
 * its three questions, the try's verdict, the issue's story, and what the
 * setup and the strip decide in the browser.
 */
import { afterEach, describe, expect, it } from "vitest";
import { answerItem, cancelItem, sendItem } from "../src/actions/items.js";
import { pauseLine, planLine, resumeLine, turnOn } from "../src/actions/lines.js";
import { tryLine, tryState } from "../src/actions/try.js";
import { hadAnIssue, startDemo, type Demo } from "../src/demo/demo.js";
import type { Engine } from "../src/engine/engine.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import { home } from "../src/floor/home.js";
import { itemDetail, stepNow, storyOf, totalsOf } from "../src/floor/items.js";
import { path, pathOfLine } from "../src/floor/path.js";
import { waitsView } from "../src/floor/people.js";
import { proofOf, stepsOf } from "../src/floor/tries.js";
import type { ItemStation, PathView } from "../src/shared/api.js";
import { storyWord } from "../src/web/lib/format.js";
import { addressOf, clock, clockWords, hiddenOf, hide, pathShown, stripOffer, stripShown } from "../src/web/lib/path.js";
import { parse } from "../src/web/lib/route.js";
import { githubPages, keptSetupOf, labelCheck, SETUP_KEY, setupStep, setupTouched, startWords, typedIssues, type KeptSetup } from "../src/web/lib/setup.js";
import { engineFor, fakeWith, shapeLine, startGenba } from "./help.js";

const LINE = "issues-to-prs";
const TRIAGE = "genba-issues-to-prs--triage";
const BUILD = "genba-issues-to-prs--build";

async function ready(on = false): Promise<{ fake: FakeSensei; engine: Engine }> {
  const fake = fakeWith({}, 12);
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

const at = (engine: Engine): PathView => pathOfLine(engine.ctx, engine.ctx.line(LINE)!);
const states = (view: PathView): string => view.steps.map((step) => `${step.id}:${step.state}`).join(" ");
const idOf = (engine: Engine, number: number): string => engine.ctx.store.all().find((item) => item.number === number && !item.try)!.id;

describe("the path from no line to the first pull request", () => {
  it("starts with no line, and its one button sets one up", async () => {
    const fake = fakeWith();
    const engine = engineFor(fake);
    await engine.connect();
    const answer = path(engine.ctx);
    expect(answer).toMatchObject({ others: [], more: 0, path: { line: null, at: "no_line", headline: "There is no line yet.", next: "Next: set up a line.", second: null } });
    expect(answer.path?.action).toEqual({ label: "Set up a line", does: "You choose a repository and what Sensei does with an issue. Nothing runs until you say so.", do: "go", to: { page: "setup", line: null }, needs: "change" });
    expect(states(answer.path!)).toBe("make:now try:ahead turn_on:ahead give:ahead decide:ahead result:ahead");
  });

  it("walks a line from saved to its first pull request, one place at a time", async () => {
    const { fake, engine } = await ready();
    const calls = fake.seen.length;

    // Saved and off: the try is the step, and turning on without one is the smaller way.
    let view = at(engine);
    expect(view).toMatchObject({ at: "made", headline: "Issues to pull requests is saved. It is off.", next: "Next: try Issues to pull requests on a few issues." });
    expect(view.action).toMatchObject({ label: "Try it on a few issues", do: "go", to: { page: "setup", line: LINE }, needs: "change" });
    expect(view.second).toMatchObject({ label: "Turn it on without a try", do: "turn_on", needs: "change" });
    expect(states(view)).toBe("make:done try:now turn_on:ahead give:ahead decide:ahead result:ahead");
    expect(path(engine.ctx).path?.line).toBe(LINE);

    // A try that runs: nothing to do but watch it.
    const started = await tryLine(engine, LINE, { items: [1, 2] });
    await engine.watcher.round();
    view = at(engine);
    expect(view).toMatchObject({ at: "trying", headline: "Sensei is trying Issues to pull requests on 2 issues.", second: null });
    expect(view.action).toMatchObject({ label: "Watch the try", to: { page: "try", id: started.try_id } });

    // The try worked: turn it on.
    await pass(fake, engine, 200);
    view = at(engine);
    expect(view).toMatchObject({ at: "tried", headline: "The try worked on 2 of 2 issues.", next: "Next: turn on Issues to pull requests." });
    expect(view.means).toBe("Nothing changed on GitHub: a try is a rehearsal. Turn the line on to have Sensei work for real.");
    expect(view.action).toMatchObject({ label: "Turn the line on", do: "turn_on", needs: "change" });
    expect(view.action?.does).toBe("From then on Sensei works for real on each issue you give it, and asks you before it opens a pull request.");
    expect(view.second).toMatchObject({ label: "See the try", to: { page: "try", id: started.try_id } });
    expect(view.steps[1]).toMatchObject({ id: "try", state: "done", said: "Tried on 2 issues: 2 of 2 worked.", to: { page: "try", id: started.try_id } });
    expect(states(view)).toBe("make:done try:done turn_on:now give:ahead decide:ahead result:ahead");

    // On, with no issue yet: give it one.
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    view = at(engine);
    expect(view).toMatchObject({ at: "on", headline: "Issues to pull requests is on. It has no issue yet.", next: "Next: give Issues to pull requests its first issue." });
    expect(view.means).toBe("It starts by itself when an issue gets the label genba on GitHub. You can also start one from here.");
    expect(view.action).toMatchObject({ label: "Give it an issue", to: { page: "setup", line: LINE }, needs: "answer" });
    expect(states(view)).toBe("make:done try:done turn_on:done give:now decide:ahead result:ahead");

    // The first issue is being worked on: the step of giving is ticked, and the one that comes is lit.
    await sendItem(engine, LINE, 3);
    await engine.watcher.round();
    expect(at(engine)).toMatchObject({ at: "working", headline: "#3 waits to start.", action: null });
    await pass(fake, engine, 1);
    view = at(engine);
    expect(view).toMatchObject({ at: "working", headline: "Sensei is working on #3.", action: null });
    expect(view.means).toBe("There is nothing to do. When the change is ready it waits for you here, before any pull request is opened.");
    expect(view.second).toMatchObject({ label: "Watch #3", to: { page: "item", id: idOf(engine, 3) } });
    expect(view.item).toMatchObject({ item: { ref: "#3" }, try_id: null });
    expect(states(view)).toBe("make:done try:done turn_on:done give:done decide:now result:ahead");
    expect(view.steps[3]).toMatchObject({ said: "It started on #3.", to: { page: "item", id: idOf(engine, 3) } });
    expect(view.steps[4].said).toBe("Not yet. Sensei is still working.");

    // It waits for the person.
    await pass(fake, engine, 200);
    view = at(engine);
    expect(view).toMatchObject({ at: "waiting", headline: "#3 is waiting for you.", next: "#3 is waiting for you.", second: null });
    expect(view.means).toBe("Sensei made a change and stopped before opening anything. Nothing happens until you answer.");
    expect(view.action).toEqual({ label: "Look at #3", does: "Opens the issue with what was done, the proof and the three answers.", do: "go", to: { page: "item", id: idOf(engine, 3) }, needs: "answer" });
    expect(states(view)).toBe("make:done try:done turn_on:done give:done decide:now result:ahead");

    // The pull request is open: the path is complete, and says how to go on.
    await answerItem(engine, idOf(engine, 3), { decision: "approve" });
    await pass(fake, engine, 200);
    view = at(engine);
    expect(view.at).toBe("done");
    expect(view.headline).toMatch(/^Issues to pull requests opened its first pull request: #\d+\.$/);
    expect(view.means).toBe("What is left is yours: read it and merge it on GitHub. The issue closes then.");
    expect(view.action).toMatchObject({ label: "Open it on GitHub", to: { page: "url", url: expect.stringMatching(/^https:\/\/github\.com\/acme\/app\/pull\/\d+$/) } });
    expect(view.second).toMatchObject({ label: "See what was done on #3", to: { page: "item", id: idOf(engine, 3) } });
    expect(view.pull).toMatchObject({ number: expect.any(Number) });
    expect(view.after).toEqual([
      "From now on, put the label genba on an issue, or start one from the line's page. Sensei works on it and asks in Needs you before it opens a pull request.",
      "Home says what needs you, what is being worked on and what was done. Numbers says what it costs.",
    ]);
    expect(states(view)).toBe("make:done try:done turn_on:done give:done decide:done result:done");

    // The path is read from what Genba keeps. Reading it asks Sensei nothing.
    const before = fake.seen.length;
    path(engine.ctx);
    home(engine.ctx);
    expect(fake.seen.length).toBe(before);
    expect(before).toBeGreaterThan(calls);
  });

  it("leaves the path a day after the first pull request, and the setup page still reads the line", async () => {
    const { fake, engine } = await ready(true);
    await sendItem(engine, LINE, 1);
    await pass(fake, engine, 200);
    await answerItem(engine, idOf(engine, 1), { decision: "approve" });
    await pass(fake, engine, 200);
    expect(path(engine.ctx).path?.at).toBe("done");
    await pass(fake, engine, 25 * 3600);
    expect(path(engine.ctx)).toEqual({ path: null, others: [], more: 0 });
    expect(at(engine).at).toBe("done");
  });

  it("says a line was turned on without a try, and what stopped its first issue", async () => {
    const { fake, engine } = await ready(true);
    expect(at(engine).steps[1]).toMatchObject({ id: "try", state: "skipped", said: "Skipped: it was turned on without a try." });
    fake.script(TRIAGE, { end: "send_back", why: "Not clear." }, 4);
    await sendItem(engine, LINE, 4);
    await pass(fake, engine, 200);
    const view = at(engine);
    expect(view).toMatchObject({ at: "stopped", headline: "#4 was stopped at Triage.", means: "Not clear. No pull request was opened.", next: "#4 ended with no pull request." });
    expect(view.action).toMatchObject({ label: "See why", to: { page: "item", id: idOf(engine, 4) } });
    expect(view.second).toMatchObject({ label: "Give it another issue", needs: "answer" });
  });

  it("says a try that worked on nothing, and offers to see why before anything else", async () => {
    const { fake, engine } = await ready();
    fake.script(TRIAGE, { end: "send_back", why: "Not clear." }, 1);
    const started = await tryLine(engine, LINE, { items: [1] });
    await pass(fake, engine, 200);
    const view = at(engine);
    expect(view).toMatchObject({ at: "tried_none", headline: "The try did not work on the issue." });
    expect(view.action).toMatchObject({ label: "See why", to: { page: "try", id: started.try_id } });
    expect(view.second).toMatchObject({ label: "Try other issues", to: { page: "setup", line: LINE }, needs: "change" });
    expect(states(view)).toBe("make:done try:now turn_on:ahead give:ahead decide:ahead result:ahead");
  });

  it("is answered by GET /api/path and GET /api/home, for one line too", async () => {
    const genba = await startGenba(fakeWith({}, 4));
    try {
      genba.engine.ctx.folder.write(LINE, shapeLine().text);
      const all = await genba.api("GET", "/api/path");
      expect(all.status).toBe(200);
      expect(all.json).toMatchObject({ path: { line: LINE, at: "made" }, others: [], more: 0 });
      expect((await genba.api("GET", `/api/path?line=${LINE}`)).json).toMatchObject({ path: { line: LINE, at: "made" } });
      expect((await genba.api("GET", "/api/path?line=nope")).status).toBe(404);
      const front = await genba.api("GET", "/api/home");
      expect(front.status).toBe(200);
      expect(front.json).toMatchObject({ lines: 1, path: { at: "made" }, needs: { for_you: 0, items: [] }, working: { items: [], more: 0 }, did: { items: [] } });
    } finally {
      await genba.close();
    }
  });
});

describe("Home on its three questions", () => {
  it("says why each part is empty, in words for the state the lines are in", async () => {
    const fake = fakeWith();
    const engine = engineFor(fake);
    await engine.connect();
    expect(home(engine.ctx)).toMatchObject({
      lines: 0,
      needs: { for_you: 0, idle: "Sensei asks here when a line is on and a change is ready." },
      working: { items: [], idle: "Nothing is being worked on. There is no line yet." },
      did: { items: [], idle: "Nothing has ended yet. Pull requests, stopped issues and tries are listed here." },
    });
    engine.ctx.folder.write(LINE, shapeLine().text);
    expect(home(engine.ctx).working.idle).toBe("Nothing is being worked on. No line is on, so nothing starts.");
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(home(engine.ctx)).toMatchObject({
      needs: { idle: "Sensei asks here when a change is ready and it needs your answer." },
      working: { idle: "Nothing is being worked on. Issues to pull requests starts when an issue gets the label genba, or when you give it one." },
    });
    // A paused line starts nothing, so Home does not say what would start it.
    await pauseLine(engine, LINE);
    expect(home(engine.ctx).working.idle).toBe("Nothing is being worked on. Issues to pull requests is paused, so it starts nothing.");
    await resumeLine(engine, LINE);
    expect(home(engine.ctx).working.idle).toBe("Nothing is being worked on. Issues to pull requests starts when an issue gets the label genba, or when you give it one.");
  });

  it("lists what is being worked on, then what ended, tries among it with their try", async () => {
    const { fake, engine } = await ready();
    fake.script(TRIAGE, { end: "send_back", why: "Not clear." }, 2);
    const started = await tryLine(engine, LINE, { items: [1, 2] });
    await engine.watcher.round();
    let front = home(engine.ctx);
    expect(front.working.items.map((work) => [work.item.ref, work.try_id])).toEqual(expect.arrayContaining([["#1", started.try_id], ["#2", started.try_id]]));
    expect(front.did.items).toEqual([]);

    await pass(fake, engine, 200);
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    await sendItem(engine, LINE, 3);
    await pass(fake, engine, 200);
    await answerItem(engine, idOf(engine, 3), { decision: "approve" });
    await pass(fake, engine, 200);
    front = home(engine.ctx);
    expect(front.working.items).toEqual([]);
    const did = Object.fromEntries(front.did.items.map((one) => [`${one.item.ref}${one.item.try ? " try" : ""}`, one]));
    expect(did["#3"]).toMatchObject({ result: "pull_request", words: expect.stringMatching(/^Opened pull request #\d+$/), try_id: null, pull: { url: expect.stringContaining("/pull/") } });
    expect(did["#1 try"]).toMatchObject({ result: "done", words: "A try: it worked. Nothing was opened.", try_id: started.try_id });
    expect(did["#2 try"]).toMatchObject({ result: "stopped", words: "A try: stopped at Triage", why: "Not clear.", try_id: started.try_id });
    // Newest first.
    expect(front.did.items[0].item.ref).toBe("#3");
  });

  it("names the issue that waits once, in the path, with what Needs you counts", async () => {
    const { fake, engine } = await ready(true);
    await sendItem(engine, LINE, 1);
    await pass(fake, engine, 200);
    const front = home(engine.ctx);
    expect(front.needs).toMatchObject({ for_you: 1, for_others: 0 });
    expect(front.needs.items).toHaveLength(1);
    expect(front.path?.item?.item.id).toBe(front.needs.items[0].id);
  });
});

describe("a try, as its page says it", () => {
  it("says what it did, what it did not do, and the one next step, for every way it ends", async () => {
    const { fake, engine } = await ready();
    fake.script(TRIAGE, { end: "send_back", why: "Not clear." }, 2);
    fake.script(BUILD, { end: "fail", why: "The install step ended with an error." }, 3);
    // Triage says what it read on both issues that get past it. Build says what it proved on the one it finishes.
    fake.script(TRIAGE, { evidence: ["Read the issue and its comments"] }, 1);
    fake.script(TRIAGE, { evidence: ["Read the issue and its comments"] }, 3);
    fake.script(BUILD, { check: { summary: "226 existing tests pass. 1 new test passes, and fails without the change.", level: "proven" } }, 1);
    const started = await tryLine(engine, LINE, { items: [1, 2, 3] });
    await pass(fake, engine, 1);
    let view = tryState(engine, started.try_id!);
    expect(view).toMatchObject({ done: false, headline: "Sensei is trying Issues to pull requests on 3 issues.", means: "Nothing changes on GitHub during a try. This page updates by itself.", did_not: null, next: null, line_on: false });
    expect(view.usual).toBe("A try usually takes a few minutes for each issue.");
    expect(view.items[0]).toMatchObject({ result: "working", sentence: "Triage is working on it." });
    expect(view.items[0].steps.map((step) => [step.name, step.words])).toEqual([["Triage", "working"], ["Build", "ahead"], ["Review", "not asked in a try"]]);

    await pass(fake, engine, 200);
    view = tryState(engine, started.try_id!);
    expect(view).toMatchObject({ done: true, headline: "It worked on 1 of 3 issues.", usual: null, line_on: false });
    expect(view.means).toBe("For 1, Sensei made a change that passed the line's checks. 1 was stopped by a step of the line. 1 failed. Each card says why.");
    expect(view.did_not).toBe("Nothing changed on GitHub. No pull request was opened and the issues are as they were. A try is a rehearsal.");
    expect(view.next).toMatchObject({ label: "Turn the line on", do: "turn_on", needs: "change" });
    expect(view.items.map((item) => [item.number, item.result, item.sentence, item.why])).toEqual([
      [1, "would_open", "Sensei made the change in 1 file. For real, it would open a pull request.", null],
      [2, "stopped", "Triage stopped it.", "Not clear."],
      [3, "failed", "It failed at Build.", expect.stringContaining("The install step ended with an error.")],
    ]);
    // Under the issue that worked: what the step that made the change proved, not what Triage read.
    expect(view.items[0].checked).toBe("226 existing tests pass. 1 new test passes, and fails without the change.");
    // Under the one that failed at Build: nothing of what Triage checked.
    expect(view.items[2].checked).toBeNull();
    expect(view.items[2].steps.map((step) => step.words)).toEqual(["done", "failed here", "not asked in a try"]);
    expect(view.items[1].steps.map((step) => step.words)).toEqual(["stopped here", "skipped", "not asked in a try"]);
    // Each station says what became of the issues at it. The person is never asked, so that step is not done.
    expect(view.stations.map((station) => [station.name, station.said, station.got_through])).toEqual([
      ["Triage", "2 of 3 done, 1 stopped", 2],
      ["Build", "1 of 3 done, 1 failed", 1],
      ["Review", "not asked in a try", 0],
    ]);

    // Once the line is on, the next step of the same try is to give it an issue.
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(tryState(engine, started.try_id!)).toMatchObject({ line_on: true, next: { label: "Give it an issue", do: "go", to: { page: "setup", line: LINE }, needs: "answer" } });
  });

  it("says a try of one issue in the singular, and one that worked on nothing", async () => {
    const { fake, engine } = await ready();
    const one = await tryLine(engine, LINE, { items: [1] });
    await pass(fake, engine, 200);
    expect(tryState(engine, one.try_id!)).toMatchObject({ headline: "It worked on the issue.", means: "Sensei made a change that passed the line's checks." });

    fake.script(TRIAGE, { end: "send_back", why: "Not clear." }, 2);
    fake.script(TRIAGE, { end: "send_back", why: "Not clear either." }, 3);
    const none = await tryLine(engine, LINE, { items: [2, 3] });
    await pass(fake, engine, 200);
    const view = tryState(engine, none.try_id!);
    expect(view).toMatchObject({ headline: "It worked on none of the 2 issues.", means: "2 were stopped by a step of the line. Each card says why." });
    expect(view.next).toMatchObject({ label: "Try other issues", do: "go", needs: "change" });
    // The line took a known time before, so the next try says it.
    const again = await tryLine(engine, LINE, { items: [4] });
    await engine.watcher.round();
    expect(tryState(engine, again.try_id!).usual).toMatch(/^One issue of this line took about .+\.$/);
  });

  it("says a cancelled try as cancelled, and counts nothing of it as what an issue costs", async () => {
    const { fake, engine } = await ready();
    fake.script(BUILD, { seconds: 900 }, 1);
    const started = await tryLine(engine, LINE, { items: [1] });
    await pass(fake, engine, 30);
    const live = tryState(engine, started.try_id!);
    expect(live.done).toBe(false);
    await cancelItem(engine, live.items[0].item_id!);
    await pass(fake, engine, 5);
    const view = tryState(engine, started.try_id!);
    expect(view).toMatchObject({ done: true, headline: "The try was cancelled.", means: "Sensei stopped work on every issue of it.", from_here: "What an issue costs is known once one has finished." });
    expect(view.items[0]).toMatchObject({ result: "cancelled", sentence: "It was cancelled." });
    expect(at(engine).at).toBe("tried_none");
  });

  it("says no step of a cancelled issue is still working, whatever was last read of it", () => {
    const station = (id: string, kind: string, state: ItemStation["state"]): ItemStation => ({ id, name: id, kind, state, seconds: null }) as ItemStation;
    // The steps were read while Build worked. The issue was cancelled after that.
    const stale = [station("triage", "agent", "passed"), station("build", "repo", "working"), station("review", "person", "ahead")];
    expect(stepsOf({ state: "cancelled", station: "build" }, stale, true).map((step) => step.words)).toEqual(["done", "cancelled", "not asked in a try"]);
    // Cancelled before the step it was at was read at all.
    const early = [station("triage", "agent", "ahead"), station("build", "repo", "ahead"), station("review", "person", "ahead")];
    expect(stepsOf({ state: "cancelled", station: "triage" }, early, true).map((step) => step.words)).toEqual(["cancelled", "not reached", "not asked in a try"]);
    // One that still runs says where it is.
    expect(stepsOf({ state: "working", station: "triage" }, early, false).map((step) => step.words)).toEqual(["working", "ahead", "not asked in a try"]);
  });

  it("takes the proof from the step that made the change, else from the step it ended at", () => {
    const station = (id: string, kind: ItemStation["kind"], evidence: string[]): ItemStation =>
      ({ id, name: id, kind, state: "passed", run_id: null, on_sensei: null, started_at: null, finished_at: null, seconds: null, cost_usd: null, tries: 0, doing: null, progress: null, summary: null, evidence, not_sure: [], why: null }) as ItemStation;
    const triage = station("triage", "agent", ["Read the issue and its comments"]);
    expect(proofOf([triage, station("build", "repo", ["226 tests pass"])], "build")).toBe("226 tests pass");
    expect(proofOf([triage, station("build", "repo", [])], "build")).toBeNull();
    expect(proofOf([triage, station("build", "repo", [])], "triage")).toBe("Read the issue and its comments");
  });
});

describe("the page of one issue, as a story", () => {
  it("says where a real issue stands at each moment, and what happens after", async () => {
    const { fake, engine } = await ready(true);
    await sendItem(engine, LINE, 1);
    await engine.watcher.round();
    const id = idOf(engine, 1);
    const read = () => itemDetail(engine.ctx, engine.ctx.store.get(id)!);
    expect(read()).toMatchObject({ headline: "It waits to start.", means: "Sensei starts on it when the line has room.", after: null });
    await pass(fake, engine, 1);
    expect(read()).toMatchObject({
      headline: "Sensei is working on it, at Triage.",
      means: "There is nothing to do. This page updates by itself.",
      after: "When the change is ready it waits for a person here, before any pull request is opened.",
      try_id: null,
    });

    await pass(fake, engine, 200);
    const waiting = read();
    expect(waiting).toMatchObject({ headline: "It is waiting for you.", means: "Sensei made a change and stopped before opening anything. It asks first.", after: "Nothing happens until you answer." });
    // Each answer says what it does.
    expect(waiting.question?.choices.map((choice) => [choice.decision, choice.label, choice.does])).toEqual([
      ["approve", "Open it", "Sensei opens a pull request on GitHub with this change."],
      ["correct", "Say what to change", "Sensei works on it again with your words, then asks you again."],
      ["reject", "Do not open it", "The change is dropped and nothing is opened. The issue stays as it is."],
    ]);

    // Someone who may only see is told that it waits, and not that they can answer.
    const item = engine.ctx.store.get(id)!;
    expect(storyOf(item, engine.ctx.line(LINE), "Review", waitsView(engine.ctx, item), null, false)).toEqual({
      headline: "It is waiting for a person.",
      means: "Sensei made a change and stopped before opening anything. It asks first.",
      after: "Nothing happens until it is answered.",
    });

    await answerItem(engine, id, { decision: "approve" });
    await pass(fake, engine, 200);
    const out = read();
    expect(out.headline).toMatch(/^It opened pull request #\d+\.$/);
    expect(out).toMatchObject({ means: "The pull request is open on GitHub.", after: "What is left is yours: read it and merge it on GitHub. The issue closes then." });
  });

  it("says an issue of a try was a rehearsal, and leads back to its try", async () => {
    const { fake, engine } = await ready();
    fake.script(TRIAGE, { end: "send_back", why: "Not clear." }, 2);
    const started = await tryLine(engine, LINE, { items: [1, 2] });
    await pass(fake, engine, 200);
    const view = tryState(engine, started.try_id!);
    const read = (number: number) => itemDetail(engine.ctx, engine.ctx.store.get(view.items.find((item) => item.number === number)!.item_id!)!);
    expect(read(1)).toMatchObject({
      try: true,
      try_id: started.try_id,
      headline: "This was a try, and it worked.",
      means: "Sensei made the change as a rehearsal. Nothing changed on GitHub: no pull request was opened and the issue is as it was.",
      after: "To have this done for real, turn the line on and give it this issue.",
    });
    expect(read(2)).toMatchObject({ try_id: started.try_id, headline: "This was a try. Triage stopped it.", means: "Not clear. Nothing changed on GitHub.", after: "Change the line or pick another issue, then try again." });
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(read(1).after).toBe("The line is on. Give it this issue to have the work done for real.");
  });

  it("names the step that works now, and the next one between two steps", () => {
    const station = (id: string, state: ItemStation["state"]): ItemStation => ({ id, name: id, state }) as ItemStation;
    const item = (state: string, at: string) => ({ state, station: at }) as Parameters<typeof stepNow>[0];
    expect(stepNow(item("working", "triage"), [station("triage", "passed"), station("build", "working")])?.id).toBe("build");
    expect(stepNow(item("working", "triage"), [station("triage", "passed"), station("build", "ahead")])?.id).toBe("build");
    expect(stepNow(item("working", "triage"), [station("triage", "working"), station("build", "ahead")])?.id).toBe("triage");
    expect(stepNow(item("working", "build"), [station("triage", "passed"), station("build", "passed")])?.id).toBe("build");
    expect(stepNow(item("sent_back", "triage"), [station("triage", "sent_back"), station("build", "skipped")])?.id).toBe("triage");
  });

  it("never says an issue cost less, or was worked on for less, than the steps listed under it", () => {
    const station = (kind: string, seconds: number | null, cost: number | null): ItemStation => ({ kind, seconds, cost_usd: cost }) as ItemStation;
    // While an issue is on its way Sensei's own total trails its steps.
    expect(totalsOf({ cost_usd: 0, worked_s: 0 }, [station("agent", 4, 0.08), station("agent", null, null), station("person", 90, null)])).toEqual({ cost_usd: 0.08, worked_s: 4 });
    expect(totalsOf({ cost_usd: 0.75, worked_s: 19 }, [station("agent", 4, 0.05), station("agent", 15, 0.7)])).toEqual({ cost_usd: 0.75, worked_s: 19 });
    expect(totalsOf({ cost_usd: 2, worked_s: 60 }, [station("agent", 4, 0.05)])).toEqual({ cost_usd: 2, worked_s: 60 });
  });

  it("says the word at the top in plain words, and that a try was one", () => {
    expect(storyWord("out", false, true)).toBe("Pull request opened");
    expect(storyWord("out", false, false)).toBe("Done");
    expect(storyWord("sent_back", false, false)).toBe("Stopped");
    expect(storyWord("needs_person", false, false)).toBe("Waits for a person");
    expect(storyWord("out", true, false)).toBe("A try: worked");
    expect(storyWord("sent_back", true, false)).toBe("A try: stopped");
    expect(storyWord("working", true, false)).toBe("A try: working");
    expect(storyWord("cancelled", true, false)).toBe("A try: cancelled");
  });
});

describe("the demo of the first run", () => {
  const demos: Demo[] = [];
  afterEach(() => {
    for (const demo of demos.splice(0)) demo.stop();
  });

  it("leaves the first issue of a line to the person who made it, and adds its own after", async () => {
    const demo = await startDemo({ scene: "first", version: "0.1.0", env: {}, feed: false });
    demos.push(demo);
    const { engine, fake } = demo;
    await engine.saveKey("amfs_made_up_for_the_demo_0000000000");
    engine.ctx.folder.write(LINE, shapeLine().text);
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    const runs = (): number => fake.world.runs.size;

    // On, and never given an issue: the demo gives it none, however often it comes by.
    const before = runs();
    demo.feed();
    demo.feed();
    expect(runs()).toBe(before);
    expect(hadAnIssue(engine, LINE)).toBe(false);

    // A try is not an issue of the line.
    await tryLine(engine, LINE, { items: [471] });
    await engine.watcher.round();
    expect(hadAnIssue(engine, LINE)).toBe(false);
    const tried = runs();
    demo.feed();
    expect(runs()).toBe(tried);

    // Once the person gave it one, the demo keeps it moving.
    await sendItem(engine, LINE, 472);
    await engine.watcher.round();
    expect(hadAnIssue(engine, LINE)).toBe(true);
    const given = runs();
    demo.feed();
    expect(runs()).toBeGreaterThan(given);
  });
});

describe("what the browser decides about the path", () => {
  const view = (over: Partial<PathView> = {}): PathView => ({
    line: LINE,
    line_name: "Issues to pull requests",
    at: "made",
    headline: "",
    means: "",
    action: { label: "Try it on a few issues", does: "", do: "go", to: { page: "setup", line: LINE }, needs: "change" },
    second: null,
    steps: [],
    next: "",
    item: null,
    pull: null,
    after: [],
    key: `${LINE}:made`,
    ...over,
  });
  const none = hiddenOf(null);

  it("leads each link of the path to its page, and follows only addresses of the web", () => {
    expect(addressOf({ page: "setup", line: null })).toEqual({ href: "/start", outside: false });
    expect(addressOf({ page: "setup", line: LINE })).toEqual({ href: `/start?line=${LINE}`, outside: false });
    expect(addressOf({ page: "try", id: "t1" })).toEqual({ href: "/tries/t1", outside: false });
    expect(addressOf({ page: "item", id: "i1" })).toEqual({ href: "/items/i1", outside: false });
    expect(addressOf({ page: "line", id: LINE })).toEqual({ href: `/lines/${LINE}`, outside: false });
    // A line's file and what it may do are tabs of its page. The lists are pages of their own.
    expect(addressOf({ page: "line", id: LINE, tab: "rules" })).toEqual({ href: `/lines/${LINE}?tab=rules`, outside: false });
    expect(addressOf({ page: "line", id: LINE, tab: "may" })).toEqual({ href: `/lines/${LINE}?tab=may`, outside: false });
    expect(addressOf({ page: "lines" })).toEqual({ href: "/lines", outside: false });
    expect(addressOf({ page: "work", line: LINE })).toEqual({ href: `/work?line=${LINE}`, outside: false });
    expect(addressOf({ page: "work" })).toEqual({ href: "/work", outside: false });
    expect(addressOf({ page: "needs_you", at: LINE })).toEqual({ href: `/needs-you?at=${LINE}`, outside: false });
    expect(addressOf({ page: "url", url: "https://github.com/acme/app/pull/1" })).toEqual({ href: "https://github.com/acme/app/pull/1", outside: true });
    expect(addressOf({ page: "url", url: "javascript:alert(1)" })).toEqual({ href: "/", outside: false });
  });

  it("shows the strip on every page but the ones that say the next step themselves", () => {
    const shown = (address: string, path: PathView | null = view()): boolean => stripShown(path, parse(address), none);
    for (const address of ["/numbers", "/needs-you", "/work", "/lines", "/sources", "/settings/repositories", "/settings", "/items/i1"]) expect(shown(address), address).toBe(true);
    for (const address of ["/", "/start", `/start?line=${LINE}`, "/tries/t1", "/no-such-page"]) expect(shown(address), address).toBe(false);
    // The page of the line the path is about says the next step as its own headline. Its other tabs, its
    // steps and the page of another line do not, so the strip is there.
    expect(shown(`/lines/${LINE}`)).toBe(false);
    for (const address of [`/lines/${LINE}?tab=rules`, `/lines/${LINE}?tab=may`, `/lines/${LINE}/steps/build`, "/lines/another-line"]) expect(shown(address), address).toBe(true);
    // The issue of a try has the next step as its own button: a second one above it would be one too many.
    expect(stripShown(view(), parse("/items/i1"), none, true)).toBe(false);
    // Gone once the first pull request is open, and when no line is in setup.
    expect(shown("/numbers", view({ at: "done" }))).toBe(false);
    expect(shown("/numbers", null)).toBe(false);
    // The issue the strip leads to says it itself. Another issue's page still has the strip.
    const waits = view({ at: "waiting", action: { label: "Look at #3", does: "", do: "go", to: { page: "item", id: "i3" }, needs: "answer" } });
    expect(shown("/items/i3", waits)).toBe(false);
    expect(shown("/items/i4", waits)).toBe(true);
    const works = view({ at: "working", action: null, second: { label: "Watch #3", does: "", do: "go", to: { page: "item", id: "i3" }, needs: null } });
    expect(shown("/items/i3", works)).toBe(false);
  });

  it("offers on the strip the next thing to do, else the smaller way on, and nothing when there is neither", () => {
    const next = view();
    expect(stripOffer(next)?.label).toBe("Try it on a few issues");
    const watch = { label: "Watch #3", does: "", do: "go" as const, to: { page: "item" as const, id: "i3" }, needs: null };
    expect(stripOffer(view({ action: null, second: watch }))).toEqual(watch);
    // With both, the main one. The strip draws it as a plain button: the filled one is the page's own.
    expect(stripOffer(view({ second: watch }))?.label).toBe("Try it on a few issues");
    expect(stripOffer(view({ action: null, second: null }))).toBeNull();
  });

  it("remembers what a person hid, for that line only, and reads anything else as nothing hidden", () => {
    const hidden = hide(none, "strip", LINE);
    expect(stripShown(view(), parse("/numbers"), hidden)).toBe(false);
    expect(stripShown(view({ line: "other" }), parse("/numbers"), hidden)).toBe(true);
    expect(hiddenOf(JSON.stringify(hidden))).toEqual({ strip: [LINE], done: [] });
    expect(hide(hidden, "strip", LINE).strip).toEqual([LINE]);
    for (const kept of ["not json", "null", "[]", '{"strip": "x", "done": [1, null]}']) expect(hiddenOf(kept), kept).toEqual({ strip: [], done: [] });
    // Home always shows a path that is not complete. A complete one stays until it is closed.
    expect(pathShown(view(), hide(none, "done", LINE))).toBe(true);
    expect(pathShown(view({ at: "done" }), none)).toBe(true);
    expect(pathShown(view({ at: "done" }), hide(none, "done", LINE))).toBe(false);
    expect(pathShown(null, none)).toBe(false);
  });

  it("counts a clock up from when the work began", () => {
    const from = "2026-12-04T10:00:00Z";
    const after = (seconds: number): number => Date.parse(from) + seconds * 1000;
    expect(clock(from, after(7))).toBe("0:07");
    expect(clock(from, after(272))).toBe("4:32");
    expect(clock(from, after(3729))).toBe("1:02:09");
    expect(clock(from, after(-5))).toBe("0:00");
    expect(clock(null, after(5))).toBe("");
    expect(clock("not a date", after(5))).toBe("");
    expect(clockWords(from, after(272))).toBe("4 minutes 32 seconds");
    expect(clockWords(from, after(1))).toBe("1 second");
  });
});

describe("what the setup decides in the browser", () => {
  it("opens at the step the line is at, never at a blank form", () => {
    expect(setupStep("no_line")).toBe(1);
    for (const place of ["made", "problems", "trying", "tried_none"] as const) expect(setupStep(place), place).toBe(3);
    expect(setupStep("tried")).toBe(4);
    for (const place of ["on", "held", "working", "waiting", "waiting_other", "stopped", "done"] as const) expect(setupStep(place), place).toBe(5);
  });

  it("says whether the repository has the label that starts the line", () => {
    const labels = ["bug", "Genba"];
    expect(labelCheck("", labels, "acme/app")).toEqual({ state: "none", sentence: "With no label, the line starts only on the issues you give it here." });
    expect(labelCheck("genba", labels, "acme/app")).toEqual({ state: "there", sentence: "acme/app has the label genba." });
    expect(labelCheck("ready", labels, "acme/app")).toEqual({ state: "missing", sentence: "acme/app has no label ready yet. Make it on GitHub, or pick a label it has. Genba cannot make one." });
    expect(labelCheck("genba", null, "acme/app")).toEqual({ state: "not_known", sentence: "Genba could not read the labels of acme/app. Check on GitHub that it has the label genba." });
    // Genba reads the first hundred. A label that is not among them may still be there.
    const many = Array.from({ length: 100 }, (_, index) => `label-${index}`);
    expect(labelCheck("genba", many, "acme/app")).toEqual({ state: "not_seen", sentence: "genba is not among the first 100 labels of acme/app, which is all Genba can read. Check it on GitHub." });
  });

  it("reads the issue numbers a person typed, and knows the repository's pages on GitHub", () => {
    expect(typedIssues("#12, 15 and 12", 5)).toEqual([12, 15]);
    expect(typedIssues("nothing here", 5)).toEqual([]);
    expect(typedIssues("1 2 3 4 5 6 7", 3)).toEqual([1, 2, 3]);
    expect(githubPages("acme/app")).toEqual({ issues: "https://github.com/acme/app/issues", labels: "https://github.com/acme/app/labels" });
  });

  it("words the button that starts work for its state: with no issue ticked it says what to do first", () => {
    expect(startWords("Try it on", [])).toBe("Tick an issue first");
    expect(startWords("Start on", [])).toBe("Tick an issue first");
    expect(startWords("Try it on", [7])).toBe("Try it on 1 issue");
    expect(startWords("Try it on", [7, 9, 12])).toBe("Try it on 3 issues");
    // For real, one issue is named by its number: that is the one that starts.
    expect(startWords("Start on", [471])).toBe("Start on #471");
    expect(startWords("Start on", [471, 472])).toBe("Start on 2 issues");
  });

  it("keeps the choices of the first two steps in the browser until the line is saved, and reads anything else as nothing kept", () => {
    const chosen: KeptSetup = { focus: 2, source: "src-1", repoTyped: "", shape: "bugs-first", label: "bug", name: "Bugs, mine" };
    expect(keptSetupOf(JSON.stringify(chosen))).toEqual(chosen);
    // What was not touched stays untouched: the shape's own label and name are used.
    expect(keptSetupOf('{"shape":"fix-it"}')).toEqual({ focus: 1, source: null, repoTyped: "", shape: "fix-it", label: null, name: null });
    expect(keptSetupOf('{"shape":"fix-it","focus":7,"source":12,"label":["x"]}')).toEqual({ focus: 1, source: null, repoTyped: "", shape: "fix-it", label: null, name: null });
    for (const kept of [null, "", "not json", "null", "[]", "7", '{"focus":2}', '{"shape":""}', '{"shape":5}']) expect(keptSetupOf(kept), String(kept)).toBeNull();
    // Long text is cut, so a browser's store cannot be filled through it.
    expect(keptSetupOf(JSON.stringify({ ...chosen, name: "n".repeat(500), label: "l".repeat(500) }))).toMatchObject({ name: "n".repeat(80), label: "l".repeat(100) });
    expect(SETUP_KEY).toBe("genba.setup");
  });

  it("says a setup is not saved yet only once a person chose something", () => {
    const untouched: KeptSetup = { focus: 1, source: null, repoTyped: "", shape: "fix-it", label: null, name: null };
    expect(setupTouched(untouched)).toBe(false);
    expect(setupTouched({ ...untouched, repoTyped: "   " })).toBe(false);
    for (const change of [{ focus: 2 as const }, { source: "src-1" }, { repoTyped: "acme/app" }, { shape: "bugs-first" }, { label: "" }, { name: "Mine" }]) {
      expect(setupTouched({ ...untouched, ...change }), JSON.stringify(change)).toBe(true);
    }
    // The first shape is the one the page opens with.
    expect(setupTouched({ ...untouched, shape: "only-sort" }, "only-sort")).toBe(false);
  });
});
