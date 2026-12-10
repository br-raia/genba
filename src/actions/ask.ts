/**
 * Handing a waiting item's question to someone else of the account. The
 * person is told by the email Sensei already sends, if notices are on, so
 * Genba says they were asked and never that they were emailed. The note a
 * person types goes to Sensei and is kept nowhere here.
 *
 * The page and the command both come through here.
 */
import type { AskDone, AskOptions, AskPerson, AskRequest, PeopleList, PersonRow } from "../shared/api.js";
import { ASK_CAP, cleanNote, isPersonId, NOTE_MAX, noteLength } from "../shared/ask.js";
import type { Engine } from "../engine/engine.js";
import { count } from "../floor/lines.js";
import { capital, learnName, nameOf, NO_NAME, NOT_LISTED, readPeople, waitsFor, waitsView, youAre, type KeptPeople, type KeptPerson } from "../floor/people.js";
import { cut } from "../floor/read.js";
import { brief, type Item } from "../floor/store.js";
import { Refusal } from "../refusal.js";
import { WITHOUT } from "../sensei/abilities.js";
import { toProblem, type SenseiProblem } from "../sensei/errors.js";
import { seesOnly } from "../team/asks.js";
import { mustItem } from "./items.js";

const NOT_WAITING = "This issue is not waiting for an answer any more.";
/** Sensei says the same code for a wait it has not written down yet, so the sentence covers both. */
const NOT_WAITING_NOW = "This issue is not waiting for an answer now. If it only just began to wait, ask again in a moment.";

const noRoutes = (): Refusal => new Refusal("no_ask", WITHOUT.ask_someone, 409);

/** Refuses in one sentence on a Sensei that is known to have no way to hand a question on. */
export function mustHaveAsk(engine: Engine): void {
  if (engine.ctx.have.ask_someone === false) throw noRoutes();
}

/** The people, read now. Refuses in one sentence on a Sensei that has no such list. */
async function peopleNow(engine: Engine): Promise<KeptPeople> {
  const { ctx } = engine;
  if (ctx.have.ask_someone === false) throw noRoutes();
  const people = await readPeople(ctx);
  if (!people) throw noRoutes();
  if (ctx.have.ask_someone !== true) {
    ctx.have.ask_someone = true;
    ctx.hub.changed("abilities");
  }
  return people;
}

/** Looks again at who the item waits for: one call when its stations are in hand, else the item is read whole. */
async function whoNow(engine: Engine, item: Item): Promise<Item> {
  const inHand = item.detail?.waits_for && item.detail_print === item.fingerprint;
  const read = inHand ? await engine.watcher.readAsked(item.id) : await engine.watcher.read(item.id);
  return read ?? item;
}

const labelOf = (person: KeptPerson): string => person.name ?? capital(NO_NAME);

/** The end of the id for each person whose label another person has too, so the two can be told apart. */
function marks(people: KeptPerson[]): Map<string, string> {
  const times = new Map<string, number>();
  for (const person of people) times.set(labelOf(person).toLowerCase(), (times.get(labelOf(person).toLowerCase()) ?? 0) + 1);
  const out = new Map<string, string>();
  for (const person of people) {
    if ((times.get(labelOf(person).toLowerCase()) ?? 0) > 1) out.set(person.id, person.id.slice(-6));
  }
  return out;
}

/** What the dialog shows when it opens: who can be asked, and where the question is now. Reads the people and the item once each. */
export async function askOptions(engine: Engine, id: string): Promise<AskOptions> {
  const { ctx } = engine;
  if (ctx.have.ask_someone === false) throw noRoutes();
  const kept = await mustItem(engine, id);
  if (kept.state !== "needs_person") throw new Refusal("not_waiting", NOT_WAITING, 409);
  const people = await peopleNow(engine);
  const item = await whoNow(engine, kept);
  if (item.state !== "needs_person") throw new Refusal("not_waiting", NOT_WAITING, 409);
  const who = waitsFor(ctx, item);
  const answers = people.all.filter((person) => person.can_answer);
  // A person an admin set to see only here is left out: Genba would offer them nothing to answer with.
  const able = answers.filter((person) => !seesOnly(ctx, person.id));
  const marked = marks(able);
  // On a server "you" is whoever opened the dialog, not the one who made the server's key.
  const me = youAre(ctx);
  const list: AskPerson[] = able.map((person) => ({
    id: person.id,
    name: person.name,
    label: labelOf(person),
    mark: marked.get(person.id) ?? null,
    you: person.id === me,
    asked_now: who.person === person.id,
  }));
  const left = Math.max(0, ASK_CAP - who.handed);
  return {
    item: brief(item),
    people: list,
    truncated: people.truncated,
    cannot_answer: people.all.length - answers.length,
    see_only: answers.length - able.length,
    waits_for: waitsView(ctx, item),
    handed: who.handed,
    left,
    sentence:
      left === 0
        ? "This question was handed on five times. It must be answered now."
        : who.name
          ? `It waits for ${who.name} now.`
          : list.length <= 1
            ? answers.length > able.length
              ? "Nobody else can be asked here."
              : "Nobody else on this account can answer a line's questions."
            : "It waits for you now.",
  };
}

