/**
 * What became of a pull request: how the fake says it, how Genba reads it
 * from a run, a list and a run's steps, what it tolerates, and what the
 * item page and Numbers say. The key is new on Sensei, so every way it can
 * be missing or strange has a test.
 */
import { describe, expect, it } from "vitest";
import { itemDetail } from "../src/floor/items.js";
import { numbers } from "../src/floor/pages.js";
import { fateOf, pullOf, pullRequestView } from "../src/floor/read.js";
import type { PullRequest, Run } from "../src/sensei/types.js";
import type { Fate } from "../src/shared/api.js";
import { clientFor } from "./help.js";
import { BUILD, comeOut, LINE, pass, ready, send, type Stage } from "./stage3.js";

const PULL: PullRequest = { url: "https://github.com/acme/web/pull/41", number: 41, state: "open", checks: "passed", merged_at: null, closed_at: null, read_at: "2026-12-04T10:00:00.000Z" };
const run = (over: Record<string, unknown>): Run => ({ id: "r1", ...over }) as unknown as Run;
const view = (stage: Stage, id: string) => itemDetail(stage.engine.ctx, stage.engine.ctx.store.get(id)!).pull_request;

describe("the fake Sensei", () => {
  it("says a run's pull request on the run, on a list's entry, and on the step that opened it", async () => {
    const stage = await ready();
    const [item] = await comeOut(stage, 1);
    const client = clientFor(stage.fake);
    const one = await client.run(item.id);
    const said = { url: item.pr_url, state: "open", checks: "passed", merged_at: null, closed_at: null };
    expect(one.pull_request).toMatchObject(said);
    expect(typeof one.pull_request?.number).toBe("number");
    expect(one.pull_request?.read_at).not.toBeNull();
    expect((await client.runs({ limit: 200 })).find((entry) => entry.id === item.id)?.pull_request).toMatchObject(said);
    const steps = one.steps ?? [];
    expect(steps.map((step) => step.pull_request?.url ?? null)).toEqual([null, item.pr_url]);
  });

  it("says null for a run that opened no pull request", async () => {
    const stage = await ready();
    const item = await send(stage, 1);
    const one = await clientFor(stage.fake).run(item.id);
    expect(one.pull_request).toBeNull();
    expect("pull_request" in one).toBe(true);
  });

  it("leaves the key out where Sensei does not have it yet", async () => {
    const stage = await ready({ fake: { parts: { pull_request: false } } });
    const [item] = await comeOut(stage, 1);
    const one = await clientFor(stage.fake).run(item.id);
    expect("pull_request" in one).toBe(false);
    expect((one.steps ?? []).some((step) => "pull_request" in step)).toBe(false);
  });

  it.each([
    ["merged", { state: "merged", checks: "passed" }],
    ["closed", { state: "closed", checks: "passed" }],
    ["failing", { state: "open", checks: "failing" }],
    ["missing", { state: "missing", checks: "passed" }],
  ] as const)("lets a test move a pull request to %s", async (to, said) => {
    const stage = await ready();
    const [item] = await comeOut(stage, 1);
    stage.fake.pull(item.pr_url!, null, to);
    const read = (await clientFor(stage.fake).run(item.id)).pull_request;
    expect(read).toMatchObject(said);
    expect(read?.merged_at === null).toBe(to !== "merged");
    expect(read?.closed_at === null).toBe(to !== "closed");
  });

  it("moves a pull request by its place and number as well as by its address", async () => {
    const stage = await ready();
    const [item] = await comeOut(stage, 1);
    const number = Number(/\/pull\/(\d+)$/.exec(item.pr_url!)![1]);
    stage.fake.pull("acme/app", number, "merged");
    expect((await clientFor(stage.fake).run(item.id)).pull_request?.state).toBe("merged");
    expect(() => stage.fake.pull("acme/app", 9999, "merged")).toThrow("The fake has no pull request");
  });

  it("lets a station's script say what becomes of its pull request", async () => {
    const stage = await ready();
    stage.fake.script(BUILD, { fate: { after_s: 600, state: "merged" } }, 1);
    stage.fake.script(BUILD, { fate: { after_s: 600, state: "closed" } }, 2);
    stage.fake.script(BUILD, { fate: { checks: "failing" } }, 3);
    const items = await comeOut(stage, 1, 2, 3);
    await pass(stage, 900);
    const client = clientFor(stage.fake);
    const states = [];
    for (const item of items) states.push(await client.run(item.id).then((one) => [one.pull_request?.state, one.pull_request?.checks]));
    expect(states).toEqual([
      ["merged", "passed"],
      ["closed", "passed"],
      ["open", "failing"],
    ]);
  });

  it("says unread until it has read the pull request, when it reads late or never", async () => {
    const never = await ready({ fake: { pull_reads: "never" } });
    const [unread] = await comeOut(never, 1);
    expect((await clientFor(never.fake).run(unread.id)).pull_request).toMatchObject({ url: unread.pr_url, state: "unread", checks: "unread", read_at: null });

    // Late: an answer holds the reading before it, and reading the run makes Sensei look again.
    const late = await ready({ fake: { pull_reads: "late" } });
    const [item] = await comeOut(late, 1);
    late.fake.pull(item.pr_url!, null, "merged");
    const client = clientFor(late.fake);
    expect((await client.run(item.id)).pull_request?.state).not.toBe("merged");
    expect((await client.run(item.id)).pull_request?.state).toBe("merged");
  });
});

