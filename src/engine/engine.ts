/**
 * One running Genba: the context, the watcher that keeps it up to date,
 * and the sign-in. The server and the command both start from here.
 */
import type { FetchLike } from "@senselab-ai/sensei";
import type { SignIn } from "../shared/api.js";
import { Watcher, type WatchOptions } from "../floor/watch.js";
import { Refusal } from "../refusal.js";
import { keepPeople, readPeople } from "../floor/people.js";
import { detectAll, EVERYTHING } from "../sensei/abilities.js";
import { SenseiClient } from "../sensei/client.js";
import type { Limiter } from "../sensei/limiter.js";
import { checkKey, findSignIn, looksLikeKey, looksLikeUrl, saveKey } from "../signin/config.js";
import { considerOffer } from "../actions/levels.js";
import { followFiles, sendReread } from "../actions/lines.js";
import { seeRevert } from "../actions/merge.js";
import { judgeLine } from "../actions/stops.js";
import { GitLines, type LinesRead } from "../lines/git.js";
import { handOn } from "../team/asks.js";
import { KEY_REFUSED_ON_A_SERVER, type ServerConfig } from "../team/config.js";
import { Team } from "../team/team.js";
import { Context, type ContextOptions } from "./context.js";

/** A lines repository is read again after this long. */
export const REPO_EVERY_MS = 60_000;

export interface EngineOptions extends ContextOptions {
  /** For tests and the demo: how the client reaches Sensei. */
  fetch?: FetchLike;
  /** For the demo: the made-up key of the fake Sensei, so no real one is looked for. */
  demoKey?: string;
  /** For the demo of the first run: it opens before the sign-in, and takes any key that looks like one. */
  demoSignedOut?: boolean;
  limiter?: Limiter;
  watch?: WatchOptions;
  /** Set to run as a server for a team: people sign in with Sensei, and each has a level. */
  server?: ServerConfig;
  /** For the demo of a server: where a browser reaches the made-up Sensei's own page. */
  senseiPages?: string;
}

/** The address a demo's client is given. Nothing is ever sent to it: the demo's `fetch` answers itself. */
const DEMO_URL = "https://sensei.demo.invalid";

const DEMO: SignIn = {
  state: "demo",
  sentence: "This is a demo. Everything shown is made up, and nothing reaches Sensei.",
  key_from: null,
  sensei_url: "",
};

/** What the demo of the first run says before a key is given. */
const DEMO_SIGNED_OUT: SignIn = {
  state: "no_key",
  sentence: "This demo starts before the sign-in. Paste any made-up key that starts with amfs_ to go on. It is not saved.",
  key_from: null,
  sensei_url: "",
};

export class Engine {
  readonly ctx: Context;
  readonly watcher: Watcher;
  readonly #options: EngineOptions;
  #stopFolder: (() => void) | undefined;
  #signedOut: boolean;
  #repoTimer: NodeJS.Timeout | undefined;

  constructor(options: EngineOptions) {
    this.#options = options;
    this.#signedOut = options.demo && options.demoSignedOut === true;
    // Lines kept in a repository are read from Genba's own copy of them, never from the repository's files.
    const repo = options.server?.repo ? new GitLines(options.server.repo, options.dataDir, options.now) : null;
    this.ctx = new Context(repo ? { ...options, linesDir: repo.dir } : options);
    this.ctx.repo = repo;
    if (options.server) {
      const sensei = options.demo ? DEMO_URL : findSignIn(options.env, options.home).url;
      this.ctx.team = new Team(this.ctx, {
        config: options.server,
        sensei,
        fetch: options.fetch,
        senseiPages: options.senseiPages,
        clientFor: (key) => this.#client(key, sensei),
      });
    }
    this.watcher = new Watcher(this.ctx, {
      judge: (line) => judgeLine(this, line),
      offer: (line) => considerOffer(this, line),
      reverted: (item) => seeRevert(this, item),
      reread: () => sendReread(this),
      ...(options.server ? { hand: () => handOn(this) } : {}),
      ...options.watch,
    });
  }

