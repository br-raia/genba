/**
 * Every route the pages use, in one table. `docs/internal-api.md` shows an
 * example of each answer: keep the two together.
 */
import type { Engine } from "../engine/engine.js";
import { askOptions, askSomeone } from "../actions/ask.js";
import { draftState, draftsView, dropDraft, startDraft } from "../actions/draft.js";
import { answerItem, cancelItem, mustItem, sayOutcome, sayToItem, sendItem } from "../actions/items.js";
import {
  changeLimits,
  makeLine,
  mustLine,
  pauseLine,
  planLine,
  removeLine,
  resumeLine,
  saveFile,
  stopAll,
  turnOff,
  turnOn,
} from "../actions/lines.js";
import { changeLevel, changeRules, declineOffer, planLevel, planMerge } from "../actions/levels.js";
import { allowMerge, askRevert, lookAtMerge, takeBackMerge } from "../actions/merge.js";
import { shapeEstimate, tryLine, tryWhole } from "../actions/try.js";
import { itemDetail, itemsPage } from "../floor/items.js";
import { home } from "../floor/home.js";
import { floor } from "../floor/lines.js";
import { lineDetail, needsYou, numbers, stationDetail } from "../floor/pages.js";
import { path, pathOfLine } from "../floor/path.js";
import { triesOf } from "../floor/tries.js";
import { WORK_ENDED, workPage } from "../floor/work.js";
import { SHAPES } from "../lines/shapes.js";
import { notFound, Refusal } from "../refusal.js";
import type { PersonLevel } from "../shared/team.js";
import type { Seat } from "../team/team.js";
import { PAGES, type PageName } from "../shared/telemetry.js";
import type { ChangeText, Done, LineFileText, PathResponse, SeenRequest, SignedIn, TriesResponse, WorkEnded } from "../shared/api.js";
import { abilities, lineFile, session, settings, sourceItem, sourceItems, sources, sourceShape, teamView, type Nobody } from "./views.js";

export interface Call {
  engine: Engine;
  /** The parts of the path named with a colon, in order. */
  params: string[];
  query: URLSearchParams;
  /** The JSON a write came with. An empty object for a read. */
  body: Record<string, unknown>;
  /** The address Genba listens on, as a person would type it. */
  address: string;
  token: string;
  /** On a server: the person the request is from. Null on one machine, and for a request with no session. */
  seat: Seat | null;
  /** On a server, for the session of nobody: what the sign-in page says. */
  nobody?: Nobody;
}

/**
 * What a person must be allowed to do to use a route on a server:
 * `see`, `answer` or `change`. `open` needs no sign-in: it is what the
 * sign-in page itself reads. `local` is only there on one machine, and is
 * refused on a server. On one machine everything is allowed and none of
 * this is asked.
 */
export type RouteLevel = PersonLevel | "open" | "local";
export const ROUTE_LEVELS: readonly RouteLevel[] = ["open", "local", "see", "answer", "change"];

type Handler = (call: Call) => unknown;
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface Route {
  method: Method;
  path: string;
  pattern: RegExp;
  /** Every route has one. A route cannot be written without it. */
  level: RouteLevel;
  handler: Handler;
}

function route(method: Method, path: string, level: RouteLevel, handler: Handler): Route {
  const pattern = new RegExp(`^${path.replace(/:[a-z]+/g, "([^/]+)")}$`);
  return { method, path, pattern, level, handler };
}

/** The level of the stream of changes, which is not in the table: it is read like any page. */
export const STREAM_LEVEL: PersonLevel = "see";

/** The team of a Genba on a server. A Genba on one machine has none, and says so. */
function mustTeam(engine: Engine) {
  const team = engine.ctx.team;
  if (!team) throw new Refusal("not_a_server", "This Genba runs on one machine, so it has no team and nobody signs in to it.", 404);
  return team;
}

// ---------------------------------------------------------------- reading the query

