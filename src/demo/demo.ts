/**
 * `genba --demo`: a Genba that talks to the fake Sensei in this process.
 * No key is looked for and nothing leaves the machine.
 *
 * The demo makes a past for its lines by doing what would have happened:
 * it sends each line to the fake as Genba does, then lets the fake's clock
 * run through eight days of labelled issues and answers. After that the
 * clock follows the real time, and new issues keep arriving.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Engine } from "../engine/engine.js";
import { FakeSensei } from "../fake/sensei.js";
import type { Kept, StepScript } from "../fake/world.js";
import type { KnownLine } from "../engine/context.js";
import { levelOf } from "../lines/levels.js";
import { lineAgent, lineOfAgent, stationAgent } from "../lines/names.js";
import { look, push } from "../lines/plan.js";
import { Limiter } from "../sensei/limiter.js";
import type { Env } from "../signin/config.js";
import { makeLinesRepo } from "../lines/git.js";
import { DEMO_SENSEI, type ServerConfig } from "../team/config.js";
import { AUTHORS, sceneOf, TITLES, type Scene, type SceneLine, type SceneName } from "./scenes.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** How far back the demo's past goes. */
const PAST = 8 * DAY;
/** How long an item that waits for a person when the demo opens worked before it got there, queues included. */
const WORK_KNOWN_S = 245;
/** The credit the demo's account shows once its past is made. */
const CREDIT_SHOWN_USD = 212.4;
/** A line that may merge gets no new issue while this many of its pull requests are open. */
const OPEN_AT_MOST = 6;
/** How often the demo looks whether a line wants a new issue. */
const FEED_EVERY = 10 * SECOND;

export interface DemoOptions {
  scene: SceneName;
  version: string;
  env: Env;
  /** False: no new issues arrive once the past is made. Tests use it. */
  feed?: boolean;
  /** For the demo of a server: the address it will be opened at, such as http://127.0.0.1:4747. */
  address?: string;
  /** For the demo of a server: "git" keeps its lines in a made-up repository on this machine. Left out: in a folder. */
  kept?: "folder" | "git";
}


export interface Demo {
  engine: Engine;
  fake: FakeSensei;
  /** The folder the demo's lines and data are in. It is removed on `stop`. */
  dir: string;
  /** What the demo does every few seconds while it runs: gives each line that has room a made-up issue. */
  feed(): void;
  stop(): void;
  /** In the demo of a server: answers the made-up Sensei's own page, which a person picks who they are on. */
  senseiPage?: (method: string, path: string, query: URLSearchParams) => { status: number; html?: string; location?: string } | null;
}

/** What becomes of an item the demo starts. */
type End = "out" | "sent_back" | "rejected" | "failed" | "waits" | "asks" | "works";

/**
 * What became of the merge of a pull request before the demo opens, on a
 * line that may merge. `open`: nobody allowed it. `waiting`: allowed, its
 * checks still run. `failing`: its checks fail. `refused`: GitHub would
 * not. `lapsed`: it got a new commit after it was allowed. `merged`: a
 * person allowed it and GitHub merged it. `revert`: merged, and a pull
 * request that reverts it is open. `reverted`: merged, and reverted.
 */
type MergeRole = "open" | "waiting" | "failing" | "refused" | "lapsed" | "merged" | "revert" | "reverted";

/** The newest pull request first. The ones after the list are merged. */
const MERGES: Record<NonNullable<SceneLine["merges"]>, MergeRole[]> = {
  shown: ["open", "waiting", "failing", "refused", "open", "lapsed", "merged", "merged", "revert"],
  lowered: ["open", "waiting", "merged", "merged", "merged", "merged", "reverted"],
};

/** What the made-up GitHub says when it will not merge. Long, as such words are, and within the 300 characters Sensei keeps of them. */
const REFUSED_WITH =
  "Pull request is not mergeable: the base branch main requires 1 approving review from a code owner, and the review by ines asks for changes. " +
  "The branch is 3 commits behind main and must be up to date before merging. See the branch protection rules of acme/app.";

/** How long after the demo opens the checks of the pull request that waits pass, so its merge can be watched. */
const CHECKS_PASS_AFTER = 20 * MINUTE;

