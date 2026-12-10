/**
 * The rules Genba goes by when it stops a line or offers it more, with
 * their numbers. They are here and nowhere else, so a page can say them and
 * a person can find them. `docs/stage-3.md` says the same in words.
 */

/** A line stops itself when the same station fails for the same reason this many items in a row. */
export const STOP_AFTER = 3;

/** The next level is offered after this many items in a row came out without a correction. Settings can change it. */
export const OFFER_AFTER = 20;
export const OFFER_AFTER_LEAST = 5;
export const OFFER_AFTER_MOST = 50;

/** How many of a line's last finished items Genba keeps in view. An offer is counted from these. */
export const RECENT_ITEMS = 60;

/** How many stops and how many level changes of a line are kept. */
export const STOPS_KEPT = 20;
export const LEVELS_KEPT = 50;
/** How many of a line's changes that were reverted are kept, so each is counted once. */
export const REVERTS_KEPT = 200;

/**
 * What a line may do, lowest first. On the last step the line still only
 * opens the pull request: what is added is that its merge is offered to a
 * person in Needs you. A line never merges by itself.
 */
export const LEVELS = ["proposes", "asks", "draft", "opens", "merge"] as const;
export type Level = (typeof LEVELS)[number];

export interface LevelWords {
  id: Level;
  /** Short, for a step of the ladder. */
  name: string;
  /** One sentence: what the line does at this level. */
  sentence: string;
  /** The same, as an action after "this line": for a list in a terminal. */
  on_sensei: string;
}

export const LEVEL_WORDS: Record<Level, LevelWords> = {
  proposes: {
    id: "proposes",
    name: "Only proposes",
    sentence: "It makes the change and shows it. Nothing is pushed or opened.",
    on_sensei: "Each issue runs as a try.",
  },
  asks: {
    id: "asks",
    name: "Asks before it pushes",
    sentence: "A person looks at each change before anything is pushed. The pull request then opens ready for review.",
    on_sensei: "The step that changes the repository waits for a yes before it pushes, and its pull request opens ready for review.",
  },
  draft: {
    id: "draft",
    name: "Opens a draft pull request",
    sentence: "It pushes the change and opens a draft pull request. A person takes it from there.",
    on_sensei: "The pull request opens as a draft, and nobody is asked first.",
  },
  opens: {
    id: "opens",
    name: "Opens a pull request",
    sentence: "It pushes the change and opens a pull request that is ready for review.",
    on_sensei: "The pull request opens ready for review, and nobody is asked first.",
  },
  merge: {
    id: "merge",
    name: "Offers the merge",
    sentence: "It opens the pull request, and the merge is offered in Needs you. GitHub merges it once a person allows it and its checks pass. The line never merges by itself.",
    on_sensei: "Nothing changes on Sensei: the pull request opens as before, and Genba offers its merge to a person.",
  },
};

export const isLevel = (value: unknown): value is Level => typeof value === "string" && (LEVELS as readonly string[]).includes(value);

/** The level above, or null at the top. */
export function levelAbove(level: Level): Level | null {
  return LEVELS[LEVELS.indexOf(level) + 1] ?? null;
}

/** Above zero when `a` lets the line do more than `b`. */
export function compareLevels(a: Level, b: Level): number {
  return LEVELS.indexOf(a) - LEVELS.indexOf(b);
}

/** The rule of an offer, as a page says it. The last step is earned by what people merged. */
export function offerRule(after: number, to?: Level | null): string {
  if (to === "merge") return `Offered after ${after} pull requests in a row were merged by a person, with none reverted.`;
  return `Offered after ${after} issues in a row finished without a correction.`;
}

/** What a revert does to a line, as a page says it. */
export const REVERT_RULE =
  "When a change this line made is reverted, the line goes back to opening pull requests, and its merges are no longer offered. Genba applies this when it is open and reads Sensei.";

/** The rule of a stop, as a page says it. */
export const STOP_RULE =
  "A line stops itself when the same step fails for the same reason on three issues in a row. Genba applies this only while it is open. Sensei's own limits hold always.";
