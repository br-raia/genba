/**
 * A line that stops itself. The watcher asks about a line whose item just
 * failed. The rule is in `floor/stops.ts`. Here it is acted on: the pause
 * goes to Sensei first, and only a pause Sensei took is written down.
 */
import type { Engine } from "../engine/engine.js";
import { pausedOf } from "../floor/lines.js";
import { rowOf, stopRecord } from "../floor/stops.js";
import { SenseiProblem } from "../sensei/errors.js";
import { askedFor } from "../team/asks.js";
import { pauseOnSensei } from "./lines.js";

/**
 * Stops a line whose newest three items failed the same way. Answers the
 * items whose failed step must be read before that can be said. Throws
 * when Sensei did not take the pause: nothing is written then, and the
 * watcher asks again on its next round.
 */
export function judgeLine(engine: Engine, id: string): Promise<{ unread: string[] }> {
  const { ctx } = engine;
  const nothing = { unread: [] };
  // One thing is done to a line at a time, so a person who resumes it now is either before this or after it.
  return ctx.turn(id, async () => {
    const line = ctx.line(id);
    if (!line || !line.record.pushed || !line.record.on) return nothing;
    // A line that is paused already, by anyone, starts nothing: there is no fourth item to save.
    if (pausedOf(ctx, line)) return nothing;
    const row = rowOf(ctx.store.recent(id), line.record.failures_after ?? "", line.record.stops?.at(-1));
    if (!row.stop) return { unread: row.unread };

    // What starts the line is gone from Sensei: nothing more starts, so there is nothing to pause. The line says it changed there.
    const { rule, schedule } = ctx.starts(line);
    const gone = (ctx.lists.rules && line.record.pushed.rule_id && !rule) || (ctx.lists.schedules && line.record.pushed.schedule_id && !schedule);
    if (gone) return nothing;
    let keptOn: "sensei" | "genba";
    try {
      keptOn = await pauseOnSensei(engine, line);
    } catch (thrown) {
      // Gone since Genba last read the lists.
      if (thrown instanceof SenseiProblem && thrown.status === 404) {
        await engine.watcher.refreshLists();
        return nothing;
      }
      throw thrown;
    }
    const now = ctx.now().toISOString();
    const stop = stopRecord(row, line.stations, now);
    // A line that stops itself names the person its file says is asked, so it is theirs to look at first.
    const named = askedFor(ctx, line, stop.station);
    if (named) stop.asks = named.person;
    const ids = new Set(stop.items.map((item) => item.id));
    const saved = ctx.data.changeLine(id, (kept) => {
      // Another Genba on this folder may have stopped the line for these items a moment ago.
      if (kept.stops?.at(-1)?.items.some((item) => ids.has(item.id))) return null;
      return { paused: { by: "itself", at: now, why: stop.why }, stops: [...(kept.stops ?? []), stop] };
    });
    if (!saved) return nothing;
    ctx.data.note(id, "paused", `The line stopped itself: ${stop.why}`, now);
    const about = { line: id, rule_id: line.record.pushed.rule_id };
    ctx.telemetry.record("line.paused", about, { by: "itself", kept_on: keptOn });
    ctx.telemetry.record(
      "line.stopped_itself",
      { ...about, station: stop.station },
      { kind: stop.kind, code: stop.code, reason: stop.reason, count: stop.count, late: stop.late, kept_on: keptOn },
    );
    await engine.watcher.refreshLists();
    ctx.hub.changed("floor", "needs_you", "settings", `line:${id}`);
    return nothing;
  });
}
