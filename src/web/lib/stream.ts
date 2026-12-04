/**
 * What the pages do with the one stream of changes. The engine says which
 * topics changed, and each part of a page that shows one of them reads it
 * again. Nothing here asks on a timer.
 */

/** True when something a reader shows is among what changed. */
export function touches(shows: readonly string[], changed: readonly string[]): boolean {
  return shows.some((topic) => changed.includes(topic));
}

type Reader = { shows: readonly string[]; read: () => void };

/** The readers of a page, each with the topics it shows. */
export class Readers {
  readonly #readers = new Set<Reader>();

  /** Adds a reader. Returns how to take it away. */
  add(shows: readonly string[], read: () => void): () => void {
    const reader: Reader = { shows, read };
    this.#readers.add(reader);
    return () => void this.#readers.delete(reader);
  }

  /** Something changed: every reader that shows it reads again, once. Returns how many did. */
  changed(topics: readonly string[]): number {
    let read = 0;
    for (const reader of [...this.#readers]) {
      if (!touches(reader.shows, topics)) continue;
      reader.read();
      read += 1;
    }
    return read;
  }

  /** The stream came back after it was lost: what happened meanwhile is not known, so everyone reads again. */
  all(): number {
    for (const reader of [...this.#readers]) reader.read();
    return this.#readers.size;
  }

  get size(): number {
    return this.#readers.size;
  }
}

/** How the stream is doing. */
export interface Link {
  /** `starting` until the first hello, `open` while changes arrive, `lost` when the stream broke. */
  state: "starting" | "open" | "lost";
  /** How many times in a row the stream broke. */
  breaks: number;
}

export type LinkEvent = { type: "hello" } | { type: "broke" };

export const FIRST_LINK: Link = { state: "starting", breaks: 0 };

/**
 * The stream's state after an event, and whether everything should be read
 * again: only when the stream comes back after it was lost.
 */
export function linkAfter(link: Link, event: LinkEvent): { link: Link; readAll: boolean } {
  if (event.type === "hello") return { link: { state: "open", breaks: 0 }, readAll: link.state === "lost" };
  return { link: { state: "lost", breaks: link.breaks + 1 }, readAll: false };
}

/** Whether to say on the page that Genba is not answering: one break is a blink, two is worth a sentence. */
export function linkIsDown(link: Link): boolean {
  return link.state === "lost" && link.breaks >= 2;
}

/**
 * Keeps only the newest answer. Each read takes a number; an answer is
 * shown only when no later read has answered already.
 */
export class Latest {
  #asked = 0;
  #shown = 0;

  /** Call when a read starts. */
  ask(): number {
    this.#asked += 1;
    return this.#asked;
  }

  /** Call when a read answers: true when the answer should be shown. */
  takes(ticket: number): boolean {
    if (ticket < this.#shown) return false;
    this.#shown = ticket;
    return true;
  }
}
