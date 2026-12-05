/**
 * The team of a Genba on a server: who is signed in, what each may do, and
 * the Sensei key each person's own writes go out with.
 *
 * Nothing a person holds leaves this file in the clear. A key and a refresh
 * token are opened only to make the call that needs them, and are kept
 * encrypted in the data folder. A refusal made here is a code and a
 * sentence of Genba's own.
 */
import type { FetchLike } from "@senselab-ai/sensei";
import type { TeamPerson, TeamState } from "../data/state.js";
import type { Context } from "../engine/context.js";
import { Refusal } from "../refusal.js";
import type { SenseiClient } from "../sensei/client.js";
import { toProblem, type SenseiProblem } from "../sensei/errors.js";
import type { Me } from "../sensei/types.js";
import { levelHere, levelOnSensei, mayDo, refusalWords, type PersonLevel, type Viewer } from "../shared/team.js";
import * as oauth from "../signin/oauth.js";
import type { ServerConfig } from "./config.js";
import { hashOf, newSessionId, Sealer } from "./seal.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The most people kept as signed in. */
export const TEAM_MOST = 200;
/** The most sessions one person has at once: the oldest goes. */
export const SESSIONS_EACH = 5;
/** How long a session lasts. */
export const SESSION_FOR_MS = 30 * DAY;
/** How long a sign-in may take, from the button to Sensei's answer. */
export const FLOW_FOR_MS = 10 * MINUTE;
/** What a person may do is read again from Sensei after this long, when they use Genba. */
export const ROLE_EVERY_MS = 5 * MINUTE;
/** Before a change only an admin may make, it is read again when it is older than this. */
export const ROLE_FRESH_MS = 30_000;
/** A key is made again when it has less than this left. */
export const RENEW_BEFORE_MS = 7 * DAY;
/** After a renewal that Sensei could not be reached for, the next is tried after this long. */
const RENEW_AGAIN_MS = 10 * MINUTE;

const SIGN_IN_AGAIN = "Your sign-in to Sensei is over. Sign in again.";

export interface TeamOptions {
  config: ServerConfig;
  /** Sensei's base address. */
  sensei: string;
  /** For tests and the demo: how Sensei is reached. */
  fetch?: FetchLike;
  /** For the demo: where a browser reaches Sensei's own page. */
  senseiPages?: string;
  /** Makes a client for a person's key. */
  clientFor: (key: string) => SenseiClient;
}

interface Flow {
  state: string;
  verifier: string;
  next: string;
  until: number;
}

interface Held {
  key: string;
  refresh: string;
}

/** A session as the server holds it for one request. */
export interface Seat extends Viewer {
  /** The hash the session is kept by. */
  session: string;
  /** The token a page of this session sends with a write. */
  token: string;
}

const signInAgain = (): Refusal => new Refusal("sign_in_again", SIGN_IN_AGAIN, 401);

/** What the sign-in refuses with beside what Sensei's own sign-in can say: each code and its one sentence. */
const REFUSALS = {
  sign_in_over: "This sign-in took too long, or was started in another browser. Sign in again.",
  sign_in_other: "This answer from Sensei is not for the sign-in this browser started. Sign in again.",
  sign_in_not_ready: "Genba does not know which account its own Sensei key is of yet, so nobody can sign in. Whoever runs it checks SENSEI_API_KEY.",
  other_account: "You are of another account on Sensei than this Genba, so it cannot let you in. Sign in with a person of its account.",
  other_project: "Your key on Sensei is for another project than the one this Genba works for. An admin makes that project the account's default, then you sign in again.",
  team_full: `This Genba holds ${TEAM_MOST} people, and all of them are signed in. Someone signs out first.`,
  sign_in_too_often: "Too many sign-ins came from here. Wait a minute, then sign in again.",
  sign_in_again: SIGN_IN_AGAIN,
} as const;

/**
 * The sentence for a sign-in that was refused, by its code. The sign-in page
 * is given only a code in its address, and reads the sentence from here: a
 * page never shows words that came in an address.
 */
