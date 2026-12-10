import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerItem } from "../src/actions/items.js";
import { resumeLine } from "../src/actions/lines.js";
import { startDemo, todayOf, type Demo } from "../src/demo/demo.js";
import { sceneOf } from "../src/demo/scenes.js";
import { itemDetail } from "../src/floor/items.js";
import { floor } from "../src/floor/lines.js";
import { lineDetail, needsYou, numbers } from "../src/floor/pages.js";
import { fateOf } from "../src/floor/read.js";
import { GenbaServer } from "../src/server/server.js";
import { session, settings, teamView } from "../src/server/views.js";
import { tempDir } from "./help.js";

let demos: Demo[] = [];
beforeEach(() => {
  // The demo lays its past out around the time of day it starts at, so the tests start it at three in the afternoon.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 4, 15, 0, 0));
});
afterEach(() => {
  for (const demo of demos) demo.stop();
  demos = [];
  vi.useRealTimers();
});

async function demo(scene: "floor" | "many", env: Record<string, string> = {}): Promise<Demo> {
  const started = await startDemo({ scene, version: "0.1.0", env, feed: false });
  demos.push(started);
  // What the command does on start: look at Sensei until every line's items are read.
  let calm = 0;
  for (let round = 0; calm < 3 && round < 80; round++) {
    const before = started.fake.seen.length;
    await started.engine.watcher.round();
    calm = started.fake.seen.length - before <= 2 ? calm + 1 : 0;
  }
  return started;
}

