/**
 * The pressure table of `docs/merging.md`, one test or more for each row.
 * A test's name starts with the row's words, so it is found from the row.
 * The last tests check that this stays so.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { changeLevel, planLevel } from "../src/actions/levels.js";
import { planLine, turnOn } from "../src/actions/lines.js";
import { allowMerge, askRevert, takeBackMerge } from "../src/actions/merge.js";
import { LAPSED_BY_HEAD, LAPSED_BY_TIME } from "../src/fake/merge.js";
import { USER_ID } from "../src/fake/world.js";
import { numbers } from "../src/floor/pages.js";
import { MERGE_REFUSALS } from "../src/sensei/merge.js";
import { engineFor } from "./help.js";
import { badge, detail, mergeCalls, mergedByHand, mergedHere, mergeNeeds, merging, mergingFake, needs, out, refusal, REPO, textAt } from "./merging.js";
import { BUILD, events, level, LINE, pass, record, TRIAGE, type Stage } from "./stage3.js";
import { callsOf, closeAll, team } from "./teaming.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const DESIGN = readFileSync(join(HERE, "..", "docs", "merging.md"), "utf8");

afterEach(closeAll);

const ROUTES = (item: string): [string, string][] => [
  ["POST", `/api/items/${item}/merge`],
  ["DELETE", `/api/items/${item}/merge`],
  ["POST", `/api/items/${item}/revert`],
  ["GET", `/api/lines/${LINE}/merge-level/plan`],
  ["POST", `/api/lines/${LINE}/merge-level`],
  ["POST", `/api/lines/${LINE}/merge-level/decline`],
];

describe("who may allow a merge", () => {
  it("A viewer presses through the API directly: each of the six routes answers 403 with who can, Sensei is not called, and the page shows the state without the button", async () => {
    const stage = await team({ use: mergingFake({}, 12), line: textAt("merge") });
    const { genba, fake, ana, sam, dara } = stage;
    const [item] = await out(stage, "pending", 1);
    const admin = await genba.signIn(ana);
    await genba.signIn(sam);
    expect((await admin.api("POST", `/api/team/people/${sam}/level`, { level: "see" })).status).toBe(200);
    const viewer = await genba.signIn(sam);
    const from = fake.seen.length;
    for (const [method, path] of ROUTES(item.id)) {
      const answer = await viewer.api(method, path, { of: "change", to: "merge", digest: "x", offer: "y" });
      expect(answer.status, `${method} ${path}`).toBe(403);
      expect(answer.json.error.code, `${method} ${path}`).toBe("level_too_low");
      expect(answer.json.error.sentence).toBe("An admin set you to see only here. Ask an admin to change it back. Ana Lima is one.");
    }
    expect(mergeCalls(fake, from)).toEqual([]);
    expect(fake.world.pulls.get(item.pr_url as string)?.allowance).toBeNull();

    const seen = (await viewer.api("GET", "/api/needs-you")).json;
    expect(seen.items).toMatchObject([{ kind: "merge", for_other: "an admin or a developer", merge: { state: "none", will: [], can: { allow: false, take_back: false } } }]);
    expect(seen).toMatchObject({ for_you: 0, for_others: 1 });
    expect((await viewer.api("GET", "/api/session")).json.needs_you).toBe(0);
    expect((await viewer.api("GET", `/api/items/${item.id}`)).json.merge).toMatchObject({ can: { allow: false }, for_other: "an admin or a developer" });

    // A developer may, and so may an admin.
    const developer = await genba.signIn(dara);
    expect((await developer.api("GET", "/api/session")).json.needs_you).toBe(1);
    const allowed = await developer.api("POST", `/api/items/${item.id}/merge`, {});
    expect(allowed.status).toBe(200);
    expect(allowed.json.merge).toMatchObject({ state: "waiting", allowed_by: "Dara Okafor", by_you: true, can: { take_back: true } });
    // The viewer now sees who allowed it, and still no button.
    expect((await viewer.api("GET", `/api/items/${item.id}`)).json.merge).toMatchObject({ state: "waiting", allowed_by: "Dara Okafor", by_you: false, can: { take_back: false }, for_other: "an admin or a developer" });
    expect((await admin.api("DELETE", `/api/items/${item.id}/merge`, {})).json.merge).toMatchObject({ state: "taken_back" });
  });

  it("The person's key is missing on the server: the action is refused in words, the server's own key never calls the route, and nothing is shown as allowed", async () => {
    const stage = await team({ use: mergingFake({}, 12), line: textAt("merge") });
    const { genba, fake, engine, dara, sam } = stage;
    const [item] = await out(stage, "pending", 1);
    const person = await genba.signIn(dara);
    const other = await genba.signIn(sam);

    // Called with nobody at a page, as anything on the server itself would call it.
    expect(await refusal(allowMerge(engine, item.id, {}))).toEqual({ code: "sign_in_again", sentence: "Sign in to do this.", status: 401 });
    expect(await refusal(takeBackMerge(engine, item.id))).toMatchObject({ code: "sign_in_again" });
    expect(await refusal(askRevert(engine, item.id))).toMatchObject({ code: "sign_in_again" });

    // She switched her key off on Sensei: her press is refused, and not sent as the server instead.
    fake.switchOff(dara);
    const answer = await person.api("POST", `/api/items/${item.id}/merge`, {});
    expect(answer.status).toBe(401);
    expect(answer.json).toEqual({ error: { code: "sign_in_again", sentence: "Your sign-in to Sensei is over. Sign in again." } });

    // The key Genba kept for a person is gone from its file: the same, one step earlier.
    engine.ctx.data.changeTeam((kept) => {
      kept.people[sam] = { ...kept.people[sam], kept: null };
    });
    expect((await other.api("POST", `/api/items/${item.id}/merge`, {})).status).toBe(401);

    expect(callsOf(fake, null).filter((call) => /\/(merge|revert)$/.test(call))).toEqual([]);
    expect(fake.world.pulls.get(item.pr_url as string)?.allowance).toBeNull();
    expect(detail(stage, item.id).merge).toMatchObject({ state: "none", allowed_by: null });
    expect(events(engine, "merge.allowed")).toEqual([]);
  });

  it("Two people allow at once: Sensei keeps the first, the second is told who allowed it, and the commit carries the first name", async () => {
    const stage = await team({ use: mergingFake({}, 12), line: textAt("merge") });
    const { genba, fake, dara, sam } = stage;
    const [item] = await out(stage, "pending", 1);
    const first = await genba.signIn(dara);
    const second = await genba.signIn(sam);
    const [one, two] = await Promise.all([first.api("POST", `/api/items/${item.id}/merge`, {}), second.api("POST", `/api/items/${item.id}/merge`, {})]);
    expect([one.status, two.status]).toEqual([200, 200]);
    expect(one.json.sentence).toBe("The merge is allowed. GitHub merges it once its checks pass.");
    expect(two.json.sentence).toBe("Dara Okafor allowed this merge already. GitHub merges it once its checks pass.");
    expect(two.json.merge).toMatchObject({ state: "waiting", allowed_by: "Dara Okafor", by_you: false });
    // Each went out with that person's own key, and Sensei holds one allowance.
    expect(callsOf(fake, dara).filter((call) => call.endsWith("/merge"))).toHaveLength(1);
    expect(callsOf(fake, sam).filter((call) => call.endsWith("/merge"))).toHaveLength(1);
    expect(fake.world.pulls.get(item.pr_url as string)?.allowance?.allowed_by).toEqual({ id: dara, name: "Dara Okafor" });
    expect(events(stage.engine, "merge.allowed").map((event) => event.data.already).sort()).toEqual([false, true]);

    fake.pull(item.pr_url as string, null, "passed");
    await pass(stage, 60);
    expect(fake.world.pulls.get(item.pr_url as string)?.message).toBe("Allowed by Dara Okafor through Sensei");
    expect(detail(stage, item.id).merge).toMatchObject({ state: "merged", sentence: "GitHub merged it. Dara Okafor allowed it." });
  });
});

describe("allowing, and what comes of it", () => {
  it("Allow pressed twice: the second press is answered with the allowance there is, and the page says it was already allowed", async () => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    const from = stage.fake.seen.length;
    const first = await allowMerge(stage.engine, item.id, {});
    expect(first).toMatchObject({ ok: true, sentence: "The merge is allowed. GitHub merges it once its checks pass.", merge: { state: "waiting", allowed_by: "Ana Lima", by_you: true } });
    const allowedAt = first.merge?.allowed_at;
    stage.fake.advance(30);
    const again = await allowMerge(stage.engine, item.id, {});
    expect(again.sentence).toBe("Ana Lima allowed this merge already. GitHub merges it once its checks pass.");
    expect(again.merge?.allowed_at).toBe(allowedAt);
    expect(mergeCalls(stage.fake, from)).toHaveLength(2);
    // The newest event is first.
    expect(events(stage.engine, "merge.allowed").map((event) => event.data)).toEqual([
      { of: "change", again: false, already: true },
      { of: "change", again: false, already: false },
    ]);
    // Waiting for its checks is nobody's to do: it is on the item, not in Needs you.
    expect(mergeNeeds(stage)).toEqual([]);
    expect(badge(stage)).toBe(0);
    expect(detail(stage, item.id).merge).toMatchObject({ state: "waiting", word: "Waiting for its checks", can: { allow: false, take_back: true } });
  });

  it("Sensei without the ability: a line set to merge works as one that opens pull requests, the page says one sentence, nothing is offered and no merge route is called", async () => {
    const stage = await merging({ fake: { parts: { merge: false } } });
    const from = stage.fake.seen.length;
    const [item] = await out(stage, "passed", 1);
    expect(stage.engine.ctx.have.merge).toBe(false);
    expect(level(stage.engine)).toMatchObject({
      now: "merge",
      merge_note: "This Sensei cannot merge yet, so a line that may merge opens pull requests and a person merges them on GitHub.",
    });
    expect(item.pr_url).toBeTruthy();
    expect(detail(stage, item.id)).toMatchObject({ state: "out", merge: null, taken_back: null });
    expect(mergeNeeds(stage)).toEqual([]);
    expect(badge(stage)).toBe(0);
    for (const work of [allowMerge(stage.engine, item.id, {}), takeBackMerge(stage.engine, item.id), askRevert(stage.engine, item.id)]) {
      expect(await refusal(work)).toEqual({ code: "no_merge", sentence: "This Sensei cannot merge yet, so a line that may merge opens pull requests and a person merges them on GitHub.", status: 409 });
    }
    expect(mergeCalls(stage.fake, from)).toEqual([]);
    expect(stage.fake.seen.slice(from)).not.toContain("GET /v1/repos");
  });

  it("Sensei without the ability, lost while Genba runs: the first 404 says the sentence, and the offer goes away", async () => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    expect(mergeNeeds(stage)).toHaveLength(1);
    stage.fake.world.parts.merge = false;
    expect(await refusal(allowMerge(stage.engine, item.id, {}))).toMatchObject({ code: "no_merge" });
    expect(stage.engine.ctx.have.merge).toBe(false);
    expect(mergeNeeds(stage)).toEqual([]);
  });

  it("The repository not switched on: the step is not offered, a line already set shows the reason with no button, and pressing through the API reads where an admin allows it", async () => {
    const stage = await merging({ switched: false, offer_after: 5 });
    const [item] = await out(stage, "pending", 1);
    const why = "Sensei does not merge into acme/app yet. An admin allows it in Sensei, under Runs, Connections. Sensei says: An admin has not allowed merging into this repository.";
    expect(level(stage.engine).merge_note).toBe(why);
    expect(mergeNeeds(stage)).toMatchObject([{ merge: { state: "none", can: { allow: false }, not_possible: why, will: [] } }]);
    // It sorts with what is not yours, and counts for nobody.
    expect(badge(stage)).toBe(0);
    expect(detail(stage, item.id).merge).toMatchObject({ not_possible: why, can: { allow: false } });
    expect(await refusal(allowMerge(stage.engine, item.id, {}))).toEqual({
      code: "repository_does_not_allow_merging",
      sentence: "No admin has allowed merging into this repository. An admin allows it in Sensei, under Runs, Connections.",
      status: 409,
    });
    expect(detail(stage, item.id).merge).toMatchObject({ state: "none", allowed_by: null });

    // An admin switches it on in Sensei: Genba reads it, and the button is there.
    stage.fake.merging.switch(REPO);
    await stage.engine.watcher.readRepos();
    expect(mergeNeeds(stage)).toMatchObject([{ merge: { can: { allow: true }, not_possible: null } }]);
    expect(badge(stage)).toBe(1);
  });

  it("The repository not switched on: a line that opens pull requests is not offered the step, however many were merged", async () => {
    const stage = await merging({ switched: false, level: "opens", offer_after: 5 });
    await mergedByHand(stage, 1, 2, 3, 4, 5, 6);
    expect(level(stage.engine)).toMatchObject({ now: "opens", offer: null, toward: null });
    expect(level(stage.engine).sentence).toContain("Sensei does not merge into acme/app yet.");
    stage.fake.merging.switch(REPO);
    await stage.engine.watcher.readRepos();
    stage.engine.watcher.reconsider();
    expect(level(stage.engine).offer).toMatchObject({ from: "opens", to: "merge" });
  });

  it.each([
    ["key_cannot_merge", (stage: Stage, _url: string) => {
      stage.fake.world.keyMaker = null;
    }],
    ["role_cannot_merge", (stage: Stage, _url: string) => {
      stage.fake.world.people.find((one) => one.id === USER_ID)!.role = "viewer";
    }],
    ["repository_does_not_allow_merging", (stage: Stage, _url: string) => stage.fake.merging.switch(REPO, false)],
    ["not_open", (stage: Stage, url: string) => stage.fake.pull(url, null, "closed")],
    ["conflicts", (stage: Stage, url: string) => stage.fake.merging.conflicts(url)],
    ["connection_cannot_merge", (stage: Stage, _url: string) => {
      stage.fake.world.repos.find((one) => one.url.endsWith(REPO))!.connection = "token";
    }],
    ["branch_has_no_rules", (stage: Stage, _url: string) => stage.fake.merging.github(REPO, { rules: false })],
    ["auto_merge_is_off", (stage: Stage, _url: string) => stage.fake.merging.github(REPO, { auto_merge: false })],
    ["github_did_not_answer", (stage: Stage, _url: string) => {
      stage.fake.merging.githubDown = true;
    }],
  ] as const)("Each refusal code, when allowing (%s): the person reads its own sentence under its own code, and nothing is shown as allowed", async (code, set) => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    set(stage, item.pr_url as string);
    expect(await refusal(allowMerge(stage.engine, item.id, {}))).toEqual({ code, sentence: MERGE_REFUSALS[code], status: code === "github_did_not_answer" ? 502 : 409 });
    expect(stage.engine.ctx.store.get(item.id)?.merge).toBeNull();
    expect(events(stage.engine, "merge.allowed")).toEqual([]);
    // The sentence tells a person what to do, and is not Sensei's raw message.
    expect(MERGE_REFUSALS[code]).toMatch(/\.$/);
    expect(MERGE_REFUSALS[code].length).toBeGreaterThan(30);
  });

  it("Each refusal code, the rest (no_pull_request, not_waiting, not_merged, already_reverted): each its own sentence", async () => {
    const stage = await merging();
    const [open] = await out(stage, "pending", 1);
    expect(await refusal(takeBackMerge(stage.engine, open.id))).toEqual({ code: "not_waiting", sentence: MERGE_REFUSALS.not_waiting, status: 409 });
    expect(await refusal(askRevert(stage.engine, open.id))).toEqual({ code: "not_merged", sentence: MERGE_REFUSALS.not_merged, status: 409 });
    expect(await refusal(allowMerge(stage.engine, open.id, { of: "revert" }))).toEqual({ code: "no_pull_request", sentence: MERGE_REFUSALS.no_pull_request, status: 409 });
    const [merged] = await mergedByHand(stage, 2);
    stage.fake.merging.revertedOnGitHub(merged.id, "done");
    expect(await refusal(askRevert(stage.engine, merged.id))).toEqual({ code: "already_reverted", sentence: MERGE_REFUSALS.already_reverted, status: 409 });
    // Thirteen codes, thirteen different sentences.
    expect(Object.keys(MERGE_REFUSALS)).toHaveLength(13);
    expect(new Set(Object.values(MERGE_REFUSALS)).size).toBe(13);
  });

  it("The head moves while waiting: the allowance lapses with the reason, the item is in Needs you again, and allowing again is for the new commit", async () => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    const first = await allowMerge(stage.engine, item.id, {});
    expect(mergeNeeds(stage)).toEqual([]);
    stage.fake.merging.push(item.pr_url as string);
    await pass(stage, 5);
    expect(detail(stage, item.id).merge).toMatchObject({
      state: "lapsed",
      word: "Lapsed",
      sentence: "The allowance ended before GitHub merged it. It is asked again.",
      why: LAPSED_BY_HEAD,
      can: { allow: true, take_back: false },
    });
    expect(mergeNeeds(stage)).toMatchObject([{ id: `merge:${item.id}`, merge: { state: "lapsed", why: LAPSED_BY_HEAD } }]);
    expect(mergeNeeds(stage)[0].sentence).toContain("The last allowance ended.");
    expect(badge(stage)).toBe(1);
    expect(events(stage.engine, "merge.lapsed").map((event) => event.data)).toEqual([{ of: "change", by: "head" }]);

    const again = await allowMerge(stage.engine, item.id, {});
    expect(again.merge).toMatchObject({ state: "waiting" });
    expect(again.merge?.allowed_at).not.toBe(first.merge?.allowed_at);
    expect(stage.fake.world.pulls.get(item.pr_url as string)?.allowance?.sha).toBe(stage.fake.world.pulls.get(item.pr_url as string)?.head);
    expect(events(stage.engine, "merge.allowed")[0].data).toEqual({ of: "change", again: true, already: false });
  });

  it("24 hours pass: the allowance lapses with the other reason, and nothing merges after it ended", async () => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    await allowMerge(stage.engine, item.id, {});
    await pass(stage, 24 * 3600 + 60);
    expect(detail(stage, item.id).merge).toMatchObject({ state: "lapsed", why: LAPSED_BY_TIME, can: { allow: true } });
    expect(events(stage.engine, "merge.lapsed").map((event) => event.data)).toEqual([{ of: "change", by: "time" }]);
    stage.fake.pull(item.pr_url as string, null, "passed");
    await pass(stage, 3600);
    expect(detail(stage, item.id).pull_request).toMatchObject({ state: "open" });
    expect(mergeNeeds(stage)).toHaveLength(1);
  });

  it("Taken back twice: the second is refused in a sentence, the item is read again, and one usage event is recorded", async () => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    await allowMerge(stage.engine, item.id, {});
    const back = await takeBackMerge(stage.engine, item.id);
    expect(back).toMatchObject({ sentence: "The allowance was taken back. GitHub does not merge it until a person allows it again.", merge: { state: "taken_back", can: { allow: true, take_back: false } } });
    expect(await refusal(takeBackMerge(stage.engine, item.id))).toEqual({ code: "not_waiting", sentence: "This merge is not waiting any more, so there is nothing to take back.", status: 409 });
    expect(events(stage.engine, "merge.taken_back")).toHaveLength(1);
    // It waits for a person again, and says what happened.
    expect(mergeNeeds(stage)).toMatchObject([{ merge: { state: "taken_back", sentence: "You allowed the merge, and it was taken back before GitHub merged it." } }]);
    stage.fake.pull(item.pr_url as string, null, "passed");
    await pass(stage, 3600);
    expect(detail(stage, item.id).pull_request).toMatchObject({ state: "open" });
  });

  it("The item's pull request closed or merged by hand on GitHub meanwhile: what GitHub says comes first, the card goes, and allowing is refused", async () => {
    const stage = await merging();
    const [closed, merged, waiting] = await out(stage, "pending", 1, 2, 3);
    await allowMerge(stage.engine, waiting.id, {});
    expect(mergeNeeds(stage).map((need) => need.item.id).sort()).toEqual([closed.id, merged.id].sort());

    // Genba has not read it yet: Sensei refuses, in a sentence, and Genba reads the item again.
    stage.fake.pull(closed.pr_url as string, null, "closed");
    expect(await refusal(allowMerge(stage.engine, closed.id, {}))).toEqual({ code: "not_open", sentence: "The pull request is not open any more. It was merged or closed on GitHub.", status: 409 });
    stage.fake.pull(merged.pr_url as string, null, "merged");
    stage.fake.pull(waiting.pr_url as string, null, "merged");
    await pass(stage, 5);

    expect(mergeNeeds(stage)).toEqual([]);
    expect(badge(stage)).toBe(0);
    expect(detail(stage, closed.id).merge).toMatchObject({ sentence: "The pull request was closed without merging, so there is nothing to merge.", can: { allow: false, take_back: false } });
    expect(detail(stage, merged.id).merge).toMatchObject({ state: "merged", sentence: "It was merged on GitHub.", allowed_by: null, can: { allow: false } });
    // The one that was allowed and then merged by hand reads merged, with who allowed it.
    expect(detail(stage, waiting.id).merge).toMatchObject({ state: "merged", allowed_by: "Ana Lima", can: { take_back: false } });
    expect(await refusal(takeBackMerge(stage.engine, waiting.id))).toMatchObject({ code: "not_waiting" });
  });
});

describe("taking a change back", () => {
  it("A revert asked twice: Sensei answers the second with the pull request that is open, and Needs you holds one card", async () => {
    const stage = await merging();
    const item = await mergedHere(stage, 1);
    expect(detail(stage, item.id).taken_back).toMatchObject({ state: "none", word: "Stands", can: { ask: true } });
    const first = await askRevert(stage.engine, item.id);
    const number = first.taken_back?.pull?.number;
    expect(first.sentence).toBe(`Pull request #${number} takes this change back. It waits in Needs you for a person to allow its merge.`);
    const second = await askRevert(stage.engine, item.id);
    expect(second.sentence).toBe(`Pull request #${number} that takes this change back is open already. It waits in Needs you for a person to allow its merge.`);
    expect(second.taken_back?.pull).toEqual(first.taken_back?.pull);
    expect([...stage.fake.world.pulls.values()].filter((pull) => pull.reverts !== null)).toHaveLength(1);
    expect(events(stage.engine, "revert.asked").map((event) => event.data)).toEqual([{ already: true }, { already: false }]);

    expect(mergeNeeds(stage)).toMatchObject([{ id: `revert:${item.id}`, merge: { of: "revert", state: "none", can: { allow: true }, pull: { number, checks_words: "Its checks show on GitHub." } } }]);
    expect(mergeNeeds(stage)[0].sentence).toBe(`Pull request #${number} takes #1 back. It waits for a person to allow its merge.`);
    expect(badge(stage)).toBe(1);

    // It is merged the same way: a person allows it, GitHub merges it.
    const allowed = await allowMerge(stage.engine, item.id, { of: "revert" });
    expect(allowed.taken_back?.merge).toMatchObject({ of: "revert", state: "waiting" });
    expect(mergeNeeds(stage)).toEqual([]);
    await pass(stage, 120);
    expect(detail(stage, item.id).taken_back).toMatchObject({ state: "done", word: "Taken back", sentence: "This change was taken back. Ana Lima asked for it through Sensei." });
    expect(detail(stage, item.id).pull_request).toMatchObject({ state: "merged" });
  });

  it("A revert seen that Genba did not ask for: it is counted and lowers the line exactly as one asked here", async () => {
    const stage = await merging();
    const [item] = await mergedByHand(stage, 1);
    const from = stage.fake.seen.length;
    stage.fake.merging.revertedOnGitHub(item.id, "done");
    await pass(stage, 5);
    expect(mergeCalls(stage.fake, from)).toEqual([]);
    expect(detail(stage, item.id).taken_back).toMatchObject({ state: "done", sentence: "This change was taken back.", asked_by: null });
    expect(level(stage.engine)).toMatchObject({
      now: "opens",
      reverts: 1,
      lowered: {
        sentence: "The change of #1 was taken back, so Genba lowered this line. It opens a pull request, and its merges are no longer offered.",
        who: "You can raise it again.",
        item: { id: item.id, ref: "#1" },
      },
    });
    expect(level(stage.engine).history[0]).toMatchObject({ from: "merge", to: "opens", by: "revert", sentence: "The change of #1 was taken back, so Genba lowered the line. The line now opens a pull request." });
    expect(events(stage.engine, "revert.seen").map((event) => event.data)).toEqual([{ asked_here: false, lowered: true }]);
    expect(events(stage.engine, "level.lowered_by_revert").map((event) => event.data)).toEqual([{ from: "merge", to: "opens" }]);
    expect(numbers(stage.engine.ctx, 30, null).pull_requests).toMatchObject({ merged: 1, reverted: 1 });
    expect(numbers(stage.engine.ctx, 30, null).pull_requests.sentence).toContain("1 merged change was taken back.");
    // The file and Sensei stay as they were: only what Genba keeps changed.
    expect(stage.engine.ctx.line(LINE)?.line?.may).toBe("merge");
    expect(record(stage.engine).pushed?.digest).toBe(stage.engine.ctx.line(LINE)?.compiled?.digest);
    // A pull request the line opens now is not offered for merging.
    const [next] = await out(stage, "pending", 2);
    expect(mergeNeeds(stage)).toEqual([]);
    expect(detail(stage, next.id).merge).toBeNull();
    expect(await refusal(allowMerge(stage.engine, next.id, {}))).toMatchObject({ code: "line_may_not_merge" });
  });

  it("A revert of an item on a line whose level is already lower: it is counted, and the step and its history do not move", async () => {
    const stage = await merging({ level: "opens" });
    const [item] = await mergedByHand(stage, 1);
    const before = level(stage.engine).history.length;
    stage.fake.merging.revertedOnGitHub(item.id, "done");
    await pass(stage, 5);
    expect(level(stage.engine)).toMatchObject({ now: "opens", lowered: null, reverts: 1 });
    expect(level(stage.engine).history).toHaveLength(before);
    expect(level(stage.engine).numbers).toMatchObject({ reverted: 1, in_a_row: 0 });
    expect(events(stage.engine, "revert.seen").map((event) => event.data)).toEqual([{ asked_here: false, lowered: false }]);
    expect(events(stage.engine, "level.lowered_by_revert")).toEqual([]);
    expect(record(stage.engine).held ?? null).toBeNull();
  });

  it("Two reverts on one line: both are counted, the first lowers the line, the second finds it lower", async () => {
    const stage = await merging();
    const [first, second] = await mergedByHand(stage, 1, 2);
    stage.fake.merging.revertedOnGitHub(first.id, "done");
    stage.fake.merging.revertedOnGitHub(second.id, "done");
    await pass(stage, 5);
    expect(level(stage.engine)).toMatchObject({ now: "opens", reverts: 2 });
    expect(level(stage.engine).history.filter((change) => change.by === "revert")).toHaveLength(1);
    expect(record(stage.engine).reverts?.map((one) => one.lowered).sort()).toEqual([false, true]);
    expect(events(stage.engine, "revert.seen")).toHaveLength(2);
    expect(events(stage.engine, "level.lowered_by_revert")).toHaveLength(1);
    expect(numbers(stage.engine.ctx, 30, null).pull_requests.reverted).toBe(2);
  });

  it("A level raised after a revert and the same revert read again: the line stays where the person put it", async () => {
    const stage = await merging();
    const { engine } = stage;
    const [item] = await mergedByHand(stage, 1);
    stage.fake.merging.revertedOnGitHub(item.id, "done");
    await pass(stage, 5);
    expect(level(engine).now).toBe("opens");
    expect(level(engine).steps.find((step) => step.id === "merge")).toMatchObject({ at: "above", can: "raise" });

    const plan = await planLevel(engine, LINE, "merge");
    const from = stage.fake.seen.length;
    expect((await changeLevel(engine, LINE, { to: "merge", digest: plan.digest })).sentence).toContain("This line now offers the merge.");
    // Nothing was sent to Sensei: the file said merge all along.
    expect(stage.fake.seen.slice(from).filter((call) => call.startsWith("POST ") || call.startsWith("PUT ") || call.startsWith("PATCH "))).toEqual([]);
    expect(level(engine)).toMatchObject({ now: "merge", lowered: null, reverts: 1 });
    expect(events(engine, "level.merge_set")[0].data).toEqual({ from: "opens", by: "person" });

    // The same revert is read again, every way Genba reads an item.
    await engine.watcher.read(item.id);
    await pass(stage, 600, 25);
    const again = engineFor(stage.fake, { dir: engine.ctx.dir, dataDir: engine.ctx.data.dir });
    await again.connect();
    for (let round = 0; round < 3; round++) await again.watcher.round();
    expect(level(engine)).toMatchObject({ now: "merge", lowered: null, reverts: 1 });
    expect(level(again).now).toBe("merge");
    expect(events(engine, "level.lowered_by_revert")).toHaveLength(1);
    expect(level(engine).history.map((change) => change.by).slice(0, 2)).toEqual(["person", "revert"]);

    // Turning the line on again does not lower it either, and another revert does.
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(level(engine).now).toBe("merge");
    const [other] = await mergedByHand(stage, 2);
    stage.fake.merging.revertedOnGitHub(other.id, "done");
    await pass(stage, 5);
    expect(level(engine)).toMatchObject({ now: "opens", reverts: 2 });
  });

  it("Genba closed while it happened and opened later: the first reading counts the revert once and lowers the line, and opening again changes nothing more", async () => {
    const stage = await merging();
    const { engine, fake } = stage;
    const item = await mergedHere(stage, 1);
    engine.watcher.stop();
    // Genba is closed. The change is taken back on GitHub, days go by.
    fake.merging.revertedOnGitHub(item.id, "done");
    fake.advance(3 * 24 * 3600);

    const opened = engineFor(fake, { dir: engine.ctx.dir, dataDir: engine.ctx.data.dir });
    await opened.connect();
    expect(level(opened).now).toBe("merge");
    await opened.watcher.round();
    expect(level(opened)).toMatchObject({ now: "opens", reverts: 1, lowered: { item: { ref: "#1" } } });
    expect(events(opened, "level.lowered_by_revert")).toHaveLength(1);

    const third = engineFor(fake, { dir: engine.ctx.dir, dataDir: engine.ctx.data.dir });
    await third.connect();
    for (let round = 0; round < 12; round++) await third.watcher.round();
    expect(level(third)).toMatchObject({ now: "opens", reverts: 1 });
    expect(record(third).levels?.filter((change) => change.by === "revert")).toHaveLength(1);
    expect(record(third).reverts).toHaveLength(1);
  });
});

describe("at size, and when Sensei fails", () => {
  it("A line with hundreds of items: Needs you is read in pages, sorted as before, and the bar counts the same number", async () => {
    const stage = await merging({ issues: 330 });
    const { fake, engine } = stage;
    fake.script(TRIAGE, { seconds: 1, usd: 0.01 });
    fake.script(BUILD, { seconds: 1, usd: 0.01 });
    for (let issue = 1; issue <= 300; issue++) {
      fake.label(REPO, issue, "genba");
      fake.advance(10);
      if (issue % 50 === 0) await engine.watcher.round();
    }
    await pass(stage, 120, 4);
    expect(engine.ctx.store.withOpenPull()).toHaveLength(300);

    const started = performance.now();
    const first = needsYouPage(stage, 50, 0);
    const took = performance.now() - started;
    expect(first).toMatchObject({ total: 300, next: "50", for_you: 300, for_others: 0 });
    expect(first.items).toHaveLength(50);
    expect(took).toBeLessThan(500);
    // The one that came out first is first, and the pages hold every item once.
    const ids = new Set<string>();
    let since = "";
    for (let cursor = 0; cursor < 300; cursor += 50) {
      for (const need of needsYouPage(stage, 50, cursor).items) {
        expect(need.kind).toBe("merge");
        expect((need.since ?? "") >= since).toBe(true);
        since = need.since ?? "";
        ids.add(need.id);
      }
    }
    expect(ids.size).toBe(300);
    expect(badge(stage)).toBe(300);

    // One allowed leaves the list and the count. A stopped line still comes before every merge.
    const one = first.items[0] as { item: { id: string } };
    fake.pull(engine.ctx.store.get(one.item.id)?.pr_url as string, null, "pending");
    await allowMerge(engine, one.item.id, {});
    expect(needsYouPage(stage, 1, 0).total).toBe(299);
    expect(badge(stage)).toBe(299);
  }, 120_000);

  it.each([
    ["answering 500", 500, { code: "sensei_fake_failure", status: 502 }],
    ["answering 503", 503, { code: "sensei_fake_failure", status: 502 }],
    ["not at all", 0, { code: "sensei_unreachable", status: 503 }],
  ])("Sensei answering 5xx or not at all (%s): the call is sent once, the page says so, and nothing is shown as allowed", async (_name, status, said) => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    if (status === 0) stage.fake.down = true;
    else stage.fake.failing = { times: 100, status, only: /\/(merge|revert)$/ };
    const from = stage.fake.seen.length;
    const refused = await refusal(allowMerge(stage.engine, item.id, {}));
    expect(refused).toMatchObject(said);
    expect(refused?.sentence).toMatch(/Genba does not know whether Sensei took it, so nothing is shown as allowed\. The item is read again\.$/);
    if (status !== 0) expect(mergeCalls(stage.fake, from)).toHaveLength(1);
    expect(detail(stage, item.id).merge).toMatchObject({ state: "none", allowed_by: null, can: { allow: true } });
    expect(events(stage.engine, "merge.allowed")).toEqual([]);
    expect(mergeNeeds(stage)).toHaveLength(1);

    stage.fake.down = false;
    stage.fake.failing = null;
    expect((await allowMerge(stage.engine, item.id, {})).merge).toMatchObject({ state: "waiting" });
  });

  it("Sensei answering 5xx or not at all, after it took the allowance: Genba says it does not know, and shows it once the item is read", async () => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    // Sensei takes it, and the answer is lost on the way back.
    const real = stage.fake.merging.allow.bind(stage.fake.merging);
    stage.fake.merging.allow = (id, body) => {
      real(id, body);
      stage.fake.failing = { times: 1, status: 502, only: /never/ };
      throw new Error("lost");
    };
    const refused = await refusal(allowMerge(stage.engine, item.id, {}));
    expect(refused?.status).toBeGreaterThanOrEqual(500);
    expect(detail(stage, item.id).merge).toMatchObject({ state: "none" });
    stage.fake.merging.allow = real;
    stage.fake.failing = null;
    await pass(stage, 5);
    expect(detail(stage, item.id).merge).toMatchObject({ state: "waiting", allowed_by: "Ana Lima" });
  });

  it("Sensei answering 5xx or not at all, when it says yes without saying what became of it: nothing is shown as allowed", async () => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    stage.fake.merging.allow = () => ({ status: 202, body: { pull_request: null, merge: { state: 7 } } }) as never;
    expect(await refusal(allowMerge(stage.engine, item.id, {}))).toEqual({
      code: "sensei_unclear",
      sentence: "Sensei answered, but did not say what became of it. Nothing is shown as allowed until Sensei says so. Look at the item again in a moment.",
      status: 502,
    });
    expect(detail(stage, item.id).merge).toMatchObject({ state: "none", allowed_by: null });
    expect(events(stage.engine, "merge.allowed")).toEqual([]);
  });

  it("Odd characters in GitHub's words: they are put on one line, cut, shown short with the rest one press away, and reach no usage event", async () => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    await allowMerge(stage.engine, item.id, {});
    const words = `Changes requested.\n<script>alert(1)</script>\u0000\u001b[31m \u202egnp.exe "quoted" 'single' & <b>bold</b> ${"long ".repeat(700)}`;
    stage.fake.merging.refuse(item.pr_url as string, words);
    await pass(stage, 5);
    const merge = detail(stage, item.id).merge!;
    expect(merge).toMatchObject({ state: "refused", word: "GitHub refused", sentence: "GitHub would not merge it.", can: { allow: true } });
    expect(merge.why).toHaveLength(160);
    expect(merge.why?.endsWith("...")).toBe(true);
    expect(merge.why_whole).toHaveLength(2000);
    // eslint-disable-next-line no-control-regex -- control characters are what must not be there
    expect(merge.why_whole).not.toMatch(/[\u0000-\u001f\u007f\u2028\u2029]/);
    // It is text, kept as text: the page shows it in a text node, never as markup.
    expect(merge.why).toContain("<script>alert(1)</script>");
    expect(mergeNeeds(stage)).toMatchObject([{ merge: { state: "refused" } }]);
    expect(mergeNeeds(stage)[0].sentence).toContain("GitHub refused it last time.");
    const told = JSON.stringify(stage.engine.ctx.telemetry.list(500, 0).items);
    for (const piece of ["script", "Changes requested", "gnp.exe", "quoted"]) expect(told).not.toContain(piece);
    expect(events(stage.engine, "merge.refused").map((event) => event.data)).toEqual([{ of: "change" }]);
    // A short reason is shown whole, with nothing more to read.
    const [short] = await out(stage, "pending", 2);
    await allowMerge(stage.engine, short.id, {});
    stage.fake.merging.refuse(short.pr_url as string, "A review asks for changes.");
    await pass(stage, 5);
    expect(detail(stage, short.id).merge).toMatchObject({ why: "A review asks for changes.", why_whole: null });
  });
});

function needsYouPage(stage: Stage, limit: number, cursor: number): { items: ReturnType<typeof needs>; total: number; next: string | null; for_you: number; for_others: number } {
  return {
    items: needs(stage, limit, cursor),
    ...(({ total, next, for_you, for_others }) => ({ total, next, for_you, for_others }))(needsOf(stage, limit, cursor)),
  };
}

import { needsYou } from "../src/floor/pages.js";
const needsOf = (stage: Stage, limit: number, cursor: number): ReturnType<typeof needsYou> => needsYou(stage.engine.ctx, limit, cursor);

describe("the pressure table and its tests", () => {
  const rows = DESIGN.slice(DESIGN.indexOf("## Pressure tests"))
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| What happens") && !line.startsWith("| ---"))
    .map((line) => line.split("|")[1].trim());
  const names = [...readFileSync(join(HERE, "merge-pressure.test.ts"), "utf8").matchAll(/^\s*(?:it|\]\)|\] as const\))\(\s*"([^"]+)"/gm)].map((hit) => hit[1]);

  it("has the twenty rows the piece was asked to hold against", () => {
    expect(rows).toHaveLength(20);
  });

  it.each(rows)("has a test whose name starts with the row's words: %s", (row) => {
    expect(names.filter((name) => name.startsWith(row)).length).toBeGreaterThanOrEqual(1);
  });

  it("says in the document what is not fully closed", () => {
    expect(DESIGN).toContain("**Not fully closed.**");
  });

  it("has no long dash and no exclamation mark in the document, and names no real Sensei", () => {
    expect(DESIGN.replace(/!\[/g, "[")).not.toMatch(/[\u2014\u2013!]/);
    expect(DESIGN).toContain("None of it\nhas run against a real Sensei");
  });

  it("says the same sentence for each refusal code as the product does", () => {
    for (const [code, sentence] of Object.entries(MERGE_REFUSALS)) expect(DESIGN, code).toContain(`| \`${code}\` | ${sentence} |`);
  });
});
