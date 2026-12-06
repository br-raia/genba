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
import type { Context } from "../engine/context.js";
import { lineOfAgent } from "../lines/names.js";
import { fateFrom } from "../sensei/abilities.js";
import { toProblem } from "../sensei/errors.js";
import { mergeFrom } from "../sensei/merge.js";
import type { Run, RunEvent } from "../sensei/types.js";
import { KEY_REFUSED_ON_A_SERVER } from "../team/config.js";
import { PEOPLE_EVERY_MS, peopleDue, readPeople } from "./people.js";
import { askedOf, detail, fateOf } from "./read.js";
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
  /**
   * Looks at a line whose item just failed, and stops it when its last
   * three failed the same way. Answers the items whose failed step is not
   * read yet. Throws when Sensei did not take the pause.
   */
  judge?: (line: string) => Promise<{ unread: string[] }>;
  /** Looks at a line whose item just finished, and makes or takes back the offer of its next level. It calls nothing. */
  offer?: (line: string) => void;
  /** On a server: hands the question of a waiting item to the person its line names. */
  hand?: () => Promise<void>;
  /** Sends a line again that is on and that this Genba reads differently than the one that sent it. It never throws. */
  reread?: () => Promise<unknown>;
  /**
   * Looks at an item whose change Sensei says was reverted: counts it,
   * and lowers its line when the line may merge. Called each time such an
   * item is read, so it must do its work once for each. It calls nothing.
   */
  reverted?: (item: Item) => void;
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
/** Of a line's last finished items, how many of the newest are read this way. */
const OLDER_OF_A_LINE = 30;

/** An open pull request the list no longer holds is read again every this many rounds, one at a time, for this long. */
const FATE_EVERY = 10;
const FATE_FOR_MS = 30 * 24 * 3600 * 1000;
const MOST_FATES = 2000;
/** Whether merging is switched on for each repository is read again every this many rounds. */
const REPOS_EVERY = 10;

/**
 * Who a waiting item waits for can change on Sensei with nothing else
 * about the item changing. One waiting item's station events are read
 * again every this many rounds, the least lately read first: one call,
 * however many items wait.
 */
const ASKED_EVERY = 10;

/** How many working items a round reads again while a page is open, so what a station says it is doing is not old. */
const WORKING_A_ROUND = 2;

export class Watcher {
  readonly #ctx: Context;
  readonly #options: Required<Omit<WatchOptions, "judge" | "offer" | "hand" | "reread" | "reverted">> & Pick<WatchOptions, "judge" | "offer" | "hand" | "reread" | "reverted">;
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
  /** Lines whose numbers moved, so the offer of a next level is looked at again. */
  #toOffer = new Set<string>();
  /** The lines that were on Sensei when this Genba opened. What they did before is read as done while it was closed. */
  #thereAtOpening: Set<string> | null = null;
  /** The round each old pull request was last read in. */
  #fateReadIn = new Map<string, number>();
  /** Which of the two kinds of old pull request is read next: an open one, or a merged one that may be reverted. */
  #fateTurn: "open" | "merged" = "open";
  /** The round the repositories were last read in. */
  #reposReadIn = -Infinity;
  /** The round each live item was last read in. */
  #readIn = new Map<string, number>();
  #tracks = new Map<string, Track>();
  #topics = new Set<string>();
  /** Finished items asked for once to fill a station's numbers. Each is asked for once, whether or not it could be read. */
  #askedOnce = new Set<string>();
  /** When the watcher last tried to read the people, on this machine's clock. */
  #peopleTried: number | null = null;
  /** The round each waiting item's question was last looked at in, to see who it was handed to. */
  #askedReadIn = new Map<string, number>();
  /**
   * For each list in hand: the pause notes that were there before Genba
   * began to read it. Such a list is newer than those pauses, so it is
   * believed over them. The order is what counts: no clock is asked.
   */
  #before: { rules: Set<string>; schedules: Set<string> } = { rules: new Set(), schedules: new Set() };

