import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startDemo, type Demo } from "../src/demo/demo.js";
import { FAKE_KEY } from "../src/fake/sensei.js";
import { EVENT_KINDS, type TelemetryEvent } from "../src/shared/telemetry.js";
import { ALLOWED_FIELDS, Telemetry } from "../src/telemetry/telemetry.js";
import { clientFor, engineFor, fakeWith, shapeLine, startGenba, tempDir, type Genba } from "./help.js";

let open: Genba[] = [];
let demos: Demo[] = [];
afterEach(async () => {
  for (const genba of open) await genba.close();
  for (const demo of demos) demo.stop();
  open = [];
  demos = [];
});

function telemetry(env: Record<string, string> = {}, demo = false, now = () => new Date("2026-12-04T10:00:00Z")): Telemetry {
  return new Telemetry({ dir: tempDir(), env, demo, version: "0.1.0", now });
}

const events = (one: Telemetry): TelemetryEvent[] => one.list(1000, 0).items;

describe("what an event holds", () => {
  it("has an id, a time, a kind, the ids of what it is about, and a little data", () => {
    const one = telemetry();
    one.record("item.answered", { line: "issues-to-prs", rule_id: "0f7c1a9e-0000-4000-8000-000000000001", run_id: "0b6f1a9e-0000-4000-8000-000000000002", station: "review" }, { decision: "approve", waited_s: 2280.4 });
    expect(events(one)).toEqual([
      {
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        at: "2026-12-04T10:00:00.000Z",
        kind: "item.answered",
        line: "issues-to-prs",
        rule_id: "0f7c1a9e-0000-4000-8000-000000000001",
        run_id: "0b6f1a9e-0000-4000-8000-000000000002",
        station: "review",
        data: { decision: "approve", waited_s: 2280.4 },
        sent: "waiting",
      },
    ]);
  });

  it("knows every kind the product records, and no other", () => {
    expect([...EVENT_KINDS].sort()).toEqual(
      [
        "genba.started", "line.created", "line.changed", "line.turned_on", "line.turned_off", "line.paused", "line.resumed", "line.tried",
        "item.sent", "item.answered", "item.asked", "item.said", "item.cancelled", "item.outcome", "stop_all", "limit.changed", "shape.picked", "page.viewed", "error.shown",
        "line.stopped_itself", "level.offered", "level.accepted", "level.declined", "level.lowered", "level.raised", "command.used",
        "team.signed_in", "team.signed_out", "team.sign_in_refused", "team.level_lowered", "team.refused", "lines.read", "line.asked", "line.drafted",
        "level.merge_set", "level.lowered_by_revert", "merge.allowed", "merge.taken_back", "merge.merged", "merge.refused", "merge.lapsed", "revert.asked", "revert.seen",
      ].sort(),
    );
    expect(Object.keys(ALLOWED_FIELDS).sort()).toEqual([...EVENT_KINDS].sort());
    const one = telemetry();
    one.record("made.up" as never, {}, {});
    expect(events(one)).toEqual([]);
  });

  it("cannot hold text: only the fields of its kind, and only numbers, yes or no, and short codes", () => {
    const one = telemetry();
    const text = "Discount rounds wrong on invoice totals";
    one.record(
      "item.said",
      { line: "issues-to-prs", run_id: "0b6f1a9e-0000-4000-8000-000000000002" },
      { text: "Keep the old name.", title: text, body: text, file: "src/billing/round.ts", diff: "+ return round(x)", email: "ana@acme.example", key: FAKE_KEY },
    );
    one.record("item.answered", {}, { decision: "Round half up, not down.", waited_s: "a long time", text });
    one.record("error.shown", {}, { code: "Sensei refused: bad thing near src/app.ts", sentence: text });
    one.record("error.shown", {}, { code: "ana@acme.example" });
    one.record("error.shown", {}, { code: "amfs_short_key_0000" });
    one.record("limit.changed", { line: "A line name with spaces", station: "ana@acme.example", run_id: FAKE_KEY, rule_id: "amfs_abc" }, { limit: "a_day", value: 40, note: text });
    one.record("line.created", { line: "issues-to-prs" }, { shape: "fix-it", stations: 3, starts: "issue_labeled", name: text, repo: "acme/app", instructions: "Fix it." });
    expect(events(one).reverse().map(({ line, rule_id, run_id, station, data }) => ({ line, rule_id, run_id, station, data }))).toEqual([
      { line: "issues-to-prs", rule_id: null, run_id: "0b6f1a9e-0000-4000-8000-000000000002", station: null, data: {} },
      { line: null, rule_id: null, run_id: null, station: null, data: {} },
      { line: null, rule_id: null, run_id: null, station: null, data: {} },
      { line: null, rule_id: null, run_id: null, station: null, data: {} },
      { line: null, rule_id: null, run_id: null, station: null, data: {} },
      { line: null, rule_id: null, run_id: null, station: null, data: { limit: "a_day", value: 40 } },
      { line: "issues-to-prs", rule_id: null, run_id: null, station: null, data: { shape: "fix-it", stations: 3, starts: "issue_labeled" } },
    ]);
  });

  it("allows no field that could hold what a person wrote", () => {
    const fields = new Set(Object.values(ALLOWED_FIELDS).flat());
    for (const never of ["text", "title", "body", "name", "repo", "file", "files", "path", "diff", "code_text", "instructions", "email", "key", "url", "label", "why", "sentence", "guidance", "note", "branch"]) {
      expect(fields.has(never), never).toBe(false);
    }
    // `code` is the code of an error Genba showed, such as line_is_off: never its sentence.
    expect(ALLOWED_FIELDS["error.shown"]).toEqual(["code"]);
  });
});

