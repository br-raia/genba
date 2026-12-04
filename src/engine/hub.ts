/**
 * Tells the pages what changed, so each reads again only what it shows.
 * Changes that come close together go out as one message.
 */
import type { StreamEvent, Topic } from "../shared/api.js";

type Listener = (event: StreamEvent) => void;

export class Hub {
  readonly #listeners = new Set<Listener>();
  #topics = new Set<Topic>();
  #timer: NodeJS.Timeout | undefined;

  /** How many pages are listening. Genba asks Sensei more often while one is. */
  get listening(): number {
    return this.#listeners.size;
  }

  listen(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  changed(...topics: Topic[]): void {
    for (const topic of topics) this.#topics.add(topic);
    if (this.#timer || this.#topics.size === 0) return;
    this.#timer = setTimeout(() => this.#send(), 80);
    this.#timer.unref();
  }

  #send(): void {
    this.#timer = undefined;
    const event: StreamEvent = { type: "change", topics: [...this.#topics].sort(), at: new Date().toISOString() };
    this.#topics = new Set();
    for (const listener of this.#listeners) listener(event);
  }

  close(): void {
    clearTimeout(this.#timer);
    this.#listeners.clear();
  }
}