const DEFAULT_PAGE = 50;
const LARGEST_PAGE = 200;
/** The tries a list gives at most. Genba keeps few of each line. */
const MOST_TRIES = 200;

function limitOf(query: URLSearchParams, most = LARGEST_PAGE): number {
  const limit = Number(query.get("limit") ?? DEFAULT_PAGE);
  if (!Number.isInteger(limit) || limit < 1) throw new Refusal("bad_limit", "limit is a whole number above zero.");
  return Math.min(limit, most);
}

function page(query: URLSearchParams): { limit: number; cursor: number } {
  const cursor = Number(query.get("cursor") ?? 0);
  if (!Number.isInteger(cursor) || cursor < 0) throw new Refusal("bad_cursor", "cursor is what the last page gave as next.");
  return { limit: limitOf(query), cursor };
}

const text = (query: URLSearchParams, name: string): string | undefined => query.get(name)?.slice(0, 200) || undefined;

function issueNumber(value: string): number {
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1) throw notFound("an issue of that number");
  return number;
}

async function changeOf(engine: Engine, id: string): Promise<ChangeText> {
  const item = await mustItem(engine, id);
  // The change is read from Sensei each time it is asked for: a patch can be large, so Genba does not hold it.
  const read = (await engine.watcher.read(id).catch(() => undefined)) ?? item;
  const runId = read.detail?.patch_run;
  if (!runId) return { patch: null, sentence: "This issue has no change to show." };
  const run = await engine.ctx.must().run(runId);
  const patch = (run.result as { patch?: unknown } | null | undefined)?.patch;
  return typeof patch === "string" && patch
    ? { patch, sentence: "This is the change as the step made it." }
    : { patch: null, sentence: "Sensei did not keep the text of this change." };
}

function seen(engine: Engine, body: Record<string, unknown>): Done {
  const request = body as Partial<{ page: PageName; error: string }> & SeenRequest;
  if ("page" in request && PAGES.includes(request.page as PageName)) {
    engine.ctx.telemetry.record("page.viewed", {}, { page: request.page });
  } else if ("error" in request && typeof request.error === "string") {
    // Only the code of the error is kept, never its sentence.
    engine.ctx.telemetry.record("error.shown", {}, { code: request.error });
  } else {
    throw new Refusal("bad_request", "Say which page was viewed or which error was shown.");
  }
  return { ok: true, sentence: "Noted." };
}

function switchTelemetry(engine: Engine, on: unknown) {
  if (typeof on !== "boolean") throw new Refusal("bad_request", "Say on: true or on: false.");
  const before = engine.ctx.telemetry.state();
  if (on && !before.can_switch) throw new Refusal("off_by_environment", before.sentence, 409);
  engine.ctx.telemetry.setSwitch(on);
  engine.ctx.hub.changed("telemetry", "settings", "session");
  return engine.ctx.telemetry.state();
}

// ---------------------------------------------------------------- the table

