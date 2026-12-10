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
import { allowMerge, askRevert, lookAtMerge, LOOK_KEPT_MS, takeBackMerge } from "../src/actions/merge.js";
import { USER_ID } from "../src/fake/world.js";
import { floor } from "../src/floor/lines.js";
import { NAME_NOT_WRITTEN, NAME_WRITTEN } from "../src/floor/merges.js";
import { numbers } from "../src/floor/pages.js";
import { explain } from "../src/refusal.js";
import { MERGE_BECAUSE, MERGE_REFUSALS, refusalWords } from "../src/sensei/merge.js";
import { engineFor } from "./help.js";
import { badge, detail, mergeCalls, mergedByHand, mergedHere, mergeNeeds, merging, mergingFake, needs, out, refusal, REPO, textAt, waiting } from "./merging.js";
import { BUILD, events, level, LINE, pass, record, TRIAGE, type Stage } from "./stage3.js";
import { callsOf, closeAll, team } from "./teaming.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const DESIGN = readFileSync(join(HERE, "..", "docs", "merging.md"), "utf8");

afterEach(closeAll);

const ROUTES = (item: string): [string, string][] => [
  ["GET", `/api/items/${item}/merge`],
  ["POST", `/api/items/${item}/merge`],
  ["DELETE", `/api/items/${item}/merge`],
  ["POST", `/api/items/${item}/revert`],
  ["GET", `/api/lines/${LINE}/merge-level/plan`],
  ["POST", `/api/lines/${LINE}/merge-level`],
  ["POST", `/api/lines/${LINE}/merge-level/decline`],
];

