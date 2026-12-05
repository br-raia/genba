/**
 * The fake Sensei's two routes for handing a waiting run's question to
 * someone else: `GET /v1/people` and `POST /v1/runs/{id}/ask`, with
 * Sensei's order of checks, codes and statuses.
 */
import { describe, expect, it } from "vitest";
import { BODY_MAX, FAKE_KEY, type FakeSensei } from "../src/fake/sensei.js";
import { USER_ID } from "../src/fake/world.js";
import { detect, detectAll } from "../src/sensei/abilities.js";
import type { Person } from "../src/sensei/types.js";
import { ask, asked, call, UNKNOWN, waiting } from "./asking.js";
import { clientFor, fakeWith } from "./help.js";
import { ready } from "./stage3.js";

const people = (fake: FakeSensei): Person[] => call(fake, "GET", "/v1/people").body.data as Person[];

describe("the fake's people", () => {
  it("lists the people who are not removed, by name with the case folded and then by id, the nameless last, with no address anywhere", () => {
    const fake = fakeWith();
    const sam2 = fake.person({ name: "sam reed", id: "00000000-0000-4000-8000-0000000000b2" });
    const sam1 = fake.person({ name: "Sam Reed", id: "00000000-0000-4000-8000-0000000000b1", role: "admin" });
    fake.person({ name: "Bea Novak", role: "ops" });
    const address = fake.person({ name: "zed@acme.example", role: "developer", id: "00000000-0000-4000-8000-0000000000a2" });
    const nameless = fake.person({ name: null, role: "security", id: "00000000-0000-4000-8000-0000000000a1" });
    fake.person({ name: "Lena Brandt", removed: true });

    const answer = call(fake, "GET", "/v1/people");
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ object: "list", truncated: false });
    expect(people(fake).map((one) => one.name)).toEqual(["Ana Lima", "Bea Novak", "Sam Reed", "sam reed", null, null]);
    expect(people(fake).map((one) => one.id).slice(2)).toEqual([sam1.id, sam2.id, nameless.id, address.id]);
    expect(JSON.stringify(answer.body)).not.toContain("@");
    expect(JSON.stringify(answer.body)).not.toContain("Lena");
    expect(Object.keys(people(fake)[0]).sort()).toEqual(["can", "id", "name", "role", "you"]);
  });

  it("says who can change things by the role, and who made the key", () => {
    const fake = fakeWith();
    for (const role of ["developer", "user", "ops", "security"]) fake.person({ name: `The ${role}`, role });
    const by = Object.fromEntries(people(fake).map((one) => [one.role, one]));
    expect(by.admin).toMatchObject({ can: { change: true, admin: true }, you: true, id: USER_ID });
    expect(by.developer).toMatchObject({ can: { change: true, admin: false }, you: false });
    for (const role of ["user", "ops", "security"]) expect(by[role]).toMatchObject({ can: { change: false, admin: false }, you: false });
  });

  it("says you for nobody when nobody made the key, or its maker was removed", () => {
    const nobody = fakeWith();
    nobody.world.keyMaker = null;
    expect(people(nobody).map((one) => one.you)).toEqual([false]);

    const removed = fakeWith();
    removed.person({ name: "Dara Okafor" });
    removed.removePerson(USER_ID);
    expect(people(removed)).toMatchObject([{ name: "Dara Okafor", you: false }]);
  });

  it("answers 200 people at most, and says when there are more", () => {
    const fake = fakeWith();
    for (let number = 1; number < 200; number++) fake.person({ name: `Person ${String(number).padStart(3, "0")}` });
    expect(call(fake, "GET", "/v1/people").body).toMatchObject({ truncated: false });
    expect(people(fake)).toHaveLength(200);
    fake.person({ name: "Zoe Last" });
    expect(call(fake, "GET", "/v1/people").body).toMatchObject({ truncated: true });
    expect(people(fake)).toHaveLength(200);
    expect(people(fake).some((one) => one.name === "Zoe Last")).toBe(false);
  });

  it("checks the key as every route does, and is not there at all on a Sensei without the routes", () => {
    const fake = fakeWith();
    expect(call(fake, "GET", "/v1/people", undefined, null)).toMatchObject({ status: 401, code: "unauthenticated" });
    expect(call(fake, "GET", "/v1/people", undefined, "amfs_wrong")).toMatchObject({ status: 401, code: "invalid_api_key" });
    const older = fakeWith({ parts: { people: false } });
    expect(call(older, "GET", "/v1/people")).toMatchObject({ status: 404, code: "not_found" });
    expect(call(older, "POST", `/v1/runs/${UNKNOWN}/ask`, { person: USER_ID })).toMatchObject({ status: 404, code: "not_found" });
  });
});

