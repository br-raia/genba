import { describe, expect, it } from "vitest";
import { answerItem, cancelItem, sayOutcome, sayToItem, sendItem } from "../src/actions/items.js";
import { changeLimits, createLine, pauseLine, planLine, removeLine, resumeLine, saveFile, stopAll, turnOn } from "../src/actions/lines.js";
import { tryLine, tryState } from "../src/actions/try.js";
import type { Engine } from "../src/engine/engine.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import type { Parts } from "../src/fake/world.js";
import { itemDetail, itemsPage } from "../src/floor/items.js";
import { floorLine } from "../src/floor/lines.js";
import type { NewLineRequest } from "../src/shared/api.js";
import { engineFor, fakeWith, shapeLine } from "./help.js";

const LINE = "issues-to-prs";

async function ready(options: { parts?: Partial<Parts>; line?: Partial<NewLineRequest>; on?: boolean } = {}) {
  const fake = fakeWith({ parts: options.parts }, 12);
  const engine = engineFor(fake);
  await engine.connect();
  engine.ctx.folder.write(LINE, shapeLine(options.line).text);
  if (options.on !== false) await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
  return { fake, engine };
}

async function pass(fake: FakeSensei, engine: Engine, seconds: number): Promise<void> {
  fake.advance(seconds);
  await engine.watcher.round();
  await engine.watcher.round();
}

const line = (engine: Engine) => floorLine(engine.ctx, engine.ctx.line(LINE)!);
const kinds = (engine: Engine) => engine.ctx.telemetry.list(200, 0).items.map((event) => event.kind);

describe("making a line", () => {
  it("makes a line's file from a starting shape", async () => {
    const fake = fakeWith();
    const engine = engineFor(fake);
    await engine.connect();
    const made = createLine(engine, { shape: "reproduce-first", name: "Bugs, reproduced first", repo: "acme/app", starts_when: { issue_labeled: "bug" } });
    expect(made).toMatchObject({ id: "bugs-reproduced-first", file: "lines/bugs-reproduced-first.yaml", problems: [] });
    expect(createLine(engine, { shape: "fix-it", name: "Bugs, reproduced first", repo: "acme/app", starts_when: { by_hand: true } }).id).toBe("bugs-reproduced-first-2");
    expect(kinds(engine)).toEqual(expect.arrayContaining(["shape.picked", "line.created"]));
    expect(() => createLine(engine, { shape: "nope" as never, name: "x", repo: "acme/app", starts_when: { by_hand: true } })).toThrow("Pick one of the starting shapes.");
    expect(() => createLine(engine, { shape: "fix-it", name: "x", repo: "not a repo", starts_when: { by_hand: true } })).toThrow("Write the repository as owner/name.");
  });

  it("refuses to save a file with problems, and says where they are", async () => {
    const { engine } = await ready({ on: false });
    const before = engine.ctx.folder.get(LINE)?.text;
    expect(() => saveFile(engine, LINE, "name: Broken\n")).toThrowError(expect.objectContaining({ code: "line_has_problems", status: 422, problems: expect.arrayContaining([expect.objectContaining({ line: 1 })]) }));
    expect(engine.ctx.folder.get(LINE)?.text).toBe(before);
  });

  it("removes a line's file only when the line is off", async () => {
    const { engine } = await ready();
    expect(() => removeLine(engine, LINE)).toThrowError(expect.objectContaining({ code: "line_is_on" }));
  });
});

