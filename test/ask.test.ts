/**
 * Asking someone else about a waiting item, in the engine: who an item
 * waits for, what the pages are told, each refusal's sentence, the usage
 * event, the commands, and how often Sensei is called.
 *
 * The pressure rows of `docs/ask.md` are in `test/ask-pressure.test.ts`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { askOptions, askSomeone, peopleList, personNamed } from "../src/actions/ask.js";
import { answerItem } from "../src/actions/items.js";
import { HELP, parseArgs, type Command } from "../src/cli/args.js";
import { commandCode, runCommand, type Io, type LineCommand } from "../src/cli/commands.js";
import type { Engine } from "../src/engine/engine.js";
import { itemDetail } from "../src/floor/items.js";
import { floor } from "../src/floor/lines.js";
import { needsYou, stationDetail } from "../src/floor/pages.js";
import { keepPeople, MOST_PEOPLE, PEOPLE_EVERY_MS } from "../src/floor/people.js";
import { askedOf } from "../src/floor/read.js";
import { explain } from "../src/refusal.js";
import { WITHOUT } from "../src/sensei/abilities.js";
import { toProblem } from "../src/sensei/errors.js";
import type { RunEvent } from "../src/sensei/types.js";
import { session } from "../src/server/views.js";
import type { AskDone, AskOptions, ItemDetail, Need, NeedsYouResponse } from "../src/shared/api.js";
import { ASK_CAP, cleanNote, isPersonId, NOTE_MAX, noteLength } from "../src/shared/ask.js";
import { ALLOWED_FIELDS } from "../src/telemetry/telemetry.js";
import { USER_ID } from "../src/fake/world.js";
import { SenseiError } from "@senselab-ai/sensei";
import { ask, asked, calls, stepOf, UNKNOWN, waiting, type Waiting } from "./asking.js";
import { filesUnder, startGenba, type Genba } from "./help.js";
import { comeOut, events, LINE, pass, range, ready, send, shown, type Stage } from "./stage3.js";

const item = (stage: Stage, id: string): ItemDetail => itemDetail(stage.engine.ctx, stage.engine.ctx.store.get(id)!);
const needs = (stage: Stage): NeedsYouResponse => needsYou(stage.engine.ctx, 200, 0);
const count = (stage: Stage): number => session(stage.engine.ctx, "http://127.0.0.1:1", "t").needs_you;
const rounds = async (engine: Engine, times: number): Promise<void> => {
  for (let round = 0; round < times; round++) await engine.watcher.round();
};

async function refusal(work: Promise<unknown>): Promise<{ code: string; sentence: string; status: number } | null> {
  try {
    await work;
    return null;
  } catch (thrown) {
    const { code, sentence, status } = explain(thrown);
    return { code, sentence, status };
  }
}

const event = (seq: number, kind: string, data: Record<string, unknown> = {}): RunEvent => ({ seq, kind, attempt: 1, data, at: `2026-12-04T10:00:${String(seq).padStart(2, "0")}Z` });

describe("who a run waits for, from its events", () => {
  it("is the person of the newest asked after the newest waiting, else the person who started it", () => {
    expect(askedOf([event(1, "waiting")], "starter")).toEqual({ person: "starter", asked_at: null, handed: 0 });
    expect(askedOf([event(1, "waiting"), event(2, "asked", { user_id: "dara" }), event(3, "asked", { user_id: "sam" })], "starter")).toEqual({
      person: "sam",
      asked_at: "2026-12-04T10:00:03Z",
      handed: 2,
    });
  });

  it("starts clean at a new wait of the same run: an asked from before it counts for nothing", () => {
    const old = [event(1, "waiting"), event(2, "asked", { user_id: "dara" }), event(3, "answer"), event(4, "waiting")];
    expect(askedOf(old, "starter")).toEqual({ person: "starter", asked_at: null, handed: 0 });
    expect(askedOf([...old, event(5, "asked", { user_id: "sam" })], null)).toMatchObject({ person: "sam", handed: 1 });
  });

  it("names nobody when Sensei says nobody: no waiting event, no starter, or an asked with no person in it", () => {
    expect(askedOf([], null)).toEqual({ person: null, asked_at: null, handed: 0 });
    expect(askedOf([event(1, "asked", { user_id: "dara" })], null)).toEqual({ person: null, asked_at: null, handed: 0 });
    expect(askedOf([event(1, "waiting"), event(2, "asked", { user_id: 7 })], "starter")).toEqual({ person: "starter", asked_at: null, handed: 0 });
  });
});

describe("a note, cleaned as Sensei cleans it", () => {
  it("replaces a NUL and half a surrogate pair, collapses whitespace, and counts a letter outside the basic plane once", () => {
    expect(cleanNote("  a\u0000b \n\t c \ud83d d\ude42  ")).toBe("a\uFFFDb c \uFFFD d\uFFFD");
    expect(cleanNote("fine 🙂 as it is")).toBe("fine 🙂 as it is");
    expect(cleanNote(" \n ")).toBe("");
    expect(noteLength("🙂".repeat(NOTE_MAX))).toBe(NOTE_MAX);
    expect(noteLength(`${"x".repeat(250)}  \n  ${"y".repeat(249)}`)).toBe(500);
    expect(isPersonId(USER_ID)).toBe(true);
    expect(isPersonId("Dara Okafor")).toBe(false);
  });
});

describe("who an item waits for, on the pages", () => {
  it("waits for you until someone is asked, then says who, stays in Needs you, and no longer counts", async () => {
    const stage = await waiting();
    expect(item(stage, stage.item)).toMatchObject({
      sentence: "It waits for you at Review.",
      waits_for: { you: true, name: null, asked_at: null, sentence: null },
      can: { answer: true, ask: true },
    });
    expect(needs(stage)).toMatchObject({ total: 1, for_you: 1, for_others: 0, items: [{ sentence: "#1 waits for you at Review.", can_ask: true }] });
    expect(count(stage)).toBe(1);
    expect(shown(stage.engine)).toMatchObject({ sentence: "#1 waits for you at Review.", needs: { for_you: true } });
    expect(shown(stage.engine).stations.map((station) => station.waits_for)).toEqual([null, null, null]);

    const done = await askSomeone(stage.engine, stage.item, { person: stage.dara });
    expect(done).toMatchObject({ ok: true, sentence: "Dara Okafor was asked.", waits_for: { you: false, name: "Dara Okafor", sentence: "Dara Okafor was asked" } });
    const when = asked(stage.fake, stage.step)[0].at;
    expect(item(stage, stage.item)).toMatchObject({
      state: "needs_person",
      sentence: "It waits for Dara Okafor at Review.",
      waits_for: { you: false, name: "Dara Okafor", asked_at: when, sentence: "Dara Okafor was asked" },
      // A person can still answer an item they handed to someone else.
      can: { answer: true, ask: true },
    });
    expect(needs(stage)).toMatchObject({ total: 1, for_you: 0, for_others: 1, items: [{ sentence: "#1 waits for Dara Okafor at Review.", waits_for: { you: false, name: "Dara Okafor" } }] });
    expect(count(stage)).toBe(0);
    expect(floor(stage.engine.ctx, { limit: 50, cursor: 0 }).needs_you).toBe(0);
    expect(shown(stage.engine)).toMatchObject({ state: "needs_person", sentence: "#1 waits for Dara Okafor at Review.", needs: { for_you: false } });
    expect(shown(stage.engine).stations.map((station) => [station.id, station.lamp, station.waits_for])).toEqual([
      ["triage", "idle", null],
      ["build", "idle", null],
      ["review", "asks", "Dara Okafor"],
    ]);
    const station = stationDetail(stage.engine.ctx, stage.engine.ctx.line(LINE)!, "review")!;
    expect(station.waiting).toMatchObject([{ ref: "#1", waits_for: { you: false, name: "Dara Okafor", sentence: "Dara Okafor was asked" } }]);

    // Still theirs to answer: the answer goes through as it always did.
    expect((await answerItem(stage.engine, stage.item, { decision: "approve" })).sentence).toBe("Sensei is pushing the change.");
  });

  it("sorts what waits for someone else after what waits for you and after offers, and a line names what waits for you first", async () => {
    const stage = await waiting({ offer_after: 5 });
    await comeOut(stage, ...range(2, 6));
    const mine = (await send(stage, 7)).id;
    expect(needs(stage).items.map((need) => need.kind)).toEqual(["item", "item", "offer"]);
    // The oldest is handed on: it goes to the end, behind the offer.
    await askSomeone(stage.engine, stage.item, { person: stage.dara });
    const listed = needs(stage);
    expect(listed.items.map((need) => (need.kind === "item" ? need.item.ref : need.kind))).toEqual(["#7", "offer", "#1"]);
    expect(listed).toMatchObject({ total: 3, for_you: 2, for_others: 1 });
    expect(count(stage)).toBe(2);
    expect(shown(stage.engine).sentence).toBe("#7 waits for you at Review, and 1 more waits.");
    // Something on the station waits for you, so the station reads as it always did.
    expect(shown(stage.engine).stations[2]).toMatchObject({ lamp: "asks", on: 2, waits_for: null });

    await askSomeone(stage.engine, mine, { person: stage.sam });
    expect(shown(stage.engine).sentence).toBe("#1 waits for Dara Okafor at Review, and 1 more waits.");
    expect(shown(stage.engine).stations[2].waits_for).toBe("Dara Okafor and 1 other");
    expect(count(stage)).toBe(1);
  });

  it("says you were asked when the question was handed to you, and names the starter when someone else started the item", async () => {
    const stage = await waiting();
    // An item someone else started: it waits for them until it is handed on.
    stage.fake.world.keyMaker = stage.dara;
    stage.fake.label("acme/app", 2, "genba");
    stage.fake.world.keyMaker = USER_ID;
    await pass(stage);
    const theirs = stage.engine.ctx.store.all().find((one) => one.number === 2)!.id;
    expect(item(stage, theirs)).toMatchObject({ sentence: "It waits for Dara Okafor at Review.", waits_for: { you: false, name: "Dara Okafor", asked_at: null, sentence: null } });
    expect(count(stage)).toBe(1);

    // Dara hands it to Ana, from somewhere else.
    expect(ask(stage.fake, theirs, { person: USER_ID }).status).toBe(202);
    await stage.engine.watcher.readAsked(theirs);
    expect(item(stage, theirs)).toMatchObject({ sentence: "It waits for you at Review.", waits_for: { you: true, name: null, sentence: "You were asked" } });
    expect(count(stage)).toBe(2);
  });

  it("does not trust what it read of an item that has changed since: until it is read again it waits for you", async () => {
    const stage = await waiting();
    await askSomeone(stage.engine, stage.item, { person: stage.dara });
    expect(item(stage, stage.item).waits_for).toMatchObject({ you: false, name: "Dara Okafor" });
    // Sensei's list says the item changed (a new wait, say), and its stations were not read again yet.
    const kept = stage.engine.ctx.store.get(stage.item)!;
    const print = kept.fingerprint;
    kept.fingerprint = `${print} changed`;
    expect(item(stage, stage.item)).toMatchObject({ sentence: "It waits for you at Review.", waits_for: { you: true, name: null, asked_at: null, sentence: null } });
    expect(count(stage)).toBe(1);
    kept.fingerprint = print;
    expect(count(stage)).toBe(0);
  });

  it("says it waits for you again when a person takes the question back, and counts it as theirs", async () => {
    const stage = await waiting();
    await askSomeone(stage.engine, stage.item, { person: stage.dara });
    expect(count(stage)).toBe(0);
    const back = await askSomeone(stage.engine, stage.item, { person: USER_ID });
    expect(back).toMatchObject({ sentence: "It waits for you again.", waits_for: { you: true, name: null, sentence: "You were asked" } });
    expect(count(stage)).toBe(1);
    expect(needs(stage)).toMatchObject({ for_you: 1, for_others: 0 });
    // Both hand-ons were counted, and the person at this machine is in neither.
    expect(events(stage.engine, "item.asked").map((event) => event.data.handed).sort()).toEqual([1, 2]);
  });

  it("calls a person with no name a person with no name, and a person the list does not hold someone else", async () => {
    let nameless = "";
    const stage = await waiting({ people: (fake) => void (nameless = fake.person({ name: null }).id) });
    expect((await askSomeone(stage.engine, stage.item, { person: nameless })).sentence).toBe("A person with no name was asked.");
    expect(item(stage, stage.item)).toMatchObject({ sentence: "It waits for a person with no name at Review.", waits_for: { name: "a person with no name", sentence: "A person with no name was asked" } });
    expect(shown(stage.engine).stations[2].waits_for).toBe("a person with no name");

    // Someone new joined and was asked from somewhere else. Genba's list is a moment old.
    const late = stage.fake.person({ name: "Noor Haddad" }).id;
    ask(stage.fake, stage.item, { person: late });
    await stage.engine.watcher.readAsked(stage.item);
    expect(item(stage, stage.item)).toMatchObject({ sentence: "It waits for someone else at Review.", waits_for: { name: "someone else", sentence: "Someone else was asked" } });
    // A minute later the people are read again, because a waiting item names someone the list does not hold.
    stage.fake.advance(61);
    await rounds(stage.engine, 1);
    expect(item(stage, stage.item).sentence).toBe("It waits for Noor Haddad at Review.");
  });

  it("sees a question handed on from somewhere else, and that a new wait starts clean", async () => {
    const stage = await waiting();
    await rounds(stage.engine, 3);
    ask(stage.fake, stage.item, { person: stage.sam, note: "From another Genba." });
    await rounds(stage.engine, 10);
    expect(item(stage, stage.item).sentence).toBe("It waits for Sam Reed at Review.");
    expect(count(stage)).toBe(0);

    // Sam says what to change. The station works again and waits again: that wait is nobody's but the starter's.
    stage.fake.runs.answer(stage.item, "correct", "Keep the old name.");
    await pass(stage);
    expect(item(stage, stage.item)).toMatchObject({ state: "needs_person", sentence: "It waits for you at Review.", waits_for: { you: true, name: null, asked_at: null, sentence: null } });
    expect(count(stage)).toBe(1);
  });

  it("keeps of an asked event only who and when: the note is never held", async () => {
    const stage = await waiting();
    await askSomeone(stage.engine, stage.item, { person: stage.dara, note: "The WOMBAT ledger rounds half up." });
    await rounds(stage.engine, 12);
    const held = JSON.stringify([stage.engine.ctx.store.get(stage.item), filesUnder(stage.engine.ctx.dir)]);
    expect(held).not.toContain("WOMBAT");
    expect(asked(stage.fake, stage.step)[0].data.note).toBe("The WOMBAT ledger rounds half up.");
  });
});

describe("the dialog: who can be asked", () => {
  it("lists the people who can answer by name, marks you and who is asked now, and leaves out those who cannot answer", async () => {
    const stage = await waiting();
    const options = await askOptions(stage.engine, stage.item);
    expect(options).toMatchObject({ truncated: false, cannot_answer: 1, handed: 0, left: ASK_CAP, sentence: "It waits for you now.", waits_for: { you: true } });
    expect(options.people).toEqual([
      { id: USER_ID, name: "Ana Lima", label: "Ana Lima", mark: null, you: true, asked_now: true },
      { id: stage.dara, name: "Dara Okafor", label: "Dara Okafor", mark: null, you: false, asked_now: false },
      { id: stage.sam, name: "Sam Reed", label: "Sam Reed", mark: null, you: false, asked_now: false },
    ]);
    expect(JSON.stringify(options)).not.toMatch(/Kofi|Lena|@/);

    await askSomeone(stage.engine, stage.item, { person: stage.dara });
    const after = await askOptions(stage.engine, stage.item);
    expect(after).toMatchObject({ handed: 1, left: 4, sentence: "It waits for Dara Okafor now." });
    expect(after.people.map((person) => [person.label, person.asked_now])).toEqual([["Ana Lima", false], ["Dara Okafor", true], ["Sam Reed", false]]);
  });

  it("says so when you are the only one who can answer", async () => {
    const stage = await waiting();
    stage.fake.removePerson(stage.dara);
    stage.fake.removePerson(stage.sam);
    expect(await askOptions(stage.engine, stage.item)).toMatchObject({ people: [{ label: "Ana Lima" }], cannot_answer: 1, sentence: "Nobody else on this account can answer a line's questions." });
  });

  it("is refused in one sentence for an item that does not wait", async () => {
    const stage = await waiting();
    await answerItem(stage.engine, stage.item, { decision: "approve" });
    await pass(stage, 30);
    expect(await refusal(askOptions(stage.engine, stage.item))).toEqual({ code: "not_waiting", sentence: "This issue is not waiting for an answer any more.", status: 409 });
    expect(item(stage, stage.item).can.ask).toBe(false);
  });
});

describe("each refusal has its own sentence that says what to do", () => {
  const SENTENCES: Record<string, string> = {
    missing_person: "Pick who to ask.",
    invalid_note: "The note is too long. Keep it to 500 characters.",
    run_not_found: "Sensei does not have this piece of work.",
    person_not_found: "Sensei does not have this person any more. Pick someone else.",
    person_cannot_answer: "This person cannot answer a line's questions on Sensei. Pick someone who can.",
    asked_too_often: "This question was handed on five times. It must be answered now.",
    body_too_large: "That is too much for Sensei to take at once. Make it shorter.",
    invalid_json: "Sensei could not read what Genba sent. Try again.",
  };

  it.each(Object.entries(SENTENCES))("%s, as Sensei codes it", (code, sentence) => {
    const status = code === "asked_too_often" ? 429 : code.endsWith("not_found") ? 404 : code === "body_too_large" ? 413 : 400;
    const problem = toProblem(new SenseiError(status, "Whatever Sensei wrote.", code), "");
    // The code's own sentence wins over what the status alone would say, and nothing Sensei wrote is passed on.
    expect(problem.message).toBe(sentence);
    expect(problem.code).toBe(code);
  });

  it("refuses here, before Sensei is called, when nobody was picked or the note is too long", async () => {
    const stage = await waiting();
    const from = stage.fake.seen.length;
    for (const person of [undefined, "", "Dara Okafor", 7]) {
      expect(await refusal(askSomeone(stage.engine, stage.item, { person: person as string }))).toEqual({ code: "missing_person", sentence: "Pick who to ask.", status: 400 });
    }
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara, note: "x".repeat(NOTE_MAX + 1) }))).toEqual({
      code: "invalid_note",
      sentence: "The note is too long. Keep it to 500 characters.",
      status: 400,
    });
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara, note: 7 as unknown as string }))).toMatchObject({ code: "invalid_note", sentence: "The note must be text." });
    expect(calls(stage.fake, from, /ask$/)).toEqual([]);
    expect(events(stage.engine, "item.asked")).toEqual([]);
  });

  it("says what Sensei said no to: a person who cannot answer, a person who is gone, an item Sensei no longer has", async () => {
    const stage = await waiting();
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.kofi }))).toEqual({ code: "sensei_person_cannot_answer", sentence: SENTENCES.person_cannot_answer, status: 502 });
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.gone }))).toEqual({ code: "sensei_person_not_found", sentence: SENTENCES.person_not_found, status: 502 });
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: UNKNOWN }))).toMatchObject({ code: "sensei_person_not_found" });
    stage.fake.world.runs.delete(stage.item);
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara }))).toEqual({ code: "sensei_run_not_found", sentence: SENTENCES.run_not_found, status: 502 });
    expect(events(stage.engine, "item.asked")).toEqual([]);
  });

  it("says the question was handed on five times and must now be answered, and still lets it be answered", async () => {
    const stage = await waiting();
    for (let time = 0; time < ASK_CAP; time++) await askSomeone(stage.engine, stage.item, { person: time % 2 === 0 ? stage.dara : stage.sam });
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.sam }))).toEqual({ code: "sensei_asked_too_often", sentence: SENTENCES.asked_too_often, status: 502 });
    expect(await askOptions(stage.engine, stage.item)).toMatchObject({ handed: 5, left: 0, sentence: "This question was handed on five times. It must be answered now." });
    expect(events(stage.engine, "item.asked").map((one) => one.data.handed)).toEqual([5, 4, 3, 2, 1]);
    expect((await answerItem(stage.engine, stage.item, { decision: "reject" })).sentence).toBe("The issue was stopped. Nothing was opened.");
  });
});

describe("the usage event of a question handed on", () => {
  it("says how long the item waited, whether a note went with it, how often it was handed on and how many could be asked, and nothing about who or what", async () => {
    const stage = await waiting();
    stage.fake.advance(600);
    await askSomeone(stage.engine, stage.item, { person: stage.dara, note: "Please look, says the QUOKKA." });
    await askSomeone(stage.engine, stage.item, { person: stage.sam });
    const recorded = events(stage.engine, "item.asked").reverse();
    expect(recorded.map(({ line, run_id, station, data }) => ({ line, run_id, station, data }))).toEqual([
      { line: LINE, run_id: stage.item, station: "review", data: { waited_s: expect.any(Number), with_note: true, handed: 1, people: 3 } },
      { line: LINE, run_id: stage.item, station: "review", data: { waited_s: expect.any(Number), with_note: false, handed: 2, people: 3 } },
    ]);
    expect(recorded[0].data.waited_s as number).toBeGreaterThanOrEqual(600);
    const text = JSON.stringify(recorded);
    for (const never of ["Dara", "Okafor", "Sam", "Reed", "QUOKKA", "Please", stage.dara, stage.sam, USER_ID, "@"]) expect(text, never).not.toContain(never);
  });

  it("can hold only those four fields, none of which is a name, a note or a person", () => {
    expect(ALLOWED_FIELDS["item.asked"]).toEqual(["waited_s", "with_note", "handed", "people"]);
    const all = new Set(Object.values(ALLOWED_FIELDS).flat());
    for (const never of ["person", "person_id", "user_id", "asked", "who", "name", "note"]) expect(all.has(never), never).toBe(false);
  });
});

describe("how often Sensei is asked", () => {
  it("reads the people once when Genba connects, then at most once a minute, whatever the number of rounds", async () => {
    const stage = await ready();
    const people = (from: number): number => calls(stage.fake, from, /^GET \/v1\/people$/).length;
    // Once, while Genba asked what this Sensei can do.
    expect(people(0)).toBe(1);
    await send(stage, 1);
    // Fifty rounds in which the clock does not move: none.
    let from = stage.fake.seen.length;
    await rounds(stage.engine, 50);
    expect(people(from)).toBe(0);
    // Ten minutes of rounds every three seconds: at most one a minute, and fewer, since they are read with the other lists.
    from = stage.fake.seen.length;
    for (let round = 0; round < 200; round++) {
      stage.fake.advance(3);
      await stage.engine.watcher.round();
    }
    expect(people(from)).toBeGreaterThanOrEqual(1);
    expect(people(from)).toBeLessThanOrEqual((200 * 3000) / PEOPLE_EVERY_MS);
  });

  it("does not read the people again within a minute of a reading the dialog made", async () => {
    const stage = await waiting();
    stage.fake.advance(61);
    await askOptions(stage.engine, stage.item);
    const from = stage.fake.seen.length;
    await rounds(stage.engine, 30);
    expect(calls(stage.fake, from, /people/)).toEqual([]);
    // A minute after that reading it is due again, and read once.
    stage.fake.advance(61);
    await rounds(stage.engine, 30);
    expect(calls(stage.fake, from, /people/)).toEqual(["GET /v1/people"]);
  });

  it("keeps 200 people at most, whatever Sensei answers, with names and ids cut", async () => {
    const stage = await ready();
    const many = Array.from({ length: MOST_PEOPLE + 50 }, (_, at) => ({ id: `id-${at}-${"x".repeat(100)}`, name: `Person ${at} ${"n".repeat(300)}`, role: "developer", can: { change: true, admin: false }, you: false }));
    const kept = keepPeople(stage.engine.ctx, { object: "list", data: many, truncated: true });
    expect(kept.all.length).toBe(MOST_PEOPLE);
    expect(kept.truncated).toBe(true);
    expect(Math.max(...kept.all.map((one) => one.id.length))).toBe(64);
    expect(Math.max(...kept.all.map((one) => (one.name ?? "").length))).toBeLessThanOrEqual(123);
    // What is not a list, or holds what is not a person, keeps nothing and throws nothing.
    expect(keepPeople(stage.engine.ctx, { object: "list", data: [null, { name: "No id" }], truncated: false } as never).all).toEqual([]);
    expect(keepPeople(stage.engine.ctx, {} as never).all).toEqual([]);
  });

  it("does not read the people every round when Sensei fails to answer for them", async () => {
    const stage = await waiting();
    stage.engine.ctx.people = null;
    stage.fake.failing = { times: 1000, status: 500, only: /people/ };
    stage.fake.advance(61);
    let from = stage.fake.seen.length;
    await rounds(stage.engine, 30);
    // One try in thirty rounds, with the tries a read makes of it. The floor does not go stale for it.
    const tries = calls(stage.fake, from, /people/).length;
    expect(tries).toBeGreaterThanOrEqual(1);
    expect(tries).toBeLessThanOrEqual(3);
    expect(stage.engine.ctx.stale).toBeNull();
    // A minute later it is tried once more, and no sooner.
    stage.fake.advance(59);
    from = stage.fake.seen.length;
    await rounds(stage.engine, 10);
    expect(calls(stage.fake, from, /people/)).toEqual([]);
    stage.fake.advance(2);
    await rounds(stage.engine, 10);
    expect(calls(stage.fake, from, /people/).length).toBe(tries);
  });

  it("makes one call of events in ten rounds for who is asked, however many items wait, and none for the items themselves", async () => {
    const stage = await waiting();
    for (const issue of [2, 3, 4, 5]) await send(stage, issue);
    expect(needs(stage).total).toBe(5);
    await rounds(stage.engine, 3);
    const from = stage.fake.seen.length;
    await rounds(stage.engine, 40);
    expect(calls(stage.fake, from, /^GET \/v1\/runs\/[^/]+$/)).toEqual([]);
    const read = calls(stage.fake, from, /^GET \/v1\/runs\/[^/]+\/events$/);
    expect(read.length).toBe(4);
    // Each time another item: the one looked at least lately.
    expect(new Set(read).size).toBe(4);
  });

  it("opens the dialog with one reading of the people and one of the item's events, and asks with one write and one reading", async () => {
    const stage = await waiting();
    let from = stage.fake.seen.length;
    await askOptions(stage.engine, stage.item);
    expect(stage.fake.seen.slice(from)).toEqual(["GET /v1/people", `GET /v1/runs/${stage.step}/events`]);
    from = stage.fake.seen.length;
    await askSomeone(stage.engine, stage.item, { person: stage.dara });
    expect(stage.fake.seen.slice(from)).toEqual([`POST /v1/runs/${stage.item}/ask`, `GET /v1/runs/${stage.step}/events`]);
  });

  it("keeps at most the 200 people Sensei lists, with names cut short", async () => {
    const stage = await waiting({
      people: (fake) => {
        for (let number = 0; number < 260; number++) fake.person({ name: `Person ${String(number).padStart(3, "0")} ${"x".repeat(300)}` });
      },
    });
    const kept = stage.engine.ctx.people!;
    expect(kept.all).toHaveLength(MOST_PEOPLE);
    expect(kept.truncated).toBe(true);
    expect(Math.max(...kept.all.map((one) => one.name?.length ?? 0))).toBeLessThanOrEqual(120);
  });
});

describe("the commands", () => {
  function terminal(): { io: Io; said: string[] } {
    const said: string[] = [];
    return { io: { say: (line) => void said.push(line), ask: null, wait: async () => undefined }, said };
  }
  const command = (...typed: string[]): LineCommand => {
    const read = parseArgs(typed);
    if ("problem" in read) throw new Error(read.problem);
    return read.command as LineCommand;
  };
  async function run(stage: Stage, ...typed: string[]): Promise<{ said: string[]; refused: string | null; code: string | null }> {
    const { io, said } = terminal();
    try {
      await runCommand(stage.engine, command(...typed), io);
      return { said, refused: null, code: null };
    } catch (thrown) {
      const why = explain(thrown);
      return { said, refused: why.sentence, code: why.code };
    }
  }

  it("reads genba people and genba ask, and says how to type them when something is missing", () => {
    const read = (...typed: string[]): Command => (parseArgs(typed) as { command: Command }).command;
    expect(read("people")).toEqual({ name: "people" });
    expect(read("ask", "#316", "Dara Okafor")).toEqual({ name: "ask", item: "#316", person: "Dara Okafor", note: "" });
    expect(read("ask", "316", "dara", "can", "you", "look")).toEqual({ name: "ask", item: "316", person: "dara", note: "can you look" });
    expect(parseArgs(["people", "now"])).toEqual({ problem: "genba people takes nothing after it." });
    expect(parseArgs(["ask", "316"])).toEqual({ problem: "Say which issue and who to ask: genba ask <issue> <person> [note words]. Put a name of two words in quotes." });
    expect(parseArgs(["ask"])).toMatchObject({ problem: expect.stringContaining("genba ask <issue> <person>") });
    expect(parseArgs(["ask", "316", "dara", "--demo"])).toEqual({ problem: "A demo has nothing on Sensei to act on. Leave out --demo." });
    expect(HELP).toContain("genba people ");
    expect(HELP).toContain("genba ask <issue> <person> [note words]");
    // A usage event names the command, never who or what was typed after it.
    expect(commandCode(command("ask", "316", "Dara Okafor", "a", "note"))).toBe("ask");
    expect(commandCode(command("people"))).toBe("people");
  });

  it("lists who can be asked and who cannot, with the id that tells two of a name apart, and no address", async () => {
    const stage = await waiting({ people: (fake) => void fake.person({ name: "zed@acme.example" }) });
    const listed = await run(stage, "people");
    expect(listed.refused).toBeNull();
    expect(listed.said.at(-1)).toBe("5 people on this account, and 4 can be asked.");
    expect(listed.said.slice(0, -1).map((line) => line.replace(/\s+/g, " ").trim())).toEqual([
      `Ana Lima can be asked you ${USER_ID}`,
      `Dara Okafor can be asked ${stage.dara}`,
      `Kofi Mensah cannot answer ${stage.kofi}`,
      `Sam Reed can be asked ${stage.sam}`,
      expect.stringMatching(/^A person with no name can be asked [0-9a-f-]{36}$/),
    ]);
    expect(listed.said.join("\n")).not.toContain("@");
    expect((await peopleList(stage.engine)).people).toHaveLength(5);
  });

  it("hands a question on by name or by id, through the same action as the page, and says who was asked", async () => {
    const stage = await waiting();
    expect(await run(stage, "ask", "#1", "dara okafor", "Can", "you", "look?")).toEqual({ said: ["Dara Okafor was asked."], refused: null, code: null });
    expect(asked(stage.fake, stage.step)).toMatchObject([{ data: { user_id: stage.dara, note: "Can you look?", by: "genba" } }]);
    expect(await run(stage, "ask", stage.item, stage.sam)).toEqual({ said: ["Sam Reed was asked."], refused: null, code: null });
    expect(events(stage.engine, "item.asked").map((one) => one.data.with_note)).toEqual([false, true]);
    const listed = await run(stage, "needs");
    expect(listed.said).toContain(`issue  ${stage.item}  Issues to pull requests: #1 waits for Sam Reed at Review.`);
  });

  it("refuses an unknown or ambiguous name in one sentence that lists the names it could be, and names only", async () => {
    let twin = "";
    const stage = await waiting({
      people: (fake) => {
        twin = fake.person({ name: "Sam Reed" }).id;
        fake.person({ name: "Samir Haddad" });
        fake.person({ name: "Sara Lind" });
      },
    });
    const from = stage.fake.seen.length;
    expect(await run(stage, "ask", "#1", "Sam Reed")).toEqual({
      said: [],
      refused: "2 people who can be asked are named Sam Reed. Give the id of one instead: genba people lists them.",
      code: "ambiguous_person",
    });
    expect(await run(stage, "ask", "#1", "sa")).toEqual({ said: [], refused: "Nobody who can be asked is named sa. It could be Sam Reed, Samir Haddad and Sara Lind: give the whole name.", code: "unknown_person" });
    expect(await run(stage, "ask", "#1", "Zoe")).toEqual({ said: [], refused: "Nobody who can be asked is named Zoe. Run genba people to see who can be.", code: "unknown_person" });
    expect(await run(stage, "ask", "#1", "kofi mensah")).toEqual({ said: [], refused: "Kofi Mensah cannot answer a line's questions on Sensei. Pick someone who can.", code: "person_cannot_answer" });
    expect(await run(stage, "ask", "#99", "Dara Okafor")).toMatchObject({ refused: "No issue #99 waits for an answer. genba needs lists what waits." });
    expect(calls(stage.fake, from, /ask$/)).toEqual([]);
    // No refusal holds an id or an address.
    for (const typed of [["Sam Reed"], ["sa"], ["Zoe"]]) expect((await run(stage, "ask", "#1", ...typed)).refused).not.toMatch(/[0-9a-f]{8}-|@/);
    // By id, one of the two is asked.
    expect(await run(stage, "ask", "#1", twin)).toEqual({ said: ["Sam Reed was asked."], refused: null, code: null });
    expect(await personNamed(stage.engine, "DARA OKAFOR")).toBe(stage.dara);
  });
});

describe("over HTTP, as the page asks", () => {
  let open: Genba | undefined;
  afterEach(async () => {
    await open?.close();
    open = undefined;
  });

  it("reads who can be asked, hands the question on, and answers each refusal with its code and one sentence", async () => {
    const stage = await waiting();
    stage.engine.close();
    const genba = await startGenba(stage.fake, { dir: stage.engine.ctx.dir, home: stage.engine.ctx.home });
    open = genba;
    await rounds(genba.engine, 3);
    const path = `/api/items/${stage.item}/ask`;

    const options = await genba.api("GET", path);
    expect(options.status).toBe(200);
    expect((options.json as AskOptions).people.map((person) => person.label)).toEqual(["Ana Lima", "Dara Okafor", "Sam Reed"]);

    const done = await genba.api("POST", path, { person: stage.dara, note: "Can you look?" });
    expect(done.status).toBe(200);
    expect(done.json as AskDone).toMatchObject({ ok: true, sentence: "Dara Okafor was asked.", item: { id: stage.item, state: "needs_person" }, waits_for: { you: false, name: "Dara Okafor" } });
    expect(((await genba.api("GET", "/api/needs-you")).json as NeedsYouResponse).items.map((need: Need) => need.sentence)).toEqual(["#1 waits for Dara Okafor at Review."]);
    expect((await genba.api("GET", "/api/session")).json.needs_you).toBe(0);
    expect(((await genba.api("GET", `/api/items/${stage.item}`)).json as ItemDetail).waits_for).toMatchObject({ sentence: "Dara Okafor was asked" });

    expect((await genba.api("POST", path, {})).json.error).toEqual({ code: "missing_person", sentence: "Pick who to ask." });
    expect((await genba.api("POST", path, { person: stage.kofi })).json.error).toEqual({ code: "sensei_person_cannot_answer", sentence: "This person cannot answer a line's questions on Sensei. Pick someone who can." });
    const notMine = await genba.api("POST", `/api/items/${UNKNOWN}/ask`, { person: stage.dara });
    expect(notMine.status).toBe(404);
    // A write without the token is refused, as every write is.
    expect((await genba.raw("POST", path, { "content-type": "application/json" }, JSON.stringify({ person: stage.sam }))).status).toBe(403);
    expect(asked(stage.fake, stepOf(stage.fake, stage.item))).toHaveLength(1);
    // The note went to Sensei and is in no answer and no file of Genba's.
    expect(genba.said.join("\n")).not.toContain("Can you look?");
    expect(JSON.stringify(filesUnder(genba.engine.ctx.dir))).not.toContain("Can you look?");
  });
});

describe("a Sensei without the routes", () => {
  it("shows the action nowhere, counts and reads as before, refuses in one sentence, and asks Sensei for nothing more", async () => {
    const stage: Waiting = await waiting({ fake: { parts: { people: false } } });
    expect(stage.engine.ctx.have.ask_someone).toBe(false);
    expect(item(stage, stage.item)).toMatchObject({ sentence: "It waits for you at Review.", waits_for: { you: true, name: null, sentence: null }, can: { answer: true, ask: false } });
    expect(needs(stage)).toMatchObject({ total: 1, for_you: 1, for_others: 0, items: [{ can_ask: false, sentence: "#1 waits for you at Review." }] });
    expect(count(stage)).toBe(1);

    const from = stage.fake.seen.length;
    const no = { code: "no_ask", sentence: WITHOUT.ask_someone, status: 409 };
    expect(no.sentence).toBe("This Sensei cannot hand a question that waits to someone else yet.");
    expect(await refusal(askOptions(stage.engine, stage.item))).toEqual(no);
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara }))).toEqual(no);
    expect(await refusal(peopleList(stage.engine))).toEqual(no);
    await rounds(stage.engine, 40);
    expect(calls(stage.fake, from, /people|ask|events/)).toEqual([]);
    expect(stage.engine.ctx.stale).toBeNull();
  });
});