describe("reading a pull request from a run", () => {
  it("takes the run's own", () => {
    expect(pullOf(run({ pull_request: PULL }))).toEqual(PULL);
  });

  it.each([
    ["the key is missing", {}],
    ["it is null", { pull_request: null }],
    ["it is a word", { pull_request: "open" }],
    ["it is a number", { pull_request: 41 }],
    ["it is a list", { pull_request: [PULL] }],
    ["it has no address", { pull_request: { state: "merged" } }],
    ["its address is empty", { pull_request: { ...PULL, url: "" } }],
    ["its address is not text", { pull_request: { ...PULL, url: 41 } }],
  ])("reads none when %s", (_name, given) => {
    expect(pullOf(run(given))).toBeNull();
    expect(pullRequestView(null, pullOf(run(given)) ?? undefined, undefined)).toBeNull();
  });

  it("reads a pull request with only an address as not read yet", () => {
    const read = pullOf(run({ pull_request: { url: PULL.url } }));
    expect(read).toEqual({ url: PULL.url, number: null, state: "unread", checks: "unread", merged_at: null, closed_at: null, read_at: null });
    expect(fateOf(read)).toBe("not_known");
    expect(pullRequestView(PULL.url, read, undefined)).toMatchObject({ number: 41, state: "not_known", fate: "not_known", word: "Not known" });
  });

  it("drops fields of the wrong kind instead of trusting them", () => {
    const read = pullOf(run({ pull_request: { url: PULL.url, number: "41", state: 7, checks: null, merged_at: "yesterday", closed_at: 5, read_at: {} } }));
    expect(read).toEqual({ url: PULL.url, number: null, state: "unread", checks: "unread", merged_at: null, closed_at: null, read_at: null });
  });

  it("takes the pull request of the last step that has one when the run itself has none", () => {
    const first = { ...PULL, url: "https://github.com/acme/web/pull/40", number: 40 };
    const steps = [{ id: "a", pull_request: first }, { id: "b", pull_request: PULL }, { id: "c", pull_request: null }, { id: "d" }];
    expect(pullOf(run({ steps }))?.number).toBe(41);
    expect(pullOf(run({ pull_request: null, steps }))?.number).toBe(41);
    expect(pullOf(run({ pull_request: first, steps }))?.number).toBe(40);
    expect(pullOf(run({ steps: "none" }))).toBeNull();
    expect(pullOf(run({ steps: 5 }))).toBeNull();
    expect(pullOf(run({ steps: { 0: { pull_request: PULL } } }))).toBeNull();
    expect(pullOf(run({ steps: 5, pull_request: PULL }))?.number).toBe(41);
    expect(pullOf(run({ steps: [null, 3, { pull_request: PULL }] }))?.number).toBe(41);
  });

  it.each<[string, string, Fate, string]>([
    ["open", "passed", "open", "Open"],
    ["open", "pending", "open", "Open"],
    ["open", "none", "open", "Open"],
    ["open", "failing", "checks_failing", "Checks failing"],
    ["open", "failed", "checks_failing", "Checks failing"],
    ["merged", "failing", "merged", "Merged"],
    ["closed", "passed", "closed", "Closed without merging"],
    ["missing", "none", "missing", "Gone from GitHub"],
    ["unread", "unread", "not_known", "Not known"],
  ])("reads state %s with checks %s as %s", (state, checks, fate, word) => {
    const read = pullOf(run({ pull_request: { ...PULL, state, checks } }));
    expect(fateOf(read)).toBe(fate);
    expect(pullRequestView(PULL.url, read, undefined)).toMatchObject({ fate, word });
  });

  it("shows a word it does not know in state as not known, and never as merged or open", () => {
    for (const state of ["reverted", "draft", "MERGED", "queued_for_merge", ""]) {
      const read = pullOf(run({ pull_request: { ...PULL, state } }));
      const shown = pullRequestView(PULL.url, read, undefined);
      expect(fateOf(read), state).toBe("not_known");
      expect(shown, state).toMatchObject({ state: "not_known", fate: "not_known", word: "Not known" });
    }
    expect(pullRequestView(PULL.url, pullOf(run({ pull_request: { ...PULL, state: "reverted" } })), undefined)?.sentence).toBe(
      "Sensei says something about this pull request that this Genba does not know.",
    );
  });

  it("shows a word it does not know in checks as not known, and still says the state", () => {
    const read = pullOf(run({ pull_request: { ...PULL, checks: "flaky" } }));
    expect(pullRequestView(PULL.url, read, undefined)).toMatchObject({ state: "open", checks: "not_known", fate: "open", word: "Open" });
  });
});

