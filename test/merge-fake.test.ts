/**
 * The fake Sensei's merging, held to the contract: the two keys on a run,
 * the three routes, the switch on a repository, every refusal, and what
 * the made-up GitHub does meanwhile. Genba is only the way to get an item
 * with a pull request here: every call below goes to the fake itself.
 */
import { describe, expect, it } from "vitest";
import { ALLOWANCE_FOR_MS, LAPSED_BY_CLOSE, LAPSED_BY_HEAD, LAPSED_BY_TIME } from "../src/fake/merge.js";
import { USER_ID } from "../src/fake/world.js";
import { toProblem } from "../src/sensei/errors.js";
import { MERGE_EVENTS, MERGE_REFUSALS, mergeFrom, mergeOf, revertedOf, repoCanMerge } from "../src/sensei/merge.js";
import type { Run } from "../src/sensei/types.js";
import { clientFor } from "./help.js";
import { merging, out, REPO } from "./merging.js";
import type { Stage } from "./stage3.js";

const ANA = { id: USER_ID, name: "Ana Lima" };

async function no(work: Promise<unknown>): Promise<{ status: number; code: string } | null> {
  try {
    await work;
    return null;
  } catch (thrown) {
    const problem = toProblem(thrown, "");
    return { status: problem.status, code: problem.code };
  }
}

const run = (stage: Stage, id: string): Promise<Run> => clientFor(stage.fake).run(id);
const kinds = async (stage: Stage, id: string): Promise<string[]> => (await clientFor(stage.fake).events(id, 0)).map((event) => event.kind).filter((kind) => (MERGE_EVENTS as readonly string[]).includes(kind));

/** A stage with one item whose pull request is open. */
async function one(checks: "passed" | "pending" = "pending", options: Parameters<typeof merging>[0] = {}): Promise<Stage & { id: string; url: string }> {
  const stage = await merging(options);
  const [item] = await out(stage, checks, 1);
  return { ...stage, id: item.id, url: item.pr_url as string };
}

describe("the two keys on a run", () => {
  it("are both there and null on a Sensei that merges, on a run and on each of its steps, in a list and alone", async () => {
    const stage = await one();
    const alone = await run(stage, stage.id);
    expect(alone).toMatchObject({ merge: null, reverted: null });
    for (const step of alone.steps ?? []) expect(step).toMatchObject({ merge: null, reverted: null });
    const listed = await clientFor(stage.fake).runs({ limit: 200 });
    expect(listed.every((each) => "merge" in each && "reverted" in each)).toBe(true);
    expect(mergeFrom(listed)).toBe(true);
    // The pull request keeps its seven fields.
    expect(Object.keys(alone.pull_request ?? {}).sort()).toEqual(["checks", "closed_at", "merged_at", "number", "read_at", "state", "url"]);
  });

  it("are neither there on a Sensei without merging, and the three routes are not found", async () => {
    const stage = await one("pending", { fake: { parts: { merge: false } } });
    const alone = await run(stage, stage.id);
    expect("merge" in alone).toBe(false);
    expect("reverted" in alone).toBe(false);
    expect(mergeFrom(await clientFor(stage.fake).runs({ limit: 200 }))).toBe(false);
    expect(mergeFrom([])).toBeNull();
    const client = clientFor(stage.fake);
    for (const work of [client.allowMerge(stage.id, "change"), client.takeBackMerge(stage.id), client.askRevert(stage.id)]) expect((await no(work))?.status).toBe(404);
    const [repo] = await client.repos();
    expect(repoCanMerge(repo)).toEqual({ can: null, why: null });
  });
});

