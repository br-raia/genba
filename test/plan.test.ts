import { describe, expect, it } from "vitest";
import { planLine, turnOff, turnOn } from "../src/actions/lines.js";
import type { Engine } from "../src/engine/engine.js";
import { floorLine } from "../src/floor/lines.js";
import { definitionDifferences } from "../src/lines/plan.js";
import type { Definition } from "../src/sensei/types.js";
import { clientFor, engineFor, fakeWith, shapeLine } from "./help.js";

const LINE = "issues-to-prs";

async function ready(parts = {}) {
  const fake = fakeWith({ parts });
  const engine = engineFor(fake);
  await engine.connect();
  engine.ctx.folder.write(LINE, shapeLine().text);
  return { fake, engine };
}

async function on(engine: Engine): Promise<void> {
  await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
}

const sync = (engine: Engine) => floorLine(engine.ctx, engine.ctx.line(LINE)!).sync;

describe("plan before push", () => {
  it("says what turning a new line on would make, and makes nothing", async () => {
    const { fake, engine } = await ready();
    const plan = await planLine(engine, LINE);
    expect(plan.can_turn_on).toBe(true);
    expect(plan.steps.map((step) => [step.on, step.name, step.action])).toEqual([
      ["agent", "genba-issues-to-prs--triage", "create"],
      ["agent", "genba-issues-to-prs--build", "create"],
      ["agent", "genba-issues-to-prs", "create"],
      ["rule", "Issues to pull requests", "create"],
    ]);
    expect(plan.summary).toBe("Turning this line on makes 4 things on Sensei.");
    expect(fake.world.agents.size).toBe(0);
    expect(fake.rules.list()).toEqual([]);
    expect(fake.seen.some((call) => /^(POST|PUT|PATCH|DELETE) /.test(call) && !call.endsWith("/v1/agents/check"))).toBe(false);
  });

  it("pushes what the plan said, then has nothing left to do", async () => {
    const { fake, engine } = await ready();
    await on(engine);
    expect([...fake.world.agents.keys()].sort()).toEqual(["genba-issues-to-prs", "genba-issues-to-prs--build", "genba-issues-to-prs--triage"]);
    expect(fake.rules.list()).toMatchObject([{ when: { label: "genba" }, start: { agent: "genba-issues-to-prs" }, at_once: 3, a_day_usd: 25, an_item_usd: 4, paused: false }]);
    const again = await planLine(engine, LINE);
    expect(again.steps.every((step) => step.action === "keep")).toBe(true);
    expect(sync(engine).state).toBe("in_sync");
  });

  it("refuses to push a plan that is no longer the plan", async () => {
    const { engine } = await ready();
    const plan = await planLine(engine, LINE);
    engine.ctx.folder.write(LINE, shapeLine({ limits: { at_once: 1 } }).text);
    await expect(turnOn(engine, LINE, plan.digest)).rejects.toMatchObject({ code: "plan_changed", status: 409 });
  });

  it("shows what a changed file would change, field by field", async () => {
    const { engine } = await ready();
    await on(engine);
    engine.ctx.folder.write(LINE, shapeLine({ limits: { at_once: 1, a_day: 10 } }).text);
    expect(sync(engine).state).toBe("file_changed");
    const plan = await planLine(engine, LINE);
    const rule = plan.steps.find((step) => step.on === "rule");
    expect(rule?.action).toBe("change");
    expect(plan.summary).toBe("Turning this line on changes 1 thing on Sensei.");
    expect(rule?.changes).toEqual(
      expect.arrayContaining([
        { what: "at_once", from: "3", to: "1" },
        { what: "a_day_usd", from: "25", to: "10" },
      ]),
    );
    expect(plan.steps.filter((step) => step.on === "agent").every((step) => step.action === "keep")).toBe(true);
  });

  it("sees a line that was changed on Sensei, and one changed on both sides", async () => {
    const { fake, engine } = await ready();
    await on(engine);
    const client = clientFor(fake);
    const agent = await client.agent("genba-issues-to-prs--triage");
    await client.saveAgent({ ...(agent?.definition as Definition), instructions: "Someone changed this on Sensei." });
    await engine.watcher.refreshLists();
    expect(sync(engine)).toMatchObject({ state: "sensei_changed" });
    expect(sync(engine).sentence).toMatch(/\.$/);

    const plan = await planLine(engine, LINE);
    const triage = plan.steps.find((step) => step.name === "genba-issues-to-prs--triage");
    expect(triage?.action).toBe("change");
    expect(triage?.changes[0]).toMatchObject({ what: "instructions", from: "Someone changed this on Sensei." });

    engine.ctx.folder.write(LINE, shapeLine({ limits: { at_once: 1 } }).text);
    expect(sync(engine).state).toBe("both_changed");

    await on(engine);
    expect(sync(engine).state).toBe("in_sync");
    expect((await client.agent("genba-issues-to-prs--triage"))?.definition?.instructions).not.toBe("Someone changed this on Sensei.");
  });

  it("sees a rule that was removed on Sensei", async () => {
    const { fake, engine } = await ready();
    await on(engine);
    fake.rules.remove(fake.rules.list()[0].id);
    await engine.watcher.refreshLists();
    expect(sync(engine).state).toBe("missing_on_sensei");
    const plan = await planLine(engine, LINE);
    expect(plan.steps.find((step) => step.on === "rule")?.action).toBe("create");
  });

  it("turning off removes what starts the line and keeps its agents", async () => {
    const { fake, engine } = await ready();
    await on(engine);
    await turnOff(engine, LINE);
    expect(fake.rules.list()).toEqual([]);
    expect(fake.world.agents.size).toBe(3);
    expect(floorLine(engine.ctx, engine.ctx.line(LINE)!).state).toBe("off");
  });

  it("will not turn on a line whose repository Sensei cannot start from", async () => {
    const fake = fakeWith();
    fake.repo("acme/web", "token");
    const engine = engineFor(fake);
    await engine.connect();
    engine.ctx.folder.write(LINE, shapeLine({ repo: "acme/web" }).text);
    const plan = await planLine(engine, LINE);
    expect(plan.can_turn_on).toBe(false);
    expect(plan.blockers[0]).toMatch(/\.$/);
    await expect(turnOn(engine, LINE, plan.digest)).rejects.toMatchObject({ code: "cannot_turn_on" });
    expect(fake.world.agents.size).toBe(0);
  });

  it("turns a schedule line on and off", async () => {
    const fake = fakeWith();
    const engine = engineFor(fake);
    await engine.connect();
    engine.ctx.folder.write(LINE, shapeLine({ starts_when: { schedule: "every weekday at 09:00" } }).text);
    const plan = await planLine(engine, LINE);
    expect(plan.steps.at(-1)).toMatchObject({ on: "schedule", action: "create" });
    await turnOn(engine, LINE, plan.digest);
    expect(fake.schedules.list()).toMatchObject([{ agent: "genba-issues-to-prs", enabled: true }]);
    await turnOff(engine, LINE);
    expect(fake.schedules.list()).toEqual([]);
  });
});

