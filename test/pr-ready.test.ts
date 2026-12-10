/**
 * A pull request a person approved first opens ready for review, and one
 * nobody looked at opens as a draft: what a file that leaves `draft` out
 * comes to in each arrangement, at each level, on Sensei, and for a line
 * that was turned on before Genba read it so. The pull request is called
 * what the issue is called, on a Sensei that takes a title and on one that
 * refuses it. And the pages say of a draft that it is one.
 */
import type { FetchLike } from "@senselab-ai/sensei";
import { describe, expect, it } from "vitest";
import { sendItem } from "../src/actions/items.js";
import { changeLevel, planLevel } from "../src/actions/levels.js";
import { pauseLine, planLine, saveFile, turnOff, turnOn } from "../src/actions/lines.js";
import { tryLine } from "../src/actions/try.js";
import type { Engine } from "../src/engine/engine.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import { itemDetail } from "../src/floor/items.js";
import { pathOfLine } from "../src/floor/path.js";
import { detail, pullRequestView } from "../src/floor/read.js";
import type { Item } from "../src/floor/store.js";
import { compile, digestsBefore, READS, type CompileFor } from "../src/lines/compile.js";
import { levelOf, levelText } from "../src/lines/levels.js";
import { parseLine } from "../src/lines/schema.js";
import type { ItemDetail, PathView } from "../src/shared/api.js";
import type { AgentStation } from "../src/shared/lines.js";
import { LEVEL_WORDS, LEVELS, type Level } from "../src/shared/rules.js";
import type { Run, StepPolicy } from "../src/sensei/types.js";
import { storyWord } from "../src/web/lib/format.js";
import { call } from "./asking.js";
import { engineFor, fakeWith, shapeLine } from "./help.js";
import { answer, comeOut, fileText, LINE, pass, paused, policyOnSensei, ready, record, send, shown, type Stage } from "./stage3.js";

/** The starting shape: Triage, Build (changes the repository), Review (a person). It says nothing about `draft`. */
const FILE = shapeLine({ limits: { at_once: 5 } }).text;
const REVIEW = "  - name: Review\n    person: true\n";
const BUILD = "    changes_repo: true\n";

const parsed = (text: string) => parseLine(text, LINE, `lines/${LINE}.yaml`);
const lineOf = (text: string) => {
  const read = parsed(text);
  if (!read.line) throw new Error(read.problems.map((problem) => problem.sentence).join(" "));
  return read.line;
};
/** What the stations that change the repository say of `draft`, by name. */
const drafts = (text: string): Record<string, boolean> =>
  Object.fromEntries(
    lineOf(text)
      .stations.filter((station): station is AgentStation => station.kind === "agent" && station.changes_repo)
      .map((station) => [station.name, station.draft]),
  );
/** Each step's policy as Genba sends it, by the step's id. */
const policies = (text: string, sensei: Partial<CompileFor> = {}): Record<string, StepPolicy | undefined> =>
  Object.fromEntries((compile(lineOf(text), { step_policy: true, ...sensei }).agents.at(-1)?.steps ?? []).map((step) => [step.id, step.policy]));

/** A second station that changes the repository, after Build. */
const POLISH = "  - name: Polish\n    changes_repo: true\n    instructions: |\n      Tidy the change.\n";
const TWO = FILE.replace(REVIEW, `${POLISH}${REVIEW}`);
const written = (text: string, draft: boolean): string => text.replace(BUILD, `${BUILD}    draft: ${draft}\n`);

