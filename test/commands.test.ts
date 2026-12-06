/**
 * The commands that do in a terminal what the pages do to a line: what
 * each prints, what each asks before it changes anything, and what each
 * refuses in one sentence. They call the same actions the pages call, so
 * the sentences and the records are the same.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { planLevel } from "../src/actions/levels.js";
import { sendItem } from "../src/actions/items.js";
import { planLine, saveFile } from "../src/actions/lines.js";
import { HELP, parseArgs, type Command } from "../src/cli/args.js";
import { commandCode, runCommand, type Io, type LineCommand } from "../src/cli/commands.js";
import { FAKE_KEY, type FakeSensei } from "../src/fake/sensei.js";
import { floorLine } from "../src/floor/lines.js";
import { needsYou } from "../src/floor/pages.js";
import { levelText } from "../src/lines/levels.js";
import { explain } from "../src/refusal.js";
import { saveKey } from "../src/signin/config.js";
import { tempDir } from "./help.js";
import { BUILD, comeOut, events, fail, fileText, level, LINE, pass, paused, policyOnSensei, range, ready, record, send, shown, type Stage } from "./stage3.js";

const MAIN = fileURLToPath(new URL("../src/cli/main.ts", import.meta.url));

/** A terminal for a test: keeps what was said, and answers a question as told. Null: there is nobody to ask. */
function terminal(stage: Stage, answers: boolean | null = null): { io: Io; said: string[]; asked: string[] } {
  const said: string[] = [];
  const asked: string[] = [];
  const io: Io = {
    say: (line) => void said.push(line),
    ask:
      answers === null
        ? null
        : async (question) => {
            asked.push(question);
            return answers;
          },
    // No test waits: the fake's clock moves instead.
    wait: async (ms) => stage.fake.advance(ms / 1000),
  };
  return { io, said, asked };
}

const command = (...typed: string[]): LineCommand => {
  const read = parseArgs(typed);
  if ("problem" in read) throw new Error(read.problem);
  return read.command as LineCommand;
};

/** Runs a command as typed. Answers what it said, or the one sentence it refused with. */
async function run(stage: Stage, typed: string[], answers: boolean | null = null): Promise<{ said: string[]; asked: string[]; refused: string | null; code: string | null }> {
  const { io, said, asked } = terminal(stage, answers);
  try {
    await runCommand(stage.engine, command(...typed), io);
    return { said, asked, refused: null, code: null };
  } catch (thrown) {
    const why = explain(thrown);
    return { said, asked, refused: why.sentence, code: why.code };
  }
}