describe("the demo", () => {
  it("shows the four lines of the floor: one needs a person, two flow, one stopped itself", async () => {
    const { engine } = await demo("floor");
    const shown = floor(engine.ctx, { limit: 50, cursor: 0 });
    expect(shown.demo).toBe(true);
    expect(shown.counts).toMatchObject({ all: 4, needs_person: 1, flowing: 2, stopped: 1 });
    const [issues, checks, bugs, updates] = shown.items;

    expect(issues).toMatchObject({ id: "issues-to-prs", name: "Issues to pull requests", repo: "acme/app", state: "needs_person", source: { kind: "github", label: "genba" }, week: [2, 3, 3, 5, 4, 6, 7] });
    expect(issues.sentence).toBe("#482 waits for you at Review, and 1 more waits.");
    expect(issues.needs).toMatchObject({ station: "review", item: { ref: "#482", title: "Discount rounds wrong" } });
    expect(issues.stations.map((station) => station.name)).toEqual(["Triage", "Build", "Review"]);

    expect(bugs).toMatchObject({ id: "bugs-reproduced-first", state: "flowing", out_today: 5, week: [1, 2, 4, 3, 4, 5, 5], source: { label: "bug" } });
    expect(checks).toMatchObject({ id: "fix-failing-checks", state: "stopped", paused: { by: "itself" }, week: [3, 4, 2, 3, 1, 0, 0] });
    expect(checks.sentence).toBe("This line stopped itself: Fix failed the same way three times. Look at the last issue, then resume the line.");
    expect(checks.stations.map((station) => station.name)).toEqual(["Read it", "Fix", "Review"]);

    // The fourth may merge: it has no person station, and what waits on it is a merge to allow.
    expect(updates).toMatchObject({ id: "dependency-updates", name: "Dependency updates", state: "flowing", may: "merge", week: [1, 2, 1, 2, 2, 3, 4], source: { label: "deps" }, lowered: null });
    expect(updates.stations.map((station) => station.name)).toEqual(["Find", "Update"]);
    expect(updates.merges).toMatchObject({ to_allow: 6, sentence: "6 pull requests wait for a person to allow their merge." });
    // The three lines before it say nothing of merging.
    for (const line of [issues, checks, bugs]) expect([line.merges, line.lowered], line.id).toEqual([null, null]);
  });

  it("has a line that may merge, with merges in every state and one change being reverted", async () => {
    const { engine, fake } = await demo("floor");
    const { ctx } = engine;
    expect(lineDetail(ctx, ctx.line("dependency-updates")!).level).toMatchObject({ now: "merge", lowered: null, merge_note: null, reverts: 0, numbers: { merged: 9, closed: 0, open: 6, reverted: 0 } });
    const items = ctx.store.recent("dependency-updates").filter((item) => item.pr_url);
    const views = items.map((item) => itemDetail(ctx, item));
    const states = views.map((view) => view.merge?.state);
    expect(new Set(states)).toEqual(new Set(["none", "waiting", "refused", "lapsed", "merged"]));
    expect(states.filter((state) => state === "merged")).toHaveLength(9);

    // Nothing merged by itself: each merged one was allowed by a person, and the merge commit names them.
    for (const view of views.filter((one) => one.merge?.state === "merged")) {
      expect(view.merge?.allowed_by, view.ref).toEqual(expect.any(String));
      expect(fake.world.pulls.get(view.pull_request!.url)?.message, view.ref).toBe(`Allowed by ${view.merge?.allowed_by} through Sensei`);
    }
    // The one in front of the demo allowed some, and other people the rest.
    expect(views.some((view) => view.merge?.by_you === true)).toBe(true);
    expect(new Set(views.flatMap((view) => (view.merge?.allowed_at && !view.merge.by_you ? [view.merge.allowed_by] : []))).size).toBeGreaterThan(1);

    const waiting = views.find((view) => view.merge?.state === "waiting");
    expect(waiting?.merge).toMatchObject({ by_you: false, pull: { checks: "pending", checks_words: "Its checks are running." }, can: { allow: false, take_back: true } });
    // Twelve minutes ago, so it ends in a little under 24 hours.
    expect(Date.parse(waiting!.merge!.ends_at!) - Date.now()).toBe((24 * 60 - 12) * 60_000);
    const refused = views.find((view) => view.merge?.state === "refused");
    expect(refused?.merge).toMatchObject({ by_you: true, can: { allow: true } });
    // GitHub's words are long: they are cut on the page, and all of them can be read.
    expect(refused!.merge!.why!.length).toBeLessThanOrEqual(160);
    expect(refused!.merge!.why_whole!.length).toBeGreaterThan(160);
    // Sensei keeps 300 characters of them. The demo's are whole within that.
    expect(refused!.merge!.why_whole!.length).toBeLessThanOrEqual(300);
    expect(refused!.merge).toMatchObject({ because: "github", sentence: "GitHub would not merge it." });
    expect(views.find((view) => view.merge?.state === "lapsed")?.merge).toMatchObject({
      because: "head_moved",
      sentence: "The pull request got a new commit, so the allowance ended. Look at the new commit, then allow the merge again.",
      why: null,
      why_whole: null,
      can: { allow: true },
    });
    expect(views.filter((view) => view.merge?.state === "none").map((view) => view.merge?.pull.checks).sort()).toEqual(["failing", "passed", "passed"]);

    // One merged change is being reverted: someone asked through Sensei, and its pull request waits to be allowed.
    const back = views.filter((view) => view.revert?.state === "proposed");
    expect(back).toHaveLength(1);
    expect(back[0].revert).toMatchObject({ word: "Revert open", asked_by: "Dara Okafor", merge: { of: "revert", state: "none", can: { allow: true } } });
    // A revert that is only proposed lowers nothing.
    expect(ctx.data.line("dependency-updates").held ?? null).toBeNull();

    const merges = needsYou(ctx, 50, 0).items.filter((need) => need.kind === "merge");
    expect(merges.map((need) => need.id.split(":")[0]).sort()).toEqual(["merge", "merge", "merge", "merge", "merge", "revert"]);
    expect(merges.every((need) => need.line === "dependency-updates")).toBe(true);
    // The one that waits for its checks is not among them: nothing about it waits for a person.
    expect(merges.some((need) => need.kind === "merge" && need.merge.state === "waiting")).toBe(false);
    expect(session(ctx, "http://127.0.0.1:1", "t").needs_you).toBe(9);
  });

  it("has, among many lines, one that may merge, one a revert lowered, and one on its way to the offer", async () => {
    const { engine } = await demo("many");
    const { ctx } = engine;
    const all = floor(ctx, { limit: 200, cursor: 0 }).items;
    expect(all.filter((line) => line.merges !== null).map((line) => [line.id, line.merges?.to_allow])).toEqual([["billing-dependency-updates", 6]]);

    // One change of Translations was reverted before the demo opens, so Genba lowered it when it read that.
    const lowered = all.filter((line) => line.lowered !== null);
    expect(lowered.map((line) => line.id)).toEqual(["web-translations"]);
    const level = lineDetail(ctx, ctx.line("web-translations")!).level;
    expect(level).toMatchObject({ now: "opens", reverts: 1, lowered: { who: "You can raise it again." }, merge_note: null });
    expect(level?.lowered?.sentence).toMatch(/^The change of #\d+ was reverted, so Genba lowered this line\. It opens a pull request, and its merges are no longer offered\.$/);
    expect(level?.steps.find((step) => step.id === "merge")?.can).toBe("raise");
    expect(level?.history[0]).toMatchObject({ from: "merge", to: "opens", by: "revert" });
    // Its file still says merge: only what Genba keeps was lowered, and its open pull requests are not offered.
    expect(ctx.line("web-translations")?.line?.may).toBe("merge");
    expect(needsYou(ctx, 100, 0).items.filter((need) => need.kind === "merge").every((need) => need.line === "billing-dependency-updates")).toBe(true);
    expect(numbers(ctx, 30, null).pull_requests.reverted).toBe(1);

    // Missing tests opens pull requests that people merged, none reverted: it counts toward the offer of the top step.
    const tests = lineDetail(ctx, ctx.line("billing-missing-tests")!).level;
    expect(tests).toMatchObject({ now: "opens", offer: null, toward: { next: "merge", needed: 20 } });
    expect(tests?.toward?.in_a_row).toBeGreaterThanOrEqual(10);
    expect(tests?.sentence).toBe(`${tests?.toward?.in_a_row} of 20 pull requests in a row were merged by a person, with none reverted.`);
    // Merging is switched on for two of the four repositories: a line that opens pull requests elsewhere is not counted toward it.
    expect(lineDetail(ctx, ctx.line("app-release-train")!).level?.toward?.next).not.toBe("merge");
  });

  it("has a few made-up people and one question already handed to one of them, at any hour", async () => {
    for (const hour of [15, 0, 23]) {
      vi.setSystemTime(new Date(2026, 11, 4, hour, hour === 0 ? 5 : 0, 0));
      const { engine, fake } = await demo("floor");
      // Who the made-up Sensei says there is: one cannot answer, one has no name.
      const people = fake.world.people.filter((person) => !person.removed);
      expect(people.map((person) => [person.name, person.role])).toEqual([
        ["Ana Lima", "admin"],
        ["Dara Okafor", "developer"],
        ["Sam Reed", "admin"],
        ["Noor Haddad", "developer"],
        ["Kofi Mensah", "user"],
        [null, "developer"],
      ]);
      const needs = needsYou(engine.ctx, 50, 0);
      // The handed-on item is the last, and is not counted as yours.
      const last = needs.items.at(-1)!;
      expect(last).toMatchObject({ kind: "item", sentence: "#485 waits for Dara Okafor at Triage.", waits_for: { you: false, name: "Dara Okafor", sentence: "Dara Okafor was asked" } });
      expect(needs.for_others).toBe(1);
      expect(session(engine.ctx, "http://127.0.0.1:4800", "t").needs_you).toBe(needs.total - 1);
      // Asked four minutes before the demo opened, after the item began to wait.
      const asked = Date.parse(last.kind === "item" ? (last.waits_for.asked_at ?? "") : "");
      expect(Math.round((Date.now() - asked) / 60_000)).toBe(4);
      const [issues] = floor(engine.ctx, { limit: 50, cursor: 0 }).items;
      expect(issues.stations.map((station) => station.waits_for)).toEqual(["Dara Okafor", null, null]);
      // What waits for you is named first, as before.
      expect(issues.sentence).toBe("#482 waits for you at Review, and 1 more waits.");
      demos.pop()!.stop();
    }
  });

  it("shows a floor where things came out today when it is opened soon after midnight", async () => {
    vi.setSystemTime(new Date(2026, 11, 5, 0, 40, 0));
    const { engine } = await demo("floor");
    const lines = floor(engine.ctx, { limit: 10, cursor: 0 }).items;
    const scene = sceneOf("floor");
    for (const line of lines) {
      const said = scene.lines.find((one) => one.id === line.id)!.week[6];
      // Each of today's items started after midnight and was out before now.
      expect(line.out_today, line.id).toBe(said);
    }
    expect(lines.some((line) => line.out_today > 0)).toBe(true);

    const midnight = new Date(2026, 11, 5).getTime();
    const minute = 60_000;
    // In the first minutes there is room for none, and later in the day they are spread over the hours behind.
    expect(todayOf(midnight + 5 * minute, midnight)).toMatchObject({ brisk: false, to: midnight - 45 * minute });
    expect(todayOf(midnight + 40 * minute, midnight)).toEqual({ from: midnight + minute, to: midnight + 35 * minute, brisk: true });
    expect(todayOf(midnight + 15 * 60 * minute, midnight)).toEqual({ from: midnight + 6 * 60 * minute, to: midnight + 14 * 60 * minute + 10 * minute, brisk: false });
  });

  it.each([
    ["in the afternoon", new Date(2026, 11, 4, 15, 0, 0)],
    ["soon after midnight", new Date(2026, 11, 5, 0, 40, 0)],
    ["in the first minutes of a day", new Date(2026, 11, 5, 0, 5, 0)],
    ["late at night", new Date(2026, 11, 4, 23, 50, 0)],
  ])("shows a line that stopped itself, an offer, and what became of pull requests, right after it starts %s", async (_when, at) => {
    vi.setSystemTime(at);
    const { engine } = await demo("floor");
    const { ctx } = engine;
    const lines = floor(ctx, { limit: 10, cursor: 0 }).items;

    // The line stopped while Genba was open, an hour ago, at the station that failed.
    const checks = lines.find((line) => line.id === "fix-failing-checks");
    expect(checks?.stopped).toMatchObject({ station: "fix", sentence: "Fix failed the same way three times.", count: 3, late: false });
    expect(checks?.stopped?.items).toHaveLength(3);
    expect(Date.parse(checks?.stopped?.at ?? "")).toBe(at.getTime() - 58 * 60_000);
    expect(ctx.data.line("fix-failing-checks").stops).toHaveLength(1);

    // One line is offered its next step, with its own numbers, and nothing was raised.
    const bugs = lines.find((line) => line.id === "bugs-reproduced-first");
    expect(bugs?.offer).toMatchObject({ from: "asks", to: "draft", numbers: { corrected: 0, closed: 0 } });
    expect(bugs?.offer?.numbers.in_a_row).toBeGreaterThanOrEqual(20);
    expect(lineDetail(ctx, ctx.line("bugs-reproduced-first")!).level?.now).toBe("asks");
    expect(lines.filter((line) => line.offer !== null).map((line) => line.id)).toEqual(["bugs-reproduced-first"]);

    // Pull requests of every fate are there to open.
    const fates = new Set(ctx.store.recent("issues-to-prs").flatMap((item) => (item.pr_url ? fateOf(item.pull) : [])));
    expect([...fates].sort()).toEqual(["checks_failing", "closed", "merged", "open"]);
    const counted = numbers(ctx, 30, null).pull_requests;
    expect(counted).toMatchObject({ known: true, not_known: 0 });
    expect(counted.merged).toBeGreaterThan(20);
    expect(counted.closed).toBeGreaterThan(0);
    expect(counted.checks_failing).toBeGreaterThan(0);
    expect(counted.merged + counted.closed + counted.open).toBe(counted.opened);
  });

  it("has what the other pages show: what needs someone, the numbers, an answer that works", async () => {
    const { engine, fake } = await demo("floor");
    const needs = needsYou(engine.ctx, 50, 0);
    expect(needs.demo).toBe(true);
    expect(needs.items.map((need) => need.kind).sort()).toEqual(["item", "item", "line", "merge", "merge", "merge", "merge", "merge", "merge", "offer"]);
    // What holds an item up comes first, then offers and merges, then what waits for someone else.
    expect(needs.items.slice(0, 2).map((need) => need.kind).sort()).toEqual(["item", "line"]);
    expect(needs).toMatchObject({ total: 10, for_you: 9, for_others: 1 });
    const asked = needs.items.find((need) => need.kind === "item" && need.item.ref === "#485");
    expect(asked).toMatchObject({ question: { station: "triage" } });

    const week = numbers(engine.ctx, 7, null);
    expect(week.out_each_day.map((day) => day.out)).toEqual([7, 11, 10, 13, 11, 14, 16]);
    expect(week.where_items_go.came_out).toBe(82);

    const waits = needs.items.find((need) => need.kind === "item" && need.item.ref === "#482");
    await answerItem(engine, waits!.id, { decision: "approve" });
    // The push takes the fake a few seconds of its own clock.
    fake.advance(60);
    for (let round = 0; round < 3; round++) await engine.watcher.round();
    expect(engine.ctx.store.get(waits!.id)?.state).toBe("out");
    expect((await resumeLine(engine, "fix-failing-checks")).ok).toBe(true);
    expect(floor(engine.ctx, { limit: 50, cursor: 0 }).counts.stopped).toBe(0);
  });

  it("shows seventeen lines in the larger one, paged and searchable", async () => {
    const { engine } = await demo("many");
    const all = floor(engine.ctx, { limit: 200, cursor: 0 });
    expect(all.total).toBe(17);
    expect(all.counts).toEqual({ all: 17, needs_person: 2, stopped: 1, flowing: 12, quiet: 2, off: 0, not_pushed: 0 });
    // Seven days of each line are there, though the account's newest 200 runs hold only the last few.
    for (const line of all.items) expect(line.week, line.id).toEqual(sceneOf("many").lines.find((one) => one.id === line.id)?.week);
    expect(numbers(engine.ctx, 7, null).out_each_day.map((day) => day.out)).toEqual([33, 35, 38, 43, 46, 47, 59]);
    expect(new Set(all.items.map((line) => line.repo))).toEqual(new Set(["acme/app", "acme/web", "acme/billing", "acme/docs"]));
    expect(sceneOf("many").lines).toHaveLength(17);

    const first = floor(engine.ctx, { limit: 5, cursor: 0 });
    expect(first).toMatchObject({ total: 17, next: "5" });
    expect(first.items.map((line) => line.state)).toEqual(["needs_person", "needs_person", "stopped", "flowing", "flowing"]);
    expect(first.items).toHaveLength(5);
    const last = floor(engine.ctx, { limit: 5, cursor: 15 });
    expect(last.items).toHaveLength(2);
    expect(last.next).toBeNull();
    expect(floor(engine.ctx, { limit: 50, cursor: 0, state: "quiet" }).total).toBe(2);
    expect(floor(engine.ctx, { limit: 50, cursor: 0, q: "billing" }).items.map((line) => line.repo)).toEqual(["acme/billing", "acme/billing", "acme/billing", "acme/billing"]);
  });

  it("shows a server with made-up people at each level, a line that names who is asked, and its own made-up Sensei to sign in at", async () => {
    const started = await startDemo({ scene: "team", version: "0.1.0", env: { SENSEI_API_KEY: "amfs_a_real_looking_key_that_must_not_be_used_0000" }, feed: false, address: "http://127.0.0.1:4801" });
    demos.push(started);
    const { engine, fake } = started;
    const team = engine.ctx.team;
    expect(team?.config).toMatchObject({ url: "http://127.0.0.1:4801", https: false, repo: null });
    expect(engine.ctx.demo).toBe(true);
    const view = teamView(engine.ctx, team!, null);
    const people = Object.fromEntries(view.people.map((one) => [one.label, [one.level, one.signed, one.lowered]]));
    expect(people).toEqual({
      "Ana Lima": ["change", "never", false],
      "Dara Okafor": ["answer", "in", false],
      "Kofi Mensah": ["answer", "never", false],
      // Her role on Sensei answers nothing, so Sensei does not let her sign in here: she is not shown as signed in.
      "Noor Haddad": ["see", "cannot", false],
      "Sam Reed": ["see", "in", true],
    });
    expect(view.counts).toEqual({ see: 2, answer: 2, change: 1, signed_in: 2 });
    // Lines name who is asked, on the line and on a station, and each name is someone the made-up Sensei has.
    expect(view.asks.length).toBeGreaterThanOrEqual(2);
    for (const line of view.asks) for (const ask of line.asks) expect(ask.problem, ask.said).toBeNull();
    expect(view.asks.flatMap((line) => line.asks.map((ask) => ask.station === null)).sort()).toContain(false);
    expect(view.server).toMatchObject({ address: "http://127.0.0.1:4801", project: "Acme", lines: { kept: "folder" }, key: { ok: true } });
    // The made-up Sensei's own page lists who to sign in as, also someone of another account, who is refused.
    const started2 = await team!.begin("/");
    const to = new URL(started2.location);
    expect(to.origin + to.pathname).toBe("http://127.0.0.1:4801/demo-sensei/authorize");
    // As on Sensei, the browser is sent on to the consent page, kept under Genba's own address here.
    const sent = started.senseiPage?.("GET", "/authorize", to.searchParams);
    expect(sent?.status).toBe(302);
    const consent = new URL(sent?.location ?? "", "http://127.0.0.1:4801");
    expect(consent.pathname).toBe("/demo-sensei/oauth/consent");
    const page = started.senseiPage?.("GET", "/oauth/consent", consent.searchParams);
    expect(page?.status).toBe(200);
    for (const name of ["Ana Lima", "Dara Okafor", "Sam Reed", "Noor Haddad", "Lee Park"]) expect(page?.html).toContain(name);
    expect(page?.html).toContain("data-fake-sensei");
    // Picking someone whose role cannot connect stays on the made-up Sensei's page, as on Sensei.
    const noor = fake.world.people.find((one) => one.name === "Noor Haddad")!;
    const stays = started.senseiPage?.("GET", "/oauth/consent/decide", new URLSearchParams({ request: consent.searchParams.get("request") ?? "", decision: "approve", person: noor.id }));
    expect(stays).toMatchObject({ status: 403 });
    expect(stays?.location).toBeUndefined();
    expect(stays?.html).toContain("Your role can read runs but not start them. Ask an admin to connect this.");
    const lee = fake.world.people.find((one) => one.name === "Lee Park")!;
    const refused = await team!.finish(new URL(fake.oauth.approve(started2.location, lee.id)).searchParams, started2.flow).then(
      () => null,
      (problem: { code: string }) => problem.code,
    );
    expect(refused).toBe("other_account");
    // Kept in a made-up repository when asked to.
    const git = await startDemo({ scene: "team", version: "0.1.0", env: {}, feed: false, address: "http://127.0.0.1:4802", kept: "git" });
    demos.push(git);
    expect(git.engine.ctx.repo?.shown).toBe("github.com/acme/lines");
    expect(git.engine.ctx.lines().length).toBe(engine.ctx.lines().length);
    expect(teamView(git.engine.ctx, git.engine.ctx.team!, null).server.lines).toMatchObject({ kept: "git", where: "github.com/acme/lines", problem: null });
  });

  it("is marked as a demo everywhere, takes no key, and looks for none", async () => {
    // A key in the environment is not looked at: the demo talks to the fake in this process.
    const { engine, fake, dir } = await demo("floor", { SENSEI_API_KEY: "amfs_a_real_looking_key_that_must_not_be_used_0000", SENSEI_RUNS_URL: "https://runs.example.invalid" });
    const server = new GenbaServer(engine, { webDir: tempDir() });
    const address = await server.listen(0);
    try {
      const shown = session(engine.ctx, address, server.token);
      expect(shown).toMatchObject({ demo: true, credits_usd: 212.4, person: { name: "Ana Lima" }, sign_in: { state: "demo", sentence: "This is a demo. Everything shown is made up, and nothing reaches Sensei.", key_from: null } });
      expect(settings(engine.ctx, address)).toMatchObject({ sign_in: { state: "demo" }, telemetry: { never_sent: true } });
      for (const path of ["/api/session", "/api/floor", "/api/needs-you", "/api/numbers", "/api/settings", "/api/items", "/api/telemetry"]) {
        const answer = await fetch(`${address}${path}`);
        expect(answer.status, path).toBe(200);
        expect(answer.headers.get("x-genba-demo"), path).toBe("1");
        expect(await answer.text()).not.toContain("amfs_a_real_looking_key");
      }
      const refused = await fetch(`${address}/api/session/key`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-genba-token": server.token },
        body: JSON.stringify({ key: "amfs_a_real_looking_key_that_must_not_be_used_0000" }),
      });
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { error: { sentence: string } }).error.sentence).toBe("This is a demo, so it takes no key. Start Genba without --demo to sign in.");
    } finally {
      await server.close();
    }
    // Everything it asked went to the fake, with the fake's own made-up key.
    expect(engine.ctx.client?.url).toBe("https://sensei.demo.invalid");
    expect(fake.seen.length).toBeGreaterThan(50);
    expect(fake.key).not.toContain("real_looking");
    // Its lines and data are in a folder of its own, away from the person's, and it is removed at the end.
    expect(dir.startsWith(homedir())).toBe(false);
    expect(existsSync(dir)).toBe(true);
    demos.pop()?.stop();
    expect(existsSync(dir)).toBe(false);
  });
});
