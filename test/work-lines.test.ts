/**
 * The pages a person reaches from the top bar after Home: Work (everything
 * that ran), a line's own page (how it stands and the one thing to do),
 * and Numbers (why it is empty, and that tries are not counted). Each is
 * built from what Genba keeps, and asks Sensei nothing.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { answerItem, sendItem } from "../src/actions/items.js";
import { pauseLine, planLine, resumeLine, turnOff, turnOn } from "../src/actions/lines.js";
import { tryLine } from "../src/actions/try.js";
import type { Engine } from "../src/engine/engine.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import { itemsPage } from "../src/floor/items.js";
import { lineNow, startsWords } from "../src/floor/line.js";
import { floorLine } from "../src/floor/lines.js";
import { lineDetail, numbers } from "../src/floor/pages.js";
import { setupPathOf } from "../src/floor/path.js";
import { triesOf } from "../src/floor/tries.js";
import { workPage, workRow } from "../src/floor/work.js";
import type { LineNow, NumbersResponse } from "../src/shared/api.js";
import { costSentence, endedSentence, farSentence, spendSentence } from "../src/web/lib/numbers.js";
import { ENDED_CHOICES, linesSub, onPill, STEP_EMPTY, tryPill, waysOut, whenWords, withoutTry, workSub, workTone } from "../src/web/lib/work.js";
import { engineFor, fakeWith, shapeLine, startGenba } from "./help.js";

const LINE = "issues-to-prs";
const TRIAGE = "genba-issues-to-prs--triage";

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

const idOf = (engine: Engine, number: number): string => engine.ctx.store.all().find((item) => item.number === number && !item.try)!.id;
const all = (engine: Engine, over: Partial<Parameters<typeof workPage>[1]> = {}) => workPage(engine.ctx, { limit: 50, cursor: 0, ...over });
const now = (engine: Engine): LineNow => {
  const line = engine.ctx.line(LINE)!;
  return lineNow(engine.ctx, line, floorLine(engine.ctx, line));
};

/** A try of two issues where one is stopped, then the line on with one issue that waits and one whose pull request is open. */
async function busy(): Promise<{ fake: FakeSensei; engine: Engine; tryId: string }> {
  const { fake, engine } = await ready();
  fake.script(TRIAGE, { end: "send_back", why: "Not clear." }, 2);
  const started = await tryLine(engine, LINE, { items: [1, 2] });
  await pass(fake, engine, 200);
  await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
  await sendItem(engine, LINE, 3);
  await pass(fake, engine, 200);
  await answerItem(engine, idOf(engine, 3), { decision: "approve" });
  await pass(fake, engine, 200);
  await sendItem(engine, LINE, 4);
  await pass(fake, engine, 200);
  return { fake, engine, tryId: started.try_id! };
}