describe("reading the new commands", () => {
  it("reads each of them", () => {
    const read = (...typed: string[]): Command => (parseArgs(typed) as { command: Command }).command;
    expect(read("needs")).toEqual({ name: "needs" });
    expect(read("answer", "#482", "approve")).toEqual({ name: "answer", item: "#482", decision: "approve", text: "" });
    expect(read("answer", "482", "correct", "keep", "the", "old", "name")).toEqual({ name: "answer", item: "482", decision: "correct", text: "keep the old name" });
    expect(read("plan", "a-line")).toEqual({ name: "plan", line: "a-line" });
    expect(read("push", "a-line")).toEqual({ name: "push", line: "a-line", yes: false });
    expect(read("push", "a-line", "--yes")).toEqual({ name: "push", line: "a-line", yes: true });
    expect(read("-y", "push", "a-line")).toMatchObject({ yes: true });
    expect(read("try", "a-line", "482", "#483")).toEqual({ name: "try", line: "a-line", issues: [482, 483], yes: false });
    expect(read("numbers", "a-line")).toEqual({ name: "numbers", line: "a-line" });
    expect(read("may", "a-line")).toEqual({ name: "may", line: "a-line", act: "show", yes: false });
    expect(read("may", "a-line", "accept", "--yes")).toEqual({ name: "may", line: "a-line", act: "accept", yes: true });
    expect(read("may", "a-line", "decline")).toEqual({ name: "may", line: "a-line", act: "decline", yes: false });
    expect(read("may", "a-line", "raise")).toEqual({ name: "may", line: "a-line", act: "raise", yes: false });
    expect(read("may", "a-line", "lower")).toEqual({ name: "may", line: "a-line", act: "lower", to: null, yes: false });
    expect(read("may", "a-line", "lower", "proposes")).toEqual({ name: "may", line: "a-line", act: "lower", to: "proposes", yes: false });
  });

  it.each([
    [["needs", "now"], "genba needs takes nothing after it."],
    [["answer"], "Say which issue and what to answer: genba answer <issue> approve|correct|reject [words]"],
    [["answer", "482"], "Say which issue and what to answer: genba answer <issue> approve|correct|reject [words]"],
    [["answer", "482", "merge"], "Say which issue and what to answer: genba answer <issue> approve|correct|reject [words]"],
    [["answer", "482", "correct"], "Say what to change after correct."],
    [["plan"], "Say which line: genba plan <line>"],
    [["plan", "a-line", "b-line"], "genba plan takes one line."],
    [["push", "a-line", "now"], "genba push takes one line."],
    [["try"], "Say which line: genba try <line> <issue>..."],
    [["try", "a-line"], "Give 1 to 5 issue numbers after the line, such as 482 483."],
    [["try", "a-line", "1", "2", "3", "4", "5", "6"], "Give 1 to 5 issue numbers after the line, such as 482 483."],
    [["try", "a-line", "soon"], "Give 1 to 5 issue numbers after the line, such as 482 483."],
    [["numbers"], "Say which line: genba numbers <line>"],
    [["may"], "Say which line: genba may <line>"],
    [["may", "a-line", "merge"], "After the line say accept, decline, lower or raise."],
    [["may", "a-line", "accept", "now"], "After the line say accept, decline, lower or raise."],
    [["may", "a-line", "lower", "merges"], "Say which level to lower it to: proposes, asks, draft, opens, merge."],
    [["may", "a-line", "lower", "asks", "now"], "Say which level to lower it to: proposes, asks, draft, opens, merge."],
    [["may", "a-line", "--yes"], "genba may <line> only looks. --yes goes with accept, lower and raise."],
    [["status", "--yes"], "--yes goes with genba push, genba try, genba may and genba draft."],
    [["resume", "a-line", "--yes"], "--yes goes with genba push, genba try, genba may and genba draft."],
    [["may", "a-line", "accept", "--demo"], "A demo has nothing on Sensei to act on. Leave out --demo."],
  ])("says in one sentence what it could not read in %j", (typed, problem) => {
    expect(parseArgs(typed)).toEqual({ problem });
  });

  it("names every command in the help, and nothing that merges", () => {
    for (const word of ["genba needs", "genba answer <issue>", "genba resume <line>", "genba plan <line>", "genba push <line>", "genba try <line>", "genba numbers <line>", "genba may <line>", "accept", "decline", "lower", "raise", "--yes"]) {
      expect(HELP, word).toContain(word);
    }
    expect(HELP.toLowerCase()).not.toContain("merg");
    expect(HELP).not.toContain("--json");
    expect(HELP).not.toMatch(/[\u2014\u2013!]/);
  });

  it("gives a usage event the command's own name, never what was typed after it", () => {
    expect(commandCode(command("may", "a secret line", "accept"))).toBe("may.accept");
    expect(commandCode(command("may", "a secret line"))).toBe("may");
    expect(commandCode(command("answer", "482", "correct", "the", "words"))).toBe("answer");
    expect(commandCode(command("try", "a secret line", "482"))).toBe("try");
  });
});