describe("what Sensei fills in by itself", () => {
  // Found on 10 December 2026: Sensei gives a definition back with the order of its fields, an empty limit,
  // no tools, nothing asked first, the plain computer and an empty output. Genba read each as taken away,
  // so the plan of a line that was just sent said it would change every part of it.
  it("is given back by the fake as Sensei gives it", async () => {
    const { fake, engine } = await ready();
    await on(engine);
    const client = clientFor(fake);
    const triage = (await client.agent("genba-issues-to-prs--triage"))?.definition as Record<string, unknown>;
    expect(triage).toMatchObject({ limit: {}, tools: [], ask_first: [], computer: "plain", order: { input: expect.any(Array), output: expect.any(Array) } });
    const build = (await client.agent("genba-issues-to-prs--build"))?.definition as Record<string, unknown>;
    expect(build).toMatchObject({ limit: {}, tools: [], ask_first: [], computer: "plain", output: {} });
    const parent = (await client.agent("genba-issues-to-prs"))?.definition as Record<string, unknown>;
    expect(parent).toMatchObject({ output: {}, order: { input: expect.any(Array) } });
    expect(parent).not.toHaveProperty("computer");
    // None of it is what the file compiles to.
    const compiled = engine.ctx.line(LINE)!.compiled!;
    for (const definition of compiled.agents) expect(definition).not.toHaveProperty("order");
  });

  it("is no change: the plan of a line that was just sent keeps every part of it", async () => {
    const { engine } = await ready();
    await on(engine);
    const plan = await planLine(engine, LINE);
    expect(plan.steps.map((step) => [step.name, step.action, step.changes])).toEqual([
      ["genba-issues-to-prs--triage", "keep", []],
      ["genba-issues-to-prs--build", "keep", []],
      ["genba-issues-to-prs", "keep", []],
      ["Issues to pull requests", "keep", []],
    ]);
    expect(plan.summary).toBe("Sensei already has this line as the file says it. Turning it on changes nothing there.");
  });

  it("still says what was taken out of the file, and what was put in", () => {
    const saved = { agent: "a", instructions: "Do it.", limit: {}, tools: [], ask_first: [], computer: "plain", output: {}, order: { input: ["issue"] }, input: { issue: "text" } };
    expect(definitionDifferences(saved, { agent: "a", instructions: "Do it.", input: { issue: "text" } })).toEqual([]);
    // What says something on Sensei and is not in the file was taken out of the file.
    expect(definitionDifferences({ ...saved, tools: ["github"], computer: "browser", limit: { usd: 2 }, check: "npm test" }, { agent: "a", instructions: "Do it.", input: { issue: "text" } }).map((one) => one.what).sort()).toEqual(
      ["check", "computer", "limit", "tools"],
    );
    // What the file says and Sensei does not have is a change, also when Sensei has its own empty there.
    expect(definitionDifferences(saved, { agent: "a", instructions: "Do it.", input: { issue: "text" }, tools: ["github"], computer: "browser" }).map((one) => one.what).sort()).toEqual(["computer", "tools"]);
    // And a changed instruction is one, as before.
    expect(definitionDifferences(saved, { agent: "a", instructions: "Do it well.", input: { issue: "text" } }).map((one) => one.what)).toEqual(["instructions"]);
  });
});
