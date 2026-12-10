import { describe, expect, it } from "vitest";
import { answerItem, sendItem } from "../src/actions/items.js";
import { planLine, turnOn } from "../src/actions/lines.js";
import { itemDetail } from "../src/floor/items.js";
import { floorLine } from "../src/floor/lines.js";
import { FAKE_KEY } from "../src/fake/sensei.js";
import type { Parts } from "../src/fake/world.js";
import { detect, describe as describeAbilities } from "../src/sensei/abilities.js";
import { SenseiClient } from "../src/sensei/client.js";
import { SenseiProblem, toProblem } from "../src/sensei/errors.js";
import { Limiter } from "../src/sensei/limiter.js";
import { abilities, sources } from "../src/server/views.js";
import { checkKey } from "../src/signin/config.js";
import { clientFor, engineFor, fakeWith, shapeLine } from "./help.js";

const LINE = "issues-to-prs";

async function engineWithout(parts: Partial<Parts>, starts: "label" | "hand" = "label") {
  const fake = fakeWith({ parts });
  const engine = engineFor(fake);
  await engine.connect();
  engine.ctx.folder.write(LINE, shapeLine({ starts_when: starts === "label" ? { issue_labeled: "genba" } : { by_hand: true } }).text);
  return { fake, engine };
}

describe("what this Sensei can do", () => {
  it("finds every ability on a Sensei that has them all", async () => {
    const fake = fakeWith();
    const have = await detect(clientFor(fake));
    expect(have).toEqual({ step_policy: true, sources: true, rules: true, whoami: true, pull_request_fate: null, usage_events: true, ask_someone: true, merge: null, asks_policy: true });
  });

  it.each([
    ["step_policy", { step_policy: false }, "This Sensei cannot give a step its own rules yet, so pull requests are not drafts, do not close the issue, and a person is asked only about issues given by hand."],
    ["sources", { sources: false }, "This Sensei cannot show what waits in a repository yet, so give a line an issue by its number."],
    ["rules", { rules: false }, "This Sensei cannot start a line from a label yet, so lines start by hand or on a schedule."],
    ["whoami", { me: false }, "This Sensei cannot say who you are or how much credit is left yet."],
    ["usage_events", { client_events: false }, "This Sensei does not take usage events yet, so Genba keeps them here and tries again later."],
    ["ask_someone", { people: false }, "This Sensei cannot hand a question that waits to someone else yet."],
  ] as const)("says in one sentence what is missing without %s", async (id, parts, sentence) => {
    const fake = fakeWith({ parts });
    const engine = engineFor(fake);
    await engine.connect();
    const missing = abilities(engine.ctx).abilities.filter((ability) => ability.have === false);
    // A step's policy is where a line's `asks` goes: a Sensei without the one has not got the other.
    const too = id === "step_policy" ? [{ id: "asks_policy", have: false, sentence: "This Sensei cannot ask the person a line names by itself yet, so Genba asks them, which it does only while it runs." }] : [];
    expect(missing).toEqual([{ id, have: false, sentence }, ...too]);
    expect(abilities(engine.ctx).abilities.filter((ability) => ability.have === true).every((ability) => ability.sentence === "")).toBe(true);
  });

  it("learns from the first item whether Sensei says what became of a pull request", async () => {
    const { fake, engine } = await engineWithout({ pull_request: false }, "hand");
    expect(abilities(engine.ctx).abilities.find((ability) => ability.id === "pull_request_fate")).toMatchObject({ have: null });
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    await sendItem(engine, LINE, 1);
    await engine.watcher.round();
    expect(abilities(engine.ctx).abilities.find((ability) => ability.id === "pull_request_fate")).toEqual({
      id: "pull_request_fate",
      have: false,
      sentence: "This Sensei cannot say what became of a pull request yet, so say how it turned out on the issue's page.",
    });
    fake.advance(1);
  });

  it("says not known, with the reason, when Sensei could not be asked", async () => {
    const fake = fakeWith();
    fake.down = true;
    const have = await detect(clientFor(fake));
    expect(describeAbilities(have).map((ability) => ability.have)).toEqual([null, null, null, null, null, null, null, null, null]);
    expect(describeAbilities(have)[1].sentence).toBe("Genba could not check whether this Sensei shows what waits in a repository.");
  });
});

