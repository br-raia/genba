/**
 * A line says who it asks, and Sensei asks them.
 *
 * Where Sensei has `asks` in a step's policy, Genba writes the id of the
 * person a line names on each step that can wait, and Sensei asks them when
 * it does: also while no Genba is open. Where Sensei has no such key, Genba
 * hands the question on itself as before (`test/team.test.ts`). Never both.
 *
 * One test for each case `docs/ask.md` writes down.
 */
import { afterEach, describe, expect, it } from "vitest";
import { planLine, turnOn } from "../src/actions/lines.js";
import { tryLine } from "../src/actions/try.js";
import { compile } from "../src/lines/compile.js";
import { parseLine } from "../src/lines/schema.js";
import { SHAPES } from "../src/lines/shapes.js";
import { ASKS_MOVED, CANNOT_ASK } from "../src/lines/plan.js";
import { stepAsks, waitsAt } from "../src/lines/who.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import { readPeople } from "../src/floor/people.js";
import { asksPolicy, detect } from "../src/sensei/abilities.js";
import type { SenseiClient } from "../src/sensei/client.js";
import type { Definition, RunEvent } from "../src/sensei/types.js";
import { askedFor } from "../src/team/asks.js";
import type { FetchLike } from "@senselab-ai/sensei";
import { asked, call, stepOf, UNKNOWN } from "./asking.js";
import { clientFor, fakeWith, shapeLine } from "./help.js";
import { events, LINE, PARENT, pass, policyOnSensei, ready, send, shown } from "./stage3.js";
import { askingLine, closeAll, people, stateOf, team, type TeamStage } from "./teaming.js";

afterEach(closeAll);

const WITHOUT = "This Sensei cannot ask the person a line names by itself yet, so Genba asks them, which it does only while it runs.";
const NOT_KNOWN = "Genba could not check whether this Sensei asks the person a line names by itself, so Genba asks them, which it does only while it runs.";

async function rounds({ fake, engine }: Pick<TeamStage, "fake" | "engine">, times: number): Promise<void> {
  for (let round = 0; round < times; round++) {
    fake.advance(30);
    await engine.watcher.round();
  }
}

/** The steps of the line as Sensei holds them now. */
function stepsOnSensei(fake: FakeSensei, parent = PARENT): { id: string; policy?: Record<string, unknown> }[] {
  const definition = fake.world.agents.get(parent)?.versions.at(-1)?.definition as unknown as { steps?: { id: string; policy?: Record<string, unknown> }[] };
  return definition?.steps ?? [];
}

/** Everything Sensei holds that Genba sent it, as one text. */
const held = (fake: FakeSensei): string => JSON.stringify([[...fake.world.agents.values()], fake.rules.list(), [...fake.world.runs.values()].map((kept) => [kept.run.policy, kept.run.input])]);

/** Every call of Genba to the ask route since `from`. */
const askCalls = (fake: FakeSensei, from = 0): string[] => fake.seen.slice(from).filter((one) => /^POST \/v1\/runs\/[^/]+\/ask$/.test(one));

/** The kinds of a run's events from its newest wait on. */
function sinceWait(fake: FakeSensei, run: string): RunEvent[] {
  const all = fake.world.events.get(run) ?? [];
  return all.slice(all.findLastIndex((event) => event.kind === "waiting"));
}

/** A line with two stations that change the repository, each followed by a person. */
function twoChanges(whole: string | null, first: string | null, second: string | null): string {
  const rows = shapeLine({ limits: { at_once: 5 } }).text.split("\n");
  const end = rows.findIndex((row) => row.startsWith("limits:"));
  const more = [
    "  - name: Polish",
    "    changes_repo: true",
    "    passes_when: the tests pass",
    "    instructions: |",
    "      Tidy what the change left behind, and nothing else.",
    "  - name: Sign off",
    "    person: true",
    ...(second ? [`    asks: ${second}`] : []),
  ];
  rows.splice(end, 0, ...more);
  if (first) rows.splice(rows.findIndex((row) => row.trim() === "- name: Review") + 1, 0, `    asks: ${first}`);
  if (whole) rows.splice(rows.findIndex((row) => row.startsWith("repo:")) + 1, 0, `asks: ${whole}`);
  return rows.join("\n");
}