describe("an item's pull request", () => {
  it("is said in one line on the item: open, checks failing, merged, closed without merging, gone", async () => {
    const stage = await ready();
    const items = await comeOut(stage, 1, 2, 3, 4, 5);
    stage.fake.pull(items[1].pr_url!, null, "failing");
    stage.fake.pull(items[2].pr_url!, null, "merged");
    stage.fake.pull(items[3].pr_url!, null, "closed");
    stage.fake.pull(items[4].pr_url!, null, "missing");
    await pass(stage, 60);
    expect(items.map((item) => view(stage, item.id)).map((pull) => [pull?.fate, pull?.word, pull?.sentence])).toEqual([
      ["open", "Open", "The pull request is open."],
      ["checks_failing", "Checks failing", "The pull request is open and its checks fail."],
      ["merged", "Merged", "The pull request was merged."],
      ["closed", "Closed without merging", "The pull request was closed without merging."],
      ["missing", "Gone from GitHub", "The pull request is gone from GitHub."],
    ]);
    expect(view(stage, items[2].id)).toMatchObject({ url: items[2].pr_url, merged_at: expect.any(String), closed_at: null, read_at: expect.any(String) });
    expect(view(stage, items[3].id)).toMatchObject({ merged_at: null, closed_at: expect.any(String) });
  });

  it("is none for an item that opened none", async () => {
    const stage = await ready();
    const item = await send(stage, 1);
    expect(view(stage, item.id)).toBeNull();
  });

  it("is not known on a Sensei that does not say, and nothing is guessed", async () => {
    const stage = await ready({ fake: { parts: { pull_request: false } } });
    const [item] = await comeOut(stage, 1);
    expect(stage.engine.ctx.have.pull_request_fate).toBe(false);
    expect(view(stage, item.id)).toMatchObject({ url: item.pr_url, state: "not_known", fate: "not_known", word: "Not known", merged_at: null });
    expect(numbers(stage.engine.ctx, 30, null).pull_requests).toMatchObject({ known: false, sentence: "This Sensei cannot say what became of a pull request yet." });
  });

  it("is not known yet while Sensei has not read it", async () => {
    const stage = await ready({ fake: { pull_reads: "never" } });
    const [item] = await comeOut(stage, 1);
    expect(view(stage, item.id)).toMatchObject({ url: item.pr_url, fate: "not_known", word: "Not known" });
    expect(numbers(stage.engine.ctx, 30, null).pull_requests).toMatchObject({ known: true, opened: 1, merged: 0, closed: 0, open: 0, not_known: 1 });
  });

  it("is kept when one answer of Sensei leaves the key out", async () => {
    let leftOut = false;
    const stage = await ready({ change: (one) => void (leftOut && delete one.pull_request) });
    const [item] = await comeOut(stage, 1);
    stage.fake.pull(item.pr_url!, null, "merged");
    await pass(stage, 60);
    expect(view(stage, item.id)?.fate).toBe("merged");
    leftOut = true;
    await pass(stage, 60);
    expect(stage.engine.ctx.store.get(item.id)?.pull).toMatchObject({ state: "merged" });
    expect(view(stage, item.id)?.fate).toBe("merged");
  });

  it("is dropped when Sensei says null where it said a pull request before", async () => {
    let none = false;
    const stage = await ready({ change: (one) => void (none && (one.pull_request = null)) });
    const [item] = await comeOut(stage, 1);
    expect(view(stage, item.id)?.fate).toBe("open");
    none = true;
    await pass(stage, 60);
    expect(stage.engine.ctx.store.get(item.id)?.pull).toBeNull();
    expect(view(stage, item.id)).toMatchObject({ url: item.pr_url, fate: "not_known" });
  });

  it.each([
    ["a state Genba does not know", (one: Record<string, unknown>) => one.pull_request && Object.assign(one.pull_request, { state: "reverted" })],
    ["checks Genba does not know", (one: Record<string, unknown>) => one.pull_request && Object.assign(one.pull_request, { checks: "flaky" })],
    ["a word where an object belongs", (one: Record<string, unknown>) => void (one.pull_request = "open")],
    ["a list where an object belongs", (one: Record<string, unknown>) => void (one.pull_request = [1, 2])],
    ["an object with nothing in it", (one: Record<string, unknown>) => void (one.pull_request = {})],
    ["the key on no run at all", (one: Record<string, unknown>) => void delete one.pull_request],
  ])("does not break the floor, the item or Numbers on %s", async (_name, change) => {
    const stage = await ready({ change });
    const [item] = await comeOut(stage, 1, 2);
    const { ctx } = stage.engine;
    expect(ctx.stale).toBeNull();
    expect(ctx.store.get(item.id)?.state).toBe("out");
    const shown = view(stage, item.id);
    expect(shown?.url).toBe(item.pr_url);
    expect(["open", "not_known"]).toContain(shown?.fate);
    const said = numbers(ctx, 30, null).pull_requests;
    expect(said.merged).toBe(0);
    expect(said.closed).toBe(0);
    expect(said.opened).toBe(said.open + said.not_known);
  });
});