describe("the draft of a file that does not say", () => {
  it("is ready for review when the station right after is a person", () => {
    expect(FILE).not.toContain("draft");
    expect(drafts(FILE)).toEqual({ Build: false });
    expect(policies(FILE).build).toEqual({ draft: false, closes: "$input.issue.number", title: "$input.issue.title", approve_before_push: true });
  });

  it("is a draft when no person looks at the change", () => {
    const alone = FILE.replace(REVIEW, "");
    expect(drafts(alone)).toEqual({ Build: true });
    expect(policies(alone).build).toEqual({ draft: true, closes: "$input.issue.number", title: "$input.issue.title" });
  });

  it("is not made ready by a person before the station: such a file is refused, and a person after one station does nothing for the next", () => {
    // A person station that does not come right after a change has nothing to approve, so the file has a problem.
    const before = FILE.replace(REVIEW, "").replace("  - name: Build\n", `${REVIEW}  - name: Build\n`);
    expect(parsed(before).line).toBeNull();
    expect(parsed(before).problems.length).toBeGreaterThan(0);
    // Build, a person, then Polish: the person looked at Build's change, and is before Polish.
    const between = FILE.replace(REVIEW, `${REVIEW}${POLISH}`);
    expect(drafts(between)).toEqual({ Build: false, Polish: true });
  });

  it("is what the file says when it says: a draft beside a person, ready with nobody", () => {
    expect(drafts(written(FILE, true))).toEqual({ Build: true });
    expect(policies(written(FILE, true)).build).toEqual({ draft: true, closes: "$input.issue.number", title: "$input.issue.title", approve_before_push: true });
    expect(drafts(written(FILE, false))).toEqual({ Build: false });
    const alone = written(FILE.replace(REVIEW, ""), false);
    expect(drafts(alone)).toEqual({ Build: false });
    expect(policies(alone).build).toEqual({ draft: false, closes: "$input.issue.number", title: "$input.issue.title" });
  });

  it("stays a draft with two stations that change the repository: the first opens the pull request before the person after the last one looks", () => {
    // Polish works on Build's pull request and opens none, so what it would say of `draft` is not sent.
    expect(drafts(TWO)).toEqual({ Build: true, Polish: false });
    expect(policies(TWO)).toMatchObject({
      build: { draft: true, closes: "$input.issue.number", title: "$input.issue.title" },
      polish: { pr: "$build.output.pr_number", approve_before_push: true },
    });
    expect(policies(TWO).build).not.toHaveProperty("approve_before_push");
    expect(policies(TWO).polish).not.toHaveProperty("draft");
    // Written out, it is obeyed there too.
    expect(policies(written(TWO, false)).build).toMatchObject({ draft: false });
  });
});

describe("each level, from a file that says nothing about draft", () => {
  /** What Sensei is told for the station that opens the pull request, at each level. */
  const POLICY: Record<Level, StepPolicy> = {
    proposes: { approve_before_push: true },
    asks: { draft: false, closes: "$input.issue.number", title: "$input.issue.title", approve_before_push: true },
    draft: { draft: true, closes: "$input.issue.number", title: "$input.issue.title" },
    opens: { draft: false, closes: "$input.issue.number", title: "$input.issue.title" },
    // The top step changes only `may`: the line opens as its stations say, here with a person first.
    merge: { draft: false, closes: "$input.issue.number", title: "$input.issue.title", approve_before_push: true },
  };

  it.each(LEVELS)("is read back as %s, and compiles to that level's policy", (to) => {
    const text = levelText(FILE, to);
    expect(levelOf(lineOf(text))).toBe(to);
    expect(policies(text).build).toEqual(POLICY[to]);
  });

  it.each(LEVELS.flatMap((from) => LEVELS.filter((to) => to !== from).map((to) => [from, to] as const)))("goes from %s to %s and compiles to the policy of where it went", (from, to) => {
    const text = levelText(levelText(FILE, from), to);
    expect(parsed(text).problems).toEqual([]);
    expect(levelOf(lineOf(text))).toBe(to);
    // From a level without a person the top step keeps what that level wrote, as its stations say.
    const said = to === "merge" && from !== "asks" && from !== "proposes" ? POLICY[from] : POLICY[to];
    expect(policies(text).build).toEqual(said);
  });

  it("takes out the draft a higher level wrote when a line is lowered to asks, so the pull request opens ready", () => {
    for (const from of ["draft", "opens"] as const) {
      const up = levelText(FILE, from);
      expect(up, from).toContain(`draft: ${from === "draft"}`);
      const back = levelText(up, "asks");
      expect(back, from).not.toContain("draft");
      expect(drafts(back), from).toEqual({ Build: false });
    }
    // There and back is the file it was.
    expect(levelText(levelText(FILE, "draft"), "asks")).toBe(FILE);
  });

  it("leaves a draft a person wrote beside their own person station: the level is asks already, and nothing is rewritten", () => {
    const own = written(FILE, true);
    expect(levelOf(lineOf(own))).toBe("asks");
    expect(levelText(own, "asks")).toBe(own);
  });

  it("leaves draft as written when it puts a person after the last of two stations that change the repository", () => {
    const up = levelText(TWO, "draft");
    expect(drafts(up)).toEqual({ Build: true, Polish: true });
    const back = levelText(up, "asks");
    expect(levelOf(lineOf(back))).toBe("asks");
    expect(back).toContain("draft: true");
    expect(policies(back)).toMatchObject({ build: { draft: true }, polish: { approve_before_push: true } });
    // And from the level that opens one: ready, as it was written, and not by the person Genba put in.
    expect(policies(levelText(levelText(TWO, "opens"), "asks"))).toMatchObject({ build: { draft: false } });
  });

  it("says in the words of the level that the pull request opens ready for review", () => {
    expect(LEVEL_WORDS.asks.sentence).toBe("A person looks at each change before anything is pushed. The pull request then opens ready for review.");
    expect(LEVEL_WORDS.asks.sentence).not.toMatch(/\u2014|!/);
  });
});