/** Hands the item's question to a person. Sent to Sensei once. */
export function askSomeone(engine: Engine, id: string, request: AskRequest): Promise<AskDone> {
  const { ctx } = engine;
  // One hand-on of an item at a time, so two tabs that ask at once each see what the other did.
  return ctx.turn(`ask:${id}`, async () => {
    if (ctx.have.ask_someone === false) throw noRoutes();
    const item = await mustItem(engine, id);
    if (item.state !== "needs_person") throw new Refusal("not_waiting", NOT_WAITING, 409);
    const person = request?.person;
    if (!isPersonId(person)) throw new Refusal("missing_person", "Pick who to ask.");
    if (seesOnly(ctx, person)) {
      throw new Refusal("sees_only", `${capital(nameOf(ctx, person))} is set to see only here, so Genba does not ask them. An admin can put them back on the Team page.`, 409);
    }
    if (request.note !== undefined && request.note !== null && typeof request.note !== "string") throw new Refusal("invalid_note", "The note must be text.");
    const note = typeof request.note === "string" ? cleanNote(request.note) : "";
    if (noteLength(note) > NOTE_MAX) throw new Refusal("invalid_note", `The note is too long. Keep it to ${NOTE_MAX} characters.`);
    const before = waitsFor(ctx, item);
    const waited = item.since ? Math.max(0, Math.round((ctx.now().getTime() - Date.parse(item.since)) / 1000)) : undefined;

    let asked: { id: string; name: string | null };
    let waitingRun: string;
    try {
      const answer = await ctx.write((client) => client.ask(id, person, note || undefined));
      asked = { id: typeof answer?.asked?.id === "string" ? answer.asked.id : person, name: cut(answer?.asked?.name, 120) };
      waitingRun = typeof answer?.run_id === "string" ? answer.run_id : (item.detail?.waits_for?.run ?? id);
      // Someone the list does not hold (the account has more than Sensei lists): keep the name Sensei gave.
      if (!ctx.people?.all.some((one) => one.id === asked.id)) learnName(ctx, asked.id, asked.name);
    } catch (thrown) {
      throw await refused(engine, item, toProblem(thrown, ""));
    }

    // Who it waits for now is read from Sensei's own events. If that reading fails, the answer Sensei gave stands until the next round reads it.
    let now = item;
    try {
      now = await whoNow(engine, item);
    } catch {
      if (item.detail) {
        const same = before.person === asked.id;
        item.detail.waits_for = { run: waitingRun, person: asked.id, asked_at: same ? before.asked_at : ctx.now().toISOString(), handed: before.handed + (same ? 0 : 1) };
      }
      engine.watcher.again(id);
    }
    const after = waitsFor(ctx, now);
    ctx.hub.changed("needs_you", "floor", "session", `item:${id}`, `line:${item.line}`);
    engine.watcher.soon();
    const listed = nameOf(ctx, asked.id);
    const name = asked.name ?? (listed === NOT_LISTED ? NO_NAME : listed);
    // It waited for that person already, and Sensei wrote nothing: nothing was handed on, so nothing is counted.
    if (before.person === asked.id && after.handed === before.handed) {
      return { ok: true, item: brief(now), sentence: `It already waits for ${asked.id === youAre(ctx) ? "you" : name}.`, waits_for: waitsView(ctx, now) };
    }
    // What helps later, and nothing about who or what: no name, no id of a person, no word of the note.
    ctx.telemetry.record(
      "item.asked",
      { line: item.line, run_id: id, station: item.station },
      { waited_s: waited, with_note: note !== "", handed: after.handed, people: ctx.people?.all.filter((one) => one.can_answer).length ?? null },
    );
    // Handed back to the person at this machine: said as what it is.
    const sentence = asked.id === youAre(ctx) ? "It waits for you again." : `${capital(name)} was asked.`;
    return { ok: true, item: brief(now), sentence, waits_for: waitsView(ctx, now) };
  });
}