export const ROUTES: Route[] = [
  route("GET", "/api/session", "open", ({ engine, address, token, seat, nobody }) => session(engine.ctx, address, token, seat, nobody)),
  route("POST", "/api/session/sign-out", "see", async ({ engine, seat }): Promise<Done> => {
    const team = mustTeam(engine);
    if (!seat) throw new Refusal("sign_in_again", "Nobody is signed in on this page.", 401);
    const { reached } = await team.signOut(seat);
    return { ok: true, sentence: reached ? "You are signed out, here and on Sensei." : "You are signed out here. Sensei could not be reached, so switch the key off on its Keys page too." };
  }),
  route("POST", "/api/session/key", "local", async ({ engine, body }): Promise<SignedIn> => {
    const signIn = await engine.saveKey(String(body.key ?? ""), typeof body.url === "string" ? body.url : undefined);
    return { ok: true, sentence: signIn.sentence, sign_in: signIn };
  }),
  route("POST", "/api/session/look", "local", async ({ engine }): Promise<SignedIn> => {
    const signIn = await engine.lookAgain();
    return { ok: true, sentence: signIn.sentence, sign_in: signIn };
  }),
  route("GET", "/api/abilities", "see", async ({ engine, query, seat }) => {
    // Asking Sensei again costs calls: on a server only someone who changes things may make Genba do it.
    if (query.get("again") === "1" && (!engine.ctx.team || seat?.level === "change")) await engine.abilities();
    return abilities(engine.ctx);
  }),

  route("GET", "/api/floor", "see", ({ engine, query }) => floor(engine.ctx, { ...page(query), state: text(query, "state"), q: text(query, "q") })),
  route("GET", "/api/home", "see", ({ engine }) => home(engine.ctx)),
  // With `line`, the path of that one line, whether or not the path still follows it: the setup page asks so.
  route("GET", "/api/path", "see", ({ engine, query }): PathResponse => {
    const line = text(query, "line");
    return line ? { path: pathOfLine(engine.ctx, mustLine(engine, line)), others: [], more: 0 } : path(engine.ctx);
  }),
  // A line drafted from a sentence. Only who may make a line has one drafted, and a draft is shown to nobody else.
  route("GET", "/api/drafts", "change", ({ engine }) => draftsView(engine)),
  route("POST", "/api/drafts", "change", ({ engine, body }) => startDraft(engine, body as never)),
  route("GET", "/api/drafts/:id", "change", ({ engine, params }) => draftState(engine, params[0])),
  route("DELETE", "/api/drafts/:id", "change", ({ engine, params }) => dropDraft(engine, params[0])),
  route("GET", "/api/shapes", "see", () => SHAPES),
  route("GET", "/api/shapes/:shape/estimate", "see", ({ params, query }) => shapeEstimate(params[0], Number(query.get("items") ?? 1))),
  route("POST", "/api/lines", "change", async ({ engine, body }) => lineDetail(engine.ctx, await makeLine(engine, body as never))),
  route("GET", "/api/lines/:line", "see", ({ engine, params }) => lineDetail(engine.ctx, mustLine(engine, params[0]))),
  route("DELETE", "/api/lines/:line", "change", ({ engine, params }) => removeLine(engine, params[0])),
  route("GET", "/api/lines/:line/file", "see", ({ engine, params }) => lineFile(engine.ctx, mustLine(engine, params[0]).id)),
  route("PUT", "/api/lines/:line/file", "change", ({ engine, params, body }): LineFileText => {
    saveFile(engine, params[0], body.text);
    return lineFile(engine.ctx, params[0]);
  }),
  route("GET", "/api/lines/:line/stations/:station", "see", ({ engine, params }) => {
    const found = stationDetail(engine.ctx, mustLine(engine, params[0]), params[1]);
    if (!found) throw notFound("a step of that name on this line");
    return found;
  }),
  route("GET", "/api/lines/:line/items", "see", ({ engine, params, query }) =>
    itemsPage(engine.ctx, {
      ...page(query),
      line: mustLine(engine, params[0]).id,
      state: text(query, "state"),
      station: text(query, "station"),
      q: text(query, "q"),
      tries: query.get("tries") === "1",
    }),
  ),
  route("GET", "/api/lines/:line/plan", "change", ({ engine, params }) => planLine(engine, params[0])),
  route("POST", "/api/lines/:line/on", "change", ({ engine, params, body }) => turnOn(engine, params[0], body.digest)),
  route("POST", "/api/lines/:line/off", "change", ({ engine, params }) => turnOff(engine, params[0])),
  route("POST", "/api/lines/:line/pause", "change", ({ engine, params }) => pauseLine(engine, params[0])),
  route("POST", "/api/lines/:line/resume", "change", ({ engine, params }) => resumeLine(engine, params[0])),
  route("POST", "/api/lines/:line/send", "answer", ({ engine, params, body }) => sendItem(engine, params[0], body.issue)),
  route("POST", "/api/lines/:line/try", "change", ({ engine, params, body }) => tryLine(engine, params[0], body as never)),
  route("PATCH", "/api/lines/:line/limits", "change", ({ engine, params, body }) => changeLimits(engine, params[0], body as never)),
  route("GET", "/api/lines/:line/level/plan", "change", ({ engine, params, query }) => planLevel(engine, params[0], text(query, "to"))),
  route("POST", "/api/lines/:line/level", "change", ({ engine, params, body }) => changeLevel(engine, params[0], body as never)),
  route("POST", "/api/lines/:line/offer/decline", "change", ({ engine, params, body }) => declineOffer(engine, params[0], body as never)),
  // The top step is one a developer may set too. These three do that step and no other, whatever the body says.
  route("GET", "/api/lines/:line/merge-level/plan", "answer", ({ engine, params }) => planMerge(engine, params[0])),
  route("POST", "/api/lines/:line/merge-level", "answer", ({ engine, params, body }) => changeLevel(engine, params[0], { ...(body as object), to: "merge" } as never, "merge")),
  route("POST", "/api/lines/:line/merge-level/decline", "answer", ({ engine, params, body }) => declineOffer(engine, params[0], body as never, "merge")),
  // The tries Genba keeps, newest first. With `line`, those of one line.
  route("GET", "/api/tries", "see", ({ engine, query }): TriesResponse => {
    const line = text(query, "line");
    return { tries: triesOf(engine.ctx, line ? mustLine(engine, line).id : undefined).slice(0, MOST_TRIES) };
  }),
  route("GET", "/api/tries/:id", "see", ({ engine, params }) => tryWhole(engine, params[0])),
  // Everything that ran, across lines, newest first: the lines' own work and the issues of tries.
  route("GET", "/api/work", "see", ({ engine, query }) => {
    const ended = text(query, "ended");
    if (ended && !WORK_ENDED.includes(ended as WorkEnded)) throw new Refusal("bad_ended", `ended is one of: ${WORK_ENDED.join(", ")}.`);
    return workPage(engine.ctx, { ...page(query), line: text(query, "line"), ended, q: text(query, "q"), tries: query.get("tries") === "true" });
  }),
  route("POST", "/api/stop-all", "change", ({ engine }) => stopAll(engine)),

  route("GET", "/api/items", "see", ({ engine, query }) =>
    itemsPage(engine.ctx, {
      ...page(query),
      line: text(query, "line"),
      state: text(query, "state"),
      station: text(query, "station"),
      q: text(query, "q"),
      tries: query.get("tries") === "1",
    }),
  ),
  route("GET", "/api/items/:id", "see", async ({ engine, params }) => {
    const item = await mustItem(engine, params[0]);
    // An item whose stations were not read yet is read now, so the page is whole the first time.
    const whole = item.detail ? item : ((await engine.watcher.read(item.id).catch(() => undefined)) ?? item);
    return itemDetail(engine.ctx, whole);
  }),
  route("GET", "/api/items/:id/change", "see", ({ engine, params }) => changeOf(engine, params[0])),
  route("POST", "/api/items/:id/answer", "answer", ({ engine, params, body }) => answerItem(engine, params[0], body as never)),
  route("GET", "/api/items/:id/ask", "answer", ({ engine, params }) => askOptions(engine, params[0])),
  route("POST", "/api/items/:id/ask", "answer", ({ engine, params, body }) => askSomeone(engine, params[0], body as never)),
  route("POST", "/api/items/:id/say", "answer", ({ engine, params, body }) => sayToItem(engine, params[0], body.text)),
  route("POST", "/api/items/:id/cancel", "answer", ({ engine, params }) => cancelItem(engine, params[0])),
  route("POST", "/api/items/:id/outcome", "answer", ({ engine, params, body }) => sayOutcome(engine, params[0], body as never)),
  // A merge is allowed by a person at a page, with their own key. No command does this.
  // The read before it goes to Sensei with the same key, so it is for the same people.
  route("GET", "/api/items/:id/merge", "answer", ({ engine, params, query }) => lookAtMerge(engine, params[0], query.get("of") ?? undefined)),
  route("POST", "/api/items/:id/merge", "answer", ({ engine, params, body }) => allowMerge(engine, params[0], body as never)),
  route("DELETE", "/api/items/:id/merge", "answer", ({ engine, params }) => takeBackMerge(engine, params[0])),
  route("POST", "/api/items/:id/revert", "answer", ({ engine, params }) => askRevert(engine, params[0])),

  route("GET", "/api/needs-you", "see", ({ engine, query }) => {
    const { limit, cursor } = page(query);
    return needsYou(engine.ctx, limit, cursor);
  }),
  route("GET", "/api/numbers", "see", ({ engine, query }) => {
    const days = Number(query.get("days") ?? 30);
    if (![7, 30, 90].includes(days)) throw new Refusal("bad_days", "days is 7, 30 or 90.");
    const line = text(query, "line") ?? null;
    if (line !== null) mustLine(engine, line);
    return numbers(engine.ctx, days, line);
  }),

  route("GET", "/api/sources", "see", ({ engine }) => sources(engine.ctx)),
  route("GET", "/api/sources/:id/shape", "see", ({ engine, params }) => sourceShape(engine.ctx, params[0])),
  route("GET", "/api/sources/:id/items", "see", ({ engine, params, query }) =>
    sourceItems(engine.ctx, params[0], {
      // Sensei pages its issues itself: the cursor is Sensei's and is passed on as it came.
      limit: limitOf(query, 100),
      cursor: text(query, "cursor"),
      label: text(query, "label"),
      assignee: text(query, "assignee"),
      q: text(query, "q"),
    }),
  ),
  route("GET", "/api/sources/:id/items/:number", "see", ({ engine, params }) => sourceItem(engine.ctx, params[0], issueNumber(params[1]))),

  route("POST", "/api/settings/lines/read", "change", async ({ engine }): Promise<Done> => {
    const read = await engine.readLines(true);
    if (!read) throw new Refusal("not_in_git", "The lines are kept in the folder lines, so there is no repository to read.", 409);
    if (!read.ok) throw new Refusal("lines_not_read", read.problem ?? "Genba could not read the repository.", 502);
    return { ok: true, sentence: read.changed === 0 ? "Nothing changed in the repository." : `The lines were read again. ${read.lines === 1 ? "1 line is" : `${read.lines} lines are`} there now.` };
  }),

  route("GET", "/api/team", "see", ({ engine, seat }) => teamView(engine.ctx, mustTeam(engine), seat)),
  route("POST", "/api/team/people/:id/level", "change", ({ engine, params, body }): Done => {
    const to = body.level;
    if (to !== "see" && to !== "answer") throw new Refusal("bad_level", "Say level: see or level: answer.");
    const done = mustTeam(engine).lower(params[0], to);
    return { ok: true, sentence: done.sentence };
  }),

  route("GET", "/api/settings", "see", ({ engine, address }) => settings(engine.ctx, address)),
  route("PATCH", "/api/settings/rules", "change", ({ engine, body }) => changeRules(engine, body as never)),
  route("GET", "/api/telemetry", "see", ({ engine, query }) => {
    const { limit, cursor } = page(query);
    return { ...engine.ctx.telemetry.list(limit, cursor), state: engine.ctx.telemetry.state() };
  }),
  route("PUT", "/api/telemetry", "change", ({ engine, body }) => switchTelemetry(engine, body.on)),
  route("POST", "/api/telemetry/seen", "see", ({ engine, body }) => seen(engine, body)),
];