describe("working with an older Sensei", () => {
  it("without rules, a line that starts from a label is saved and starts by hand", async () => {
    const { fake, engine } = await engineWithout({ rules: false });
    const plan = await planLine(engine, LINE);
    expect(plan.can_turn_on).toBe(true);
    expect(plan.notes).toContain("This Sensei cannot start a line from a label yet. The line is saved, and starts by hand.");
    expect(plan.steps.some((step) => step.on === "rule")).toBe(false);
    await turnOn(engine, LINE, plan.digest);
    expect(fake.seen.some((call) => call.includes("/v1/rules") && !call.startsWith("GET"))).toBe(false);
    const line = floorLine(engine.ctx, engine.ctx.line(LINE)!);
    expect(line.state).toBe("quiet");
    expect(line.source).toMatchObject({ kind: "hand", text: "By hand" });
    expect(line.sentence).toBe("Nothing is being worked on. It starts when you give it an issue.");
    const sent = await sendItem(engine, LINE, 3);
    expect(sent.sentence).toBe("#3 is being worked on.");
  });

  it("without a step's own rules, a person is still asked about an item sent by hand", async () => {
    const { fake, engine } = await engineWithout({ step_policy: false }, "hand");
    const plan = await planLine(engine, LINE);
    expect(plan.notes.join(" ")).toMatch(/person is asked only about issues given by hand/);
    await turnOn(engine, LINE, plan.digest);
    const { item } = await sendItem(engine, LINE, 2);
    fake.advance(200);
    await engine.watcher.round();
    await engine.watcher.round();
    expect(engine.ctx.store.get(item.id)).toMatchObject({ state: "needs_person", station: "review" });
    await answerItem(engine, item.id, { decision: "approve" });
    fake.advance(5);
    await engine.watcher.round();
    await engine.watcher.round();
    expect(itemDetail(engine.ctx, engine.ctx.store.get(item.id)!).state).toBe("out");
  });

  it("without sources, an item is sent by its number and nothing is said about its text", async () => {
    const { engine } = await engineWithout({ sources: false }, "hand");
    await expect(sources(engine.ctx)).resolves.toMatchObject({ sources: [], sentence: "This Sensei cannot show what waits in a repository yet, so give a line an issue by its number." });
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    const sent = await sendItem(engine, LINE, 4);
    expect(sent.item).toMatchObject({ ref: "#4", title: null });
  });

  it("without who am I, a key is checked with one run", async () => {
    const fake = fakeWith({ parts: { me: false } });
    expect(await checkKey(clientFor(fake))).toEqual({ ok: true, me: null });
    expect(fake.seen).toEqual(["GET /v1/me", "GET /v1/runs"]);
    const refused = await checkKey(clientFor(fake, "amfs_some_other_key_that_is_not_the_fake_one_00"));
    expect(refused).toEqual({ ok: false, state: "refused", sentence: "Sensei did not accept the key. Save a new key in Settings." });
    fake.down = true;
    expect(await checkKey(clientFor(fake))).toEqual({ ok: false, state: "unreachable", sentence: "Genba cannot reach Sensei. Check the connection." });
  });
});