describe("allowing a merge on the fake", () => {
  it("answers 202 with the allowance: waiting, for the head commit, by the person of the key, squash unless told", async () => {
    const stage = await one();
    const answer = await clientFor(stage.fake).allowMerge(stage.id, "change");
    expect(answer.merge).toMatchObject({ state: "waiting", of: "change", allowed_by: ANA, method: "squash", merged_at: null, why: null });
    expect(answer.merge?.sha).toBe(stage.fake.world.pulls.get(stage.url)?.head);
    expect(answer.pull_request).toMatchObject({ url: stage.url, state: "open" });
    expect(mergeOf(await run(stage, stage.id))).toEqual(mergeOf({ merge: answer.merge } as never));
    expect(await kinds(stage, stage.id)).toEqual(["merge_allowed"]);
  });

  it("waits while the checks run, and GitHub merges once they pass, with the person's name in the commit", async () => {
    const stage = await one();
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    stage.fake.advance(3600);
    expect(mergeOf(await run(stage, stage.id))?.state).toBe("waiting");
    expect(stage.fake.world.pulls.get(stage.url)?.state).toBe("open");

    stage.fake.pull(stage.url, null, "passed");
    stage.fake.advance(30);
    const after = await run(stage, stage.id);
    expect(after.pull_request).toMatchObject({ state: "merged" });
    expect(mergeOf(after)).toMatchObject({ state: "merged", allowed_by: ANA });
    expect(mergeOf(after)?.merged_at).toBe(after.pull_request?.merged_at);
    expect(stage.fake.world.pulls.get(stage.url)?.message).toBe("Allowed by Ana Lima through Sensei");
    expect(await kinds(stage, stage.id)).toEqual(["merge_allowed", "merged"]);
  });

  it("never merges a pull request nobody allowed, however long its checks pass", async () => {
    const stage = await one("passed");
    stage.fake.advance(7 * 24 * 3600);
    expect((await run(stage, stage.id)).pull_request).toMatchObject({ state: "open" });
    expect(mergeOf(await run(stage, stage.id))).toBeNull();
  });

  it("marks a draft ready when its merge is allowed", async () => {
    const stage = await one();
    const pull = stage.fake.world.pulls.get(stage.url)!;
    pull.draft = true;
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    expect(pull.draft).toBe(false);
  });

  it("answers the same allowance when the same head is allowed again, by whoever asks", async () => {
    const stage = await one();
    const first = await clientFor(stage.fake).allowMerge(stage.id, "change");
    stage.fake.advance(60);
    const second = await clientFor(stage.fake).allowMerge(stage.id, "change");
    expect(second.merge).toEqual(first.merge);
    expect(await kinds(stage, stage.id)).toEqual(["merge_allowed"]);
  });

  it("lapses when the head moves, and says so", async () => {
    const stage = await one();
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    stage.fake.merging.push(stage.url);
    expect(mergeOf(await run(stage, stage.id))).toMatchObject({ state: "lapsed", why: LAPSED_BY_HEAD });
    // The checks pass afterwards: nothing merges, since nothing is allowed for the new commit.
    stage.fake.pull(stage.url, null, "passed");
    stage.fake.advance(120);
    expect((await run(stage, stage.id)).pull_request).toMatchObject({ state: "open" });
    expect(await kinds(stage, stage.id)).toEqual(["merge_allowed", "merge_lapsed"]);
  });

  it("lapses after 24 hours, and says so", async () => {
    const stage = await one();
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    stage.fake.advance(ALLOWANCE_FOR_MS / 1000 - 60);
    expect(mergeOf(await run(stage, stage.id))?.state).toBe("waiting");
    stage.fake.advance(120);
    expect(mergeOf(await run(stage, stage.id))).toMatchObject({ state: "lapsed", why: LAPSED_BY_TIME });
    stage.fake.pull(stage.url, null, "passed");
    stage.fake.advance(120);
    expect((await run(stage, stage.id)).pull_request).toMatchObject({ state: "open" });
  });

  it("is refused by GitHub with its words, on one line", async () => {
    const stage = await one();
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    stage.fake.merging.refuse(stage.url, "Changes were requested by a reviewer.");
    expect(mergeOf(await run(stage, stage.id))).toMatchObject({ state: "refused", why: "Changes were requested by a reviewer." });
    expect(await kinds(stage, stage.id)).toEqual(["merge_allowed", "merge_refused"]);
  });

  it("is taken back before it merged, once: a second time is not_waiting", async () => {
    const stage = await one();
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    const back = await clientFor(stage.fake).takeBackMerge(stage.id);
    expect(back.merge).toMatchObject({ state: "taken_back", allowed_by: ANA });
    expect(await no(clientFor(stage.fake).takeBackMerge(stage.id))).toEqual({ status: 409, code: "not_waiting" });
    stage.fake.pull(stage.url, null, "passed");
    stage.fake.advance(120);
    expect((await run(stage, stage.id)).pull_request).toMatchObject({ state: "open" });
    expect(await kinds(stage, stage.id)).toEqual(["merge_allowed", "merge_taken_back"]);
  });

  it("lapses when the pull request is closed on GitHub, and reads merged when it is merged there by hand", async () => {
    const closed = await one();
    await clientFor(closed.fake).allowMerge(closed.id, "change");
    closed.fake.pull(closed.url, null, "closed");
    expect(mergeOf(await run(closed, closed.id))).toMatchObject({ state: "lapsed", why: LAPSED_BY_CLOSE });

    const byHand = await one();
    await clientFor(byHand.fake).allowMerge(byHand.id, "change");
    byHand.fake.pull(byHand.url, null, "merged");
    expect(mergeOf(await run(byHand, byHand.id))).toMatchObject({ state: "merged" });
  });
});

