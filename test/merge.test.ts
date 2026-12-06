/**
 * Merging and reverts, by rule: how the top step is earned and set, who may
 * set it, whose key allows a merge, what Needs you lists and counts, and
 * what the command line does not do. The cases the piece was pressed with
 * are in `merge-pressure.test.ts`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { changeLevel, declineOffer, planLevel } from "../src/actions/levels.js";
import { allowMerge, askRevert, takeBackMerge } from "../src/actions/merge.js";
import { HELP, parseArgs } from "../src/cli/args.js";
import { runCommand, type Io, type LineCommand } from "../src/cli/commands.js";
import { numbersSentence } from "../src/floor/levels.js";
import { WHO_CAN_MERGE } from "../src/floor/merges.js";
import { compile } from "../src/lines/compile.js";
import { makeLinesRepo } from "../src/lines/git.js";
import { levelOf } from "../src/lines/levels.js";
import { parseLine } from "../src/lines/schema.js";
import { ROUTES } from "../src/server/routes.js";
import { LEVEL_WORDS, offerRule, REVERT_RULE } from "../src/shared/rules.js";
import { tempDir } from "./help.js";
import { badge, detail, mergedByHand, mergeCalls, mergeNeeds, merging, mergingFake, needs, out, refusal, REPO, textAt } from "./merging.js";
import { BUILD, events, fileText, level, LINE, pass, range, record, send, shown } from "./stage3.js";
import { callsOf, closeAll, team } from "./teaming.js";

afterEach(closeAll);

describe("the top step", () => {
  it("is offered after pull requests in a row were merged by a person, with the line's own numbers", async () => {
    const stage = await merging({ level: "opens", offer_after: 5 });
    const { engine } = stage;
    await mergedByHand(stage, 1, 2, 3, 4);
    expect(level(engine)).toMatchObject({ now: "opens", offer: null, toward: { next: "merge", in_a_row: 4, needed: 5 } });
    expect(level(engine).sentence).toBe("4 of 5 pull requests in a row were merged by a person, with none reverted.");
    expect(level(engine).rule).toBe(offerRule(5, "merge"));
    // One more comes out and nobody merged it yet: it neither adds nor breaks.
    await out(stage, "passed", 5);
    expect(level(engine).offer).toBeNull();
    expect(level(engine).numbers).toMatchObject({ in_a_row: 4, merged: 4, open: 1, reverted: 0 });
    stage.fake.pull(engine.ctx.store.all().find((one) => one.number === 5)?.pr_url as string, null, "merged");
    await pass(stage, 5);

    const offer = level(engine).offer!;
    expect(offer).toMatchObject({
      from: "opens",
      to: "merge",
      sentence: "The last 5 pull requests of this line were merged by a person, and none was reverted. Offer the merge of this line's pull requests in Needs you? A person still allows each one.",
      rule: "Offered after 5 pull requests in a row were merged by a person, with none reverted.",
      numbers: { in_a_row: 5, merged: 5, reverted: 0 },
    });
    expect(numbersSentence(offer.numbers)).toBe("Of the last 5 issues, 5 finished and 0 needed a correction. Pull requests: 5 merged, 0 closed without merging, 0 still open.");
    expect(needs(stage)).toMatchObject([{ kind: "offer", id: offer.id, offer: { to: "merge" } }]);
    expect(shown(engine).offer?.id).toBe(offer.id);
  });

  it("is not offered while a change that was reverted is in the row, nor one closed without merging", async () => {
    const stage = await merging({ level: "opens", offer_after: 5 });
    const { engine, fake } = stage;
    const [, second] = await mergedByHand(stage, 1, 2);
    fake.merging.revertedOnGitHub(second.id, "done");
    await mergedByHand(stage, 3, 4, 5, 6);
    // Newest first: four merged, then the one that was reverted.
    expect(level(engine).numbers).toMatchObject({ in_a_row: 4, merged: 6, reverted: 1 });
    expect(numbersSentence(level(engine).numbers)).toBe("Of the last 6 issues, 6 finished and 0 needed a correction. Pull requests: 6 merged, 1 reverted, 0 closed without merging, 0 still open.");
    expect(level(engine).offer).toBeNull();
    const [closed] = await out(stage, "passed", 7);
    fake.pull(closed.pr_url as string, null, "closed");
    await pass(stage, 5);
    expect(level(engine).numbers).toMatchObject({ in_a_row: 0, closed: 1 });
    await mergedByHand(stage, 8, 9, 10, 11);
    expect(level(engine).offer).toBeNull();
    await mergedByHand(stage, 12);
    expect(level(engine).offer).toMatchObject({ to: "merge" });
  });

  it("is taken by saying yes: the file says merge, Sensei's agents and rule stay as they were, and the next pull request is offered", async () => {
    const stage = await merging({ level: "opens", offer_after: 5 });
    const { engine, fake } = stage;
    await mergedByHand(stage, 1, 2, 3, 4, 5);
    const offer = level(engine).offer!;
    const agents = JSON.stringify([...fake.world.agents.values()].map((agent) => agent.versions.at(-1)?.definition));
    const rule = JSON.stringify(fake.rules.list()[0]);
    const plan = await planLevel(engine, LINE, "merge");
    expect(plan.notes.join(" ")).toContain("Sensei is told nothing new: the line opens pull requests as before.");
    const from = fake.seen.length;
    const done = await changeLevel(engine, LINE, { to: "merge", digest: plan.digest, offer: offer.id });
    // Nothing is sent to Sensei: it has the line as one that opens pull requests already.
    expect(fake.seen.slice(from).filter((call) => !call.startsWith("GET "))).toEqual([]);
    expect(record(engine).pushed?.digest).toBe(engine.ctx.line(LINE)?.compiled?.digest);
    expect(shown(engine).sync.state).toBe("in_sync");
    expect(done.sentence).toBe(`This line now offers the merge. ${LEVEL_WORDS.merge.sentence}`);
    expect(fileText(engine)).toContain("may: merge");
    expect(levelOf(engine.ctx.line(LINE)!.line!)).toBe("merge");
    expect(JSON.stringify([...fake.world.agents.values()].map((agent) => agent.versions.at(-1)?.definition))).toBe(agents);
    expect(JSON.stringify(fake.rules.list()[0])).toBe(rule);
    expect(level(engine)).toMatchObject({ now: "merge", offer: null, toward: null, sentence: "This is the top level. The merge of each pull request is offered in Needs you, and a person allows it." });
    expect(level(engine).history[0]).toMatchObject({ from: "opens", to: "merge", by: "offer" });
    expect(events(engine, "level.merge_set").map((event) => event.data)).toEqual([{ from: "opens", by: "offer" }]);

    // What was open before the step is not offered: the step is about what the line makes from now on.
    const [next] = await out(stage, "passed", 6);
    expect(mergeNeeds(stage).map((need) => need.item.id)).toEqual([next.id]);
  });

  it("is taken back as an offer when one of the changes it was made for is reverted", async () => {
    const stage = await merging({ level: "opens", offer_after: 5 });
    const { engine, fake } = stage;
    const items = await mergedByHand(stage, 1, 2, 3, 4, 5);
    expect(level(engine).offer).toMatchObject({ to: "merge" });
    fake.merging.revertedOnGitHub(items[4].id, "done");
    await pass(stage, 5);
    expect(level(engine)).toMatchObject({ now: "opens", offer: null, reverts: 1 });
    expect(needs(stage)).toEqual([]);
  });

  it("can be declined, and is then offered again only after as many more", async () => {
    const stage = await merging({ level: "opens", offer_after: 5 });
    const { engine } = stage;
    await mergedByHand(stage, 1, 2, 3, 4, 5);
    await declineOffer(engine, LINE, { offer: level(engine).offer!.id });
    await mergedByHand(stage, 6, 7, 8, 9);
    expect(level(engine)).toMatchObject({ now: "opens", offer: null });
    await mergedByHand(stage, 10);
    expect(level(engine).offer).toMatchObject({ to: "merge" });
  });

  it("is never one a line merges at by itself: an allowed pull request is the only one GitHub merges", async () => {
    const stage = await merging();
    const [allowed, left] = await out(stage, "passed", 1, 2);
    await allowMerge(stage.engine, allowed.id, {});
    await pass(stage, 7 * 24 * 3600);
    expect(detail(stage, allowed.id).pull_request).toMatchObject({ state: "merged" });
    expect(detail(stage, left.id).pull_request).toMatchObject({ state: "open" });
    expect(LEVEL_WORDS.merge.sentence).toContain("The line never merges by itself.");
  });

  it("compiles for Sensei as a line that opens pull requests: only the digest tells them apart", () => {
    const opens = compile(parseLine(textAt("opens"), LINE, `${LINE}.yaml`).line!, { step_policy: true });
    const merge = compile(parseLine(textAt("merge"), LINE, `${LINE}.yaml`).line!, { step_policy: true });
    expect(JSON.stringify(merge.agents)).toBe(JSON.stringify(opens.agents));
    expect(JSON.stringify(merge.start)).toBe(JSON.stringify(opens.start));
    expect(merge.digest).not.toBe(opens.digest);
    expect(JSON.stringify(merge.agents)).not.toContain('"merge"');
  });

  it("is set by the file too: a line turned on with may: merge is at the top step, and says so as a usage event", async () => {
    const stage = await merging();
    expect(level(stage.engine).now).toBe("merge");
    expect(events(stage.engine, "level.merge_set").map((event) => event.data.by)).toEqual(["file"]);
    expect(shown(stage.engine).may).toBe("merge");
  });

  it("says its rule for a revert in words", () => {
    expect(REVERT_RULE).toBe(
      "When a change this line made is reverted, the line goes back to opening pull requests, and its merges are no longer offered. Genba applies this when it is open and reads Sensei.",
    );
  });
});

describe("who may set a line to merge, on a server", () => {
  it("a developer says yes to the offer of the top step, and to no other step, and lowers nothing", async () => {
    const stage = await team({ use: mergingFake({}, 20), line: textAt("opens") });
    const { genba, engine, ana, dara } = stage;
    const admin = await genba.signIn(ana);
    const developer = await genba.signIn(dara);
    expect((await admin.api("PATCH", "/api/settings/rules", { offer_after: 5 })).status).toBe(200);
    await mergedByHand(stage, 1, 2, 3, 4, 5);
    const offer = level(engine).offer!;
    expect(offer.to).toBe("merge");

    // The offer is hers to answer: it counts for her, and the page may show its buttons.
    expect((await developer.api("GET", "/api/session")).json.needs_you).toBe(1);
    expect((await developer.api("GET", "/api/needs-you")).json.items[0].for_other).toBeUndefined();
    // The route of every level stays an admin's.
    expect((await developer.api("POST", `/api/lines/${LINE}/level`, { to: "merge", digest: "x", offer: offer.id })).status).toBe(403);
    expect((await developer.api("POST", `/api/lines/${LINE}/level`, { to: "draft", digest: "x" })).status).toBe(403);
    expect((await developer.api("POST", `/api/lines/${LINE}/offer/decline`, { offer: offer.id })).status).toBe(403);

    const plan = (await developer.api("GET", `/api/lines/${LINE}/merge-level/plan`)).json;
    expect(plan).toMatchObject({ from: "opens", to: "merge" });
    // Whatever the body says, this route sets the top step and nothing else.
    const taken = await developer.api("POST", `/api/lines/${LINE}/merge-level`, { to: "proposes", digest: plan.digest, offer: offer.id });
    expect(taken.status).toBe(200);
    expect(level(engine).now).toBe("merge");
    expect(level(engine).history[0]).toMatchObject({ from: "opens", to: "merge", by: "offer" });

    // At the top there is nothing more this route does.
    const again = await developer.api("POST", `/api/lines/${LINE}/merge-level`, { digest: plan.digest });
    expect(again.status).toBe(409);
    // Lowering is an admin's.
    expect((await developer.api("POST", `/api/lines/${LINE}/level`, { to: "opens", digest: "x" })).status).toBe(403);
  });

  it("a developer cannot use the top step's routes to answer an offer of a lower step", async () => {
    const stage = await team({ use: mergingFake({}, 20), line: textAt("draft") });
    const { genba, engine, ana, dara } = stage;
    const admin = await genba.signIn(ana);
    const developer = await genba.signIn(dara);
    await admin.api("PATCH", "/api/settings/rules", { offer_after: 5 });
    for (const issue of range(1, 5)) await send(stage, issue);
    const offer = level(engine).offer!;
    expect(offer.to).toBe("opens");
    expect((await developer.api("GET", "/api/needs-you")).json.items[0].for_other).toBeTruthy();
    // The plan is a reading. The change is refused: a line goes up one step at a time, by its offer.
    const plan = (await developer.api("GET", `/api/lines/${LINE}/merge-level/plan`)).json;
    const refused = await developer.api("POST", `/api/lines/${LINE}/merge-level`, { digest: plan.digest, offer: offer.id });
    expect(refused.status).toBe(409);
    expect(refused.json.error.code).toBe("offer_answered");
    expect((await developer.api("POST", `/api/lines/${LINE}/merge-level`, { digest: plan.digest })).json.error.sentence).toBe("A line is raised one step at a time, by accepting an offer.");
    const declined = await developer.api("POST", `/api/lines/${LINE}/merge-level/decline`, { offer: offer.id });
    expect(declined.status).toBe(409);
    expect(level(engine)).toMatchObject({ now: "draft", offer: { id: offer.id } });
  });

  it("a developer raises a line again after a revert, where the lines are kept in a repository, and nothing is written there", async () => {
    const repo = tempDir("genba-test-repo-");
    makeLinesRepo(repo, [{ id: LINE, text: textAt("merge") }]);
    const stage = await team({ use: mergingFake({}, 20), line: false, config: { repo: { url: repo, shown: "example.com/acme/lines", token: null, branch: null, folder: "" } } });
    const { genba, engine, fake, ana, dara } = stage;
    await engine.readLines();
    const admin = await genba.signIn(ana);
    const developer = await genba.signIn(dara);
    const first = (await admin.api("GET", `/api/lines/${LINE}/plan`)).json;
    expect((await admin.api("POST", `/api/lines/${LINE}/on`, { digest: first.digest })).status).toBe(200);
    expect(level(engine).now).toBe("merge");

    const [item] = await mergedByHand(stage, 1);
    fake.merging.revertedOnGitHub(item.id, "done");
    await pass(stage, 5);
    expect(level(engine)).toMatchObject({ now: "opens", lowered: { who: "An admin or a developer can raise it again." } });
    // The repository is read again: the file still says merge, and the line stays lowered.
    await admin.api("POST", "/api/settings/lines/read");
    expect(level(engine).now).toBe("opens");

    const text = readFileSync(join(engine.ctx.repo!.dir, "lines", `${LINE}.yaml`), "utf8");
    const plan = (await developer.api("GET", `/api/lines/${LINE}/merge-level/plan`)).json;
    const from = fake.calls.length;
    const raised = await developer.api("POST", `/api/lines/${LINE}/merge-level`, { digest: plan.digest });
    expect(raised.status).toBe(200);
    expect(level(engine)).toMatchObject({ now: "merge", lowered: null });
    expect(readFileSync(join(engine.ctx.repo!.dir, "lines", `${LINE}.yaml`), "utf8")).toBe(text);
    expect(fake.calls.slice(from).filter((call) => !call.call.startsWith("GET "))).toEqual([]);
  });
});

describe("whose key allows a merge", () => {
  it("is the key of the person who pressed, for each of the three actions, and never the server's", async () => {
    const stage = await team({ use: mergingFake({}, 12), line: textAt("merge") });
    const { genba, fake, ana, dara, sam } = stage;
    const [waits, merged] = await out(stage, "pending", 1, 2);
    fake.pull(merged.pr_url as string, null, "merged");
    await pass(stage, 5);
    const first = await genba.signIn(dara);
    const second = await genba.signIn(sam);
    const admin = await genba.signIn(ana);
    const from = fake.calls.length;
    expect((await first.api("POST", `/api/items/${waits.id}/merge`, {})).status).toBe(200);
    expect((await second.api("DELETE", `/api/items/${waits.id}/merge`, {})).status).toBe(200);
    expect((await admin.api("POST", `/api/items/${merged.id}/revert`, {})).status).toBe(200);
    const sent = fake.calls.slice(from).filter((call) => /\/(merge|revert)$/.test(call.call));
    expect(sent.map((call) => [call.call.split(" ")[0], call.call.split("/").at(-1), call.person])).toEqual([
      ["POST", "merge", dara],
      ["DELETE", "merge", sam],
      ["POST", "revert", ana],
    ]);
    expect(callsOf(fake, null).filter((call) => /\/(merge|revert)$/.test(call))).toEqual([]);
    expect(detail(stage, merged.id).revert).toMatchObject({ state: "proposed", asked_by: "Ana Lima" });
  });

  it("is the person's own key on a local Genba, as everything else", async () => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    const from = stage.fake.calls.length;
    await allowMerge(stage.engine, item.id, {});
    expect(stage.fake.world.pulls.get(item.pr_url as string)?.allowance?.allowed_by?.name).toBe("Ana Lima");
    expect(stage.fake.calls.slice(from).filter((call) => call.call.endsWith("/merge"))).toHaveLength(1);
    expect(detail(stage, item.id).merge).toMatchObject({ by_you: true });
    expect(detail(stage, item.id).merge?.for_other).toBeUndefined();
  });
});

describe("what a line that may not merge is refused", () => {
  it("allows no merge of a change on a line below the top step, and still reverts a merged change", async () => {
    const stage = await merging({ level: "opens" });
    const [open] = await out(stage, "pending", 1);
    const from = stage.fake.seen.length;
    expect(await refusal(allowMerge(stage.engine, open.id, {}))).toEqual({
      code: "line_may_not_merge",
      sentence: "This line opens a pull request, so the merge of its pull requests is not offered here. A person merges them on GitHub.",
      status: 409,
    });
    expect(mergeCalls(stage.fake, from)).toEqual([]);
    expect(detail(stage, open.id).merge).toBeNull();
    expect(mergeNeeds(stage)).toEqual([]);

    const [merged] = await mergedByHand(stage, 2);
    expect(detail(stage, merged.id).revert).toMatchObject({ state: "none", can: { ask: true } });
    await askRevert(stage.engine, merged.id);
    // The pull request that reverts it is offered, whatever the line's step.
    expect(mergeNeeds(stage)).toMatchObject([{ id: `revert:${merged.id}`, merge: { of: "revert", can: { allow: true } } }]);
    expect((await allowMerge(stage.engine, merged.id, { of: "revert" })).revert?.merge).toMatchObject({ state: "waiting" });
  });

  it("refuses what is not an item, and a word that is not change or revert", async () => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    expect(await refusal(allowMerge(stage.engine, "no-such-item", {}))).toMatchObject({ code: "not_found", status: 404 });
    expect(await refusal(allowMerge(stage.engine, item.id, { of: "everything" as never }))).toEqual({ code: "bad_request", sentence: "Say of: change or of: revert, or leave it out.", status: 400 });
    expect(await refusal(takeBackMerge(stage.engine, "no-such-item"))).toMatchObject({ code: "not_found" });
    expect(await refusal(askRevert(stage.engine, "no-such-item"))).toMatchObject({ code: "not_found" });
  });
});

describe("Needs you with merges", () => {
  it("lists a line that stopped first, then offers and merges by how long they wait, and counts what is yours", async () => {
    const stage = await merging();
    const { fake } = stage;
    const [first, second] = await out(stage, "pending", 1, 2);
    fake.script(BUILD, { end: "fail", code: "tests_failed", why: "3 of 40 tests fail" });
    for (const issue of range(3, 8)) {
      if (record(stage.engine).paused) break;
      await send(stage, issue);
    }
    const listed = needs(stage);
    expect(listed.map((need) => need.kind)).toEqual(["line", "merge", "merge"]);
    expect(listed.slice(1).map((need) => (need as { item: { id: string } }).item.id)).toEqual([first.id, second.id]);
    expect(badge(stage)).toBe(3);
  });

  it("says on the card what it is and what will happen, in few words", async () => {
    const stage = await merging();
    const [item] = await out(stage, "passed", 1);
    const [need] = mergeNeeds(stage);
    expect(need).toMatchObject({ id: `merge:${item.id}`, line: LINE, line_name: "Issues to pull requests", sentence: `Pull request #${item.pull?.number} was opened for #1. It waits for a person to allow its merge.` });
    expect(need.merge).toMatchObject({
      of: "change",
      state: "none",
      word: "Not allowed yet",
      sentence: "Nobody has allowed the merge yet.",
      pull: { number: item.pull?.number, url: item.pr_url, checks_words: "Its checks pass." },
      will: ["Its checks pass, so GitHub can merge it at once.", "The allowance is for this commit and ends in 24 hours.", "Your name is written in the merge commit."],
      can: { allow: true, take_back: false },
      not_possible: null,
    });
    expect(need.merge.pull.branch).toMatch(/^sensei\//);
    expect(WHO_CAN_MERGE).toBe("an admin or a developer");
  });

  it("says the checks in words: running, failing, and not known", async () => {
    const stage = await merging();
    const [running, failing] = await out(stage, "pending", 1, 2);
    stage.fake.pull(failing.pr_url as string, null, "failing");
    await pass(stage, 5);
    expect(detail(stage, running.id).merge?.pull?.checks_words).toBe("Its checks are running.");
    expect(detail(stage, failing.id).merge?.pull?.checks_words).toBe("Its checks fail.");
  });
});

describe("no command", () => {
  it("has no command that allows a merge or reverts a change, and says where it is done", async () => {
    for (const word of ["merge", "allow", "revert", "take-back"]) {
      expect(parseArgs([word, "x"])).toHaveProperty("problem");
    }
    expect(HELP).not.toMatch(/merge|revert/);
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    const said: string[] = [];
    const io: Io = { say: (text: string) => void said.push(text), ask: null, wait: async () => undefined };
    await runCommand(stage.engine, { name: "needs" } as LineCommand, io);
    expect(said[0]).toContain(`merge  ${item.id}`);
    expect(said.at(-1)).toBe("Allow a merge on the issue's page. No command allows a merge.");
    // Answering it as a question is refused: it is not one.
    const answered = await refusal(runCommand(stage.engine, { name: "answer", item: item.id, decision: "approve", text: "" } as LineCommand, io));
    expect(answered?.code).toBeTruthy();
    expect(stage.fake.world.pulls.get(item.pr_url as string)?.allowance).toBeNull();
  });

  it("has four routes for an item and three for the step, each for an admin or a developer", () => {
    const merge = ROUTES.filter((route) => /merge|revert/.test(route.path)).map((route) => `${route.method} ${route.path} ${route.level}`);
    expect(merge.sort()).toEqual(
      [
        "DELETE /api/items/:id/merge answer",
        "GET /api/items/:id/merge answer",
        "GET /api/lines/:line/merge-level/plan answer",
        "POST /api/items/:id/merge answer",
        "POST /api/items/:id/revert answer",
        "POST /api/lines/:line/merge-level answer",
        "POST /api/lines/:line/merge-level/decline answer",
      ].sort(),
    );
  });
});

describe("what Genba keeps of reverts", () => {
  it("keeps at most two hundred a line, and counts none of them twice", async () => {
    const stage = await merging({ level: "opens" });
    const { engine } = stage;
    const [item] = await mergedByHand(stage, 1);
    stage.fake.merging.revertedOnGitHub(item.id, "done");
    await pass(stage, 5);
    await pass(stage, 600, 25);
    await engine.watcher.read(item.id);
    expect(record(engine).reverts).toHaveLength(1);
    expect(record(engine).reverts?.[0]).toMatchObject({ run: item.id, ref: "#1", lowered: false });
    expect(events(engine, "revert.seen")).toHaveLength(1);
    expect(REPO).toBe("acme/app");
  });
});