describe("Work: everything that ran", () => {
  it("says why it is empty: there is no line, or nothing was tried or given yet", async () => {
    const fake = fakeWith();
    const engine = engineFor(fake);
    await engine.connect();
    expect(all(engine)).toMatchObject({ items: [], total: 0, everything: 0, next: null, lines: [], empty: "Nothing has run yet, because there is no line yet. Work is listed here once a line is tried or given an issue." });
    engine.ctx.folder.write(LINE, shapeLine().text);
    expect(all(engine)).toMatchObject({ total: 0, lines: [{ id: LINE, name: "Issues to pull requests" }], empty: "Nothing has run yet. Work is listed here once a line is tried or given an issue." });
    // A filter over nothing is still nothing that ran, not a filter that found nothing.
    expect(all(engine, { ended: "failed" }).empty).toBe("Nothing has run yet. Work is listed here once a line is tried or given an issue.");
  });

  it("lists the lines' own work and the issues of tries together, newest first, each try marked as one", async () => {
    const { fake, engine, tryId } = await busy();
    const before = fake.seen.length;
    const page = all(engine);
    expect(page).toMatchObject({ total: 4, everything: 4, next: null, empty: null });
    expect(page.items.map((row) => [row.item.ref, row.item.try, row.ended, row.result, row.words, row.why, row.try_id])).toEqual([
      ["#4", false, "going", "waiting", "Waiting for you at Review", null, null],
      ["#3", false, "finished", "pull_request", expect.stringMatching(/^Opened pull request #\d+$/), null, null],
      ["#1", true, "finished", "done", "A try: it worked. Nothing was opened.", null, tryId],
      ["#2", true, "stopped", "stopped", "A try: stopped at Triage", "Not clear.", tryId],
    ]);
    expect(page.items[1].pull?.url).toMatch(/^https:\/\/github\.com\/acme\/app\/pull\/\d+$/);
    // Newest first: each row moved no later than the one above it.
    const moved = page.items.map((row) => row.at);
    expect([...moved].sort().reverse()).toEqual(moved);
    // The list is read from what Genba keeps. Reading it asks Sensei nothing.
    expect(fake.seen.length).toBe(before);
  });

  it("filters by how it ended, by line and by tries, and finds by a number or a word of a title", async () => {
    const { engine } = await busy();
    const refs = (over: Parameters<typeof all>[1]): string[] => all(engine, over).items.map((row) => `${row.item.ref}${row.item.try ? " try" : ""}`);
    expect(refs({ ended: "going" })).toEqual(["#4"]);
    expect(refs({ ended: "finished" })).toEqual(["#3", "#1 try"]);
    expect(refs({ ended: "stopped" })).toEqual(["#2 try"]);
    expect(refs({ ended: "failed" })).toEqual([]);
    expect(refs({ tries: true })).toEqual(["#1 try", "#2 try"]);
    expect(refs({ tries: true, ended: "stopped" })).toEqual(["#2 try"]);
    expect(refs({ line: LINE })).toHaveLength(4);
    expect(refs({ line: "another-line" })).toEqual([]);
    // A number is the whole number: 3 does not find 13 or 30. `#3` is the same as `3`.
    expect(refs({ q: "3" })).toEqual(["#3"]);
    expect(refs({ q: " #3 " })).toEqual(["#3"]);
    const title = engine.ctx.store.get(idOf(engine, 4))!.title!;
    expect(refs({ q: title.split(" ")[0].toUpperCase() })).toContain("#4");
    // What fits nothing says so, and still says how much there is.
    expect(all(engine, { q: "no such thing anywhere" })).toMatchObject({ items: [], total: 0, everything: 4, empty: "Nothing fits that." });
  });

  it("holds at thousands of rows: a page at a time, with the way to the next, and the count of them all", async () => {
    const { engine } = await busy();
    const first = all(engine, { limit: 3 });
    expect(first.items).toHaveLength(3);
    expect(first).toMatchObject({ total: 4, next: "3" });
    const second = all(engine, { limit: 3, cursor: 3 });
    expect(second.items.map((row) => row.item.ref)).toEqual(["#2"]);
    expect(second.next).toBeNull();
    expect(all(engine, { limit: 3, cursor: 30 })).toMatchObject({ items: [], total: 4, next: null });
  });

  it("says where work that has not ended stands, and marks a try's issue while it runs", async () => {
    const { fake, engine } = await ready(true);
    await sendItem(engine, LINE, 1);
    await engine.watcher.round();
    const waits = workRow(engine.ctx, engine.ctx.store.get(idOf(engine, 1))!);
    expect(waits).toMatchObject({ ended: "going", result: "working", words: "Waits to start", pull: null, why: null });
    await pass(fake, engine, 1);
    expect(workRow(engine.ctx, engine.ctx.store.get(idOf(engine, 1))!)).toMatchObject({ result: "working", words: "Being worked on at Triage" });

    const tried = await ready();
    const started = await tryLine(tried.engine, LINE, { items: [5] });
    await pass(tried.fake, tried.engine, 1);
    const row = all(tried.engine).items[0];
    expect(row).toMatchObject({ ended: "going", result: "working", words: "A try: being worked on at Triage", try_id: started.try_id, item: { try: true } });
  });

  it("is answered by GET /api/work, and refuses a way of ending it does not know", async () => {
    const genba = await startGenba(fakeWith({}, 4));
    try {
      genba.engine.ctx.folder.write(LINE, shapeLine().text);
      const empty = await genba.api("GET", "/api/work");
      expect(empty.status).toBe(200);
      expect(empty.json).toMatchObject({ items: [], total: 0, everything: 0, empty: "Nothing has run yet. Work is listed here once a line is tried or given an issue." });
      const started = await tryLine(genba.engine, LINE, { items: [1, 2] });
      await genba.engine.watcher.round();
      expect((await genba.api("GET", "/api/work?limit=1")).json).toMatchObject({ total: 2, next: "1", items: [{ try_id: started.try_id }] });
      expect((await genba.api("GET", "/api/work?tries=true&ended=going")).json).toMatchObject({ total: 2 });
      expect((await genba.api("GET", "/api/work?ended=finished")).json).toMatchObject({ total: 0, empty: "Nothing fits that." });
      const bad = await genba.api("GET", "/api/work?ended=lost");
      expect(bad.status).toBe(400);
      expect(bad.json).toMatchObject({ error: { code: "bad_ended", sentence: "ended is one of: going, finished, stopped, failed, cancelled." } });
    } finally {
      await genba.close();
    }
  });
});

describe("the tries Genba keeps", () => {
  it("lists them newest first, of one line or of all, each with how it went", async () => {
    const { fake, engine } = await ready();
    expect(triesOf(engine.ctx)).toEqual([]);
    fake.script(TRIAGE, { end: "send_back", why: "Not clear." }, 2);
    const first = await tryLine(engine, LINE, { items: [1, 2] });
    await pass(fake, engine, 200);
    const second = await tryLine(engine, LINE, { items: [3] });
    await engine.watcher.round();
    expect(triesOf(engine.ctx).map((one) => [one.id, one.said, one.running, one.worked, one.issues])).toEqual([
      [second.try_id, "A try is running on 1 issue.", true, 0, 1],
      [first.try_id, "Tried on 2 issues: 1 of 2 worked.", false, 1, 2],
    ]);
    expect(triesOf(engine.ctx, LINE)).toHaveLength(2);
    expect(triesOf(engine.ctx, "another-line")).toEqual([]);
    expect(triesOf(engine.ctx)[0]).toMatchObject({ line: LINE, line_name: "Issues to pull requests" });
  });

  it("is answered by GET /api/tries, for one line too", async () => {
    const genba = await startGenba(fakeWith({}, 4));
    try {
      genba.engine.ctx.folder.write(LINE, shapeLine().text);
      expect((await genba.api("GET", "/api/tries")).json).toEqual({ tries: [] });
      const started = await tryLine(genba.engine, LINE, { items: [1] });
      expect((await genba.api("GET", "/api/tries")).json).toMatchObject({ tries: [{ id: started.try_id, line: LINE, running: true }] });
      expect((await genba.api("GET", `/api/tries?line=${LINE}`)).json).toMatchObject({ tries: [{ id: started.try_id }] });
      expect((await genba.api("GET", "/api/tries?line=nope")).status).toBe(404);
    } finally {
      await genba.close();
    }
  });
});

describe("a line's own page", () => {
  it("says what the path says while the line is in setup, with the same one action", async () => {
    const { fake, engine } = await ready();
    const line = engine.ctx.line(LINE)!;
    expect(now(engine)).toMatchObject({ headline: "Issues to pull requests is saved. It is off.", action: { label: "Try it on a few issues", needs: "change" }, second: { label: "Turn it on without a try" } });
    expect(setupPathOf(engine.ctx, line)?.at).toBe("made");

    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(now(engine)).toMatchObject({ headline: "Issues to pull requests is on. It has no issue yet.", action: { label: "Give it an issue", to: { page: "setup", line: LINE }, needs: "answer" } });

    await sendItem(engine, LINE, 1);
    await pass(fake, engine, 200);
    expect(now(engine)).toMatchObject({ headline: "#1 is waiting for you.", action: { label: "Look at #1", to: { page: "item", id: idOf(engine, 1) } } });
  });

  it("says how it stands once its first pull request is behind it, and that nothing is needed when nothing is", async () => {
    const { fake, engine } = await busy();
    // The path is behind it: the line speaks for itself.
    expect(setupPathOf(engine.ctx, engine.ctx.line(LINE)!)).toBeNull();
    expect(now(engine)).toMatchObject({
      headline: "#4 is waiting for you.",
      means: "Sensei stopped before going on. Nothing happens on it until you answer.",
      action: { label: "Look at #4", does: "Opens the issue with what was done, the proof and the answers.", do: "go", to: { page: "item", id: idOf(engine, 4) }, needs: "answer" },
      second: { label: "Give it an issue" },
    });

    await answerItem(engine, idOf(engine, 4), { decision: "approve" });
    await pass(fake, engine, 200);
    expect(now(engine)).toEqual({
      headline: "Issues to pull requests is on. Nothing is being worked on.",
      means: "It starts when an issue gets the label genba on GitHub. You can also give it one from here.",
      action: { label: "Give it an issue", does: "You pick open issues and Sensei starts on them for real.", do: "go", to: { page: "setup", line: LINE }, needs: "answer" },
      second: null,
    });

    await sendItem(engine, LINE, 5);
    await pass(fake, engine, 1);
    expect(now(engine)).toMatchObject({ headline: "Issues to pull requests is working on 1 issue.", means: "There is nothing to do. The picture below shows the step each one is at.", action: null, second: { label: "Give it an issue" } });
  });

  it("says a paused line is paused, and its one action resumes it", async () => {
    const { engine } = await busy();
    await pauseLine(engine, LINE);
    expect(now(engine)).toEqual({
      headline: "Issues to pull requests is paused.",
      means: "A person paused it. It starts nothing until it is resumed. Work that was under way goes on.",
      action: { label: "Resume the line", does: "The line starts on issues again.", do: "resume", to: { page: "line", id: LINE }, needs: "change" },
      second: null,
    });
  });

  it("says a file with problems first, and leads to the file", async () => {
    const { engine } = await ready();
    // Written by hand into the folder, as an editor would: Genba itself saves no file with a problem.
    writeFileSync(join(engine.ctx.dir, "lines", `${LINE}.yaml`), shapeLine().text.replace("name: Issues to pull requests", "name: Issues to pull requests\nzebra: 1"));
    engine.ctx.folder.refresh();
    expect(now(engine)).toMatchObject({
      // A file that cannot be read gives no name, so the line goes by the name of its file.
      headline: "issues-to-prs has 1 problem in its file.",
      means: "It cannot be tried or turned on until that is fixed.",
      action: { label: "Open its file", do: "go", to: { page: "line", id: LINE, tab: "rules" }, needs: null },
      second: null,
    });
  });

  it("says what starts a line in one sentence, for a label, a schedule and by hand", () => {
    expect(startsWords({ kind: "github", repo: "acme/app", label: "genba", text: "" } as never, true)).toBe("It starts when an issue gets the label genba on GitHub. You can also give it one from here.");
    expect(startsWords({ kind: "github", repo: "acme/app", label: "genba", text: "" } as never, false)).toBe("It starts when an issue gets the label genba on GitHub.");
    expect(startsWords({ kind: "schedule", text: "Every weekday at 09:00" } as never, true)).toBe("It starts every weekday at 09:00.");
    expect(startsWords({ kind: "hand", text: "" } as never, true)).toBe("It starts when you give it an issue.");
    // Someone who may not give an issue is not told they can.
    expect(startsWords({ kind: "github", repo: "acme/app", label: "genba", text: "" } as never, true, false)).toBe("It starts when an issue gets the label genba on GitHub.");
    expect(startsWords({ kind: "hand", text: "" } as never, true, false)).toBe("It starts when it is given an issue.");
    expect(startsWords({ kind: "github", repo: "acme/app", label: null, text: "" } as never, true)).toBe("It starts when you give it an issue.");
  });

  it("lists on the line's page its tries and its newest issues, a few of each, with how many tries there are", async () => {
    const { fake, engine, tryId } = await busy();
    const line = engine.ctx.line(LINE)!;
    let detail = lineDetail(engine.ctx, line);
    expect(detail.starts).toBe("It starts when an issue gets the label genba on GitHub. You can also give it one from here.");
    expect(detail).toMatchObject({ tried: 1, tries: [{ id: tryId, said: "Tried on 2 issues: 1 of 2 worked.", running: false }] });
    // Its own work, newest first. The issues of a try are under its tries, not here.
    expect(detail.recent.map((row) => [row.item.ref, row.item.try, row.result])).toEqual([
      ["#4", false, "waiting"],
      ["#3", false, "pull_request"],
    ]);
    expect(detail.now.headline).toBe("#4 is waiting for you.");

    // Four more tries: the page lists the newest three and counts them all.
    for (const number of [6, 7, 8, 9]) {
      await tryLine(engine, LINE, { items: [number] });
      await pass(fake, engine, 200);
    }
    detail = lineDetail(engine.ctx, line);
    expect(detail.tried).toBe(5);
    expect(detail.tries).toHaveLength(3);
    expect(detail.tries.map((one) => one.id)).not.toContain(tryId);
  });

  it("says of a line that is not on that nothing starts it, and what will once it is on", async () => {
    const { engine } = await ready();
    const starts = () => lineDetail(engine.ctx, engine.ctx.line(LINE)!).starts;
    // Never turned on: "yet". It is not a line somebody turned off.
    expect(lineDetail(engine.ctx, engine.ctx.line(LINE)!)).toMatchObject({
      starts: "Nothing starts it yet. Once it is on: it starts when an issue gets the label genba on GitHub.",
      tried: 0,
      tries: [],
      recent: [],
    });
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(starts()).toBe("It starts when an issue gets the label genba on GitHub. You can also give it one from here.");
    // Paused, it takes no issue by a label or by hand, so it does not say one can be given from here.
    await pauseLine(engine, LINE);
    expect(starts()).toBe("It is paused, so nothing starts it. Once it is resumed: it starts when an issue gets the label genba on GitHub.");
    await expect(sendItem(engine, LINE, 5)).rejects.toMatchObject({ code: "line_is_paused" });
    await resumeLine(engine, LINE);
    expect(starts()).toBe("It starts when an issue gets the label genba on GitHub. You can also give it one from here.");
    await turnOff(engine, LINE);
    expect(starts()).toBe("It is off, so nothing starts it. Once it is on: it starts when an issue gets the label genba on GitHub.");
  });
});

describe("whether a line is on", () => {
  it("says of a line that was only tried that it was not turned on yet, never that it was turned off", async () => {
    const { fake, engine } = await ready();
    const shown = () => floorLine(engine.ctx, engine.ctx.line(LINE)!);
    expect(shown()).toMatchObject({ state: "not_pushed", sentence: "This line has not been turned on yet. Try it on a few issues, then turn it on." });
    // A try sends the line to Sensei. That is not turning it on, so it is not "off" afterwards.
    await tryLine(engine, LINE, { items: [1] });
    await pass(fake, engine, 200);
    expect(engine.ctx.line(LINE)!.record.pushed).not.toBeNull();
    expect(shown()).toMatchObject({ state: "not_pushed", sentence: "This line was tried and has not been turned on yet. Turn it on to have Sensei work for real." });
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(shown().state).toBe("quiet");
    // Turning it on writes down that it was on.
    expect(engine.ctx.line(LINE)!.record.was_on).toBe(true);
    await turnOff(engine, LINE);
    expect(shown()).toMatchObject({ state: "off", sentence: "This line is off. Nothing starts it." });
    // So it stays "off" however much the line's history holds after it.
    expect(engine.ctx.line(LINE)!.record.was_on).toBe(true);
    for (let at = 0; at < 600; at++) engine.ctx.data.note(LINE, "limit", "A limit was changed.", engine.ctx.now().toISOString());
    expect(engine.ctx.data.history(LINE, 500).some((one) => one.what.startsWith("turned"))).toBe(false);
    expect(shown().state).toBe("off");
    expect(numbers(engine.ctx, 30, null).empty?.headline).toBe("No issue finished in the last 30 days.");
  });

  it("knows a line from before that was written down was on: by its own work, or by its history", async () => {
    const { fake, engine } = await ready(true);
    const shown = () => floorLine(engine.ctx, engine.ctx.line(LINE)!).state;
    const forget = () => engine.ctx.data.changeLine(LINE, () => ({ was_on: undefined }));
    // Turning off a line that is on writes it down for a line that had it nowhere.
    forget();
    expect(engine.ctx.line(LINE)!.record.was_on).toBeUndefined();
    await turnOff(engine, LINE);
    expect(engine.ctx.line(LINE)!.record.was_on).toBe(true);
    // Without that, its history says it was turned on.
    forget();
    expect(engine.ctx.store.live(LINE).length + engine.ctx.store.recent(LINE).length).toBe(0);
    expect(shown()).toBe("off");
    // The history is gone too. An issue that was no try says it: only a line that was on worked on one.
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    await sendItem(engine, LINE, 1);
    await pass(fake, engine, 200);
    await turnOff(engine, LINE);
    forget();
    for (let at = 0; at < 600; at++) engine.ctx.data.note(LINE, "limit", "A limit was changed.", engine.ctx.now().toISOString());
    expect(engine.ctx.store.live(LINE).length + engine.ctx.store.recent(LINE).length).toBeGreaterThan(0);
    expect(shown()).toBe("off");
  });

  it("does not take a line that was only tried, with a try still at work, for one that was on", async () => {
    const { fake, engine } = await ready();
    await tryLine(engine, LINE, { items: [1, 2] });
    await engine.watcher.round();
    expect(engine.ctx.store.allLive().filter((item) => item.line === LINE && item.try).length).toBeGreaterThan(0);
    expect(floorLine(engine.ctx, engine.ctx.line(LINE)!).state).toBe("not_pushed");
    // Nor once the try ended and its issues are kept.
    await pass(fake, engine, 400);
    expect(engine.ctx.store.all().filter((item) => item.line === LINE && item.try && item.finished_at).length).toBeGreaterThan(0);
    expect(floorLine(engine.ctx, engine.ctx.line(LINE)!).state).toBe("not_pushed");
    // Taken off Sensei again, as the command line can do, it still was never on.
    await turnOff(engine, LINE);
    expect(engine.ctx.line(LINE)!.record.was_on).toBeUndefined();
    expect(floorLine(engine.ctx, engine.ctx.line(LINE)!).state).toBe("not_pushed");
  });

  it("answers the question of its card in one word, and leaves how the line stands to the headline", () => {
    expect(onPill("not_pushed", false, false)).toEqual({ tone: "idle", word: "Not turned on yet" });
    expect(onPill("off", false, false)).toEqual({ tone: "idle", word: "Off" });
    // A line that works, waits for a person or is idle is on: the card does not repeat which.
    for (const state of ["flowing", "needs_person", "quiet"] as const) expect(onPill(state, false, false)).toEqual({ tone: "done", word: "On" });
    expect(onPill("stopped", true, false)).toEqual({ tone: "bad", word: "Paused" });
    expect(onPill("stopped", true, true)).toEqual({ tone: "bad", word: "Stopped itself" });
  });
});

describe("Numbers, empty and with tries", () => {
  it("says why it is empty and what fills it, with the one thing to do where there is one", async () => {
    const fake = fakeWith();
    const engine = engineFor(fake);
    await engine.connect();
    const fills = "Numbers counts the issues a line finished for real: how many, what they cost and what became of their pull requests.";
    expect(numbers(engine.ctx, 30, null).empty).toEqual({
      headline: "There are no numbers yet, because there is no line yet.",
      means: fills,
      action: { label: "Set up a line", does: "You choose a repository and what Sensei does with an issue. Nothing runs until you say so.", do: "go", to: { page: "setup", line: null }, needs: "change" },
    });
    // One line that is not on: the thing to do is that line's own next step, the one Home shows.
    engine.ctx.folder.write(LINE, shapeLine().text);
    expect(numbers(engine.ctx, 30, null).empty).toEqual({
      headline: "There are no numbers yet, because Issues to pull requests has not been turned on.",
      means: `${fills} They fill in once the line is on and an issue of it ends.`,
      action: setupPathOf(engine.ctx, engine.ctx.line(LINE)!)?.action,
      line: { id: LINE, name: "Issues to pull requests" },
    });
    expect(numbers(engine.ctx, 30, null).empty?.action).toMatchObject({ label: "Try it on a few issues", to: { page: "setup", line: LINE } });
    // Several lines, none on: the list of lines is where one is picked.
    engine.ctx.folder.write("second-line", shapeLine({ name: "Second line" }).text);
    expect(numbers(engine.ctx, 30, null).empty).toEqual({
      headline: "There are no numbers yet, because no line has been turned on.",
      means: `${fills} They fill in once a line is on and an issue of it ends.`,
      action: { label: "Open the lines", does: "Opens the list of lines, where one is tried and turned on.", do: "go", to: { page: "lines" }, needs: null },
    });
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(numbers(engine.ctx, 7, null).empty).toEqual({
      headline: "No issue finished in the last 7 days.",
      means: `${fills} They fill in when an issue ends: with a pull request, stopped, or failed.`,
      action: null,
    });
  });

  it("says that tries are not counted, how many were run, and links to the newest", async () => {
    const { fake, engine } = await ready();
    expect(numbers(engine.ctx, 30, null).tries).toEqual({ count: 0, sentence: "A try is a rehearsal, so tries are not counted here. None was run.", newest: [] });
    const first = await tryLine(engine, LINE, { items: [1, 2] });
    await pass(fake, engine, 200);
    let found = numbers(engine.ctx, 30, null);
    // Two issues got through a try, and Numbers still counts nothing: a try is not the line's work.
    expect(found.built_from.items).toBe(0);
    expect(found.empty?.headline).toBe("There are no numbers yet, because Issues to pull requests has not been turned on.");
    expect(found.empty?.action).toMatchObject({ label: "Turn the line on", do: "turn_on" });
    expect(found.tries).toMatchObject({ count: 1, sentence: "A try is a rehearsal, so tries are not counted here. 1 try was run.", newest: [{ id: first.try_id, said: "Tried on 2 issues: 2 of 2 worked." }] });
    for (const number of [3, 4, 5]) {
      await tryLine(engine, LINE, { items: [number] });
      await pass(fake, engine, 200);
    }
    found = numbers(engine.ctx, 30, null);
    expect(found.tries.count).toBe(4);
    expect(found.tries.sentence).toBe("A try is a rehearsal, so tries are not counted here. 4 tries were run.");
    expect(found.tries.newest).toHaveLength(3);
    // Of another line: none.
    expect(numbers(engine.ctx, 30, "another-line").tries.count).toBe(0);
  });

  it("is not empty once an issue ended for real", async () => {
    const { engine } = await busy();
    const found = numbers(engine.ctx, 30, null);
    expect(found.empty).toBeNull();
    expect(found.built_from.items).toBe(1);
    expect(found.tries.count).toBe(1);
  });
});

describe("the sentence under each chart of Numbers", () => {
  const day = (out: number, sent_back = 0, stopped = 0): NumbersResponse["out_each_day"][number] => ({ day: "2026-12-04", out, merged: null, sent_back, stopped });

  it("says how many issues ended and how, in the words of the chart's legend", () => {
    expect(endedSentence([day(0), day(0)], 30)).toBe("Each bar is a day. No issue ended in these 30 days.");
    expect(endedSentence([day(1)], 7)).toBe("Each bar is a day. In 7 days 1 issue finished.");
    expect(endedSentence([day(3), day(2, 1)], 30)).toBe("Each bar is a day. In 30 days 5 issues finished, 1 was stopped.");
    expect(endedSentence([day(3, 2, 1), day(0, 0, 1)], 90)).toBe("Each bar is a day. In 90 days 3 issues finished, 2 were stopped and 2 failed.");
    expect(endedSentence([day(0, 0, 4)], 7)).toBe("Each bar is a day. In 7 days 0 issues finished, 4 failed.");
  });

  it("says how far issues get, and the step most of the rest stopped at", () => {
    const stations = [
      { name: "Triage", reached: 10, stopped_here: 1 },
      { name: "Build", reached: 9, stopped_here: 3 },
    ];
    expect(farSentence({ came_in: 0, stations, came_out: 0, merged: null }, true)).toBe("It shows how many issues reach each step. No issue ended in these days.");
    expect(farSentence({ came_in: 10, stations, came_out: 6, merged: 4 }, true)).toBe("Of 10 issues that started, 6 finished, and 4 were merged. Of those that did not finish, most stopped at Build.");
    expect(farSentence({ came_in: 1, stations: [{ name: "Triage", reached: 1, stopped_here: 0 }], came_out: 1, merged: 1 }, true)).toBe("Of 1 issue that started, 1 finished, and 1 was merged.");
    // With lines of different steps the chart names no step, so neither does the sentence. Nor is merging said where Sensei does not say it.
    expect(farSentence({ came_in: 10, stations, came_out: 6, merged: null }, false)).toBe("Of 10 issues that started, 6 finished.");
  });

  it("says what was spent and what that is a day, and what a pull request usually cost", () => {
    expect(spendSentence([{ day: "a", usd: 0 }], 30)).toBe("What Sensei's work cost on each day. Nothing was spent in these 30 days.");
    expect(spendSentence([{ day: "a", usd: 12.5 }, { day: "b", usd: 8.5 }], 7)).toBe("What Sensei's work cost on each day: $21.00 in 7 days, about $3.00 a day.");
    const cost = (typical_usd: number | null, counts: "merged" | "opened"): NumbersResponse["cost_of_a_pull_request"] => ({ typical_usd, each_day: [], counts, sentence: "" });
    expect(costSentence(cost(null, "merged"))).toBe("What one merged pull request cost, day by day. None was merged in these days.");
    expect(costSentence(cost(null, "opened"))).toBe("What one pull request cost, day by day. None was opened in these days.");
    expect(costSentence(cost(2.4, "merged"))).toBe("A merged pull request usually cost $2.40. Work that was not merged is counted in.");
    expect(costSentence(cost(2.4, "opened"))).toBe("A pull request usually cost $2.40.");
  });
});

describe("how work is said in a list and on a try", () => {
  it("never shows a finished try as a success: green only when every issue worked, red when none did", () => {
    expect(tryPill(false, 0, 3)).toEqual({ tone: "work", words: "A try: running" });
    expect(tryPill(true, 3, 3)).toEqual({ tone: "done", words: "A try: all worked" });
    expect(tryPill(true, 1, 1)).toEqual({ tone: "done", words: "A try: it worked" });
    expect(tryPill(true, 0, 3)).toEqual({ tone: "bad", words: "A try: none worked" });
    expect(tryPill(true, 0, 1)).toEqual({ tone: "bad", words: "A try: it did not work" });
    expect(tryPill(true, 2, 3)).toEqual({ tone: "ask", words: "A try: 2 of 3 worked" });
    // Cancelled is neither: nothing was found out.
    expect(tryPill(true, 0, 2, 2)).toEqual({ tone: "idle", words: "A try: cancelled" });
    expect(tryPill(true, 0, 2, 1)).toEqual({ tone: "bad", words: "A try: none worked" });
    // No pill of a try that ended reads "finished".
    for (const [worked, issues] of [[0, 1], [0, 3], [1, 3], [3, 3]]) expect(tryPill(true, worked, issues).words).not.toMatch(/finished/);
  });

  it("colours a row by what came of it, and an ended try's row grey whatever came of it", () => {
    const row = (result: Parameters<typeof workTone>[0]["result"], tried = false) => ({ result, item: { try: tried } });
    expect([workTone(row("working")), workTone(row("waiting")), workTone(row("pull_request")), workTone(row("done")), workTone(row("stopped")), workTone(row("failed")), workTone(row("cancelled"))]).toEqual(["work", "ask", "done", "done", "ask", "bad", "idle"]);
    expect([workTone(row("done", true)), workTone(row("stopped", true)), workTone(row("failed", true))]).toEqual(["idle", "idle", "idle"]);
    // A try that still runs is work under way.
    expect(workTone(row("working", true))).toBe("work");
  });

  it("says a try once on a row, and when a row last moved", () => {
    expect(withoutTry("A try: stopped at Triage")).toBe("Stopped at Triage");
    expect(withoutTry("A try: it worked. Nothing was opened.")).toBe("It worked. Nothing was opened.");
    expect(withoutTry("Opened pull request #501")).toBe("Opened pull request #501");
    expect([whenWords("4 min", false), whenWords("4 min", true), whenWords("now", false), whenWords("now", true), whenWords(null, true)]).toEqual(["4 min ago", "for 4 min", "just now", "just now", ""]);
  });

  it("says under the title of Work how many there are, and how many fit a filter", () => {
    expect(workSub(0, 0, false)).toBe("Everything the lines worked on, newest first.");
    expect(workSub(1, 1, false)).toBe("1 issue the lines worked on, newest first. A try is marked as a try.");
    expect(workSub(2400, 2400, false)).toBe("2400 issues the lines worked on, newest first. A try is marked as a try.");
    expect(workSub(12, 2400, true)).toBe("12 of 2400 issues fit. Newest first.");
    expect(ENDED_CHOICES.map((one) => one.name)).toEqual(["All", "Not ended yet", "Finished", "Stopped", "Failed", "Cancelled"]);
  });

  it("tells someone who may not change a line only that they can open it", () => {
    expect(linesSub(true)).toBe("A line takes issues through its steps. Open one to see it, or to change how it works.");
    expect(linesSub(false)).toBe("A line takes issues through its steps. Open one to see it.");
  });

  it("leads out of a page that is not there to the list where such things are, and does not offer to try again", () => {
    const lines = { label: "See the lines", to: "/lines" };
    // Something went wrong on the way: asking again can help.
    expect(waysOut("sensei_unreachable", lines)).toEqual([
      { do: "retry", label: "Try again" },
      { do: "go", label: "Go home", to: "/" },
    ]);
    // An old address, or a line that was removed: asking again finds the same nothing.
    expect(waysOut("not_found", lines)).toEqual([
      { do: "go", label: "See the lines", to: "/lines" },
      { do: "go", label: "Go home", to: "/" },
    ]);
    expect(waysOut("not_found", null)).toEqual([{ do: "go", label: "Go home", to: "/" }]);
  });

  it("does not say that no issue reached a step that issues passed", async () => {
    const { engine } = await busy();
    const at = (station: string): string[] => itemsPage(engine.ctx, { line: LINE, station, limit: 20, cursor: 0 }).items.map((item) => item.ref);
    // #3 and #4 passed Triage and Build. Neither is at them now, so the list of each of those steps is empty.
    expect(at("triage")).toEqual([]);
    expect(at("build")).toEqual([]);
    // The last step keeps the one that waits at it and the one that finished at it.
    expect(at("review")).toEqual(["#4", "#3"]);
    expect(STEP_EMPTY).toBe("No issue is at this step now, and none ended here. An issue that passed it has moved on.");
    expect(STEP_EMPTY).not.toMatch(/reached/);
  });
});
