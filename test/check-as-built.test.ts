/**
 * The check of a change, as Sensei gives it on the run that made it. Sensei
 * writes it in `result.verification`: a status, a sentence, and for a
 * verified change how far the check goes. The shapes here are the ones a
 * Sensei answered with on 10 December 2026, with the names made up.
 */
import { describe, expect, it } from "vitest";
import { planLine, turnOn } from "../src/actions/lines.js";
import { tryLine, tryState, tryWhole } from "../src/actions/try.js";
import type { Engine } from "../src/engine/engine.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import { itemDetail } from "../src/floor/items.js";
import { needsYou } from "../src/floor/pages.js";
import { detail } from "../src/floor/read.js";
import { proofOf, unprovenOf } from "../src/floor/tries.js";
import type { Run } from "../src/sensei/types.js";
import { engineFor, fakeWith, shapeLine } from "./help.js";

const STATIONS = [
  { id: "triage", name: "Triage", kind: "agent" as const, step: "triage" },
  { id: "build", name: "Build", kind: "repo" as const, step: "build" },
  { id: "review", name: "Review", kind: "person" as const, step: "build" },
];

const suite = (passed: number, failed: number, failing: string[] = []) => ({ errors: null, failed, passed, failing, skipped: 0, exit_code: failed ? 1 : 0, framework: "node", timed_out: false });

/** A verified change where a new test fails without the change and passes with it. */
const PROVEN = {
  status: "verified",
  summary: "16 existing tests pass. 1 new test passes, and fails without the change.",
  before: suite(16, 0),
  after: suite(17, 0),
  tests_touched: ["test/total.test.js"],
  newly_failing: [],
  fixed: [],
  level: "proven",
  label: "Verified",
  proof: { basis: "names", new_tests: 1, pass_with: 1, fail_without: 1, pass_both: [], fail_with: [], not_shown: [], asked_for_tests: true, existing_passed: 16 },
};

/** A verified change where the tests that were there pass and nothing checks the new code. */
const EXISTING_ONLY = {
  ...PROVEN,
  summary: "16 existing tests pass. 1 new test passes, but it passes without the change too, so it does not check it.",
  after: suite(16, 0),
  level: "existing_only",
  label: "Existing tests pass",
  proof: { ...PROVEN.proof, fail_without: 0, pass_both: ["test/total.test.js::adds the tax"] },
};

/** A change whose tests fail. Sensei gives no level and no label then. */
const FAILED = {
  status: "failed",
  summary: "1 test fails with the change that passed before it: rounds half up.",
  before: suite(16, 0),
  after: suite(15, 1, ["rounds half up"]),
  tests_touched: [],
  newly_failing: ["rounds half up"],
  fixed: [],
};

const triage = { id: "run-triage", step: "triage", status: "done", result: { kind: "agent", summary: "The issue is ready.", evidence: ["Read the issue."], not_sure: [] }, usage: {} };
/** The run of the step that changed the repository. Sensei gives it a summary and the check, and no list of what it checked. */
const build = (status: string, verification: unknown, more: Record<string, unknown> = {}) => ({
  id: "run-build",
  step: "build",
  status,
  error: null,
  result: { attempt: 1, summary: "Changed src/total.js.", verification, changed_files: ["src/total.js"], diff_stat: " 1 file changed, 2 insertions(+)" },
  usage: {},
  ...more,
});
const read = (status: string, child: unknown) => detail({ id: "parent", status, steps: [triage, child] } as unknown as Run, STATIONS, new Date(0), new Map());
const step = (status: string, child: unknown) => read(status, child).stations[1];

