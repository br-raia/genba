import { describe, expect, it } from "vitest";
import type { FakeSensei } from "../src/fake/sensei.js";
import { compile } from "../src/lines/compile.js";
import { look, push } from "../src/lines/plan.js";
import { EVERYTHING } from "../src/sensei/abilities.js";
import type { Run } from "../src/sensei/types.js";
import { clientFor, fakeWith, shapeLine, START } from "./help.js";

async function pushed(fake: FakeSensei, text = shapeLine()) {
  const client = clientFor(fake);
  const compiled = compile(text.line, { step_policy: fake.parts.step_policy });
  const sensei = await look(client, compiled, EVERYTHING);
  const record = await push(client, compiled, sensei, EVERYTHING, new Date(START).toISOString());
  return { client, compiled, record };
}

const item = async (fake: FakeSensei, number = 1): Promise<Run> => (await clientFor(fake).runs({ limit: 200 })).find((run) => run.item?.number === number) as Run;

describe("the fake Sensei runs a compiled line", () => {
  it("moves an item through its stations and waits for a person before the pull request", async () => {
    const fake = fakeWith();
    const { client, record } = await pushed(fake);
    expect(record.rule_id).not.toBeNull();

    expect(fake.label("acme/app", 1, "genba")).toBe("started");
    fake.advance(2);
    let run = await item(fake);
    // Sensei shows a parent as queued for a moment each time a step moves.
    expect(run).toMatchObject({ status: "queued", waiting_for: "steps" });
    fake.advance(1);
    run = await item(fake);
    expect(run.status).toBe("running");
    expect(run.rule_id).toBe(record.rule_id);

    fake.advance(200);
    run = await client.run(run.id);
    expect(run.status).toBe("waiting");
    expect(run.waiting_for).toBe("step");
    const build = run.steps?.find((step) => step.step === "build");
    expect(build?.waiting_for).toBe("approval");
    expect(build?.policy).toMatchObject({ draft: false, closes: 1, approve_before_push: true });

    await client.answer(run.id, "approve");
    fake.advance(5);
    run = await client.run(run.id);
    expect(run.status).toBe("verified");
    expect(run.pull_request).toMatchObject({ state: "open", number: 7 });
    expect(run.usage.usd).toBeGreaterThan(0);
  });

  it("keeps items waiting for a place when a rule is at its limit, and starts them in order", async () => {
    const fake = fakeWith();
    await pushed(fake);
    const said = [1, 2, 3, 4, 5].map((number) => fake.label("acme/app", number, "genba"));
    expect(said).toEqual(["started", "started", "started", "waits", "waits"]);
    const rule = fake.rules.list()[0];
    expect(rule.today).toMatchObject({ started: 3, live: 3, waiting: 2 });

    fake.advance(200);
    const first = await item(fake, 1);
    await clientFor(fake).answer(first.id, "reject");
    fake.advance(3);
    expect((await item(fake, 1)).status).toBe("failed");
    expect(fake.rules.list()[0].today).toMatchObject({ started: 4, waiting: 1 });
    expect((await item(fake, 4)).status).toBe("running");
  });

  it("refuses an item once the rule has spent what it may in a day", async () => {
    const fake = fakeWith();
    const text = shapeLine({ limits: { a_day: 0.5, at_once: 1 } });
    await pushed(fake, text);
    fake.script("genba-issues-to-prs--triage", { usd: 0.6, end: "send_back", why: "Not clear enough" });
    fake.label("acme/app", 1, "genba");
    fake.advance(60);
    expect((await item(fake, 1)).status).toBe("done");
    expect(fake.label("acme/app", 2, "genba")).toBe("refused");
    expect(fake.rules.refused.at(-1)?.why).toBe("The rule has spent what it may in a day.");
  });

  it("skips the stations after one that does not pass", async () => {
    const fake = fakeWith();
    await pushed(fake);
    fake.script("genba-issues-to-prs--triage", { end: "send_back", why: "No way to reproduce it" }, 2);
    fake.label("acme/app", 2, "genba");
    fake.advance(60);
    const run = await clientFor(fake).run((await item(fake, 2)).id);
    expect(run.status).toBe("done");
    expect(run.result?.steps).toMatchObject([{ id: "triage", status: "done" }, { id: "build", status: "skipped" }]);
    expect(run.steps).toHaveLength(1);
  });

  it("opens nothing in a try", async () => {
    const fake = fakeWith();
    const { client, record } = await pushed(fake);
    const tried = await client.tryRule(record.rule_id as string, [3], false);
    expect(tried.estimate_usd).toBe(4);
    fake.advance(200);
    const run = await client.run(tried.runs[0].id);
    expect(run.status).toBe("verified");
    expect(run.pull_request).toBeNull();
    expect(run.steps?.[1].result?.patch).toContain("diff --git");
    expect(fake.world.pulls.size).toBe(0);
  });

  it("answers like a Sensei without the contract when its parts are off", async () => {
    const fake = fakeWith({ parts: { step_policy: false, sources: false, rules: false, me: false, pull_request: false, client_events: false } });
    const client = clientFor(fake);
    await expect(client.sources()).rejects.toMatchObject({ status: 404 });
    await expect(client.rules()).rejects.toMatchObject({ status: 404 });
    await expect(client.me()).rejects.toMatchObject({ status: 404 });
    const compiled = compile(shapeLine().line, { step_policy: true });
    await expect(client.saveAgent(compiled.agents[0])).resolves.toMatchObject({ version: 1 });
    await expect(client.saveAgent(compiled.agents.at(-1)!)).rejects.toMatchObject({ status: 400 });
  });

  it("refuses a call without the key", async () => {
    const fake = fakeWith();
    await expect(clientFor(fake, "amfs_some_other_key_that_is_not_the_fake_one_00").runs()).rejects.toMatchObject({ status: 401 });
  });
});
