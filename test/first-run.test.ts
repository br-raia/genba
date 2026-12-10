import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseArgs } from "../src/cli/args.js";
import { startDemo, type Demo } from "../src/demo/demo.js";
import { sceneOf } from "../src/demo/scenes.js";
import { parseLine } from "../src/lines/schema.js";
import { SHAPES, shapeText } from "../src/lines/shapes.js";
import { GenbaServer } from "../src/server/server.js";
import type { FloorResponse, Plan, Session, Shape, SourceItem, SourcesResponse, TryEstimate, TryStarted, TryView } from "../src/shared/api.js";
import { saveKey } from "../src/signin/config.js";
import { engineFor, fakeWith, filesUnder, startGenba, tempDir, type Genba } from "./help.js";

let open: Genba[] = [];
let demos: Demo[] = [];
let servers: GenbaServer[] = [];
afterEach(async () => {
  for (const genba of open) await genba.close();
  for (const server of servers) await server.close();
  for (const demo of demos) demo.stop();
  open = [];
  servers = [];
  demos = [];
});

async function genba(...given: Parameters<typeof startGenba>): Promise<Genba> {
  const started = await startGenba(...given);
  open.push(started);
  return started;
}

describe("a starting shape", () => {
  it("says the label and the limits its text starts with", async () => {
    const { api } = await genba(fakeWith());
    const shapes = (await api("GET", "/api/shapes")).json as Shape[];
    expect(shapes.map((shape) => [shape.id, shape.label, shape.limits])).toEqual([
      ["fix-it", "genba", { at_once: 3, a_day: 25, a_month: null, an_item: 4 }],
      ["reproduce-first", "bug", { at_once: 3, a_day: 25, a_month: null, an_item: 4 }],
      ["only-sort", "triage", { at_once: 5, a_day: 5, a_month: null, an_item: 0.5 }],
    ]);
    // What the shape says is what a line made from it has.
    for (const shape of SHAPES) {
      const made = parseLine(shapeText({ shape: shape.id, name: "A line", repo: "acme/app", starts_when: { issue_labeled: shape.label } }), "a-line", "lines/a-line.yaml").line;
      expect(made?.limits, shape.id).toEqual(shape.limits);
      expect(made?.starts_when, shape.id).toMatchObject({ label: shape.label });
    }
  });

  it("says what a try would cost before the line is made, the same as the line says after", async () => {
    const { api } = await genba(fakeWith());
    const before = await api("GET", "/api/shapes/fix-it/estimate?items=3");
    expect(before.status).toBe(200);
    expect(before.json as TryEstimate).toEqual({ items: 3, at_most_usd: 12, about_usd: null, sentence: "At most $12 for 3 issues: Sensei stops each at $4." });
    expect(((await api("GET", "/api/shapes/only-sort/estimate?items=1")).json as TryEstimate).sentence).toBe("At most $0.50 for 1 issue: Sensei stops each at $0.50.");

    const made = await api("POST", "/api/lines", { shape: "fix-it", name: "Issues to pull requests", repo: "acme/app", starts_when: { issue_labeled: "genba" } });
    expect(made.status).toBe(200);
    const after = await api("POST", "/api/lines/issues-to-pull-requests/try", { items: [1, 2, 3], estimate_only: true });
    expect((after.json as TryStarted).estimate).toEqual(before.json);

    expect((await api("GET", "/api/shapes/no-such/estimate?items=3")).status).toBe(404);
    for (const items of ["0", "6", "2.5", "many"]) {
      const refused = await api("GET", `/api/shapes/fix-it/estimate?items=${items}`);
      expect(refused.status, items).toBe(400);
      expect(refused.json.error, items).toEqual({ code: "bad_items", sentence: "Pick 1 to 5 issues to try the line on." });
    }
  });
});