describe("turning usage events off", () => {
  it("is on unless something turns it off", () => {
    expect(telemetry().state()).toMatchObject({ on: true, off_by: null, can_switch: true });
  });

  it.each([
    [{ GENBA_TELEMETRY: "off" }, "GENBA_TELEMETRY"],
    [{ GENBA_TELEMETRY: "OFF" }, "GENBA_TELEMETRY"],
    [{ DO_NOT_TRACK: "1" }, "DO_NOT_TRACK"],
  ])("records and sends nothing with %j", async (env, by) => {
    const fake = fakeWith();
    const one = telemetry(env);
    one.record("page.viewed", {}, { page: "floor" });
    expect(events(one)).toEqual([]);
    expect(one.state()).toMatchObject({ on: false, off_by: by, can_switch: false, recorded: 0, sentence: `Usage events are off because ${by} is set. Nothing is recorded and nothing is sent.` });
    expect(await one.flush(clientFor(fake))).toBe(false);
    expect(fake.seen).toEqual([]);
  });

  it("does not take GENBA_TELEMETRY=on or DO_NOT_TRACK=0 for off", () => {
    expect(telemetry({ GENBA_TELEMETRY: "on", DO_NOT_TRACK: "0" }).on).toBe(true);
  });

  it("is turned off by the switch, which also lets go of what waited, and is remembered", async () => {
    const fake = fakeWith();
    const dir = tempDir();
    const one = new Telemetry({ dir, env: {}, demo: false, version: "0.1.0" });
    one.record("page.viewed", {}, { page: "floor" });
    one.setSwitch(false);
    expect(one.state()).toMatchObject({ on: false, off_by: "switch", can_switch: true, waiting: 0, dropped: 1, sentence: "Usage events are off. Nothing is recorded and nothing is sent." });
    one.record("page.viewed", {}, { page: "floor" });
    expect(events(one)).toHaveLength(1);
    expect(await one.flush(clientFor(fake))).toBe(false);
    expect(fake.seen).toEqual([]);

    const later = new Telemetry({ dir, env: {}, demo: false, version: "0.1.0" });
    expect(later.on).toBe(false);
    expect(later.state().install).toBe(one.state().install);
    later.setSwitch(true);
    expect(later.on).toBe(true);
  });

  it("is switched through the API, and the environment wins over the switch", async () => {
    const genba = await startGenba(fakeWith());
    open.push(genba);
    expect((await genba.api("GET", "/api/telemetry")).json.state).toMatchObject({ on: true });
    const off = await genba.api("PUT", "/api/telemetry", { on: false });
    expect(off.json).toMatchObject({ on: false, off_by: "switch" });
    await genba.api("POST", "/api/telemetry/seen", { page: "settings" });
    expect((await genba.api("GET", "/api/telemetry")).json.items.filter((event: TelemetryEvent) => event.kind === "page.viewed")).toEqual([]);
    expect((await genba.api("PUT", "/api/telemetry", { on: true })).json.on).toBe(true);
    expect((await genba.api("PUT", "/api/telemetry", { on: "yes" })).status).toBe(400);

    const byEnv = await startGenba(fakeWith(), { env: { DO_NOT_TRACK: "1" } });
    open.push(byEnv);
    const refused = await byEnv.api("PUT", "/api/telemetry", { on: true });
    expect(refused.status).toBe(409);
    expect(refused.json.error).toEqual({ code: "off_by_environment", sentence: "Usage events are off because DO_NOT_TRACK is set. Nothing is recorded and nothing is sent." });
  });
});

