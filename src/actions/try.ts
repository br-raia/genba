/**
 * Trying a line on real items before it is on. Each tried item is a dry
 * run on Sensei: the stations do their work, and nothing is pushed, opened
 * or written on the issue. The estimate comes first, and is a ceiling.
 */
import { randomUUID } from "node:crypto";
import type { TryEstimate, TryRequest, TryStarted, TryView } from "../shared/api.js";
import type { KnownLine } from "../engine/context.js";
import type { Engine } from "../engine/engine.js";
import { count, money } from "../floor/lines.js";
import { tryView } from "../floor/pages.js";
import { isLive } from "../floor/store.js";
import type { Pushed } from "../data/state.js";
import { baseOf, type Compiled } from "../lines/compile.js";
import { look } from "../lines/plan.js";
import { SHAPES } from "../lines/shapes.js";
import { notFound, Refusal } from "../refusal.js";
import { toProblem } from "../sensei/errors.js";
import { issueInput } from "./items.js";
import { freshPeople, mustLine, sendLine } from "./lines.js";

/** Sensei's own limit for an item when a line sets none. */
const SENSEI_ITEM_USD = 5;

/** What trying `items` items costs at most, when Sensei stops each at `each` dollars. */
function ceiling(items: number, each: number, about: number | null): TryEstimate {
  const atMost = Math.round(items * each * 100) / 100;
  return {
    items,
    at_most_usd: atMost,
    about_usd: about,
    sentence:
      `At most ${money(atMost)} for ${count(items, "issue")}: Sensei stops each at ${money(each)}.` +
      (about !== null ? ` Going by this line's last issues, about ${money(about)}.` : ""),
  };
}

function estimate(engine: Engine, line: KnownLine, items: number): TryEstimate {
  const before = engine.ctx.store.recent(line.id).filter((item) => item.cost_usd > 0);
  // With fewer than three finished items there is nothing honest to go by.
  const about = before.length >= 3 ? Math.round((before.reduce((sum, item) => sum + item.cost_usd, 0) / before.length) * items * 100) / 100 : null;
  return ceiling(items, line.line?.limits.an_item ?? SENSEI_ITEM_USD, about);
}

/** What a try would cost at most on a line made from a starting shape, before the line is made. */
export function shapeEstimate(shape: string, items: unknown): TryEstimate {
  const found = SHAPES.find((one) => one.id === shape);
  if (!found) throw notFound("a starting shape of that name");
  if (typeof items !== "number" || !Number.isInteger(items) || items < 1 || items > 5) {
    throw new Refusal("bad_items", "Pick 1 to 5 issues to try the line on.");
  }
  return ceiling(items, found.limits.an_item ?? SENSEI_ITEM_USD, null);
}

/** Why a line that is on cannot be tried: what Sensei has of it is not what would be saved now. */
function changed(pushed: Pushed | null | undefined, compiled: Compiled): Refusal {
  const asksOnly = pushed !== null && pushed !== undefined && baseOf(compiled) === baseOf(pushed);
  return new Refusal("line_changed", asksOnly ? "Sensei does not have who this line asks as it is now. Turn it on again or turn it off, then try it." : "The file changed since the line was turned on. Turn it on again or turn it off, then try it.", 409);
}

/** Why a line that Sensei has from another Genba is not tried from here. */
export const TRY_ELSEWHERE = "Sensei already has a line of this name, which this Genba did not send. A try would change its steps there. Take the line over first.";
/** The other way out, where lines are made here: a line made here never shares a name on Sensei with one that is there. */
export const TRY_ELSEWHERE_OR = `${TRY_ELSEWHERE} Or remove it here and make a new one, which Sensei keeps apart from that one.`;