describe("A Sensei that asks the person a line names", () => {
  it("is sent the person's id on the step that waits, and asks them right after the wait begins: Genba hands nothing on", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { fake, engine, dara, ana, genba } = stage;
    expect(engine.ctx.have.asks_policy).toBe(true);
    // On the step that changes the repository, the last key of its policy, as a written-out id.
    expect(stepsOnSensei(fake).map((step) => [step.id, step.policy?.asks])).toEqual([
      ["triage", undefined],
      ["build", dara],
    ]);
    expect(Object.keys(policyOnSensei(fake)).at(-1)).toBe("asks");
    // Not on the rule, and not on the run: one place says who is asked, whatever starts the line.
    expect(fake.rules.list().map((rule) => rule.asks)).toEqual([null]);
    expect(stateOf(engine).lines[LINE].pushed.asks).toEqual({ build: dara });

    const from = fake.seen.length;
    const item = (await send(stage, 1)).id;
    const step = stepOf(fake, item);
    expect(fake.world.runs.get(item)?.run.policy.asks).toBeUndefined();
    expect(sinceWait(fake, step).map((event) => [event.kind, event.data.user_id ?? null, event.data.by ?? null, event.data.by_user_id])).toEqual([
      ["waiting", null, null, undefined],
      ["asked", dara, "policy", null],
    ]);
    await rounds(stage, 8);
    expect(asked(fake, step)).toHaveLength(1);
    expect(askCalls(fake, from)).toEqual([]);
    expect(events(engine, "line.asked")).toEqual([]);
    expect(Object.keys(stateOf(engine).team.handed)).toEqual([]);
    const detail = engine.ctx.store.get(item)?.detail;
    expect(detail?.waits_for).toMatchObject({ run: step, person: dara, handed: 1 });
    expect(detail?.sensei_asks).toBe(true);

    // Sensei's ask is one of the five of this wait. Genba spent none of the others.
    const admin = await genba.signIn(ana);
    const dialog = (await admin.api("GET", `/api/items/${item}/ask`)).json;
    expect({ handed: dialog.handed, left: dialog.left }).toEqual({ handed: 1, left: 4 });
    expect(dialog.waits_for.name).toBe("Dara Okafor");
  });

  it("asks while no Genba is looking", async () => {
    const stage = await team({ line: askingLine("Dara Okafor"), watch: { hand: async () => undefined } });
    const { fake, dara } = stage;
    const from = fake.seen.length;
    // Nobody has Genba open and its server reads nothing: only Sensei works.
    fake.label("acme/app", 1, "genba");
    fake.advance(600);
    expect(fake.seen.slice(from)).toEqual([]);
    const waits = [...fake.world.runs.values()].filter((kept) => kept.run.status === "waiting" && kept.run.parent_run_id);
    expect(waits).toHaveLength(1);
    expect(asked(fake, waits[0].run.id).map((event) => event.data)).toEqual([{ user_id: dara, by_user_id: null, by: "policy" }]);
  });

  it("leaves the hand-on by a person as it is: Dara hands her question to Sam, and the next wait is asked by Sensei again", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { fake, engine, dara, sam, genba } = stage;
    const item = (await send(stage, 1)).id;
    const step = stepOf(fake, item);
    const person = await genba.signIn(dara);
    const said = await person.api("POST", `/api/items/${item}/ask`, { person: sam });
    expect(said.status).toBe(200);
    await rounds(stage, 6);
    expect(asked(fake, step).map((event) => [event.data.user_id, event.data.by])).toEqual([
      [dara, "policy"],
      [sam, "genba"],
    ]);
    const dialog = (await person.api("GET", `/api/items/${item}/ask`)).json;
    expect({ handed: dialog.handed, left: dialog.left }).toEqual({ handed: 2, left: 3 });

    // Sam says what to change. The item comes back to Review: a new wait, and Sensei asks Dara again.
    const other = await genba.signIn(sam);
    expect((await other.api("POST", `/api/items/${item}/answer`, { decision: "correct", text: "Keep the old name." })).status).toBe(200);
    await pass(stage, 200, 4);
    await rounds(stage, 4);
    expect(engine.ctx.store.get(item)?.state).toBe("needs_person");
    const all = Object.values(fake.world.runs.get(item)?.children ?? {}).flatMap((id) => asked(fake, id));
    expect(all.map((event) => [event.data.user_id, event.data.by])).toEqual([
      [dara, "policy"],
      [sam, "genba"],
      [dara, "policy"],
    ]);
    // Genba's own calls to the ask route: the one a person made.
    expect(askCalls(fake)).toHaveLength(1);
    expect(events(engine, "line.asked")).toEqual([]);
  });
});

describe("A Sensei without the key", () => {
  it("is sent nothing about who is asked, and Genba hands the question on as before", async () => {
    const stage = await team({ line: askingLine("Dara Okafor"), asks_policy: false });
    const { fake, engine, dara } = stage;
    expect(engine.ctx.have.asks_policy).toBe(false);
    expect(policyOnSensei(fake)).not.toHaveProperty("asks");
    expect(stateOf(engine).lines[LINE].pushed.asks).toBeUndefined();
    const plan = await planLine(engine, LINE);
    expect(plan.notes).toContain(WITHOUT);
    expect(plan.can_turn_on).toBe(true);
    const item = (await send(stage, 1)).id;
    expect(held(fake)).not.toContain('"asks"');
    expect(asked(fake, stepOf(fake, item)).map((event) => [event.data.user_id, event.data.by])).toEqual([[dara, "genba"]]);
    expect(askCalls(fake)).toHaveLength(1);
    expect(engine.ctx.store.get(item)?.detail?.sensei_asks).toBeUndefined();
    expect(events(engine, "line.asked")).toHaveLength(1);
  });

  it("compiles a line that names someone exactly as before there was a key, so nothing of it changes on Sensei", () => {
    const line = parseLine(askingLine("Dara Okafor"), LINE, `lines/${LINE}.yaml`).line!;
    const plain = shapeLine({ limits: { at_once: 5 } }).line;
    const without = compile(line, { step_policy: true });
    expect(without.asks).toBeUndefined();
    expect(without.base).toBeUndefined();
    expect(JSON.stringify(without.agents)).toBe(JSON.stringify(compile(plain, { step_policy: true }).agents));
  });
});

