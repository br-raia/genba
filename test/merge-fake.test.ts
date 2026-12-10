/**
 * The fake Sensei's merging, held to Sensei as built: the two keys on a
 * run, the four routes, the switch on a repository, every refusal, why an
 * allowance ended as a code, and what the made-up GitHub does meanwhile.
 * Genba is only the way to get an item with a pull request here: every
 * call below goes to the fake itself.
 */
import { describe, expect, it } from "vitest";
import { ALLOWANCE_FOR_MS, WHY, WHY_KEPT } from "../src/fake/merge.js";
import { USER_ID } from "../src/fake/world.js";
import { toProblem } from "../src/sensei/errors.js";
import { isSha, MERGE_BECAUSE, MERGE_EVENTS, MERGE_REFUSALS, mergeFrom, mergeOf, methodFor, nowOf, refusalWords, revertedOf, repoCanMerge } from "../src/sensei/merge.js";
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

  it("are neither there on a Sensei without merging, or one whose deployment turned merging off, and the four routes are not found", async () => {
    const stage = await one("pending", { fake: { parts: { merge: false } } });
    const alone = await run(stage, stage.id);
    expect("merge" in alone).toBe(false);
    expect("reverted" in alone).toBe(false);
    expect(mergeFrom(await clientFor(stage.fake).runs({ limit: 200 }))).toBe(false);
    expect(mergeFrom([])).toBeNull();
    const client = clientFor(stage.fake);
    for (const work of [client.lookAtMerge(stage.id, "change"), client.allowMerge(stage.id, "change"), client.takeBackMerge(stage.id), client.askRevert(stage.id)]) {
      expect(await no(work)).toMatchObject({ status: 404 });
    }
    const [repo] = await client.repos();
    expect("can" in repo).toBe(false);
    expect("merge_why" in repo).toBe(false);
    expect(repoCanMerge(repo)).toEqual({ can: null, why: null });
  });
});