describe("trying a line", () => {
  it("says what a try would cost before it starts anything", async () => {
    const { fake, engine } = await ready({ on: false });
    const calls = fake.seen.length;
    const answer = await tryLine(engine, LINE, { items: [1, 2, 3], estimate_only: true });
    expect(answer).toMatchObject({ try_id: null, estimate: { items: 3, at_most_usd: 12, about_usd: null } });
    expect(answer.sentence).toBe("At most $12 for 3 issues: Sensei stops each at $4.");
    expect(fake.seen.length).toBe(calls);
  });

  it("tries up to five real items and opens nothing", async () => {
    const { fake, engine } = await ready({ on: false });
    await expect(tryLine(engine, LINE, { items: [1, 2, 3, 4, 5, 6] })).rejects.toMatchObject({ code: "bad_items" });
    fake.script("genba-issues-to-prs--triage", { end: "send_back", why: "Not clear." }, 2);
    const started = await tryLine(engine, LINE, { items: [1, 2] });
    expect(started.try_id).toEqual(expect.any(String));
    expect(started.sentence).toBe("The line is trying 2 issues. Nothing will be opened.");
    expect(tryState(engine, started.try_id!)).toMatchObject({ done: false, items: [{ number: 1, result: "working" }, { number: 2, result: "working" }] });

    await pass(fake, engine, 200);
    const view = tryState(engine, started.try_id!);
    expect(view.done).toBe(true);
    expect(view.items).toMatchObject([
      { number: 1, result: "would_open", sentence: "Sensei made the change in 1 file. For real, it would open a pull request." },
      { number: 2, result: "stopped", sentence: "Triage stopped it.", why: "Not clear." },
    ]);
    // The page of the try says how it went, what a try does not do, and the one thing to do next.
    expect(view).toMatchObject({
      headline: "It worked on 1 of 2 issues.",
      means: "For 1, Sensei made a change that passed the line's checks. 1 was stopped by a step of the line. Its card says why.",
      did_not: "Nothing changed on GitHub. No pull request was opened and the issues are as they were. A try is a rehearsal.",
      next: { label: "Turn the line on", do: "turn_on", needs: "change" },
      line_on: false,
    });
    expect(fake.world.pulls.size).toBe(0);
    // The line is not on: a try saves its stations and nothing that starts it.
    expect(fake.rules.list()).toEqual([]);
    // It was never turned on, so it does not read as a line someone turned off.
    expect(line(engine).state).toBe("not_pushed");
    expect(line(engine)).toMatchObject({ out_today: 0, on_the_line: 0 });
    expect(kinds(engine).filter((kind) => kind === "line.tried")).toHaveLength(2);
  });
});