describe("How Genba tells whether Sensei asks by itself", () => {
  const counted = (fake: FakeSensei): { runs: number; agents: number; rules: number } => ({ runs: fake.world.runs.size, agents: fake.world.agents.size, rules: fake.rules.list().length });

  it("reads it from a rule when there is one, without one more call", async () => {
    const stage = await ready({ issues: 4 });
    const before = counted(stage.fake);
    const from = stage.fake.seen.length;
    expect((await detect(clientFor(stage.fake))).asks_policy).toBe(true);
    // Two checks for a station's own rules, as before. None for who is asked: the rule says it.
    expect(stage.fake.seen.slice(from).filter((one) => one === "POST /v1/agents/check")).toHaveLength(2);
    expect(counted(stage.fake)).toEqual(before);

    // A rule of a Sensei from before carries no such key.
    stage.fake.world.parts.asks_policy = false;
    const then = stage.fake.seen.length;
    expect((await detect(clientFor(stage.fake))).asks_policy).toBe(false);
    expect(stage.fake.seen.slice(then).filter((one) => one === "POST /v1/agents/check")).toHaveLength(2);
  });

  it("asks Sensei to check one definition when there is no rule: no run is started, nothing is saved, and no line is half made", async () => {
    for (const has of [true, false]) {
      const fake = fakeWith({}, 4);
      people(fake);
      fake.world.parts.asks_policy = has;
      const from = fake.seen.length;
      expect((await detect(clientFor(fake))).asks_policy).toBe(has);
      const calls = fake.seen.slice(from);
      // The two there were, and one more: the same route, which saves nothing and starts nothing.
      expect(calls.filter((one) => one === "POST /v1/agents/check")).toHaveLength(3);
      expect(calls.filter((one) => /^(POST|PATCH|PUT|DELETE) /.test(one) && one !== "POST /v1/agents/check")).toEqual([]);
      expect(counted(fake)).toEqual({ runs: 0, agents: 0, rules: 0 });
    }
  });

  it("tells a Sensei that has the key from its refusal of a person, and one that has not from the policy words it names", async () => {
    // Nobody of the account can be named: the check names an id that is nobody's, and Sensei refuses the person, not the key.
    const fake = fakeWith({}, 4);
    fake.world.people.length = 0;
    fake.world.keyMaker = null;
    const said = call(fake, "POST", "/v1/agents/check", { definition: { steps: [{ id: "one", agent: "nobody-saved", input: {}, policy: { asks: "00000000-0000-4000-8000-000000000000" } }] } });
    expect(said.body).toMatchObject({ ok: false, error: expect.stringMatching(/^steps\[0\]\.policy: asks names a person by their id in one account/) });
    expect((await detect(clientFor(fake))).asks_policy).toBe(true);

    fake.world.parts.asks_policy = false;
    // A Sensei from before `asks` is from before `title` too.
    fake.world.parts.title_policy = false;
    const old = call(fake, "POST", "/v1/agents/check", { definition: { steps: [{ id: "one", agent: "nobody-saved", input: {}, policy: { asks: "00000000-0000-4000-8000-000000000000" } }] } });
    expect(old.body).toMatchObject({ ok: false, error: "steps[0].policy: unknown key 'asks'. Known: draft, closes, branch, pr, approve_before_push, open_pr" });
    expect((await detect(clientFor(fake))).asks_policy).toBe(false);
  });

  it("does not know when the check could not be made, sends nothing about who is asked, says so in the plan, and hands on itself", async () => {
    const made = fakeWith({}, 12);
    let checks = 0;
    // The first check (a station's own rules) is answered. Every later one finds Sensei away.
    const away: FetchLike = async (url, init) => {
      if (init.method === "POST" && new URL(url).pathname === "/v1/agents/check" && /"asks"/.test(String(init.body ?? ""))) {
        checks += 1;
        return { status: 503, body: null, text: async () => JSON.stringify({ error: { code: "unavailable", message: "Try again." } }) };
      }
      return made.fetch(url, init);
    };
    const stage = await team({ use: made, fetch: away, line: false });
    const { fake, engine, dara } = stage;
    expect(engine.ctx.have.asks_policy).toBeNull();
    engine.ctx.folder.write(LINE, askingLine("Dara Okafor"));
    const plan = await planLine(engine, LINE);
    expect(plan.notes).toContain(NOT_KNOWN);
    await turnOn(engine, LINE, plan.digest);
    expect(checks).toBeGreaterThan(1);
    expect(policyOnSensei(fake)).not.toHaveProperty("asks");
    const item = (await send(stage, 1)).id;
    expect(asked(fake, stepOf(fake, item)).map((event) => [event.data.user_id, event.data.by])).toEqual([[dara, "genba"]]);
  });
});

describe("While Genba cannot tell", () => {
  it("takes a refusal about something else, or no answer, for neither a yes nor a no", async () => {
    const says = (answer: unknown): SenseiClient =>
      ({
        checkAgent: async () => {
          if (answer instanceof Error) throw answer;
          return answer;
        },
      }) as unknown as SenseiClient;
    expect(await asksPolicy(says({ ok: false, error: "steps[0].agent: there is no saved agent called 'genba-probe' on this project" }), true, [], null)).toBeNull();
    expect(await asksPolicy(says({ ok: false }), true, null, null)).toBeNull();
    expect(await asksPolicy(says(new Error("Sensei is away")), true, [], null)).toBeNull();
    // A step's policy is where the id goes: a Sensei without one is not asked, and one Genba could not check is not known.
    expect(await asksPolicy(says({ ok: true }), false, [], null)).toBe(false);
    expect(await asksPolicy(says({ ok: true }), null, [], null)).toBeNull();
  });

  it("keeps what it sent last: a line that is on does not read as changed because Sensei could not be asked", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { engine, fake, dara } = stage;
    expect(engine.ctx.line(LINE)?.compiled?.asks).toEqual({ build: dara });
    engine.ctx.have = { ...engine.ctx.have, asks_policy: null };
    const now = engine.ctx.line(LINE)!;
    expect(now.compiled?.asks).toEqual({ build: dara });
    expect(now.compiled?.digest).toBe(now.record.pushed?.digest);
    expect(now.compiled?.notes).toContain(NOT_KNOWN);
    // And the next wait is still Sensei's to ask about.
    const item = (await send(stage, 1)).id;
    expect(asked(fake, stepOf(fake, item)).map((event) => [event.data.user_id, event.data.by])).toEqual([[dara, "policy"]]);
    expect(askCalls(fake)).toEqual([]);
  });
});

