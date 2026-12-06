/**
 * What a line may do: the four levels and how a file says each, when the
 * next one is offered, and what accepting, declining, lowering and stepping
 * up change. One test for each condition. Nothing is ever raised without a
 * person, and merging is not a level.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cancelItem } from "../src/actions/items.js";
import { changeLevel, changeRules, considerOffer, declineOffer, planLevel } from "../src/actions/levels.js";
import { pauseLine, planLine, resumeLine, saveFile, turnOff, turnOn } from "../src/actions/lines.js";
import { tryLine } from "../src/actions/try.js";
import { numbersSentence } from "../src/floor/levels.js";
import { lineDetail, needsYou } from "../src/floor/pages.js";
import { levelOf, levelText } from "../src/lines/levels.js";
import { parseLine } from "../src/lines/schema.js";
import type { Definition } from "../src/sensei/types.js";
import { WITHOUT } from "../src/sensei/abilities.js";
import { isLevel, LEVEL_WORDS, LEVELS, OFFER_AFTER, OFFER_AFTER_LEAST, OFFER_AFTER_MOST, offerRule, STOP_AFTER, STOP_RULE, type Level } from "../src/shared/rules.js";
import { clientFor, engineFor, fakeWith, shapeLine } from "./help.js";
import { answer, comeOut, comeOutCorrected, events, fail, fileText, level, LINE, pass, policyOnSensei, range, ready, record, send, shown, stateFile, TRIAGE, type Stage } from "./stage3.js";

const lineOf = (text: string) => parseLine(text, LINE, `lines/${LINE}.yaml`).line;
const FILE = shapeLine().text;
/** A line that only reads: no station of it changes the repository. */
const READS_ONLY = `name: Notes
repo: acme/app
starts_when:
  issue_labeled: genba
stations:
  - name: Triage
    passes_when: the issue is clear
    instructions: |
      Read the issue.
`;

/** The line's file at a level, and Sensei told. */
async function put(stage: Stage, to: Level): Promise<void> {
  const { engine } = stage;
  saveFile(engine, LINE, levelText(fileText(engine), to));
  await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
}

/** Says yes to the open offer, the way the dialog does: the plan, then the change. */
async function accept({ engine }: Stage): Promise<string> {
  const offer = level(engine).offer!;
  const plan = await planLevel(engine, LINE, offer.to);
  return (await changeLevel(engine, LINE, { to: offer.to, digest: plan.digest, offer: offer.id })).sentence;
}

async function move({ engine }: Stage, to: Level): Promise<string> {
  const plan = await planLevel(engine, LINE, to);
  return (await changeLevel(engine, LINE, { to, digest: plan.digest })).sentence;
}

const refusal = async (work: Promise<unknown>): Promise<string> => work.then(() => "it went through", (thrown: { code?: string }) => thrown.code ?? String(thrown));

describe("the rules and their numbers", () => {
  it("are in one place, with the words a page says them in", () => {
    expect(STOP_AFTER).toBe(3);
    expect([OFFER_AFTER_LEAST, OFFER_AFTER, OFFER_AFTER_MOST]).toEqual([5, 20, 50]);
    expect(offerRule(OFFER_AFTER)).toBe("Offered after 20 issues in a row finished without a correction.");
    expect(STOP_RULE).toContain("on three issues in a row");
  });

  it("have five levels, lowest first, and the top one offers the merge: it never merges by itself", () => {
    expect(LEVELS).toEqual(["proposes", "asks", "draft", "opens", "merge"]);
    for (const word of ["merges", "merged", "auto_merge", "", "OPENS", "MERGE"]) expect(isLevel(word), word).toBe(false);
    // Only the top step speaks of merging, and it says who does it.
    for (const id of ["proposes", "asks", "draft", "opens"] as const) expect(JSON.stringify(LEVEL_WORDS[id]).toLowerCase(), id).not.toContain("merg");
    expect(LEVEL_WORDS.merge.name).toBe("Offers the merge");
    expect(LEVEL_WORDS.merge.sentence).toBe(
      "It opens the pull request, and the merge is offered in Needs you. GitHub merges it once a person allows it and its checks pass. The line never merges by itself.",
    );
  });
});