describe("the check of a change, read from a run", () => {
  it("shows what Sensei says of a check that proves the change as what was checked", () => {
    expect(step("done", build("verified", PROVEN))).toMatchObject({ state: "passed", evidence: [PROVEN.summary], not_sure: [], why: null });
  });

  it("says of a check that only shows the old tests still pass that Sensei is not sure, and ticks nothing", () => {
    expect(step("done", build("verified", EXISTING_ONLY))).toMatchObject({ state: "passed", evidence: [], not_sure: [EXISTING_ONLY.summary], why: null });
  });

  it("keeps what a step listed itself after the check", () => {
    const child = build("verified", PROVEN);
    const listed = { ...child, result: { ...child.result, evidence: ["Ran the linter."], not_sure: ["The old export."] } };
    expect(step("done", listed)).toMatchObject({ evidence: [PROVEN.summary, "Ran the linter."], not_sure: ["The old export."] });
    const unproven = { ...listed, result: { ...listed.result, verification: EXISTING_ONLY } };
    expect(step("done", unproven)).toMatchObject({ evidence: ["Ran the linter."], not_sure: [EXISTING_ONLY.summary, "The old export."] });
  });

  it("asks a person about a change whose check failed with what failed, on the question and on the step", () => {
    const waiting = build("waiting", FAILED, { waiting_for: "approval", policy: { approve_before_push: true } });
    const seen = read("waiting", waiting);
    const why = `The change did not pass its check. ${FAILED.summary}`;
    expect(seen.question).toMatchObject({ kind: "approval", text: "Open the pull request?", why });
    expect(seen.stations[1]).toMatchObject({ evidence: [], not_sure: [], why });
    // A check that could not be made is not one that held.
    const unverified = read("waiting", build("waiting", { ...FAILED, status: "unverified", summary: "The tests could not be run." }, { waiting_for: "approval" }));
    expect(unverified.question?.why).toBe("The change did not pass its check. The tests could not be run.");
  });

  it("asks with no reason about a change whose check held", () => {
    for (const held of [PROVEN, EXISTING_ONLY]) {
      const seen = read("waiting", build("waiting", held, { waiting_for: "approval" }));
      expect(seen.question).toMatchObject({ kind: "approval", why: null });
      expect(seen.stations[1].why).toBeNull();
    }
  });

  it("says why a change ended when Sensei gave no error: its tests fail", () => {
    const why = `The change did not pass its check. ${FAILED.summary}`;
    expect(step("failed", build("failed", FAILED))).toMatchObject({ state: "failed", why });
    expect(step("failed", build("unverified", { ...FAILED, status: "unverified" }))).toMatchObject({ state: "sent_back", why });
    // An error Sensei gave is the reason, as before.
    expect(step("failed", build("failed", FAILED, { error: "budget_usd: the step reached its limit" })).why).toBe("budget_usd: the step reached its limit");
  });

  it("reads a check with no sentence, an older one, and none at all", () => {
    expect(step("done", build("verified", { status: "verified" }))).toMatchObject({ evidence: [], not_sure: [], why: null });
    expect(step("done", build("verified", null))).toMatchObject({ evidence: [], not_sure: [], why: null });
    expect(step("done", build("verified", "yes"))).toMatchObject({ evidence: [], not_sure: [] });
    const old = read("waiting", build("waiting", { ok: false }, { waiting_for: "approval" }));
    expect(old.question?.why).toBe("The change did not pass its check.");
    expect(step("failed", build("unverified", undefined)).why).toBe("The change did not pass its check.");
  });

  it("cuts a sentence that is too long to keep", () => {
    const long = { ...PROVEN, summary: "x".repeat(5000) };
    expect(step("done", build("verified", long)).evidence[0]).toHaveLength(300);
  });

  it("shows a proven check under a tried issue, and not one that proves nothing", () => {
    expect(proofOf(read("done", build("verified", PROVEN)).stations, "review")).toBe(PROVEN.summary);
    expect(unprovenOf(read("done", build("verified", PROVEN)).stations)).toBeNull();
    expect(proofOf(read("done", build("verified", EXISTING_ONLY)).stations, "review")).toBeNull();
    expect(unprovenOf(read("done", build("verified", EXISTING_ONLY)).stations)).toBe(EXISTING_ONLY.summary);
    // A step that gave no check at all has neither.
    expect(unprovenOf(read("done", build("verified", { status: "verified" })).stations)).toBeNull();
  });
});

const LINE = "issues-to-prs";
const BUILD = "genba-issues-to-prs--build";

async function onLine(): Promise<{ fake: FakeSensei; engine: Engine }> {
  const fake = fakeWith({}, 12);
  const engine = engineFor(fake);
  await engine.connect();
  engine.ctx.folder.write(LINE, shapeLine().text);
  await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
  return { fake, engine };
}