describe("trying again", () => {
  it.each([429, 500, 503])("tries a read again after a %i", async (status) => {
    const fake = fakeWith();
    fake.failing = { times: 2, status };
    expect(await clientFor(fake).agents()).toEqual([]);
    expect(fake.seen).toEqual(["GET /v1/agents", "GET /v1/agents", "GET /v1/agents"]);
  });

  it("tries a read again when the network fails, with a longer wait each time", async () => {
    const waits: number[] = [];
    let calls = 0;
    const client = new SenseiClient({
      key: FAKE_KEY,
      url: "http://127.0.0.1:1",
      fetch: async () => {
        calls += 1;
        throw new TypeError("fetch failed");
      },
      limiter: new Limiter({ perSecond: 10_000, burst: 10_000 }),
      sleep: async (ms) => void waits.push(ms),
    });
    await expect(client.agents()).rejects.toMatchObject({ status: 0, code: "unreachable", message: "Genba cannot reach Sensei. Check the connection." });
    expect(calls).toBe(3);
    expect(waits).toHaveLength(2);
    expect(waits[0]).toBeGreaterThanOrEqual(300);
    expect(waits[0]).toBeLessThanOrEqual(500);
    expect(waits[1]).toBeGreaterThanOrEqual(600);
    expect(waits[1]).toBeLessThanOrEqual(1000);
  });

  it("gives up on a read after three tries, with a plain sentence", async () => {
    const fake = fakeWith();
    fake.failing = { times: 10, status: 500 };
    await expect(clientFor(fake).agents()).rejects.toMatchObject({ status: 500, message: "Sensei had a problem. Try again in a moment." });
    expect(fake.seen).toHaveLength(3);
  });

  it("does not try a read again when Sensei refuses it", async () => {
    const fake = fakeWith();
    await expect(clientFor(fake).run("00000000-0000-4000-8000-000000000000")).rejects.toMatchObject({ status: 404, code: "run_not_found", message: "Sensei does not have this piece of work." });
    expect(fake.seen).toHaveLength(1);
  });

  it.each([429, 500])("sends a write once, even after a %i", async (status) => {
    const fake = fakeWith();
    fake.failing = { times: 5, status };
    await expect(clientFor(fake).start({ agent: "nobody", input: {} })).rejects.toBeInstanceOf(SenseiProblem);
    expect(fake.seen).toEqual(["POST /v1/runs"]);
    expect(fake.world.runs.size).toBe(0);
  });

  it("sends a write once when the network fails", async () => {
    let calls = 0;
    const client = new SenseiClient({
      key: FAKE_KEY,
      url: "http://127.0.0.1:1",
      fetch: async () => {
        calls += 1;
        throw new TypeError("fetch failed");
      },
    });
    await expect(client.cancel("x")).rejects.toMatchObject({ code: "unreachable" });
    expect(calls).toBe(1);
  });
});

describe("what a problem says", () => {
  it("is one plain sentence, with no stack trace and no key", async () => {
    const key = FAKE_KEY;
    const thrown = new Error(`connect ECONNREFUSED with Bearer ${key}\n    at Socket.connect (node:net:1)`);
    const problem = toProblem(thrown, key);
    expect(problem.message).toBe("Genba cannot reach Sensei. Check the connection.");

    const client = new SenseiClient({
      key,
      url: "http://127.0.0.1:1",
      // A Sensei that says the key back in its refusal.
      fetch: async () => new Response(JSON.stringify({ error: { message: `bad thing near ${key}\n  at handler (app.py:12)`, type: "invalid_request", code: "odd_code" } }), { status: 400 }),
    });
    const refused = await client.agents().catch((problem: unknown) => problem as SenseiProblem);
    expect(refused).toBeInstanceOf(SenseiProblem);
    expect((refused as SenseiProblem).message).toBe("Sensei refused: bad thing near [key] at handler (app.py:12)");
    expect((refused as SenseiProblem).message).not.toContain(key);
    expect((refused as SenseiProblem).message).not.toContain("\n");
  });

  it("has a sentence for what Sensei is known to refuse", () => {
    const client = clientFor(fakeWith({ key: "amfs_another_made_up_key_for_this_test_000000" }), "amfs_wrong_made_up_key_for_this_test_0000000");
    return expect(client.me()).rejects.toMatchObject({ status: 401, message: "Sensei did not accept the key. Save a new key in Settings." });
  });
});