describe("items", () => {
  it("sends an item by hand", async () => {
    const { fake, engine } = await ready();
    const sent = await sendItem(engine, LINE, 5);
    expect(sent).toMatchObject({ ok: true, sentence: "#5 is being worked on.", item: { ref: "#5", title: "Issue 5", line: LINE, try: false } });
    expect(line(engine)).toMatchObject({ state: "flowing", on_the_line: 1 });
    await expect(sendItem(engine, LINE, "5; rm -rf /")).rejects.toMatchObject({ code: "bad_issue" });
    await pass(fake, engine, 200);
    expect(line(engine).state).toBe("needs_person");
  });

  it("answers an item: approve opens the pull request", async () => {
    const { fake, engine } = await ready();
    const { item } = await sendItem(engine, LINE, 1);
    await pass(fake, engine, 200);
    const answered = await answerItem(engine, item.id, { decision: "approve" });
    expect(answered.sentence).toBe("Sensei is pushing the change.");
    await pass(fake, engine, 5);
    const detail = itemDetail(engine.ctx, engine.ctx.store.get(item.id)!);
    expect(detail).toMatchObject({ state: "out", pull_request: { number: 13, state: "open", sentence: "The pull request is open." } });
    expect(fake.world.pulls.size).toBe(1);
    expect(line(engine)).toMatchObject({ state: "quiet", out_today: 1 });
  });

  it("answers an item: say what to change sends it round again", async () => {
    const { fake, engine } = await ready();
    const { item } = await sendItem(engine, LINE, 1);
    await pass(fake, engine, 200);
    await expect(answerItem(engine, item.id, { decision: "correct" })).rejects.toMatchObject({ code: "missing_text" });
    const answered = await answerItem(engine, item.id, { decision: "correct", text: "Round half up, not down." });
    expect(answered.sentence).toBe("The step works on it again with what you said.");
    await pass(fake, engine, 5);
    expect(engine.ctx.store.get(item.id)).toMatchObject({ state: "working", station: "build" });
    await pass(fake, engine, 200);
    const detail = itemDetail(engine.ctx, engine.ctx.store.get(item.id)!);
    expect(detail.state).toBe("needs_person");
    expect(detail.stations[1].tries).toBe(2);
  });

  it("answers an item: reject sends it back and opens nothing", async () => {
    const { fake, engine } = await ready();
    const { item } = await sendItem(engine, LINE, 1);
    await pass(fake, engine, 200);
    const answered = await answerItem(engine, item.id, { decision: "reject" });
    expect(answered.sentence).toBe("The issue was stopped. Nothing was opened.");
    await pass(fake, engine, 5);
    expect(itemDetail(engine.ctx, engine.ctx.store.get(item.id)!)).toMatchObject({ state: "sent_back", station: "review", pull_request: null });
    expect(fake.world.pulls.size).toBe(0);
    await expect(answerItem(engine, item.id, { decision: "approve" })).rejects.toThrow("This issue is not waiting for an answer any more.");
  });

  it("says something to an item at work, and cancels one", async () => {
    const { fake, engine } = await ready();
    const { item } = await sendItem(engine, LINE, 1);
    await pass(fake, engine, 30);
    expect((await sayToItem(engine, item.id, "Keep the old name.")).sentence).toBe("The step reads it as soon as it can.");
    await expect(sayToItem(engine, item.id, "  ")).rejects.toMatchObject({ code: "missing_text" });
    const cancelled = await cancelItem(engine, item.id);
    expect(cancelled).toMatchObject({ sentence: "The work on it was cancelled.", item: { state: "cancelled" } });
    await expect(sayToItem(engine, item.id, "Still there?")).rejects.toThrow("The work on this issue has finished, so it cannot hear you.");
    await expect(cancelItem(engine, "not-an-id")).rejects.toMatchObject({ code: "not_found", status: 404 });
  });

  it("says Sensei is stopping an item whose run a worker holds at that moment, and that it was cancelled once it has stopped", async () => {
    const fake = fakeWith({}, 12);
    // Sensei cancels a run with steps at once when it is parked between them. In the moment a worker holds it,
    // it stays `running` with `cancel_requested` until its next step.
    let held = true;
    const engine = engineFor(fake, {
      fetch: async (url, init) => {
        if (!held || init.method !== "POST" || !new URL(url).pathname.endsWith("/cancel")) return fake.fetch(url, init);
        const run = JSON.parse(await (await fake.fetch(url.replace(/\/cancel$/, ""), { ...init, method: "GET", body: undefined })).text()) as Record<string, unknown>;
        return { status: 202, body: null, text: async () => JSON.stringify({ ...run, status: "running", error: "cancel_requested" }) };
      },
    });
    await engine.connect();
    engine.ctx.folder.write(LINE, shapeLine().text);
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    const { item } = await sendItem(engine, LINE, 1);
    await pass(fake, engine, 30);
    const stopping = await cancelItem(engine, item.id);
    expect(stopping.sentence).toBe("Sensei is stopping the work on it.");
    expect(engine.ctx.store.get(item.id)?.state).not.toBe("cancelled");
    // Its next step: Sensei has stopped it.
    held = false;
    expect(await cancelItem(engine, item.id)).toMatchObject({ sentence: "The work on it was cancelled.", item: { state: "cancelled" } });
  });

  it("lets a person say how a pull request turned out only when Sensei cannot", async () => {
    const without = await ready({ parts: { pull_request: false } });
    const { item } = await sendItem(without.engine, LINE, 1);
    await pass(without.fake, without.engine, 200);
    await answerItem(without.engine, item.id, { decision: "approve" });
    await pass(without.fake, without.engine, 5);
    const detail = itemDetail(without.engine.ctx, without.engine.ctx.store.get(item.id)!);
    expect(detail.pull_request).toMatchObject({ state: "not_known" });
    expect(detail.pull_request?.sentence).toMatch(/Sensei/);
    expect(detail.can.say_outcome).toBe(true);
    const said = await sayOutcome(without.engine, item.id, { turned_out: "merged" });
    expect(said.sentence).toBe("Sensei was told how it turned out. It learns from that.");
    await pass(without.fake, without.engine, 1);
    expect(itemDetail(without.engine.ctx, without.engine.ctx.store.get(item.id)!)).toMatchObject({ outcome: { said: "right" }, can: { say_outcome: false } });

    const knows = await ready();
    const sent = await sendItem(knows.engine, LINE, 1);
    await pass(knows.fake, knows.engine, 200);
    await answerItem(knows.engine, sent.item.id, { decision: "approve" });
    await pass(knows.fake, knows.engine, 5);
    await expect(sayOutcome(knows.engine, sent.item.id, { turned_out: "closed" })).rejects.toMatchObject({ code: "already_known" });
  });

  it("keeps a by-hand line's limits itself, and says who keeps them", async () => {
    const { fake, engine } = await ready({ line: { starts_when: { by_hand: true }, limits: { at_once: 1 } } });
    expect(line(engine).limits.at_once).toMatchObject({ value: 1, kept_by: "genba" });
    await sendItem(engine, LINE, 1);
    await expect(sendItem(engine, LINE, 2)).rejects.toMatchObject({ code: "line_is_full", message: "This line is already working on 1 issue, which is its limit. Wait for one to finish." });
    expect((await pauseLine(engine, LINE)).sentence).toBe("The line is paused here. It starts by hand, so Genba sends it nothing until you resume it.");
    await pass(fake, engine, 400);
    await expect(sendItem(engine, LINE, 3)).rejects.toMatchObject({ code: "line_is_paused" });
  });
});

