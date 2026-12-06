/**
 * Who a line asks. A line's file can name a person with `asks:`, on the
 * line or on a station. On a server Genba finds that person among the
 * project's people on Sensei and hands them the question when an item of
 * the line starts to wait: once for each wait, and never over a person who
 * already handed it on.
 *
 * On one machine `asks:` is read and does nothing, and the file says so.
 */
import type { Context, KnownLine } from "../engine/context.js";
import type { Engine } from "../engine/engine.js";
import { NO_NAME } from "../floor/people.js";
import type { Item } from "../floor/store.js";
import { toProblem } from "../sensei/errors.js";
import type { Ask, Problem } from "../shared/lines.js";
import { isPersonId } from "../shared/ask.js";
import type { AsksView } from "../shared/team.js";

/** The most waits remembered as handed on. The oldest go first. */
export const HANDED_MOST = 2000;
/** How often a hand-on that Sensei could not take for a moment is tried again. */
const TRIES = 3;
/** What Sensei says about one run or one person. Anything else it does not find is a route it does not have. */
const ABOUT_ONE = new Set(["run_not_found", "run_not_waiting", "person_not_found", "person_cannot_answer"]);

export interface ResolvedAsk extends Ask {
  /** The id of the person on Sensei. Null: not found, or the people were not read. */
  person: string | null;
  /** The name to show. */
  label: string | null;
  /** What is wrong with the name, in one sentence. Null: nothing, or not known yet. */
  problem: string | null;
}

/** True on a server for a person an admin set to see only here. Genba asks them nothing: not from a line, not from its dialog. */
export function seesOnly(ctx: Context, person: string): boolean {
  return ctx.team !== null && ctx.data.team().lowered[person] !== undefined;
}

const fold = (text: string): string => text.trim().replace(/\s+/g, " ").toLowerCase();

/** Finds the person an `asks:` names: by id, or by the whole name whatever its capitals. */
export function resolveAsk(ctx: Context, ask: Ask): ResolvedAsk {
  const people = ctx.people?.all;
  // Not read yet, or a Sensei without the list: nothing can be said about the name.
  if (!people) return { ...ask, person: null, label: null, problem: null };
  const said = ask.name.trim();
  const found = isPersonId(said) ? people.filter((one) => one.id.toLowerCase() === said.toLowerCase()) : people.filter((one) => one.name !== null && fold(one.name) === fold(said));
  if (found.length === 0) {
    return { ...ask, person: null, label: null, problem: `\`asks\` names ${said}, and nobody of the project on Sensei is called that. Write the name as Sensei shows it, or the person's id.` };
  }
  if (found.length > 1) {
    return { ...ask, person: null, label: null, problem: `\`asks\` names ${said}, and ${found.length} people of the project are called that. Write the id of one instead.` };
  }
  const [person] = found;
  const label = person.name ?? NO_NAME;
  if (!person.can_answer) {
    return { ...ask, person: null, label, problem: `\`asks\` names ${label}, who cannot answer a line's questions on Sensei. Name someone who can.` };
  }
  // Set to see only here: Genba hands them nothing, as its own page offers them nothing to answer with.
  if (seesOnly(ctx, person.id)) {
    return { ...ask, person: null, label, problem: `\`asks\` names ${label}, who is set to see only here. Name someone who can answer, or an admin puts them back on the Team page.` };
  }
  return { ...ask, person: person.id, label, problem: null };
}

export function asksOf(ctx: Context, line: KnownLine): ResolvedAsk[] {
  return (line.line?.asks ?? []).map((ask) => resolveAsk(ctx, ask));
}

/** What to say at the lines of a file that name who is asked: a name Sensei does not have, or that it does nothing here. */
export function askProblems(ctx: Context, line: KnownLine): Problem[] {
  const asks = line.line?.asks ?? [];
  if (asks.length === 0) return [];
  if (!ctx.team) {
    return asks.map((ask) => ({ line: ask.line, sentence: "`asks` does nothing on this machine. It names who is asked when Genba runs on a server." }));
  }
  return asksOf(ctx, line).flatMap((ask) => (ask.problem ? [{ line: ask.line, sentence: ask.problem }] : []));
}

/** The person a line asks about a station: the one the station names, else the one the line names. Null: nobody, or not found. */
export function askedFor(ctx: Context, line: KnownLine | undefined, station: string | null): { person: string; from: "station" | "line" } | null {
  if (!ctx.team || !line) return null;
  const asks = asksOf(ctx, line);
  const own = station === null ? undefined : asks.find((ask) => ask.station === station);
  if (own) return own.person ? { person: own.person, from: "station" } : null;
  const whole = asks.find((ask) => ask.station === null);
  return whole?.person ? { person: whole.person, from: "line" } : null;
}