describe("the fake's ask, check by check in Sensei's order", () => {
  it("401 before anything, then a body that is too large or not JSON", async () => {
    const stage = await waiting();
    expect(call(stage.fake, "POST", `/v1/runs/${stage.item}/ask`, {}, null)).toMatchObject({ status: 401 });
    const send = (body: string) => stage.fake.fetch(`http://sensei.test/v1/runs/${stage.item}/ask`, { method: "POST", headers: { authorization: `Bearer ${FAKE_KEY}` }, body });
    const large = await send(JSON.stringify({ person: stage.dara, note: "x".repeat(BODY_MAX) }));
    expect([large.status, JSON.parse(await large.text()).error.code]).toEqual([413, "body_too_large"]);
    const broken = await send("{not json");
    expect([broken.status, JSON.parse(await broken.text()).error.code]).toEqual([400, "invalid_json"]);
    expect(asked(stage.fake, stage.step)).toEqual([]);
  });

  it("400 missing_person when the person is missing, not text, or not a UUID, before the run is looked for", async () => {
    const stage = await waiting();
    for (const person of [undefined, null, 7, "", "Dara Okafor", "dara@acme.example", `${stage.dara}x`]) {
      expect(ask(stage.fake, UNKNOWN, { person }), String(person)).toMatchObject({ status: 400, code: "missing_person" });
    }
    expect(ask(stage.fake, UNKNOWN)).toMatchObject({ status: 400, code: "missing_person" });
  });

  it("400 invalid_note when the note is not text or is longer than 500 characters after cleaning, before the run is looked for", async () => {
    const stage = await waiting();
    expect(ask(stage.fake, UNKNOWN, { person: stage.dara, note: 7 })).toMatchObject({ status: 400, code: "invalid_note" });
    expect(ask(stage.fake, UNKNOWN, { person: stage.dara, note: "x".repeat(501) })).toMatchObject({ status: 400, code: "invalid_note" });
    // 500 is taken, and so is a longer one that is 500 once its whitespace is collapsed: the run is looked for next.
    expect(ask(stage.fake, UNKNOWN, { person: stage.dara, note: "x".repeat(500) })).toMatchObject({ status: 404, code: "run_not_found" });
    expect(ask(stage.fake, UNKNOWN, { person: stage.dara, note: `${"x".repeat(250)}   \n\t  ${"y".repeat(249)}   ` })).toMatchObject({ status: 404, code: "run_not_found" });
    // A letter outside the basic plane is one character.
    expect(ask(stage.fake, UNKNOWN, { person: stage.dara, note: "🙂".repeat(500) })).toMatchObject({ status: 404, code: "run_not_found" });
    expect(ask(stage.fake, UNKNOWN, { person: stage.dara, note: "🙂".repeat(501) })).toMatchObject({ status: 400, code: "invalid_note" });
  });

  it("404 run_not_found before the person is looked at", async () => {
    const stage = await waiting();
    expect(ask(stage.fake, UNKNOWN, { person: UNKNOWN })).toMatchObject({ status: 404, code: "run_not_found" });
  });

  it("409 run_not_waiting for a run that does not wait, before the person is looked at", async () => {
    const stage = await waiting();
    stage.fake.label("acme/app", 2, "genba");
    stage.fake.advance(3);
    const working = [...stage.fake.world.runs.values()].find((kept) => kept.item?.number === 2 && !kept.run.parent_run_id)!;
    expect(working.run.status).not.toBe("waiting");
    expect(ask(stage.fake, working.run.id, { person: UNKNOWN })).toMatchObject({ status: 409, code: "run_not_waiting" });
    stage.fake.runs.answer(stage.item, "approve", undefined);
    stage.fake.advance(30);
    expect(ask(stage.fake, stage.item, { person: UNKNOWN })).toMatchObject({ status: 409, code: "run_not_waiting" });
  });

  it("404 person_not_found for an unknown id and for a removed person, then 409 person_cannot_answer by the role", async () => {
    const stage = await waiting();
    expect(ask(stage.fake, stage.item, { person: UNKNOWN })).toMatchObject({ status: 404, code: "person_not_found" });
    expect(ask(stage.fake, stage.item, { person: stage.gone })).toMatchObject({ status: 404, code: "person_not_found" });
    expect(ask(stage.fake, stage.item, { person: stage.kofi })).toMatchObject({ status: 409, code: "person_cannot_answer" });
    expect(asked(stage.fake, stage.step)).toEqual([]);
  });

  it("409 run_not_waiting, saying to ask again in a moment, while the wait is not on the timeline yet, after the person was checked", async () => {
    const stage = await ready();
    stage.fake.world.waitShowsAfter_s = 30;
    const dara = stage.fake.person({ name: "Dara Okafor" }).id;
    stage.fake.label("acme/app", 1, "genba");
    const run = (): { id: string; status: string } | undefined => [...stage.fake.world.runs.values()].find((kept) => kept.item?.number === 1 && !kept.run.parent_run_id)?.run;
    for (let second = 0; second < 300 && run()?.status !== "waiting"; second++) stage.fake.advance(1);
    const item = run()!.id;
    expect(run()?.status).toBe("waiting");
    expect(ask(stage.fake, item, { person: UNKNOWN })).toMatchObject({ status: 404, code: "person_not_found" });
    const early = ask(stage.fake, item, { person: dara });
    expect(early).toMatchObject({ status: 409, code: "run_not_waiting" });
    expect(early.body.error.message).toBe("The run is no longer waiting for an answer. If it has only just begun to wait, ask again in a moment.");
    stage.fake.advance(31);
    expect(ask(stage.fake, item, { person: dara })).toMatchObject({ status: 202 });
  });

  it("202: writes an asked event on the timeline of the run that waits, whether the item or its step was named", async () => {
    const stage = await waiting();
    const first = ask(stage.fake, stage.item, { person: stage.dara, note: "  Can you\u0000 look?\n It is \ud83d yours.  " });
    expect(first).toMatchObject({ status: 202, body: { asked: { id: stage.dara, name: "Dara Okafor" }, run_id: stage.step } });
    expect(asked(stage.fake, stage.item)).toEqual([]);
    expect(asked(stage.fake, stage.step)).toMatchObject([{ kind: "asked", data: { user_id: stage.dara, by_user_id: USER_ID, by: "genba", note: "Can you\uFFFD look? It is \uFFFD yours." } }]);
    // By the step's own id, with no note: the event has no note at all.
    expect(ask(stage.fake, stage.step, { person: stage.sam, note: "   " })).toMatchObject({ status: 202, body: { asked: { id: stage.sam }, run_id: stage.step } });
    expect(asked(stage.fake, stage.step)[1].data).toEqual({ user_id: stage.sam, by_user_id: USER_ID, by: "genba" });
  });

  it("202 and nothing written when that person is the one an asked event of this wait names", async () => {
    const stage = await waiting();
    ask(stage.fake, stage.item, { person: stage.dara });
    expect(ask(stage.fake, stage.item, { person: stage.dara, note: "Again." })).toMatchObject({ status: 202 });
    expect(asked(stage.fake, stage.step)).toHaveLength(1);
  });

  it("writes an event for the person who started the run when nobody was asked yet, as Sensei does", async () => {
    const stage = await waiting();
    // It waits for the starter already, but no event names them: Sensei writes one, and it counts as a hand-on.
    expect(ask(stage.fake, stage.item, { person: USER_ID })).toMatchObject({ status: 202, body: { asked: { id: USER_ID, name: "Ana Lima" } } });
    expect(asked(stage.fake, stage.step)).toMatchObject([{ data: { user_id: USER_ID } }]);
    expect(ask(stage.fake, stage.item, { person: USER_ID })).toMatchObject({ status: 202 });
    expect(asked(stage.fake, stage.step)).toHaveLength(1);
  });

  it("answers a null name for a person with none, and by_user_id null for a key nobody made", async () => {
    const stage = await waiting();
    const nameless = stage.fake.person({ name: null }).id;
    stage.fake.world.keyMaker = null;
    expect(ask(stage.fake, stage.item, { person: nameless })).toMatchObject({ status: 202, body: { asked: { id: nameless, name: null } } });
    expect(asked(stage.fake, stage.step)[0].data).toEqual({ user_id: nameless, by_user_id: null, by: "genba" });
  });

  it("429 asked_too_often on the sixth asked event of one wait, and a new wait of the same run starts clean", async () => {
    const stage = await waiting();
    for (let time = 0; time < 5; time++) expect(ask(stage.fake, stage.item, { person: time % 2 === 0 ? stage.dara : stage.sam })).toMatchObject({ status: 202 });
    expect(asked(stage.fake, stage.step)).toHaveLength(5);
    expect(ask(stage.fake, stage.item, { person: stage.sam })).toMatchObject({ status: 429, code: "asked_too_often" });
    // The one asked now is still answered 202: nothing would be written.
    expect(ask(stage.fake, stage.item, { person: stage.dara })).toMatchObject({ status: 202 });
    expect(asked(stage.fake, stage.step)).toHaveLength(5);

    // The person says what to change: the step works again and waits again. That wait has nobody asked.
    stage.fake.runs.answer(stage.item, "correct", "Keep the old name.");
    stage.fake.advance(200);
    expect(stage.fake.world.runs.get(stage.step)!.run.status).toBe("waiting");
    expect(ask(stage.fake, stage.item, { person: stage.sam })).toMatchObject({ status: 202 });
    expect(asked(stage.fake, stage.step)).toHaveLength(6);
  });
});

describe("finding out whether Sensei has the routes", () => {
  it("is told by reading the people: no write is made, and nobody is asked", async () => {
    const fake = fakeWith();
    const found = await detectAll(clientFor(fake));
    expect(found.have.ask_someone).toBe(true);
    expect(found.people?.data).toMatchObject([{ name: "Ana Lima", you: true }]);
    expect(fake.seen.filter((one) => one === "GET /v1/people")).toHaveLength(1);
    // The only POST a check makes is the one that asks whether a definition would be taken, which saves nothing.
    expect([...new Set(fake.seen.filter((one) => !one.startsWith("GET ")))]).toEqual(["POST /v1/agents/check"]);
  });

  it("says no on a Sensei that answers 404, and not known when Sensei cannot be reached", async () => {
    expect((await detect(clientFor(fakeWith({ parts: { people: false } })))).ask_someone).toBe(false);
    const down = fakeWith();
    down.failing = { times: 99, status: 500, only: /people/ };
    expect((await detect(clientFor(down))).ask_someone).toBeNull();
  });
});