describe("A person a line names who cannot be asked", () => {
  it("is said at the line of the file when the line is saved, and is never sent to Sensei: a name nobody has, a role that answers nothing, an id from another account", async () => {
    const stage = await team({ line: false });
    const { fake, engine, genba, ana, noor, lee, dara } = stage;
    const admin = await genba.signIn(ana);
    engine.ctx.folder.write(LINE, shapeLine({ limits: { at_once: 5 } }).text);
    const cases: [string, RegExp][] = [
      ["Nobody Here", /^`asks` names Nobody Here, and nobody of the project on Sensei is called that\./],
      ["Noor Haddad", /^`asks` names Noor Haddad, who cannot answer a line's questions on Sensei\. Name someone who can\.$/],
      [noor, /who cannot answer a line's questions on Sensei\. Name someone who can\.$/],
      // A file copied from another account keeps that account's ids. Lee is a person there, and nobody here.
      [lee, /and nobody of the project on Sensei is called that\./],
      [UNKNOWN, /and nobody of the project on Sensei is called that\./],
    ];
    for (const [who, sentence] of cases) {
      const saved = await admin.api("PUT", `/api/lines/${LINE}/file`, { text: askingLine(who) });
      expect(saved.status, who).toBe(200);
      const read = (await admin.api("GET", `/api/lines/${LINE}/file`)).json;
      expect(read.problems, who).toEqual([{ line: 4, sentence: expect.stringMatching(sentence) }]);
      // It stops nothing: the line is turned on, and that step asks nobody.
      const plan = await planLine(engine, LINE);
      expect(plan.can_turn_on, who).toBe(true);
      await turnOn(engine, LINE, plan.digest);
      expect(policyOnSensei(fake), who).not.toHaveProperty("asks");
      expect(held(fake), who).not.toContain('"asks":"');
    }
    // No run was started to find any of it out, and nobody was asked.
    expect(fake.world.runs.size).toBe(0);
    const item = (await send(stage, 1)).id;
    expect(asked(fake, stepOf(fake, item))).toEqual([]);
    expect(askCalls(fake)).toEqual([]);
    // The same file with someone who can answer goes through.
    engine.ctx.folder.write(LINE, askingLine(dara));
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(policyOnSensei(fake).asks).toBe(dara);
  });

  it("is what Sensei itself refuses when asked directly, in its own words", async () => {
    const { fake, noor, lee, dara } = await team({ line: false });
    fake.world.agents.clear();
    const step = (asks: unknown): unknown => ({ definition: { agent: "asker", steps: [{ id: "one", agent: "nobody-saved", input: {}, policy: { asks } }] } });
    const check = (asks: unknown): string => call(fake, "POST", "/v1/agents/check", step(asks)).body.error;
    expect(check(lee)).toBe(
      `steps[0].policy: asks names a person by their id in one account, and ${lee} is not a person of this one. A definition written for another account keeps that account's ids. GET /v1/people lists the people here: write the id of one of them, or leave asks out`,
    );
    expect(check(noor)).toBe(`steps[0].policy: asks names ${noor}, who can read runs and not answer them. Name someone who can, or have an admin change their role under Team`);
    // A name is not an id, and neither is an expression: who is asked is written out, so it can be checked now.
    expect(check("Dara Okafor")).toBe("steps[0].policy: asks is the id of a person of this account, as GET /v1/people lists it.");
    expect(check("$input.owner")).toBe("steps[0].policy.asks: asks is a person's id written out, so it is checked when the definition is saved: it cannot be worked out when the step starts");
    // The person is looked at before the agent: with Dara, what is wrong is the agent nobody saved.
    expect(check(dara)).toBe("steps[0].agent: there is no saved agent called 'nobody-saved' on this project");
    // Saving it is refused the same way, and nothing is saved.
    const saved = call(fake, "PUT", "/v1/agents/asker", step(lee));
    expect([saved.status, saved.code]).toEqual([400, "invalid_definition"]);
    expect(fake.world.agents.size).toBe(0);
  });
});

describe("A person who leaves later", () => {
  it("is asked by nobody's policy at the next wait, which is the starter's as before, and Genba does not ask in their place", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { fake, engine, dara } = stage;
    (fake.world.people.find((one) => one.id === dara) as { removed: boolean }).removed = true;
    const item = (await send(stage, 1)).id;
    const step = stepOf(fake, item);
    await rounds(stage, 6);
    expect(asked(fake, step)).toEqual([]);
    expect(askCalls(fake)).toEqual([]);
    // The file names Sam now, whom Genba could ask. The run that waits was made to be asked about by Sensei,
    // so this wait is not Genba's to hand on: one thing decides for a wait, and it is the run's own policy.
    engine.ctx.folder.write(LINE, askingLine("Sam Reed"));
    await rounds(stage, 6);
    expect(asked(fake, step)).toEqual([]);
    expect(askCalls(fake)).toEqual([]);
    expect(engine.ctx.store.get(item)?.detail).toMatchObject({ sensei_asks: true, waits_for: { person: fake.world.keyMaker, handed: 0 } });
    // The item is answered as any other.
    expect(engine.ctx.store.get(item)?.state).toBe("needs_person");
  });

  it("shows once Genba reads the people again: the file says so at its line, the line says Sensei does not have who it asks, and turning it on again sends it without them", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { fake, engine, dara, genba, ana } = stage;
    expect(shown(engine).sync.state).toBe("in_sync");
    (fake.world.people.find((one) => one.id === dara) as { removed: boolean }).removed = true;
    await readPeople(engine.ctx);
    const admin = await genba.signIn(ana);
    const read = (await admin.api("GET", `/api/lines/${LINE}/file`)).json;
    expect(read.problems).toEqual([{ line: 4, sentence: expect.stringContaining("nobody of the project on Sensei is called that") }]);
    expect(shown(engine).sync).toMatchObject({ state: "file_changed", sentence: ASKS_MOVED });
    const plan = await planLine(engine, LINE);
    expect(plan.can_turn_on).toBe(true);
    await turnOn(engine, LINE, plan.digest);
    expect(policyOnSensei(fake)).not.toHaveProperty("asks");
    expect(stateOf(engine).lines[LINE].pushed.asks).toBeUndefined();
    expect(shown(engine).sync.state).toBe("in_sync");
  });

  it("refuses the send, before anything of the line is saved, when they left between the reading of the people and the send", async () => {
    const made = fakeWith({}, 12);
    const crew = people(made);
    // Dara leaves right after Genba read the people for this send.
    let leave = false;
    const racing: FetchLike = async (url, init) => {
      const answer = await made.fetch(url, init);
      if (leave && init.method === "GET" && new URL(url).pathname === "/v1/people") (made.world.people.find((one) => one.id === crew.dara) as { removed: boolean }).removed = true;
      return answer;
    };
    const stage = await team({ use: made, fetch: racing, line: false });
    const { fake, engine } = stage;
    engine.ctx.folder.write(LINE, askingLine("Dara Okafor"));
    const plan = await planLine(engine, LINE);
    const before = { agents: fake.world.agents.size, rules: fake.rules.list().length };
    leave = true;
    await expect(turnOn(engine, LINE, plan.digest)).rejects.toMatchObject({ code: "cannot_ask", status: 409, message: CANNOT_ASK });
    expect({ agents: fake.world.agents.size, rules: fake.rules.list().length }).toEqual(before);
    expect(stateOf(engine).lines[LINE]?.pushed ?? null).toBeNull();
    // Looked at again, the plan is without her, and the line is turned on.
    leave = false;
    const again = await planLine(engine, LINE);
    expect(again.digest).not.toBe(plan.digest);
    await turnOn(engine, LINE, again.digest);
    expect(policyOnSensei(fake)).not.toHaveProperty("asks");
  });

  it("does not stop a line that is on from working: Sensei keeps the saved line, and does not take it again with them in it", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { fake, dara } = stage;
    const saved = fake.world.agents.get(PARENT)?.versions.at(-1)?.definition as Definition;
    (fake.world.people.find((one) => one.id === dara) as { removed: boolean }).removed = true;
    // A run of the saved line is taken.
    await send(stage, 2);
    // The same definition, sent again, is not.
    const again = call(fake, "PUT", `/v1/agents/${PARENT}`, { definition: saved });
    expect([again.status, again.code]).toEqual([400, "invalid_definition"]);
    expect(again.body.error.message).toContain(`${dara} is not a person of this one`);
  });
});