describe("Numbers", () => {
  it("counts pull requests merged, closed without merging and still open, for each line", async () => {
    const stage = await ready();
    const items = await comeOut(stage, ...[1, 2, 3, 4, 5, 6]);
    stage.fake.pull(items[0].pr_url!, null, "merged");
    stage.fake.pull(items[1].pr_url!, null, "merged");
    stage.fake.pull(items[2].pr_url!, null, "closed");
    stage.fake.pull(items[3].pr_url!, null, "failing");
    await pass(stage, 60);
    const said = numbers(stage.engine.ctx, 30, null).pull_requests;
    expect(said).toMatchObject({ known: true, opened: 6, merged: 2, closed: 1, open: 3, checks_failing: 1, not_known: 0, more_lines: 0 });
    expect(said.sentence).toBe("Of 6 pull requests, 2 were merged, 1 closed without merging, and 3 are still open.");
    expect(said.lines).toEqual([{ id: LINE, name: "Issues to pull requests", opened: 6, merged: 2, closed: 1, open: 3, checks_failing: 1, not_known: 0, reverted: 0 }]);
    expect(numbers(stage.engine.ctx, 30, LINE).pull_requests).toMatchObject({ merged: 2, closed: 1, open: 3 });
  });

  it("counts a pull request once, however often its fate moves", async () => {
    const stage = await ready();
    const [item] = await comeOut(stage, 1);
    for (const to of ["failing", "passed", "closed"] as const) {
      stage.fake.pull(item.pr_url!, null, to);
      await pass(stage, 60);
    }
    expect(numbers(stage.engine.ctx, 30, null).pull_requests).toMatchObject({ opened: 1, merged: 0, closed: 1, open: 0, checks_failing: 0 });
  });

  it("counts no reverts on a Sensei that does not say them: the number is not known, and no sentence speaks of one", async () => {
    const stage = await ready({ fake: { parts: { merge: false } } });
    await comeOut(stage, 1);
    const said = numbers(stage.engine.ctx, 30, null);
    expect(said.pull_requests.reverted).toBeNull();
    expect(JSON.stringify(said).toLowerCase().replaceAll('"reverted":', "")).not.toContain("revert");
    expect(JSON.stringify(said).toLowerCase()).not.toContain("taken back");
  });
});