interface Planned {
  at: number;
  line: SceneLine;
  end: End;
  /** Works only a few seconds and is answered at once, so it is out minutes after it started. */
  brisk?: boolean;
  number?: number;
  title?: string;
  why?: string;
  /** What becomes of its pull request, where the scene wants one to show. */
  fate?: "closed" | "failing";
  /** On a line that may merge: what becomes of the merge of its pull request. */
  merge?: MergeRole;
  /** Not an item: Genba looks at the line here, as it did while this happened. */
  look?: "before" | "after";
}

/** A small random source that gives the same numbers on every start, so the demo looks the same each time. */
function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const SENT_BACK = ["The issue does not say how to see the problem.", "It is two pieces of work, not one.", "It does not say what should happen instead."];
const SUMMARIES = [
  "Changed the one place the issue names, and added a test for it.",
  "Fixed the cause in the shared helper, and added a test that failed before.",
  "Made the change the issue asks for. Two tests were updated to match.",
];
const FILES = ["src/orders/total.ts", "src/orders/total.test.ts", "src/export/rows.ts", "src/export/rows.test.ts", "src/lib/dates.ts", "src/lib/dates.test.ts", "src/ui/Table.tsx"];

class Driver {
  readonly #fake: FakeSensei;
  /** When the demo opens. What happened before it is laid out against this. */
  readonly #opens: number;
  /** The people who allow merges beside the one in front of the demo, by id. */
  readonly #others: string[];
  readonly #random = randomFrom(20261204);
  /** The lines that may merge draw from their own source, so the other lines look as they did before there was merging. */
  readonly #apart = randomFrom(20261205);
  #draw = this.#random;
  #titles = 0;
  #apartTitles = 0;
  #allowed = 0;

  constructor(fake: FakeSensei, scene: Scene, opens: number) {
    this.#fake = fake;
    this.#opens = opens;
    const can = (scene.people ?? []).filter((one) => one.name && (one.role === "developer" || one.role === "admin") && !one.lowered && !one.account);
    this.#others = can.flatMap((one) => fake.world.people.find((known) => known.name === one.name && !known.removed)?.id ?? []);
  }