describe("A batch", () => {
  it("is nothing a line of Genba compiles to, and Genba never writes who is asked on a run", async () => {
    for (const shape of SHAPES) {
      const text = shapeLine({ shape: shape.id }).text.replace("repo: acme/app", "repo: acme/app\nasks: 11111111-2222-4333-8444-555555555555");
      const parsed = parseLine(text, LINE, `lines/${LINE}.yaml`);
      expect(parsed.problems, shape.id).toEqual([]);
      const compiled = compile(parsed.line!, { step_policy: true, asks: Object.fromEntries(waitsAt(parsed.line!).map((one) => [one.step, "11111111-2222-4333-8444-555555555555"])) });
      for (const agent of compiled.agents) expect(agent, `${shape.id} ${agent.agent}`).not.toHaveProperty("tasks");
      // Only on steps of the one definition that has steps, and only where a step has a policy.
      const withAsks = compiled.agents.filter((agent) => JSON.stringify(agent).includes('"asks"'));
      expect(withAsks.map((agent) => agent.agent), shape.id).toEqual(waitsAt(parsed.line!).length > 0 ? [compiled.parent] : []);
    }
    const stage = await team({ line: askingLine("Dara Okafor") });
    await send(stage, 1);
    const tops = [...stage.fake.world.runs.values()].filter((kept) => !kept.run.parent_run_id);
    expect(tops.length).toBeGreaterThan(0);
    for (const top of tops) expect(top.run.policy).not.toHaveProperty("asks");
  });

  it("takes no `asks` on Sensei, on the run or on a step", async () => {
    const { fake, dara } = await team({ line: false });
    const batch = { repo: "https://github.com/acme/app", tasks: [{ ask: "Rename the flag." }, { ask: "Remove the old route." }] };
    expect(call(fake, "PUT", "/v1/agents/sweep", { definition: { agent: "sweep", ...batch } }).status).toBeLessThan(300);
    const run = call(fake, "POST", "/v1/runs", { agent: "sweep", input: {}, policy: { asks: dara } });
    expect([run.status, run.code, run.body.error.message]).toEqual([400, "invalid_policy", "A batch never stops to ask about one of its tasks, so there is nobody for it to ask: leave asks out."]);
    expect(fake.world.runs.size).toBe(0);
    const step = call(fake, "POST", "/v1/agents/check", { definition: { steps: [{ id: "sweep", agent: "sweep", input: {}, policy: { asks: dara } }] } });
    expect(step.body).toMatchObject({ ok: false, error: "steps[0].policy: a batch never stops to ask about one of its tasks, so there is nobody for it to ask: leave asks off this step" });
  });
});