  /**
   * Reads the lines repository again, and sends to Sensei what changed in a
   * line that is on. Never throws: the reading says how it went.
   */
  async readLines(asked = false): Promise<LinesRead | null> {
    const ctx = this.ctx;
    const repo = ctx.repo;
    if (!repo) return null;
    const before = repo.problem;
    const read = await repo.read();
    const change = ctx.folder.refresh();
    const moved = change.added.length + change.changed.length + change.removed.length;
    const followed = read.ok ? await followFiles(this) : { sent: 0, could_not: 0 };
    // Counted when a person asked, when something changed, and when reading starts or stops failing: not once a minute.
    if (asked || moved > 0 || followed.sent > 0 || before !== repo.problem) {
      const problems = ctx.folder.all().filter((file) => file.problems.length > 0).length;
      ctx.telemetry.record("lines.read", {}, { ok: read.ok, lines: read.lines, changed: moved, problems, sent: followed.sent });
    }
    if (moved > 0) ctx.hub.changed("floor", "settings", ...[...change.added, ...change.changed, ...change.removed].map((id) => `line:${id}`));
    ctx.hub.changed("team");
    return read;
  }

  #client(key: string, url: string): SenseiClient {
    return new SenseiClient({ key, url, fetch: this.#options.fetch, limiter: this.#options.limiter });
  }

  /**
   * Finds the sign-in, asks Sensei whether it takes the key, and asks what
   * this Sensei can do. Never throws: the sign-in says what went wrong.
   */
  async connect(): Promise<void> {
    const ctx = this.ctx;
    // It may be another Sensei now, or the same one with more keys: it is asked again.
    ctx.noTitle = false;
    if (ctx.demo) {
      if (this.#signedOut) {
        // The demo of the first run: nobody is signed in until a made-up key is given.
        ctx.client = null;
        ctx.signIn = DEMO_SIGNED_OUT;
        return;
      }
      // A demo never looks for a key: it talks to the fake Sensei in this process.
      ctx.client = this.#client(this.#options.demoKey ?? "", DEMO_URL);
      ctx.signIn = DEMO;
      ctx.have = { ...EVERYTHING };
      ctx.me = await ctx.client.me().catch(() => null);
      await readPeople(ctx).catch(() => null);
      ctx.checked_at = ctx.now().toISOString();
      return;
    }
    let found = findSignIn(ctx.env, ctx.home);
    // A server works with the project's key it was started with, never with a key a person saved on the machine.
    if (ctx.team && found.from !== "environment") found = { key: null, url: found.url, from: null };
    if (!found.key) {
      ctx.client = null;
      const sentence = ctx.team ? "This Genba has no key of the project. Set SENSEI_API_KEY and start it again." : "Genba has no Sensei key yet. Save a key in Settings.";
      ctx.signIn = { state: "no_key", sentence, key_from: null, sensei_url: found.url };
      return;
    }
    const client = this.#client(found.key, found.url);
    const checked = await checkKey(client);
    if (!checked.ok) {
      // An unreachable Sensei may come back, so the client is kept and the watcher keeps trying.
      ctx.client = checked.state === "unreachable" ? client : null;
      ctx.signIn = { state: checked.state, sentence: checked.state === "refused" && ctx.team ? KEY_REFUSED_ON_A_SERVER : checked.sentence, key_from: found.from, sensei_url: found.url };
      return;
    }
    ctx.client = client;
    ctx.me = checked.me;
    const name = checked.me?.person?.name;
    const project = checked.me?.project?.name;
    const sentence = ctx.team ? (project ? `Works for ${project} on Sensei.` : "Sensei takes this Genba's key.") : name ? `Signed in to Sensei as ${name}.` : "Signed in to Sensei.";
    ctx.signIn = { state: "ok", sentence, key_from: found.from, sensei_url: found.url };
    await this.abilities();
  }

  /** Asks Sensei again what it can do. */
  async abilities(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx.client || ctx.demo) return;
    const fate = ctx.have.pull_request_fate;
    const merge = ctx.have.merge;
    const found = await detectAll(ctx.client);
    ctx.have = found.have;
    // With no run to tell by, what a run said before still holds.
    ctx.have.pull_request_fate ??= fate;
    ctx.have.merge ??= merge;
    // The people Sensei answered with are kept: they are not asked for twice.
    if (found.people) keepPeople(ctx, found.people);
    else ctx.people = null;
    ctx.checked_at = ctx.now().toISOString();
    ctx.hub.changed("abilities", "floor");
  }

