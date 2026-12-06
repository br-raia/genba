/**
 * A pull request a person approved first opens ready for review, and one
 * nobody looked at opens as a draft: what a file that leaves `draft` out
 * comes to in each arrangement, at each level, on Sensei, and for a line
 * that was turned on before Genba read it so.
 */
import { describe, expect, it } from "vitest";
import { changeLevel, planLevel } from "../src/actions/levels.js";
import { pauseLine, planLine, saveFile, turnOff, turnOn } from "../src/actions/lines.js";
import { compile, digestsBefore, READS } from "../src/lines/compile.js";
import { levelOf, levelText } from "../src/lines/levels.js";
import { parseLine } from "../src/lines/schema.js";
import type { AgentStation } from "../src/shared/lines.js";
import { LEVEL_WORDS, LEVELS, type Level } from "../src/shared/rules.js";
import type { StepPolicy } from "../src/sensei/types.js";
import { shapeLine } from "./help.js";
import { comeOut, fileText, LINE, paused, policyOnSensei, ready, record, send, shown, type Stage } from "./stage3.js";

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
const policies = (text: string): Record<string, StepPolicy | undefined> =>
  Object.fromEntries((compile(lineOf(text), { step_policy: true }).agents.at(-1)?.steps ?? []).map((step) => [step.id, step.policy]));

/** A second station that changes the repository, after Build. */
const POLISH = "  - name: Polish\n    changes_repo: true\n    instructions: |\n      Tidy the change.\n";
const TWO = FILE.replace(REVIEW, `${POLISH}${REVIEW}`);
const written = (text: string, draft: boolean): string => text.replace(BUILD, `${BUILD}    draft: ${draft}\n`);

describe("the draft of a file that does not say", () => {
  it("is ready for review when the station right after is a person", () => {
    expect(FILE).not.toContain("draft");
    expect(drafts(FILE)).toEqual({ Build: false });
    expect(policies(FILE).build).toEqual({ draft: false, closes: "$input.issue.number", approve_before_push: true });
  });

  it("is a draft when no person looks at the change", () => {
    const alone = FILE.replace(REVIEW, "");
    expect(drafts(alone)).toEqual({ Build: true });
    expect(policies(alone).build).toEqual({ draft: true, closes: "$input.issue.number" });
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
    expect(policies(written(FILE, true)).build).toEqual({ draft: true, closes: "$input.issue.number", approve_before_push: true });
    expect(drafts(written(FILE, false))).toEqual({ Build: false });
    const alone = written(FILE.replace(REVIEW, ""), false);
    expect(drafts(alone)).toEqual({ Build: false });
    expect(policies(alone).build).toEqual({ draft: false, closes: "$input.issue.number" });
  });

  it("stays a draft with two stations that change the repository: the first opens the pull request before the person after the last one looks", () => {
    // Polish works on Build's pull request and opens none, so what it would say of `draft` is not sent.
    expect(drafts(TWO)).toEqual({ Build: true, Polish: false });
    expect(policies(TWO)).toMatchObject({
      build: { draft: true, closes: "$input.issue.number" },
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
    asks: { draft: false, closes: "$input.issue.number", approve_before_push: true },
    draft: { draft: true, closes: "$input.issue.number" },
    opens: { draft: false, closes: "$input.issue.number" },
    // The top step changes only `may`: the line opens as its stations say, here with a person first.
    merge: { draft: false, closes: "$input.issue.number", approve_before_push: true },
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
    expect(policyOnSensei(stage.fake)).toEqual({ draft: false, closes: "$input.issue.number", approve_before_push: true });
    await comeOut(stage, 1);
    expect(pulls(stage)).toEqual([false]);
  });

  it("is a draft at the level that asks nobody, and ready again when the line is lowered to asks", async () => {
    const stage = await ready();
    await put(stage, "draft");
    expect(policyOnSensei(stage.fake)).toEqual({ draft: true, closes: "$input.issue.number" });
    await send(stage, 1);
    expect(pulls(stage)).toEqual([true]);

    const plan = await planLevel(stage.engine, LINE, "asks");
    await changeLevel(stage.engine, LINE, { to: "asks", digest: plan.digest });
    expect(fileText(stage.engine)).not.toContain("draft");
    expect(policyOnSensei(stage.fake)).toEqual({ draft: false, closes: "$input.issue.number", approve_before_push: true });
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
    // A Genba that reads as this one does sent what the file said.
    expect(digestsBefore(shapeLine().line, { step_policy: true }, READS)).toEqual([]);
    // Nothing moved for a file that says `draft`, or that has no person after the change.
    expect(digestsBefore(lineOf(written(FILE, true)), { step_policy: true }, undefined)).toEqual([]);
    expect(digestsBefore(lineOf(FILE.replace(REVIEW, "")), { step_policy: true }, undefined)).toEqual([]);
    expect(digestsBefore(lineOf(TWO), { step_policy: true }, undefined)).toEqual([]);
  });

  it("is sent again by Genba on its next round, with nobody doing anything, and its next pull request opens ready", async () => {
    const stage = await before();
    const { engine, fake } = stage;
    expect(record(engine).pushed?.reads).toBeUndefined();
    expect(policyOnSensei(fake)).toMatchObject({ draft: true });
    expect(record(engine).pushed?.digest).not.toBe(engine.ctx.line(LINE)?.compiled?.digest);

    await engine.watcher.round();
    expect(policyOnSensei(fake)).toEqual({ draft: false, closes: "$input.issue.number", approve_before_push: true });
    expect(record(engine).pushed).toMatchObject({ digest: engine.ctx.line(LINE)?.compiled?.digest, reads: READS });
    expect(record(engine)).toMatchObject({ on: true, level: "asks" });
    expect(shown(engine).sync.state).toBe("in_sync");
    expect(engine.ctx.data.history(LINE).map((entry) => entry.what)).toContain("reread");
    expect(engine.ctx.data.history(LINE).find((entry) => entry.what === "reread")?.sentence).toBe(
      "Genba sent the line to Sensei again as it reads the file now. The file did not change.",
    );

    await comeOut(stage, 1);
    expect([...fake.world.pulls.values()].map((pull) => pull.draft)).toEqual([false]);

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