  constructor(ctx: Context, options: WatchOptions = {}) {
    this.#ctx = ctx;
    this.#options = {
      fast_ms: options.fast_ms ?? 3000,
      slow_ms: options.slow_ms ?? 60_000,
      longest_ms: options.longest_ms ?? 300_000,
      details: options.details ?? 4,
      judge: options.judge,
      offer: options.offer,
      hand: options.hand,
      reread: options.reread,
      reverted: options.reverted,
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
      this.#thereAtOpening ??= new Set(ctx.lines().flatMap((line) => (line.record.pushed ? line.id : [])));
      const opening = this.#round === 1;
      await this.#lists();
      // With the lists in hand, and before anything is shown: a line reads as changed for no longer than this.
      await this.#options.reread?.();
      const runs = await client.runs({ limit: 200 });
      if (ctx.have.pull_request_fate === null) {
        ctx.have.pull_request_fate = fateFrom(runs);
        if (ctx.have.pull_request_fate !== null) this.#topics.add("abilities");
      }
      if (ctx.have.merge === null) {
        // Whether this Sensei can merge is told the same way: by the key `merge` being on a run.
        ctx.have.merge = mergeFrom(runs);
        if (ctx.have.merge !== null) this.#topics.add("abilities").add("floor").add("needs_you");
      }
      await this.#repos();
      const seen = new Set<string>();
      // Oldest first, so an item's state is never taken from an older answer than the one kept.
      for (const run of [...runs].reverse()) {
        seen.add(run.id);
        // What the first look finds already finished ended before Genba was looking.
        this.#take(run, true, opening);
      }
      await this.#backfill();
      this.#wantUnseen(seen);
      this.#wantWorking();
      this.#wantOlder();
      await this.#readWanted();
      await this.#readFate(seen);
      await this.#readAsked();
      await this.#people();
      await this.#options.hand?.();
      await this.#judge();
      this.#offers();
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
        ctx.signIn = { ...ctx.signIn, state: "refused", sentence: ctx.team ? KEY_REFUSED_ON_A_SERVER : problem.message };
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

  /** The pause notes Genba holds now, each named by its line and when it was made. */
  #notes(): Set<string> {
    const notes = new Set<string>();
    for (const line of this.#ctx.lines()) {
      if (line.record.paused) notes.add(`${line.id} ${line.record.paused.at}`);
    }
    return notes;
  }

  /**
   * Genba's own note of a pause gives way to what Sensei says: a line that
   * someone resumed on Sensei is running, whatever was written down here.
   * A list is believed only over a note that was there before the list was
   * asked for: a pause made while the list was on its way is newer than it.
   */
  #reconcile(): void {
    const ctx = this.#ctx;
    for (const line of ctx.lines()) {
      if (!line.record.paused) continue;
      const note = `${line.id} ${line.record.paused.at}`;
      const { rule, schedule } = ctx.starts(line);
      if ((rule && !rule.paused && this.#before.rules.has(note)) || (schedule && schedule.enabled && this.#before.schedules.has(note))) {
        // Someone resumed it on Sensei. Only items made after that count again, told by Sensei's clock.
        const newest = [rule?.updated_at ?? "", ctx.store.newest(line.id)].sort().at(-1) ?? "";
        ctx.data.setLine(line.id, { paused: null, failures_after: newest });
        this.#toOffer.add(line.id);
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
      await this.#readRules();
      if (JSON.stringify(ctx.lists.rules) !== before) this.#topics.add("floor").add("settings");
      this.#reconcile();
    }
    if (round % 10 !== 1) return;
    const before = JSON.stringify([ctx.lists.agents?.map((agent) => [agent.name, agent.version]), ctx.lists.schedules, ctx.lists.sources]);
    await this.#readSchedules();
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

  /** Reads the rules, and keeps with them which pause notes were there before the reading began. */
  async #readRules(): Promise<void> {
    const notes = this.#notes();
    this.#ctx.lists.rules = await this.#ctx.must().rules();
    this.#before.rules = notes;
  }

  async #readSchedules(): Promise<void> {
    const notes = this.#notes();
    this.#ctx.lists.schedules = await this.#ctx.must().schedules();
    this.#before.schedules = notes;
  }

  /** Reads the lists again now: an action just changed something on Sensei. */
  async refreshLists(): Promise<void> {
    const ctx = this.#ctx;
    if (!ctx.client) return;
    try {
      if (ctx.have.rules === true) await this.#readRules();
      await this.#readSchedules();
      ctx.lists.agents = await ctx.client.agents();
      if (ctx.have.sources === true) ctx.lists.sources = await ctx.client.sources();
    } catch {
      // The next round reads them. What is shown says when Genba last heard from Sensei.
    }
  }

  /**
   * Whether merging is switched on for each repository: read once this
   * Sensei is known to merge, and again now and then. One call. A reading
   * that fails leaves what was read before.
   */
  async #repos(): Promise<void> {
    const ctx = this.#ctx;
    if (ctx.have.merge !== true) return;
    if (ctx.repos !== null && this.#round - this.#reposReadIn < REPOS_EVERY) return;
    this.#reposReadIn = this.#round;
    await this.readRepos();
  }