describe("pausing", () => {
  it("pauses and resumes a line on Sensei", async () => {
    const { fake, engine } = await ready();
    const paused = await pauseLine(engine, LINE);
    expect(paused.sentence).toBe("The line is paused on Sensei. It stays paused when Genba is closed. Issues being worked on finish.");
    expect(fake.rules.list()[0].paused).toBe(true);
    expect(line(engine)).toMatchObject({ state: "stopped", paused: { by: "person" }, needs: null });
    expect(fake.label("acme/app", 1, "genba")).toBe("refused");

    // A Genba started later reads the pause from Sensei, not from its own notes.
    const later = engineFor(fake, { dir: engine.ctx.dir });
    await later.connect();
    later.ctx.data.setLine(LINE, { paused: null });
    await later.watcher.round();
    expect(floorLine(later.ctx, later.ctx.line(LINE)!)).toMatchObject({ state: "stopped", paused: { by: "person" } });

    await resumeLine(engine, LINE);
    expect(fake.rules.list()[0].paused).toBe(false);
    expect(line(engine).state).toBe("quiet");
    expect(kinds(engine)).toEqual(expect.arrayContaining(["line.paused", "line.resumed"]));
  });

  it("sees a line that someone resumed on Sensei", async () => {
    const { fake, engine } = await ready();
    await pauseLine(engine, LINE);
    fake.rules.resume(fake.rules.list()[0].id);
    await pass(fake, engine, 60);
    expect(line(engine)).toMatchObject({ state: "quiet", paused: null });
  });

  it("stops all lines, and says which it could not pause", async () => {
    const fake = fakeWith({}, 12);
    const engine = engineFor(fake);
    await engine.connect();
    for (const [id, label] of [["alpha", "a"], ["beta", "b"], ["gamma", "c"]]) {
      engine.ctx.folder.write(id, shapeLine({ name: id, starts_when: { issue_labeled: label } }).text);
      await turnOn(engine, id, (await planLine(engine, id)).digest);
    }
    engine.ctx.folder.write("by-hand", shapeLine({ name: "By hand", starts_when: { by_hand: true } }).text);
    await turnOn(engine, "by-hand", (await planLine(engine, "by-hand")).digest);
    fake.label("acme/app", 1, "a");
    await pass(fake, engine, 5);

    const beta = fake.rules.list().find((rule) => rule.name === "beta")!;
    fake.failing = { times: 1, status: 500, only: new RegExp(`^POST /v1/rules/${beta.id}/pause$`) };
    const result = await stopAll(engine);
    expect(result.paused.map((one) => one.line).sort()).toEqual(["alpha", "by-hand", "gamma"]);
    expect(result.could_not).toEqual([{ line: "beta", name: "beta", sentence: "Sensei had a problem. Try again in a moment." }]);
    expect(result.still_working).toBe(1);
    expect(result.sentence).toBe("3 lines were paused, and 1 could not be paused. The 1 issue being worked on finishes.");
    expect(fake.rules.list().map((rule) => [rule.name, rule.paused])).toEqual([["alpha", true], ["beta", false], ["gamma", true]]);

    // A second time pauses what was left and nothing else.
    const again = await stopAll(engine);
    expect(again.paused.map((one) => one.line)).toEqual(["beta"]);
    expect(again.could_not).toEqual([]);
    expect(kinds(engine).filter((kind) => kind === "stop_all")).toHaveLength(2);
  });

  it("stops a line that is on Sensei and has no file here", async () => {
    const { fake, engine } = await ready();
    const elsewhere = engineFor(fake);
    await elsewhere.connect();
    const result = await stopAll(elsewhere);
    expect(result.paused).toEqual([{ line: LINE, name: "Issues to pull requests" }]);
    expect(fake.rules.list()[0].paused).toBe(true);
    await engine.watcher.round();
    expect(line(engine).state).toBe("stopped");
  });
});

describe("limits", () => {
  it("changes a limit in the file and on Sensei", async () => {
    const { fake, engine } = await ready();
    const done = await changeLimits(engine, LINE, { a_day: 40, at_once: 2 });
    expect(done.sentence).toBe("The limit is saved in the line's file and on Sensei.");
    expect(engine.ctx.folder.get(LINE)?.text).toMatch(/a_day: 40/);
    expect(engine.ctx.folder.get(LINE)?.text).toMatch(/# Fix it:/);
    expect(fake.rules.list()[0]).toMatchObject({ a_day_usd: 40, at_once: 2 });
    expect(line(engine).sync.state).toBe("in_sync");
    await expect(changeLimits(engine, LINE, { a_day: -1 })).rejects.toMatchObject({ code: "bad_limit" });
    expect(kinds(engine).filter((kind) => kind === "limit.changed")).toHaveLength(2);
  });

  it("only saves the file when the line is not on", async () => {
    const { fake, engine } = await ready({ on: false });
    const done = await changeLimits(engine, LINE, { an_item: 2 });
    expect(done.sentence).toBe("The limit is saved in the line's file. Turn the line on to send it to Sensei.");
    expect(fake.world.agents.size).toBe(0);
    expect(itemsPage(engine.ctx, { limit: 5, cursor: 0 }).total).toBe(0);
  });
});