/** For the picture of who is asked: each line that names someone. */
export function asksView(ctx: Context): AsksView[] {
  return ctx.lines().flatMap((line) => {
    const asks = asksOf(ctx, line);
    if (asks.length === 0) return [];
    return [
      {
        line: line.id,
        name: line.name,
        asks: asks.map((ask) => ({
          said: ask.name,
          station: ask.station === null ? null : (line.stations.find((one) => one.id === ask.station)?.name ?? ask.station),
          person: ask.person,
          label: ask.label,
          problem: ask.problem,
        })),
      },
    ];
  });
}

/** What names one wait of an item: the station run that waits, and when it began to. */
function waitOf(item: Item): string | null {
  const waits = item.detail_print === item.fingerprint ? item.detail?.waits_for : null;
  if (!waits || !item.detail) return null;
  return `${waits.run}@${item.detail.waiting_since ?? ""}`;
}

/** Takes a wait as this Genba's to hand on. False: it was taken before, here or by another Genba on the same folder. */
function claim(ctx: Context, item: string, wait: string): boolean {
  return ctx.data.changeTeam((team) => {
    if (team.handed[item] === wait) return false;
    // Put last, so the oldest are the ones that go.
    delete team.handed[item];
    team.handed[item] = wait;
    const ids = Object.keys(team.handed);
    for (const old of ids.slice(0, Math.max(0, ids.length - HANDED_MOST))) delete team.handed[old];
    return true;
  });
}

function unclaim(ctx: Context, item: string, wait: string): void {
  ctx.data.changeTeam((team) => {
    if (team.handed[item] === wait) delete team.handed[item];
  });
}

/** How often each wait was tried, for the few that Sensei could not take at once. Bounded. */
const tries = new WeakMap<Context, Map<string, number>>();

/**
 * Hands the question of each waiting item to the person its line names.
 * Called by the watcher after it read the items. A wait is written down as
 * handed on before Sensei is asked, under the data folder's lock: a second
 * Genba, or this one started again, finds it there and does not ask twice.
 */
export async function handOn(engine: Engine): Promise<void> {
  const { ctx } = engine;
  const client = ctx.client;
  // On one machine, and on a Sensei that cannot hand a question on, `askedFor` finds nobody: nothing is sent.
  if (!client) return;
  const tried = tries.get(ctx) ?? new Map<string, number>();
  tries.set(ctx, tried);
  for (const item of ctx.store.allLive()) {
    if (item.state !== "needs_person" || item.try) continue;
    const wait = waitOf(item);
    const waits = item.detail?.waits_for;
    if (!wait || !waits) continue;
    // The run that waits carries who it asks: Sensei asked when the wait began, and a second ask is never Genba's.
    if (item.detail?.sensei_asks) continue;
    const named = askedFor(ctx, ctx.line(item.line), item.station);
    if (!named) continue;
    if (ctx.data.team().handed[item.id] === wait) continue;
    // A person handed it on in this wait, or it waits for the named person already: it is not Genba's to move.
    if (waits.handed > 0 || waits.asked_at !== null || waits.person === named.person) {
      claim(ctx, item.id, wait);
      continue;
    }
    if (!claim(ctx, item.id, wait)) continue;
    try {
      await client.ask(item.id, named.person);
      tried.delete(wait);
      ctx.telemetry.record("line.asked", { line: item.line, run_id: item.id, station: item.station }, { from: named.from });
      await engine.watcher.readAsked(item.id).catch(() => undefined);
    } catch (thrown) {
      const problem = toProblem(thrown, "");
      if (problem.missing && !ABOUT_ONE.has(problem.code)) {
        // A Sensei without the route: nothing is handed on, and nothing is tried again.
        ctx.have.ask_someone = false;
        ctx.people = null;
        ctx.hub.changed("abilities", "floor", "needs_you", "session");
        return;
      }
      const count = (tried.get(wait) ?? 0) + 1;
      // Sensei was busy or away, or has not written the wait down yet: the next round tries again, a few times.
      if ((problem.passing || problem.code === "run_not_waiting") && count < TRIES) {
        tried.set(wait, count);
        if (tried.size > 500) tried.delete(tried.keys().next().value as string);
        unclaim(ctx, item.id, wait);
      } else {
        tried.delete(wait);
      }
    }
  }
}
