/**
 * Every route the pages use, in one table. `docs/internal-api.md` shows an
 * example of each answer: keep the two together.
 */
import type { Engine } from "../engine/engine.js";
import { askOptions, askSomeone } from "../actions/ask.js";
import { answerItem, cancelItem, mustItem, sayOutcome, sayToItem, sendItem } from "../actions/items.js";
import {
  changeLimits,
  createLine,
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
import { changeLevel, changeRules, declineOffer, planLevel } from "../actions/levels.js";
import { shapeEstimate, tryLine, tryState } from "../actions/try.js";
import { itemDetail, itemsPage } from "../floor/items.js";
import { floor } from "../floor/lines.js";
import { lineDetail, needsYou, numbers, stationDetail } from "../floor/pages.js";
import { SHAPES } from "../lines/shapes.js";
import { notFound, Refusal } from "../refusal.js";
import { PAGES, type PageName } from "../shared/telemetry.js";
import type { ChangeText, Done, LineFileText, SeenRequest, SignedIn } from "../shared/api.js";
import { abilities, lineFile, session, settings, sourceItem, sourceItems, sources, sourceShape } from "./views.js";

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
}

type Handler = (call: Call) => unknown;
export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export interface Route {
  method: Method;
  path: string;
  pattern: RegExp;
  handler: Handler;
}

function route(method: Method, path: string, handler: Handler): Route {
  const pattern = new RegExp(`^${path.replace(/:[a-z]+/g, "([^/]+)")}$`);
  return { method, path, pattern, handler };
}

// ---------------------------------------------------------------- reading the query

