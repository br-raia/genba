/**
 * What the Start page works out about a line drafted from a sentence. None
 * of it draws: the page puts these on the screen.
 */
import type { DraftLine, DraftPart, FloorStation, NewLineRequest, Shape, SourceView } from "../../shared/api.js";
import { DRAFTED_SAYS, draftSaved } from "../../shared/draft.js";
import type { Limits } from "../../shared/lines.js";

/** What a draft says beyond what the steps of Start hold: who is asked, what the line may do, and its limits. */
export interface DraftExtra {
  draft: string;
  asks: string | null;
  level: "proposes" | "asks" | null;
  limits: Limits;
}

const REPO = /^[\w.-]+\/[\w.-]+$/;

/**
 * Where a drafted line's repository goes in step one. The draft names only
 * repositories this Genba has; one the list no longer holds counts as none,
 * and then none is picked until the person picks one.
 */
export function repoOfDraft(line: DraftLine, sources: readonly SourceView[] | null): { source: string | null; typed: string; unpicked: boolean } {
  if (sources === null) return { source: null, typed: line.repo ?? "", unpicked: false };
  const named = line.repo === null ? undefined : sources.find((one) => one.where === line.repo && one.can.start);
  return { source: named?.id ?? null, typed: "", unpicked: !named };
}

/** The stations of the drafted line, as the floor draws them. The one where a person is asked says who, when the line names someone. */
export function draftStations(shape: Shape, asked: string | null): FloorStation[] {
  return shape.stations.map((station, at) => ({
    id: `s${at}`,
    name: station.name,
    kind: station.kind,
    lamp: station.kind === "person" && asked ? "asks" : "idle",
    on: 0,
    items: [],
    waits_for: station.kind === "person" ? asked : null,
  }));
}

/** The marks and notes a draft still shows. A part the person changed is theirs: it has neither. */
export function marksLeft(line: DraftLine, touched: ReadonlySet<DraftPart>): { marked: Set<DraftPart>; notes: DraftLine["notes"] } {
  return { marked: new Set(line.filled.filter((part) => !touched.has(part))), notes: line.notes.filter((note) => !touched.has(note.part)) };
}

/** A shape picked after a draft: it starts with its own limits, and only a shape that changes a repository has a level. */
export function extraForShape(extra: DraftExtra, next: Shape): DraftExtra {
  const changes = next.stations.some((station) => station.kind === "repo");
  return { ...extra, limits: next.limits, level: changes ? (extra.level ?? "proposes") : null };
}

/**
 * A limit as typed. Null when it is no number, below the least, or above
 * what a new line of this shape starts with: the field then keeps the limit
 * it had. `whole` is for a count.
 */
export function limitTyped(typed: string, least: number, most: number | null, whole = false): number | null {
  if (!/^\s*\d+(?:\.\d+)?\s*$/.test(typed)) return null;
  const read = Number(typed);
  if (!Number.isFinite(read) || read < least || (most !== null && read > most)) return null;
  if (whole && !Number.isInteger(read)) return null;
  return whole ? read : Math.round(read * 100) / 100;
}

/** What the request that makes the line holds when the line came from a draft, as the person left it. */
export function requestOfDraft(extra: DraftExtra | null): Pick<NewLineRequest, "limits" | "level" | "asks" | "draft"> {
  if (!extra) return {};
  return { limits: extra.limits, ...(extra.level ? { level: extra.level } : {}), ...(extra.asks ? { asks: extra.asks } : {}), draft: extra.draft };
}

/** True when the draft has a repository a line can be made on. */
export function draftHasRepo(sources: readonly SourceView[] | null, source: SourceView | null, typed: string): boolean {
  return sources === null ? REPO.test(typed.trim()) : source !== null;
}

/** The one sentence over a drafted line, and whether something on it wants a look. `saved` is the name of the line made from it. */
export function draftedSays(hasRepo: boolean, notes: number, saved: string | null = null): { sentence: string; look: boolean } {
  // Once a line is made, "nothing is saved yet" would not be true.
  if (saved !== null) return { sentence: draftSaved(saved), look: false };
  if (!hasRepo) return { sentence: DRAFTED_SAYS.no_repo, look: true };
  return notes > 0 ? { sentence: DRAFTED_SAYS.noted, look: true } : { sentence: DRAFTED_SAYS.plain, look: false };
}