describe("allowing a merge on the fake", () => {
  it("answers 202 with the allowance: waiting, for the head commit, by the person of the key, squash unless told", async () => {
    const stage = await one();
    const answer = await clientFor(stage.fake).allowMerge(stage.id, "change");
    expect(answer.merge).toMatchObject({ state: "waiting", of: "change", allowed_by: ANA, method: "squash", merged_at: null, why: null, because: null });
    expect(answer.merge?.sha).toBe(stage.fake.world.pulls.get(stage.url)?.head);
    expect(isSha(answer.merge?.sha)).toBe(true);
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

  it("marks a draft ready when its merge is allowed, and leaves it ready when the allowance is taken back", async () => {
    const stage = await one();
    const pull = stage.fake.world.pulls.get(stage.url)!;
    pull.draft = true;
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    expect(pull.draft).toBe(false);
    await clientFor(stage.fake).takeBackMerge(stage.id);
    expect(pull.draft).toBe(false);
  });

  it("merges at once when the branch's rules are met already: 202 says merged, with the pull request as Sensei last read it", async () => {
    const stage = await one("passed");
    const answer = await clientFor(stage.fake).allowMerge(stage.id, "change");
    expect(answer.merge).toMatchObject({ state: "merged", of: "change", allowed_by: ANA, because: null });
    expect(answer.merge?.merged_at).toBeTruthy();
    // Sensei's answer carries what it last read of the pull request. The next read of the run says merged.
    expect(answer.pull_request).toMatchObject({ state: "open" });
    expect((await run(stage, stage.id)).pull_request).toMatchObject({ state: "merged" });
    expect(stage.fake.world.pulls.get(stage.url)?.message).toBe("Allowed by Ana Lima through Sensei");
    expect(await kinds(stage, stage.id)).toEqual(["merge_allowed", "merged"]);
    // There is nothing left to take back.
    expect(await no(clientFor(stage.fake).takeBackMerge(stage.id))).toEqual({ status: 409, code: "not_waiting" });
  });

  it("answers 202 with refused when GitHub will not, for a reason that has no code: its words cut at 300, and a draft is a draft again", async () => {
    const stage = await one("passed");
    const pull = stage.fake.world.pulls.get(stage.url)!;
    pull.draft = true;
    stage.fake.merging.github(REPO, { refuses: `Review required: at least 1 approving review is needed. ${"x".repeat(600)}` });
    const answer = await clientFor(stage.fake).allowMerge(stage.id, "change");
    expect(answer.merge).toMatchObject({ state: "refused", because: "github", merged_at: null });
    expect(answer.merge?.why).toHaveLength(WHY_KEPT);
    expect(answer.merge?.why?.startsWith("Review required: at least 1 approving review is needed.")).toBe(true);
    expect(pull).toMatchObject({ state: "open", draft: true });
    expect(await kinds(stage, stage.id)).toEqual(["merge_allowed", "merge_refused"]);
  });

  it("writes no name in the repository with a rebase, and a person without a clean name is a person", async () => {
    const rebased = await one("passed");
    await clientFor(rebased.fake).allowMerge(rebased.id, "change", null, "rebase");
    expect(rebased.fake.world.pulls.get(rebased.url)).toMatchObject({ state: "merged", message: null });

    const unnamed = await one("passed");
    unnamed.fake.world.people.find((each) => each.id === USER_ID)!.name = "ana@example.com";
    const answer = await clientFor(unnamed.fake).allowMerge(unnamed.id, "change", null, "merge");
    expect(answer.merge?.allowed_by).toEqual({ id: USER_ID, name: null });
    expect(unnamed.fake.world.pulls.get(unnamed.url)?.message).toBe("Allowed by a person through Sensei");
  });

  it("is refused by GitHub when the repository does not merge the way that was asked", async () => {
    const stage = await one("passed");
    stage.fake.merging.github(REPO, { methods: ["merge", "rebase"] });
    expect((await clientFor(stage.fake).allowMerge(stage.id, "change")).merge).toMatchObject({ state: "refused", because: "github", why: "Squash merges are not allowed on this repository." });
    expect((await clientFor(stage.fake).allowMerge(stage.id, "change", null, "merge")).merge).toMatchObject({ state: "merged", method: "merge" });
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
    const allowed = await clientFor(stage.fake).allowMerge(stage.id, "change");
    stage.fake.merging.push(stage.url);
    const head = stage.fake.world.pulls.get(stage.url)!.head;
    expect(mergeOf(await run(stage, stage.id))).toMatchObject({
      state: "lapsed",
      because: "head_moved",
      why: `The pull request's head moved to ${head.slice(0, 7)} after ${allowed.merge?.sha?.slice(0, 7)} was allowed. Allow the merge again for the new commit.`,
    });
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
    expect(mergeOf(await run(stage, stage.id))).toMatchObject({ state: "lapsed", because: "expired", why: WHY.expired });
    stage.fake.pull(stage.url, null, "passed");
    stage.fake.advance(120);
    expect((await run(stage, stage.id)).pull_request).toMatchObject({ state: "open" });
  });

  it("is refused by GitHub with its words, on one line", async () => {
    const stage = await one();
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    stage.fake.merging.refuse(stage.url, "Changes were requested by a reviewer.");
    expect(mergeOf(await run(stage, stage.id))).toMatchObject({ state: "refused", because: "github", why: "Changes were requested by a reviewer." });
    expect(await kinds(stage, stage.id)).toEqual(["merge_allowed", "merge_refused"]);
  });

  it("is taken back before it merged, once: a second time is not_waiting", async () => {
    const stage = await one();
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    const back = await clientFor(stage.fake).takeBackMerge(stage.id);
    expect(back.merge).toMatchObject({ state: "taken_back", allowed_by: ANA, because: null, why: "Ana Lima took the allowance back." });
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
    expect(mergeOf(await run(closed, closed.id))).toMatchObject({ state: "lapsed", because: "closed", why: WHY.closed });

    const byHand = await one();
    await clientFor(byHand.fake).allowMerge(byHand.id, "change");
    byHand.fake.pull(byHand.url, null, "merged");
    expect(mergeOf(await run(byHand, byHand.id))).toMatchObject({ state: "merged" });
  });
});

describe("why an allowance ended, as a code", () => {
  const waiting = async (): Promise<Stage & { id: string; url: string }> => {
    const stage = await one();
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    return stage;
  };

  it.each([
    ["expired", "lapsed", (stage: Stage & { url: string }) => stage.fake.advance(ALLOWANCE_FOR_MS / 1000 + 60)],
    ["head_moved", "lapsed", (stage: Stage & { url: string }) => {
      stage.fake.merging.push(stage.url);
    }],
    ["sensei_pushed", "lapsed", (stage: Stage & { url: string }) => {
      stage.fake.merging.push(stage.url, "sensei");
    }],
    ["closed", "lapsed", (stage: Stage & { url: string }) => {
      stage.fake.pull(stage.url, null, "closed");
    }],
    ["closed", "lapsed", (stage: Stage & { url: string }) => {
      stage.fake.pull(stage.url, null, "missing");
    }],
    ["base_changed", "lapsed", (stage: Stage & { url: string }) => {
      stage.fake.merging.rebase(stage.url, "release");
    }],
    ["repository", "lapsed", (stage: Stage & { url: string }) => stage.fake.merging.switch(REPO, false)],
    ["repository", "lapsed", (stage: Stage & { url: string }) => stage.fake.merging.disconnect(REPO)],
    ["person", "lapsed", (stage: Stage & { url: string }) => stage.fake.removePerson(USER_ID)],
    ["person", "lapsed", (stage: Stage & { url: string }) => {
      stage.fake.world.people.find((each) => each.id === USER_ID)!.role = "viewer";
    }],
    ["github", "refused", (stage: Stage & { url: string }) => stage.fake.merging.refuse(stage.url, "A required review is missing.")],
    ["github", "refused", (stage: Stage & { url: string }) => stage.fake.merging.conflicts(stage.url)],
  ] as const)("says %s on an allowance that %s, with words beside it, and nothing merges afterwards", async (because, state, happen) => {
    const stage = await waiting();
    happen(stage);
    const read = mergeOf({ merge: stage.fake.world.public(stage.fake.world.runs.get(stage.id)!).merge } as never);
    expect(read).toMatchObject({ state, because });
    expect(read?.why).toBeTruthy();
    expect((MERGE_BECAUSE as readonly string[]).includes(because)).toBe(true);
    stage.fake.pull(stage.url, null, "passed");
    stage.fake.advance(600);
    expect(stage.fake.world.pulls.get(stage.url)?.state).not.toBe("merged");
  });

  it("covers each of the eight codes", () => {
    // The rows above name every code Sensei can send. A code added there fails here until it has a row.
    expect([...MERGE_BECAUSE].sort()).toEqual(["base_changed", "closed", "expired", "github", "head_moved", "person", "repository", "sensei_pushed"]);
  });

  it("is null while it waits, when it merged and when it was taken back", async () => {
    const stage = await waiting();
    expect(mergeOf(await run(stage, stage.id))).toMatchObject({ state: "waiting", because: null });
    expect((await clientFor(stage.fake).takeBackMerge(stage.id)).merge).toMatchObject({ state: "taken_back", because: null });
    const merged = await one("passed");
    expect((await clientFor(merged.fake).allowMerge(merged.id, "change")).merge).toMatchObject({ state: "merged", because: null });
  });

  it("is not sent at all by a Sensei from before it, and Genba then reads none", async () => {
    const stage = await one("pending", { fake: { parts: { merge_because: false } } });
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    stage.fake.merging.push(stage.url);
    const raw = (await run(stage, stage.id)).merge as Record<string, unknown>;
    expect("because" in raw).toBe(false);
    expect(mergeOf({ merge: raw } as never)).toMatchObject({ state: "lapsed", because: null });
  });
});

describe("the read before allowing on the fake", () => {
  it("says what allowing now would allow, with exactly Sensei's keys, and writes nothing", async () => {
    const stage = await one("passed");
    const pull = stage.fake.world.pulls.get(stage.url)!;
    pull.draft = true;
    const answer = await clientFor(stage.fake).lookAtMerge(stage.id, "change");
    expect(Object.keys(answer).sort()).toEqual(["merge", "now", "pull_request"]);
    expect(Object.keys(answer.now ?? {}).sort()).toEqual(["base", "draft", "methods", "number", "of", "sha", "title", "url"]);
    expect(answer).toMatchObject({ merge: null, now: { of: "change", number: pull.number, url: stage.url, base: "main", sha: pull.head, draft: true, methods: ["squash", "merge", "rebase"] } });
    expect(nowOf(answer)).toMatchObject({ sha: pull.head, base: "main", draft: true });
    // Nothing was allowed, nothing was marked ready, and no event was written.
    expect(pull).toMatchObject({ allowance: null, draft: true, state: "open" });
    expect(await kinds(stage, stage.id)).toEqual([]);
  });

  it("reads the pull request that reverts a change with of=revert", async () => {
    const stage = await one("passed");
    stage.fake.pull(stage.url, null, "merged");
    expect(await no(clientFor(stage.fake).lookAtMerge(stage.id, "revert"))).toEqual({ status: 409, code: "no_pull_request" });
    const { reverted } = await clientFor(stage.fake).askRevert(stage.id);
    const answer = await clientFor(stage.fake).lookAtMerge(stage.id, "revert");
    expect(answer.now).toMatchObject({ of: "revert", url: reverted?.pull_request?.url, number: reverted?.pull_request?.number, base: "main", draft: false });
    stage.fake.merging.revertedOnGitHub(stage.id, "done");
    expect(await no(clientFor(stage.fake).lookAtMerge(stage.id, "revert"))).toEqual({ status: 409, code: "not_open" });
    expect(await no(clientFor(stage.fake).allowMerge(stage.id, "revert"))).toEqual({ status: 409, code: "not_open" });
  });

  it("answers the refusal allowing would get, and is asked by the same people", async () => {
    const stage = await one();
    stage.fake.merging.conflicts(stage.url);
    expect(await no(clientFor(stage.fake).lookAtMerge(stage.id, "change"))).toEqual({ status: 409, code: "conflicts" });
    stage.fake.merging.conflicts(stage.url, false);
    stage.fake.world.people.find((each) => each.id === USER_ID)!.role = "viewer";
    expect(await no(clientFor(stage.fake).lookAtMerge(stage.id, "change"))).toEqual({ status: 403, code: "role_cannot_merge" });
  });

  it("allows only the commit that was shown: head_moved when it is no longer the head, invalid_sha for what is no commit", async () => {
    const stage = await one();
    const shown = (await clientFor(stage.fake).lookAtMerge(stage.id, "change")).now!.sha;
    stage.fake.merging.push(stage.url);
    expect(await no(clientFor(stage.fake).allowMerge(stage.id, "change", shown))).toEqual({ status: 409, code: "head_moved" });
    expect(stage.fake.world.pulls.get(stage.url)?.allowance).toBeNull();
    for (const bad of ["abc1234", "not a commit", `${shown}0`]) {
      expect(await no(clientFor(stage.fake).allowMerge(stage.id, "change", bad))).toEqual({ status: 400, code: "invalid_sha" });
    }
    const again = (await clientFor(stage.fake).lookAtMerge(stage.id, "change")).now!.sha;
    expect(again).not.toBe(shown);
    expect((await clientFor(stage.fake).allowMerge(stage.id, "change", again.toUpperCase())).merge).toMatchObject({ state: "waiting", sha: again });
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
    ["merge_queue", 409, (stage: Stage & { url: string }) => stage.fake.merging.github(REPO, { queue: true })],
    ["github_did_not_answer", 502, (stage: Stage & { url: string }) => {
      stage.fake.merging.githubDown = true;
    }],
    ["merging_unavailable", 503, (stage: Stage & { url: string }) => {
      stage.fake.merging.unready = true;
    }],
    ["role_not_read", 503, (stage: Stage & { url: string }) => {
      stage.fake.merging.roleUnread = true;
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

  it("refuses what is no method and no kind, and a body it cannot read as one", async () => {
    const stage = await one();
    const post = (body: unknown): { status: number; body: unknown } => stage.fake.handle({ method: "POST", path: `/v1/runs/${stage.id}/merge`, query: new URLSearchParams(), headers: { authorization: `Bearer ${stage.fake.key}` }, body });
    expect(post({ method: "fast-forward" })).toMatchObject({ status: 400, body: { error: { code: "invalid_method" } } });
    expect(post({ of: "everything" })).toMatchObject({ status: 400, body: { error: { code: "invalid_of" } } });
    expect(stage.fake.world.pulls.get(stage.url)?.allowance).toBeNull();
  });

  it("refuses to take back and to revert when GitHub does not answer, and when merging or the key's person cannot be read", async () => {
    const stage = await one();
    await clientFor(stage.fake).allowMerge(stage.id, "change");
    stage.fake.merging.githubDown = true;
    expect(await no(clientFor(stage.fake).takeBackMerge(stage.id))).toEqual({ status: 502, code: "github_did_not_answer" });
    expect(mergeOf(await run(stage, stage.id))?.state).toBe("waiting");
    stage.fake.merging.githubDown = false;
    stage.fake.merging.unready = true;
    expect(await no(clientFor(stage.fake).takeBackMerge(stage.id))).toEqual({ status: 503, code: "merging_unavailable" });
    expect(await no(clientFor(stage.fake).askRevert(stage.id))).toEqual({ status: 503, code: "merging_unavailable" });
    stage.fake.merging.unready = false;
    stage.fake.merging.roleUnread = true;
    expect(await no(clientFor(stage.fake).takeBackMerge(stage.id))).toEqual({ status: 503, code: "role_not_read" });
    expect(await no(clientFor(stage.fake).lookAtMerge(stage.id, "change"))).toEqual({ status: 503, code: "role_not_read" });

    const merged = await one("passed");
    merged.fake.pull(merged.url, null, "merged");
    merged.fake.merging.githubDown = true;
    expect(await no(clientFor(merged.fake).askRevert(merged.id))).toEqual({ status: 502, code: "github_did_not_answer" });
    expect((await run(merged, merged.id)).reverted).toBeNull();
  });

  it("refuses a revert GitHub will not open, with GitHub's words in what it says", async () => {
    const stage = await one("passed");
    stage.fake.pull(stage.url, null, "merged");
    stage.fake.merging.github(REPO, { no_revert: "The merge commit could not be reverted cleanly." });
    let said = "";
    try {
      await clientFor(stage.fake).askRevert(stage.id);
    } catch (thrown) {
      const problem = toProblem(thrown, "");
      expect(problem).toMatchObject({ status: 409, code: "revert_refused" });
      said = problem.said ?? "";
    }
    expect(said).toBe("GitHub would not open the pull request that reverts it: The merge commit could not be reverted cleanly.");
    expect((await run(stage, stage.id)).reverted).toBeNull();
  });

  it("refuses a revert of a run that led to no pull request with not_merged", async () => {
    const stage = await one();
    stage.fake.script("genba-issues-to-prs--triage", { end: "send_back", why: "Not clear.", seconds: 1 }, 2);
    stage.fake.label(REPO, 2, "genba");
    stage.fake.advance(200);
    const sentBack = (await clientFor(stage.fake).runs({ limit: 10 })).find((each) => each.id !== stage.id && !each.parent_run_id)!;
    expect(await no(clientFor(stage.fake).askRevert(sentBack.id))).toEqual({ status: 409, code: "not_merged" });
  });

  it("has a sentence for every code it refuses with, and for what was asked", () => {
    for (const code of ["merge_queue", "revert_refused", "head_moved", "merging_unavailable", "role_not_read", "invalid_sha"]) expect(MERGE_REFUSALS[code]).toBeTruthy();
    expect(refusalWords("github_did_not_answer", "allow")).toBe("GitHub did not answer Sensei, so nothing was allowed. Try again in a moment.");
    expect(refusalWords("github_did_not_answer", "take_back")).toBe("GitHub did not answer Sensei, so the allowance still waits. Try again in a moment.");
    expect(refusalWords("github_did_not_answer", "revert")).toContain("does not know whether the pull request that reverts the change was opened");
    expect(refusalWords("github_did_not_answer", "look")).toContain("could not read the pull request");
    expect(refusalWords("not_open", "allow", "revert")).toBe("The pull request that reverts this change is not open any more. It was merged or closed on GitHub.");
    expect(refusalWords("no_pull_request", "allow", "revert")).toContain("Revert the change again from its issue's page.");
    expect(refusalWords("not_a_code", "allow")).toBeUndefined();
  });

  it("refuses a revert of a change that is not merged, and one already reverted", async () => {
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
    expect(repoCanMerge((await client.repos())[0])).toEqual({
      can: false,
      why: "An admin has not allowed merging into this repository. An admin allows it on Sensei's dashboard, under Runs, Connections.",
    });
    stage.fake.merging.switch(REPO);
    const [repo] = await client.repos();
    expect(repoCanMerge(repo)).toEqual({ can: true, why: null });
    // `can` is new on a repository, and holds `merge` and nothing else.
    expect(Object.keys((repo as { can?: object }).can ?? {})).toEqual(["merge"]);
    stage.fake.world.repos[0].connection = "token";
    expect(repoCanMerge((await client.repos())[0])).toMatchObject({ can: false });
  });
});

describe("reverting a merged change on the fake", () => {
  it("opens the pull request that reverts it, once: asking again answers the one that is open", async () => {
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

    // Its checks pass by now, so the branch's rules are met: GitHub merges it at once.
    const allowed = await clientFor(stage.fake).allowMerge(stage.id, "revert");
    expect(allowed.merge).toMatchObject({ state: "merged", of: "revert", allowed_by: ANA });
    expect(allowed.pull_request?.url).toBe(url);
    const after = await run(stage, stage.id);
    expect(mergeOf(after)).toMatchObject({ state: "merged", of: "revert" });
    expect(revertedOf(after)).toMatchObject({ state: "done", asked_by: ANA });
    // The run's own pull request stays what it was: merged.
    expect(after.pull_request).toMatchObject({ url: stage.url, state: "merged" });
    expect(await kinds(stage, stage.id)).toEqual(["revert_proposed", "merge_allowed", "merged", "reverted"]);
  });

  it("waits when the revert's checks still run, and takes the allowance of a revert back like any other", async () => {
    const stage = await one("passed");
    stage.fake.pull(stage.url, null, "merged");
    const { reverted } = await clientFor(stage.fake).askRevert(stage.id);
    expect((await clientFor(stage.fake).allowMerge(stage.id, "revert")).merge).toMatchObject({ state: "waiting", of: "revert" });
    expect((await clientFor(stage.fake).takeBackMerge(stage.id)).merge).toMatchObject({ state: "taken_back", of: "revert" });
    expect((await clientFor(stage.fake).allowMerge(stage.id, "revert")).merge).toMatchObject({ state: "waiting", of: "revert" });
    stage.fake.advance(120);
    expect(stage.fake.world.pulls.get(reverted!.pull_request!.url)?.state).toBe("merged");
    expect(revertedOf(await run(stage, stage.id))?.state).toBe("done");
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
      because: null,
    });
    // A code this Genba does not know is no code: the plain sentence is said.
    expect(mergeOf({ merge: { state: "lapsed", because: "solar_flare" } } as never)?.because).toBeNull();
    expect(mergeOf({ merge: { state: "lapsed", because: "expired" } } as never)?.because).toBe("expired");
    for (const odd of [null, 7, {}, { state: null }]) expect(revertedOf({ reverted: odd } as never)).toBeNull();
    expect(revertedOf({ reverted: { state: "done", pull_request: { url: "javascript:alert(1)", number: "9" }, asked_by: {}, at: "never" } } as never)).toEqual({
      state: "done",
      pull_request: null,
      asked_by: null,
      at: null,
    });
  });

  it("reads what a merge would allow now only when it names a commit, and takes all three methods when none is named", () => {
    const sha = "a".repeat(40);
    for (const odd of [null, undefined, {}, { now: null }, { now: {} }, { now: { sha: "abc1234" } }, { now: { sha: 7 } }]) expect(nowOf(odd as never)).toBeNull();
    expect(nowOf({ now: { sha: sha.toUpperCase(), base: " main\n", draft: "yes", methods: ["rebase", "fast-forward"], url: "javascript:alert(1)", number: "7", of: "other" } })).toEqual({
      of: "change",
      number: null,
      url: null,
      title: null,
      base: "main",
      sha,
      draft: false,
      methods: ["rebase"],
    });
    expect(nowOf({ now: { sha } })?.methods).toEqual(["squash", "merge", "rebase"]);
    expect(isSha(sha)).toBe(true);
    expect(isSha("b".repeat(64))).toBe(true);
    expect(isSha(`${sha}0`)).toBe(false);
  });

  it("sends no method while the repository squashes, and else the first it allows of a merge commit and a rebase", () => {
    expect(methodFor(["squash", "merge", "rebase"])).toBeNull();
    expect(methodFor(["squash"])).toBeNull();
    expect(methodFor(null)).toBeNull();
    expect(methodFor([])).toBeNull();
    expect(methodFor(["merge", "rebase"])).toBe("merge");
    expect(methodFor(["rebase"])).toBe("rebase");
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