describe("what reading a pull request costs", () => {
  /** Three old items with open pull requests, pushed out of what Sensei lists by more than two hundred newer ones. */
  async function oldOnes(stage: Stage): Promise<Set<string>> {
    const { fake, engine } = stage;
    const old = await comeOut(stage, 1, 2, 3);
    fake.script("genba-issues-to-prs--triage", { end: "send_back", why: "Not clear.", seconds: 1 });
    for (let issue = 10; issue < 250; issue++) {
      fake.label("acme/app", issue, "genba");
      fake.advance(20);
    }
    for (let round = 0; round < 12; round++) await engine.watcher.round();
    return new Set(old.map((item) => `GET /v1/runs/${item.id}`));
  }

  it("reads no old pull request again on a Sensei that does not say what became of one", async () => {
    const stage = await ready({ issues: 260, fake: { parts: { pull_request: false } } });
    const mine = await oldOnes(stage);
    const before = stage.fake.seen.length;
    for (let round = 0; round < 40; round++) await stage.engine.watcher.round();
    expect(stage.fake.seen.slice(before).filter((call) => mine.has(call))).toEqual([]);
  });

  it("reads no pull request again whose item ended more than thirty days ago", async () => {
    const stage = await ready({ issues: 260 });
    const mine = await oldOnes(stage);
    stage.fake.advance(31 * 24 * 3600);
    for (let round = 0; round < 3; round++) await stage.engine.watcher.round();
    const before = stage.fake.seen.length;
    for (let round = 0; round < 40; round++) await stage.engine.watcher.round();
    expect(stage.fake.seen.slice(before).filter((call) => mine.has(call))).toEqual([]);
  });

  it("asks nothing more for the newest items: their fate comes with the list", async () => {
    const stage = await ready();
    const [item] = await comeOut(stage, 1);
    for (let round = 0; round < 12; round++) await stage.engine.watcher.round();
    stage.fake.pull(item.pr_url!, null, "merged");
    const before = stage.fake.seen.length;
    for (let round = 0; round < 20; round++) await stage.engine.watcher.round();
    expect(view(stage, item.id)?.fate).toBe("merged");
    expect(stage.fake.seen.slice(before).filter((call) => /^GET \/v1\/runs\/[^/]+$/.test(call))).toEqual([]);
  });

  it("reads an old open pull request the list no longer holds once every tenth round, one at a time", async () => {
    const stage = await ready({ issues: 260 });
    const { fake, engine } = stage;
    const old = await comeOut(stage, 1, 2, 3);
    // More than two hundred newer items push the first three out of what Sensei lists.
    fake.script("genba-issues-to-prs--triage", { end: "send_back", why: "Not clear.", seconds: 1 });
    for (let issue = 10; issue < 250; issue++) {
      fake.label("acme/app", issue, "genba");
      fake.advance(20);
    }
    for (let round = 0; round < 12; round++) await engine.watcher.round();
    const listed = new Set((await clientFor(fake).runs({ limit: 200 })).map((one) => one.id));
    expect(old.some((item) => listed.has(item.id))).toBe(false);

    fake.pull(old[0].pr_url!, null, "merged");
    fake.pull(old[1].pr_url!, null, "closed");
    const before = fake.seen.length;
    const rounds = 40;
    for (let round = 0; round < rounds; round++) await engine.watcher.round();
    const mine = new Set(old.map((item) => `GET /v1/runs/${item.id}`));
    const single = fake.seen.slice(before).filter((call) => mine.has(call));
    // Three old ones are open or unread: each is read in turn, one every tenth round and no more.
    expect(single.length).toBeGreaterThanOrEqual(3);
    expect(single.length).toBeLessThanOrEqual(rounds / 10);
    expect(view(stage, old[0].id)?.fate).toBe("merged");
    expect(view(stage, old[1].id)?.fate).toBe("closed");

    // Once each is merged or closed there is nothing left to ask about, except the one still open,
    // and on a Sensei that merges the merged one, which can still be taken back. Still one read every tenth round.
    const again = fake.seen.length;
    for (let round = 0; round < 40; round++) await engine.watcher.round();
    const still = fake.seen.slice(again).filter((call) => mine.has(call));
    expect(new Set(still)).toEqual(new Set([`GET /v1/runs/${old[2].id}`, `GET /v1/runs/${old[0].id}`]));
    expect(still.length).toBeLessThanOrEqual(4);
  });
});
