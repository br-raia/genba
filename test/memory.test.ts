import { describe, expect, it } from "vitest";
import { planLine, turnOn } from "../src/actions/lines.js";
import { Hub } from "../src/engine/hub.js";
import { FloorStore } from "../src/floor/store.js";
import type { StationRef } from "../src/lines/compile.js";
import type { Run } from "../src/sensei/types.js";
import { Telemetry } from "../src/telemetry/telemetry.js";
import { engineFor, fakeWith, shapeLine, tempDir } from "./help.js";

const STATIONS: StationRef[] = [
  { id: "triage", name: "Triage", kind: "agent", step: "triage" },
  { id: "build", name: "Build", kind: "repo", step: "build" },
];

/** A run as Sensei's list gives it: the outline of its steps and nothing more. */
function run(n: number, status: "running" | "verified" | "failed"): Run {
  const at = new Date(Date.UTC(2026, 11, 1) + n * 60_000).toISOString();
  const finished = status === "running" ? null : new Date(Date.parse(at) + 30_000).toISOString();
  return {
    id: `run-${String(n).padStart(6, "0")}`,
    object: "run",
    agent: "genba-a-line",
    status,
    waiting_for: status === "running" ? "steps" : null,
    created_at: at,
    started_at: at,
    finished_at: finished,
    input: { issue: { number: n, title: `Issue ${n}` } },
    usage: { usd: 0.5, seconds: 20 },
    policy: {},
    result: {
      kind: "steps",
      steps: [
        { id: "triage", status: "done", output: { passes: true } },
        { id: "build", status: status === "running" ? "running" : status === "failed" ? "failed" : "verified" },
      ],
    },
    error: status === "failed" ? "step_failed: build" : null,
  } as unknown as Run;
}

describe("staying small", () => {
  it("keeps at most so many items, lets the oldest finished go first, and keeps their numbers", () => {
    const store = new FloorStore({ maxItems: 100, maxDetails: 10 });
    for (let n = 0; n < 1000; n++) store.take("a-line", run(n, n % 50 === 0 ? "running" : "verified"), STATIONS, "2026-12-01T00:00:00Z");
    expect(store.size).toBeLessThanOrEqual(100);
    // Items still on the line are never let go, however old.
    expect(store.live("a-line")).toHaveLength(20);
    expect(store.get("run-000000")?.state).toBe("working");
    expect(store.get("run-000001")).toBeUndefined();
    expect(store.get("run-000999")?.state).toBe("out");
    // What was let go still counts in the day's numbers.
    const out = ["2026-12-01", "2026-12-02"].reduce((sum, day) => sum + (store.bucket("a-line", day)?.out ?? 0), 0);
    expect(out).toBe(980);
    // An old run that shows up again in a list is not taken back in.
    expect(store.take("a-line", run(1, "verified"), STATIONS, "2026-12-01T00:00:00Z")).toBeNull();
    expect(store.all()).toHaveLength(store.size);
  });

  it("takes a run it already holds without doing anything when nothing moved", () => {
    const store = new FloorStore();
    const first = store.take("a-line", run(1, "running"), STATIONS, "2026-12-01T00:00:00Z");
    const again = store.take("a-line", run(1, "running"), STATIONS, "2026-12-01T00:05:00Z");
    expect(first).toMatchObject({ changed: true, fresh: true });
    expect(again).toMatchObject({ changed: false, fresh: false });
    expect(again?.item).toBe(first?.item);
  });

  it("counts an item once, however often it is read", () => {
    const store = new FloorStore();
    store.take("a-line", run(1, "running"), STATIONS, "x");
    store.take("a-line", run(1, "verified"), STATIONS, "x");
    store.take("a-line", { ...run(1, "verified"), usage: { usd: 0.7, seconds: 25 } } as Run, STATIONS, "x");
    expect(store.bucket("a-line", "2026-12-01")).toMatchObject({ items: 1, out: 1, usd: 0.7 });
  });

  it("keeps a bounded number of days for a line", () => {
    const store = new FloorStore({ days: 5 });
    for (let day = 0; day < 30; day++) store.take("a-line", run(day * 1440, "verified"), STATIONS, "x");
    const days = Array.from({ length: 30 }, (_, day) => new Date(Date.UTC(2026, 11, 1 + day)).toISOString().slice(0, 10));
    expect(days.filter((day) => store.bucket("a-line", day)).length).toBe(5);
  });

  it("keeps the last thousand usage events and counts the ones it let go", () => {
    const telemetry = new Telemetry({ dir: tempDir(), env: {}, demo: false, version: "0.0.0" });
    for (let n = 0; n < 1200; n++) telemetry.record("page.viewed", {}, { page: "floor" });
    expect(telemetry.list(5000, 0).total).toBe(1000);
    expect(telemetry.state()).toMatchObject({ recorded: 1200, waiting: 1000, dropped: 200 });
    telemetry.save();
  });

  it("sends changes that come close together as one message", async () => {
    const hub = new Hub();
    const got: string[][] = [];
    hub.listen((event) => event.type === "change" && got.push(event.topics));
    for (let n = 0; n < 500; n++) hub.changed("floor", `item:${n % 3}`);
    await new Promise((done) => setTimeout(done, 150));
    expect(got).toEqual([["floor", "item:0", "item:1", "item:2"]]);
    hub.close();
  });
});

