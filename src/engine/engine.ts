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
import { judgeLine } from "../actions/stops.js";
import { Context, type ContextOptions } from "./context.js";

export interface EngineOptions extends ContextOptions {
  /** For tests and the demo: how the client reaches Sensei. */
  fetch?: FetchLike;
  /** For the demo: the made-up key of the fake Sensei, so no real one is looked for. */
  demoKey?: string;
  /** For the demo of the first run: it opens before the sign-in, and takes any key that looks like one. */
  demoSignedOut?: boolean;
  limiter?: Limiter;
  watch?: WatchOptions;
}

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

  constructor(options: EngineOptions) {
    this.#options = options;
    this.#signedOut = options.demo && options.demoSignedOut === true;
    this.ctx = new Context(options);
    this.watcher = new Watcher(this.ctx, {
      judge: (line) => judgeLine(this, line),
      offer: (line) => considerOffer(this, line),
      ...options.watch,
    });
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
    if (ctx.demo) {
      if (this.#signedOut) {
        // The demo of the first run: nobody is signed in until a made-up key is given.
        ctx.client = null;
        ctx.signIn = DEMO_SIGNED_OUT;
        return;
      }
      // A demo never looks for a key: it talks to the fake Sensei in this process.
      ctx.client = this.#client(this.#options.demoKey ?? "", "https://sensei.demo.invalid");
      ctx.signIn = DEMO;
      ctx.have = { ...EVERYTHING };
      ctx.me = await ctx.client.me().catch(() => null);
      await readPeople(ctx).catch(() => null);
      ctx.checked_at = ctx.now().toISOString();
      return;
    }
    const found = findSignIn(ctx.env, ctx.home);
    if (!found.key) {
      ctx.client = null;
      ctx.signIn = { state: "no_key", sentence: "Genba has no Sensei key yet. Save a key in Settings.", key_from: null, sensei_url: found.url };
      return;
    }
    const client = this.#client(found.key, found.url);
    const checked = await checkKey(client);
    if (!checked.ok) {
      // An unreachable Sensei may come back, so the client is kept and the watcher keeps trying.
      ctx.client = checked.state === "unreachable" ? client : null;
      ctx.signIn = { state: checked.state, sentence: checked.sentence, key_from: found.from, sensei_url: found.url };
      return;
    }
    ctx.client = client;
    ctx.me = checked.me;
    const name = checked.me?.person?.name;
    ctx.signIn = { state: "ok", sentence: name ? `Signed in to Sensei as ${name}.` : "Signed in to Sensei.", key_from: found.from, sensei_url: found.url };
    await this.abilities();
  }

  /** Asks Sensei again what it can do. */
  async abilities(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx.client || ctx.demo) return;
    const fate = ctx.have.pull_request_fate;
    const found = await detectAll(ctx.client);
    ctx.have = found.have;
    ctx.have.pull_request_fate ??= fate;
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
  }

  close(): void {
    this.watcher.stop();
    this.#stopFolder?.();
    this.ctx.hub.close();
    this.ctx.telemetry.save();
  }
}
