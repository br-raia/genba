/**
 * A line drafted from a sentence: the numbers and names the page, the
 * command and the engine share. `docs/sentence.md` says the same in words.
 */
import type { DraftPart, ShapeId } from "./api.js";

/** The longest sentence Genba takes, in characters. */
export const DRAFT_LONGEST = 500;

/** Sensei stops a draft at this much, in dollars. It is sent with the run. */
export const DRAFT_AT_MOST_USD = 0.25;

/** The name a line of each starting shape gets until the person gives another. */
export const LINE_NAMES: Record<ShapeId, string> = {
  "fix-it": "Issues to pull requests",
  "reproduce-first": "Bugs reproduced first",
  "only-sort": "Issues sorted",
};

/** The parts of a drafted line, in the order they are shown, each with its word. */
export const DRAFT_PARTS: readonly { id: DraftPart; word: string }[] = [
  { id: "repo", word: "Repository" },
  { id: "starts", word: "Starts" },
  { id: "does", word: "Does" },
  { id: "asks", word: "Asks" },
  { id: "may", word: "May" },
  { id: "limits", word: "Limits" },
];

/** What a drafted line says of itself, for the page and the command alike. */
export const DRAFTED_SAYS = {
  plain: "Nothing is saved yet. Try the line, or change any part.",
  noted: "Nothing is saved yet. Look at what is marked before you try it.",
  no_repo: "The draft has no repository yet. Pick one, then try the line.",
} as const;

/** What the page says over a drafted line once a line was made from it. */
export const draftSaved = (name: string): string => `Saved as the line ${name}. It is not on yet.`;