  /**
   * Saves a key where the `sensei` command keeps it, once Sensei has taken
   * it. The key goes nowhere else: not to Genba's data folder, not to a log.
   */
  async saveKey(key: string, url?: string): Promise<SignIn> {
    const ctx = this.ctx;
    if (ctx.demo && !this.#signedOut) throw new Refusal("demo", "This is a demo, so it takes no key. Start Genba without --demo to sign in.", 409);
    if (ctx.demo) {
      // The demo of the first run takes any key of the right shape, keeps it nowhere, and goes on with the fake Sensei.
      if (!looksLikeKey(key)) throw new Refusal("bad_key", "That does not look like a Sensei key. A Sensei key starts with amfs_.");
      this.#signedOut = false;
      await this.connect();
      ctx.hub.changed("session", "settings", "floor", "abilities", "sources");
      this.watcher.soon();
      return ctx.signIn;
    }
    if (!looksLikeKey(key)) throw new Refusal("bad_key", "That does not look like a Sensei key. A Sensei key starts with amfs_.");
    if (url !== undefined && !looksLikeUrl(url)) throw new Refusal("bad_url", "Sensei's address must start with https://.");
    const found = findSignIn(ctx.env, ctx.home);
    const address = url ?? found.url;
    const checked = await checkKey(this.#client(key, address));
    if (!checked.ok) throw new Refusal(checked.state === "refused" ? "key_refused" : "sensei_unreachable", checked.sentence, checked.state === "refused" ? 400 : 503);
    saveKey(ctx.home, key, url);
    await this.connect();
    if (ctx.signIn.key_from === "environment") {
      ctx.signIn = { ...ctx.signIn, sentence: "The key was saved, but SENSEI_API_KEY is set and comes first. Unset it to use the saved key." };
    }
    ctx.hub.changed("session", "settings", "floor");
    this.watcher.soon();
    return ctx.signIn;
  }

  /**
   * Looks for the sign-in again: after `sensei login` in a terminal, the key
   * is there and Genba was not told. Never throws: the sign-in says how it went.
   */
  async lookAgain(): Promise<SignIn> {
    const ctx = this.ctx;
    await this.connect();
    ctx.hub.changed("session", "settings", "floor", "abilities", "sources");
    this.watcher.soon();
    return ctx.signIn;
  }

  /** Starts watching the folder and Sensei. */
  start(): void {
    const ctx = this.ctx;
    this.#stopFolder = ctx.folder.watch((change) => {
      for (const id of change.added) ctx.telemetry.record("line.created", { line: id }, { stations: ctx.line(id)?.stations.length, starts: ctx.line(id)?.line?.starts_when.kind });
      for (const id of change.changed) {
        const line = ctx.line(id);
        ctx.telemetry.record("line.changed", { line: id }, { stations: line?.stations.length, starts: line?.line?.starts_when.kind, problems: line?.problems.length });
      }
      ctx.hub.changed("floor", "settings", ...[...change.added, ...change.changed, ...change.removed].map((id) => `line:${id}`));
    });
    ctx.telemetry.record("genba.started", {}, { demo: ctx.demo, lines: ctx.lines().length, version: ctx.version, node: process.version.split(".")[0], platform: process.platform });
    this.watcher.start();
    if (ctx.repo) {
      this.#repoTimer = setInterval(() => void this.readLines(), REPO_EVERY_MS);
      this.#repoTimer.unref();
    }
  }

  close(): void {
    clearInterval(this.#repoTimer);
    this.watcher.stop();
    this.#stopFolder?.();
    this.ctx.hub.close();
    this.ctx.telemetry.save();
  }
}