describe("the level a line's file says", () => {
  it("is asks for a line with a person station after the change", () => {
    expect(levelOf(lineOf(FILE))).toBe("asks");
  });

  it("is proposes when the file says propose_only, whatever else it says", () => {
    expect(levelOf(lineOf(FILE.replace("may: open_pull_requests", "may: propose_only")))).toBe("proposes");
  });

  it("is draft or opens for a line with no person station, by the draft of the station that changes the repository", () => {
    expect(levelOf(lineOf(levelText(FILE, "draft")))).toBe("draft");
    expect(levelOf(lineOf(levelText(FILE, "opens")))).toBe("opens");
  });

  it("is nothing for a line that changes no repository", () => {
    expect(lineOf(READS_ONLY)).not.toBeNull();
    expect(levelOf(lineOf(READS_ONLY))).toBeNull();
    expect(levelText(READS_ONLY, "opens")).toBe(READS_ONLY);
  });

  it.each(LEVELS.flatMap((from) => LEVELS.filter((to) => to !== from).map((to) => [from, to] as const)))("is written from %s to %s and read back the same", (from, to) => {
    const start = levelText(FILE, from);
    expect(levelOf(lineOf(start))).toBe(from);
    const moved = levelText(start, to);
    const parsed = parseLine(moved, LINE, `lines/${LINE}.yaml`);
    expect(parsed.problems).toEqual([]);
    expect(levelOf(parsed.line)).toBe(to);
  });

  it("keeps the comments and everything the level is not made of", () => {
    const moved = levelText(FILE, "draft");
    expect(moved).toContain("# Fix it:");
    const before = lineOf(FILE)!;
    const after = lineOf(moved)!;
    expect(after.stations.filter((station) => station.kind === "agent").map((station) => station.name)).toEqual(["Triage", "Build"]);
    expect(after.limits).toEqual(before.limits);
    expect(after.starts_when).toEqual(before.starts_when);
  });

  it("puts a person after the last station that changes the repository when a line is lowered to asks", () => {
    const back = lineOf(levelText(levelText(FILE, "opens"), "asks"))!;
    expect(back.stations.map((station) => [station.name, station.kind])).toEqual([
      ["Triage", "agent"],
      ["Build", "agent"],
      ["Review", "person"],
    ]);
  });
});