describe("asking Sensei modestly", () => {
  it("does not read everything again each round", async () => {
    const fake = fakeWith({}, 40);
    const engine = engineFor(fake);
    await engine.connect();
    engine.ctx.folder.write("issues-to-prs", shapeLine({ limits: { at_once: 20 } }).text);
    await turnOn(engine, "issues-to-prs", (await planLine(engine, "issues-to-prs")).digest);
    fake.script("genba-issues-to-prs--triage", { end: "send_back", why: "Not clear." });
    for (let issue = 1; issue <= 40; issue++) {
      fake.label("acme/app", issue, "genba");
      fake.advance(40);
    }
    // A few rounds to take everything in: the list, the line's older items, the last three for the judge.
    for (let round = 0; round < 4; round++) await engine.watcher.round();
    expect(engine.ctx.store.size).toBe(40);

    // Then the stations of the line's last thirty finished items, two a round, for a station's time and cost.
    const catchUp = fake.seen.length;
    for (let round = 0; round < 15; round++) await engine.watcher.round();
    const single = fake.seen.slice(catchUp).filter((call) => /^GET \/v1\/runs\/[^/]+$/.test(call));
    expect(single.length).toBeLessThanOrEqual(30);
    expect(new Set(single).size).toBe(single.length);

    const before = fake.seen.length;
    for (let round = 0; round < 10; round++) await engine.watcher.round();
    const calls = fake.seen.slice(before);
    // Ten quiet rounds: the list of runs each time, the rules every other time, the four other lists once, and nothing for any single item.
    expect(calls.filter((call) => call === "GET /v1/runs")).toHaveLength(10);
    expect(calls.filter((call) => /^GET \/v1\/runs\/.+/.test(call))).toEqual([]);
    expect(calls.length).toBeLessThanOrEqual(10 + 5 + 2 * 4);
  });

  it("reads a waiting item's stations once, not every round", async () => {
    const fake = fakeWith();
    const engine = engineFor(fake);
    await engine.connect();
    engine.ctx.folder.write("issues-to-prs", shapeLine().text);
    await turnOn(engine, "issues-to-prs", (await planLine(engine, "issues-to-prs")).digest);
    fake.label("acme/app", 1, "genba");
    fake.advance(200);
    for (let round = 0; round < 3; round++) await engine.watcher.round();
    const before = fake.seen.length;
    for (let round = 0; round < 6; round++) await engine.watcher.round();
    expect(fake.seen.slice(before).filter((call) => /^GET \/v1\/runs\/.+/.test(call))).toEqual([]);
  });

  it("asks often while a page is open and seldom when none is", async () => {
    const fake = fakeWith();
    const engine = engineFor(fake, { watch: { fast_ms: 3000, slow_ms: 60_000 } });
    await engine.connect();
    await engine.watcher.round();
    expect(engine.watcher.wait()).toBe(60_000);
    const stop = engine.ctx.hub.listen(() => undefined);
    expect(engine.watcher.wait()).toBe(3000);
    stop();
    // Each round that fails makes the next one come later, up to a ceiling.
    fake.down = true;
    await engine.watcher.round();
    const first = engine.watcher.wait();
    await engine.watcher.round();
    expect(engine.watcher.wait()).toBeGreaterThan(first);
    expect(engine.ctx.stale).toBe("Genba cannot reach Sensei. Check the connection. What is shown may be old.");
    fake.down = false;
    await engine.watcher.round();
    expect(engine.ctx.stale).toBeNull();
  }, 30_000);
});