/** What to tell a person when Sensei said no, and what Genba reads again because of it. */
async function refused(engine: Engine, item: Item, problem: SenseiProblem): Promise<Error> {
  const { ctx } = engine;
  const again = (): Promise<unknown> => engine.watcher.read(item.id).catch(() => undefined);
  switch (problem.code) {
    case "run_not_waiting":
      await again();
      return new Refusal("not_waiting", NOT_WAITING_NOW, 409);
    case "run_not_found":
      return problem;
    case "person_not_found":
    case "person_cannot_answer":
      // The list in hand is old: read it again, so the picker shows who can be asked now.
      await readPeople(ctx).catch(() => undefined);
      ctx.hub.changed(`item:${item.id}`);
      return problem;
    case "asked_too_often":
      await whoNow(engine, item).catch(() => undefined);
      ctx.hub.changed(`item:${item.id}`);
      return problem;
    default:
      if (problem.missing) {
        // A Sensei without the route: the action goes away everywhere, and nothing is tried again.
        ctx.have.ask_someone = false;
        ctx.people = null;
        ctx.hub.changed("abilities", "floor", "needs_you", "session", `item:${item.id}`);
        return noRoutes();
      }
      // Sensei may have taken it and the answer was lost: who the item waits for is read again at the next round.
      engine.watcher.again(item.id);
      return problem;
  }
}

/** The account's people, for `genba people`: who can be asked, and who cannot. */
export async function peopleList(engine: Engine): Promise<PeopleList> {
  const people = await peopleNow(engine);
  const me = youAre(engine.ctx);
  const rows: PersonRow[] = people.all.map((person) => ({ id: person.id, label: labelOf(person), can_answer: person.can_answer, you: person.id === me }));
  const able = rows.filter((row) => row.can_answer).length;
  const all = `${count(rows.length, "person", "people")} on this account, and ${able} can be asked.`;
  return { people: rows, truncated: people.truncated, sentence: people.truncated ? `${all} Sensei lists the first ${rows.length}: the account has more.` : all };
}

const listed = (names: string[]): string => {
  const shown = names.slice(0, 5);
  const more = names.length - shown.length;
  if (more > 0) return `${shown.join(", ")} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}` : (shown[0] ?? "");
};

/**
 * The person a command names: an id as it is, or a whole name of someone
 * who can be asked. A name that fits nobody, or more than one person, is
 * refused in one sentence that lists the names it could be. Names only.
 */
export async function personNamed(engine: Engine, text: string): Promise<string> {
  const wanted = text.trim();
  const isId: boolean = isPersonId(wanted);
  if (isId) return wanted.toLowerCase();
  if (!wanted) throw new Refusal("missing_person", "Say who to ask: a name or an id from genba people.");
  const people = await peopleNow(engine);
  const fold = wanted.toLowerCase();
  const named = people.all.flatMap((person) => (person.name === null ? [] : [{ ...person, name: person.name }]));
  const exact = named.filter((person) => person.name.toLowerCase() === fold);
  const able = exact.filter((person) => person.can_answer);
  if (able.length === 1) return able[0].id;
  if (able.length > 1) {
    throw new Refusal("ambiguous_person", `${able.length} people who can be asked are named ${able[0].name}. Give the id of one instead: genba people lists them.`, 409);
  }
  if (exact.length > 0) throw new Refusal("person_cannot_answer", `${exact[0].name} cannot answer a line's questions on Sensei. Pick someone who can.`, 409);
  const close = [...new Set(named.filter((person) => person.can_answer && person.name.toLowerCase().includes(fold)).map((person) => person.name))];
  if (close.length > 0) throw new Refusal("unknown_person", `Nobody who can be asked is named ${wanted}. It could be ${listed(close)}: give the whole name.`, 404);
  throw new Refusal("unknown_person", `Nobody who can be asked is named ${wanted}. Run genba people to see who can be.`, 404);
}
