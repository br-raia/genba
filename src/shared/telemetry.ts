/**
 * The usage events Genba records. `docs/telemetry.md` says the same in words:
 * keep the two together.
 */

export const EVENT_KINDS = [
  "genba.started",
  "line.created",
  "line.changed",
  "line.turned_on",
  "line.turned_off",
  "line.paused",
  "line.resumed",
  "line.stopped_itself",
  "level.offered",
  "level.accepted",
  "level.declined",
  "level.lowered",
  "level.raised",
  "level.merge_set",
  "level.lowered_by_revert",
  "merge.allowed",
  "merge.taken_back",
  "merge.merged",
  "merge.refused",
  "merge.lapsed",
  "revert.asked",
  "revert.seen",
  "command.used",
  "line.tried",
  "line.drafted",
  "item.sent",
  "item.answered",
  "item.asked",
  "item.said",
  "item.cancelled",
  "item.outcome",
  "stop_all",
  "limit.changed",
  "shape.picked",
  "page.viewed",
  "error.shown",
  "team.signed_in",
  "team.signed_out",
  "team.sign_in_refused",
  "team.level_lowered",
  "team.refused",
  "lines.read",
  "line.asked",
] as const;

export type EventKind = (typeof EVENT_KINDS)[number];

/** The pages a `page.viewed` event may name. */
export const PAGES = ["floor", "station", "item", "start", "try", "needs_you", "numbers", "sources", "settings", "team", "work", "lines"] as const;
export type PageName = (typeof PAGES)[number];

/** What `data` may hold: numbers, yes or no, and short words from Genba's own lists. Never free text. */
export type EventData = Record<string, number | boolean | string | null>;

export interface TelemetryEvent {
  id: string;
  at: string;
  kind: EventKind;
  /** The line's id: the name of its file. */
  line: string | null;
  rule_id: string | null;
  run_id: string | null;
  /** The station's id. */
  station: string | null;
  data: EventData;
}