describe("genba needs", () => {
  it("says so when nothing waits", async () => {
    expect((await run(await ready(), ["needs"])).said).toEqual(["Nothing needs you."]);
  });

  it("lists an item that waits, a line that stopped itself and an offer, in the words the pages use, and says how to answer each", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, ...range(1, 5));
    const waiting = await send(stage, 6);
    const { said } = await run(stage, ["needs"]);
    const needs = needsYou(stage.engine.ctx, 50, 0).items;
    expect(needs.map((need) => need.kind)).toEqual(["item", "offer"]);
    expect(said[0]).toBe(`issue  ${waiting.id}  Issues to pull requests: ${needs[0].sentence}`);
    expect(said[1]).toBe(`offer  ${LINE.padEnd(36)}  Issues to pull requests: ${needs[1].sentence}`);
    expect(said.slice(2)).toEqual([
      "Answer an issue with: genba answer <issue> approve|correct|reject [words]",
      `Answer an offer with: genba may <line> accept, or genba may <line> decline`,
    ]);

    const stopped = await ready();
    await fail(stopped, 1, 2, 3);
    const lines = (await run(stopped, ["needs"])).said;
    expect(lines).toEqual([
      `line   ${LINE.padEnd(36)}  Issues to pull requests: This line stopped itself: Build failed the same way three times (tests_failed). Look at the last issue, then resume the line.`,
      "Start a line again with: genba resume <line>",
    ]);
  });
});

describe("genba answer", () => {
  it("answers the item by its id or by its issue number, as the page does", async () => {
    const stage = await ready();
    const first = await send(stage, 1);
    const second = await send(stage, 2);
    expect((await run(stage, ["answer", first.id, "approve"])).refused).toBeNull();
    const done = await run(stage, ["answer", "#2", "correct", "Keep", "the", "old", "name."]);
    expect(done.refused).toBeNull();
    expect(done.said).toHaveLength(1);
    await pass(stage);
    expect(stage.engine.ctx.store.get(first.id)?.state).toBe("out");
    expect(stage.engine.ctx.store.get(second.id)?.state).toBe("needs_person");
    expect(events(stage.engine, "item.answered").map((event) => event.data.decision).sort()).toEqual(["approve", "correct"]);
  });

  it("refuses an item that does not wait, and a number that two waiting items share", async () => {
    const stage = await ready();
    expect(await run(stage, ["answer", "#7", "approve"])).toMatchObject({ code: "not_found", refused: "No issue #7 waits for an answer. genba needs lists what waits.", said: [] });
    expect((await run(stage, ["answer", "no-such-item", "approve"])).code).toBe("not_found");
    // The label started the issue, and a person sent the same issue by hand: two items of it wait.
    await send(stage, 1);
    await sendItem(stage.engine, LINE, 1);
    await pass(stage);
    expect(stage.engine.ctx.store.allLive().filter((item) => item.number === 1 && item.state === "needs_person")).toHaveLength(2);
    expect(await run(stage, ["answer", "#1", "approve"])).toMatchObject({ code: "more_than_one", refused: "2 issues that wait are #1. Use the id that genba needs prints." });
    const [out] = await comeOut(stage, 3);
    expect((await run(stage, ["answer", out.id, "approve"])).refused).not.toBeNull();
  });
});