describe("an offer of the next level", () => {
  it("is made after the number of items in a row that Settings says came out without a correction, and not one before", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, 1, 2, 3, 4);
    expect(level(engine).offer).toBeNull();
    expect(level(engine).toward).toEqual({ next: "draft", in_a_row: 4, needed: 5 });
    expect(level(engine).sentence).toBe("4 of 5 issues in a row finished without a correction.");

    await comeOut(stage, 5);
    const offer = level(engine).offer!;
    expect(offer).toMatchObject({
      id: `${LINE}-o1`,
      from: "asks",
      to: "draft",
      sentence: "The last 5 issues finished without a correction. Let this line open a draft pull request without asking first?",
      rule: "Offered after 5 issues in a row finished without a correction.",
      numbers: { in_a_row: 5, looked_at: 5, out: 5, corrected: 0, merged: 0, closed: 0, open: 5 },
    });
    // It is on the floor and in Needs you, and the step it is for can be accepted.
    expect(shown(engine).offer?.id).toBe(offer.id);
    expect(needsYou(engine.ctx, 50, 0).items).toMatchObject([{ kind: "offer", id: offer.id, line: LINE, offer: { to: "draft" } }]);
    expect(level(engine).steps.map((step) => [step.id, step.at, step.can])).toEqual([
      ["proposes", "below", "lower"],
      ["asks", "now", null],
      ["draft", "above", "accept"],
      ["opens", "above", null],
      ["merge", "above", null],
    ]);
  });

  it("raises nothing by itself: the line, its file and Sensei stay as they were", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine, fake } = stage;
    const file = fileText(engine);
    const policy = JSON.stringify(policyOnSensei(fake));
    await comeOut(stage, ...range(1, 12));
    expect(level(engine).offer).not.toBeNull();
    expect(level(engine).now).toBe("asks");
    expect(record(engine).level).toBe("asks");
    expect(fileText(engine)).toBe(file);
    expect(JSON.stringify(policyOnSensei(fake))).toBe(policy);
    expect(policyOnSensei(fake)).toMatchObject({ approve_before_push: true });
    expect(events(engine, "level.accepted")).toEqual([]);
  });

  it("is not made when an item of the row needed a correction", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, 1, 2);
    await comeOutCorrected(stage, 3);
    await comeOut(stage, 4, 5, 6, 7);
    expect(level(stage.engine).offer).toBeNull();
    expect(level(stage.engine).numbers).toMatchObject({ in_a_row: 4, looked_at: 7, out: 7, corrected: 1 });
    await comeOut(stage, 8);
    expect(level(stage.engine).offer?.numbers).toMatchObject({ in_a_row: 5, corrected: 1 });
  });

  it("is not made when an item of the row failed", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, 1, 2, 3);
    await fail(stage, 4);
    await comeOut(stage, 5, 6, 7, 8);
    expect(level(stage.engine).offer).toBeNull();
    expect(level(stage.engine).numbers).toMatchObject({ in_a_row: 4, looked_at: 8, out: 7 });
  });

  it("is not made when a person said no to a change in the row", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, 1, 2, 3);
    await answer(stage, await send(stage, 4), "reject");
    await comeOut(stage, 5, 6, 7, 8);
    expect(level(stage.engine).offer).toBeNull();
    expect(level(stage.engine).numbers.in_a_row).toBe(4);
  });

  it("leaves out an item a station before the change turned away: it neither counts nor breaks the row", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, 1, 2, 3);
    stage.fake.script(TRIAGE, { end: "send_back", why: "The issue does not say what is wanted." }, 4);
    await send(stage, 4);
    expect(stage.engine.ctx.store.all().find((item) => item.number === 4)?.state).toBe("sent_back");
    await comeOut(stage, 5);
    expect(level(stage.engine).offer).toBeNull();
    expect(level(stage.engine).numbers).toMatchObject({ in_a_row: 4, looked_at: 4 });
    await comeOut(stage, 6);
    expect(level(stage.engine).offer).not.toBeNull();
  });

  it("leaves out cancelled items and tries", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, 1, 2, 3, 4);
    await cancelItem(engine, (await send(stage, 5)).id);
    await pass(stage);
    await tryLine(engine, LINE, { items: [6] });
    await pass(stage, 600, 6);
    expect(level(engine).numbers).toMatchObject({ in_a_row: 4, looked_at: 4 });
    expect(level(engine).offer).toBeNull();
  });

  it("is not made when a pull request of the row was closed without merging", async () => {
    const stage = await ready({ offer_after: 5 });
    const [first] = await comeOut(stage, 1, 2, 3, 4);
    stage.fake.pull(first.pr_url!, null, "closed");
    await comeOut(stage, 5);
    expect(level(stage.engine).offer).toBeNull();
    expect(level(stage.engine).numbers).toMatchObject({ in_a_row: 4, out: 5, closed: 1, open: 4, merged: 0 });
  });

  it("is not made when the checks of a pull request of the row fail", async () => {
    const stage = await ready({ offer_after: 5 });
    const items = await comeOut(stage, 1, 2, 3, 4);
    stage.fake.pull(items[3].pr_url!, null, "failing");
    await comeOut(stage, 5);
    expect(level(stage.engine).offer).toBeNull();
    expect(level(stage.engine).numbers.in_a_row).toBe(1);
  });

  it("counts a merged pull request as good, and says how many merged beside the offer", async () => {
    const stage = await ready({ offer_after: 5 });
    const items = await comeOut(stage, 1, 2, 3, 4);
    stage.fake.pull(items[0].pr_url!, null, "merged");
    stage.fake.pull(items[1].pr_url!, null, "merged");
    await comeOut(stage, 5);
    const offer = level(stage.engine).offer!;
    expect(offer.numbers).toMatchObject({ merged: 2, closed: 0, open: 3 });
    expect(numbersSentence(offer.numbers)).toBe("Of the last 5 issues, 5 finished and 0 needed a correction. Pull requests: 2 merged, 0 closed without merging, 3 still open.");
  });

  it("is still made on a Sensei that does not say what became of a pull request, with those numbers left out", async () => {
    const stage = await ready({ offer_after: 5, fake: { parts: { pull_request: false } } });
    await comeOut(stage, ...range(1, 5));
    const offer = level(stage.engine).offer!;
    expect(offer.numbers).toMatchObject({ in_a_row: 5, out: 5, corrected: 0, merged: null, closed: null, open: null });
    expect(numbersSentence(offer.numbers)).toBe("Of the last 5 issues, 5 finished and 0 needed a correction.");
  });

  it("is not made while the line is paused, and is made once it runs again", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, 1, 2, 3, 4);
    const last = await send(stage, 5);
    await pauseLine(engine, LINE);
    await answer(stage, last, "approve");
    expect(level(engine).numbers.in_a_row).toBe(5);
    expect(level(engine).offer).toBeNull();
    await resumeLine(engine, LINE);
    await comeOut(stage, 6);
    expect(level(engine).offer).not.toBeNull();
  });

  it("is not made on a Sensei that cannot take a station's own rules", async () => {
    const stage = await ready({ offer_after: 10 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 6));
    // As on a Sensei that is behind: it would refuse the next level, so Genba does not offer it.
    engine.ctx.have.step_policy = false;
    changeRules(engine, { offer_after: 5 });
    expect(level(engine).numbers.in_a_row).toBe(6);
    expect(level(engine).offer).toBeNull();
    expect(needsYou(engine.ctx, 50, 0).items).toEqual([]);
    engine.ctx.have.step_policy = true;
    considerOffer(engine, LINE);
    expect(level(engine).offer).not.toBeNull();
  });

  it("is not made on such a Sensei for a line that asks nobody either, though its file compiles the same", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await put(stage, "draft");
    for (const issue of range(1, 5)) await send(stage, issue);
    expect(level(engine).offer).toMatchObject({ from: "draft", to: "opens" });
    await declineOffer(engine, LINE, { offer: level(engine).offer!.id });
    engine.ctx.have.step_policy = false;
    for (const issue of range(6, 10)) await send(stage, issue);
    expect(level(engine).numbers.in_a_row).toBe(5);
    expect(record(engine).offer ?? null).toBeNull();
  });

  it("is not made when someone changed the line on Sensei, until the file and Sensei agree again", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine, fake } = stage;
    await comeOut(stage, 1, 2, 3, 4);
    const client = clientFor(fake);
    const agent = await client.agent(TRIAGE);
    await client.saveAgent({ ...(agent?.definition as Definition), instructions: "Someone changed this on Sensei." });
    await engine.watcher.refreshLists();
    expect(shown(engine).sync.state).toBe("sensei_changed");
    await comeOut(stage, 5, 6);
    expect(level(engine).numbers.in_a_row).toBe(6);
    expect(level(engine).locked).toBeNull();
    expect(record(engine).offer ?? null).toBeNull();
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    await comeOut(stage, ...range(7, 11));
    expect(record(engine).offer).not.toBeNull();
  });

  it("is not made for a line that is off, whatever its row", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, 1, 2, 3, 4);
    const last = await send(stage, 5);
    await turnOff(engine, LINE);
    await answer(stage, last, "approve");
    considerOffer(engine, LINE);
    expect(record(engine).offer ?? null).toBeNull();
    expect(needsYou(engine.ctx, 50, 0).items.filter((need) => need.kind === "offer")).toEqual([]);
  });

  it("is not made on a Sensei that does not say how often a person was asked, and the page says why", async () => {
    const stage = await ready({
      offer_after: 5,
      change: (run) => {
        if (typeof run.usage === "object" && run.usage !== null) delete (run.usage as Record<string, unknown>).asked;
      },
    });
    await comeOut(stage, ...range(1, 6));
    const view = level(stage.engine);
    expect(view.offer).toBeNull();
    expect(view.toward).toBeNull();
    expect(view.numbers).toMatchObject({ in_a_row: 0, out: 6 });
    expect(view.sentence).toBe("This Sensei does not say how often a person was asked, so Genba cannot count toward an offer.");
  });

  it("counts again once Sensei says how often a person was asked: the items from before only break the row where they are", async () => {
    let says = false;
    const stage = await ready({
      offer_after: 5,
      change: (run) => {
        if (!says && typeof run.usage === "object" && run.usage !== null) delete (run.usage as Record<string, unknown>).asked;
      },
    });
    await comeOut(stage, 1, 2);
    expect(level(stage.engine).toward).toBeNull();
    says = true;
    await comeOut(stage, 3, 4, 5, 6);
    expect(level(stage.engine)).toMatchObject({ offer: null, toward: { in_a_row: 4, needed: 5 }, sentence: "4 of 5 issues in a row finished without a correction." });
    await comeOut(stage, 7);
    expect(level(stage.engine).offer).toMatchObject({ numbers: { in_a_row: 5 } });
  });

  it("is not made toward a step this Sensei cannot take, on a Sensei that never had a station's own rules", async () => {
    const stage = await ready({ offer_after: 5, fake: { parts: { step_policy: false } }, text: levelText(shapeLine({ limits: { at_once: 5 } }).text, "draft") });
    const { engine } = stage;
    expect(shown(engine).sync.state).toBe("in_sync");
    for (const issue of range(1, 6)) await send(stage, issue);
    const view = level(engine);
    expect(view).toMatchObject({ now: "draft", offer: null, numbers: { in_a_row: 6 } });
    expect(view.locked).toBe(WITHOUT.step_policy);
    expect(record(engine).offer ?? null).toBeNull();
    // What a person may still do there: lower it to only proposing. Nothing else.
    expect(await refusal(planLevel(engine, LINE, "opens"))).toBe("no_step_policy");
    expect(await refusal(planLevel(engine, LINE, "asks"))).toBe("no_step_policy");
    expect((await planLevel(engine, LINE, "proposes")).to).toBe("proposes");
  });

  it("is not made when a station of an item was run twice, though Sensei counts one ask", async () => {
    const stage = await ready({
      offer_after: 5,
      change: (run) => {
        if (typeof run.usage === "object" && run.usage !== null && typeof (run.usage as { asked?: unknown }).asked === "number") (run.usage as { asked: number }).asked = Math.min(1, (run.usage as { asked: number }).asked);
      },
    });
    await comeOut(stage, 1, 2);
    const corrected = await comeOutCorrected(stage, 3);
    expect(corrected).toMatchObject({ state: "out", asked: 1, corrected: true });
    await comeOut(stage, 4, 5);
    expect(level(stage.engine).offer).toBeNull();
    expect(level(stage.engine).numbers).toMatchObject({ in_a_row: 2, corrected: 1 });
  });

  it("is not made when a person was asked twice about an item, though no station says it ran twice", async () => {
    const stage = await ready({
      offer_after: 5,
      change: (run) => {
        if (typeof run.attempts === "number") run.attempts = 1;
      },
    });
    await comeOut(stage, 1, 2);
    const corrected = await comeOutCorrected(stage, 3);
    expect(corrected).toMatchObject({ state: "out", asked: 2, corrected: false });
    await comeOut(stage, 4, 5);
    expect(level(stage.engine).offer).toBeNull();
    expect(level(stage.engine).numbers).toMatchObject({ in_a_row: 2, corrected: 1 });
  });

  it("is not made when the file changed since the line was sent to Sensei", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, 1, 2, 3, 4);
    saveFile(engine, LINE, fileText(engine).replace("at_once: 5", "at_once: 4"));
    await comeOut(stage, 5, 6);
    expect(level(engine).offer).toBeNull();
    expect(level(engine).locked).toBe("The file changed since the line was sent to Sensei. Turn the line on again first.");
  });

  it("is never made from only proposing: a person takes that step by hand", async () => {
    const stage = await ready({ offer_after: 5 });
    await put(stage, "proposes");
    const { engine } = stage;
    stage.fake.advance(400);
    for (let round = 0; round < 8; round++) await engine.watcher.round();
    considerOffer(engine, LINE);
    expect(level(engine).now).toBe("proposes");
    expect(level(engine).offer).toBeNull();
    expect(level(engine).toward).toBeNull();
    expect(level(engine).steps[1]).toMatchObject({ id: "asks", can: "raise" });
  });

  it("is not made at the top step", async () => {
    const stage = await ready({ offer_after: 5 });
    await put(stage, "opens");
    await put(stage, "merge");
    for (const issue of range(1, 6)) await send(stage, issue);
    expect(level(stage.engine).now).toBe("merge");
    expect(level(stage.engine).offer).toBeNull();
    expect(level(stage.engine).toward).toBeNull();
    expect(level(stage.engine).sentence).toBe("This is the top level. The merge of each pull request is offered in Needs you, and a person allows it.");
  });

  it("is not made for the last step by items that only came out: that step is earned by what people merged", async () => {
    const fake = fakeWith({}, 40);
    fake.merging.switch("acme/app");
    const stage = await ready({ offer_after: 5, use: fake });
    await put(stage, "opens");
    for (const issue of range(1, 6)) await send(stage, issue);
    expect(level(stage.engine).now).toBe("opens");
    // Six came out and none is merged yet: none adds to the row, and none breaks it.
    expect(level(stage.engine).numbers).toMatchObject({ in_a_row: 0, out: 6, open: 6, merged: 0 });
    expect(level(stage.engine).offer).toBeNull();
    expect(level(stage.engine).sentence).toBe("0 of 5 pull requests in a row were merged by a person, with none reverted.");
  });

  it("counts only items made after the line reached its level", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, 1, 2, 3, 4);
    // The file was changed by hand and sent: what came out one step lower does not count toward the next step.
    await put(stage, "draft");
    expect(level(stage.engine).now).toBe("draft");
    expect(level(stage.engine).numbers).toMatchObject({ in_a_row: 0, looked_at: 0 });
    for (const issue of range(5, 8)) await send(stage, issue);
    expect(level(stage.engine).offer).toBeNull();
    await send(stage, 9);
    expect(level(stage.engine).offer).toMatchObject({ from: "draft", to: "opens", sentence: expect.stringContaining("Let this line open pull requests that are ready for review?") });
  });

  it("is one record with one id: looking again makes no second offer and no second event", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 5));
    const id = level(engine).offer!.id;
    for (let again = 0; again < 5; again++) considerOffer(engine, LINE);
    await comeOut(stage, 6, 7);
    for (let round = 0; round < 5; round++) await engine.watcher.round();
    expect(level(engine).offer?.id).toBe(id);
    expect(record(engine).offers_made).toBe(1);
    expect(needsYou(engine.ctx, 50, 0).items.filter((need) => need.kind === "offer")).toHaveLength(1);
    expect(events(engine, "level.offered")).toHaveLength(1);
    expect(events(engine, "level.offered")[0]).toMatchObject({ line: LINE, data: { from: "asks", to: "draft", in_a_row: 5, out: 5, corrected: 0 } });
    // The numbers beside the offer are the ones it was made with.
    expect(level(engine).offer?.numbers.in_a_row).toBe(5);
  });

  it("is taken back when its row breaks before it is answered", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 5));
    const id = level(engine).offer!.id;
    await fail(stage, 6);
    expect(level(engine).offer).toBeNull();
    expect(needsYou(engine.ctx, 50, 0).items).toEqual([]);
    expect(engine.ctx.data.history(LINE).map((entry) => entry.what)).toContain("offer_taken_back");
    expect(await refusal(changeLevel(engine, LINE, { to: "draft", digest: (await planLevel(engine, LINE, "draft")).digest, offer: id }))).toBe("offer_answered");
  });
});