export function signInSentence(code: string): string | null {
  if (Object.hasOwn(REFUSALS, code)) return REFUSALS[code as keyof typeof REFUSALS];
  const own = code.startsWith("sign_in_") ? code.slice("sign_in_".length) : "";
  return Object.hasOwn(oauth.SIGN_IN_SENTENCES, own) ? oauth.SIGN_IN_SENTENCES[own as oauth.SignInCode] : null;
}

/** Where to go after sign-in: a path of this Genba, or the floor. Never another site. */
export function safeNext(next: unknown): string {
  if (typeof next !== "string" || next.length > 500) return "/";
  // One slash, then no second slash or backslash: `//host` and `/\host` are other sites to a browser.
  if (!/^\/(?![/\\])/.test(next) || next.includes("\\") || [...next].some((sign) => sign.charCodeAt(0) < 32)) return "/";
  if (next.startsWith("/auth/") || next.startsWith("/api/")) return "/";
  return next;
}

export class Team {
  readonly config: ServerConfig;
  readonly sealer: Sealer;
  readonly #ctx: Context;
  readonly #server: oauth.OAuthServer;
  readonly #pages: string;
  readonly #clientFor: (key: string) => SenseiClient;
  /** When each person's level was last read from Sensei, on this machine's clock. Bounded by the people kept. */
  readonly #readAt = new Map<string, number>();
  readonly #reading = new Map<string, Promise<void>>();
  readonly #minting = new Map<string, Promise<void>>();
  readonly #renewTried = new Map<string, number>();
  readonly #clients = new Map<string, { kept: string; client: SenseiClient }>();
  #registering: Promise<oauth.OAuthClient> | null = null;
  /** Set when the secret is not the one the data was kept with. */
  notice: string | null = null;
  /** Told when a person's sessions end, so their open pages are closed. */
  onGone: (person: string) => void = () => undefined;

  constructor(ctx: Context, options: TeamOptions) {
    this.#ctx = ctx;
    this.config = options.config;
    this.sealer = new Sealer(options.config.secret);
    this.#server = { url: options.sensei, fetch: options.fetch };
    this.#pages = options.senseiPages ?? options.sensei;
    this.#clientFor = options.clientFor;
    this.#open();
  }