export async function tryLine(engine: Engine, id: string, request: TryRequest): Promise<TryStarted> {
  const { ctx } = engine;
  const client = ctx.must();
  const line = mustLine(engine, id);
  if (!line.compiled || !line.line) throw new Refusal("line_has_problems", "The line's file has problems. Fix them, then try it.", 422, line.problems);
  if (!line.compiled.takes_issue) {
    throw new Refusal("nothing_to_try_on", "This line starts on a schedule and takes no issue, so there is no issue to try it on.", 409);
  }
  const items = Array.isArray(request?.items) ? [...new Set(request.items)] : [];
  if (items.length < 1 || items.length > 5 || !items.every((one) => Number.isInteger(one) && one > 0)) {
    throw new Refusal("bad_items", "Pick 1 to 5 issues to try the line on.");
  }
  const cost = estimate(engine, line, items.length);
  if (request.estimate_only === true) return { estimate: cost, try_id: null, sentence: cost.sentence };

  // A try saves the stations on Sensei. On a line that is on, that would change what the line does.
  if (line.record.on && line.record.pushed?.digest !== line.compiled.digest) throw changed(line.record.pushed, line.compiled);
  if (ctx.have.step_policy === null) await engine.abilities();
  // The stations are saved with the people the line names as they are now. A try itself asks none of them:
  // it pushes nothing, so no change of it waits for anyone.
  await freshPeople(engine, id);
  const compiled = mustLine(engine, id).compiled ?? line.compiled;
  if (line.record.on && line.record.pushed?.digest !== compiled.digest) throw changed(line.record.pushed, compiled);
  const now = ctx.now().toISOString();
  const sensei = await look(client, compiled, ctx.have);
  // A try saves the stations on Sensei under the line's name. A line of that name which this Genba did not send
  // may be on and working there: a try would change what it does. Asked of Sensei now, not of the last round.
  if (!line.record.pushed && sensei.agents.get(compiled.parent)) throw new Refusal("line_elsewhere", ctx.repo ? TRY_ELSEWHERE : TRY_ELSEWHERE_OR, 409);
  const saved = await sendLine(engine, id, compiled, sensei, now, false);
  if (!line.record.on) ctx.data.setLine(id, { pushed: saved, on: false });
  // The stations are on Sensei now. Read the lists again, or the line would look as if part of it were gone.
  await engine.watcher.refreshLists();

  const runs: Record<string, string> = {};
  let stoppedBy: string | null = null;
  for (const number of items) {
    try {
      const { input } = await issueInput(engine, line, number);
      const budget = line.line.limits.an_item !== null ? { usd: line.line.limits.an_item } : undefined;
      const run = await client.start({ agent: compiled.parent, input, budget, policy: { dry_run: true } });
      runs[String(number)] = run.id;
      engine.watcher.take(run);
    } catch (thrown) {
      stoppedBy = thrown instanceof Refusal ? thrown.message : toProblem(thrown, "").message;
      break;
    }
  }
  const started = Object.keys(runs).length;
  if (started === 0) throw new Refusal("try_not_started", stoppedBy ?? "Sensei did not start the try.", 409);
  const record = { id: randomUUID(), line: id, at: now, runs, estimate: cost, told: false };
  ctx.data.saveTry(record);
  ctx.telemetry.record("line.tried", { line: id }, { phase: "started", items: started });
  ctx.hub.changed("floor", `line:${id}`, `try:${record.id}`);
  engine.watcher.soon();
  return {
    estimate: cost,
    try_id: record.id,
    sentence:
      started === items.length
        ? `The line is trying ${count(started, "issue")}. Nothing will be opened.`
        : `The line is trying ${started} of ${items.length} issues. The rest did not start: ${stoppedBy}`,
  };
}

/**
 * A try as its page shows it, whole the first time. What each step of an
 * ended issue said is kept for the newest few issues only, and not across
 * a restart of Genba. An ended issue whose steps Genba does not hold is
 * read from Sensei before the page is answered, so its card says what was
 * made and how it was checked, and not only that it ended. A try has five
 * issues at most. When Sensei cannot be read, the page says what is known.
 */
export async function tryWhole(engine: Engine, id: string): Promise<TryView> {
  const record = engine.ctx.data.try(id);
  for (const run of Object.values(record?.runs ?? {})) {
    const item = engine.ctx.store.get(run);
    if (item && !isLive(item) && !item.detail) await engine.watcher.read(run).catch(() => undefined);
  }
  return tryState(engine, id);
}

/** A try as its page shows it. The first time it is seen finished, that is recorded once. */
export function tryState(engine: Engine, id: string): TryView {
  const { ctx } = engine;
  const record = ctx.data.try(id);
  const view = record ? tryView(ctx, record) : null;
  if (!record || !view) throw notFound("a try of that id");
  if (view.done && !record.told) {
    const tally = (result: string): number => view.items.filter((item) => item.result === result).length;
    ctx.data.saveTry({ ...record, told: true });
    ctx.telemetry.record(
      "line.tried",
      { line: record.line },
      { phase: "finished", items: view.items.length, would_open: tally("would_open"), stopped: tally("stopped"), failed: tally("failed"), usd: view.cost_usd, seconds: view.seconds },
    );
  }
  return view;
}