describe("accepting an offer", () => {
  it("changes the line's file, sends it to Sensei as the plan said, and writes down what was allowed and why", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine, fake } = stage;
    await comeOut(stage, ...range(1, 5));
    const offer = level(engine).offer!;
    const plan = await planLevel(engine, LINE, "draft");
    expect(plan).toMatchObject({ from: "asks", to: "draft", can_turn_on: true, summary: "Saying yes changes 1 thing on Sensei." });
    // Reading the plan changed nothing.
    expect(levelOf(lineOf(fileText(engine)))).toBe("asks");
    expect(policyOnSensei(fake)).toMatchObject({ approve_before_push: true });

    const done = await changeLevel(engine, LINE, { to: "draft", digest: plan.digest, offer: offer.id });
    expect(done.sentence).toBe("This line now opens a draft pull request. It pushes the change and opens a draft pull request. A person takes it from there.");
    expect(levelOf(lineOf(fileText(engine)))).toBe("draft");
    expect(policyOnSensei(fake)).toMatchObject({ draft: true });
    expect(policyOnSensei(fake).approve_before_push).toBeUndefined();
    expect(shown(engine).sync.state).toBe("in_sync");
    expect(level(engine)).toMatchObject({ now: "draft", offer: null });
    expect(needsYou(engine.ctx, 50, 0).items).toEqual([]);

    // In Genba's data file: the level, and who allowed it with which numbers.
    const kept = stateFile(engine).lines[LINE];
    expect(kept.level).toBe("draft");
    expect(kept.offer).toBeNull();
    expect(kept.levels).toMatchObject([
      { from: null, to: "asks", by: "file", numbers: null },
      { from: "asks", to: "draft", by: "offer", numbers: { in_a_row: 5, out: 5, corrected: 0 } },
    ]);
    expect(level(engine).history[0].sentence).toBe("A person accepted the offer. The line now opens a draft pull request.");
    expect(events(engine, "level.accepted")).toMatchObject([{ line: LINE, data: { from: "asks", to: "draft", in_a_row: 5 } }]);

    // The next item is not asked about: it opens a draft pull request.
    const next = await send(stage, 6);
    expect(engine.ctx.store.get(next.id)?.state).toBe("out");
    expect([...fake.world.pulls.values()].at(-1)).toMatchObject({ draft: true });
  });

  it("starts the count again, so the step after it needs its own row", async () => {
    const stage = await ready({ offer_after: 5 });
    await comeOut(stage, ...range(1, 5));
    await accept(stage);
    expect(level(stage.engine).toward).toEqual({ next: "opens", in_a_row: 0, needed: 5 });
    for (const issue of range(6, 9)) await send(stage, issue);
    expect(level(stage.engine).offer).toBeNull();
    await send(stage, 10);
    expect(level(stage.engine).offer).toMatchObject({ id: `${LINE}-o2`, from: "draft", to: "opens" });
  });

  it("is refused when the offer was answered already, and the line is raised once", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 5));
    const offer = level(engine).offer!;
    const plan = await planLevel(engine, LINE, "draft");
    const request = { to: "draft" as const, digest: plan.digest, offer: offer.id };
    const both = await Promise.allSettled([changeLevel(engine, LINE, request), changeLevel(engine, LINE, request)]);
    expect(both.map((one) => one.status).sort()).toEqual(["fulfilled", "rejected"]);
    const refused = both.find((one) => one.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason.message).toMatch(/^(This offer was answered already, or taken back\. Look at the line again\.|This line already opens a draft pull request\.)$/);
    expect(record(engine).levels?.filter((change) => change.by === "offer")).toHaveLength(1);
    expect(events(engine, "level.accepted")).toHaveLength(1);
    expect(level(engine).now).toBe("draft");
  });

  it("is refused when the plan is not the one that was shown", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 5));
    const offer = level(engine).offer!;
    expect(await refusal(changeLevel(engine, LINE, { to: "draft", digest: "not-the-plan", offer: offer.id }))).toBe("plan_changed");
    expect(level(engine)).toMatchObject({ now: "asks", offer: { id: offer.id } });
    expect(levelOf(lineOf(fileText(engine)))).toBe("asks");
  });

  it("is refused for another step than the one that was offered", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 5));
    const offer = level(engine).offer!;
    const plan = await planLevel(engine, LINE, "opens");
    expect(await refusal(changeLevel(engine, LINE, { to: "opens", digest: plan.digest, offer: offer.id }))).toBe("offer_answered");
    expect(level(engine).now).toBe("asks");
  });
});