describe("looking for the sign-in again", () => {
  it("finds the key the sensei command saved since Genba started", async () => {
    const fake = fakeWith();
    const home = tempDir("genba-test-home-");
    const { api, raw } = await genba(fake, { home });
    expect((await api("GET", "/api/session")).json.sign_in.state).toBe("no_key");

    const still = await api("POST", "/api/session/look");
    expect(still.status).toBe(200);
    expect(still.json).toMatchObject({ ok: true, sign_in: { state: "no_key", key_from: null } });

    // `sensei login` in a terminal writes the key where Genba looks.
    saveKey(home, fake.key, "http://127.0.0.1:1");
    const found = await api("POST", "/api/session/look");
    expect(found.json).toMatchObject({ ok: true, sentence: "Signed in to Sensei as Ana Lima.", sign_in: { state: "ok", key_from: "sensei_command" } });
    expect(found.text).not.toContain(fake.key);
    expect(((await api("GET", "/api/session")).json as Session).person).toMatchObject({ name: "Ana Lima" });

    // It is a write like any other: no token, no answer.
    expect((await raw("POST", "/api/session/look", { "content-type": "application/json" }, "{}")).status).toBe(403);
  });
});

describe("the account of usage events", () => {
  it("is served as text for the page to link to, and nothing else under docs is", async () => {
    const docs = join(process.cwd(), "docs");
    const server = new GenbaServer(engineFor(fakeWith()), { webDir: tempDir(), docsDir: docs });
    servers.push(server);
    const address = await server.listen(0);
    const answer = await fetch(`${address}/docs/telemetry.md`);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await answer.text()).toBe(readFileSync(join(docs, "telemetry.md"), "utf8"));
    for (const path of ["/docs/plan.md", "/docs/internal-api.md", "/docs/../package.json", "/docs/%2e%2e/package.json"]) {
      expect((await fetch(`${address}${path}`)).status, path).toBe(404);
    }

    const without = new GenbaServer(engineFor(fakeWith()), { webDir: tempDir() });
    servers.push(without);
    expect((await fetch(`${await without.listen(0)}/docs/telemetry.md`)).status).toBe(404);
  });
});