describe("sending", () => {
  it("sends what waits in batches, with the person's key, and says what was sent", async () => {
    const fake = fakeWith();
    let at = Date.parse("2026-12-04T10:00:00Z");
    const one = telemetry({}, false, () => new Date(at));
    for (let n = 0; n < 450; n++) one.record("page.viewed", {}, { page: "floor" });
    const client = clientFor(fake);
    expect(await one.flush(client)).toBe(true);
    expect(one.state()).toMatchObject({ recorded: 450, sent: 200, waiting: 250 });
    await one.flush(client);
    // The fifty left are not a full batch: they wait half a minute for more to go with.
    expect(await one.flush(client)).toBe(false);
    at += 30_000;
    fake.advance(30);
    await one.flush(client);
    expect(await one.flush(client)).toBe(false);
    expect(one.state()).toMatchObject({ sent: 450, waiting: 0, dropped: 0, last_sent_at: "2026-12-04T10:00:30.000Z" });
    expect(fake.seen).toEqual(["POST /v1/client-events", "POST /v1/client-events", "POST /v1/client-events"]);
    expect(fake.clientEvents.size).toBe(450);
    const [kept] = [...fake.clientEvents.values()];
    expect(Object.keys(kept).sort()).toEqual(["at", "data", "id", "kind", "line", "rule_id", "run_id", "station"]);
    expect(events(one).every((event) => (event as TelemetryEvent & { sent: string }).sent === "sent")).toBe(true);
  });

  it("never makes more calls than Sensei takes from a key, however much is recorded", async () => {
    const fake = fakeWith();
    let at = Date.parse("2026-12-04T10:00:00Z");
    const one = telemetry({}, false, () => new Date(at));
    const client = clientFor(fake);
    // Ten minutes of a busy Genba: a few events every three seconds, and a look at Sensei as often.
    for (let tick = 0; tick < 200; tick++) {
      for (let n = 0; n < 4; n++) one.record("page.viewed", {}, { page: "floor" });
      await one.flush(client);
      at += 3000;
      fake.advance(3);
    }
    // Sensei refuses the seventh call of a minute. None was refused, and nothing was lost.
    const calls = fake.seen.filter((call) => call === "POST /v1/client-events").length;
    expect(calls).toBeGreaterThan(10);
    expect(calls).toBeLessThanOrEqual(21);
    expect(one.state()).toMatchObject({ recorded: 800, dropped: 0 });
    expect(fake.clientEvents.size).toBe(one.state().sent);

    // A backlog goes in full batches, five calls in a minute at most.
    const two = telemetry({}, false, () => new Date(at));
    for (let n = 0; n < 1000; n++) two.record("page.viewed", {}, { page: "floor" });
    fake.advance(120);
    at += 120_000;
    const before = fake.seen.length;
    for (let n = 0; n < 9; n++) await two.flush(client);
    expect(fake.seen.length - before).toBe(5);
    expect(two.state()).toMatchObject({ sent: 1000, waiting: 0, dropped: 0 });
  });

  it("rests for an hour when the account has usage events off on Sensei, and says they were not kept", async () => {
    const fake = fakeWith();
    fake.clientEventsOff = true;
    let at = Date.parse("2026-12-04T10:00:00Z");
    const one = telemetry({}, false, () => new Date(at));
    const client = clientFor(fake);
    one.record("page.viewed", {}, { page: "floor" });
    expect(await one.flush(client)).toBe(true);
    expect(one.state()).toMatchObject({ sent: 0, waiting: 0, dropped: 1 });
    expect(events(one).map((event) => (event as TelemetryEvent & { sent: string }).sent)).toEqual(["dropped"]);
    one.record("page.viewed", {}, { page: "numbers" });
    at += 59 * 60_000;
    fake.advance(59 * 60);
    expect(await one.flush(client)).toBe(false);
    at += 2 * 60_000;
    fake.advance(120);
    fake.clientEventsOff = false;
    expect(await one.flush(client)).toBe(true);
    expect(one.state()).toMatchObject({ sent: 1, dropped: 1 });
    expect(fake.clientEvents.size).toBe(1);
  });

  it("keeps the events and tries later, each time after a longer wait, while Sensei has no route for them", async () => {
    const fake = fakeWith({ parts: { client_events: false } });
    let now = Date.parse("2026-12-04T10:00:00Z");
    const one = telemetry({}, false, () => new Date(now));
    one.record("page.viewed", {}, { page: "floor" });
    const client = clientFor(fake);
    const tries = (): number => fake.seen.filter((call) => call === "POST /v1/client-events").length;

    expect(await one.flush(client)).toBe(true);
    expect(one.state()).toMatchObject({ waiting: 1, sent: 0, dropped: 0 });
    // Not again at once: after a minute, then two, then four.
    await one.flush(client);
    expect(tries()).toBe(1);
    now += 61_000;
    await one.flush(client);
    expect(tries()).toBe(2);
    now += 61_000;
    await one.flush(client);
    expect(tries()).toBe(2);
    now += 61_000;
    await one.flush(client);
    expect(tries()).toBe(3);
    // Never more often than once an hour in the end.
    for (let n = 0; n < 12; n++) {
      now += 3 * 3600_000;
      await one.flush(client);
    }
    const before = tries();
    now += 59 * 60_000;
    await one.flush(client);
    expect(tries()).toBe(before);
    expect(one.state().waiting).toBe(1);

    // Sensei gets the route: what waited is sent.
    fake.parts.client_events = true;
    now += 3600_000;
    await one.flush(client);
    expect(one.state()).toMatchObject({ waiting: 0, sent: 1 });
  });

  it("never holds more than a thousand events while it waits", async () => {
    const fake = fakeWith({ parts: { client_events: false } });
    const one = telemetry();
    for (let n = 0; n < 1500; n++) one.record("page.viewed", {}, { page: "floor" });
    await one.flush(clientFor(fake));
    expect(one.state()).toMatchObject({ waiting: 1000, dropped: 500 });
  });

  it("drops the events quietly when Sensei refuses them", async () => {
    const fake = fakeWith();
    const one = telemetry();
    one.record("page.viewed", {}, { page: "floor" });
    fake.failing = { times: 1, status: 400 };
    await expect(one.flush(clientFor(fake))).resolves.toBe(true);
    expect(one.state()).toMatchObject({ waiting: 0, sent: 0, dropped: 1 });
    await one.flush(clientFor(fake));
    expect(fake.seen).toHaveLength(1);
  });

  it("never throws and never holds anything up when Sensei cannot be reached", async () => {
    const fake = fakeWith();
    fake.down = true;
    const one = telemetry();
    one.record("page.viewed", {}, { page: "floor" });
    await expect(one.flush(clientFor(fake))).resolves.toBe(true);
    await expect(one.flush(null)).resolves.toBe(false);
    expect(one.state()).toMatchObject({ waiting: 1, dropped: 0 });
  });

  it("is sent by a running Genba without anyone waiting for it", async () => {
    const fake = fakeWith();
    const engine = engineFor(fake);
    await engine.connect();
    engine.ctx.folder.write("a-line", shapeLine().text);
    engine.ctx.telemetry.record("page.viewed", {}, { page: "floor" });
    await engine.watcher.round();
    await new Promise((done) => setTimeout(done, 20));
    expect(fake.clientEvents.size).toBe(1);
    expect(engine.ctx.telemetry.state()).toMatchObject({ sent: 1, waiting: 0 });
    engine.close();
  });
});