describe("a line without an offer", () => {
  it("cannot be raised, by one step or by two", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, 1, 2);
    for (const to of ["draft", "opens"] as const) {
      const plan = await planLevel(engine, LINE, to);
      const thrown = await changeLevel(engine, LINE, { to, digest: plan.digest }).catch((refused: { code: string; sentence: string }) => refused);
      expect(thrown).toMatchObject({ code: "no_offer" });
    }
    expect(level(engine).now).toBe("asks");
    expect(levelOf(lineOf(fileText(engine)))).toBe("asks");
    expect(policyOnSensei(stage.fake)).toMatchObject({ approve_before_push: true });
  });

  it("cannot be raised with the id of an offer it does not have", async () => {
    const stage = await ready({ offer_after: 5 });
    const plan = await planLevel(stage.engine, LINE, "draft");
    expect(await refusal(changeLevel(stage.engine, LINE, { to: "draft", digest: plan.digest, offer: `${LINE}-o1` }))).toBe("offer_answered");
  });
});

describe("declining an offer", () => {
  it("changes nothing on Sensei, and the count starts again from there", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine, fake } = stage;
    await comeOut(stage, ...range(1, 5));
    const offer = level(engine).offer!;
    const before = fake.seen.length;
    const done = await declineOffer(engine, LINE, { offer: offer.id });
    expect(done.sentence).toBe("The line still asks before it pushes. Genba counts again from here before it offers more.");
    expect(fake.seen.slice(before)).toEqual([]);
    expect(level(engine)).toMatchObject({ now: "asks", offer: null, toward: { in_a_row: 0, needed: 5 } });
    expect(needsYou(engine.ctx, 50, 0).items).toEqual([]);
    expect(events(engine, "level.declined")).toMatchObject([{ line: LINE, data: { from: "asks", to: "draft" } }]);
    expect(engine.ctx.data.history(LINE)[0]).toMatchObject({ what: "declined" });

    await comeOut(stage, ...range(6, 9));
    expect(level(engine).offer).toBeNull();
    await comeOut(stage, 10);
    expect(level(engine).offer).toMatchObject({ id: `${LINE}-o2` });
  });

  it("is refused the second time, and for an offer that is not the open one", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 5));
    const offer = level(engine).offer!;
    expect(await refusal(declineOffer(engine, LINE, { offer: "another" }))).toBe("offer_answered");
    expect(level(engine).offer?.id).toBe(offer.id);
    await declineOffer(engine, LINE, { offer: offer.id });
    expect(await refusal(declineOffer(engine, LINE, { offer: offer.id }))).toBe("offer_answered");
    expect(events(engine, "level.declined")).toHaveLength(1);
  });
});