  /** Reads the repositories now: Sensei just refused a merge for what a repository allows. Never throws. */
  async readRepos(): Promise<void> {
    const ctx = this.#ctx;
    if (!ctx.client) return;
    try {
      const before = JSON.stringify(ctx.repos?.map((repo) => [repo.url, repo.can?.merge, repo.merge_why]));
      const read = await ctx.client.repos();
      ctx.repos = Array.isArray(read) ? read.slice(0, 500) : ctx.repos;
      if (JSON.stringify(ctx.repos?.map((repo) => [repo.url, repo.can?.merge, repo.merge_why])) !== before) {
        this.#topics.add("floor").add("needs_you");
        for (const line of ctx.lines()) this.#topics.add(`line:${line.id}`);
        if (!this.#running) this.#tell();
      }
    } catch {
      // The switch stands as last read. Sensei says no in words when a merge is asked for.
    }
  }

  /** What Genba saw happen to a merge that was allowed: told once, when the state moves in front of it. */
  #sawMerge(line: string, before: Item["merge"] | undefined, item: Item): void {
    const merge = item.merge;
    if (!merge || before === undefined || before?.state === merge.state || item.try) return;
    const about = { line, run_id: item.id };
    const waited = merge.allowed_at && merge.merged_at ? Math.max(0, Math.round((Date.parse(merge.merged_at) - Date.parse(merge.allowed_at)) / 1000)) : null;
    if (merge.state === "merged") this.#ctx.telemetry.record("merge.merged", about, { of: merge.of, waited_s: waited });
    else if (merge.state === "refused") this.#ctx.telemetry.record("merge.refused", about, { of: merge.of });
    else if (merge.state === "lapsed") this.#ctx.telemetry.record("merge.lapsed", about, { of: merge.of, because: merge.because ?? "not_said" });
    // An allowance that ended for the repository: what Sensei says of the repository is read again, so the card says why none can be allowed.
    if (merge.because === "repository") void this.readRepos();
  }

