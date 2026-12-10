/**
 * A line whose name Sensei already has from another Genba: one that another
 * machine sent, or one from before this data folder. Found on 10 December
 * 2026 against a real Sensei: Home said it was not turned on, its setup said
 * it was on and had opened its first pull request, and a try would have
 * changed the steps of a line that was on. Every page says one thing now,
 * nothing is done to the line until it is taken over, and a line made here
 * never shares a name on Sensei with one that is there.
 */
import { describe, expect, it } from "vitest";
import { sendItem } from "../src/actions/items.js";
import { createLine, makeLine, planLine, removeLine, turnOn } from "../src/actions/lines.js";
import { TRY_ELSEWHERE, TRY_ELSEWHERE_OR, tryLine } from "../src/actions/try.js";
import type { Engine } from "../src/engine/engine.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import { home } from "../src/floor/home.js";
import { ELSEWHERE, elsewhere, floorLine } from "../src/floor/lines.js";
import { lineDetail, numbers } from "../src/floor/pages.js";
import { path, pathOfLine } from "../src/floor/path.js";
import { lineAgent, stationAgent } from "../src/lines/names.js";
import { sourceShape } from "../src/server/views.js";
import { labelCheck, setupStep } from "../src/web/lib/setup.js";
import { fromElsewhere, onPill } from "../src/web/lib/work.js";
import { engineFor, fakeWith, shapeLine, tempDir, writeLine } from "./help.js";

const LINE = "issues-to-prs";
const NAME = "Issues to pull requests";

async function pass(fake: FakeSensei, engine: Engine, seconds: number): Promise<void> {
  fake.advance(seconds);
  await engine.watcher.round();
  await engine.watcher.round();
}

/** A Genba with the line's file and a data folder of its own, on the same Sensei. */
async function genba(fake: FakeSensei): Promise<Engine> {
  const engine = engineFor(fake);
  await engine.connect();
  engine.ctx.folder.write(LINE, shapeLine().text);
  return engine;
}

/** The first Genba turned the line on and it opened a pull request. Then a second Genba gets the same file. */
async function two(): Promise<{ fake: FakeSensei; first: Engine; second: Engine }> {
  const fake = fakeWith({}, 12);
  const first = await genba(fake);
  await turnOn(first, LINE, (await planLine(first, LINE)).digest);
  await sendItem(first, LINE, 6);
  await pass(fake, first, 200);
  fake.runs.answer(first.ctx.store.live(LINE)[0], "approve", undefined);
  await pass(fake, first, 200);
  await first.watcher.round();
  const second = await genba(fake);
  await pass(fake, second, 0);
  await pass(fake, second, 0);
  return { fake, first, second };
}

const versions = (fake: FakeSensei): string => JSON.stringify([...fake.world.agents.entries()].map(([name, agent]) => [name, agent.versions.length]));
const line = (engine: Engine) => engine.ctx.line(LINE)!;

