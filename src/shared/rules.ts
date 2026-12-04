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

/** What a line may do by itself, lowest first. Merging is not a level. */
export const LEVELS = ["proposes", "asks", "draft", "opens"] as const;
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
    on_sensei: "Each item runs as a try.",
  },
  asks: {
    id: "asks",
    name: "Asks before it pushes",
    sentence: "A person looks at each change before anything is pushed.",
    on_sensei: "The station that changes the repository waits for a yes before it pushes.",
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

/** The rule of an offer, as a page says it. */
export function offerRule(after: number): string {
  return `Offered after ${after} items in a row came out without a correction.`;
}

/** The rule of a stop, as a page says it. */
export const STOP_RULE =
  "A line stops itself when the same station fails for the same reason three items in a row. Genba applies this only while it is open. Sensei's own limits hold always.";
