/**
 * How often something may be asked for in a minute: by one address, and by
 * everyone together. It counts in memory and holds a bounded number of
 * addresses, so it cannot be made to grow.
 */

const MINUTE = 60_000;
const ADDRESSES_MOST = 5000;

export class RateLimit {
  readonly #each: number;
  readonly #all: number;
  readonly #now: () => number;
  #window = 0;
  #total = 0;
  #counts = new Map<string, number>();

  constructor(each: number, all: number, now: () => number = Date.now) {
    this.#each = each;
    this.#all = all;
    this.#now = now;
  }

  /** Counts one more for an address. False: that is one too many for this minute. */
  take(address: string): boolean {
    const window = Math.floor(this.#now() / MINUTE);
    // A new minute, or a clock that was put back: counting starts again.
    if (window !== this.#window) {
      this.#window = window;
      this.#total = 0;
      this.#counts = new Map();
    }
    if (this.#total >= this.#all) return false;
    // With more addresses than it holds, the ones it cannot count share one place.
    const key = this.#counts.has(address) || this.#counts.size < ADDRESSES_MOST ? address : "";
    const count = this.#counts.get(key) ?? 0;
    if (count >= this.#each) return false;
    this.#counts.set(key, count + 1);
    this.#total += 1;
    return true;
  }

  get size(): number {
    return this.#counts.size;
  }
}