describe("lowering a line", () => {
  it("is done by a person at any time, with no offer, and is written down", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine, fake } = stage;
    await comeOut(stage, ...range(1, 5));
    await accept(stage);
    expect(await move(stage, "asks")).toBe("This line now asks before it pushes. A person looks at each change before anything is pushed. The pull request then opens ready for review.");
    expect(levelOf(lineOf(fileText(engine)))).toBe("asks");
    expect(policyOnSensei(fake)).toMatchObject({ approve_before_push: true });
    expect(record(engine).levels?.at(-1)).toMatchObject({ from: "draft", to: "asks", by: "person" });
    expect(level(engine).history[0].sentence).toBe("A person lowered it. The line now asks before it pushes.");
    expect(events(engine, "level.lowered")).toMatchObject([{ line: LINE, data: { from: "draft", to: "asks" } }]);
    // Each change waits for a person again.
    const next = await send(stage, 6);
    expect(engine.ctx.store.get(next.id)?.state).toBe("needs_person");
  });

  it("goes down to only proposing in one step, and takes the open offer with it", async () => {
    const stage = await ready({ offer_after: 5 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 5));
    expect(level(engine).offer).not.toBeNull();
    await move(stage, "proposes");
    expect(level(engine)).toMatchObject({ now: "proposes", offer: null });
    expect(fileText(engine)).toContain("may: propose_only");
    expect(needsYou(engine.ctx, 50, 0).items).toEqual([]);
  });

  it("is refused for the level the line is on, and for a line that is off", async () => {
    const stage = await ready();
    const { engine } = stage;
    expect(await refusal(planLevel(engine, LINE, "asks"))).toBe("same_level");
    expect(await refusal(planLevel(engine, LINE, "merges"))).toBe("bad_level");
    expect(await refusal(planLevel(engine, LINE, undefined))).toBe("bad_level");
    await turnOff(engine, LINE);
    expect(await refusal(planLevel(engine, LINE, "proposes"))).toBe("level_locked");
    expect(level(engine).steps.every((step) => step.can === null)).toBe(true);
  });

  it("is refused for a line that changes no repository", async () => {
    const stage = await ready({ text: READS_ONLY });
    expect(shown(stage.engine).state).not.toBe("not_pushed");
    expect(lineDetail(stage.engine.ctx, stage.engine.ctx.line(LINE)!).level).toBeNull();
    expect(await refusal(planLevel(stage.engine, LINE, "proposes"))).toBe("no_levels");
  });
});

