/**
 * Keeps Genba to a few requests a second in total, whatever asks for them.
 * A token bucket: `burst` requests may go at once, then `perSecond`.
 */
export interface LimiterOptions {
  perSecond: number;
  burst: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export class Limiter {
  readonly #perSecond: number;
  readonly #burst: number;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  #tokens: number;
  #filledAt: number;
  /** Callers wait their turn in order, so a write is not starved by reads. */
  #turn: Promise<void> = Promise.resolve();

  constructor(options: LimiterOptions) {
    this.#perSecond = options.perSecond;
    this.#burst = options.burst;
    this.#now = options.now ?? Date.now;
    this.#sleep = options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    this.#tokens = options.burst;
    this.#filledAt = this.#now();
  }

  /** Resolves when one more request may go. */
  take(): Promise<void> {
    const mine = this.#turn.then(() => this.#takeNow());
    this.#turn = mine.catch(() => undefined);
    return mine;
  }

  async #takeNow(): Promise<void> {
    for (;;) {
      const now = this.#now();
      this.#tokens = Math.min(this.#burst, this.#tokens + ((now - this.#filledAt) / 1000) * this.#perSecond);
      this.#filledAt = now;
      if (this.#tokens >= 1) {
        this.#tokens -= 1;
        return;
      }
      await this.#sleep(Math.ceil(((1 - this.#tokens) / this.#perSecond) * 1000));
    }
  }
}
