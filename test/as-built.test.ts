/**
 * What Sensei built for Genba differs in places from what was first agreed.
 * These pin the places Genba leans on, on the fake and in what Genba sends.
 */
import { describe, expect, it } from "vitest";
import { sendItem } from "../src/actions/items.js";
import { pauseLine, planLine, resumeLine, turnOn } from "../src/actions/lines.js";
import { floorLine } from "../src/floor/lines.js";
import { compile } from "../src/lines/compile.js";
import { parseLine } from "../src/lines/schema.js";
import { ISSUE_NOTE, type Definition, type LineStep } from "../src/sensei/types.js";
import { sourceItem } from "../src/server/views.js";
import { clientFor, engineFor, fakeWith, shapeLine } from "./help.js";

const LINE = "issues-to-prs";

const TWO_CHANGES = `
name: Two changes
repo: acme/app
may: open_pull_requests
starts_when:
  issue_labeled: genba
stations:
  - name: Build
    instructions: Fix the issue.
    changes_repo: true
  - name: Tidy
    instructions: Tidy what Build changed.
    changes_repo: true
`;

async function ready(text = shapeLine().text) {
  const fake = fakeWith();
  const engine = engineFor(fake);
  await engine.connect();
  engine.ctx.folder.write(LINE, text);
  return { fake, engine };
}

describe("a step's policy, as built", () => {
  it("lets a later change work on the first one's pull request, and skips it where there is none", () => {
    const { line, problems } = parseLine(TWO_CHANGES, "two", "lines/two.yaml");
    expect(problems).toEqual([]);
    const steps = compile(line!, { step_policy: true }).agents.at(-1)?.steps as LineStep[];
    expect(steps[0].policy).toEqual({ draft: true, closes: "$input.issue.number", title: "$input.issue.title" });
    expect(steps[1].policy).toEqual({ pr: "$build.output.pr_number" });
    expect(steps[1].when).toBe("$build.output.pr_number != null");
  });

  it("does not let a later change name a branch, because Sensei refuses it beside a pull request", () => {
    const text = TWO_CHANGES.replace("issue_labeled: genba", "schedule: every weekday at 09:00").replace("Tidy what Build changed.\n    changes_repo: true", "Tidy what Build changed.\n    changes_repo: true\n    branch: tidy");
    const { problems } = parseLine(text, "two", "lines/two.yaml");
    expect(problems).toEqual([{ line: 14, sentence: "Station 2 works on the pull request that Build opened, so it pushes to that branch. Remove `branch`." }]);
  });

  it("runs both changes on one pull request, and a try stops after the first", async () => {
    const { fake, engine } = await ready(TWO_CHANGES);
    const plan = await planLine(engine, LINE);
    expect(plan.notes).toContain("A try stops after Build: the next change works on the first one's pull request, and a try opens none.");
    await turnOn(engine, LINE, plan.digest);
    fake.label("acme/app", 1, "genba");
    fake.advance(600);
    const [run] = await clientFor(fake).runs({ limit: 1 });
    expect(run.status).toBe("verified");
    expect(fake.world.pulls.size).toBe(1);
    expect((run.result as { steps: { id: string; status: string }[] }).steps.map((step) => step.status)).toEqual(["verified", "verified"]);

    const dry = await clientFor(fake).start({ agent: "genba-issues-to-prs", input: { issue: { number: 2 } }, policy: { dry_run: true } });
    fake.advance(600);
    const tried = await clientFor(fake).run(dry.id);
    expect((tried.result as { steps: { id: string; status: string }[] }).steps.map((step) => step.status)).toEqual(["verified", "skipped"]);
    expect(fake.world.pulls.size).toBe(1);
  });

  it("is refused by Sensei when saved wrong, with where it is wrong", async () => {
    const fake = fakeWith();
    const client = clientFor(fake);
    await client.saveAgent({ agent: "changes", instructions: "x", repo: "https://github.com/acme/app" });
    await client.saveAgent({ agent: "reads", instructions: "x", output: { summary: "text" } });
    const check = async (step: Partial<LineStep>): Promise<string | undefined> =>
      (await client.checkAgent({ agent: "a-line", steps: [{ id: "one", agent: "changes", ...step } as LineStep] } as Definition)).error;
    expect(await check({ policy: { draft: true, closes: "$input.issue.number" } })).toBeUndefined();
    expect(await check({ policy: { pr: 12, branch: "x" } })).toBe('steps[0].policy: with "pr" there is no "branch", because a run on a pull request pushes to its branch.');
    expect(await check({ policy: { branch: 12 as unknown as string } })).toBe('steps[0].policy: "branch" must be text.');
    expect(await check({ policy: { dry_run: true } as never })).toBe("steps[0].policy: unknown key 'dry_run'. Known: draft, closes, title, branch, pr, approve_before_push, open_pr, asks");
    expect(await check({ policy: { closes: "$later.output.n" } })).toMatch(/^steps\[0\]\.policy: /);
    expect(await check({ agent: "reads", policy: { draft: true } })).toBe("steps[0].policy: policy says how a change to a repository is handed over: it goes on a step whose agent has a repo");
  });

  it("leaves out a key whose value resolves to nothing, and does not fail the step", async () => {
    const fake = fakeWith();
    const client = clientFor(fake);
    await client.saveAgent({ agent: "changes", instructions: "x", repo: "https://github.com/acme/app" });
    await client.saveAgent({ agent: "a-line", input: { "issue?": "object" }, steps: [{ id: "one", agent: "changes", policy: { closes: "$input.issue.number", draft: true } }] });
    const run = await client.start({ agent: "a-line", input: {} });
    fake.advance(300);
    expect((await client.run(run.id)).status).toBe("verified");
    expect([...fake.world.pulls.values()][0]).toMatchObject({ draft: true, closes: null });
  });
});