const DEFAULT_PAGE = 50;
const LARGEST_PAGE = 200;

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
  if (!runId) return { patch: null, sentence: "This item has no change to show." };
  const run = await engine.ctx.must().run(runId);
  const patch = (run.result as { patch?: unknown } | null | undefined)?.patch;
  return typeof patch === "string" && patch
    ? { patch, sentence: "This is the change as the station made it." }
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
  route("GET", "/api/session", ({ engine, address, token }) => session(engine.ctx, address, token)),
  route("POST", "/api/session/key", async ({ engine, body }): Promise<SignedIn> => {
    const signIn = await engine.saveKey(String(body.key ?? ""), typeof body.url === "string" ? body.url : undefined);
    return { ok: true, sentence: signIn.sentence, sign_in: signIn };
  }),
  route("POST", "/api/session/look", async ({ engine }): Promise<SignedIn> => {
    const signIn = await engine.lookAgain();
    return { ok: true, sentence: signIn.sentence, sign_in: signIn };
  }),
  route("GET", "/api/abilities", async ({ engine, query }) => {
    if (query.get("again") === "1") await engine.abilities();
    return abilities(engine.ctx);
  }),

  route("GET", "/api/floor", ({ engine, query }) => floor(engine.ctx, { ...page(query), state: text(query, "state"), q: text(query, "q") })),
  route("GET", "/api/shapes", () => SHAPES),
  route("GET", "/api/shapes/:shape/estimate", ({ params, query }) => shapeEstimate(params[0], Number(query.get("items") ?? 1))),
  route("POST", "/api/lines", ({ engine, body }) => lineDetail(engine.ctx, createLine(engine, body as never))),
  route("GET", "/api/lines/:line", ({ engine, params }) => lineDetail(engine.ctx, mustLine(engine, params[0]))),
  route("DELETE", "/api/lines/:line", ({ engine, params }) => removeLine(engine, params[0])),
  route("GET", "/api/lines/:line/file", ({ engine, params }) => lineFile(engine.ctx, mustLine(engine, params[0]).id)),
  route("PUT", "/api/lines/:line/file", ({ engine, params, body }): LineFileText => {
    saveFile(engine, params[0], body.text);
    return lineFile(engine.ctx, params[0]);
  }),
  route("GET", "/api/lines/:line/stations/:station", ({ engine, params }) => {
    const found = stationDetail(engine.ctx, mustLine(engine, params[0]), params[1]);
    if (!found) throw notFound("a station of that name on this line");
    return found;
  }),
  route("GET", "/api/lines/:line/items", ({ engine, params, query }) =>
    itemsPage(engine.ctx, {
      ...page(query),
      line: mustLine(engine, params[0]).id,
      state: text(query, "state"),
      station: text(query, "station"),
      q: text(query, "q"),
      tries: query.get("tries") === "1",
    }),
  ),
  route("GET", "/api/lines/:line/plan", ({ engine, params }) => planLine(engine, params[0])),
  route("POST", "/api/lines/:line/on", ({ engine, params, body }) => turnOn(engine, params[0], body.digest)),
  route("POST", "/api/lines/:line/off", ({ engine, params }) => turnOff(engine, params[0])),
  route("POST", "/api/lines/:line/pause", ({ engine, params }) => pauseLine(engine, params[0])),
  route("POST", "/api/lines/:line/resume", ({ engine, params }) => resumeLine(engine, params[0])),
  route("POST", "/api/lines/:line/send", ({ engine, params, body }) => sendItem(engine, params[0], body.issue)),
  route("POST", "/api/lines/:line/try", ({ engine, params, body }) => tryLine(engine, params[0], body as never)),
  route("PATCH", "/api/lines/:line/limits", ({ engine, params, body }) => changeLimits(engine, params[0], body as never)),
  route("GET", "/api/lines/:line/level/plan", ({ engine, params, query }) => planLevel(engine, params[0], text(query, "to"))),
  route("POST", "/api/lines/:line/level", ({ engine, params, body }) => changeLevel(engine, params[0], body as never)),
  route("POST", "/api/lines/:line/offer/decline", ({ engine, params, body }) => declineOffer(engine, params[0], body as never)),
  route("GET", "/api/tries/:id", ({ engine, params }) => tryState(engine, params[0])),
  route("POST", "/api/stop-all", ({ engine }) => stopAll(engine)),

  route("GET", "/api/items", ({ engine, query }) =>
    itemsPage(engine.ctx, {
      ...page(query),
      line: text(query, "line"),
      state: text(query, "state"),
      station: text(query, "station"),
      q: text(query, "q"),
      tries: query.get("tries") === "1",
    }),
  ),
  route("GET", "/api/items/:id", async ({ engine, params }) => {
    const item = await mustItem(engine, params[0]);
    // An item whose stations were not read yet is read now, so the page is whole the first time.
    const whole = item.detail ? item : ((await engine.watcher.read(item.id).catch(() => undefined)) ?? item);
    return itemDetail(engine.ctx, whole);
  }),
  route("GET", "/api/items/:id/change", ({ engine, params }) => changeOf(engine, params[0])),
  route("POST", "/api/items/:id/answer", ({ engine, params, body }) => answerItem(engine, params[0], body as never)),
  route("GET", "/api/items/:id/ask", ({ engine, params }) => askOptions(engine, params[0])),
  route("POST", "/api/items/:id/ask", ({ engine, params, body }) => askSomeone(engine, params[0], body as never)),
  route("POST", "/api/items/:id/say", ({ engine, params, body }) => sayToItem(engine, params[0], body.text)),
  route("POST", "/api/items/:id/cancel", ({ engine, params }) => cancelItem(engine, params[0])),
  route("POST", "/api/items/:id/outcome", ({ engine, params, body }) => sayOutcome(engine, params[0], body as never)),

  route("GET", "/api/needs-you", ({ engine, query }) => {
    const { limit, cursor } = page(query);
    return needsYou(engine.ctx, limit, cursor);
  }),
  route("GET", "/api/numbers", ({ engine, query }) => {
    const days = Number(query.get("days") ?? 30);
    if (![7, 30, 90].includes(days)) throw new Refusal("bad_days", "days is 7, 30 or 90.");
    const line = text(query, "line") ?? null;
    if (line !== null) mustLine(engine, line);
    return numbers(engine.ctx, days, line);
  }),

  route("GET", "/api/sources", ({ engine }) => sources(engine.ctx)),
  route("GET", "/api/sources/:id/shape", ({ engine, params }) => sourceShape(engine.ctx, params[0])),
  route("GET", "/api/sources/:id/items", ({ engine, params, query }) =>
    sourceItems(engine.ctx, params[0], {
      // Sensei pages its issues itself: the cursor is Sensei's and is passed on as it came.
      limit: limitOf(query, 100),
      cursor: text(query, "cursor"),
      label: text(query, "label"),
      assignee: text(query, "assignee"),
      q: text(query, "q"),
    }),
  ),
  route("GET", "/api/sources/:id/items/:number", ({ engine, params }) => sourceItem(engine.ctx, params[0], issueNumber(params[1]))),

  route("GET", "/api/settings", ({ engine, address }) => settings(engine.ctx, address)),
  route("PATCH", "/api/settings/rules", ({ engine, body }) => changeRules(engine, body as never)),
  route("GET", "/api/telemetry", ({ engine, query }) => {
    const { limit, cursor } = page(query);
    return { ...engine.ctx.telemetry.list(limit, cursor), state: engine.ctx.telemetry.state() };
  }),
  route("PUT", "/api/telemetry", ({ engine, body }) => switchTelemetry(engine, body.on)),
  route("POST", "/api/telemetry/seen", ({ engine, body }) => seen(engine, body)),
];