describe("what the fake refuses, each with the contract's status and code", () => {
  it.each([
    ["key_cannot_merge", 403, (stage: Stage & { url: string }) => {
      stage.fake.world.keyMaker = null;
    }],
    ["role_cannot_merge", 403, (stage: Stage & { url: string }) => {
      stage.fake.world.people.find((one) => one.id === USER_ID)!.role = "viewer";
    }],
    ["repository_does_not_allow_merging", 403, (stage: Stage & { url: string }) => stage.fake.merging.switch(REPO, false)],
    ["not_open", 409, (stage: Stage & { url: string }) => stage.fake.pull(stage.url, null, "closed")],
    ["conflicts", 409, (stage: Stage & { url: string }) => stage.fake.merging.conflicts(stage.url)],
    ["connection_cannot_merge", 409, (stage: Stage & { url: string }) => {
      stage.fake.world.repos.find((one) => one.url.endsWith(REPO))!.connection = "token";
    }],
    ["branch_has_no_rules", 409, (stage: Stage & { url: string }) => stage.fake.merging.github(REPO, { rules: false })],
    ["auto_merge_is_off", 409, (stage: Stage & { url: string }) => stage.fake.merging.github(REPO, { auto_merge: false })],
    ["github_did_not_answer", 502, (stage: Stage & { url: string }) => {
      stage.fake.merging.githubDown = true;
    }],
  ] as const)("refuses to allow with %s (%i), and nothing is allowed", async (code, status, set) => {
    const stage = await one();
    set(stage);
    expect(await no(clientFor(stage.fake).allowMerge(stage.id, "change"))).toEqual({ status, code });
    expect(stage.fake.world.pulls.get(stage.url)?.allowance).toBeNull();
    expect(MERGE_REFUSALS[code]).toBeTruthy();
  });

  it("refuses no_pull_request for a run with none, and for a revert nobody proposed", async () => {
    const stage = await one();
    stage.fake.script("genba-issues-to-prs--triage", { end: "send_back", why: "Not clear.", seconds: 1 }, 2);
    stage.fake.label(REPO, 2, "genba");
    stage.fake.advance(200);
    const sentBack = (await clientFor(stage.fake).runs({ limit: 10 })).find((each) => each.id !== stage.id && !each.parent_run_id)!;
    expect(await no(clientFor(stage.fake).allowMerge(sentBack.id, "change"))).toEqual({ status: 409, code: "no_pull_request" });
    expect(await no(clientFor(stage.fake).allowMerge(stage.id, "revert"))).toEqual({ status: 409, code: "no_pull_request" });
  });

  it("refuses a revert of a change that is not merged, and one already taken back", async () => {
    const stage = await one("passed");
    expect(await no(clientFor(stage.fake).askRevert(stage.id))).toEqual({ status: 409, code: "not_merged" });
    stage.fake.pull(stage.url, null, "merged");
    stage.fake.merging.revertedOnGitHub(stage.id, "done");
    expect(await no(clientFor(stage.fake).askRevert(stage.id))).toEqual({ status: 409, code: "already_reverted" });
  });

  it.each([
    ["key_cannot_merge", (stage: Stage) => {
      stage.fake.world.keyMaker = null;
    }],
    ["role_cannot_merge", (stage: Stage) => {
      stage.fake.world.people.find((one) => one.id === USER_ID)!.role = "viewer";
    }],
    ["repository_does_not_allow_merging", (stage: Stage) => stage.fake.merging.switch(REPO, false)],
  ] as const)("refuses a revert with %s", async (code, set) => {
    const stage = await one("passed");
    stage.fake.pull(stage.url, null, "merged");
    set(stage);
    expect(await no(clientFor(stage.fake).askRevert(stage.id))).toEqual({ status: 403, code });
  });
});

describe("a repository on the fake", () => {
  it("says whether merging is switched on, and why not", async () => {
    const stage = await merging({ switched: false });
    const client = clientFor(stage.fake);
    expect(repoCanMerge((await client.repos())[0])).toEqual({ can: false, why: "An admin has not allowed merging into this repository." });
    stage.fake.merging.switch(REPO);
    expect(repoCanMerge((await client.repos())[0])).toEqual({ can: true, why: null });
    stage.fake.world.repos[0].connection = "token";
    expect(repoCanMerge((await client.repos())[0])).toMatchObject({ can: false });
  });
});