describe("what opens on Sensei", () => {
  const pulls = (stage: Stage) => [...stage.fake.world.pulls.values()].map((pull) => pull.draft);

  /** The line's file at a level, and Sensei told. */
  async function put(stage: Stage, to: Level): Promise<void> {
    saveFile(stage.engine, LINE, levelText(fileText(stage.engine), to));
    await turnOn(stage.engine, LINE, (await planLine(stage.engine, LINE)).digest);
  }

  it("is a pull request ready for review once a person approved the change", async () => {
    const stage = await ready();
    expect(policyOnSensei(stage.fake)).toEqual({ draft: false, closes: "$input.issue.number", title: "$input.issue.title", approve_before_push: true });
    await comeOut(stage, 1);
    expect(pulls(stage)).toEqual([false]);
  });

  it("is a draft at the level that asks nobody, and ready again when the line is lowered to asks", async () => {
    const stage = await ready();
    await put(stage, "draft");
    expect(policyOnSensei(stage.fake)).toEqual({ draft: true, closes: "$input.issue.number", title: "$input.issue.title" });
    await send(stage, 1);
    expect(pulls(stage)).toEqual([true]);

    const plan = await planLevel(stage.engine, LINE, "asks");
    await changeLevel(stage.engine, LINE, { to: "asks", digest: plan.digest });
    expect(fileText(stage.engine)).not.toContain("draft");
    expect(policyOnSensei(stage.fake)).toEqual({ draft: false, closes: "$input.issue.number", title: "$input.issue.title", approve_before_push: true });
    await comeOut(stage, 2);
    expect(pulls(stage)).toEqual([true, false]);
  });

  it("is a draft when the file says so beside a person", async () => {
    const stage = await ready({ text: written(FILE, true) });
    await comeOut(stage, 1);
    expect(pulls(stage)).toEqual([true]);
  });
});

describe("a line that was turned on before Genba read a file so", () => {
  /**
   * The line as a Genba from before left it: Sensei has `draft: true`, the
   * record holds the digest that Genba made of the file, with no note of
   * how it read, and the file says nothing about `draft`.
   */
  async function before(options: Parameters<typeof ready>[0] = {}): Promise<Stage> {
    const stage = await ready({ ...options, text: written(FILE, true) });
    const { engine } = stage;
    // That Genba knew no `title`: the line is sent once more as it sent it.
    engine.ctx.noTitle = true;
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    engine.ctx.noTitle = false;
    engine.ctx.data.changeLine(LINE, (kept) => {
      const { reads: _reads, ...pushed } = kept.pushed!;
      return { pushed };
    });
    engine.ctx.folder.write(LINE, FILE);
    return stage;
  }

  it("has the digest a Genba from before made of the same file", () => {
    // What `test/golden/fix-it.json` held before this change: the starting shape, compiled with every pull request a draft.
    expect(digestsBefore(shapeLine().line, { step_policy: true }, undefined)).toContain("a7c84620078560c6");
    expect(compile(shapeLine().line, { step_policy: true }).digest).not.toBe("a7c84620078560c6");
    // A Genba that reads as this one does sent what the file said: with the issue's title, or without it to a Sensei that refused it.
    // The second is what `test/golden/fix-it.json` held before `title` was sent.
    expect(digestsBefore(shapeLine().line, { step_policy: true }, READS)).toEqual(["f5e1ba37fa9c4d69"]);
    // Only the title moved for a file that says `draft`, or that has no person after the change.
    const untitled = (text: string): string[] => [compile(lineOf(text), { step_policy: true, title: false }).digest];
    for (const text of [written(FILE, true), FILE.replace(REVIEW, ""), TWO]) {
      expect(digestsBefore(lineOf(text), { step_policy: true }, undefined)).toEqual(untitled(text));
      expect(untitled(text)).not.toContain(compile(lineOf(text), { step_policy: true }).digest);
    }
  });

  it("is sent again by Genba on its next round, with nobody doing anything, and its next pull request opens ready", async () => {
    const stage = await before();
    const { engine, fake } = stage;
    expect(record(engine).pushed?.reads).toBeUndefined();
    expect(policyOnSensei(fake)).toMatchObject({ draft: true });
    expect(record(engine).pushed?.digest).not.toBe(engine.ctx.line(LINE)?.compiled?.digest);

    await engine.watcher.round();
    expect(policyOnSensei(fake)).toEqual({ draft: false, closes: "$input.issue.number", title: "$input.issue.title", approve_before_push: true });
    expect(record(engine).pushed).toMatchObject({ digest: engine.ctx.line(LINE)?.compiled?.digest, reads: READS });
    expect(record(engine)).toMatchObject({ on: true, level: "asks" });
    expect(shown(engine).sync.state).toBe("in_sync");
    expect(engine.ctx.data.history(LINE).map((entry) => entry.what)).toContain("reread");
    expect(engine.ctx.data.history(LINE).find((entry) => entry.what === "reread")?.sentence).toBe(
      "Genba sent the line to Sensei again as it reads the file now. The file did not change.",
    );

    await comeOut(stage, 1);
    expect([...fake.world.pulls.values()].map((pull) => pull.draft)).toEqual([false]);
    // And it is called what the issue is called.
    expect([...fake.world.pulls.values()].map((pull) => pull.title)).toEqual(["Issue 1"]);

    // It is done once: later rounds send nothing.
    const versions = { ...record(engine).pushed?.agents };
    await engine.watcher.round();
    expect(record(engine).pushed?.agents).toEqual(versions);
  });

  it("stays paused when it was paused", async () => {
    const stage = await before();
    await pauseLine(stage.engine, LINE);
    await stage.engine.watcher.round();
    expect(policyOnSensei(stage.fake)).toMatchObject({ draft: false });
    expect(paused(stage.fake)).toBe(true);
    expect(record(stage.engine).paused).not.toBeNull();
  });

  it("is left for a person when the file changed too", async () => {
    const stage = await before();
    stage.engine.ctx.folder.write(LINE, FILE.replace("at_once: 5", "at_once: 4"));
    await stage.engine.watcher.round();
    expect(policyOnSensei(stage.fake)).toMatchObject({ draft: true });
    expect(shown(stage.engine).sync.state).toBe("file_changed");
  });

  it("is left for a person when someone changed the line on Sensei", async () => {
    const stage = await before();
    const { engine, fake } = stage;
    const there = fake.world.agents.get("genba-issues-to-prs")!.versions.at(-1)!.definition;
    await engine.ctx.must().saveAgent({ ...there, description: "Changed on Sensei." } as never);
    await engine.watcher.refreshLists();
    await engine.watcher.round();
    expect(policyOnSensei(fake)).toMatchObject({ draft: true });
    expect(shown(engine).sync.state).toBe("both_changed");
  });

  it("is left as it is while it is off", async () => {
    const stage = await before();
    await turnOff(stage.engine, LINE);
    await stage.engine.watcher.round();
    expect(policyOnSensei(stage.fake)).toMatchObject({ draft: true });
  });

  it("is not how a person's own change to a file is sent: a line this Genba sent waits to be turned on again", async () => {
    const stage = await ready({ text: written(FILE, true) });
    const { engine, fake } = stage;
    expect(record(engine).pushed?.reads).toBe(READS);
    // The person takes `draft: true` out of the file.
    saveFile(engine, LINE, FILE);
    await engine.watcher.round();
    expect(policyOnSensei(fake)).toMatchObject({ draft: true });
    expect(shown(engine).sync.state).toBe("file_changed");
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(policyOnSensei(fake)).toMatchObject({ draft: false });
  });
});

