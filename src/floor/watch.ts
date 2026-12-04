/**
 * Keeps the floor up to date by asking Sensei, modestly.
 *
 * One round asks for the newest runs of the account once, and reads only
 * the runs that changed since the round before. Around that it reads a
 * bounded number of other things: the stations of a few items, one line's
 * older items, the rules, and now and then the account and the other lists. With a page open a round comes every few seconds,
 * with none open once a minute, sooner while a line's older items are still
 * to be read, and when Sensei cannot be reached each wait is twice the last. The client lets through a few calls a second at most.
 */
import type { Context, KnownLine } from "../engine/context.js";
import { lineOfAgent } from "../lines/names.js";
import { fateFrom } from "../sensei/abilities.js";
import { toProblem } from "../sensei/errors.js";
import type { Run, RunEvent } from "../sensei/types.js";
import { detail } from "./read.js";
import { isLive, type Item } from "./store.js";

export interface WatchOptions {
  /** The wait between rounds while a page is open. */
  fast_ms?: number;
  /** The wait between rounds while none is. */
  slow_ms?: number;
  /** The longest wait while Sensei cannot be reached. */
  longest_ms?: number;
  /** How many items' stations one round reads at most. */
  details?: number;
  /** Called with a line that failed the same way three times. */
  onSameFailure?: (line: KnownLine, why: string) => Promise<void>;
}

/** What Genba keeps of a station run's events: the waits, and what it last said it does. */
interface Track {
  after: number;
  kept: RunEvent[];
}

const MOST_TRACKS = 400;

/** The wait between rounds while a line's older items are still to be read. */
const CATCH_UP_MS = 500;

/** How many finished items a round reads the stations of, when nothing else is asked for, and how far back. */
const OLDER_A_ROUND = 2;
const OLDER_FOR_MS = 7 * 24 * 3600 * 1000;

/** How long a pause made here is trusted over a list read from Sensei. */
const SETTLE_MS = 10_000;

export class Watcher {
  readonly #ctx: Context;
  readonly #options: Required<Omit<WatchOptions, "onSameFailure">> & Pick<WatchOptions, "onSameFailure">;
  #timer: NodeJS.Timeout | undefined;
  #running = false;
  #stopped = true;
  #round = 0;
  #failures = 0;
  /** Items whose stations should be read, in the order they were asked for. */
  #wanted = new Set<string>();
  #backfilled = new Set<string>();
  /** Lines whose last items should be looked at for the same failure three times. */
  #toJudge = new Set<string>();
  /** The round each live item was last read in. */
  #readIn = new Map<string, number>();
  #tracks = new Map<string, Track>();
  #topics = new Set<string>();
  /** Finished items asked for once to fill a station's numbers. Each is asked for once, whether or not it could be read. */
  #askedOnce = new Set<string>();