describe("in a demo", () => {
  it("records events so they can be seen, and never sends one", async () => {
    const demo = await startDemo({ scene: "floor", version: "0.1.0", env: {}, feed: false });
    demos.push(demo);
    const { engine, fake } = demo;
    engine.ctx.telemetry.record("page.viewed", {}, { page: "floor" });
    for (let round = 0; round < 3; round++) await engine.watcher.round();
    await expect(engine.ctx.telemetry.flush(engine.ctx.client)).resolves.toBe(false);
    expect(fake.seen.filter((call) => call.includes("client-events"))).toEqual([]);
    expect(fake.clientEvents.size).toBe(0);
    const state = engine.ctx.telemetry.state();
    expect(state).toMatchObject({ on: true, never_sent: true, sent: 0, waiting: 0, sentence: "This is a demo. Usage events are recorded here so you can see them, and are never sent." });
    const kept = engine.ctx.telemetry.list(100, 0).items;
    expect(kept.map((event) => event.kind)).toContain("page.viewed");
    expect(kept.every((event) => event.sent === "kept_here")).toBe(true);
  });
});

describe("what the API shows", () => {
  it("shows exactly what was recorded and whether each was sent", async () => {
    const fake = fakeWith();
    const genba = await startGenba(fake);
    open.push(genba);
    await genba.api("POST", "/api/telemetry/seen", { page: "floor" });
    await genba.api("POST", "/api/telemetry/seen", { error: "line_is_off" });
    await genba.api("POST", "/api/telemetry/seen", { page: "not a page" });
    await genba.api("POST", "/api/telemetry/seen", { error: "A whole sentence someone typed." });
    let shown = (await genba.api("GET", "/api/telemetry")).json;
    expect(shown.items.map((event: TelemetryEvent & { sent: string }) => [event.kind, event.data, event.sent])).toEqual([
      ["error.shown", {}, "waiting"],
      ["error.shown", { code: "line_is_off" }, "waiting"],
      ["page.viewed", { page: "floor" }, "waiting"],
    ]);
    expect(shown.state).toMatchObject({ recorded: 3, sent: 0, waiting: 3 });

    await genba.engine.ctx.telemetry.flush(genba.engine.ctx.client);
    shown = (await genba.api("GET", "/api/telemetry?limit=2")).json;
    expect(shown.items.map((event: { sent: string }) => event.sent)).toEqual(["sent", "sent"]);
    expect(shown).toMatchObject({ total: 3, next: "2", state: { sent: 3, waiting: 0 } });
    // What Sensei has is what the API showed, field for field.
    const local = (await genba.api("GET", "/api/telemetry")).json.items.map(({ sent: _sent, ...event }: { sent: string }) => event);
    expect([...fake.clientEvents.values()].reverse()).toEqual(local);

    // And what is kept in the data folder is the same list.
    genba.engine.ctx.telemetry.save();
    const kept = JSON.parse(readFileSync(join(genba.engine.ctx.dir, ".genba", "telemetry-events.json"), "utf8")) as { id: string }[];
    expect(kept.map((event) => event.id).reverse()).toEqual(local.map((event: { id: string }) => event.id));
  });
});