describe("stepping up from only proposing", () => {
  it("is done by hand, to asks and no further", async () => {
    const stage = await ready();
    await put(stage, "proposes");
    const { engine } = stage;
    const two = await planLevel(engine, LINE, "draft");
    expect(await refusal(changeLevel(engine, LINE, { to: "draft", digest: two.digest }))).toBe("no_offer");
    expect(await move(stage, "asks")).toContain("This line now asks before it pushes.");
    expect(record(engine).levels?.at(-1)).toMatchObject({ from: "proposes", to: "asks", by: "person" });
    expect(level(engine).history[0].sentence).toBe("A person raised it. The line now asks before it pushes.");
    expect(events(engine, "level.raised")).toMatchObject([{ data: { from: "proposes", to: "asks" } }]);
    expect(events(engine, "level.lowered")).toEqual([]);
  });
});

describe("the number of the offer's rule", () => {
  it("is 20 until Settings changes it, is kept in the data file, and is said on the page", async () => {
    const stage = await ready();
    const { engine } = stage;
    expect(engine.ctx.data.rules().offer_after).toBe(20);
    expect(level(engine).rule).toBe("Offered after 20 issues in a row finished without a correction.");
    expect(changeRules(engine, { offer_after: 10 }).sentence).toBe("Offered after 10 issues in a row finished without a correction.");
    expect(stateFile(engine).rules).toEqual({ offer_after: 10 });
    expect(level(engine).rule).toBe("Offered after 10 issues in a row finished without a correction.");
    expect(level(engine).toward?.needed).toBe(10);
    expect(events(engine, "limit.changed").at(0)).toMatchObject({ data: { limit: "offer_after", value: 10 } });
  });

  it.each([
    [1000, OFFER_AFTER_MOST],
    [1, OFFER_AFTER_LEAST],
    [-3, OFFER_AFTER_LEAST],
    [7.5, OFFER_AFTER],
    ["12", OFFER_AFTER],
    [null, OFFER_AFTER],
  ])("reads %s written into the data file by hand as %s", async (written, read) => {
    const stage = await ready();
    const file = stateFile(stage.engine);
    file.rules = { offer_after: written };
    stage.engine.close();
    writeFileSync(join(stage.engine.ctx.data.dir, "state.json"), JSON.stringify(file));
    const again = engineFor(stage.fake, { dir: stage.engine.ctx.dir, home: stage.engine.ctx.home });
    expect(again.ctx.data.rules().offer_after).toBe(read);
  });

  it.each([4, 51, 7.5, "20", null, undefined, Number.NaN])("refuses %s", async (value) => {
    const stage = await ready();
    expect(() => changeRules(stage.engine, { offer_after: value as number })).toThrow("Write a whole number from 5 to 50.");
    expect(stage.engine.ctx.data.rules().offer_after).toBe(20);
  });

  it("makes an offer when it is lowered to what the line has, and takes one back when it is raised above it", async () => {
    const stage = await ready({ offer_after: 10 });
    const { engine } = stage;
    await comeOut(stage, ...range(1, 6));
    expect(level(engine).offer).toBeNull();
    changeRules(engine, { offer_after: 5 });
    expect(level(engine).offer).toMatchObject({ numbers: { in_a_row: 6 } });
    changeRules(engine, { offer_after: 10 });
    expect(level(engine).offer).toBeNull();
    expect(record(engine).levels).toHaveLength(1);
  });
});