describe("the demo of the first run", () => {
  async function first(env: Record<string, string> = {}): Promise<{ demo: Demo; genba: Pick<Genba, "api"> }> {
    const demo = await startDemo({ scene: "first", version: "0.1.0", env, feed: false });
    demos.push(demo);
    const server = new GenbaServer(demo.engine, { webDir: tempDir() });
    servers.push(server);
    const address = await server.listen(0);
    const api: Genba["api"] = async (method, path, body) => {
      const write = method !== "GET";
      const answer = await fetch(`${address}${path}`, {
        method,
        headers: write ? { "content-type": "application/json", "x-genba-token": server.token } : {},
        body: write ? JSON.stringify(body ?? {}) : undefined,
      });
      const text = await answer.text();
      return { status: answer.status, headers: {}, text, json: text ? JSON.parse(text) : undefined };
    };
    return { demo, genba: { api } };
  }

  it("is a scene the command knows", () => {
    expect(parseArgs(["--demo=first"])).toMatchObject({ demo: "first" });
    expect(sceneOf("first")).toMatchObject({ name: "first", lines: [], signed_out: true });
  });

  it("opens before the sign-in, takes a made-up key, and keeps it nowhere", async () => {
    const real = "amfs_a_real_looking_key_that_must_not_be_used_0000";
    const { demo, genba } = await first({ SENSEI_API_KEY: real, SENSEI_RUNS_URL: "https://runs.example.invalid" });
    const before = (await genba.api("GET", "/api/session")).json as Session;
    expect(before).toMatchObject({ demo: true, person: null, sign_in: { state: "no_key", key_from: null } });
    expect(before.sign_in.sentence).toBe("This demo starts before the sign-in. Paste any made-up key that starts with amfs_ to go on. It is not saved.");
    expect((await genba.api("GET", "/api/floor")).json as FloorResponse).toMatchObject({ demo: true, total: 0 });
    // Looking again finds nothing: the demo never looks for a real key.
    expect((await genba.api("POST", "/api/session/look")).json.sign_in.state).toBe("no_key");

    const bad = await genba.api("POST", "/api/session/key", { key: "hello" });
    expect(bad.status).toBe(400);
    expect(bad.json.error.code).toBe("bad_key");

    const made = "amfs_made_up_for_the_demo_0000000000";
    const signed = await genba.api("POST", "/api/session/key", { key: made });
    expect(signed.status).toBe(200);
    expect(signed.json.sign_in).toMatchObject({ state: "demo", key_from: null });
    expect(signed.text).not.toContain(made);
    expect((await genba.api("GET", "/api/session")).json as Session).toMatchObject({ demo: true, person: { name: "Ana Lima" }, sign_in: { state: "demo" } });

    // Neither key went anywhere: not to the fake, not to a file.
    expect(demo.engine.ctx.client?.url).toBe("https://sensei.demo.invalid");
    expect(filesUnder(demo.dir).filter((one) => one.text.includes(made) || one.text.includes(real))).toEqual([]);
    expect(existsSync(join(homedir(), ".config", "sensei", "config.json"))).toBe(false);
    // Once signed in it is a demo like the others, and takes no second key.
    expect((await genba.api("POST", "/api/session/key", { key: made })).status).toBe(409);
  });

  it("has issues that wait, and a line made in it can be tried and turned on", async () => {
    const { demo, genba } = await first();
    await genba.api("POST", "/api/session/key", { key: "amfs_made_up_for_the_demo_0000000000" });

    const sources = (await genba.api("GET", "/api/sources")).json as SourcesResponse;
    expect(sources.sources.map((source) => [source.where, source.can.start])).toEqual([
      ["acme/app", true],
      ["acme/legacy", false],
    ]);
    const source = sources.sources[0];
    const bugs = (await genba.api("GET", `/api/sources/${source.id}/items?label=bug&limit=50`)).json as { items: SourceItem[] };
    expect(bugs.items).toHaveLength(9);
    const all = (await genba.api("GET", `/api/sources/${source.id}/items?limit=50`)).json as { items: SourceItem[] };
    expect(all.items).toHaveLength(14);
    expect(all.items.filter((item) => !item.may_start).map((item) => item.why_not)).toEqual(["Its author cannot push to the repository, so Sensei would not start on it."]);

    const line = await genba.api("POST", "/api/lines", { shape: "reproduce-first", name: "Bugs", repo: "acme/app", starts_when: { issue_labeled: "bug" } });
    expect(line.status).toBe(200);
    const numbers = bugs.items.filter((item) => item.may_start).slice(0, 2).map((item) => item.number);
    const started = (await genba.api("POST", "/api/lines/bugs/try", { items: numbers })).json as TryStarted;
    expect(started.try_id).toBeTruthy();
    // A try sends the stations and nothing that starts the line: it is still not turned on, and nothing of it is missing.
    expect(((await genba.api("GET", "/api/floor")).json as FloorResponse).items.map((one) => [one.id, one.state, one.sync.state])).toEqual([["bugs", "not_pushed", "in_sync"]]);

    // The page of the try is told when one of its items moves, not only when the try starts.
    // What starting it said goes out first, so that what is heard below is about the items.
    await new Promise((done) => setTimeout(done, 120));
    const told: string[] = [];
    const stop = demo.engine.ctx.hub.listen((event) => {
      if (event.type === "change") told.push(...event.topics);
    });

    // The stations nobody scripted work a few seconds each, so the try ends while a person watches.
    let view = (await genba.api("GET", `/api/tries/${started.try_id}`)).json as TryView;
    for (let round = 0; !view.done && round < 40; round++) {
      demo.fake.advance(5);
      await demo.engine.watcher.round();
      view = (await genba.api("GET", `/api/tries/${started.try_id}`)).json as TryView;
    }
    expect(view.done).toBe(true);
    await new Promise((done) => setTimeout(done, 120));
    stop();
    expect(told).toContain(`try:${started.try_id}`);
    expect(view.items.map((item) => item.result)).toEqual(["would_open", "would_open"]);
    expect(view.items.every((item) => item.change !== null && (item.checked !== null) !== (item.unproven !== null))).toBe(true);
    expect(view.cost_usd).toBeGreaterThan(0);

    const plan = (await genba.api("GET", "/api/lines/bugs/plan")).json as Plan;
    expect(plan.can_turn_on).toBe(true);
    const on = await genba.api("POST", "/api/lines/bugs/on", { digest: plan.digest });
    expect(on.status).toBe(200);
    expect(((await genba.api("GET", "/api/floor")).json as FloorResponse).items.map((one) => [one.id, one.sync.state])).toEqual([["bugs", "in_sync"]]);
  });
});