describe("the title of the pull request", () => {
  const OLD = { fake: { parts: { title_policy: false } } };
  const titles = (stage: Stage): (string | null)[] => [...stage.fake.world.pulls.values()].map((pull) => pull.title);
  const saves = (fake: FakeSensei, from: number): number => fake.seen.slice(from).filter((one) => one.startsWith("PUT /v1/agents/")).length;
  const notes = (engine: Engine): string[] => engine.ctx.data.history(LINE).map((entry) => entry.what);
  /** The same folder and the same Sensei, in a Genba that was started again. */
  async function again(stage: Stage): Promise<Stage> {
    const engine = engineFor(stage.fake, { dir: stage.engine.ctx.dir, home: stage.engine.ctx.home });
    await engine.connect();
    return { fake: stage.fake, engine };
  }

  it("is the issue's title for the station that opens it on a line that takes an issue, and for no other", () => {
    expect(policies(FILE).build).toMatchObject({ closes: "$input.issue.number", title: "$input.issue.title" });
    // A station that works on the pull request another one opened names nothing.
    expect(policies(TWO).polish).not.toHaveProperty("title");
    // A line that only proposes opens nothing.
    expect(policies(levelText(FILE, "proposes")).build).toEqual({ approve_before_push: true });
    // A line that starts on a schedule has no issue to take a title from.
    const scheduled = compile(shapeLine({ starts_when: { schedule: "every weekday at 09:00" } }).line, { step_policy: true });
    expect(scheduled.takes_issue).toBe(false);
    for (const step of scheduled.agents.at(-1)?.steps ?? []) expect(step.policy ?? {}).not.toHaveProperty("title");
    // For a Sensei that refuses the key the line is what it was before there was one.
    expect(policies(FILE, { title: false }).build).toEqual({ draft: false, closes: "$input.issue.number", approve_before_push: true });
  });

  it("is what the issue is called on a Sensei that knows the key: by its label and by hand", async () => {
    const stage = await ready();
    const { engine, fake } = stage;
    expect(engine.ctx.noTitle).toBe(false);
    expect(policyOnSensei(fake)).toMatchObject({ title: "$input.issue.title" });
    await comeOut(stage, 1);
    // By hand: Genba reads the issue from Sensei and hands it on whole, as a label does.
    await sendItem(engine, LINE, 2);
    await pass(stage);
    const second = engine.ctx.store.all().find((one) => one.number === 2) as Item;
    await answer(stage, second, "approve");
    expect(titles(stage)).toEqual(["Issue 1", "Issue 2"]);
    expect([...fake.world.pulls.values()].map((pull) => pull.closes)).toEqual([1, 2]);
  });

  it("is one line of at most 250 characters, whatever the issue's title holds", async () => {
    const fake = fakeWith({}, 0);
    fake.issue("acme/app", { number: 7, title: `  Fix\nthe   login\tpage ${"x".repeat(300)}`, body: "It is broken." });
    const stage = await ready({ use: fake });
    await comeOut(stage, 7);
    const [title] = titles(stage) as string[];
    expect(title.startsWith("Fix the login page xxx")).toBe(true);
    expect(title).toHaveLength(250);
    expect(title.endsWith("x…")).toBe(true);
  });

  it("is left to Sensei where the issue was not read: a Sensei with no way into the repository hands on a number only", async () => {
    const stage = await ready({ fake: { parts: { sources: false, rules: false } } });
    const { engine, fake } = stage;
    expect(policyOnSensei(fake)).toMatchObject({ title: "$input.issue.title" });
    await sendItem(engine, LINE, 3);
    await pass(stage);
    const item = engine.ctx.store.all().find((one) => one.number === 3) as Item;
    expect(fake.world.runs.get(item.id)?.run.input).toEqual({ issue: { number: 3, url: "https://github.com/acme/app/issues/3" } });
    await answer(stage, item, "approve");
    // The title comes to nothing, so the key is left out and the run goes on: the pull request opens as it did before.
    expect(engine.ctx.store.get(item.id)).toMatchObject({ state: "out" });
    expect(titles(stage)).toEqual([null]);
    expect([...fake.world.pulls.values()].map((pull) => pull.closes)).toEqual([3]);
  });

  it("is refused by a Sensei from before the key, in the words Genba tells it by", async () => {
    const fake = fakeWith(OLD.fake, 1);
    const definition = { agent: "a-line", input: { "issue?": "object" }, steps: [{ id: "one", agent: "nobody-saved", policy: { closes: "$input.issue.number", title: "$input.issue.title" } }] };
    expect(call(fake, "PUT", "/v1/agents/a-line", { definition })).toMatchObject({
      status: 400,
      code: "invalid_definition",
      body: { error: { message: "steps[0].policy: unknown key 'title'. Known: draft, closes, branch, pr, approve_before_push, open_pr, asks" } },
    });
    // The same definition is taken once Sensei has the key, as far as the key goes.
    fake.world.parts.title_policy = true;
    expect(call(fake, "POST", "/v1/agents/check", { definition }).body).toMatchObject({ ok: false, error: expect.stringMatching(/no saved agent called 'nobody-saved'/) });
  });

  it("works on a Sensei that refuses the key: the line is sent without it, turned on, and its pull request opens", async () => {
    const fake = fakeWith(OLD.fake, 40);
    const stage = await ready({ use: fake });
    const { engine } = stage;
    // Sensei refused the line once, for the key. Genba sent it again without, and remembers.
    expect(engine.ctx.noTitle).toBe(true);
    expect(saves(fake, 0)).toBe(6);
    expect(policyOnSensei(fake)).toEqual({ draft: false, closes: "$input.issue.number", approve_before_push: true });
    // The refused save made no version, and the line is as Genba compiles it for this Sensei.
    expect(fake.world.agents.get("genba-issues-to-prs")?.versions).toHaveLength(1);
    expect(record(engine)).toMatchObject({ on: true, pushed: { digest: engine.ctx.line(LINE)?.compiled?.digest, reads: READS } });
    expect(engine.ctx.line(LINE)?.compiled?.digest).toBe(compile(lineOf(FILE), { step_policy: true, title: false }).digest);
    // Nothing of it is shown: the line is in step, and its plan has nothing to send.
    expect(shown(engine).sync).toMatchObject({ state: "in_sync", sentence: "Sensei has this line as the file says it." });
    expect((await planLine(engine, LINE)).summary).toBe("Sensei already has this line as the file says it. Turning it on changes nothing there.");
    expect(notes(engine)).toEqual(["turned_on"]);

    await comeOut(stage, 1);
    expect([...fake.world.pulls.values()]).toMatchObject([{ draft: false, closes: 1, title: null }]);
    expect(itemDetail(engine.ctx, engine.ctx.store.all().find((one) => one.number === 1) as Item)).toMatchObject({ state: "out", pull_request: { state: "open", draft: false } });

    // What it learned holds while the server runs: the next thing sent is not refused first.
    const from = fake.seen.length;
    const plan = await planLevel(engine, LINE, "draft");
    expect(JSON.stringify(plan.steps)).not.toContain("title");
    await engine.watcher.round();
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(saves(fake, from)).toBe(3);
  });

  it("works for a change of level after Genba was started again on such a Sensei, and for a try as the first thing sent", async () => {
    const first = await ready({ ...OLD, text: levelText(FILE, "opens") });
    // Started again, Genba makes its first round, as a server does before anyone can press anything.
    const lowered = await again(first);
    await lowered.engine.watcher.round();
    const plan = await planLevel(lowered.engine, LINE, "asks");
    expect(JSON.stringify(plan.steps)).not.toContain("title");
    await changeLevel(lowered.engine, LINE, { to: "asks", digest: plan.digest });
    expect(lowered.engine.ctx.noTitle).toBe(true);
    expect(policyOnSensei(first.fake)).toEqual({ draft: false, closes: "$input.issue.number", approve_before_push: true });
    expect(shown(lowered.engine).sync.state).toBe("in_sync");
    expect(record(lowered.engine).level).toBe("asks");

    // A line that is off, tried before it was ever turned on.
    const fake = fakeWith(OLD.fake, 3);
    const engine = engineFor(fake);
    await engine.connect();
    engine.ctx.folder.write(LINE, FILE);
    const tried = await tryLine(engine, LINE, { items: [2] });
    expect(tried.try_id).not.toBeNull();
    expect(engine.ctx.noTitle).toBe(true);
    expect(policyOnSensei(fake)).not.toHaveProperty("title");
  });

  it("sends nothing and says nothing when Genba is started again on such a Sensei", async () => {
    const first = await ready(OLD);
    const versions = { ...record(first.engine).pushed?.agents };
    const stage = await again(first);
    const { engine, fake } = stage;
    // Until it has asked, Genba compiles the line with the key.
    expect(engine.ctx.noTitle).toBe(false);
    await engine.watcher.round();
    expect(engine.ctx.noTitle).toBe(true);
    expect(record(engine).pushed?.agents).toEqual(versions);
    expect(fake.world.agents.get("genba-issues-to-prs")?.versions).toHaveLength(1);
    expect(shown(engine).sync.state).toBe("in_sync");
    expect(notes(engine)).toEqual(["turned_on"]);
    expect(paused(fake)).toBe(false);
    // Later rounds ask nothing more.
    const from = fake.seen.length;
    await engine.watcher.round();
    expect(saves(fake, from)).toBe(0);
  });

  it("gives a line that is on the issue's title once Sensei has the key and Genba is started again, with nobody doing anything", async () => {
    const first = await ready(OLD);
    await comeOut(first, 1);
    expect(titles(first)).toEqual([null]);
    // Sensei is updated. The Genba that runs keeps what it learned: it does not ask at every round.
    first.fake.world.parts.title_policy = true;
    await first.engine.watcher.round();
    expect(policyOnSensei(first.fake)).not.toHaveProperty("title");

    const stage = await again(first);
    await stage.engine.watcher.round();
    expect(stage.engine.ctx.noTitle).toBe(false);
    expect(policyOnSensei(stage.fake)).toEqual({ draft: false, closes: "$input.issue.number", title: "$input.issue.title", approve_before_push: true });
    expect(shown(stage.engine).sync.state).toBe("in_sync");
    expect(notes(stage.engine)).toContain("reread");
    await comeOut(stage, 2);
    expect(titles(stage)).toEqual([null, "Issue 2"]);
  });

  it("leaves a line alone whose file a person changed, whatever Sensei knows of a title", async () => {
    const first = await ready(OLD);
    first.fake.world.parts.title_policy = true;
    saveFile(first.engine, LINE, written(FILE, true));
    const stage = await again(first);
    await stage.engine.watcher.round();
    expect(policyOnSensei(stage.fake)).toEqual({ draft: false, closes: "$input.issue.number", approve_before_push: true });
    expect(shown(stage.engine).sync.state).toBe("file_changed");
    expect(notes(stage.engine)).not.toContain("reread");
  });

  it("does not take another refusal of Sensei's for this one: it is said as it was", async () => {
    const fake = fakeWith({}, 1);
    const refusing: FetchLike = async (url, init) => {
      if (init.method === "PUT" && new URL(url).pathname === "/v1/agents/genba-issues-to-prs") {
        return { status: 400, body: null, text: async () => JSON.stringify({ error: { code: "invalid_definition", message: "steps[1].policy: unknown key 'closes'. Known: draft, title" } }) };
      }
      return fake.fetch(url, init);
    };
    const engine = engineFor(fake, { fetch: refusing });
    await engine.connect();
    engine.ctx.folder.write(LINE, FILE);
    const from = fake.seen.length;
    await expect(turnOn(engine, LINE, (await planLine(engine, LINE)).digest)).rejects.toThrow(/unknown key 'closes'/);
    expect(engine.ctx.noTitle).toBe(false);
    expect(record(engine).on).toBeFalsy();
    // The two stations were saved once, and the line was not tried a second time.
    expect(saves(fake, from)).toBe(2);
  });
});

