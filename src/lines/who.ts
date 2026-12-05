/**
 * Who Sensei is told to ask at each step of a line. A line's file names a
 * person with `asks:`, on the line or on a station. Where Sensei can ask a
 * person by itself, that person's id goes on the step that can wait, and
 * Sensei asks them when it does: also while no Genba is open.
 *
 * The person is found the way Genba finds them when it asks itself
 * (`team/asks.ts`), so the two never name different people: the station's
 * own name comes first, and one that is nobody's means nobody is asked.
 */
import type { Context } from "../engine/context.js";
import type { Line } from "../shared/lines.js";
import { resolveAsk } from "../team/asks.js";

/**
 * The steps of a line that can wait for a person: the stations that change
 * the repository. Each waits at the person station right after it when
 * there is one, else at itself.
 */
export function waitsAt(line: Line): { step: string; station: string }[] {
  return line.stations.flatMap((station, index) => {
    if (station.kind !== "agent" || !station.changes_repo) return [];
    const next = line.stations[index + 1];
    return [{ step: station.id, station: next?.kind === "person" ? next.id : station.id }];
  });
}

/** By the step's id, the id of the person Sensei asks when that step waits. A step that asks nobody is not in it. */
export function stepAsks(ctx: Context, line: Line): Record<string, string> {
  const asks = (line.asks ?? []).map((ask) => resolveAsk(ctx, ask));
  const whole = asks.find((ask) => ask.station === null);
  const out: Record<string, string> = {};
  for (const { step, station } of waitsAt(line)) {
    const own = asks.find((ask) => ask.station === station);
    const person = own ? own.person : (whole?.person ?? null);
    if (person) out[step] = person.toLowerCase();
  }
  return out;
}