describe("A line with several stations that name different people", () => {
  it("writes on each step that can wait the person Genba would ask for the station an item shows at, and Sensei asks each in turn", async () => {
    const stage = await team({ line: twoChanges("Ana Lima", "Sam Reed", "Dara Okafor"), issues: 6 });
    const { fake, engine, sam, dara } = stage;
    expect(stepsOnSensei(fake).map((step) => [step.id, step.policy?.asks])).toEqual([
      ["triage", undefined],
      ["build", sam],
      ["polish", dara],
    ]);
    const line = engine.ctx.line(LINE)!.line!;
    // The same person, by the same reading, as the hand-on of a Genba that asks itself.
    for (const { step, station } of waitsAt(line)) expect(stepAsks(engine.ctx, line)[step], step).toBe(askedFor(engine.ctx, engine.ctx.line(LINE), station)?.person);

    const item = (await send(stage, 1)).id;
    const first = stepOf(fake, item);
    expect(asked(fake, first).map((event) => event.data.user_id)).toEqual([sam]);
    expect(engine.ctx.store.get(item)?.station).toBe("review");
    fake.runs.answer(item, "approve", undefined);
    await pass(stage, 400, 4);
    const second = stepOf(fake, item);
    expect(second).not.toBe(first);
    expect(engine.ctx.store.get(item)?.station).toBe("sign_off");
    expect(asked(fake, second).map((event) => [event.data.user_id, event.data.by])).toEqual([[dara, "policy"]]);
    expect(askCalls(fake)).toEqual([]);
  });

  it("asks the line's person where a station names none, and nobody where a station names someone who cannot be asked", async () => {
    const whole = await team({ line: twoChanges("Ana Lima", null, "Dara Okafor") });
    expect(stepsOnSensei(whole.fake).map((step) => step.policy?.asks)).toEqual([undefined, whole.ana, whole.dara]);
    // A station's own name comes first. When it is nobody's, nobody is asked there: the line's person is not put in their place.
    const none = await team({ line: twoChanges("Ana Lima", "Nobody Here", "Noor Haddad") });
    expect(stepsOnSensei(none.fake).map((step) => step.policy?.asks)).toEqual([undefined, undefined, undefined]);
    const part = await team({ line: twoChanges(null, "Sam Reed", null) });
    expect(stepsOnSensei(part.fake).map((step) => step.policy?.asks)).toEqual([undefined, part.sam, undefined]);
    expect(stateOf(part.engine).lines[LINE].pushed.asks).toEqual({ build: part.sam });
  });
});

describe("A line changed while its runs wait", () => {
  it("leaves a waiting run with the person it was made with, asks nobody a second time, and asks the new person from the next item on", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { fake, engine, dara, sam } = stage;
    const item = (await send(stage, 1)).id;
    const step = stepOf(fake, item);
    // The file names Sam now. Until it is turned on again, Sensei has Dara, and the line says so.
    engine.ctx.folder.write(LINE, askingLine("Sam Reed"));
    expect(shown(engine).sync).toMatchObject({ state: "file_changed", sentence: ASKS_MOVED });
    await rounds(stage, 6);
    expect(asked(fake, step).map((event) => event.data.user_id)).toEqual([dara]);
    expect(askCalls(fake)).toEqual([]);

    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    expect(policyOnSensei(fake).asks).toBe(sam);
    await rounds(stage, 6);
    // The wait that was there is Dara's still.
    expect(asked(fake, step).map((event) => event.data.user_id)).toEqual([dara]);
    expect(engine.ctx.store.get(item)?.detail?.waits_for?.person).toBe(dara);
    const next = (await send(stage, 2)).id;
    expect(asked(fake, stepOf(fake, next)).map((event) => [event.data.user_id, event.data.by])).toEqual([[sam, "policy"]]);
    expect(askCalls(fake)).toEqual([]);
    expect(events(engine, "line.asked")).toEqual([]);
  });

  it("says a change that is more than who is asked in the words it had before", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { engine } = stage;
    engine.ctx.folder.write(LINE, askingLine("Sam Reed").replace("the tests pass", "the tests and the linter pass"));
    const sync = shown(engine).sync;
    expect(sync.state).toBe("file_changed");
    expect(sync.sentence).not.toBe(ASKS_MOVED);
  });

  it("hands on itself a wait of a run that was made before Sensei was told who to ask, once, and leaves the next to Sensei", async () => {
    // A line turned on by a Genba from before this: Sensei holds no `asks` for it.
    const stage = await team({ line: askingLine("Dara Okafor"), asks_policy: false, watch: { hand: async () => undefined } });
    const { fake, engine, dara } = stage;
    const item = (await send(stage, 1)).id;
    const step = stepOf(fake, item);
    expect(asked(fake, step)).toEqual([]);
    // This Genba, on a Sensei that asks by itself.
    fake.world.parts.asks_policy = true;
    await engine.abilities();
    expect(engine.ctx.have.asks_policy).toBe(true);
    expect(shown(engine).sync).toMatchObject({ state: "file_changed", sentence: ASKS_MOVED });
    const { handOn } = await import("../src/team/asks.js");
    await handOn(engine);
    await handOn(engine);
    expect(asked(fake, step).map((event) => [event.data.user_id, event.data.by])).toEqual([[dara, "genba"]]);
    await turnOn(engine, LINE, (await planLine(engine, LINE)).digest);
    const next = (await send(stage, 2)).id;
    await handOn(engine);
    expect(asked(fake, stepOf(fake, next)).map((event) => [event.data.user_id, event.data.by])).toEqual([[dara, "policy"]]);
    expect(askCalls(fake)).toHaveLength(1);
  });
});

