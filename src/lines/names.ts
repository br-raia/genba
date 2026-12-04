/**
 * The names Genba gives things on Sensei. They are made from the line's id
 * (its file name), so they stay the same when a line's shown name changes,
 * and they keep to Sensei's rules for names.
 *
 *   the line      genba-<line>
 *   a station     genba-<line>--<station>
 *
 * A line's id never holds `--`, so the two cannot be mistaken for each other.
 */

/** A line's id: small letters, digits and single dashes, at most 31 long. */
export const LINE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const LINE_ID_MAX = 31;

/** A station's id is a step id on Sensei: a small letter, then letters, digits and `_`. */
export const STATION_ID = /^[a-z][a-z0-9_]{0,23}$/;

/** Words Sensei's expressions use, so a step cannot be called one of them. */
const RESERVED = new Set(["input", "item", "output", "true", "false", "null", "and", "or", "not"]);

export const PREFIX = "genba-";

export function isLineId(id: string): boolean {
  return id.length <= LINE_ID_MAX && LINE_ID.test(id);
}

export function isStationId(id: string): boolean {
  return STATION_ID.test(id) && !RESERVED.has(id);
}

/** `Read it` becomes `read_it`. The result may still not be a station id: check it. */
export function stationIdFrom(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** `Issues to pull requests` becomes `issues-to-pull-requests`, cut to what a line's id may be. */
export function lineIdFrom(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, LINE_ID_MAX)
    .replace(/-+$/g, "");
}

export function lineAgent(line: string): string {
  return `${PREFIX}${line}`;
}

export function stationAgent(line: string, station: string): string {
  return `${PREFIX}${line}--${station}`;
}

/** The line a saved agent's name is the whole of, or null: a station's agent, or not Genba's. */
export function lineOfAgent(agent: string | null | undefined): string | null {
  if (!agent || !agent.startsWith(PREFIX) || agent.includes("--")) return null;
  const line = agent.slice(PREFIX.length);
  return isLineId(line) ? line : null;
}