  get #now(): number {
    return this.#ctx.now().getTime();
  }

  /** Looks at what is kept. With another secret none of it opens: everyone signs in again, and nothing else is lost. */
  #open(): void {
    this.#ctx.data.changeTeam((team) => {
      if (team.check !== undefined && !this.sealer.checks(team.check)) {
        this.notice = "GENBA_SECRET is not the one this data was kept with, so everyone signs in again. Who was lowered and who is asked are kept.";
        team.client = null;
        team.sessions = {};
        for (const person of Object.values(team.people)) person.kept = null;
      }
      if (team.check === undefined || this.notice) team.check = this.sealer.check();
    });
  }

  // ---------------------------------------------------------------- Genba's own registration

  get redirect(): string {
    return oauth.redirectOf(this.config.url);
  }

  /** Genba's registration with Sensei: the one kept, or a new one. It is made once, also when two people sign in at once. */
  async #client(): Promise<oauth.OAuthClient> {
    const kept = this.#ctx.data.team().client;
    if (kept && kept.redirect === this.redirect && kept.sensei === this.#server.url) {
      const secret = this.sealer.open(kept.secret, "client");
      if (secret) return { id: kept.id, secret };
    }
    this.#registering ??= (async () => {
      try {
        const name = `Genba at ${this.config.host}`.slice(0, oauth.NAME_MAX);
        const client = await oauth.register(this.#server, name, this.redirect);
        this.#ctx.data.changeTeam((team) => {
          team.client = { id: client.id, secret: this.sealer.seal(client.secret, "client"), redirect: this.redirect, sensei: this.#server.url };
        });
        return client;
      } finally {
        this.#registering = null;
      }
    })();
    return this.#registering;
  }

  /** Forgets the registration, when Sensei says it does not know it. The next sign-in registers again. */
  #forgetClient(): void {
    this.#ctx.data.changeTeam((team) => {
      team.client = null;
    });
  }

  // ---------------------------------------------------------------- signing in

  /** Starts a sign-in: where to send the browser, and the cookie that holds what only this browser may answer with. */
  async begin(next: unknown): Promise<{ location: string; flow: string }> {
    const client = await this.#client().catch((thrown: unknown) => {
      throw refusalOf(thrown);
    });
    const pkce = oauth.newPkce();
    const flow: Flow = { state: oauth.newState(), verifier: pkce.verifier, next: safeNext(next), until: this.#now + FLOW_FOR_MS };
    const location = oauth.authorizeUrl({ url: this.#pages }, client, this.redirect, flow.state, pkce.challenge);
    return { location, flow: this.sealer.seal(JSON.stringify(flow), "flow") };
  }

  #flow(cookie: string | null): Flow | null {
    const opened = cookie ? this.sealer.open(cookie, "flow") : null;
    if (!opened) return null;
    try {
      const flow = JSON.parse(opened) as Flow;
      return typeof flow.state === "string" && typeof flow.verifier === "string" && flow.until > this.#now ? flow : null;
    } catch {
      return null;
    }
  }

  /**
   * Sensei sent the person back. Checks that this browser started it, changes
   * the code for a key in the person's name, and refuses a person of another
   * account. Answers the session to give the browser, and where to go.
   */
  async finish(query: URLSearchParams, flowCookie: string | null): Promise<{ session: string; next: string }> {
    const flow = this.#flow(flowCookie);
    if (!flow) throw new Refusal("sign_in_over", REFUSALS.sign_in_over, 400);
    const state = query.get("state") ?? "";
    if (!state || state !== flow.state) {
      throw new Refusal("sign_in_other", REFUSALS.sign_in_other, 400);
    }
    const error = query.get("error");
    if (error) throw refusalOf(oauth.callbackProblem(error));
    const code = query.get("code") ?? "";
    if (!code) throw refusalOf(new oauth.SignInProblem("not_expected", 0));

    let held: Held;
    let minted: oauth.MintedKey;
    let client: oauth.OAuthClient;
    try {
      client = await this.#client();
      const tokens = await oauth.exchange(this.#server, client, code, flow.verifier, this.redirect);
      minted = await oauth.mintKey(this.#server, tokens.access, this.#keyName());
      held = { key: minted.key, refresh: tokens.refresh };
    } catch (thrown) {
      if (thrown instanceof oauth.SignInProblem && thrown.code === "not_known") this.#forgetClient();
      throw refusalOf(thrown);
    }
    // From here Sensei holds a sign-in for this person: whatever goes wrong, it is taken back.
    const undo = async (): Promise<void> => {
      await oauth.revoke(this.#server, client, held.refresh).catch(() => undefined);
    };
    let me: Me;
    try {
      me = await this.#clientFor(held.key).me();
    } catch (thrown) {
      await undo();
      throw unreachable(toProblem(thrown, held.key));
    }
    const id = me.person?.id ?? minted.person.id;
    const refused = this.#otherAccount(me) ?? (id ? null : new Refusal("sign_in_not_expected", oauth.SIGN_IN_SENTENCES.not_expected, 502));
    if (refused || !id) {
      await undo();
      throw refused;
    }
    const before = this.#held(id);
    const now = this.#now;
    const session = newSessionId();
    const full = this.#ctx.data.changeTeam((team) => {
      if (!team.people[id] && !this.#room(team)) return true;
      const was = team.people[id];
      team.people[id] = {
        ...was,
        id,
        name: cutName(me.person?.name ?? minted.person.name),
        kept: this.sealer.seal(JSON.stringify(held), `person:${id}`),
        key_until: minted.expires_at,
        role: me.person?.role ?? null,
        can: { change: me.can?.change === true, admin: me.can?.admin === true },
        read_at: new Date(now).toISOString(),
        since: was?.since ?? new Date(now).toISOString(),
      };
      this.#seat(team, id, session, now);
      return false;
    });
    if (full) {
      await undo();
      throw new Refusal("team_full", REFUSALS.team_full, 409);
    }
    this.#readAt.set(id, now);
    this.#clients.delete(id);
    // The sign-in this one replaces is taken back on Sensei, so a person has one key here.
    if (before && before.refresh !== held.refresh) void oauth.revoke(this.#server, client, before.refresh).catch(() => undefined);
    this.#ctx.telemetry.record("team.signed_in", {}, { level: this.levelOf(id), people: this.signedIn() });
    this.#ctx.hub.changed("team", "settings");
    return { session: this.sealer.sign(session), next: flow.next };
  }

  /** The name Sensei shows for the key, on its Keys page. */
  #keyName(): string {
    return `Genba at ${this.config.host}`.slice(0, oauth.NAME_MAX);
  }

  /** Why a person is not of this Genba's account or project. Null: they are. */
  #otherAccount(me: Me): Refusal | null {
    const own = this.#ctx.me;
    const account = own?.account?.id ?? null;
    if (!account) return new Refusal("sign_in_not_ready", REFUSALS.sign_in_not_ready, 503);
    // The sentence names nothing of this Genba's account: the one reading it is not of it.
    if (me.account?.id !== account) return new Refusal("other_account", REFUSALS.other_account, 403);
    const project = own?.project?.id ?? null;
    if (project && me.project?.id && me.project.id !== project) return new Refusal("other_project", REFUSALS.other_project, 403);
    return null;
  }

  /** True when one more person fits. People who are not signed in any more make room first. */
  #room(team: TeamState): boolean {
    const people = Object.values(team.people);
    if (people.length < TEAM_MOST) return true;
    const seated = new Set(Object.values(team.sessions).map((one) => one.person));
    const gone = people.filter((one) => !seated.has(one.id)).sort((one, other) => one.read_at.localeCompare(other.read_at))[0];
    if (!gone) return false;
    delete team.people[gone.id];
    return true;
  }

  /** Adds a session for a person. Ended ones go, and the oldest when a person has too many. */
  #seat(team: TeamState, person: string, session: string, now: number): void {
    for (const [hash, one] of Object.entries(team.sessions)) {
      if (Date.parse(one.until) <= now) delete team.sessions[hash];
    }
    const own = Object.entries(team.sessions)
      .filter(([, one]) => one.person === person)
      .sort(([, one], [, other]) => one.made.localeCompare(other.made));
    while (own.length >= SESSIONS_EACH) delete team.sessions[(own.shift() as [string, unknown])[0]];
    team.sessions[hashOf(session)] = { person, made: new Date(now).toISOString(), until: new Date(now + SESSION_FOR_MS).toISOString() };
  }

  // ---------------------------------------------------------------- who is there

  #held(id: string): Held | null {
    const kept = this.#ctx.data.team().people[id]?.kept;
    const opened = kept ? this.sealer.open(kept, `person:${id}`) : null;
    if (!opened) return null;
    try {
      const held = JSON.parse(opened) as Held;
      return typeof held.key === "string" && typeof held.refresh === "string" ? held : null;
    } catch {
      return null;
    }
  }

  /** How many people are signed in now. */
  signedIn(): number {
    const team = this.#ctx.data.team();
    const now = this.#now;
    return new Set(Object.values(team.sessions).filter((one) => Date.parse(one.until) > now && team.people[one.person]?.kept).map((one) => one.person)).size;
  }

  levelOf(id: string): PersonLevel {
    const team = this.#ctx.data.team();
    return levelHere(levelOnSensei(team.people[id]?.can), team.lowered[id] !== undefined);
  }

  /** The session a cookie is of, without asking Sensei anything. Null: there is none, it ended, or its person signs in again. */
  seatOf(cookie: string | null): Seat | null {
    const session = cookie ? this.sealer.unsign(cookie) : null;
    if (!session) return null;
    const hash = hashOf(session);
    const team = this.#ctx.data.team();
    const kept = team.sessions[hash];
    if (!kept || Date.parse(kept.until) <= this.#now) return null;
    const person = team.people[kept.person];
    if (!person?.kept) return null;
    const lowered = team.lowered[person.id] !== undefined;
    const onSensei = levelOnSensei(person.can);
    return {
      id: person.id,
      name: person.name,
      role: person.role,
      level: levelHere(onSensei, lowered),
      lowered: lowered && onSensei === "answer",
      session: hash,
      token: this.sealer.token(hash),
    };
  }

  /**
   * The person a request is from, with what they may do read from Sensei
   * when the last reading is old. `needs` is the level of what they ask for:
   * a change only an admin may make is checked against a fresh reading.
   */
  async seat(cookie: string | null, needs: PersonLevel = "see"): Promise<Seat | null> {
    const seat = this.seatOf(cookie);
    if (!seat) return null;
    const age = this.#now - (this.#readAt.get(seat.id) ?? -Infinity);
    const limit = needs === "change" ? ROLE_FRESH_MS : ROLE_EVERY_MS;
    // A clock put back counts as due.
    if (age >= limit || age < 0) {
      try {
        await this.readRole(seat.id);
      } catch (thrown) {
        if (thrown instanceof Refusal && thrown.code === "sign_in_again") return null;
        // Sensei cannot be reached. What only an admin may do waits until it can. The rest goes by the last reading.
        if (needs === "change") throw new Refusal("sensei_unreachable", "Genba cannot reach Sensei to check what you may do. Try again in a moment.", 503);
      }
    }
    this.#renewEarly(seat.id);
    return this.seatOf(cookie);
  }

  /** Reads from Sensei what a person may do, with their own key. One reading at a time for a person. */
  readRole(id: string): Promise<void> {
    const going = this.#reading.get(id);
    if (going) return going;
    const reading = (async () => {
      const me = await this.as(id, (client) => client.me(), false);
      this.#readAt.set(id, this.#now);
      const can = { change: me.can?.change === true, admin: me.can?.admin === true };
      const name = cutName(me.person?.name ?? null);
      const role = me.person?.role ?? null;
      const kept = this.#ctx.data.team().people[id];
      if (!kept || (kept.can.change === can.change && kept.can.admin === can.admin && kept.name === name && kept.role === role)) return;
      this.#ctx.data.changeTeam((team) => {
        const person = team.people[id];
        if (person) team.people[id] = { ...person, can, name, role, read_at: new Date(this.#now).toISOString() };
      });
      this.#ctx.hub.changed("team", "session");
    })().finally(() => this.#reading.delete(id));
    this.#reading.set(id, reading);
    return reading;
  }

  // ---------------------------------------------------------------- a person's own key

  #clientOf(id: string): SenseiClient {
    const kept = this.#ctx.data.team().people[id]?.kept;
    const cached = this.#clients.get(id);
    if (kept && cached?.kept === kept) return cached.client;
    const held = this.#held(id);
    if (!kept || !held) throw signInAgain();
    const client = this.#clientFor(held.key);
    this.#clients.set(id, { kept, client });
    return client;
  }

  /**
   * Does `work` with a person's own key, and with nobody else's. When
   * Sensei does not take the key, a new one is made with the refresh token
   * and the work is done once more. When that fails too, the person is
   * asked to sign in again. A refusal for the role reads the role again.
   */
  async as<T>(id: string, work: (client: SenseiClient) => Promise<T>, rereadOnRefusal = true): Promise<T> {
    try {
      return await work(this.#clientOf(id));
    } catch (thrown) {
      if (thrown instanceof Refusal) throw thrown;
      const problem = toProblem(thrown, "");
      if (problem.status === 401) {
        await this.mint(id);
        try {
          return await work(this.#clientOf(id));
        } catch (again) {
          if (again instanceof Refusal) throw again;
          const second = toProblem(again, "");
          if (second.status !== 401) throw second;
          this.#gone(id);
          throw signInAgain();
        }
      }
      if (problem.status === 403 && rereadOnRefusal) {
        // Sensei refused what Genba let through: what the person may do has changed.
        this.#readAt.delete(id);
        await this.readRole(id).catch(() => undefined);
        const level = this.levelOf(id);
        if (level === "see") throw this.refuse(this.seatFor(id), "answer");
      }
      throw problem;
    }
  }

  /** Makes a new key for a person with their refresh token. One at a time for a person. */
  mint(id: string): Promise<void> {
    const going = this.#minting.get(id);
    if (going) return going;
    const minting = (async () => {
      const held = this.#held(id);
      if (!held) throw signInAgain();
      try {
        const client = await this.#client();
        const tokens = await oauth.refresh(this.#server, client, held.refresh);
        const minted = await oauth.mintKey(this.#server, tokens.access, this.#keyName());
        this.#ctx.data.changeTeam((team) => {
          const person = team.people[id];
          if (!person) return;
          team.people[id] = { ...person, kept: this.sealer.seal(JSON.stringify({ key: minted.key, refresh: tokens.refresh } satisfies Held), `person:${id}`), key_until: minted.expires_at };
        });
        this.#clients.delete(id);
      } catch (thrown) {
        if (thrown instanceof oauth.SignInProblem && !thrown.passing) {
          if (thrown.code === "not_known") this.#forgetClient();
          this.#gone(id);
          throw signInAgain();
        }
        if (thrown instanceof Refusal) throw thrown;
        throw new Refusal("sensei_unreachable", "Genba cannot reach Sensei to renew your sign-in. Try again in a moment.", 503);
      }
    })().finally(() => this.#minting.delete(id));
    this.#minting.set(id, minting);
    return minting;
  }

  /** Makes a new key before the one kept ends, without making anyone wait for it. */
  #renewEarly(id: string): void {
    const until = Date.parse(this.#ctx.data.team().people[id]?.key_until ?? "");
    if (!Number.isFinite(until) || until - this.#now > RENEW_BEFORE_MS) return;
    const tried = this.#renewTried.get(id) ?? -Infinity;
    if (this.#now - tried < RENEW_AGAIN_MS && this.#now >= tried) return;
    this.#renewTried.set(id, this.#now);
    void this.mint(id).then(
      () => this.#renewTried.delete(id),
      () => undefined,
    );
  }

  /** A person's sign-in is over: what Genba holds of it is dropped. Who they are, their level and who is asked stay. */
  #gone(id: string): void {
    this.#ctx.data.changeTeam((team) => {
      const person = team.people[id];
      if (person) team.people[id] = { ...person, kept: null };
      for (const [hash, one] of Object.entries(team.sessions)) if (one.person === id) delete team.sessions[hash];
    });
    this.#forget(id);
    this.#ctx.hub.changed("team", "session");
    this.onGone(id);
  }

  #forget(id: string): void {
    this.#clients.delete(id);
    this.#readAt.delete(id);
    this.#renewTried.delete(id);
  }

  // ---------------------------------------------------------------- signing out

  /**
   * Signs a session out. The person's last session takes the sign-in back
   * on Sensei too, which switches their key off. Genba forgets either way,
   * also when Sensei cannot be reached.
   */
  async signOut(seat: Seat): Promise<{ reached: boolean }> {
    const team = this.#ctx.data.team();
    const now = this.#now;
    const others = Object.entries(team.sessions).some(([hash, one]) => one.person === seat.id && hash !== seat.session && Date.parse(one.until) > now);
    let reached = true;
    if (others) {
      this.#ctx.data.changeTeam((kept) => {
        delete kept.sessions[seat.session];
      });
    } else {
      const held = this.#held(seat.id);
      // Forgotten first: whatever Sensei answers, nothing of the sign-in is left here.
      this.#ctx.data.changeTeam((kept) => {
        const person = kept.people[seat.id];
        if (person) kept.people[seat.id] = { ...person, kept: null };
        for (const [hash, one] of Object.entries(kept.sessions)) if (one.person === seat.id) delete kept.sessions[hash];
      });
      this.#forget(seat.id);
      if (held) {
        try {
          await oauth.revoke(this.#server, await this.#client(), held.refresh);
        } catch {
          reached = false;
        }
      }
      this.onGone(seat.id);
    }
    this.#ctx.telemetry.record("team.signed_out", {}, { reached });
    this.#ctx.hub.changed("team", "settings");
    return { reached };
  }

  // ---------------------------------------------------------------- levels

  /** A seat for a person by their id, for a refusal made outside a request. */
  seatFor(id: string): Pick<Seat, "id" | "level" | "lowered"> {
    const team = this.#ctx.data.team();
    const onSensei = levelOnSensei(team.people[id]?.can);
    const lowered = team.lowered[id] !== undefined && onSensei === "answer";
    return { id, level: levelHere(onSensei, lowered), lowered };
  }

  /** The names of the people who can change things, to say who to ask. */
  admins(): string[] {
    const team = this.#ctx.data.team();
    const names = new Set<string>();
    for (const one of Object.values(team.people)) if (one.can.admin && one.name) names.add(one.name);
    for (const one of this.#ctx.people?.all ?? []) if (one.admin && one.name) names.add(one.name);
    return [...names].sort((one, other) => one.localeCompare(other));
  }

  /** What a person reads when their level is not enough: who can do it. */
  cannot(seat: Pick<Seat, "id" | "lowered">, needs: PersonLevel): string {
    const admins = this.admins().filter((name) => name !== this.#ctx.data.team().people[seat.id]?.name);
    return refusalWords(needs, seat.lowered, admins);
  }

  /** The refusal for a person whose level is not enough. It says who can. */
  refuse(seat: Pick<Seat, "id" | "level" | "lowered">, needs: PersonLevel): Refusal {
    this.#ctx.telemetry.record("team.refused", {}, { needs, has: seat.level });
    return new Refusal("level_too_low", this.cannot(seat, needs), 403);
  }

  /** Throws when a person's level is not enough for what they ask. */
  must(seat: Seat, needs: PersonLevel): void {
    if (!mayDo(seat.level, needs)) throw this.refuse(seat, needs);
  }

  /** What Sensei says a person may do, from who signed in here and from Sensei's list of people. */
  onSensei(id: string): PersonLevel | null {
    const kept = this.#ctx.data.team().people[id];
    if (kept) return levelOnSensei(kept.can);
    const listed = this.#ctx.people?.all.find((one) => one.id === id);
    return listed ? (listed.admin ? "change" : listed.can_answer ? "answer" : "see") : null;
  }

  /**
   * An admin lowers a developer to seeing only, or puts them back. An admin
   * on Sensei is not lowered here, so someone can always change things.
   */
  lower(id: string, to: "see" | "answer"): { level: PersonLevel; sentence: string } {
    const kept: TeamPerson | undefined = this.#ctx.data.team().people[id];
    const listed = this.#ctx.people?.all.find((one) => one.id === id);
    if (!kept && !listed) throw new Refusal("not_found", "Genba does not have this person.", 404);
    const name = kept?.name ?? listed?.name ?? "This person";
    const onSensei = this.onSensei(id);
    if (onSensei === "change") {
      throw new Refusal("admin_stays", `${name} is an admin on Sensei, and an admin is not lowered here. Change the role on Sensei instead.`, 409);
    }
    if (onSensei === "see") {
      throw new Refusal("already_sees", `${name} can only see already. Sensei gives a developer or an admin more.`, 409);
    }
    const was = this.#ctx.data.team().lowered[id] !== undefined;
    this.#ctx.data.changeTeam((team) => {
      if (to === "see") team.lowered[id] ??= { at: new Date(this.#now).toISOString() };
      else delete team.lowered[id];
    });
    if (was !== (to === "see")) this.#ctx.telemetry.record("team.level_lowered", {}, { to });
    this.#ctx.hub.changed("team", "session", "needs_you");
    return { level: to, sentence: to === "see" ? `${name} can only see now.` : `${name} can answer and send items again.` };
  }
}

function cutName(name: string | null | undefined): string | null {
  const text = typeof name === "string" ? name.trim() : "";
  return text ? text.slice(0, 120) : null;
}

/** A refusal a person can read, from anything the sign-in threw. Never what Sensei sent. */
function refusalOf(thrown: unknown): Refusal {
  if (thrown instanceof Refusal) return thrown;
  if (thrown instanceof oauth.SignInProblem) {
    const status = thrown.passing ? 503 : thrown.code === "denied" || thrown.code === "role_cannot_connect" ? 403 : 400;
    return new Refusal(`sign_in_${thrown.code}`, thrown.message, status);
  }
  return new Refusal("sign_in_not_expected", oauth.SIGN_IN_SENTENCES.not_expected, 502);
}

function unreachable(problem: SenseiProblem): Refusal {
  if (problem.passing) return new Refusal("sign_in_unreachable", oauth.SIGN_IN_SENTENCES.unreachable, 503);
  return new Refusal("sign_in_not_expected", oauth.SIGN_IN_SENTENCES.not_expected, 502);
}