describe("who may allow a merge", () => {
  it("A viewer presses through the API directly: each of the seven routes answers 403 with who can, Sensei is not called, and the page shows the state without the button", async () => {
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
    expect(detail(stage, item.id)).toMatchObject({ state: "out", merge: null, revert: null });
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
    const why = "Sensei does not merge into acme/app yet. Sensei says: An admin has not allowed merging into this repository. An admin allows it on Sensei's dashboard, under Runs, Connections.";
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
    ["merge_queue", (stage: Stage, _url: string) => stage.fake.merging.github(REPO, { queue: true })],
    ["github_did_not_answer", (stage: Stage, _url: string) => {
      stage.fake.merging.githubDown = true;
    }],
    ["merging_unavailable", (stage: Stage, _url: string) => {
      stage.fake.merging.unready = true;
    }],
    ["role_not_read", (stage: Stage, _url: string) => {
      stage.fake.merging.roleUnread = true;
    }],
  ] as const)("Each refusal code, when allowing (%s): the person reads its own sentence under its own code, and nothing is shown as allowed", async (code, set) => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    set(stage, item.pr_url as string);
    // Sensei's 403 and 409 are 409 here, and what it answers 502 or 503 is 502: it or GitHub did not get to it.
    const status = ["github_did_not_answer", "merging_unavailable", "role_not_read"].includes(code) ? 502 : 409;
    expect(await refusal(allowMerge(stage.engine, item.id, {}))).toEqual({ code, sentence: MERGE_REFUSALS[code], status });
    expect(stage.engine.ctx.store.get(item.id)?.merge).toBeNull();
    expect(events(stage.engine, "merge.allowed")).toEqual([]);
    // The sentence tells a person what to do, and is not Sensei's raw message.
    expect(MERGE_REFUSALS[code]).toMatch(/\.$/);
    expect(MERGE_REFUSALS[code].length).toBeGreaterThan(30);
  });

  it("Each refusal code, the rest (no_pull_request, not_waiting, not_merged, already_reverted, invalid_sha): each its own sentence", async () => {
    const stage = await merging();
    const [open] = await out(stage, "pending", 1);
    expect(await refusal(takeBackMerge(stage.engine, open.id))).toEqual({ code: "not_waiting", sentence: "This merge is not waiting any more, so there is nothing to take back.", status: 409 });
    expect(await refusal(askRevert(stage.engine, open.id))).toEqual({ code: "not_merged", sentence: "This change is not merged, so there is nothing to revert.", status: 409 });
    // For the pull request that reverts a change the same code says what to do there.
    expect(await refusal(allowMerge(stage.engine, open.id, { of: "revert" }))).toEqual({
      code: "no_pull_request",
      sentence: "No pull request that reverts this change is open any more. Revert the change again from its issue's page.",
      status: 409,
    });
    const [merged] = await mergedByHand(stage, 2);
    stage.fake.merging.revertedOnGitHub(merged.id, "done");
    expect(await refusal(askRevert(stage.engine, merged.id))).toEqual({ code: "already_reverted", sentence: "This change was reverted already.", status: 409 });
    // A commit Sensei cannot read: Genba refuses what is no commit itself, and has a sentence should Sensei still say so.
    expect(await refusal(allowMerge(stage.engine, open.id, { sha: "abc1234" }))).toEqual({ code: "bad_request", sentence: "Say sha as the commit the page showed, in full, or leave it out.", status: 400 });
    expect(MERGE_REFUSALS.invalid_sha).toBe("Sensei could not read the commit Genba sent, so nothing was allowed. Look at the issue's page again, then allow the merge.");
    // Nineteen codes, nineteen different sentences.
    expect(Object.keys(MERGE_REFUSALS)).toHaveLength(19);
    expect(new Set(Object.values(MERGE_REFUSALS)).size).toBe(19);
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
      because: "head_moved",
      sentence: "The pull request got a new commit, so the allowance ended. Look at the new commit, then allow the merge again.",
      why: null,
      can: { allow: true, take_back: false },
    });
    expect(mergeNeeds(stage)).toMatchObject([{ id: `merge:${item.id}`, merge: { state: "lapsed", because: "head_moved" } }]);
    expect(mergeNeeds(stage)[0].sentence).toBe(`Pull request #${item.pull?.number} was opened for #1. It waits for a person to allow its merge. It got a new commit after it was last allowed.`);
    expect(badge(stage)).toBe(1);
    expect(events(stage.engine, "merge.lapsed").map((event) => event.data)).toEqual([{ of: "change", because: "head_moved" }]);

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
    expect(detail(stage, item.id).merge).toMatchObject({
      state: "lapsed",
      because: "expired",
      sentence: "The allowance ended after 24 hours without a merge. It is asked again.",
      why: null,
      can: { allow: true },
    });
    expect(events(stage.engine, "merge.lapsed").map((event) => event.data)).toEqual([{ of: "change", because: "expired" }]);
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
    expect(mergeNeeds(stage)).toMatchObject([{ merge: { state: "taken_back", because: null, why: null, sentence: "You allowed the merge, and the allowance was taken back before GitHub merged it." } }]);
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

describe("reverting a change", () => {
  it("A revert asked twice: Sensei answers the second with the pull request that is open, and Needs you holds one card", async () => {
    const stage = await merging();
    const item = await mergedHere(stage, 1);
    expect(detail(stage, item.id).revert).toMatchObject({ state: "none", word: "Stands", can: { ask: true } });
    const first = await askRevert(stage.engine, item.id);
    const number = first.revert?.pull?.number;
    expect(first.sentence).toBe(`Pull request #${number} reverts this change. It waits in Needs you for a person to allow its merge.`);
    const second = await askRevert(stage.engine, item.id);
    expect(second.sentence).toBe(`Pull request #${number} that reverts this change is open already. It waits in Needs you for a person to allow its merge.`);
    expect(second.revert?.pull).toEqual(first.revert?.pull);
    expect([...stage.fake.world.pulls.values()].filter((pull) => pull.reverts !== null)).toHaveLength(1);
    expect(events(stage.engine, "revert.asked").map((event) => event.data)).toEqual([{ already: true }, { already: false }]);

    expect(mergeNeeds(stage)).toMatchObject([{ id: `revert:${item.id}`, merge: { of: "revert", state: "none", can: { allow: true }, pull: { number, checks_words: "Its checks show on GitHub." } } }]);
    expect(mergeNeeds(stage)[0].sentence).toBe(`Pull request #${number} reverts #1. It waits for a person to allow its merge.`);
    expect(detail(stage, item.id).revert).toMatchObject({ state: "proposed", word: "Revert open", sentence: `Pull request #${number} would revert this change. Ana Lima asked for it through Sensei.` });
    expect(badge(stage)).toBe(1);

    // It is merged the same way: a person allows it, GitHub merges it.
    const allowed = await allowMerge(stage.engine, item.id, { of: "revert" });
    expect(allowed.revert?.merge).toMatchObject({ of: "revert", state: "waiting" });
    expect(mergeNeeds(stage)).toEqual([]);
    await pass(stage, 120);
    expect(detail(stage, item.id).revert).toMatchObject({ state: "done", word: "Reverted", sentence: "This change was reverted. Ana Lima asked for it through Sensei." });
    expect(detail(stage, item.id).pull_request).toMatchObject({ state: "merged" });
  });

  it("A revert seen that Genba did not ask for: it is counted and lowers the line exactly as one asked here", async () => {
    const stage = await merging();
    const [item] = await mergedByHand(stage, 1);
    const from = stage.fake.seen.length;
    stage.fake.merging.revertedOnGitHub(item.id, "done");
    await pass(stage, 5);
    expect(mergeCalls(stage.fake, from)).toEqual([]);
    expect(detail(stage, item.id).revert).toMatchObject({ state: "done", sentence: "This change was reverted.", asked_by: null });
    expect(level(stage.engine)).toMatchObject({
      now: "opens",
      reverts: 1,
      lowered: {
        sentence: "The change of #1 was reverted, so Genba lowered this line. It opens a pull request, and its merges are no longer offered.",
        who: "You can raise it again.",
        item: { id: item.id, ref: "#1" },
      },
    });
    expect(level(stage.engine).history[0]).toMatchObject({ from: "merge", to: "opens", by: "revert", sentence: "The change of #1 was reverted, so Genba lowered the line. The line now opens a pull request." });
    expect(events(stage.engine, "revert.seen").map((event) => event.data)).toEqual([{ asked_here: false, lowered: true }]);
    expect(events(stage.engine, "level.lowered_by_revert").map((event) => event.data)).toEqual([{ from: "merge", to: "opens" }]);
    expect(numbers(stage.engine.ctx, 30, null).pull_requests).toMatchObject({ merged: 1, reverted: 1 });
    expect(numbers(stage.engine.ctx, 30, null).pull_requests.sentence).toContain("1 merged change was reverted.");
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
    // Genba is closed. The change is reverted on GitHub, days go by.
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

/** The times Sensei was asked what a merge would allow, since `from`. */
const looks = (stage: Stage, from = 0): string[] => stage.fake.seen.slice(from).filter((call) => /^GET \/v1\/runs\/[^/]+\/merge$/.test(call));
const settled = (): Promise<void> => new Promise((done) => setImmediate(done));

describe("why an allowance ended", () => {
  const you = "You allowed the merge and are no longer able to, so the allowance ended. An admin or a developer allows it again.";
  it.each([
    ["expired", (stage: Stage, _url: string) => stage.fake.advance(24 * 3600 + 60), "The allowance ended after 24 hours without a merge. It is asked again.", " The last allowance ended after 24 hours."],
    [
      "head_moved",
      (stage: Stage, url: string) => {
        stage.fake.merging.push(url);
      },
      "The pull request got a new commit, so the allowance ended. Look at the new commit, then allow the merge again.",
      " It got a new commit after it was last allowed.",
    ],
    [
      "sensei_pushed",
      (stage: Stage, url: string) => {
        stage.fake.merging.push(url, "sensei");
      },
      "Sensei pushed a new commit, so the allowance ended. Look at the new commit, then allow the merge again.",
      " Sensei pushed a new commit after it was last allowed.",
    ],
    ["closed", (stage: Stage, url: string) => {
      stage.fake.pull(url, null, "closed");
    }, "The pull request was closed without merging, so the allowance ended.", null],
    [
      "base_changed",
      (stage: Stage, url: string) => {
        stage.fake.merging.rebase(url, "release");
      },
      "The branch it goes into was changed, so the allowance ended. Look at where it goes now, then allow the merge again.",
      " The branch it goes into changed after it was last allowed.",
    ],
    [
      "repository",
      (stage: Stage, _url: string) => stage.fake.merging.switch(REPO, false),
      "An admin switched merging off for this repository, or it was disconnected, so the allowance ended. An admin switches it on in Sensei, under Runs, Connections.",
      " Merging into its repository was switched off after it was last allowed.",
    ],
    [
      "person",
      (stage: Stage, _url: string) => {
        stage.fake.world.people.find((one) => one.id === USER_ID)!.role = "viewer";
      },
      you,
      " The person who last allowed it is no longer able to.",
    ],
    ["github", (stage: Stage, url: string) => {
      stage.fake.merging.refuse(url, "A required review is missing.");
    }, "GitHub would not merge it.", " GitHub refused it last time."],
  ] as const)("Each reason an allowance ended (%s): the person reads the sentence of that code, with what to do, and the usage event carries the code", async (because, happen, sentence, last) => {
    const stage = await merging();
    const item = await waiting(stage, 1);
    happen(stage, item.pr_url as string);
    await pass(stage, 5);
    await settled();
    const merge = detail(stage, item.id).merge!;
    expect(merge).toMatchObject({ state: because === "github" ? "refused" : "lapsed", because, sentence, can: { take_back: false } });
    // Genba's sentence says it. Other people's words go beside it only where they say more: GitHub's, when it refused.
    expect(merge.why).toBe(because === "github" ? "A required review is missing." : null);
    if (last === null) {
      // A closed pull request asks nothing of anybody.
      expect(merge.can.allow).toBe(false);
      expect(mergeNeeds(stage)).toEqual([]);
    } else {
      expect(mergeNeeds(stage)).toMatchObject([{ id: `merge:${item.id}`, merge: { because } }]);
      expect(mergeNeeds(stage)[0].sentence).toBe(`Pull request #${item.pull?.number} was opened for #1. It waits for a person to allow its merge.${last}`);
    }
    if (because === "github") expect(events(stage.engine, "merge.refused").map((event) => event.data)).toEqual([{ of: "change" }]);
    else expect(events(stage.engine, "merge.lapsed").map((event) => event.data)).toEqual([{ of: "change", because }]);
    // The repository's switch is read again, so the card says why none can be allowed now, and has no button.
    if (because === "repository") {
      expect(merge.can.allow).toBe(false);
      expect(merge.not_possible).toContain("Sensei does not merge into acme/app yet.");
      expect(badge(stage)).toBe(0);
    }
  });

  it("Each reason an allowance ended, for someone else: the person who allowed it is named, and one who was removed too", async () => {
    const stage = await team({ use: mergingFake({}, 12), line: textAt("merge") });
    const { genba, fake, ana, dara } = stage;
    const [item] = await out(stage, "pending", 1);
    const developer = await genba.signIn(dara);
    const admin = await genba.signIn(ana);
    expect((await developer.api("POST", `/api/items/${item.id}/merge`, {})).status).toBe(200);
    fake.removePerson(dara);
    await pass(stage, 5);
    expect((await admin.api("GET", `/api/items/${item.id}`)).json.merge).toMatchObject({
      state: "lapsed",
      because: "person",
      sentence: "Dara Okafor allowed the merge and is no longer able to, so the allowance ended. It is asked again.",
      can: { allow: true },
    });
  });

  it("Each reason an allowance ended has a row here, so a code Sensei adds fails until it has a sentence", () => {
    expect([...MERGE_BECAUSE].sort()).toEqual(["base_changed", "closed", "expired", "github", "head_moved", "person", "repository", "sensei_pushed"]);
  });

  it("A Sensei that sends no reason: a lapsed or refused merge gets one plain sentence, with Sensei's words beside it", async () => {
    const stage = await merging({ fake: { parts: { merge_because: false } } });
    const [lapsed, refused] = [await waiting(stage, 1), await waiting(stage, 2)];
    stage.fake.merging.push(lapsed.pr_url as string);
    stage.fake.merging.refuse(refused.pr_url as string, "A required review is missing.");
    await pass(stage, 5);
    expect(detail(stage, lapsed.id).merge).toMatchObject({ state: "lapsed", because: null, sentence: "The allowance ended before GitHub merged it. It is asked again.", can: { allow: true } });
    expect(detail(stage, lapsed.id).merge?.why).toMatch(/^The pull request's head moved to /);
    expect(detail(stage, refused.id).merge).toMatchObject({ state: "refused", because: null, sentence: "GitHub would not merge it.", why: "A required review is missing." });
    const said = Object.fromEntries(mergeNeeds(stage).map((need) => [need.item.id, need.sentence]));
    expect(said[lapsed.id]).toMatch(/ The last allowance ended\.$/);
    expect(said[refused.id]).toMatch(/ GitHub refused it last time\.$/);
    expect(events(stage.engine, "merge.lapsed").map((event) => event.data)).toEqual([{ of: "change", because: "not_said" }]);
  });

  it("Sensei changes its words: the sentence is the same, since Genba reads the code and never the words", async () => {
    const stage = await merging();
    stage.fake.merging.whyAs = "Le délai de 24 heures est passé; the head moved, was closed, expired and was disconnected.";
    const [first, second] = [await waiting(stage, 1), await waiting(stage, 2)];
    stage.fake.merging.push(first.pr_url as string, "sensei");
    stage.fake.advance(24 * 3600 + 60);
    await pass(stage, 5);
    expect(detail(stage, first.id).merge).toMatchObject({ because: "sensei_pushed", sentence: expect.stringMatching(/^Sensei pushed a new commit/), why: null });
    expect(detail(stage, second.id).merge).toMatchObject({ because: "expired", sentence: expect.stringMatching(/^The allowance ended after 24 hours/), why: null });
    // The words are kept as they came, and shown nowhere a code says it.
    expect(stage.engine.ctx.store.get(first.id)?.merge?.why).toBe(stage.fake.merging.whyAs);
    expect(events(stage.engine, "merge.lapsed").map((event) => event.data.because).sort()).toEqual(["expired", "sensei_pushed"]);
  });
});

describe("the read before allowing", () => {
  it("The card is opened: Sensei is asked once what allowing would allow, the card says the commit, where it goes, that it is a draft and that it can be allowed, and no list asks", async () => {
    const stage = await merging();
    const { engine, fake } = stage;
    const [item] = await out(stage, "passed", 1, 2, 3);
    const pull = fake.world.pulls.get(item.pr_url as string)!;
    pull.draft = true;
    const from = fake.seen.length;
    // Every list and every reading Genba does by itself: none asks.
    needs(stage);
    badge(stage);
    floor(engine.ctx, { limit: 10, cursor: 0 });
    detail(stage, item.id);
    await pass(stage, 900, 15);
    expect(looks(stage, from)).toEqual([]);
    // Until it was read, the card names no commit and no branch it goes into.
    expect(detail(stage, item.id).merge).toMatchObject({ commit: null, now: null, pull: { base: null, draft: null }, can: { allow: true } });

    const looked = await lookAtMerge(engine, item.id, undefined);
    const short = pull.head.slice(0, 7);
    expect(looked.merge).toMatchObject({
      state: "none",
      commit: short,
      pull: { base: "main", draft: true },
      now: { can: "yes", code: null, why: null, sha: pull.head, method: "squash" },
      will: ["Its checks pass, so GitHub can merge it at once.", "It is a draft. Sensei marks it ready for review.", `The allowance is for commit ${short} and ends in 24 hours.`, NAME_WRITTEN],
      can: { allow: true },
    });
    expect(looks(stage, from)).toEqual([`GET /v1/runs/${item.id}/merge`]);
    // The same card asked again within a moment is answered from what was read. Later it is read again.
    fake.advance(LOOK_KEPT_MS / 1000 - 5);
    await lookAtMerge(engine, item.id, undefined);
    expect(looks(stage, from)).toHaveLength(1);
    fake.advance(10);
    await lookAtMerge(engine, item.id, undefined);
    expect(looks(stage, from)).toHaveLength(2);
    // Reading wrote nothing: no allowance, still a draft, no usage event.
    expect(pull).toMatchObject({ allowance: null, draft: true, state: "open" });
    expect(events(engine, "merge.allowed")).toEqual([]);

    // Where this person could not allow it anyway, Sensei is not asked: a merge that waits, and a repository not switched on.
    const waits = await waiting(stage, 4);
    const before = fake.seen.length;
    expect((await lookAtMerge(engine, waits.id, undefined)).merge).toMatchObject({ state: "waiting", now: null });
    fake.merging.switch(REPO, false);
    await engine.watcher.readRepos();
    expect((await lookAtMerge(engine, item.id, undefined)).merge).toMatchObject({ now: null, can: { allow: false } });
    expect(looks(stage, before)).toEqual([]);
    expect(await refusal(lookAtMerge(engine, item.id, "everything"))).toEqual({ code: "bad_request", sentence: "Say of=change or of=revert, or leave it out.", status: 400 });
    expect(await refusal(lookAtMerge(engine, "no-such-item", undefined))).toMatchObject({ code: "not_found", status: 404 });
  });

  it("The card is opened, of a revert: the pull request that reverts the change is read the same way, with of=revert", async () => {
    const stage = await merging();
    const item = await mergedHere(stage, 1);
    expect((await lookAtMerge(stage.engine, item.id, "revert")).merge).toBeNull();
    const asked = await askRevert(stage.engine, item.id);
    const from = stage.fake.seen.length;
    const looked = await lookAtMerge(stage.engine, item.id, "revert");
    const pull = stage.fake.world.pulls.get(asked.revert?.pull?.url as string)!;
    expect(looked.merge).toMatchObject({ of: "revert", commit: pull.head.slice(0, 7), pull: { base: "main", draft: false, number: pull.number }, now: { can: "yes", sha: pull.head }, can: { allow: true } });
    expect(looked.merge?.will[0]).toBe("GitHub merges the pull request that reverts the change once its checks pass.");
    expect(looks(stage, from)).toHaveLength(1);
    expect((await allowMerge(stage.engine, item.id, { of: "revert", sha: pull.head })).revert?.merge).toMatchObject({ of: "revert", state: "waiting", commit: pull.head.slice(0, 7) });
  });

  it.each([
    ["conflicts", (stage: Stage, url: string) => stage.fake.merging.conflicts(url)],
    ["branch_has_no_rules", (stage: Stage, _url: string) => stage.fake.merging.github(REPO, { rules: false })],
    ["merge_queue", (stage: Stage, _url: string) => stage.fake.merging.github(REPO, { queue: true })],
    ["not_open", (stage: Stage, url: string) => stage.fake.pull(url, null, "closed")],
    ["repository_does_not_allow_merging", (stage: Stage, _url: string) => stage.fake.merging.switch(REPO, false)],
    ["connection_cannot_merge", (stage: Stage, _url: string) => {
      stage.fake.world.repos.find((one) => one.url.endsWith(REPO))!.connection = "token";
    }],
    ["role_cannot_merge", (stage: Stage, _url: string) => {
      stage.fake.world.people.find((one) => one.id === USER_ID)!.role = "viewer";
    }],
    ["key_cannot_merge", (stage: Stage, _url: string) => {
      stage.fake.world.keyMaker = null;
    }],
  ] as const)("The pull request cannot be allowed right now (%s): the card says so with the reason and has no button, without a press", async (code, set) => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    set(stage, item.pr_url as string);
    const from = stage.fake.seen.length;
    const looked = await lookAtMerge(stage.engine, item.id, undefined);
    expect(looked.merge).toMatchObject({ now: { can: "no", code, why: refusalWords(code, "look"), sha: null }, commit: null, will: [], can: { allow: false } });
    // The reason is a sentence for someone who has not pressed anything: it does not say "again".
    expect(looked.merge?.now?.why).not.toMatch(/allow the merge again|nothing was allowed/);
    // Nothing was asked to be allowed, and nothing is.
    expect(stage.fake.seen.slice(from).filter((call) => call.startsWith("POST "))).toEqual([]);
    expect(stage.fake.world.pulls.get(item.pr_url as string)?.allowance).toBeNull();
    expect(events(stage.engine, "merge.allowed")).toEqual([]);
  });

  it("The pull request cannot be allowed right now, and only the press can tell (auto_merge_is_off): GitHub says it when Sensei asks, so the read says yes and the press is refused in a sentence", async () => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    stage.fake.merging.github(REPO, { auto_merge: false });
    const looked = await lookAtMerge(stage.engine, item.id, undefined);
    expect(looked.merge).toMatchObject({ now: { can: "yes" }, can: { allow: true } });
    expect(await refusal(allowMerge(stage.engine, item.id, { sha: looked.merge?.now?.sha as string }))).toEqual({
      code: "auto_merge_is_off",
      sentence: "The repository does not allow auto-merge on GitHub. Turn on \"Allow auto-merge\" in its settings on GitHub, then allow the merge again.",
      status: 409,
    });
    expect(stage.fake.world.pulls.get(item.pr_url as string)?.allowance).toBeNull();
  });

  it.each([
    ["GitHub does not answer Sensei", (stage: Stage) => {
      stage.fake.merging.githubDown = true;
    }, "github_did_not_answer", "GitHub did not answer Sensei, so Genba could not read the pull request. Try again in a moment."],
    ["merging is not ready on Sensei", (stage: Stage) => {
      stage.fake.merging.unready = true;
    }, "merging_unavailable", "Merging is not ready on this Sensei yet, so Genba could not read the pull request. Try again in a moment."],
    ["Sensei cannot read the key's person", (stage: Stage) => {
      stage.fake.merging.roleUnread = true;
    }, "role_not_read", "Sensei could not read who your key belongs to, so Genba could not read the pull request. Try again in a moment."],
    [
      "Sensei answers 500",
      (stage: Stage) => {
        stage.fake.failing = { times: 100, status: 500, only: /\/merge$/ };
      },
      "sensei_fake_failure",
      "Genba could not read the pull request from Sensei just now, so it shows what it last knew and allows nothing from here. Read it again in a moment.",
    ],
    [
      "Sensei does not answer at all",
      (stage: Stage) => {
        stage.fake.down = true;
      },
      "sensei_unreachable",
      "Genba could not read the pull request from Sensei just now, so it shows what it last knew and allows nothing from here. Read it again in a moment.",
    ],
  ] as const)("Sensei or GitHub does not answer the read (%s): the card says it was not read, allows nothing from there, and reads again when asked", async (_name, set, code, why) => {
    const stage = await merging();
    const [item] = await out(stage, "pending", 1);
    set(stage);
    const looked = await lookAtMerge(stage.engine, item.id, undefined);
    expect(looked.merge).toMatchObject({ state: "none", now: { can: "not_read", code, why, sha: null }, commit: null, can: { allow: false } });
    // It is not kept: the next reading asks Sensei again.
    stage.fake.merging.githubDown = stage.fake.merging.unready = stage.fake.merging.roleUnread = stage.fake.down = false;
    stage.fake.failing = null;
    expect((await lookAtMerge(stage.engine, item.id, undefined)).merge).toMatchObject({ now: { can: "yes" }, can: { allow: true } });
  });

  it("The head moves between the look and the press: Genba sends the commit it showed, Sensei allows nothing, the person reads why, and the card reads again", async () => {
    const stage = await team({ use: mergingFake({}, 12), line: textAt("merge") });
    const { genba, fake, dara } = stage;
    const [item] = await out(stage, "pending", 1);
    const person = await genba.signIn(dara);
    const shown = (await person.api("GET", `/api/items/${item.id}/merge`)).json.merge;
    const pull = fake.world.pulls.get(item.pr_url as string)!;
    expect(shown).toMatchObject({ commit: pull.head.slice(0, 7), now: { can: "yes", sha: pull.head } });
    // The read went out with her own key, never the server's.
    expect(callsOf(fake, dara).filter((call) => call === `GET /v1/runs/${item.id}/merge`)).toHaveLength(1);
    expect(callsOf(fake, null).filter((call) => /\/merge$/.test(call))).toEqual([]);

    fake.merging.push(item.pr_url as string);
    const pressed = await person.api("POST", `/api/items/${item.id}/merge`, { sha: shown.now.sha });
    expect(pressed.status).toBe(409);
    expect(pressed.json).toEqual({ error: { code: "head_moved", sentence: "The pull request got a new commit since you looked at it, so nothing was allowed. Look at the new commit, then allow the merge." } });
    expect(pull.allowance).toBeNull();
    expect(events(stage.engine, "merge.allowed")).toEqual([]);

    // What was read is forgotten with the refusal: the card reads again at once, and says the new commit.
    const again = (await person.api("GET", `/api/items/${item.id}/merge`)).json.merge;
    expect(again.now.sha).toBe(pull.head);
    expect(again.now.sha).not.toBe(shown.now.sha);
    expect(callsOf(fake, dara).filter((call) => call === `GET /v1/runs/${item.id}/merge`)).toHaveLength(2);
    const allowed = await person.api("POST", `/api/items/${item.id}/merge`, { sha: again.now.sha });
    expect(allowed.json.merge).toMatchObject({ state: "waiting", commit: pull.head.slice(0, 7) });
    expect(pull.allowance?.sha).toBe(pull.head);
    // What is no commit is refused here, before Sensei is asked.
    expect((await person.api("POST", `/api/items/${item.id}/merge`, { sha: "main" })).json.error.code).toBe("bad_request");
  });
});

describe("what GitHub does when asked", () => {
  it("GitHub merges at once: the branch's rules were met, so the answer says merged and the page shows it merged, not waiting", async () => {
    const stage = await merging();
    const [item] = await out(stage, "passed", 1);
    const done = await allowMerge(stage.engine, item.id, {});
    expect(done).toMatchObject({
      sentence: "GitHub merged it at once: the branch's rules were met.",
      merge: { state: "merged", word: "Merged", sentence: "GitHub merged it. You allowed it.", allowed_by: "Ana Lima", can: { allow: false, take_back: false } },
    });
    // Sensei's answer carries the pull request as it last read it, still open. Genba goes by the allowance.
    expect(stage.engine.ctx.store.get(item.id)?.merge?.state).toBe("merged");
    expect(mergeNeeds(stage)).toEqual([]);
    expect(badge(stage)).toBe(0);
    expect(events(stage.engine, "merge.merged").map((event) => event.data)).toEqual([{ of: "change", waited_s: 0 }]);
    expect(await refusal(takeBackMerge(stage.engine, item.id))).toMatchObject({ code: "not_waiting" });
    // The next reading says the same, and counts it once.
    await pass(stage, 5);
    expect(detail(stage, item.id)).toMatchObject({ pull_request: { state: "merged" }, merge: { state: "merged" }, revert: { state: "none", can: { ask: true } } });
    expect(events(stage.engine, "merge.merged")).toHaveLength(1);
  });

  it("GitHub merges at once, a revert: the change is reverted with the same press", async () => {
    const stage = await merging();
    const item = await mergedHere(stage, 1);
    await askRevert(stage.engine, item.id);
    await pass(stage, 90);
    const done = await allowMerge(stage.engine, item.id, { of: "revert" });
    expect(done.sentence).toBe("GitHub merged it at once: the branch's rules were met. The change is reverted.");
    await pass(stage, 5);
    expect(detail(stage, item.id).revert).toMatchObject({ state: "done", word: "Reverted" });
    expect(level(stage.engine).now).toBe("opens");
  });

  it("GitHub refuses when asked: a 202 that says refused is shown as refused with GitHub's words, and never as allowed", async () => {
    const stage = await merging();
    const [item] = await out(stage, "passed", 1);
    stage.fake.merging.github(REPO, { refuses: "Review required: at least 1 approving review is needed." });
    const done = await allowMerge(stage.engine, item.id, {});
    expect(done).toMatchObject({
      ok: true,
      sentence: "GitHub would not merge it, so nothing is allowed. What it said is on the card.",
      merge: {
        state: "refused",
        word: "GitHub refused",
        because: "github",
        sentence: "GitHub would not merge it.",
        why: "Review required: at least 1 approving review is needed.",
        ends_at: null,
        can: { allow: true, take_back: false },
      },
    });
    expect(stage.fake.world.pulls.get(item.pr_url as string)).toMatchObject({ state: "open" });
    expect(mergeNeeds(stage)).toMatchObject([{ id: `merge:${item.id}`, dots: expect.arrayContaining(["stopped"]), merge: { state: "refused" } }]);
    expect(mergeNeeds(stage)[0].sentence).toMatch(/ GitHub refused it last time\.$/);
    expect(badge(stage)).toBe(1);
    expect(events(stage.engine, "merge.refused").map((event) => event.data)).toEqual([{ of: "change" }]);
    expect(events(stage.engine, "merge.merged")).toEqual([]);
    // The reading that follows does not count it again.
    await pass(stage, 5);
    expect(events(stage.engine, "merge.refused")).toHaveLength(1);
  });

  it("A repository that merges by rebase: Genba asks for a way the repository allows, and does not say the name is written in a merge commit", async () => {
    const stage = await merging();
    const { engine, fake } = stage;
    const [rebased, merged, squashed, blind] = await out(stage, "passed", 1, 2, 3, 4);
    const sent: unknown[] = [];
    const real = fake.merging.allow.bind(fake.merging);
    fake.merging.allow = (id, body) => {
      sent.push(body);
      return real(id, body);
    };
    const press = async (id: string): Promise<{ will: string[]; method: string | null }> => {
      const looked = (await lookAtMerge(engine, id, undefined)).merge!;
      await allowMerge(engine, id, { sha: looked.now?.sha as string });
      return { will: looked.will, method: looked.now?.method ?? null };
    };

    fake.merging.github(REPO, { methods: ["rebase"] });
    const first = await press(rebased.id);
    expect(first.method).toBe("rebase");
    expect(first.will.at(-1)).toBe(NAME_NOT_WRITTEN);
    expect(first.will).not.toContain(NAME_WRITTEN);
    expect(sent.at(-1)).toMatchObject({ method: "rebase" });
    // No merge commit, so nothing in the repository carries the name. Sensei still keeps who allowed it.
    expect(fake.world.pulls.get(rebased.pr_url as string)).toMatchObject({ state: "merged", message: null });
    expect(detail(stage, rebased.id).merge).toMatchObject({ state: "merged", allowed_by: "Ana Lima" });

    fake.merging.github(REPO, { methods: ["merge", "rebase"] });
    const second = await press(merged.id);
    expect([second.method, second.will.at(-1)]).toEqual(["merge", NAME_WRITTEN]);
    expect(sent.at(-1)).toMatchObject({ method: "merge" });
    expect(fake.world.pulls.get(merged.pr_url as string)?.message).toBe("Allowed by Ana Lima through Sensei");

    // Where the repository squashes, Genba sends no method, and Sensei squashes.
    fake.merging.github(REPO, { methods: ["squash", "merge", "rebase"] });
    const third = await press(squashed.id);
    expect([third.method, third.will.at(-1)]).toEqual(["squash", NAME_WRITTEN]);
    expect(sent.at(-1)).not.toHaveProperty("method");
    expect(fake.world.pulls.get(squashed.pr_url as string)?.allowance?.method).toBe("squash");

    // Pressed without the read (through the API, with no commit): no method goes, and GitHub's refusal is shown as one.
    fake.merging.github(REPO, { methods: ["rebase"] });
    const fourth = await allowMerge(engine, blind.id, {});
    expect(sent.at(-1)).toEqual({});
    expect(fourth.merge).toMatchObject({ state: "refused", why: "Squash merges are not allowed on this repository." });
  });
});

describe("when GitHub does not do what was asked", () => {
  it("Taking back or reverting while GitHub does not answer: the person reads what is known, the allowance still waits, and no revert is shown", async () => {
    const stage = await merging();
    const item = await waiting(stage, 1);
    const [merged] = await mergedByHand(stage, 2);
    stage.fake.merging.githubDown = true;
    expect(await refusal(takeBackMerge(stage.engine, item.id))).toEqual({
      code: "github_did_not_answer",
      sentence: "GitHub did not answer Sensei, so the allowance still waits. Try again in a moment.",
      status: 502,
    });
    expect(detail(stage, item.id).merge).toMatchObject({ state: "waiting", can: { take_back: true } });
    expect(events(stage.engine, "merge.taken_back")).toEqual([]);

    expect(await refusal(askRevert(stage.engine, merged.id))).toEqual({
      code: "github_did_not_answer",
      sentence: "GitHub did not answer Sensei, so Genba does not know whether the pull request that reverts the change was opened. If it was, it shows here within a few minutes.",
      status: 502,
    });
    expect(detail(stage, merged.id).revert).toMatchObject({ state: "none", can: { ask: true } });
    expect(events(stage.engine, "revert.asked")).toEqual([]);

    // The same two when merging is not ready on Sensei, and when it cannot read the key's person: nothing was done.
    stage.fake.merging.githubDown = false;
    stage.fake.merging.unready = true;
    expect(await refusal(takeBackMerge(stage.engine, item.id))).toEqual({ code: "merging_unavailable", sentence: "Merging is not ready on this Sensei yet, so nothing was done. Try again in a moment.", status: 502 });
    stage.fake.merging.unready = false;
    stage.fake.merging.roleUnread = true;
    expect(await refusal(askRevert(stage.engine, merged.id))).toEqual({ code: "role_not_read", sentence: "Sensei could not read who your key belongs to, so nothing was done. Try again in a moment.", status: 502 });
    stage.fake.merging.roleUnread = false;
    expect((await takeBackMerge(stage.engine, item.id)).merge).toMatchObject({ state: "taken_back" });
  });

  it("GitHub will not open the revert: the person reads that it did not, with what Sensei said beside it, and nothing is shown as reverted", async () => {
    const stage = await team({ use: mergingFake({}, 12), line: textAt("merge") });
    const { genba, fake, ana } = stage;
    const [item] = await mergedByHand(stage, 1);
    const admin = await genba.signIn(ana);
    fake.merging.github(REPO, { no_revert: "The merge commit could not be reverted cleanly." });
    const answer = await admin.api("POST", `/api/items/${item.id}/revert`, {});
    expect(answer.status).toBe(409);
    expect(answer.json).toEqual({
      error: {
        code: "revert_refused",
        sentence: "GitHub would not open the pull request that reverts this change. Revert it on GitHub instead.",
        said: "GitHub would not open the pull request that reverts it: The merge commit could not be reverted cleanly.",
      },
    });
    expect((await admin.api("GET", `/api/items/${item.id}`)).json.revert).toMatchObject({ state: "none", can: { ask: true } });
    expect(events(stage.engine, "revert.asked")).toEqual([]);
    expect(mergeNeeds(stage)).toEqual([]);
  });

  it("Merging turned off for the deployment: Sensei has neither key and none of the four routes, and Genba works as against a Sensei without merging", async () => {
    const stage = await merging();
    const { engine, fake } = stage;
    const [open] = await out(stage, "pending", 1);
    const merged = await mergedHere(stage, 2);
    expect(mergeNeeds(stage)).toHaveLength(1);
    // SENSEI_RUNS_MERGING=0 from here: the keys go from every run, the routes are not there, and a repository says no `can`.
    fake.world.parts.merge = false;
    const from = fake.seen.length;
    // The first thing a person does is open the card: the read is not found, and Genba says the one sentence.
    const sentence = "This Sensei cannot merge yet, so a line that may merge opens pull requests and a person merges them on GitHub.";
    expect(await refusal(lookAtMerge(engine, open.id, undefined))).toEqual({ code: "no_merge", sentence, status: 409 });
    expect(engine.ctx.have.merge).toBe(false);
    expect(mergeNeeds(stage)).toEqual([]);
    expect(badge(stage)).toBe(0);
    expect(level(engine)).toMatchObject({ now: "merge", merge_note: sentence });
    for (const work of [allowMerge(engine, open.id, {}), takeBackMerge(engine, open.id), askRevert(engine, merged.id)]) {
      expect(await refusal(work)).toMatchObject({ code: "no_merge" });
    }
    // A card that is still open reads again: there is no merge to show, and Sensei is not asked.
    expect(await lookAtMerge(engine, open.id, undefined)).toEqual({ merge: null });
    // One call found it out. Nothing after it goes to a route of merging.
    expect(mergeCalls(fake, from)).toHaveLength(1);
    // The line goes on as one that opens pull requests, read after read.
    await pass(stage, 900, 15);
    const [next] = await out(stage, "passed", 3);
    expect(next.pr_url).toBeTruthy();
    expect(detail(stage, next.id)).toMatchObject({ state: "out", merge: null, revert: null });
    expect(engine.ctx.have.merge).toBe(false);
    expect(mergeCalls(fake, from)).toHaveLength(1);
  });

  it("A repository's can holds only merge: Genba reads that one key, and nothing it shows needs another", async () => {
    const stage = await merging();
    const { engine, fake } = stage;
    const [item] = await out(stage, "pending", 1);
    const repos = engine.ctx.repos ?? [];
    expect(repos.length).toBeGreaterThan(0);
    for (const repo of repos) expect(Object.keys((repo as { can?: object }).can ?? {})).toEqual(["merge"]);
    expect(mergeNeeds(stage)).toMatchObject([{ merge: { can: { allow: true }, not_possible: null } }]);
    // A Sensei that says nothing there, or an empty `can`: Genba does not know, refuses nothing, and Sensei says no when asked.
    const real = fake.merging.repo.bind(fake.merging);
    for (const odd of [undefined, null, {}]) {
      fake.merging.repo = (repo) => ({ ...real(repo), can: odd }) as never;
      await engine.watcher.readRepos();
      expect(mergeNeeds(stage)).toMatchObject([{ merge: { can: { allow: true }, not_possible: null } }]);
      expect(level(engine).merge_note ?? null).toBeNull();
    }
    expect(item.pr_url).toBeTruthy();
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
    expect(refused?.sentence).toMatch(/Genba does not know whether Sensei took it, so nothing is shown as allowed\. Genba reads it again\.$/);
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
      sentence: "Sensei answered, but did not say what became of it. Nothing is shown as allowed until Sensei says so. Look at the issue's page again in a moment.",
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
    // The fake cuts GitHub's words at 300, as Sensei does. Genba would keep 2000 of a Sensei that sent more.
    expect(merge.why_whole).toHaveLength(300);
    // eslint-disable-next-line no-control-regex -- control characters are what must not be there
    expect(merge.why_whole).not.toMatch(/[\u0000-\u001f\u007f\u2028\u2029]/);
    // It is text, kept as text: the page shows it in a text node, never as markup.
    expect(merge.why).toContain("<script>alert(1)</script>");
    expect(mergeNeeds(stage)).toMatchObject([{ merge: { state: "refused" } }]);
    expect(mergeNeeds(stage)[0].sentence).toContain("GitHub refused it last time.");
    const told = JSON.stringify(stage.engine.ctx.telemetry.list(500, 0).items);
    for (const piece of ["script", "Changes requested", "gnp.exe", "quoted"]) expect(told).not.toContain(piece);
    expect(events(stage.engine, "merge.refused").map((event) => event.data)).toEqual([{ of: "change" }]);
    // What Sensei said when GitHub would not open a revert is cut the same way before it goes to a page.
    const merged = await mergedHere(stage, 3);
    stage.fake.merging.github(REPO, { no_revert: `Cannot revert.\n<img src=x onerror=alert(1)>\u0000 ${"more ".repeat(400)}` });
    const said = explain(await askRevert(stage.engine, merged.id).catch((thrown: unknown) => thrown)).said ?? "";
    expect(said.length).toBeLessThanOrEqual(400);
    // eslint-disable-next-line no-control-regex -- control characters are what must not be there
    expect(said).not.toMatch(/[\u0000-\u001f\u007f\u2028\u2029]/);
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

  it("has the twenty rows the piece was first asked to hold against, and the fourteen that came with Sensei as built", () => {
    expect(rows).toHaveLength(34);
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
