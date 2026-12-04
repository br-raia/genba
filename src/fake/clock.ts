/**
 * The fake Sensei's clock. Nothing in the fake waits on real time: work is
 * a list of things to do at a moment, and the clock is moved to that moment.
 * A test moves it by hand. The demo moves it to the real time on each call.
 */
interface Timer {
  at: number;
  order: number;
  run: () => void;
}

export class Clock {
  now: number;
  #timers: Timer[] = [];
  #order = 0;

  constructor(start: number) {
    this.now = start;
  }

  iso(): string {
    return new Date(this.now).toISOString();
  }

  /** Does `run` once the clock has moved `ms` further. */
  later(ms: number, run: () => void): void {
    const timer = { at: this.now + ms, order: this.#order++, run };
    let low = 0;
    let high = this.#timers.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      const other = this.#timers[middle];
      if (other.at < timer.at || (other.at === timer.at && other.order < timer.order)) low = middle + 1;
      else high = middle;
    }
    this.#timers.splice(low, 0, timer);
  }

  /** Moves the clock, doing everything that was due on the way, in order. */
  advanceTo(time: number): void {
    while (this.#timers.length > 0 && this.#timers[0].at <= time) {
      const timer = this.#timers.shift() as Timer;
      this.now = Math.max(this.now, timer.at);
      timer.run();
    }
    this.now = Math.max(this.now, time);
  }

  advance(ms: number): void {
    this.advanceTo(this.now + ms);
  }
}
