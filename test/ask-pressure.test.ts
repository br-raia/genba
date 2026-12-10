/**
 * The pressure table of `docs/ask.md`, one test or more for each row.
 * A test's name starts with the row's words, so it is found from the row.
 * The last tests check that this stays so.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { askOptions, askSomeone, peopleList, personNamed } from "../src/actions/ask.js";
import { answerItem } from "../src/actions/items.js";
import { itemDetail } from "../src/floor/items.js";
import { needsYou } from "../src/floor/pages.js";
import { USER_ID } from "../src/fake/world.js";
import { explain } from "../src/refusal.js";
import { session } from "../src/server/views.js";
import type { ItemDetail } from "../src/shared/api.js";
import { ASK_CAP, findPeople, NOTE_MAX } from "../src/shared/ask.js";
import { ask, asked, calls, UNKNOWN, waiting } from "./asking.js";
import { fakeWith, filesUnder } from "./help.js";
import { events, pass, send, type Stage } from "./stage3.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const DESIGN = readFileSync(join(HERE, "..", "docs", "ask.md"), "utf8");

const item = (stage: Stage, id: string): ItemDetail => itemDetail(stage.engine.ctx, stage.engine.ctx.store.get(id)!);
const count = (stage: Stage): number => session(stage.engine.ctx, "http://127.0.0.1:1", "t").needs_you;

async function refusal(work: Promise<unknown>): Promise<{ code: string; sentence: string } | null> {
  try {
    await work;
    return null;
  } catch (thrown) {
    const { code, sentence } = explain(thrown);
    return { code, sentence };
  }
}

describe("Sensei fails in the middle of asking", () => {
  it.each([
    ["answering 429", 429, { code: "sensei_fake_failure", sentence: "Sensei is busy. Try again in a moment." }],
    ["answering 500", 500, { code: "sensei_fake_failure", sentence: "Sensei had a problem. Try again in a moment." }],
    ["unreachable", 0, { code: "sensei_unreachable", sentence: "Genba cannot reach Sensei. Check the connection." }],
  ])("Sensei unreachable, or answering 429 or 500, in the middle of asking (%s): nothing is written, one sentence says so, and asking again goes through once", async (_name, status, said) => {
    const stage = await waiting();
    if (status === 0) stage.fake.down = true;
    else stage.fake.failing = { times: 100, status, only: /ask$/ };
    const from = stage.fake.seen.length;
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara, note: "Please look." }))).toEqual(said);
    // Sent once: a write is never sent again on its own.
    if (status !== 0) expect(calls(stage.fake, from, /ask$/)).toHaveLength(1);
    expect(asked(stage.fake, stage.step)).toEqual([]);
    expect(events(stage.engine, "item.asked")).toEqual([]);
    expect(item(stage, stage.item)).toMatchObject({ sentence: "It waits for you at Review.", waits_for: { you: true, sentence: null } });
    expect(count(stage)).toBe(1);

    stage.fake.down = false;
    stage.fake.failing = null;
    expect((await askSomeone(stage.engine, stage.item, { person: stage.dara })).sentence).toBe("Dara Okafor was asked.");
    expect(asked(stage.fake, stage.step)).toHaveLength(1);
    expect(events(stage.engine, "item.asked")).toHaveLength(1);
  });

  it("Sensei unreachable, or answering 429 or 500, in the middle of asking: when Sensei took it and the answer was lost, the next round reads who it waits for", async () => {
    const fake = fakeWith({}, 40);
    let lose = true;
    // Sensei writes the event, and the answer never arrives.
    const fetch: typeof fake.fetch = async (url, init) => {
      const answer = await fake.fetch(url, init);
      if (lose && new URL(url).pathname.endsWith("/ask")) throw new TypeError("fetch failed");
      return answer;
    };
    const stage = await waiting({ use: fake, engine: { fetch } });
    await stage.engine.watcher.round();
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara }))).toMatchObject({ code: "sensei_unreachable" });
    lose = false;
    expect(asked(stage.fake, stage.step)).toHaveLength(1);
    expect(item(stage, stage.item).sentence).toBe("It waits for you at Review.");
    await stage.engine.watcher.round();
    expect(item(stage, stage.item).sentence).toBe("It waits for Dara Okafor at Review.");
    // Asking the same person again writes nothing more on Sensei, and counts nothing here.
    expect((await askSomeone(stage.engine, stage.item, { person: stage.dara })).sentence).toBe("It already waits for Dara Okafor.");
    expect(asked(stage.fake, stage.step)).toHaveLength(1);
    expect(events(stage.engine, "item.asked")).toEqual([]);
  });

  it("Sensei unreachable, or answering 429 or 500, in the middle of asking: when only the reading after it fails, the person Sensei named stands until a round reads the events", async () => {
    const stage = await waiting();
    stage.fake.failing = { times: 100, status: 500, only: /^GET .*\/(events|runs\/[^/]+)$/ };
    const done = await askSomeone(stage.engine, stage.item, { person: stage.dara });
    expect(done).toMatchObject({ ok: true, sentence: "Dara Okafor was asked.", waits_for: { you: false, name: "Dara Okafor", sentence: "Dara Okafor was asked" } });
    expect(item(stage, stage.item).sentence).toBe("It waits for Dara Okafor at Review.");
    expect(count(stage)).toBe(0);
    expect(events(stage.engine, "item.asked").map((one) => one.data.handed)).toEqual([1]);
    stage.fake.failing = null;
    await stage.engine.watcher.round();
    await stage.engine.watcher.round();
    expect(item(stage, stage.item).waits_for).toMatchObject({ name: "Dara Okafor", asked_at: asked(stage.fake, stage.step)[0].at });
  });
});

describe("two at once", () => {
  it("Asked in two tabs at once, two different people: both are written, the later one is who it waits for, and both tabs read the same", async () => {
    const stage = await waiting();
    const [first, second] = await Promise.all([
      askSomeone(stage.engine, stage.item, { person: stage.dara }),
      askSomeone(stage.engine, stage.item, { person: stage.sam }),
    ]);
    expect([first.sentence, second.sentence]).toEqual(["Dara Okafor was asked.", "Sam Reed was asked."]);
    expect(asked(stage.fake, stage.step).map((event) => event.data.user_id)).toEqual([stage.dara, stage.sam]);
    expect(item(stage, stage.item).sentence).toBe("It waits for Sam Reed at Review.");
    expect((await askOptions(stage.engine, stage.item)).people.filter((person) => person.asked_now).map((person) => person.label)).toEqual(["Sam Reed"]);
    expect(events(stage.engine, "item.asked").map((one) => one.data.handed)).toEqual([2, 1]);
  });

  it("Asked in two tabs at once, the same person: Sensei writes it once, the second tab is told it already waits for them, and one usage event is recorded", async () => {
    const stage = await waiting();
    const said = await Promise.all([askSomeone(stage.engine, stage.item, { person: stage.dara }), askSomeone(stage.engine, stage.item, { person: stage.dara })]);
    expect(said.map((one) => one.sentence)).toEqual(["Dara Okafor was asked.", "It already waits for Dara Okafor."]);
    expect(said.map((one) => one.waits_for.name)).toEqual(["Dara Okafor", "Dara Okafor"]);
    expect(asked(stage.fake, stage.step)).toHaveLength(1);
    expect(events(stage.engine, "item.asked")).toHaveLength(1);
    expect((await askOptions(stage.engine, stage.item)).left).toBe(ASK_CAP - 1);
  });
});

describe("what changed while the dialog was open", () => {
  it("The item answered while the dialog is open, from somewhere else: Sensei refuses, Genba reads the item again and says it is not waiting", async () => {
    const stage = await waiting();
    await askOptions(stage.engine, stage.item);
    stage.fake.runs.answer(stage.item, "approve", undefined);
    const from = stage.fake.seen.length;
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara }))).toEqual({
      code: "not_waiting",
      sentence: "This issue is not waiting for an answer now. If it only just began to wait, ask again in a moment.",
    });
    expect(asked(stage.fake, stage.step)).toEqual([]);
    expect(events(stage.engine, "item.asked")).toEqual([]);
    // The item was read again because of the refusal, once, before any round.
    expect(calls(stage.fake, from, /^GET \/v1\/runs\/[^/]+$/)).toEqual([`GET /v1/runs/${stage.item}`]);
    // As soon as Sensei has moved it on, it is no longer one that waits.
    await pass(stage, 3);
    expect(item(stage, stage.item).state).not.toBe("needs_person");
    expect(needsYou(stage.engine.ctx, 50, 0).total).toBe(0);
  });

  it("The item answered while the dialog is open, here in another tab: it is refused before Sensei is called", async () => {
    const stage = await waiting();
    await askOptions(stage.engine, stage.item);
    await answerItem(stage.engine, stage.item, { decision: "reject" });
    await pass(stage, 3);
    const from = stage.fake.seen.length;
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara }))).toEqual({ code: "not_waiting", sentence: "This issue is not waiting for an answer any more." });
    expect(await refusal(askOptions(stage.engine, stage.item))).toEqual({ code: "not_waiting", sentence: "This issue is not waiting for an answer any more." });
    expect(calls(stage.fake, from, /ask|people/)).toEqual([]);
  });

  it("The person removed while the dialog is open: Sensei refuses, the sentence says to pick someone else, and the list no longer holds them", async () => {
    const stage = await waiting();
    expect((await askOptions(stage.engine, stage.item)).people.map((person) => person.label)).toContain("Dara Okafor");
    stage.fake.removePerson(stage.dara);
    const from = stage.fake.seen.length;
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara }))).toEqual({ code: "sensei_person_not_found", sentence: "Sensei does not have this person any more. Pick someone else." });
    // The people were read again because of it, once.
    expect(calls(stage.fake, from, /people/)).toHaveLength(1);
    expect(stage.engine.ctx.people!.all.map((person) => person.name)).not.toContain("Dara Okafor");
    expect((await askOptions(stage.engine, stage.item)).people.map((person) => person.label)).toEqual(["Ana Lima", "Sam Reed"]);
    expect(asked(stage.fake, stage.step)).toEqual([]);
    expect(events(stage.engine, "item.asked")).toEqual([]);
  });

  it("The person removed while the dialog is open, or their role changed so that they cannot answer: the sentence says so and they leave the list", async () => {
    const stage = await waiting();
    await askOptions(stage.engine, stage.item);
    stage.fake.world.people.find((person) => person.id === stage.sam)!.role = "user";
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.sam }))).toEqual({ code: "sensei_person_cannot_answer", sentence: "This person cannot answer a line's questions on Sensei. Pick someone who can." });
    expect(await askOptions(stage.engine, stage.item)).toMatchObject({ people: [{ label: "Ana Lima" }, { label: "Dara Okafor" }], cannot_answer: 2 });
  });
});

describe("a Sensei that has less", () => {
  it("A Sensei without the routes: the action is nowhere, the item reads and counts as before, and each way in refuses with the same sentence", async () => {
    const stage = await waiting({ fake: { parts: { people: false } } });
    const sentence = "This Sensei cannot hand a question that waits to someone else yet.";
    expect(stage.engine.ctx.have.ask_someone).toBe(false);
    expect(item(stage, stage.item)).toMatchObject({ sentence: "It waits for you at Review.", can: { answer: true, ask: false } });
    expect(needsYou(stage.engine.ctx, 50, 0)).toMatchObject({ for_you: 1, for_others: 0, items: [{ can_ask: false }] });
    expect(count(stage)).toBe(1);
    const from = stage.fake.seen.length;
    for (const way of [askOptions(stage.engine, stage.item), askSomeone(stage.engine, stage.item, { person: stage.dara }), peopleList(stage.engine), personNamed(stage.engine, "Dara Okafor")]) {
      expect(await refusal(way)).toEqual({ code: "no_ask", sentence });
    }
    for (let round = 0; round < 25; round++) await stage.engine.watcher.round();
    expect(calls(stage.fake, from, /people|ask|events/)).toEqual([]);
    // Nor as the minutes pass: the people are not asked for on a Sensei that has no such list.
    for (let round = 0; round < 25; round++) {
      stage.fake.advance(30);
      await stage.engine.watcher.round();
    }
    expect(calls(stage.fake, from, /people|ask/)).toEqual([]);

    // An item someone else started reads as yours too: this Sensei cannot say who it waits for.
    stage.fake.world.keyMaker = stage.dara;
    stage.fake.label("acme/app", 2, "genba");
    stage.fake.world.keyMaker = USER_ID;
    await pass(stage);
    const theirs = stage.engine.ctx.store.all().find((one) => one.number === 2)!.id;
    expect(item(stage, theirs)).toMatchObject({ sentence: "It waits for you at Review.", waits_for: { you: true, name: null } });
    expect(count(stage)).toBe(2);
  });

  it("A Sensei without the routes, lost while Genba runs: opening the dialog, the command, and the watcher's own reading each see it", async () => {
    const sentence = "This Sensei cannot hand a question that waits to someone else yet.";
    for (const way of ["dialog", "command"] as const) {
      const stage = await waiting();
      stage.fake.world.parts.people = false;
      expect(await refusal(way === "dialog" ? askOptions(stage.engine, stage.item) : peopleList(stage.engine))).toEqual({ code: "no_ask", sentence });
      expect(stage.engine.ctx.have.ask_someone).toBe(false);
      expect(item(stage, stage.item).can.ask).toBe(false);
    }
    // Nobody asks anything: the watcher's reading of the people, a minute on, finds the list gone and says nothing.
    const stage = await waiting();
    await askSomeone(stage.engine, stage.item, { person: stage.dara });
    expect(count(stage)).toBe(0);
    stage.fake.world.parts.people = false;
    stage.fake.advance(61);
    for (let round = 0; round < 12; round++) await stage.engine.watcher.round();
    expect(stage.engine.ctx.have.ask_someone).toBe(false);
    expect(stage.engine.ctx.stale).toBeNull();
    // Everything reads and counts as before.
    expect(item(stage, stage.item)).toMatchObject({ sentence: "It waits for you at Review.", can: { answer: true, ask: false } });
    expect(count(stage)).toBe(1);
    const from = stage.fake.seen.length;
    for (let round = 0; round < 25; round++) {
      stage.fake.advance(30);
      await stage.engine.watcher.round();
    }
    expect(calls(stage.fake, from, /people|ask|events/)).toEqual([]);
  });

  it("A Sensei without the routes, lost while Genba runs: the first refusal is one sentence, and the action goes away", async () => {
    const stage = await waiting();
    expect(item(stage, stage.item).can.ask).toBe(true);
    stage.fake.world.parts.people = false;
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara }))).toEqual({ code: "no_ask", sentence: "This Sensei cannot hand a question that waits to someone else yet." });
    expect(stage.engine.ctx.have.ask_someone).toBe(false);
    expect(item(stage, stage.item)).toMatchObject({ sentence: "It waits for you at Review.", can: { answer: true, ask: false } });
    expect(needsYou(stage.engine.ctx, 50, 0).items[0]).toMatchObject({ can_ask: false });
    expect(events(stage.engine, "item.asked")).toEqual([]);
    // It still answers.
    expect((await answerItem(stage.engine, stage.item, { decision: "approve" })).ok).toBe(true);
  });

  it("A key with no person: everything counts and sorts as before, nobody is marked as you, and a question handed on names who was asked", async () => {
    const stage = await waiting({ people: (fake) => void (fake.world.keyMaker = null) });
    const second = (await send(stage, 2)).id;
    const options = await askOptions(stage.engine, stage.item);
    expect(options.people.map((person) => [person.label, person.you, person.asked_now])).toEqual([
      ["Ana Lima", false, false],
      ["Dara Okafor", false, false],
      ["Sam Reed", false, false],
    ]);
    expect(options.sentence).toBe("It waits for you now.");
    expect(count(stage)).toBe(2);

    expect((await askSomeone(stage.engine, stage.item, { person: stage.dara })).sentence).toBe("Dara Okafor was asked.");
    expect(asked(stage.fake, stage.step)[0].data).toMatchObject({ user_id: stage.dara, by_user_id: null });
    expect(item(stage, stage.item)).toMatchObject({ sentence: "It waits for Dara Okafor at Review.", waits_for: { you: true, name: "Dara Okafor", sentence: "Dara Okafor was asked" } });
    // Genba cannot tell that it is not yours, so it counts and keeps its place: the oldest first.
    const listed = needsYou(stage.engine.ctx, 50, 0);
    expect(listed).toMatchObject({ total: 2, for_you: 2, for_others: 0 });
    expect(listed.items.map((need) => need.id)).toEqual([stage.item, second]);
    expect(count(stage)).toBe(2);
    expect((await askOptions(stage.engine, stage.item)).people.filter((person) => person.asked_now).map((person) => person.label)).toEqual(["Dara Okafor"]);

    // An item someone else started, that nobody handed on: Sensei does not say who you are, so it reads as it did before.
    stage.fake.world.keyMaker = stage.sam;
    stage.fake.label("acme/app", 3, "genba");
    stage.fake.world.keyMaker = null;
    await pass(stage);
    const theirs = stage.engine.ctx.store.all().find((one) => one.number === 3)!.id;
    expect(item(stage, theirs)).toMatchObject({ sentence: "It waits for you at Review.", waits_for: { you: true, name: null, asked_at: null } });
    expect(count(stage)).toBe(3);
  });
});

describe("many people, and names that do not tell people apart", () => {
  const many = (fake: Stage["fake"]): void => {
    for (let number = 0; number < 260; number++) fake.person({ name: `Person ${String(number).padStart(3, "0")}` });
  };

  it("200 people, truncated: the list holds what Sensei gives, says it is not whole, and the search finds a person in it", async () => {
    const stage = await waiting({ people: many });
    const options = await askOptions(stage.engine, stage.item);
    expect(options.truncated).toBe(true);
    // Ana, Dara, Kofi (who cannot answer), then the first 197 of the rest.
    expect(options.people).toHaveLength(199);
    expect(options.cannot_answer).toBe(1);
    expect(findPeople(options.people, "person 19").map((person) => person.label)).toEqual(["Person 019", "Person 119", "Person 190", "Person 191", "Person 192", "Person 193", "Person 194", "Person 195", "Person 196"]);
    expect(findPeople(options.people, "  OKAFOR dara ").map((person) => person.label)).toEqual(["Dara Okafor"]);
    expect(findPeople(options.people, "nobody")).toEqual([]);
    expect(findPeople(options.people, " ")).toHaveLength(199);
    expect((await peopleList(stage.engine)).sentence).toBe("200 people on this account, and 199 can be asked. Sensei lists the first 200: the account has more.");
    const picked = options.people.find((person) => person.label === "Person 123")!;
    expect((await askSomeone(stage.engine, stage.item, { person: picked.id })).sentence).toBe("Person 123 was asked.");
    expect(events(stage.engine, "item.asked")[0].data.people).toBe(199);
  });

  it("200 people, truncated: a person beyond the list is asked by id, and is named by what Sensei answers", async () => {
    const stage = await waiting({ people: many });
    const beyond = stage.fake.world.people.find((person) => person.name === "Person 250")!.id;
    expect(stage.engine.ctx.people!.all.some((person) => person.id === beyond)).toBe(false);
    expect(await refusal(personNamed(stage.engine, "Person 250"))).toEqual({ code: "unknown_person", sentence: "Nobody who can be asked is named Person 250. Run genba people to see who can be." });
    expect(await personNamed(stage.engine, beyond)).toBe(beyond);
    expect((await askSomeone(stage.engine, stage.item, { person: beyond })).sentence).toBe("Person 250 was asked.");
    expect(item(stage, stage.item).sentence).toBe("It waits for Person 250 at Review.");
    // The names kept this way are few.
    for (let number = 0; number < 80; number++) stage.engine.ctx.named.set(`x${number}`, "x");
    await askSomeone(stage.engine, stage.item, { person: stage.fake.world.people.find((person) => person.name === "Person 251")!.id });
    expect(stage.engine.ctx.named.size).toBeLessThanOrEqual(50);
  });

  it("Two people with the same name: the list shows both with a piece of the id, and the command refuses the name and takes an id", async () => {
    let twin = "";
    const stage = await waiting({ people: (fake) => void (twin = fake.person({ name: "Sam Reed" }).id) });
    const options = await askOptions(stage.engine, stage.item);
    const sams = options.people.filter((person) => person.label === "Sam Reed");
    expect(sams.map((person) => person.mark).sort()).toEqual([stage.sam.slice(-6), twin.slice(-6)].sort());
    expect(options.people.filter((person) => person.label !== "Sam Reed").every((person) => person.mark === null)).toBe(true);
    // Typing the piece of the id finds the one.
    expect(findPeople(options.people, `sam ${twin.slice(-6)}`).map((person) => person.id)).toEqual([twin]);
    expect(await refusal(personNamed(stage.engine, "sam reed"))).toEqual({
      code: "ambiguous_person",
      sentence: "2 people who can be asked are named Sam Reed. Give the id of one instead: genba people lists them.",
    });
    expect((await askSomeone(stage.engine, stage.item, { person: await personNamed(stage.engine, twin) })).sentence).toBe("Sam Reed was asked.");
    expect(asked(stage.fake, stage.step)[0].data.user_id).toBe(twin);
  });

  it("A name that is null: the person is listed last as a person with no name, can be asked, and two of them are told apart", async () => {
    const nameless: string[] = [];
    const stage = await waiting({
      people: (fake) => {
        nameless.push(fake.person({ name: null }).id, fake.person({ name: "zed@acme.example" }).id);
      },
    });
    const options = await askOptions(stage.engine, stage.item);
    expect(options.people.map((person) => person.label)).toEqual(["Ana Lima", "Dara Okafor", "Sam Reed", "A person with no name", "A person with no name"]);
    expect(options.people.slice(3).map((person) => [person.name, person.mark])).toEqual(nameless.sort().map((id) => [null, id.slice(-6)]));
    expect(JSON.stringify(options)).not.toContain("@");
    expect(findPeople(options.people, "no name")).toHaveLength(2);
    expect(await refusal(personNamed(stage.engine, "A person with no name"))).toMatchObject({ code: "unknown_person" });
    const done = await askSomeone(stage.engine, stage.item, { person: nameless[0] });
    expect(done).toMatchObject({ sentence: "A person with no name was asked.", waits_for: { name: "a person with no name", sentence: "A person with no name was asked" } });
    expect(item(stage, stage.item).sentence).toBe("It waits for a person with no name at Review.");
    expect(count(stage)).toBe(0);
  });
});

describe("the note", () => {
  it("A note with odd characters or 501 characters: 500 goes through as Sensei counts it, 501 is refused here, and the note is kept nowhere", async () => {
    const stage = await waiting();
    const from = stage.fake.seen.length;
    const tooLong = { code: "invalid_note", sentence: "The note is too long. Keep it to 500 characters." };
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara, note: "x".repeat(NOTE_MAX + 1) }))).toEqual(tooLong);
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.dara, note: "🙂".repeat(NOTE_MAX + 1) }))).toEqual(tooLong);
    expect(calls(stage.fake, from, /ask$/)).toEqual([]);

    // 500 letters outside the basic plane are 1,000 units of text and 500 characters.
    await askSomeone(stage.engine, stage.item, { person: stage.dara, note: "🙂".repeat(NOTE_MAX) });
    // 501 as typed, 500 once the whitespace is collapsed.
    await askSomeone(stage.engine, stage.item, { person: stage.sam, note: `${"y".repeat(250)}\n\n${"z".repeat(249)}` });
    // A NUL, half a pair, a right-to-left mark, a tag, a quote: cleaned, never run, never kept.
    await askSomeone(stage.engine, stage.item, { person: stage.dara, note: "a\u0000b \ud83d \u202Ec <script>alert(1)</script> \"QUOLL\"   d" });
    // Only spaces: no note at all.
    await askSomeone(stage.engine, stage.item, { person: stage.sam, note: " \n\t " });
    const notes = asked(stage.fake, stage.step).map((event) => event.data.note);
    expect(notes).toEqual(["🙂".repeat(NOTE_MAX), `${"y".repeat(250)} ${"z".repeat(249)}`, "a\uFFFDb \uFFFD \u202Ec <script>alert(1)</script> \"QUOLL\" d", undefined]);
    expect(events(stage.engine, "item.asked").map((one) => one.data.with_note)).toEqual([false, true, true, true]);

    for (let round = 0; round < 12; round++) await stage.engine.watcher.round();
    const held = JSON.stringify([stage.engine.ctx.telemetry.list(200, 0).items, stage.engine.ctx.store.get(stage.item), filesUnder(stage.engine.ctx.dir)]);
    for (const never of ["QUOLL", "script", "🙂", "yyyy"]) expect(held, never).not.toContain(never);
  });

  it("A note with odd characters or 501 characters, as Sensei checks it: the fake refuses 501 with invalid_note, so the count here is the count there", async () => {
    const stage = await waiting();
    expect(ask(stage.fake, stage.item, { person: stage.dara, note: "x".repeat(501) })).toMatchObject({ status: 400, code: "invalid_note" });
    expect(ask(stage.fake, stage.item, { person: stage.dara, note: "🙂".repeat(500) }).status).toBe(202);
    expect(ask(stage.fake, UNKNOWN, { person: stage.dara, note: 7 })).toMatchObject({ status: 400, code: "invalid_note" });
  });
});

describe("a wait after a wait", () => {
  it("The wait ended and a new one began: it waits for you again, counts again, and can be handed on five more times", async () => {
    const stage = await waiting();
    for (let time = 0; time < ASK_CAP; time++) await askSomeone(stage.engine, stage.item, { person: time % 2 === 0 ? stage.dara : stage.sam });
    expect(await refusal(askSomeone(stage.engine, stage.item, { person: stage.sam }))).toMatchObject({ code: "sensei_asked_too_often" });
    expect(count(stage)).toBe(0);

    // It is answered with what to change. The station works on it and waits again.
    await answerItem(stage.engine, stage.item, { decision: "correct", text: "Keep the old name." });
    await pass(stage);
    expect(item(stage, stage.item)).toMatchObject({ state: "needs_person", sentence: "It waits for you at Review.", waits_for: { you: true, name: null, asked_at: null, sentence: null } });
    expect(count(stage)).toBe(1);
    expect(await askOptions(stage.engine, stage.item)).toMatchObject({ handed: 0, left: ASK_CAP, sentence: "It waits for you now." });
    expect((await askSomeone(stage.engine, stage.item, { person: stage.sam })).sentence).toBe("Sam Reed was asked.");
    expect(events(stage.engine, "item.asked")[0].data.handed).toBe(1);
    expect(item(stage, stage.item).sentence).toBe("It waits for Sam Reed at Review.");
  });

  it("The wait ended and a new one began, with the dialog still open from the wait before: the question is handed on in the new wait", async () => {
    const stage = await waiting();
    await askSomeone(stage.engine, stage.item, { person: stage.dara });
    const old = await askOptions(stage.engine, stage.item);
    expect(old.people.find((person) => person.asked_now)?.label).toBe("Dara Okafor");
    stage.fake.runs.answer(stage.item, "correct", "Keep the old name.");
    await pass(stage);
    // The person the old dialog shows as asked is not asked in this wait: asking them writes a new event.
    expect((await askSomeone(stage.engine, stage.item, { person: stage.dara })).sentence).toBe("Dara Okafor was asked.");
    expect(item(stage, stage.item).waits_for).toMatchObject({ you: false, name: "Dara Okafor" });
  });
});

describe("the pressure table and its tests", () => {
  const rows = DESIGN.slice(DESIGN.indexOf("## Pressure tests"))
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| What happens") && !line.startsWith("| ---"))
    .map((line) => line.split("|")[1].trim());
  const names = [...readFileSync(join(HERE, "ask-pressure.test.ts"), "utf8").matchAll(/^\s*(?:it|\]\))\(\s*"([^"]+)"/gm)].map((hit) => hit[1]);

  it("has the eleven rows the piece was asked to hold against", () => {
    expect(rows).toHaveLength(11);
  });

  it.each(rows)("has a test whose name starts with the row's words: %s", (row) => {
    expect(names.filter((name) => name.startsWith(row)).length).toBeGreaterThanOrEqual(1);
  });

  it("says in the document what is not fully closed", () => {
    expect(DESIGN).toContain("**Not fully closed.**");
  });

  it("has no long dash and no exclamation mark in the document, promises no email, and names no real Sensei", () => {
    // A picture's mark is not an exclamation.
    expect(DESIGN.replace(/!\[/g, "[")).not.toMatch(/[\u2014\u2013!]/);
    expect(DESIGN).not.toMatch(/emailed|an email|was sent|notified/i);
    expect(DESIGN).toContain("None of it\nhas run against a real Sensei");
  });
});