describe("what the pages say once a pull request opened", () => {
  const READY_LEFT = "What is left is yours: read it and merge it on GitHub. The issue closes then.";
  const DRAFT_LEFT = "What is left is yours: read it, press Ready for review on GitHub, then merge it. The issue closes then.";

  const held = (stage: Stage, issue: number): Item => stage.engine.ctx.store.all().find((one) => one.number === issue && !one.try) as Item;
  const page = (stage: Stage, issue: number): ItemDetail => itemDetail(stage.engine.ctx, held(stage, issue));
  const home = (stage: Stage): PathView => pathOfLine(stage.engine.ctx, stage.engine.ctx.line(LINE)!);
  const pill = (item: ItemDetail): string => storyWord(item.state, item.try, item.pull_request !== null, item.pull_request?.draft === true);

  /** A line that opens a draft pull request and asks nobody, with one issue that came out. */
  async function drafted(options: Parameters<typeof ready>[0] = {}): Promise<Stage> {
    const stage = await ready({ ...options, text: levelText(FILE, "draft") });
    await send(stage, 1);
    return stage;
  }

  it("says an open draft is a draft, and that it is marked ready for review on GitHub before it is merged", async () => {
    const stage = await drafted();
    const item = page(stage, 1);
    const number = item.pull_request?.number;
    expect(item.pull_request).toMatchObject({ state: "open", fate: "open", word: "Open", draft: true });
    expect(item).toMatchObject({ state: "out", headline: `It opened draft pull request #${number}.`, means: "The pull request is open on GitHub.", after: DRAFT_LEFT });
    expect(pill(item)).toBe("Draft pull request opened");
    // Home, the same.
    expect(home(stage)).toMatchObject({ at: "done", headline: `Issues to pull requests opened its first pull request as a draft: #${number}.`, means: DRAFT_LEFT });
    expect(home(stage).action).toMatchObject({ label: "Open it on GitHub" });
    // Nowhere is a person told to merge it as it is, and nothing is written with a long dash.
    for (const said of [item.headline, item.means, item.after ?? "", home(stage).headline, home(stage).means]) {
      expect(said).not.toContain("read it and merge it");
      expect(said).not.toMatch(/\u2014|!/);
    }
  });

  it("says what it said before of a pull request that opened ready for review", async () => {
    const stage = await ready();
    await comeOut(stage, 1);
    const item = page(stage, 1);
    const number = item.pull_request?.number;
    expect(item.pull_request).toMatchObject({ state: "open", draft: false });
    expect(item).toMatchObject({ headline: `It opened pull request #${number}.`, means: "The pull request is open on GitHub.", after: READY_LEFT });
    expect(pill(item)).toBe("Pull request opened");
    expect(home(stage)).toMatchObject({ at: "done", headline: `Issues to pull requests opened its first pull request: #${number}.`, means: READY_LEFT });
  });

  it("says what it said before while how the pull request opened is not read, and says draft once it is", async () => {
    const first = await drafted();
    // A Genba opened later: it has the issue from Sensei's list, and has not read its stations.
    const engine = engineFor(first.fake, { dir: first.engine.ctx.dir, home: first.engine.ctx.home, watch: { details: 0 } });
    await engine.connect();
    await engine.watcher.round();
    const later: Stage = { fake: first.fake, engine };
    expect(held(later, 1).detail).toBeNull();
    const item = page(later, 1);
    const number = item.pull_request?.number;
    expect(item.pull_request).toMatchObject({ state: "open", draft: null });
    expect(item).toMatchObject({ headline: `It opened pull request #${number}.`, after: READY_LEFT });
    expect(pill(item)).toBe("Pull request opened");
    expect(home(later)).toMatchObject({ headline: `Issues to pull requests opened its first pull request: #${number}.`, means: READY_LEFT });

    // Its page reads the stations, as the route does.
    await engine.watcher.read(held(later, 1).id);
    expect(page(later, 1)).toMatchObject({ headline: `It opened draft pull request #${number}.`, after: DRAFT_LEFT, pull_request: { draft: true } });
    expect(home(later).means).toBe(DRAFT_LEFT);
    engine.close();
  });

  it("stops saying draft once the pull request is merged or closed", async () => {
    const stage = await drafted();
    const number = page(stage, 1).pull_request?.number as number;
    stage.fake.pull("acme/app", number, "merged");
    await pass(stage);
    expect(page(stage, 1)).toMatchObject({ headline: `Its pull request #${number} was merged.`, after: null, pull_request: { state: "merged", draft: false } });
    expect(pill(page(stage, 1))).toBe("Pull request opened");
    expect(home(stage)).toMatchObject({ headline: `Issues to pull requests opened its first pull request: #${number}.`, means: "It is merged. Nothing is left to do." });
  });

  it("says draft on a Sensei that does not say what became of a pull request, until a person says how it turned out", async () => {
    const stage = await drafted({ fake: { parts: { pull_request: false } } });
    const item = page(stage, 1);
    expect(item.pull_request).toMatchObject({ state: "not_known", draft: true });
    expect(item).toMatchObject({ headline: `It opened draft pull request #${item.pull_request?.number}.`, after: DRAFT_LEFT });
    expect(pullRequestView("https://github.com/acme/app/pull/7", undefined, "success", true)).toMatchObject({ sentence: "A person said it was merged.", draft: false });
  });

  it("leaves the words as they were where the merge is offered in Genba: Sensei marks a draft ready when it is allowed", async () => {
    const stage = await ready({ text: levelText(levelText(FILE, "draft"), "merge") });
    await send(stage, 1);
    expect(held(stage, 1).draft).toBe(true);
    const item = page(stage, 1);
    expect(item.merge).not.toBeNull();
    expect(item.pull_request).toMatchObject({ state: "open", draft: null });
    // Where the merge cannot be offered yet, what is left says why. It still does not say draft.
    expect(item).toMatchObject({ headline: `It opened pull request #${item.pull_request?.number}.`, after: item.merge?.not_possible ?? READY_LEFT });
    expect(item.after).not.toContain("Ready for review");
  });

  it("reads a draft from the station that opened the pull request, also when a later station added to it", async () => {
    const stage = await ready({ text: TWO });
    const item = await send(stage, 1);
    await pass(stage, 300);
    // Build opened the pull request before anyone looked. Polish waits for a person with its change.
    expect([...stage.fake.world.pulls.values()].map((pull) => pull.draft)).toEqual([true]);
    expect(held(stage, 1)).toMatchObject({ state: "needs_person", station: "review" });
    await answer(stage, item, "approve");
    expect(held(stage, 1)).toMatchObject({ state: "out", draft: true });
    expect(page(stage, 1)).toMatchObject({ after: DRAFT_LEFT, pull_request: { draft: true } });
  });

  it("reads how a pull request opened from the policy of the station run that opened it", () => {
    const stations = [
      { id: "build", name: "Build", kind: "repo" as const, step: "build" },
      { id: "polish", name: "Polish", kind: "repo" as const, step: "polish" },
    ];
    const child = (step: string, policy: Record<string, unknown> | undefined, url: string | null): Run =>
      ({ id: `run-${step}`, step, status: "verified", ...(policy ? { policy } : {}), result: url ? { pr_url: url } : {}, usage: {} }) as unknown as Run;
    const read = (...steps: Run[]): boolean | null => detail({ id: "parent", status: "done", steps } as unknown as Run, stations, new Date(0), new Map()).draft;
    const url = "https://github.com/acme/app/pull/7";
    expect(read(child("build", { draft: true, closes: 3 }, url))).toBe(true);
    expect(read(child("build", { draft: false, closes: 3 }, url))).toBe(false);
    // A policy that says nothing of a draft opens it ready.
    expect(read(child("build", {}, url))).toBe(false);
    // No policy at all, or no pull request: Genba has not read how it opened.
    expect(read(child("build", undefined, url))).toBeNull();
    expect(read(child("build", { draft: true }, null))).toBeNull();
    // A station that worked on the pull request another one opened says nothing of how it opened.
    expect(read(child("build", { draft: true }, url), child("polish", { pr: 7, approve_before_push: true }, url))).toBe(true);
    expect(read(child("build", { draft: false }, url), child("polish", { pr: 7, draft: true }, url))).toBe(false);
  });

  it("has a word for the pill of each", () => {
    expect(storyWord("out", false, true, true)).toBe("Draft pull request opened");
    expect(storyWord("out", false, true, false)).toBe("Pull request opened");
    expect(storyWord("out", false, true)).toBe("Pull request opened");
    // A try and an issue with no pull request never say draft.
    expect(storyWord("out", true, true, true)).toBe("A try: worked");
    expect(storyWord("out", false, false, true)).toBe("Done");
  });
});