describe("a line Sensei has from another Genba", () => {
  it("is told apart from a line that was never sent", async () => {
    const { fake, first, second } = await two();
    expect(elsewhere(first.ctx, line(first))).toBe(false);
    expect(elsewhere(second.ctx, line(second))).toBe(true);
    // The line did real work from the first Genba, and the second one holds that work too: it reads it from Sensei.
    expect(pathOfLine(first.ctx, line(first))).toMatchObject({ at: "done", pull: { url: expect.any(String) } });
    expect(second.ctx.store.recent(LINE).some((item) => item.pr_url !== null)).toBe(true);
    // A line no Sensei has is not one.
    const alone = await genba(fakeWith());
    await alone.watcher.round();
    expect(elsewhere(alone.ctx, line(alone))).toBe(false);
    expect(fake.world.agents.has(lineAgent(LINE))).toBe(true);
  });

  it("says one thing on every page: Sensei already has it, and it is not run from here", async () => {
    const { first, second } = await two();
    const ctx = second.ctx;
    const way = pathOfLine(ctx, line(second));
    expect(way).toMatchObject({
      at: "elsewhere",
      headline: `Sensei already has a line named ${NAME}.`,
      action: { label: "Take it over", do: "turn_on", needs: "change" },
      second: { label: "Open its file", do: "go", to: { page: "line", id: LINE, tab: "rules" } },
      item: null,
      pull: null,
    });
    // What the other Genba's line did is not said as steps this one took.
    expect(way.steps.map((step) => [step.id, step.state])).toEqual([
      ["make", "done"],
      ["try", "skipped"],
      ["turn_on", "now"],
      ["give", "ahead"],
      ["decide", "ahead"],
      ["result", "ahead"],
    ]);
    expect(way.steps.map((step) => step.said).join(" ")).not.toMatch(/It is on|pull request is open|turned on without a try|It started on/);
    expect(setupStep(way.at)).toBe(4);

    // Home leads with it, however long ago the other Genba's line last moved.
    expect(path(ctx).path).toMatchObject({ at: "elsewhere", line: LINE });
    expect(home(ctx).working.idle).toBe("Nothing is being worked on. No line is run from here, so nothing starts from here.");

    const floor = floorLine(ctx, line(second));
    expect(floor).toMatchObject({ state: "not_pushed", sentence: ELSEWHERE, sync: { state: "sensei_changed", pushed_at: null } });

    const detail = lineDetail(ctx, line(second));
    expect(detail.now).toMatchObject({ headline: way.headline, means: way.means, action: { label: "Take it over" } });
    expect(detail.starts).toBe("Nothing starts it from here. Once it is taken over: it starts when an issue gets the label genba on GitHub.");
    // The card that answers "Is it on?" does not say it was never turned on: it may be on where it was sent from.
    expect(fromElsewhere(floor)).toBe(true);
    expect(onPill(floor.state, false, false, fromElsewhere(floor))).toEqual({ tone: "idle", word: "Not run from here" });
    expect(fromElsewhere(floorLine(first.ctx, line(first)))).toBe(false);
    // Numbers offers the same next thing.
    expect(numbers(ctx, 7, null).empty?.action).toMatchObject({ label: "Take it over" });
  });

  it("is not tried: a try would change the steps of a line that may be on", async () => {
    const { fake, second } = await two();
    const before = versions(fake);
    await expect(tryLine(second, LINE, { items: [1, 2] })).rejects.toMatchObject({ code: "line_elsewhere", message: TRY_ELSEWHERE_OR, status: 409 });
    expect(versions(fake)).toBe(before);
    expect(line(second).record.pushed).toBeNull();
    // What it would cost is still said: asking changes nothing.
    await expect(tryLine(second, LINE, { items: [1, 2], estimate_only: true })).resolves.toMatchObject({ try_id: null });
    expect(TRY_ELSEWHERE_OR.startsWith(TRY_ELSEWHERE)).toBe(true);
  });

  it("is refused a try by what Sensei has now, also before a round read it", async () => {
    const fake = fakeWith({}, 12);
    const first = await genba(fake);
    await turnOn(first, LINE, (await planLine(first, LINE)).digest);
    // No round yet: this Genba has not read Sensei's lists.
    const second = await genba(fake);
    second.ctx.lists.agents = null;
    const before = versions(fake);
    await expect(tryLine(second, LINE, { items: [1] })).rejects.toMatchObject({ code: "line_elsewhere" });
    expect(versions(fake)).toBe(before);
  });

  it("is not given an issue from here", async () => {
    const { second } = await two();
    await expect(sendItem(second, LINE, 3)).rejects.toMatchObject({ code: "line_is_off" });
  });

  it("is taken over by turning it on, and is run from here from then on", async () => {
    const { fake, second } = await two();
    const plan = await planLine(second, LINE);
    expect(plan.can_turn_on).toBe(true);
    await turnOn(second, LINE, plan.digest);
    await pass(fake, second, 0);
    expect(elsewhere(second.ctx, line(second))).toBe(false);
    expect(line(second).record).toMatchObject({ on: true });
    const way = pathOfLine(second.ctx, line(second));
    expect(way.at).not.toBe("elsewhere");
    expect(way.steps.find((step) => step.id === "turn_on")).toMatchObject({ state: "done", said: "It is on." });
    expect(floorLine(second.ctx, line(second)).sentence).not.toBe(ELSEWHERE);
    // And it can be tried and given an issue as any line that is on.
    await expect(tryLine(second, LINE, { items: [1] })).resolves.toMatchObject({ try_id: expect.any(String) });
  });

  it("says the file's problems first: a file that cannot be sent cannot take anything over", async () => {
    const { fake } = await two();
    const dir = tempDir();
    writeLine(dir, LINE, shapeLine().text.replace("repo: acme/app", "repo: not a repo"));
    const third = engineFor(fake, { dir });
    await third.connect();
    await pass(fake, third, 0);
    expect(line(third).problems.length).toBeGreaterThan(0);
    expect(elsewhere(third.ctx, line(third))).toBe(true);
    expect(pathOfLine(third.ctx, line(third)).at).toBe("problems");
    expect(floorLine(third.ctx, line(third)).sentence).toMatch(/^The file has 1 problem/);
  });
});