async function pass(fake: FakeSensei, engine: Engine, seconds: number): Promise<void> {
  fake.advance(seconds);
  await engine.watcher.round();
  await engine.watcher.round();
}

describe("the check of a change, on the pages", () => {
  it("shows the check beside the question of an issue that waits", async () => {
    const { fake, engine } = await onLine();
    fake.script(BUILD, { check: { summary: PROVEN.summary, level: "proven", label: "Verified" } }, 3);
    fake.label("acme/app", 3, "genba");
    await pass(fake, engine, 150);
    await pass(fake, engine, 60);
    const need = needsYou(engine.ctx, 50, 0).items[0];
    const seen = itemDetail(engine.ctx, engine.ctx.store.get(need.id)!);
    expect(seen.question).toMatchObject({ kind: "approval", why: null });
    expect(seen.stations[1]).toMatchObject({ id: "build", state: "passed", evidence: [PROVEN.summary], not_sure: [] });
  });

  it("tells the person who is asked that the check did not hold, and why", async () => {
    const { fake, engine } = await onLine();
    fake.script(BUILD, { end: "unverified", check: { summary: "The tests could not be run." } }, 3);
    fake.label("acme/app", 3, "genba");
    await pass(fake, engine, 150);
    await pass(fake, engine, 60);
    const need = needsYou(engine.ctx, 50, 0).items[0];
    const seen = itemDetail(engine.ctx, engine.ctx.store.get(need.id)!);
    const why = "The change did not pass its check. The tests could not be run.";
    expect(seen.question).toMatchObject({ kind: "approval", text: "Open the pull request?", why });
    expect(seen.stations[1]).toMatchObject({ id: "build", why, evidence: [] });
  });
});

describe("a finished try, opened after Genba was started again", () => {
  it("says what each issue's steps said, and not only that it ended", async () => {
    const fake = fakeWith({}, 12);
    const engine = engineFor(fake);
    await engine.connect();
    engine.ctx.folder.write(LINE, shapeLine().text);
    fake.script(BUILD, { check: { summary: PROVEN.summary, level: "proven", label: "Verified" } }, 1);
    fake.script(BUILD, { check: { summary: EXISTING_ONLY.summary, level: "existing_only", label: "Existing tests pass" } }, 2);
    const started = await tryLine(engine, LINE, { items: [1, 2] });
    for (let round = 0; round < 6 && !tryState(engine, started.try_id!).done; round += 1) await pass(fake, engine, 150);
    const before = tryState(engine, started.try_id!);
    expect(before.done).toBe(true);
    expect(before.items.map((item) => [item.number, item.checked, item.unproven])).toEqual([
      [1, PROVEN.summary, null],
      [2, null, EXISTING_ONLY.summary],
    ]);

    // Started again on the same folder, Genba has Sensei's short account of each issue and nothing its steps said.
    const later = engineFor(fake, { dir: engine.ctx.dir });
    await later.connect();
    await later.watcher.round();
    const short = tryState(later, started.try_id!);
    expect(short.items.every((item) => item.checked === null && item.unproven === null && item.did === null)).toBe(true);
    // Also then, the step where a person decides is not said to be done: a try asks nobody.
    expect(short.items.map((item) => item.steps.find((one) => one.kind === "person"))).toEqual([
      expect.objectContaining({ state: "skipped", words: "not asked in a try" }),
      expect.objectContaining({ state: "skipped", words: "not asked in a try" }),
    ]);

    // The page of the try reads them, so it says the same as before.
    const whole = await tryWhole(later, started.try_id!);
    expect(whole.items.map((item) => [item.number, item.checked, item.unproven, item.did, item.steps.map((one) => one.words)])).toEqual(
      before.items.map((item) => [item.number, item.checked, item.unproven, item.did, item.steps.map((one) => one.words)]),
    );
    expect(whole.items.every((item) => item.did !== null)).toBe(true);

    // With Sensei out of reach it says what is known, and does not fail.
    const third = engineFor(fake, { dir: engine.ctx.dir });
    await third.connect();
    await third.watcher.round();
    fake.down = true;
    await expect(tryWhole(third, started.try_id!)).resolves.toMatchObject({ done: true });
  });
});