  constructor(ctx: Context, options: WatchOptions = {}) {
    this.#ctx = ctx;
    this.#options = {
      fast_ms: options.fast_ms ?? 3000,
      slow_ms: options.slow_ms ?? 60_000,
      longest_ms: options.longest_ms ?? 300_000,
      details: options.details ?? 4,
      onSameFailure: options.onSameFailure,
    };
  }

  start(): void {
    this.#stopped = false;
    this.#plan(0);
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
  }

  /** Asks for a round soon: something was just done, and the floor should show it. */
  soon(): void {
    if (!this.#stopped) this.#plan(150);
  }

  /** The wait before the next round. */
  wait(): number {
    if (this.#failures > 0) return Math.min(this.#options.longest_ms, this.#options.fast_ms * 2 ** this.#failures);
    // Until each line's older items are read the numbers are short, so those rounds come quickly.
    const catchingUp = this.#ctx.lines().some((line) => line.record.pushed && !this.#backfilled.has(line.id));
    if (catchingUp) return Math.min(CATCH_UP_MS, this.#options.fast_ms);
    return this.#ctx.hub.listening > 0 ? this.#options.fast_ms : this.#options.slow_ms;
  }

  #plan(ms: number): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      void this.round().finally(() => {
        if (!this.#stopped) this.#plan(this.wait());
      });
    }, ms);
    this.#timer.unref();
  }

  /** One round. Never throws: a round that fails makes the next one come later. */
  async round(): Promise<void> {
    const ctx = this.#ctx;
    const client = ctx.client;
    if (!client || this.#running) return;
    this.#running = true;
    this.#round += 1;
    try {
      await this.#lists();
      const runs = await client.runs({ limit: 200 });
      if (ctx.have.pull_request_fate === null) {
        ctx.have.pull_request_fate = fateFrom(runs);
        if (ctx.have.pull_request_fate !== null) this.#topics.add("abilities");
      }
      const seen = new Set<string>();
      // Oldest first, so an item's state is never taken from an older answer than the one kept.
      for (const run of [...runs].reverse()) {
        seen.add(run.id);
        this.#take(run, true);
      }
      await this.#backfill();
      this.#wantUnseen(seen);
      this.#wantOlder();
      await this.#readWanted();
      await this.#judge();
      const first = ctx.read_at === null || ctx.stale !== null;
      ctx.read_at = ctx.now().toISOString();
      ctx.stale = null;
      this.#failures = 0;
      if (first) this.#topics.add("floor");
      void ctx.telemetry.flush(client).then((sent) => sent && ctx.hub.changed("telemetry"));
    } catch (thrown) {
      const problem = toProblem(thrown, "");
      this.#failures += 1;
      if (problem.status === 401 || problem.status === 403) {
        ctx.signIn = { ...ctx.signIn, state: "refused", sentence: problem.message };
        this.#topics.add("session");
      }
      ctx.stale = `${problem.message} What is shown may be old.`;
      this.#topics.add("floor");
    } finally {
      this.#running = false;
      this.#tell();
    }
  }

  #tell(): void {
    if (this.#topics.size > 0) this.#ctx.hub.changed(...this.#topics);
    this.#topics = new Set();
  }

  /** Takes in a run an action just got back from Sensei, so the floor shows it at once. */
  take(run: Run): Item | undefined {
    const item = this.#take(run, true);
    this.#tell();
    return item;
  }

  /**
   * Genba's own note of a pause gives way to what Sensei says: a line that
   * someone resumed on Sensei is running, whatever was written down here.
   */
  #reconcile(): void {
    const ctx = this.#ctx;
    for (const line of ctx.lines()) {
      // A pause just made may be newer than the list that was read: give Sensei's list time to show it.
      if (!line.record.paused || ctx.now().getTime() - Date.parse(line.record.paused.at) < SETTLE_MS) continue;
      const { rule, schedule } = ctx.starts(line);
      if ((rule && !rule.paused) || (schedule && schedule.enabled)) {
        ctx.data.setLine(line.id, { paused: null, failures_after: ctx.now().toISOString() });
        this.#topics.add("floor").add("needs_you").add(`line:${line.id}`);
      }
    }
  }

  /** Sensei's own lists: the rules often, since they hold what was spent, the rest now and then. */
  async #lists(): Promise<void> {
    const ctx = this.#ctx;
    const client = ctx.must();
    const round = this.#round;
    if (ctx.have.rules === true && (round % 2 === 1 || !ctx.lists.rules)) {
      const before = JSON.stringify(ctx.lists.rules);
      ctx.lists.rules = await client.rules();
      if (JSON.stringify(ctx.lists.rules) !== before) this.#topics.add("floor").add("settings");
      this.#reconcile();
    }
    if (round % 10 !== 1) return;
    const before = JSON.stringify([ctx.lists.agents?.map((agent) => [agent.name, agent.version]), ctx.lists.schedules, ctx.lists.sources]);
    ctx.lists.schedules = await client.schedules();
    ctx.lists.agents = await client.agents();
    if (ctx.have.sources === true) ctx.lists.sources = await client.sources();
    const after = JSON.stringify([ctx.lists.agents.map((agent) => [agent.name, agent.version]), ctx.lists.schedules, ctx.lists.sources]);
    if (after !== before) this.#topics.add("floor").add("settings").add("sources");
    this.#reconcile();
    if (ctx.have.whoami === true) {
      // The credit goes down as the lines work, so the account is read again too.
      const me = await client.me();
      if (JSON.stringify(me) !== JSON.stringify(ctx.me)) this.#topics.add("session");
      ctx.me = me;
    }
  }

  /** Reads the lists again now: an action just changed something on Sensei. */
  async refreshLists(): Promise<void> {
    const ctx = this.#ctx;
    if (!ctx.client) return;
    try {
      if (ctx.have.rules === true) ctx.lists.rules = await ctx.client.rules();
      ctx.lists.schedules = await ctx.client.schedules();
      ctx.lists.agents = await ctx.client.agents();
      if (ctx.have.sources === true) ctx.lists.sources = await ctx.client.sources();
    } catch {
      // The next round reads them. What is shown says when Genba last heard from Sensei.
    }
  }

  /** An item of a try changed: the page of that try reads again. */
  #tellTry(item: Item): void {
    if (!item.try) return;
    const record = this.#ctx.data.tries().find((one) => Object.values(one.runs).includes(item.id));
    if (record) this.#topics.add(`try:${record.id}`);
  }

  /** Takes in one run. `watched` is false for a line's older items, read once to fill the numbers. */
  #take(run: Run, watched: boolean): Item | undefined {
    const ctx = this.#ctx;
    const id = lineOfAgent(run.agent);
    const line = id ? ctx.line(id) : undefined;
    if (!line || line.stations.length === 0) return undefined;
    const taken = ctx.store.take(line.id, run, line.stations, ctx.now().toISOString());
    if (!taken) return undefined;
    const { item, changed, fresh } = taken;
    if (!changed) return item;
    this.#topics.add("floor").add(`line:${line.id}`).add(`item:${item.id}`).add("needs_you");
    this.#tellTry(item);
    if (!isLive(item)) {
      this.#topics.add("numbers");
      this.#readIn.delete(item.id);
      if (item.state === "failed" && !item.try) this.#toJudge.add(line.id);
    }
    // The stations of an item are read while it lives, and once more when it ends in front of Genba.
    if (isLive(item) || (watched && !fresh)) this.#wanted.add(item.id);
    return item;
  }

  /** One line a round: its newest 200 items, which is as far back as Sensei lists. */
  async #backfill(): Promise<void> {
    const ctx = this.#ctx;
    const line = ctx.lines().find((one) => one.record.pushed && !this.#backfilled.has(one.id));
    if (!line) return;
    const runs = await ctx.must().runs({ agent: line.parent, limit: 200 });
    for (const run of [...runs].reverse()) this.#take(run, false);
    this.#backfilled.add(line.id);
    this.#toJudge.add(line.id);
  }

  /** Items still on a line that the newest 200 runs no longer hold: a few a round, least lately read first. */
  #wantUnseen(seen: Set<string>): void {
    const unseen = this.#ctx.store
      .allLive()
      .filter((item) => !seen.has(item.id) && !this.#wanted.has(item.id))
      .sort((a, b) => (this.#readIn.get(a.id) ?? 0) - (this.#readIn.get(b.id) ?? 0));
    for (const item of unseen.slice(0, 3)) this.#wanted.add(item.id);
  }

  /**
   * A line's last finished items whose stations were never read, because
   * they ended before Genba was looking: a station's time and cost come
   * from these. Two a round at most, only when nothing else is asked for,
   * the newest first, and none older than the seven days a station shows.
   */
  #wantOlder(): void {
    if (this.#wanted.size > 0) return;
    const ctx = this.#ctx;
    if (ctx.lines().some((line) => line.record.pushed && !this.#backfilled.has(line.id))) return;
    const since = new Date(ctx.now().getTime() - OLDER_FOR_MS).toISOString();
    let room = OLDER_A_ROUND;
    for (const line of ctx.lines()) {
      for (const item of ctx.store.recent(line.id)) {
        if (room === 0) return;
        if (item.detail_print === item.fingerprint || this.#askedOnce.has(item.id) || (item.finished_at ?? "") < since) continue;
        if (this.#askedOnce.size >= MOST_TRACKS) this.#askedOnce.clear();
        this.#wanted.add(item.id);
        this.#askedOnce.add(item.id);
        room -= 1;
      }
    }
  }

  async #readWanted(): Promise<void> {
    const store = this.#ctx.store;
    const wanted = [...this.#wanted].sort((a, b) => Number(store.get(b)?.state === "needs_person") - Number(store.get(a)?.state === "needs_person"));
    for (const id of wanted.slice(0, this.#options.details)) {
      this.#wanted.delete(id);
      await this.read(id);
    }
  }

  /**
   * Reads one item's stations from Sensei and keeps them. Also called when
   * a person opens an item, so what they see is what Sensei has now.
   */
  async read(id: string): Promise<Item | undefined> {
    const ctx = this.#ctx;
    const client = ctx.must();
    const run = await client.run(id);
    const lineId = lineOfAgent(run.agent);
    const line = lineId ? ctx.line(lineId) : undefined;
    if (!line) return undefined;
    this.#take(run, true);
    this.#wanted.delete(id);
    this.#readIn.set(id, this.#round);

    const events = new Map<string, RunEvent[]>();
    for (const child of run.steps ?? []) {
      const asked = ((child.usage?.asked as number | undefined) ?? 0) > 0 || child.status === "waiting";
      // A station's events are read for two things only: how long it waited for a person, and what it does now.
      if (!asked && child.status !== "running") continue;
      events.set(child.id, await this.#follow(child.id));
    }
    const read = detail(run, line.stations, ctx.now(), events);
    const item = ctx.store.setDetail(id, read, line.stations);
    if (item && !isLive(item)) {
      for (const child of run.steps ?? []) this.#tracks.delete(child.id);
      this.#readIn.delete(id);
    }
    this.#topics.add(`item:${id}`).add(`line:${line.id}`);
    if (item) this.#tellTry(item);
    if (!this.#running) this.#tell();
    return item;
  }

  /** Reads a station run's events after the last one read, and keeps the few that matter. */
  async #follow(runId: string): Promise<RunEvent[]> {
    const track = this.#tracks.get(runId) ?? { after: 0, kept: [] };
    const events = await this.#ctx.must().events(runId, track.after);
    for (const event of events) {
      track.after = Math.max(track.after, event.seq);
      if (event.kind === "note") track.kept = track.kept.filter((kept) => kept.kind !== "note");
      if (["note", "waiting", "answer", "done"].includes(event.kind)) track.kept.push(event);
    }
    track.kept = track.kept.slice(-40);
    this.#tracks.delete(runId);
    this.#tracks.set(runId, track);
    // The least lately followed run goes first when there are too many.
    while (this.#tracks.size > MOST_TRACKS) this.#tracks.delete(this.#tracks.keys().next().value as string);
    return track.kept;
  }

  /**
   * A line whose last three items failed the same way is stopped, so it
   * does not spend on a fourth. "The same way" is only said when each
   * item's station said why: the stations of those three are read first.
   */
  async #judge(): Promise<void> {
    const ctx = this.#ctx;
    const lines = [...this.#toJudge];
    this.#toJudge = new Set();
    for (const id of lines) {
      const line = ctx.line(id);
      if (!line || !line.record.on || line.record.paused) continue;
      const after = line.record.failures_after ?? "";
      const last = ctx.store
        .recent(id)
        .filter((item) => (item.finished_at ?? "") > after)
        .slice(0, 3);
      if (last.length < 3 || !last.every((item) => item.state === "failed")) continue;
      const unread = last.filter((item) => item.detail_print !== item.fingerprint);
      if (unread.length > 0) {
        for (const item of unread) this.#wanted.add(item.id);
        this.#toJudge.add(id);
        continue;
      }
      const signature = (item: Item): string => `${item.station}|${item.why}`;
      if (!last[0].why || !last.every((item) => signature(item) === signature(last[0]))) continue;
      const station = line.stations.find((one) => one.id === last[0].station)?.name ?? "A station";
      await this.#options.onSameFailure?.(line, `${station} failed the same way three times.`);
      this.#topics.add("floor").add("needs_you").add(`line:${id}`);
    }
  }

  /** A line is gone or was pushed anew: read its items again from the start. */
  forget(line: string): void {
    this.#backfilled.delete(line);
  }
}