describe("taking a merged change back on the fake", () => {
  it("opens the pull request that takes it back, once: asking again answers the one that is open", async () => {
    const stage = await one("passed");
    stage.fake.pull(stage.url, null, "merged");
    const first = await clientFor(stage.fake).askRevert(stage.id);
    expect(first.reverted).toMatchObject({ state: "proposed", asked_by: ANA });
    expect(first.reverted?.pull_request?.url).toMatch(/^https:\/\/github\.com\/acme\/app\/pull\/\d+$/);
    const second = await clientFor(stage.fake).askRevert(stage.id);
    expect(second.reverted).toEqual(first.reverted);
    expect(revertedOf(await run(stage, stage.id))).toEqual(revertedOf({ reverted: first.reverted } as never));
    expect(await kinds(stage, stage.id)).toEqual(["revert_proposed"]);
  });

  it("merges the revert the same way: a person allows it, GitHub merges it when its checks pass, and the change is then done", async () => {
    const stage = await one("passed");
    stage.fake.pull(stage.url, null, "merged");
    const { reverted } = await clientFor(stage.fake).askRevert(stage.id);
    const url = reverted!.pull_request!.url;
    // Nobody allowed it: it stays open, also once its checks pass.
    stage.fake.advance(3600);
    expect(stage.fake.world.pulls.get(url)?.state).toBe("open");
    expect(revertedOf(await run(stage, stage.id))?.state).toBe("proposed");

    const allowed = await clientFor(stage.fake).allowMerge(stage.id, "revert");
    expect(allowed.merge).toMatchObject({ state: "waiting", of: "revert", allowed_by: ANA });
    expect(allowed.pull_request?.url).toBe(url);
    stage.fake.advance(60);
    const after = await run(stage, stage.id);
    expect(mergeOf(after)).toMatchObject({ state: "merged", of: "revert" });
    expect(revertedOf(after)).toMatchObject({ state: "done", asked_by: ANA });
    // The run's own pull request stays what it was: merged.
    expect(after.pull_request).toMatchObject({ url: stage.url, state: "merged" });
    expect(await kinds(stage, stage.id)).toEqual(["revert_proposed", "merge_allowed", "merged", "reverted"]);
  });

  it("sees a revert a person made on GitHub: proposed, then done, with nobody named", async () => {
    const stage = await one("passed");
    stage.fake.pull(stage.url, null, "merged");
    expect(stage.fake.merging.revertedOnGitHub(stage.id, "proposed")).toMatchObject({ state: "proposed", asked_by: null });
    expect(revertedOf(await run(stage, stage.id))).toMatchObject({ state: "proposed", asked_by: null });
    stage.fake.merging.revertedOnGitHub(stage.id, "done");
    expect(revertedOf(await run(stage, stage.id))).toMatchObject({ state: "done", asked_by: null });
  });

  it("forgets a proposed revert whose pull request was closed", async () => {
    const stage = await one("passed");
    stage.fake.pull(stage.url, null, "merged");
    const { reverted } = await clientFor(stage.fake).askRevert(stage.id);
    stage.fake.pull(reverted!.pull_request!.url, null, "closed");
    expect((await run(stage, stage.id)).reverted).toBeNull();
  });
});

describe("reading Sensei's shapes with care", () => {
  it("reads nothing from what is not the shape, and keeps a state word it does not know", () => {
    for (const odd of [null, undefined, 7, "waiting", [], {}, { state: 3 }, { state: "" }]) expect(mergeOf({ merge: odd } as never)).toBeNull();
    expect(mergeOf({ merge: { state: "queued_for_merge", allowed_by: "ana", allowed_at: "soon", sha: 7 } } as never)).toEqual({
      state: "queued_for_merge",
      of: "change",
      allowed_by: null,
      allowed_at: null,
      sha: null,
      method: null,
      merged_at: null,
      why: null,
    });
    for (const odd of [null, 7, {}, { state: null }]) expect(revertedOf({ reverted: odd } as never)).toBeNull();
    expect(revertedOf({ reverted: { state: "done", pull_request: { url: "javascript:alert(1)", number: "9" }, asked_by: {}, at: "never" } } as never)).toEqual({
      state: "done",
      pull_request: null,
      asked_by: null,
      at: null,
    });
  });

  it("puts GitHub's words on one line, without control characters, and cuts them", () => {
    const why = `Line one\nline two\u0000\u001b[31m red\u2028 next\t tab ${"x".repeat(5000)}`;
    const read = mergeOf({ merge: { state: "refused", why } } as never)!;
    expect(read.why).toHaveLength(2000);
    // eslint-disable-next-line no-control-regex -- control characters are what must not be there
    expect(read.why).not.toMatch(/[\u0000-\u001f\u007f\u2028\u2029]/);
    expect(read.why?.startsWith("Line one line two [31m red next tab xxx")).toBe(true);
  });
});