describe("a line made here", () => {
  it("never takes the name of a line Sensei has", async () => {
    const fake = fakeWith({}, 12);
    const first = engineFor(fake);
    await first.connect();
    const made = createLine(first, { shape: "fix-it", name: NAME, repo: "acme/app", starts_when: { by_hand: true } });
    expect(made.id).toBe("issues-to-pull-requests");
    await turnOn(first, made.id, (await planLine(first, made.id)).digest);

    // Another Genba, a new folder: the same name in words, a name of its own on Sensei.
    const second = engineFor(fake);
    await second.connect();
    const again = await makeLine(second, { shape: "fix-it", name: NAME, repo: "acme/app", starts_when: { by_hand: true } });
    expect(again.id).toBe("issues-to-pull-requests-2");
    expect(again.name).toBe(NAME);
    expect(elsewhere(second.ctx, again)).toBe(false);
    expect(pathOfLine(second.ctx, again)).toMatchObject({ at: "made", headline: `${NAME} is saved. It is off.` });

    // So a try of it leaves the first one as it was.
    const before = JSON.stringify(fake.world.agents.get(lineAgent(made.id))?.versions.length);
    await expect(tryLine(second, again.id, { items: [1] })).resolves.toMatchObject({ try_id: expect.any(String) });
    expect(JSON.stringify(fake.world.agents.get(lineAgent(made.id))?.versions.length)).toBe(before);
    expect(fake.world.agents.has(lineAgent(again.id))).toBe(true);
  });

  it("does not take the name of a line that was tried and removed here either", async () => {
    const fake = fakeWith({}, 12);
    const engine = engineFor(fake);
    await engine.connect();
    const request = { shape: "fix-it" as const, name: NAME, repo: "acme/app", starts_when: { by_hand: true as const } };
    const made = await makeLine(engine, request);
    await tryLine(engine, made.id, { items: [1] });
    await pass(fake, engine, 400);
    removeLine(engine, made.id);
    // What it saved on Sensei is still there.
    expect(fake.world.agents.has(lineAgent(made.id))).toBe(true);
    const again = await makeLine(engine, request);
    expect(again.id).toBe("issues-to-pull-requests-2");
    expect(elsewhere(engine.ctx, again)).toBe(false);
    await expect(tryLine(engine, again.id, { items: [2] })).resolves.toMatchObject({ try_id: expect.any(String) });
  });

  it("steps past a line of which only a step is left on Sensei", async () => {
    const fake = fakeWith({}, 12);
    const engine = engineFor(fake);
    await engine.connect();
    engine.ctx.lists.agents = [{ name: stationAgent("issues-to-pull-requests", "triage"), version: 1 } as never];
    expect(createLine(engine, { shape: "fix-it", name: NAME, repo: "acme/app", starts_when: { by_hand: true } }).id).toBe("issues-to-pull-requests-2");
    // A name that only begins the same is another line.
    engine.ctx.lists.agents = [{ name: lineAgent("bugs-first"), version: 1 } as never];
    expect(createLine(engine, { shape: "fix-it", name: "Bugs", repo: "acme/app", starts_when: { by_hand: true } }).id).toBe("bugs");
  });
});

describe("a label that already starts a line", () => {
  it("is said while the line is set up, before it is saved", async () => {
    const { second } = await two();
    const source = second.ctx.lists.sources?.find((one) => one.where === "acme/app");
    expect(source).toBeDefined();
    const shape = await sourceShape(second.ctx, source!.id);
    expect(shape.starts).toEqual([{ label: "genba", by: NAME }]);
    const labels = shape.labels.map((one) => one.name);
    expect(labelCheck("Genba", labels, "acme/app", shape.starts)).toEqual({
      state: "taken",
      sentence: `Sensei already has a line named ${NAME} that starts from the label Genba in acme/app, and one label starts one line. Give this line another label, or none.`,
    });
    // Another label, no label, and a line that is saved already are read as before.
    expect(labelCheck("", labels, "acme/app", shape.starts).state).toBe("none");
    expect(labelCheck("bug", labels, "acme/app", shape.starts).state).not.toBe("taken");
    expect(labelCheck("genba", labels, "acme/app").state).not.toBe("taken");
  });

  it("names nothing of another repository, or before Sensei was read", async () => {
    const { fake, second } = await two();
    fake.repo("acme/other");
    await second.watcher.refreshLists();
    const other = second.ctx.lists.sources?.find((one) => one.where === "acme/other");
    expect((await sourceShape(second.ctx, other!.id)).starts).toEqual([]);
    const source = second.ctx.lists.sources?.find((one) => one.where === "acme/app");
    second.ctx.lists.rules = null;
    expect((await sourceShape(second.ctx, source!.id)).starts).toEqual([]);
  });
});