  /** An item of a try changed: the page of that try reads again. */
  #tellTry(item: Item): void {
    if (!item.try) return;
    const record = this.#ctx.data.tries().find((one) => Object.values(one.runs).includes(item.id));
    if (record) this.#topics.add(`try:${record.id}`);
  }

  /** Takes in one run. `watched` is false for a line's older items, read once to fill the numbers. */
  #take(run: Run, watched: boolean, opening = false): Item | undefined {
    const ctx = this.#ctx;
    const id = lineOfAgent(run.agent);
    const line = id ? ctx.line(id) : undefined;
    if (!line || line.stations.length === 0) return undefined;
    const held = ctx.store.get(run.id);
    const before = held ? held.merge : undefined;
    const taken = ctx.store.take(line.id, run, line.stations, ctx.now().toISOString(), opening);
    if (!taken) return undefined;
    const { item, changed, fresh, fate_only: fateOnly } = taken;
    if (!changed) return item;
    this.#sawMerge(line.id, before, item);
    // A change that was reverted is counted, and lowers a line that may merge: once, however often it is read.
    if (item.reverted?.state === "done" && !item.try) this.#options.reverted?.(item);
    this.#topics.add("floor").add(`line:${line.id}`).add(`item:${item.id}`).add("needs_you");
    this.#tellTry(item);
    if (!isLive(item)) {
      this.#topics.add("numbers");
      this.#readIn.delete(item.id);
      if (item.state === "failed" && !item.try) this.#toJudge.add(line.id);
      if (!item.try) this.#toOffer.add(line.id);
    }
    // The stations of an item are read while it lives, and once more when it ends in front of Genba.
    // Not when only its pull request was merged or closed: the list said that, and the stations say nothing new.
    if (isLive(item) || (watched && !fresh && !fateOnly)) this.#wanted.add(item.id);
    return item;
  }

  /** One line a round: its newest 200 items, which is as far back as Sensei lists. */
  async #backfill(): Promise<void> {
    const ctx = this.#ctx;
    const line = ctx.lines().find((one) => one.record.pushed && !this.#backfilled.has(one.id));
    if (line) await this.#fill(line.id, line.parent);
  }

  async #fill(line: string, parent: string): Promise<void> {
    const runs = await this.#ctx.must().runs({ agent: parent, limit: 200 });
    for (const run of [...runs].reverse()) this.#take(run, false, this.#thereAtOpening?.has(line) === true);
    this.#backfilled.add(line);
    this.#toJudge.add(line);
    this.#toOffer.add(line);
  }

  /** Reads one line's items now, without waiting for its turn: a command is about that line. */
  async fill(line: string): Promise<void> {
    const known = this.#ctx.line(line);
    if (!known?.record.pushed || this.#backfilled.has(line)) return;
    await this.#fill(line, known.parent);
    this.#offers();
    this.#tell();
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
   * What a station says it is doing changes with nothing else about the
   * item changing, so the list does not tell. While a page is open, the
   * working items read least lately are read again: two a round at most,
   * and only in the room the round has left. Of two read equally long
   * ago a try's comes first, since someone is watching it.
   */
  #wantWorking(): void {
    if (this.#ctx.hub.listening === 0) return;
    const room = Math.min(WORKING_A_ROUND, this.#options.details - this.#wanted.size);
    if (room <= 0) return;
    const working = this.#ctx.store
      .allLive()
      .filter((item) => item.state === "working" && !this.#wanted.has(item.id))
      .sort((a, b) => (this.#readIn.get(a.id) ?? 0) - (this.#readIn.get(b.id) ?? 0) || Number(b.try) - Number(a.try));
    for (const item of working.slice(0, room)) this.#wanted.add(item.id);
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
      for (const item of ctx.store.recent(line.id).slice(0, OLDER_OF_A_LINE)) {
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
      // Of a question handed on, only who it went to and when is kept. The note is not Genba's to hold.
      if (event.kind === "asked") track.kept.push({ ...event, data: { user_id: event.data?.user_id } });
    }
    track.kept = track.kept.slice(-40);
    this.#tracks.delete(runId);
    this.#tracks.set(runId, track);
    // The least lately followed run goes first when there are too many.
    while (this.#tracks.size > MOST_TRACKS) this.#tracks.delete(this.#tracks.keys().next().value as string);
    return track.kept;
  }

  /**
   * An item with an open pull request that the newest runs no longer hold
   * is read again now and then, so "still open" does not stay said for
   * ever: one run every tenth round, the least lately read first.
   *
   * On a Sensei that merges, a merged pull request can still be taken
   * back. Those are read the same way, in turn with the open ones: still
   * one run every tenth round.
   */
  async #readFate(seen: Set<string>): Promise<void> {
    const ctx = this.#ctx;
    if (ctx.have.pull_request_fate !== true || this.#round % FATE_EVERY !== 0) return;
    const since = new Date(ctx.now().getTime() - FATE_FOR_MS).toISOString();
    const older = (item: Item, than: Item | undefined): boolean => !than || (this.#fateReadIn.get(item.id) ?? 0) < (this.#fateReadIn.get(than.id) ?? 0);
    let open: Item | undefined;
    let merged: Item | undefined;
    for (const item of ctx.store.all()) {
      if (isLive(item) || item.try || !item.pr_url || seen.has(item.id) || (item.finished_at ?? "") < since) continue;
      const fate = fateOf(item.pull);
      if (fate === "open" || fate === "checks_failing" || item.pull?.state === "unread") {
        if (older(item, open)) open = item;
      } else if (fate === "merged" && ctx.have.merge === true && item.reverted?.state !== "done") {
        if (older(item, merged)) merged = item;
      }
    }
    const next = this.#fateTurn === "open" ? (open ?? merged) : (merged ?? open);
    this.#fateTurn = this.#fateTurn === "open" ? "merged" : "open";
    if (!next) return;
    if (this.#fateReadIn.size >= MOST_FATES) this.#fateReadIn.clear();
    this.#fateReadIn.set(next.id, this.#round);
    // Only the run itself: its stations were read when it ended.
    this.#take(await ctx.must().run(next.id), false);
  }

  /**
   * Looks again at who one waiting item waits for: someone may have handed
   * its question on from another Genba, and nothing else about the item
   * changes then. One list of events every tenth round, for the waiting
   * item looked at least lately. Only on a Sensei that can hand a question on.
   */
  async #readAsked(): Promise<void> {
    const ctx = this.#ctx;
    if (ctx.have.ask_someone !== true || this.#round % ASKED_EVERY !== 0) return;
    let next: Item | undefined;
    const waiting = new Set<string>();
    for (const item of ctx.store.allLive()) {
      if (item.state !== "needs_person" || !item.detail?.waits_for || item.detail_print !== item.fingerprint) continue;
      waiting.add(item.id);
      if (!next || (this.#askedReadIn.get(item.id) ?? 0) < (this.#askedReadIn.get(next.id) ?? 0)) next = item;
    }
    for (const id of this.#askedReadIn.keys()) if (!waiting.has(id)) this.#askedReadIn.delete(id);
    if (!next) return;
    this.#askedReadIn.set(next.id, this.#round);
    await this.readAsked(next.id);
  }

  /**
   * Reads who one waiting item waits for now, from the events of the
   * station run that waits: one call. Also called right after its question
   * was handed on here, and when a person opens the dialog.
   */
  async readAsked(id: string): Promise<Item | undefined> {
    const ctx = this.#ctx;
    const item = ctx.store.get(id);
    const before = item?.detail?.waits_for;
    if (!item || !item.detail || !before) return item;
    const events = await this.#follow(before.run);
    const after = { run: before.run, ...askedOf(events, item.detail.started_by) };
    if (after.person !== before.person || after.asked_at !== before.asked_at || after.handed !== before.handed) {
      item.detail.waits_for = after;
      this.#topics.add("floor").add("needs_you").add(`item:${id}`).add(`line:${item.line}`);
      if (!this.#running) this.#tell();
    }
    return item;
  }

  /** Asks for an item's stations to be read in the next round: what Genba holds of it may be behind. */
  again(id: string): void {
    this.#wanted.add(id);
  }

  /**
   * The account's people, read again at most once a minute: with the other
   * lists, or sooner when a waiting item names someone the list does not hold.
   */
  async #people(): Promise<void> {
    const ctx = this.#ctx;
    if (ctx.have.ask_someone !== true || !peopleDue(ctx)) return;
    const known = new Set(ctx.people?.all.map((one) => one.id));
    const stranger = ctx.store.allLive().some((item) => {
      const person = item.state === "needs_person" ? item.detail?.waits_for?.person : null;
      return Boolean(person) && !known.has(person as string);
    });
    if (this.#round % 10 !== 1 && !stranger && ctx.people) return;
    // Tried once a minute at most, whether or not Sensei answered.
    const now = ctx.now().getTime();
    const since = this.#peopleTried === null ? PEOPLE_EVERY_MS : now - this.#peopleTried;
    if (since >= 0 && since < PEOPLE_EVERY_MS) return;
    this.#peopleTried = now;
    const before = JSON.stringify(ctx.people?.all);
    try {
      await readPeople(ctx);
    } catch {
      // The floor does not go stale for this: the names it has stand, and the next minute asks again.
      return;
    }
    if (JSON.stringify(ctx.people?.all) !== before) this.#topics.add("floor").add("needs_you").add("session");
  }

  /**
   * A line whose last three items failed the same way is stopped, so it
   * does not spend on a fourth. The reason is in the failed step's own run,
   * so the stations of those three are read first. A line Sensei did not
   * pause stays in line, and is asked about again next round.
   */
  async #judge(): Promise<void> {
    const ctx = this.#ctx;
    const judge = this.#options.judge;
    const lines = [...this.#toJudge];
    this.#toJudge = new Set();
    if (!judge) return;
    for (const id of lines) {
      try {
        const { unread } = await judge(id);
        if (ctx.stopping.delete(id)) this.#topics.add("floor").add(`line:${id}`);
        if (unread.length === 0) continue;
        for (const item of unread) this.#wanted.add(item);
        this.#toJudge.add(id);
      } catch (thrown) {
        this.#toJudge.add(id);
        ctx.stopping.set(id, toProblem(thrown, "").message);
        this.#topics.add("floor").add(`line:${id}`);
      }
    }
  }

  /** The offer of a next level is counted from items already read: nothing is asked of Sensei. */
  #offers(): void {
    const offer = this.#options.offer;
    const lines = [...this.#toOffer];
    this.#toOffer = new Set();
    if (offer) for (const id of lines) offer(id);
  }

  /** True while a line's last items failed and Genba has not decided yet whether to stop it: their failed stations are still to be read, or Sensei has not taken the pause. */
  get deciding(): boolean {
    return this.#toJudge.size > 0;
  }

  /** Looks again at the offer of every line: the rule's number changed. */
  reconsider(): void {
    for (const line of this.#ctx.lines()) this.#toOffer.add(line.id);
    this.#offers();
  }

  /** A line is gone or was pushed anew: read its items again from the start. */
  forget(line: string): void {
    this.#backfilled.delete(line);
    this.#thereAtOpening?.delete(line);
  }
}