describe("A try of a line that names someone", () => {
  it("asks nobody the line names: nothing of a try waits for a person, and its run is the person's who tried", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { fake, engine, dara } = stage;
    const from = fake.seen.length;
    const started = await tryLine(engine, LINE, { items: [3, 4] });
    expect(started.try_id).not.toBeNull();
    await pass(stage, 600, 6);
    const tries = [...fake.world.runs.values()].filter((kept) => kept.run.policy.dry_run === true);
    expect(tries.filter((kept) => !kept.run.parent_run_id)).toHaveLength(2);
    for (const kept of tries) {
      expect(kept.run.status, kept.run.id).not.toBe("waiting");
      expect(asked(fake, kept.run.id), kept.run.id).toEqual([]);
      expect((fake.world.events.get(kept.run.id) ?? []).filter((event) => event.kind === "waiting"), kept.run.id).toEqual([]);
      if (!kept.run.parent_run_id) expect(kept.run.started_by).toBe(fake.world.keyMaker);
    }
    expect(askCalls(fake, from)).toEqual([]);
    expect(JSON.stringify(tries.map((kept) => kept.run.started_by))).not.toContain(dara);
  });

  it("is refused while Sensei does not have who the line asks as it is now, in a sentence that says so", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    stage.engine.ctx.folder.write(LINE, askingLine("Sam Reed"));
    await expect(tryLine(stage.engine, LINE, { items: [3] })).rejects.toMatchObject({
      code: "line_changed",
      message: "Sensei does not have who this line asks as it is now. Turn it on again or turn it off, then try it.",
    });
  });
});

describe("Genba on one machine", () => {
  it("sends nothing about who is asked, whatever the file names and whatever Sensei can do", async () => {
    const fake = fakeWith({}, 12);
    const crew = people(fake);
    const stage = await ready({ use: fake, text: askingLine(crew.dara) });
    expect(stage.engine.ctx.team).toBeFalsy();
    expect(policyOnSensei(fake)).not.toHaveProperty("asks");
    expect(stage.engine.ctx.compileFor(LINE, stage.engine.ctx.line(LINE)!.line!)).toEqual({ step_policy: true });
    const item = (await send(stage, 1)).id;
    expect(asked(fake, stepOf(fake, item))).toEqual([]);
    expect(held(fake)).not.toContain('"asks":"');
  });
});