  #between(low: number, high: number): number {
    return low + this.#draw() * (high - low);
  }

  #pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.#draw() * list.length)];
  }

  /**
   * Does with a pull request what the scene says became of its merge, once
   * its item is out: a person allows it through Sensei's own route, and
   * the made-up GitHub does the rest. Nothing is done after the demo opens
   * but the checks of the one that waits, which pass a while later.
   */
  #mergeAs(where: string, number: number, role: MergeRole): void {
    const fake = this.#fake;
    const { world, merging } = fake;
    const { clock } = world;
    const opens = this.#opens;
    // The one in front of the demo allowed every second one: null is the key's own person.
    const turn = this.#allowed++;
    const other = this.#others.length > 0 ? this.#others[turn % this.#others.length] : null;
    const who = turn % 2 === 0 ? null : other;
    const wait = this.#between(5, 40) * MINUTE;
    const as = (person: string | null, act: () => void): void => {
      world.acting = person;
      try {
        act();
      } catch {
        // The person in front of the demo did it first, or it can no longer be done.
      } finally {
        world.acting = null;
      }
    };
    /** `ms` from now on the made-up clock, and never after the demo opens. */
    const after = (ms: number, act: () => void): void => clock.later(Math.max(SECOND, Math.min(ms, opens - 20 * SECOND - clock.now)), act);
    const at = (time: number, act: () => void): void => after(time - clock.now, act);

    const out = (kept: Kept): void => {
      const id = kept.run.id;
      const url = kept.pull as string;
      const allow = (person: string | null, of?: "revert"): void => as(person, () => merging.allow(id, of ? { of } : {}));
      const checks = (to: "pending" | "passed" | "failing"): void => as(null, () => fake.pull(url, null, to));
      if (role === "failing") checks("failing");
      if (role === "waiting") {
        checks("pending");
        at(opens - 12 * MINUTE, () => allow(other));
        clock.later(Math.max(SECOND, opens + CHECKS_PASS_AFTER - clock.now), () => {
          if (world.pulls.get(url)?.state === "open") checks("passed");
        });
      }
      if (role === "refused") {
        checks("pending");
        at(opens - 3 * HOUR, () => {
          allow(null);
          after(MINUTE, () => {
            as(null, () => merging.refuse(url, REFUSED_WITH));
            checks("passed");
          });
        });
      }
      if (role === "lapsed") {
        checks("pending");
        after(10 * MINUTE, () => {
          allow(other);
          after(15 * MINUTE, () => {
            as(null, () => merging.push(url));
            checks("passed");
          });
        });
      }
      if (role === "merged" || role === "revert" || role === "reverted") {
        after(wait, () => {
          allow(who);
          // Someone asked for the change to be reverted. Its pull request waits to be allowed.
          if (role === "revert") at(opens - 35 * MINUTE, () => as(other, () => merging.revert(id)));
          if (role === "reverted") {
            after(3 * HOUR, () => {
              as(other, () => merging.revert(id));
              after(10 * MINUTE, () => allow(null, "revert"));
            });
          }
        });
      }
    };

    let looks = 0;
    const look = (): void => {
      looks += 1;
      const kept = [...world.runs.values()].find((one) => !one.run.parent_run_id && one.item?.where === where && one.item.number === number);
      if (kept?.pull && !world.open.has(kept.run.id)) out(kept);
      else if (looks < 400) clock.later(10 * SECOND, look);
    };
    clock.later(10 * SECOND, look);
  }

  /** What the line's stations do with one item. `live` items work long enough to be watched, and `quick` ones only just. */
  #scripts(line: SceneLine, number: number, plan: Planned, live: boolean, quick: boolean): void {
    const fake = this.#fake;
    // An item the scene says has waited so long works a known time, so the wait comes out as said.
    const known = plan.end === "waits" && !live;
    const first: StepScript = {
      seconds: known ? 40 : Math.round(quick ? this.#between(5, 8) : live ? this.#between(25, 50) : this.#between(20, 60)),
      usd: Math.round(this.#between(4, 16)) / 100,
      summary: "The issue says what is wanted and how to tell it is done.",
      evidence: ["Read the issue and its comments"],
    };
    if (plan.end === "sent_back") Object.assign(first, { end: "send_back", why: this.#pick(SENT_BACK), summary: "The issue is not ready to be worked on." });
    if (plan.end === "asks") {
      Object.assign(first, { end: "ask", ask: { tool: "github", action: "create_comment", why: plan.why ?? "It wants to ask the author a question." } });
    }
    fake.script(stationAgent(line.id, line.first), first, number);
    if (!line.changes) return;

    const tests = Math.round(this.#between(140, 320));
    const files = [0, 1].map((offset) => ({ path: FILES[(number * 2 + offset) % FILES.length], added: Math.round(this.#between(3, 40)), removed: Math.round(this.#between(0, 12)) }));
    const change: StepScript = {
      seconds: known ? WORK_KNOWN_S - 45 : Math.round(quick ? this.#between(14, 22) : live ? this.#between(240, 480) : this.#between(120, 400)),
      usd: Math.round(this.#between(40, 140)) / 100,
      summary: this.#pick(SUMMARIES),
      check: checkSaid(tests, this.#random() >= 0.3),
      files,
      doing: ["Reading the code", "Writing the change", "Running the tests"],
    };
    if (plan.end === "failed") Object.assign(change, { end: "fail", why: plan.why ?? "The tests could not start.", seconds: 45, usd: 0.18 });
    // Most pull requests are merged within hours. Some are closed, some stay open with failing checks, the rest stay open.
    // On a line that may merge nobody merges by hand: each waits for a person to allow it.
    const fate = line.merges ? 1 : this.#random();
    const steady = line.steady === true;
    if (fate < 0.8) change.fate = { after_s: Math.round(this.#between(1, 8) * 3600), state: "merged" };
    else if (fate < 0.88) change.fate = { after_s: Math.round(this.#between(2, 20) * 3600), state: steady ? "merged" : "closed" };
    else if (fate < 0.93 && !steady) change.fate = { checks: "failing" };
    if (plan.fate === "closed") change.fate = { after_s: 3 * 3600, state: "closed" };
    if (plan.fate === "failing") change.fate = { checks: "failing" };
    fake.script(stationAgent(line.id, line.changes), change, number);
  }

  /** A made-up issue gets the line's label, as if someone had put it there. Answers the issue's number. */
  start(plan: Planned, live = false, quick = false): number {
    const fake = this.#fake;
    const { line } = plan;
    this.#draw = line.merges ? this.#apart : this.#random;
    const taken = fake.world.issues.get(line.repo)?.some((issue) => issue.number === plan.number) ?? false;
    // Issues and pull requests share their numbers, as on GitHub.
    const number = plan.number !== undefined && !taken ? plan.number : fake.world.nextPull(line.repo);
    fake.issue(line.repo, {
      number,
      title: plan.title ?? (line.merges ? (line.titles ?? TITLES)[this.#apartTitles++ % (line.titles ?? TITLES).length] : TITLES[this.#titles++ % TITLES.length]),
      body: "This issue is made up for the demo.\n\nIt says what is wrong, what should happen instead, and how to see it.",
      author: AUTHORS[number % AUTHORS.length],
    });
    this.#scripts(line, number, plan, live, quick);
    fake.label(line.repo, number, line.label);
    if (plan.merge) this.#mergeAs(line.repo, number, plan.merge);
    if (line.person && (plan.end === "out" || plan.end === "rejected")) {
      // Someone answers: soon on a line that flows while it is watched, after a while in the past.
      const after = live ? 3 : this.#between(2, 20) * 60;
      this.#answerWhenAsked(line.repo, number, plan.end === "out" ? "approve" : "reject", after);
    }
    return number;
  }

  #answerWhenAsked(where: string, number: number, decision: "approve" | "reject", afterSeconds: number): void {
    const { world, runs } = this.#fake;
    let looks = 0;
    const look = (): void => {
      looks += 1;
      const kept = [...world.open].map((id) => world.runs.get(id)).find((one) => one?.item?.where === where && one.item.number === number);
      if (kept?.run.status === "waiting") {
        world.clock.later(afterSeconds * SECOND, () => {
          try {
            runs.answer(kept.run.id, decision, undefined);
          } catch {
            // The person in front of the demo answered first.
          }
        });
      } else if (looks < 400) {
        world.clock.later(10 * SECOND, look);
      }
    };
    world.clock.later(10 * SECOND, look);
  }
}

/**
 * When today's items started, so that each came out before now and after
 * midnight: the floor counts a day from midnight, and a demo opened at
 * night should not show a floor where nothing came out.
 *
 * Later in the day they are spread over the hours behind. In the first
 * two hours there is no room for an item that works for minutes and waits
 * for a person, so they are brisk ones. In the first quarter of an hour
 * there is room for none: they fall on yesterday.
 */
export function todayOf(now: number, midnight: number): { from: number; to: number; brisk: boolean } {
  const into = now - midnight;
  if (into > 2 * HOUR) return { from: Math.max(midnight + MINUTE, now - 9 * HOUR), to: now - 50 * MINUTE, brisk: false };
  if (into >= 15 * MINUTE) return { from: midnight + MINUTE, to: now - 5 * MINUTE, brisk: true };
  return { from: now - 9 * HOUR, to: now - 50 * MINUTE, brisk: false };
}

/** What happened on a line over the last seven days, and what it is doing now. */
function planOf(line: SceneLine, now: number, random: () => number): Planned[] {
  const plans: Planned[] = [];
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  line.week.forEach((out, index) => {
    const daysAgo = 6 - index;
    const day = midnight.getTime() - daysAgo * DAY;
    let from = day + 9 * HOUR;
    let to = day + 18 * HOUR;
    const brisk = daysAgo === 0 && todayOf(now, day).brisk;
    if (daysAgo === 0) ({ from, to } = todayOf(now, day));
    const ends: End[] = Array.from({ length: out }, () => "out");
    if (out > 0 && random() < 0.5) ends.splice(Math.floor(random() * ends.length), 0, "sent_back");
    let spare = 0;
    if (out > 2 && line.person && random() < 0.25) {
      const at = Math.floor(random() * ends.length);
      // On a steady line nobody said no. The number it would have used is still drawn, so the other lines look as before.
      if (line.steady) spare = 1;
      else ends.splice(at, 0, "rejected");
    }
    // A line that shows what became of its pull requests has one closed three days ago, and one whose checks fail since the day before yesterday.
    const shown = line.fates && daysAgo === 3 ? "closed" : line.fates && daysAgo === 2 ? "failing" : undefined;
    const first = ends.indexOf("out");
    ends.forEach((end, place) => plans.push({ at: from + ((place + 0.2 + random() * 0.6) / ends.length) * (to - from), line, end, brisk, fate: place === first ? shown : undefined }));
    for (; spare > 0; spare--) random();
  });

  const work = WORK_KNOWN_S * SECOND;
  if (line.mood === "needs_person" && line.waits) {
    plans.push({ at: now - line.waits.minutes * MINUTE - work, line, end: "waits", number: line.waits.number, title: line.waits.title });
  }
  if (line.mood === "needs_person" && line.asks) {
    plans.push({ at: now - line.asks.minutes * MINUTE - MINUTE, line, end: "asks", number: line.asks.number, title: line.asks.title, why: line.asks.why });
  }
  if (line.mood === "stopped") {
    // Genba was open while the line failed: it looks before the first failure and after the third, and stops the line then.
    plans.push({ at: now - 190 * MINUTE, line, end: "failed", look: "before" });
    for (const ago of [185, 122, 64]) plans.push({ at: now - ago * MINUTE, line, end: "failed", why: line.fails_with });
    plans.push({ at: now - 58 * MINUTE, line, end: "failed", look: "after" });
  }
  if (line.mood === "flowing") plans.push({ at: now - 100 * SECOND, line, end: "works" });
  return plans;
}

/** The first issue number of a repository, so that the numbers a scene names are still free when their time comes. */
function firstNumber(scene: Scene, repo: string, plans: Planned[]): number {
  const named = scene.lines.flatMap((line) => (line.repo === repo ? [line.waits?.number, line.asks?.number] : [])).filter((one): one is number => one !== undefined);
  const mine = plans.filter((plan) => plan.line.repo === repo).length;
  // Each item takes at most two numbers: its issue and its pull request.
  return named.length > 0 ? Math.max(1, Math.min(...named) - 2 * mine - 12) : 40 + ((repo.length * 37) % 90);
}

export async function startDemo(options: DemoOptions): Promise<Demo> {
  const dir = mkdtempSync(join(tmpdir(), "genba-demo-"));
  try {
    return await demoIn(dir, options);
  } catch (thrown) {
    // A demo that could not start leaves nothing behind.
    rmSync(dir, { recursive: true, force: true });
    throw thrown;
  }
}

async function demoIn(dir: string, options: DemoOptions): Promise<Demo> {
  const now = Date.now();
  const scene = sceneOf(options.scene);
  const fake = new FakeSensei({ start: now - PAST });
  for (const repo of scene.repos) fake.repo(repo);
  for (const repo of scene.token_repos ?? []) fake.repo(repo, "token");
  // An admin switched merging on for these, in Sensei, before the demo's past begins.
  for (const repo of scene.merging ?? []) fake.merging.switch(repo);
  // The account's made-up people are there before Genba connects, as on an account that has them.
  for (const person of scene.people ?? []) fake.person(person);
  // Eight days of seventeen lines cost more than the credit shown, so the past is made with plenty.
  fake.world.credits_usd = 1_000_000;

  // The demo of a server is a server in every way but two: it listens on this machine, and its Sensei is made up.
  let server: ServerConfig | undefined;
  if (scene.server) {
    const address = new URL(options.address ?? "");
    // A repository of the demo is a folder beside its lines, shown under a made-up address.
    const repo =
      options.kept === "git"
        ? { url: makeLinesRepo(join(dir, "repository"), scene.lines.map((line) => ({ id: line.id, text: line.text }))), shown: "github.com/acme/lines", token: null, branch: "main", folder: "" }
        : null;
    // Its secret is made new at each start and kept nowhere.
    server = { url: address.origin, origin: address.origin, host: address.host, https: false, secret: randomBytes(32).toString("base64url"), behindProxy: false, repo };
    fake.oauth.base = DEMO_SENSEI;
  }

  // While the past is made, Genba's clock is the fake's, so what it writes down then has the time it happened at.
  let past = true;
  const engine = new Engine({
    dir,
    dataDir: join(dir, ".genba"),
    now: () => new Date(past ? fake.world.clock.now : Date.now()),
    demo: true,
    version: options.version,
    env: options.env,
    // The demo's own folder stands in for the home folder, so no real one is ever read or written.
    home: dir,
    fetch: fake.fetch,
    demoKey: fake.key,
    demoSignedOut: scene.signed_out === true,
    // The fake is in this process, so there is nobody to go easy on.
    limiter: new Limiter({ perSecond: 10_000, burst: 10_000 }),
    ...(server ? { server, senseiPages: `${server.url}${DEMO_SENSEI}` } : {}),
  });
  const { ctx } = engine;
  await engine.connect();
  // Lines kept in a repository are read from it, as a server does when it starts.
  if (ctx.repo) await engine.readLines();

  // Each line is sent to the fake the way turning it on sends it, eight days ago.
  for (const line of scene.lines) {
    const client = ctx.must();
    if (!ctx.repo) ctx.folder.write(line.id, line.text);
    const compiled = ctx.line(line.id)?.compiled;
    if (!compiled) throw new Error(`The demo's line ${line.id} does not compile.`);
    const pushed = await push(client, compiled, await look(client, compiled, ctx.have), ctx.have, fake.world.clock.iso());
    // What the line may do is written down as turning it on writes it.
    const level = levelOf(ctx.line(line.id)?.line);
    const allowed = level ? { level, levels: [{ at: fake.world.clock.iso(), from: null, to: level, by: "file" as const, numbers: null }] } : {};
    ctx.data.setLine(line.id, { pushed, on: true, paused: null, failures_after: null, ...allowed });
  }

  // A station nobody scripted works a short while, so a try of a line made here can be watched.
  fake.world.unscripted = (kind, issue) => unscripted(kind, issue ?? 0);

  // Issues that wait when the demo opens came in over the last days, the newest an hour ago.
  const waiting = scene.waiting ?? [];
  waiting.forEach((issue, at) => {
    fake.world.clock.advanceTo(now - (waiting.length - at) * 5 * HOUR + 4 * HOUR);
    fake.issue(issue.repo, {
      number: issue.number,
      title: issue.title,
      labels: issue.labels,
      author: issue.author,
      author_may_ask: issue.why_not === undefined,
      why_not: issue.why_not ?? null,
      body: "This issue is made up for the demo.\n\nIt says what is wrong, what should happen instead, and how to see it.",
    });
  });

  const driver = new Driver(fake, scene, now);
  const random = randomFrom(482);
  const plans = scene.lines.flatMap((line) => planOf(line, now, random)).sort((a, b) => a.at - b.at);
  // On a line that may merge, the newest pull requests are the ones whose merge is still to be seen.
  for (const line of scene.lines) {
    if (!line.merges) continue;
    const roles = MERGES[line.merges];
    const outs = plans.filter((plan) => plan.line === line && plan.end === "out").sort((a, b) => b.at - a.at);
    outs.forEach((plan, at) => (plan.merge = roles[at] ?? "merged"));
  }
  const numbered = new Set<string>();
  /** The issue of each line's item that asks before it acts. */
  const asking = new Map<string, number>();
  const hand = handing(scene, fake, now, asking);
  for (const plan of plans) {
    hand(plan.at);
    fake.world.clock.advanceTo(plan.at);
    if (plan.look) {
      // A few looks are enough to read the three items that failed and stop the line.
      for (let round = 0; round < (plan.look === "before" ? 1 : 12); round++) {
        await engine.watcher.round();
        if (plan.look === "after" && ctx.data.line(plan.line.id).paused) break;
      }
      continue;
    }
    if (!numbered.has(plan.line.repo)) {
      numbered.add(plan.line.repo);
      plan.number ??= firstNumber(scene, plan.line.repo, plans);
    }
    const number = driver.start(plan, plan.end === "works" || plan.brisk === true, plan.brisk === true);
    // The number may be another than the scene names, when that one was taken by then.
    if (plan.end === "asks") asking.set(plan.line.id, number);
  }
  hand(now);
  fake.world.clock.advanceTo(now);
  past = false;
  fake.world.credits_usd = CREDIT_SHOWN_USD;
  if (ctx.client) ctx.me = await ctx.client.me().catch(() => null);
  fake.followRealTime();
  // A server reads its repository every minute, so the page says it was read just now.
  if (ctx.repo) await engine.readLines();
  if (ctx.team) await seat(engine, fake, scene);

  const feeder = options.feed === false ? undefined : setInterval(() => feed(scene, engine, fake, driver), FEED_EVERY);
  feeder?.unref();

  return {
    engine,
    fake,
    dir,
    feed: () => feed(scene, engine, fake, driver),
    ...(server
      ? {
          senseiPage: (method: string, path: string, query: URLSearchParams) => {
            const answer = fake.page(method, path, query);
            return answer.status === 404 ? null : { status: answer.status, html: answer.html, location: answer.headers?.location };
          },
        }
      : {}),
    stop: () => {
      clearInterval(feeder);
      engine.close();
      // Only the folder this demo made is removed.
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/**
 * The demo of a server opens with some of its people signed in already,
 * each through the same sign-in a browser goes through, and with the one
 * the scene says an admin lowered.
 */
async function seat(engine: Engine, fake: FakeSensei, scene: Scene): Promise<void> {
  const team = engine.ctx.team;
  if (!team) return;
  for (const one of scene.people ?? []) {
    const person = fake.world.people.find((known) => known.name === one.name);
    if (!person) continue;
    if (one.signed_in) {
      const { location, flow } = await team.begin("/");
      const back = new URL(fake.oauth.approve(location, person.id));
      await team.finish(back.searchParams, flow);
    }
    if (one.lowered) team.lower(person.id, "see");
  }
}

/**
 * Hands on the questions the scene says were handed on, at the time it
 * says, the way a person would have: through Sensei's own route, so the
 * item's timeline holds it. The made-up clock only goes forward, so this
 * is called as the past is laid out, with the time laid out so far, and
 * once more at the end.
 */
function handing(scene: Scene, fake: FakeSensei, now: number, asking: Map<string, number>): (until: number) => void {
  const left = scene.lines.flatMap((line) => (line.asks?.handed ? [{ line, at: now - line.asks.handed.minutes * MINUTE, ...line.asks.handed }] : [])).sort((a, b) => a.at - b.at);
  return (until) => {
    while (left.length > 0 && left[0].at <= until) {
      const one = left[0];
      const person = fake.world.people.find((known) => known.name === one.to && !known.removed);
      const number = asking.get(one.line.id);
      const kept = [...fake.world.open].map((id) => fake.world.runs.get(id)).find((run) => run?.item?.where === one.line.repo && run.item.number === number);
      if (!person || !kept) throw new Error(`The demo cannot hand the question of ${one.line.id} to ${one.to}.`);
      fake.world.clock.advanceTo(one.at);
      fake.runs.ask(kept.run.id, person.id, one.note);
      left.shift();
    }
  };
}

/**
 * The check of a change, in the words Sensei says it in. Most are proven by a
 * new test. Some only show that the tests that were there still pass.
 */
function checkSaid(tests: number, proven: boolean): NonNullable<StepScript["check"]> {
  return proven
    ? { summary: `${tests} existing tests pass. 1 new test passes, and fails without the change.`, level: "proven", label: "Verified" }
    : { summary: `${tests} existing tests pass. 1 new test passes, but it passes without the change too, so it does not check it.`, level: "existing_only", label: "Existing tests pass" };
}

/** What a station does in the demo when the scene says nothing about it: a few seconds of work that passes. */
function unscripted(kind: "agent" | "repo" | "steps", issue: number): StepScript {
  if (kind !== "repo") {
    return {
      seconds: 4 + (issue % 3),
      usd: 0.04 + (issue % 5) / 100,
      summary: "The issue says what is wanted and how to tell it is done.",
      evidence: ["Read the issue and its comments"],
    };
  }
  return {
    seconds: 9 + (issue % 4) * 2,
    usd: 0.52 + (issue % 7) * 0.09,
    summary: SUMMARIES[issue % SUMMARIES.length],
    check: checkSaid(180 + (issue % 9) * 14, issue % 3 !== 0),
    files: [0, 1].map((offset) => ({ path: FILES[(issue * 2 + offset) % FILES.length], added: 6 + ((issue * 7 + offset * 5) % 30), removed: (issue + offset * 3) % 9 })),
    doing: ["Reading the code", "Writing the change", "Running the tests"],
  };
}

/** A line the person in front of the demo made, as the driver needs it. Null: the line cannot be given issues. */
function madeLine(known: KnownLine | undefined, repo: string, label: string): SceneLine | null {
  const first = known?.stations.find((station) => station.kind !== "person");
  if (!known || !first) return null;
  return {
    id: known.id,
    text: "",
    repo,
    label,
    first: first.id,
    changes: known.stations.find((station) => station.kind === "repo")?.id ?? null,
    person: known.stations.some((station) => station.kind === "person"),
    mood: "flowing",
    week: [],
  };
}

/** Whether a line ever had an issue of its own. A try is not one. */
export function hadAnIssue(engine: Engine, line: string): boolean {
  const store = engine.ctx.store;
  return store.live(line).length > 0 || store.recent(line).length > 0 || store.totals(line).items > 0;
}

/** How many issues the demo gave each line a person made in it. */
const fed = new WeakMap<Engine, Map<string, number>>();

/**
 * A line made in the demo gets a made-up issue now and then, so it has work
 * to show. Its first issue is quick and waits for the person at the end.
 */
function feedMade(scene: Scene, engine: Engine, fake: FakeSensei, driver: Driver): void {
  const counts = fed.get(engine) ?? new Map<string, number>();
  fed.set(engine, counts);
  for (const rule of fake.rules.list()) {
    const id = lineOfAgent(rule.start?.agent);
    if (!id || rule.paused || scene.lines.some((line) => line.id === id) || fake.world.busy() >= 16) continue;
    const line = madeLine(engine.ctx.line(id), rule.source.where, rule.when.label);
    const given = counts.get(id) ?? 0;
    if (!line || rule.today.live + rule.today.waiting >= Math.min(2, rule.at_once)) continue;
    // The first issue of a line is the person's to give: the demo adds its own only once the line has had one.
    if (given === 0 && !hadAnIssue(engine, id)) continue;
    counts.set(id, given + 1);
    // Every third waits for the person in front of the demo. The others are answered for them.
    driver.start({ at: Date.now(), line, end: given % 3 === 0 ? "waits" : "out" }, true, given < 2);
  }
}

/** Puts a new made-up issue on each line that has room for one, so the floor keeps moving. */
function feed(scene: Scene, engine: Engine, fake: FakeSensei, driver: Driver): void {
  fake.tick();
  feedMade(scene, engine, fake, driver);
  const rules = fake.rules.list();
  for (const line of scene.lines) {
    const rule = rules.find((one) => one.start?.agent === lineAgent(line.id));
    // A line someone paused or turned off gets nothing, as on Sensei.
    if (!rule || rule.paused || fake.world.busy() >= 16) continue;
    const here = rule.today.live + rule.today.waiting;
    // The pull requests of a line that may merge stay open until someone allows them, so it gets no more while a few wait.
    const open = line.merges ? engine.ctx.store.withOpenPull().filter((item) => item.line === line.id).length : 0;
    if (line.mood === "flowing" && open >= OPEN_AT_MOST) continue;
    if (line.mood === "flowing" && here < (scene.name === "floor" ? 2 : 1)) {
      driver.start({ at: Date.now(), line, end: Math.random() < 0.12 ? "sent_back" : "out" }, true);
    } else if (line.mood === "needs_person" && here < rule.at_once + 1) {
      // These wait for the person in front of the demo: nobody else answers them.
      driver.start({ at: Date.now(), line, end: "waits" }, true);
    } else if (line.mood === "stopped" && here < 1 && engine.ctx.data.line(line.id).failures_after !== null) {
      // The line was resumed: what broke it is taken to be fixed.
      driver.start({ at: Date.now(), line, end: "out" }, true);
    }
  }
}