describe("genba plan and genba push", () => {
  it("prints the same plan as the dialog, and changes nothing", async () => {
    const stage = await ready();
    const { engine, fake } = stage;
    saveFile(engine, LINE, fileText(engine).replace("at_once: 5", "at_once: 2"));
    const plan = await planLine(engine, LINE);
    const before = fake.seen.filter((call) => !call.startsWith("GET ")).length;
    const { said, refused } = await run(stage, ["plan", LINE]);
    expect(refused).toBeNull();
    expect(said[0]).toBe(floorLine(engine.ctx, engine.ctx.line(LINE)!).sync.sentence);
    expect(said[1]).toBe(plan.summary);
    for (const step of plan.steps) expect(said.some((line) => line.includes(step.sentence)), step.sentence).toBe(true);
    expect(said.filter((line) => line.trimStart().startsWith("Change"))).toHaveLength(plan.steps.filter((step) => step.action === "change").length);
    expect(fake.seen.filter((call) => !call.startsWith("GET ")).length).toBe(before);
  });

  it("refuses in one sentence when the line's file has problems, after saying where", async () => {
    const stage = await ready();
    // Someone saved the file in an editor, with a mistake in it.
    writeFileSync(join(stage.engine.ctx.dir, "lines", `${LINE}.yaml`), fileText(stage.engine).replace("repo: acme/app", "repo: not a repository"));
    stage.engine.ctx.folder.refresh();
    const { said, refused } = await run(stage, ["plan", LINE]);
    expect(refused).not.toBeNull();
    expect(refused).not.toContain("\n");
    expect(said.some((line) => line.startsWith(`lines/${LINE}.yaml`))).toBe(true);
  });

  it("push refuses a plan that something stands in the way of, with what stands in the way, and changes nothing", async () => {
    const stage = await ready();
    const { engine, fake } = stage;
    saveFile(engine, LINE, fileText(engine).replace("repo: acme/app", "repo: acme/elsewhere"));
    const plan = await planLine(engine, LINE);
    expect(plan.can_turn_on).toBe(false);
    const before = fake.seen.filter((call) => !call.startsWith("GET ")).length;
    // The plan alone says so too, and ends as a refusal: a script that checks a line's file can go by it.
    expect(await run(stage, ["plan", LINE])).toMatchObject({ code: "cannot_turn_on", refused: plan.blockers[0] });
    const done = await run(stage, ["push", LINE, "--yes"]);
    expect(done).toMatchObject({ code: "cannot_turn_on", refused: plan.blockers[0] });
    expect(done.said.some((line) => line === `  In the way: ${plan.blockers[0]}`)).toBe(true);
    expect(fake.seen.filter((call) => !call.startsWith("GET ")).length).toBe(before);
  });

  it("refuses a line that is not here", async () => {
    expect(await run(await ready(), ["push", "no-such-line", "--yes"])).toMatchObject({ code: "not_found", refused: "There is no line no-such-line here. genba status lists the lines.", said: [] });
  });

  it("push asks before it changes anything, and a no changes nothing", async () => {
    const stage = await ready();
    const { engine, fake } = stage;
    saveFile(engine, LINE, fileText(engine).replace("at_once: 5", "at_once: 2"));
    const before = fake.seen.filter((call) => !call.startsWith("GET ")).length;
    const no = await run(stage, ["push", LINE], false);
    expect(no.asked).toEqual(["Send this to Sensei and turn the line on?"]);
    expect(no.said.at(-1)).toBe("Nothing was changed.");
    expect(fake.seen.filter((call) => !call.startsWith("GET ")).length).toBe(before);
    expect(shown(engine).sync.state).not.toBe("in_sync");

    const yes = await run(stage, ["push", LINE], true);
    expect(yes.asked).toHaveLength(1);
    expect(yes.refused).toBeNull();
    expect(shown(engine).sync.state).toBe("in_sync");
    expect(fake.rules.list()[0].at_once).toBe(2);
  });

  it("push with --yes does not ask", async () => {
    const stage = await ready();
    saveFile(stage.engine, LINE, fileText(stage.engine).replace("at_once: 5", "at_once: 2"));
    const done = await run(stage, ["push", LINE, "--yes"], null);
    expect(done).toMatchObject({ refused: null, asked: [] });
    expect(shown(stage.engine).sync.state).toBe("in_sync");
  });

  it("push without --yes refuses where there is no terminal to ask in, and changes nothing", async () => {
    const stage = await ready();
    saveFile(stage.engine, LINE, fileText(stage.engine).replace("at_once: 5", "at_once: 2"));
    const before = stage.fake.seen.filter((call) => !call.startsWith("GET ")).length;
    const done = await run(stage, ["push", LINE], null);
    expect(done).toMatchObject({ code: "nobody_to_ask", refused: "This changes something on Sensei, and there is no terminal to ask in. Pass --yes to do it." });
    expect(stage.fake.seen.filter((call) => !call.startsWith("GET ")).length).toBe(before);
  });

  it("push says so and asks nothing when there is nothing to change", async () => {
    const done = await run(await ready(), ["push", LINE], null);
    expect(done).toMatchObject({ refused: null, asked: [] });
    expect(done.said.at(-1)).toBe("Nothing was changed.");
  });
});