describe("The fake Sensei's `asks`, as the code of Sensei has it", () => {
  const AGENT = { agent: "looker", instructions: "Say what the issue asks for.", output: { answer: "text" } };

  it("takes it on a run, refuses a person it cannot ask, and asks them when the run waits", async () => {
    const { fake, dara, noor, lee } = await team({ line: false });
    expect(call(fake, "PUT", "/v1/agents/looker", { definition: AGENT }).status).toBeLessThan(300);
    const start = (policy: unknown): ReturnType<typeof call> => call(fake, "POST", "/v1/runs", { agent: "looker", input: {}, policy });
    expect([start({ asks: UNKNOWN }).status, start({ asks: UNKNOWN }).code]).toEqual([404, "person_not_found"]);
    expect(start({ asks: lee }).body.error.message).toBe("No such person in this account. GET /v1/people lists them.");
    const cannot = start({ asks: noor });
    expect([cannot.status, cannot.code, cannot.body.error.message]).toEqual([409, "person_cannot_answer", "That person can read runs and not answer them. Ask someone who can, or have an admin change their role under Team."]);
    for (const bad of ["Dara Okafor", 7, true, ["x"], "$input.owner"]) {
      const said = start({ asks: bad });
      expect([said.status, said.code, said.body.error.message], String(bad)).toEqual([400, "invalid_policy", "asks is the id of a person of this account, as GET /v1/people lists it."]);
    }
    expect(fake.world.runs.size).toBe(0);
    // Null names nobody, and the id is kept trimmed and in small letters.
    expect(start({ asks: null }).body.policy).toEqual({});
    expect(start({ asks: `  ${dara.toUpperCase()} ` }).body.policy).toEqual({ asks: dara });
  });

  it("names its policy words when it does not know one, with `asks` among them only when it has it", async () => {
    const { fake } = await team({ line: false });
    expect(call(fake, "PUT", "/v1/agents/looker", { definition: AGENT }).status).toBeLessThan(300);
    const words = (): string => call(fake, "POST", "/v1/runs", { agent: "looker", input: {}, policy: { nonsense: true } }).body.error.message;
    expect(words()).toBe("Unknown policy key 'nonsense'. Allowed: approve_before_push, asks, branch, callback_url, closes, draft, dry_run, image, open_pr, pool, pr, test_command, try_ref.");
    fake.world.parts.asks_policy = false;
    expect(words()).toBe("Unknown policy key 'nonsense'. Allowed: approve_before_push, branch, callback_url, closes, draft, dry_run, image, open_pr, pool, pr, test_command, try_ref.");
    const old = call(fake, "POST", "/v1/runs", { agent: "looker", input: {}, policy: { asks: "11111111-2222-4333-8444-555555555555" } });
    expect([old.status, old.code]).toEqual([400, "invalid_policy"]);
    expect(old.body.error.message).toContain("Unknown policy key 'asks'");
    expect(fake.world.runs.size).toBe(0);
  });

  it("takes it on a rule and takes it off with null, shows it on every rule, and starts a try of the rule without it", async () => {
    const stage = await team({});
    const { fake, dara, noor } = stage;
    const rule = fake.rules.list()[0];
    expect(rule).toHaveProperty("asks", null);
    const patch = (asks: unknown): ReturnType<typeof call> => call(fake, "PATCH", `/v1/rules/${rule.id}`, { asks });
    expect(patch(dara).body.asks).toBe(dara);
    expect(call(fake, "GET", `/v1/rules/${rule.id}`).body.asks).toBe(dara);
    const cannot = patch(noor);
    expect([cannot.status, cannot.code]).toEqual([409, "person_cannot_answer"]);
    expect([patch(UNKNOWN).status, patch(UNKNOWN).code]).toEqual([404, "person_not_found"]);
    const bad = patch("Dara Okafor");
    expect([bad.status, bad.code, bad.body.error.message]).toEqual([400, "invalid_rule", "asks is the id of a person of this account, as GET /v1/people lists it. Send null for the person each run is started for."]);
    expect(fake.rules.list()[0].asks).toBe(dara);

    // The rule's runs carry it, and the step that waits asks her.
    const item = (await send(stage, 1)).id;
    expect(fake.world.runs.get(item)?.run.policy).toMatchObject({ asks: dara });
    expect(asked(fake, stepOf(fake, item)).map((event) => [event.data.user_id, event.data.by])).toEqual([[dara, "policy"]]);
    expect(askCalls(fake)).toEqual([]);

    expect(patch(null).body.asks).toBeNull();
    const next = (await send(stage, 2)).id;
    expect(fake.world.runs.get(next)?.run.policy).not.toHaveProperty("asks");
    expect(asked(fake, stepOf(fake, next))).toEqual([]);

    // A Sensei from before has no such key on a rule, and refuses it.
    fake.world.parts.asks_policy = false;
    expect(fake.rules.list()[0]).not.toHaveProperty("asks");
    expect(patch(dara).code).toBe("invalid_rule");
  });

  it("lets a step's own person go before the run's, and asks nobody for a person who has left by the time the run waits", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { fake, dara, sam } = stage;
    const rule = fake.rules.list()[0];
    call(fake, "PATCH", `/v1/rules/${rule.id}`, { asks: sam });
    const item = (await send(stage, 1)).id;
    expect(asked(fake, stepOf(fake, item)).map((event) => event.data.user_id)).toEqual([dara]);
    (fake.world.people.find((one) => one.id === dara) as { removed: boolean }).removed = true;
    const next = (await send(stage, 2)).id;
    expect(fake.world.runs.get(stepOf(fake, next))?.run.policy.asks).toBe(dara);
    expect(asked(fake, stepOf(fake, next))).toEqual([]);
  });

  it("starts a rule's run without a person who left since the rule was saved, and does not refuse the run", async () => {
    const stage = await team({});
    const { fake, dara } = stage;
    const rule = fake.rules.list()[0];
    expect(call(fake, "PATCH", `/v1/rules/${rule.id}`, { asks: dara }).body.asks).toBe(dara);
    (fake.world.people.find((one) => one.id === dara) as { removed: boolean }).removed = true;
    const item = (await send(stage, 1)).id;
    expect(fake.world.runs.get(item)?.run.policy).not.toHaveProperty("asks");
    expect(asked(fake, stepOf(fake, item))).toEqual([]);
    // The rule still names them: Sensei leaves that to whoever looks after the rule.
    expect(fake.rules.list()[0].asks).toBe(dara);
  });

  it("counts its own ask among the five of a wait", async () => {
    const stage = await team({ line: askingLine("Dara Okafor") });
    const { fake, dara, sam, ana } = stage;
    const item = (await send(stage, 1)).id;
    const turns = [sam, ana, dara, sam];
    for (const person of turns) expect(call(fake, "POST", `/v1/runs/${item}/ask`, { person }).status, person).toBe(202);
    const sixth = call(fake, "POST", `/v1/runs/${item}/ask`, { person: ana });
    expect([sixth.status, sixth.code, sixth.body.error.message]).toEqual([429, "asked_too_often", "This question was handed on 5 times already. Answer it, or wait for the last person asked."]);
    expect(asked(fake, stepOf(fake, item))).toHaveLength(5);
  });
});

// What the tests above lean on, so a change of either shows here first.
it("keeps a client's check of a definition free of anything saved", async () => {
  const fake = fakeWith({}, 2);
  const said = await clientFor(fake).checkAgent({ agent: "x", instructions: "Do it.", output: { a: "text" } } as Definition);
  expect(said.ok).toBe(true);
  expect(fake.world.agents.size).toBe(0);
  expect(fake.world.runs.size).toBe(0);
});