describe("sources and rules, as built", () => {
  it("gives a station the same issue however the item started, with Sensei's note", async () => {
    const { fake, engine } = await ready(shapeLine({ starts_when: { by_hand: true } }).text);
    fake.world.issues.get("acme/app")![0].comments.push({ author: "ana", body: "It rounds each line." });
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    await sendItem(engine, LINE, 1);
    const byHand = [...fake.world.runs.values()][0].run.input as { issue: Record<string, unknown> };
    expect(byHand.issue).toEqual({
      note: ISSUE_NOTE,
      number: 1,
      title: "Issue 1",
      body: "What is wrong in issue 1.",
      url: "https://github.com/acme/app/issues/1",
      author: "leo",
      labels: ["bug"],
      comments: [{ author: "ana", body: "It rounds each line." }],
    });

    const other = await ready();
    other.fake.world.issues.get("acme/app")![0].comments.push({ author: "ana", body: "It rounds each line." });
    await turnOn(other.engine, LINE, (await planLine(other.engine, LINE)).digest);
    other.fake.label("acme/app", 1, "genba");
    const byRule = [...other.fake.world.runs.values()][0].run.input as { issue: Record<string, unknown> };
    expect(byRule.issue).toEqual({ ...byHand.issue, labels: ["bug", "genba"] });
  });

  it("reads an issue's comments from comments_that_count, and keeps the count", async () => {
    const { fake, engine } = await ready();
    fake.world.issues.get("acme/app")![0].comments.push({ author: "ana", body: "It rounds each line." }, { author: "leo", body: "Yes." });
    const [source] = await clientFor(fake).sources();
    const preview = await sourceItem(engine.ctx, source.id, 1);
    expect(preview.comments).toBe(2);
    expect(preview.comments_text).toEqual([{ author: "ana", body: "It rounds each line." }, { author: "leo", body: "Yes." }]);
  });

  it("pages what waits with Sensei's own cursor", async () => {
    const fake = fakeWith({}, 7);
    const client = clientFor(fake);
    const [source] = await client.sources();
    const first = await client.sourceItems(source.id, { limit: 3 });
    expect(first.items.map((item) => item.number)).toEqual([7, 6, 5]);
    expect(first.next).toBe("2");
    const second = await client.sourceItems(source.id, { limit: 3, cursor: first.next! });
    expect(second.items.map((item) => item.number)).toEqual([4, 3, 2]);
    const last = await client.sourceItems(source.id, { limit: 3, cursor: second.next! });
    expect(last).toMatchObject({ items: [{ number: 1 }], next: null });
    await expect(client.sourceItems(source.id, { cursor: "abc" })).rejects.toMatchObject({ code: "invalid_cursor", message: "Genba asked Sensei for a page it does not have. Load the list again." });
    // A limit outside 1 to 100 is brought inside, not refused.
    expect((await client.sourceItems(source.id, { limit: 5000 })).items).toHaveLength(7);
  });

  it("says before turning on that another rule has the label, whatever its case", async () => {
    const { fake, engine } = await ready();
    const client = clientFor(fake);
    const [source] = await client.sources();
    await client.saveAgent({ agent: "someone-elses", input: { issue: "object" }, instructions: "x", output: { summary: "text" } });
    await client.createRule({ name: "Someone else's", source_id: source.id, when: { label: "GENBA" }, start: { agent: "someone-elses" }, at_once: 1, a_day_usd: null, a_month_usd: null, an_item_usd: null });
    const plan = await planLine(engine, LINE);
    expect(plan.can_turn_on).toBe(false);
    expect(plan.blockers).toEqual(["Someone else's already starts from the label genba in acme/app. Give this line another label."]);
    // Sensei says the same, should Genba not have seen it.
    await expect(client.createRule({ name: "x", source_id: source.id, when: { label: "genba" }, start: { agent: "someone-elses" }, at_once: 1, a_day_usd: null, a_month_usd: null, an_item_usd: null })).rejects.toMatchObject({
      status: 409,
      code: "label_taken",
      message: "Another rule on Sensei already starts from this label in this repository. Give the line another label.",
    });
  });

  it("says before turning on that the project has as many rules as Sensei allows", async () => {
    const { fake, engine } = await ready();
    const client = clientFor(fake);
    const [source] = await client.sources();
    await client.saveAgent({ agent: "someone-elses", input: { issue: "object" }, instructions: "x", output: { summary: "text" } });
    for (let n = 0; n < 20; n++) {
      await client.createRule({ name: `Rule ${n}`, source_id: source.id, when: { label: `label-${n}` }, start: { agent: "someone-elses" }, at_once: 1, a_day_usd: null, a_month_usd: null, an_item_usd: null });
    }
    expect((await planLine(engine, LINE)).blockers).toEqual(["The project has 20 rules on Sensei, which is the most it allows. Turn a line off first."]);
  });

  it("does not turn on a line whose repository is connected with a token", async () => {
    const fake = fakeWith();
    fake.repo("acme/web", "token");
    const engine = engineFor(fake);
    await engine.connect();
    engine.ctx.folder.write(LINE, shapeLine({ repo: "acme/web" }).text);
    const plan = await planLine(engine, LINE);
    expect(plan.blockers).toEqual(["This repository is connected with a token, so nothing that happens there reaches Sensei."]);
  });

  it("shows a line Sensei paused because its repository lapsed, and says what to do", async () => {
    const { fake, engine } = await ready();
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    fake.rules.lapse("acme/app");
    await engine.watcher.round();
    const line = floorLine(engine.ctx, engine.ctx.line(LINE)!);
    expect(line.state).toBe("stopped");
    expect(line.paused).toMatchObject({ by: "sensei", sentence: "Sensei paused this line because it lost access to acme/app. Connect it again on Sensei, then resume the line." });
    await expect(resumeLine(engine, LINE)).rejects.toMatchObject({ code: "source_lapsed", message: "Sensei has no access to the repository now. Connect it again on Sensei, then try again." });

    fake.rules.reconnect("acme/app");
    await resumeLine(engine, LINE);
    expect(floorLine(engine.ctx, engine.ctx.line(LINE)!).state).toBe("quiet");
  });

  it("pauses as a person, which is what Sensei then says", async () => {
    const { fake, engine } = await ready();
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    await pauseLine(engine, LINE);
    expect(fake.rules.list()[0]).toMatchObject({ paused: true, paused_why: "by a person" });
    await expect(clientFor(fake).updateRule(fake.rules.list()[0].id, { paused: false } as never)).rejects.toMatchObject({ code: "invalid_rule" });
  });

  it("tries through a rule with a ceiling that says it is one", async () => {
    const { fake, engine } = await ready();
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    const client = clientFor(fake);
    const rule = fake.rules.list()[0];
    expect(await client.tryRule(rule.id, [1, 2], true)).toEqual({ estimate_usd: 8, estimate_note: "A ceiling: each item may spend up to $4.00, and most spend less.", runs: [] });
    await expect(client.tryRule(rule.id, [1, 1], false)).rejects.toMatchObject({ code: "invalid_items", message: "Give 1 to 5 different issue numbers." });
    await expect(client.tryRule(rule.id, [99], false)).rejects.toMatchObject({ status: 400, code: "item_not_found" });
    const tried = await client.tryRule(rule.id, [1], false);
    expect(tried.runs[0]).toMatchObject({ rule_id: rule.id, item: { number: 1 }, policy: { dry_run: true } });
    // A try takes no place of the rule and is not counted in its day.
    expect(fake.rules.list()[0].today).toMatchObject({ started: 0, live: 0 });
    await expect(client.runs({ rule: "not-an-id" })).rejects.toMatchObject({ status: 404, code: "rule_not_found" });
  });
});