describe("genba try", () => {
  it("says what it may cost, asks, and on a no tries nothing", async () => {
    const stage = await ready();
    const runs = stage.fake.world.runs.size;
    const done = await run(stage, ["try", LINE, "1", "2"], false);
    expect(done.said[0]).toMatch(/^At most \$\d+ for 2 issues.* A try pushes nothing and opens nothing\.$/);
    expect(done.asked).toEqual(["Try it?"]);
    expect(done.said.at(-1)).toBe("Nothing was tried.");
    expect(stage.fake.world.runs.size).toBe(runs);
  });

  it("tries the line on the issues, says what came of each, and opens nothing", async () => {
    const stage = await ready();
    const done = await run(stage, ["try", LINE, "1", "2", "--yes"]);
    expect(done.refused).toBeNull();
    expect(done.said.filter((line) => /^#[12] /.test(line))).toHaveLength(2);
    expect(done.said.some((line) => line.startsWith("It cost $"))).toBe(true);
    expect(stage.fake.world.pulls.size).toBe(0);
    expect(events(stage.engine, "line.tried").length).toBeGreaterThanOrEqual(1);
  });

  it("refuses where there is no terminal to ask in, before anything runs", async () => {
    const stage = await ready();
    const done = await run(stage, ["try", LINE, "1"], null);
    expect(done.code).toBe("nobody_to_ask");
    expect(stage.fake.world.runs.size).toBe(0);
  });
});

describe("genba numbers", () => {
  it("says a line's numbers: what came in and out, the pull requests, the spend, and what the line may do", async () => {
    const stage = await ready();
    const items = await comeOut(stage, 1, 2, 3);
    stage.fake.pull(items[0].pr_url!, null, "merged");
    stage.fake.pull(items[1].pr_url!, null, "failing");
    await fail(stage, 4);
    const { said, refused } = await run(stage, ["numbers", "Issues to pull requests"]);
    expect(refused).toBeNull();
    expect(said[0]).toBe("Issues to pull requests, the last 30 days");
    expect(said[1]).toBe("Issues: 4 started, 3 finished.");
    expect(said).toContain("  Build stopped 1 of the 4 that reached it.");
    expect(said).toContain("Of 3 pull requests, 1 was merged, 0 closed without merging, and 2 are still open. 1 of the open has failing checks.");
    expect(said.some((line) => line.startsWith("Spent: $"))).toBe(true);
    expect(said).toContain("This line asks before it pushes. 0 of 20 issues in a row finished without a correction.");
    expect(said.join("\n").toLowerCase()).not.toContain("revert");
  });
});

describe("genba may", () => {
  it("shows the steps, the one the line is on, where it stands and the rule", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, 1, 2);
    const { said } = await run(stage, ["may", LINE]);
    expect(said).toEqual([
      "Issues to pull requests",
      "  proposes  Only proposes",
      "> asks      Asks before it pushes       now",
      "  draft     Opens a draft pull request",
      "  opens     Opens a pull request",
      "  merge     Offers the merge",
      "2 of 5 issues in a row finished without a correction.",
      "Of the last 2 issues, 2 finished and 0 needed a correction. Pull requests: 0 merged, 0 closed without merging, 2 still open.",
      "Offered after 5 issues in a row finished without a correction.",
    ]);
  });

  it("shows the offer with the line's numbers, and says how to answer it", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, ...range(1, 5));
    const { said } = await run(stage, ["may", LINE]);
    expect(said).toContain("  draft     Opens a draft pull request  offered");
    expect(said).toContain(level(stage.engine).offer!.sentence);
    expect(said.at(-1)).toBe(`Say yes with: genba may ${LINE} accept. Say no with: genba may ${LINE} decline.`);
    expect(level(stage.engine).now).toBe("asks");
  });

  it("accept shows the offer, its numbers and the same plan as the dialog, asks, and a no leaves the offer standing", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 5));
    const offer = level(engine).offer!;
    const plan = await planLevel(engine, LINE, "draft");
    const no = await run(stage, ["may", LINE, "accept"], false);
    expect(no.said[0]).toBe(offer.sentence);
    expect(no.said[1]).toBe("Of the last 5 issues, 5 finished and 0 needed a correction. Pull requests: 0 merged, 0 closed without merging, 5 still open.");
    expect(no.said[2]).toBe(plan.summary);
    expect(no.asked).toEqual(["Let it?"]);
    expect(no.said.at(-1)).toBe("Nothing was changed. The offer still stands.");
    expect(level(engine)).toMatchObject({ now: "asks", offer: { id: offer.id } });
    expect(policyOnSensei(stage.fake)).toMatchObject({ approve_before_push: true });
  });

  it("accept on a yes does what the page does: the file, Sensei, the record and the event", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 5));
    const yes = await run(stage, ["may", LINE, "accept"], true);
    expect(yes.refused).toBeNull();
    expect(yes.said.at(-1)).toBe("This line now opens a draft pull request. It pushes the change and opens a draft pull request. A person takes it from there.");
    expect(level(engine)).toMatchObject({ now: "draft", offer: null });
    expect(policyOnSensei(stage.fake).approve_before_push).toBeUndefined();
    expect(record(engine).levels?.at(-1)).toMatchObject({ from: "asks", to: "draft", by: "offer" });
    expect(events(engine, "level.accepted")).toHaveLength(1);
  });

  it("accept refuses without an offer, and without a terminal to ask in", async () => {
    const stage = await ready({ offer_after: 5 });
    expect(await run(stage, ["may", LINE, "accept", "--yes"])).toMatchObject({ code: "no_offer", refused: `This line has no offer now. genba may ${LINE} says where it stands.` });
    expect((await run(stage, ["may", LINE, "decline"])).code).toBe("no_offer");
    await comeOut(stage, ...range(1, 5));
    expect((await run(stage, ["may", LINE, "accept"], null)).code).toBe("nobody_to_ask");
    expect(level(stage.engine)).toMatchObject({ now: "asks" });
    expect(level(stage.engine).offer).not.toBeNull();
  });

  it("decline says no to the offer and changes nothing on Sensei", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, ...range(1, 5));
    const done = await run(stage, ["may", LINE, "decline"]);
    expect(done.said).toEqual(["The line still asks before it pushes. Genba counts again from here before it offers more."]);
    expect(level(stage.engine)).toMatchObject({ now: "asks", offer: null });
    expect(events(stage.engine, "level.declined")).toHaveLength(1);
  });

  it("lower goes one step down, or to the level named, after showing the plan and asking", async () => {
    const stage = await ready();
    const { engine } = stage;
    saveFile(engine, LINE, levelText(fileText(engine), "opens"));
    await run(stage, ["push", LINE, "--yes"]);
    expect(level(engine).now).toBe("opens");

    const no = await run(stage, ["may", LINE, "lower"], false);
    expect(no.said[0]).toBe("This line opens a pull request. After this it opens a draft pull request.");
    expect(no.asked).toEqual(["Lower it?"]);
    expect(no.said.at(-1)).toBe("Nothing was changed.");
    expect(level(engine).now).toBe("opens");

    expect((await run(stage, ["may", LINE, "lower", "--yes"])).said.at(-1)).toContain("This line now opens a draft pull request.");
    expect((await run(stage, ["may", LINE, "lower", "proposes", "--yes"])).said.at(-1)).toContain("This line now only proposes.");
    expect(level(engine).now).toBe("proposes");
    expect(events(engine, "level.lowered")).toHaveLength(2);
  });

  it("lower refuses at the lowest step, and a level that is not lower", async () => {
    const stage = await ready();
    expect(await run(stage, ["may", LINE, "lower", "draft", "--yes"])).toMatchObject({ code: "not_lower", refused: "That is not lower. This line asks before it pushes." });
    expect((await run(stage, ["may", LINE, "lower", "asks", "--yes"])).code).toBe("not_lower");
    await run(stage, ["may", LINE, "lower", "--yes"]);
    expect(await run(stage, ["may", LINE, "lower", "--yes"])).toMatchObject({ code: "lowest", refused: "This line only proposes already. There is nothing lower." });
  });

  it("raise steps up from only proposing, and is refused anywhere else: up there a line goes by an offer", async () => {
    const stage = await ready();
    const { engine } = stage;
    await run(stage, ["may", LINE, "lower", "--yes"]);
    const up = await run(stage, ["may", LINE, "raise"], true);
    expect(up.asked).toEqual(["Raise it?"]);
    expect(up.said[0]).toBe("This line only proposes. After this it asks before it pushes.");
    expect(level(engine).now).toBe("asks");
    expect(await run(stage, ["may", LINE, "raise", "--yes"])).toMatchObject({ code: "no_offer", refused: "A line is raised only by accepting an offer, and this line has none now." });
    expect(level(engine).now).toBe("asks");

    saveFile(engine, LINE, levelText(fileText(engine), "opens"));
    await run(stage, ["push", LINE, "--yes"]);
    // The last step is offered too, never taken by hand.
    expect(await run(stage, ["may", LINE, "raise", "--yes"])).toMatchObject({ code: "no_offer", refused: "A line is raised only by accepting an offer, and this line has none now." });
    expect(level(engine).now).toBe("opens");

    saveFile(engine, LINE, levelText(fileText(engine), "merge"));
    // Nothing changes on Sensei for this step, and the push still takes it.
    expect((await run(stage, ["push", LINE, "--yes"])).said.at(-1)).not.toBe("Nothing was changed.");
    expect(level(engine).now).toBe("merge");
    expect(await run(stage, ["may", LINE, "raise", "--yes"])).toMatchObject({ code: "highest", refused: "This line is on the top level already." });
  });
});

describe("the commands and the key", () => {
  it("never say the key, whatever they print or refuse", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, ...range(1, 5));
    await send(stage, 6);
    const all: string[] = [];
    for (const typed of [["needs"], ["plan", LINE], ["push", LINE, "--yes"], ["numbers", LINE], ["may", LINE], ["may", LINE, "accept", "--yes"], ["may", LINE, "lower", "--yes"], ["may", "nothing", "accept"], ["answer", "#99", "approve"], ["try", LINE, "7", "--yes"]]) {
      const done = await run(stage, typed);
      all.push(...done.said, done.refused ?? "");
    }
    expect(all.length).toBeGreaterThan(20);
    expect(all.join("\n")).not.toContain(stage.fake.key);
    expect(all.join("\n")).not.toContain(stage.fake.key.slice(0, 12));
  });
});

/** Runs the real command as a person would, with a home of its own and nothing of this machine's Sensei in reach. */
function genba(args: string[], env: Record<string, string>): Promise<{ code: number | null; out: string; err: string }> {
  let out = "";
  let err = "";
  const child = spawn(process.execPath, ["--import", "tsx", MAIN, ...args], { env: { PATH: process.env.PATH ?? "", ...env }, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, out, err })));
}

describe("the command itself", () => {
  let listening: FakeSensei | undefined;
  afterEach(async () => {
    await listening?.close();
    listening = undefined;
  });

  it("starts a line again that stopped itself, exits non-zero with one sentence on a refusal, and records which command was used", async () => {
    const home = tempDir("genba-test-home-");
    saveKey(home, FAKE_KEY, "http://127.0.0.1:1");
    const stage = await ready({ engine: { home } });
    const { fake, engine } = stage;
    listening = fake;
    // From here the fake is behind an address, so a command of its own process reaches it.
    saveKey(home, fake.key, await fake.listen());
    await fail(stage, 1, 2, 3);
    expect(paused(fake)).toBe(true);
    saveFile(engine, LINE, fileText(engine).replace("at_once: 5", "at_once: 2"));
    const dir = engine.ctx.dir;
    engine.close();
    const env = { HOME: home, USERPROFILE: home };
    const typed = (...args: string[]) => genba([...args, "--dir", dir], env);

    const needs = await typed("needs");
    expect(needs).toMatchObject({ code: 0, err: "" });
    expect(needs.out).toContain("This line stopped itself: Build failed the same way three times (tests_failed).");

    // A command run without a terminal has nobody to ask: it refuses in one sentence and changes nothing.
    const refused = await typed("push", LINE);
    expect(refused.code).toBe(1);
    expect(refused.err).toBe("This changes something on Sensei, and there is no terminal to ask in. Pass --yes to do it.\n");
    expect(fake.rules.list()[0].at_once).toBe(5);

    const resumed = await typed("resume", LINE);
    expect(resumed).toMatchObject({ code: 0, out: "The line runs again.\n", err: "" });
    expect(paused(fake)).toBe(false);

    const pushed = await typed("push", LINE, "--yes");
    expect(pushed).toMatchObject({ code: 0, err: "" });
    expect(fake.rules.list()[0].at_once).toBe(2);

    const missing = await typed("may", "no-such-line", "accept", "--yes");
    expect(missing).toMatchObject({ code: 1, out: "", err: "There is no line no-such-line here. genba status lists the lines.\n" });
    expect(await genba(["may", LINE, "merge"], env)).toMatchObject({ code: 2, out: "", err: "After the line say accept, decline, lower or raise.\n" });

    const everything = [needs, refused, resumed, pushed, missing].map((one) => one.out + one.err).join("\n");
    expect(everything).not.toContain(fake.key);

    // What was recorded: which command and whether it went through. Nothing that was typed after it.
    const kept = JSON.parse(readFileSync(join(dir, ".genba", "telemetry-events.json"), "utf8")) as { events?: { kind: string; data: Record<string, unknown> }[] } | { kind: string; data: Record<string, unknown> }[];
    const list = Array.isArray(kept) ? kept : (kept.events ?? []);
    const used = list.filter((event) => event.kind === "command.used").map((event) => event.data);
    expect(used).toEqual([
      { command: "needs", ok: true },
      { command: "push", ok: false },
      { command: "resume", ok: true },
      { command: "push", ok: true },
      { command: "may.accept", ok: false },
    ]);
    expect(JSON.stringify(list)).not.toContain("no-such-line");
    expect(list.find((event) => event.kind === "line.resumed")?.data).toMatchObject({ after: "itself" });
  }, 120_000);

  it("stops a line whose items failed while no Genba was open, the first time a command looks, and says so", async () => {
    const home = tempDir("genba-test-home-");
    saveKey(home, FAKE_KEY, "http://127.0.0.1:1");
    const stage = await ready({ engine: { home } });
    const { fake, engine } = stage;
    listening = fake;
    saveKey(home, fake.key, await fake.listen());
    await pass(stage, 1);
    const dir = engine.ctx.dir;
    engine.close();
    fake.script(BUILD, { end: "fail", code: "tests_failed", why: "It broke." });
    for (const issue of [1, 2, 3]) {
      fake.label("acme/app", issue, "genba");
      fake.advance(200);
    }
    expect(paused(fake)).toBe(false);

    const needs = await genba(["needs", "--dir", dir], { HOME: home, USERPROFILE: home });
    expect(needs).toMatchObject({ code: 0, err: "" });
    expect(paused(fake)).toBe(true);
    expect(needs.out).toContain("This line stopped itself: Build failed the same way three times while Genba was closed (tests_failed).");
    // A second look does not stop it a second time.
    await genba(["status", "--dir", dir], { HOME: home, USERPROFILE: home });
    expect(fake.seen.filter((call) => /\/pause$/.test(call))).toHaveLength(1);
  }, 120_000);
});
