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
import type { TeamEnded, TeamPerson, TeamState } from "../data/state.js";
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
export const RENEW_AGAIN_MS = 10 * MINUTE;
/** What Sensei's discovery documents said is used this long before they are read again. */
export const FOUND_FOR_MS = 60 * MINUTE;
/** Before a browser is sent to Sensei to sign in, they are read again when the last reading is older than this. */
export const FOUND_TO_GO_MS = MINUTE;
/** A Sensei with sign-in off, or one that could not be read, is asked again after this long, and not before. */
export const OFF_FOR_MS = 20_000;
/** After Sensei could not make a key for now and named no time, a person's next key is asked for after this long, and not before. */
export const MINT_AGAIN_MS = 10_000;
/** Why a sign-in ended is kept for the person's browser this long, and for this many sessions. */
const ENDED_FOR_MS = DAY;
const ENDED_MOST = 1000;
/** How long the sign-in page waits for Sensei to say whether sign-in is on, before it is answered with what is known. */
const LOOK_WAIT_MS = 2500;
/** A project's name in a sentence is cut at this. */
const PROJECT_NAME_MOST = 80;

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

const signInAgain = (sentence: string = SIGN_IN_AGAIN): Refusal => new Refusal("sign_in_again", sentence, 401);

/** A sign-in that was refused, with what its sentence needs beside the code: sealed, for the address the person lands on. */
export class SignInRefusal extends Refusal {
  readonly note: string;

  constructor(code: string, sentence: string, status: number, note: string) {
    super(code, sentence, status);
    this.note = note;
  }
}

/**
 * The sentence for a key that is not for this Genba's project. A key the
 * sign-in makes is always for the account's default project, so it says
 * which project this Genba works for, which one the key is for, and both
 * ways out. `own` and `theirs` are names; null: not known, or there is none.
 */
export function projectSentence(code: "other_project" | "no_project", own: string | null, theirs: string | null): string {
  const works = own ? `This Genba works for the project ${own}` : "This Genba works for one project";
  const mine = own ?? "this Genba's project";
  if (code === "no_project") {
    return `${works}, and the key Sensei gives at sign-in is for no project, because the account has no default project. An admin makes ${mine} the default project on Sensei, then you sign in again.`;
  }
  const key = theirs ? `${theirs}, the account's default project` : "another project, the account's default";
  return `${works}, and the key Sensei gives at sign-in is for ${key}. Whoever runs this Genba gives it a key of the default project, or an admin makes ${mine} the default project on Sensei. Then you sign in again.`;
}

/** What the sign-in refuses with beside what Sensei's own sign-in can say: each code and its one sentence. */
const REFUSALS = {
  sign_in_over: "This sign-in took too long, or was started in another browser. Sign in again.",
  sign_in_other: "This answer from Sensei is not for the sign-in this browser started. Sign in again.",
  sign_in_not_ready: "Genba does not know which account its own Sensei key is of yet, so nobody can sign in. Whoever runs it checks SENSEI_API_KEY.",
  other_account: "You are of another account on Sensei than this Genba, so it cannot let you in. Sign in with a person of its account.",
  sign_in_used: "This answer from Sensei was used already. If you are not signed in, sign in again.",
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
  // Said without a name: whoever types this address is told nothing of this Genba.
  if (code === "other_project" || code === "no_project") return projectSentence(code, null, null);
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
  readonly #pages: string | null;
  readonly #clientFor: (key: string) => SenseiClient;
  /** When each person's level was last read from Sensei, on this machine's clock. Bounded by the people kept. */
  readonly #readAt = new Map<string, number>();
  readonly #reading = new Map<string, Promise<void>>();
  readonly #minting = new Map<string, Promise<void>>();
  readonly #renewTried = new Map<string, number>();
  readonly #clients = new Map<string, { kept: string; client: SenseiClient }>();
  #registering: Promise<oauth.OAuthClient> | null = null;
  /** What Sensei's discovery documents said, and when. */
  #found: { at: number; found: oauth.Found } | null = null;
  /** The last reading of them that failed, and when: Sensei is not asked again at once. */
  #failed: { at: number; problem: oauth.SignInProblem } | null = null;
  #finding: Promise<oauth.Found> | null = null;
  /** The answers from Sensei being worked on, by their state, and the ones that were: a code goes to Sensei once. */
  readonly #finishing = new Map<string, Promise<{ session: string; next: string }>>();
  readonly #used = new Map<string, number>();
  /** Sign-ins are completed one at a time, so two of one person end with the key and the token Sensei holds last. */
  #turn: Promise<unknown> = Promise.resolve();
  /** For each person, until when no new key is asked for, and what is said meanwhile. */
  readonly #mintAfter = new Map<string, { from: number; until: number; code: oauth.SignInCode }>();
  /** Set when the secret is not the one the data was kept with. */
  notice: string | null = null;
  /** Told when a person's sessions end, so their open pages are closed. */
  onGone: (person: string) => void = () => undefined;

  constructor(ctx: Context, options: TeamOptions) {
    this.#ctx = ctx;
    this.config = options.config;
    this.sealer = new Sealer(options.config.secret);
    this.#server = { url: options.sensei, fetch: options.fetch };
    this.#pages = options.senseiPages ?? null;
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

  // ---------------------------------------------------------------- where Sensei's sign-in is

  /**
   * What Sensei's discovery documents say, read once an hour. A Sensei that
   * has sign-in off, or cannot be read, is asked again after twenty
   * seconds and not before, however many people look at the sign-in page.
   * `pressed`: a person pressed the button. A Sensei that could not be
   * reached a moment ago is then asked again; one that has sign-in off is not.
   * And before a browser is sent away, a reading older than a minute is
   * made again: a Sensei that turned sign-in off since would show the
   * person a bare "not found" of its own, and Genba would not hear of it.
   * When Sensei does not answer that reading, the one in hand is used.
   */
  #find(pressed = false): Promise<oauth.Found> {
    const now = this.#now;
    const within = (at: number, span: number): boolean => now >= at && now - at < span;
    const kept = this.#found && within(this.#found.at, FOUND_FOR_MS) ? this.#found : null;
    if (kept && !(pressed && !within(kept.at, FOUND_TO_GO_MS))) return Promise.resolve(kept.found);
    if (this.#failed && within(this.#failed.at, OFF_FOR_MS) && !(pressed && this.#failed.problem.code !== "off")) return Promise.reject(this.#failed.problem);
    this.#finding ??= (async () => {
      try {
        const found = await oauth.discover(this.#server);
        this.#found = { at: this.#now, found };
        this.#failed = null;
        return found;
      } catch (thrown) {
        const problem = thrown instanceof oauth.SignInProblem ? thrown : new oauth.SignInProblem("not_expected", 0);
        if (kept && problem.code !== "off") return kept.found;
        this.#failed = { at: this.#now, problem };
        this.#found = null;
        throw problem;
      } finally {
        this.#finding = null;
      }
    })();
    return this.#finding;
  }

  /** Sensei answered a route of the sign-in with "not found": sign-in was turned off there since the documents were read. */
  #seen(thrown: unknown): void {
    if (!(thrown instanceof oauth.SignInProblem) || thrown.code !== "off") return;
    this.#failed = { at: this.#now, problem: thrown };
    this.#found = null;
  }

  /**
   * True when this Sensei has sign-in turned off, read from Sensei when the
   * last reading is old. It never throws, and it does not keep a page
   * waiting for a Sensei that does not answer.
   */
  async signInOff(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    const looked = this.#find().then(
      () => undefined,
      () => undefined,
    );
    const tired = new Promise<void>((done) => {
      timer = setTimeout(done, LOOK_WAIT_MS);
      timer.unref();
    });
    await Promise.race([looked, tired]);
    clearTimeout(timer);
    return this.#failed?.problem.code === "off";
  }

  /** What the sign-in page and the server's first lines say of a Sensei with sign-in off. */
  readonly offSentence: string = oauth.SIGN_IN_SENTENCES.off;

  /** Where a browser reaches an address of Sensei's. The demo keeps its made-up Sensei's pages under Genba's own address. */
  #browser(address: string): string {
    if (this.#pages === null) return address;
    const url = new URL(address);
    return `${this.#pages}${url.pathname}`;
  }

  // ---------------------------------------------------------------- Genba's own registration

  get redirect(): string {
    return oauth.redirectOf(this.config.url);
  }

  /** Genba's registration with Sensei: the one kept, or a new one. It is made once, also when two people sign in at once. */
  async #client(found: oauth.Found): Promise<oauth.OAuthClient> {
    const kept = this.#ctx.data.team().client;
    // One made for another address, another Sensei or other scopes is not used: Sensei refuses a scope a client did not register for.
    if (kept && kept.redirect === this.redirect && kept.sensei === this.#server.url && kept.scope === oauth.SCOPES) {
      const secret = this.sealer.open(kept.secret, "client");
      if (secret) return { id: kept.id, secret };
    }
    this.#registering ??= (async () => {
      try {
        const client = await oauth.register(this.#server, found, this.#keyName(), this.redirect);
        this.#ctx.data.changeTeam((team) => {
          team.client = { id: client.id, secret: this.sealer.seal(client.secret, "client"), redirect: this.redirect, sensei: this.#server.url, scope: oauth.SCOPES };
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
    let found: oauth.Found;
    let client: oauth.OAuthClient;
    try {
      found = await this.#find(true);
      client = await this.#client(found);
    } catch (thrown) {
      this.#seen(thrown);
      throw refusalOf(thrown);
    }
    const pkce = oauth.newPkce();
    const flow: Flow = { state: oauth.newState(), verifier: pkce.verifier, next: safeNext(next), until: this.#now + FLOW_FOR_MS };
    const location = oauth.authorizeUrl({ authorize: this.#browser(found.authorize), resource: found.resource }, client, this.redirect, flow.state, pkce.challenge);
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

  /** Where the sign-in a cookie holds was going. A cookie that is not this Genba's, or is too old, was going nowhere. */
  nextOf(flowCookie: string | null): string {
    return safeNext(this.#flow(flowCookie)?.next);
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
    // The same answer arriving twice, together or later: Sensei takes a code once, and takes the whole sign-in back
    // when one comes a second time. So the second shares what the first is doing, or is refused here.
    const going = this.#finishing.get(state);
    if (going) return going;
    if (this.#used.has(state)) throw new Refusal("sign_in_used", REFUSALS.sign_in_used, 400);
    this.#use(state, flow.until);
    const done = this.#inTurn(() => this.#complete(flow, code));
    this.#finishing.set(state, done);
    try {
      return await done;
    } finally {
      this.#finishing.delete(state);
    }
  }

  /**
   * Remembers a state as used until its sign-in would have lapsed anyway.
   * The server takes 300 answers a minute and a sign-in lasts ten, so there
   * are never more than a few thousand.
   */
  #use(state: string, until: number): void {
    const now = this.#now;
    for (const [one, lapses] of this.#used) if (lapses <= now) this.#used.delete(one);
    this.#used.set(state, until);
  }

  /** Does `work` after every sign-in that came before it is done, whatever became of those. */
  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.#turn.then(work, work);
    this.#turn = mine.catch(() => undefined);
    return mine;
  }

  /** The code for tokens, a token for a key, and the person seated. */
  async #complete(flow: Flow, code: string): Promise<{ session: string; next: string }> {
    let held: Held;
    let minted: oauth.MintedKey;
    let client: oauth.OAuthClient;
    let found: oauth.Found;
    try {
      found = await this.#find();
      client = await this.#client(found);
      const tokens = await oauth.exchange(this.#server, found, client, code, flow.verifier, this.redirect);
      minted = await oauth.mintKey(this.#server, tokens.access, this.#keyName());
      held = { key: minted.key, refresh: tokens.refresh };
    } catch (thrown) {
      this.#seen(thrown);
      if (thrown instanceof oauth.SignInProblem && thrown.code === "not_known") this.#forgetClient();
      throw refusalOf(thrown);
    }
    // From here Sensei holds a sign-in for this person: whatever goes wrong, it is taken back.
    const undo = async (): Promise<void> => {
      await oauth.revoke(this.#server, found, client, held.refresh).catch(() => undefined);
    };
    let me: Me;
    try {
      me = await this.#clientFor(held.key).me();
    } catch (thrown) {
      await undo();
      throw unreachable(toProblem(thrown, held.key));
    }
    const id = me.person?.id ?? minted.person.id;
    // The project is the one Sensei said the key is for. An older Sensei does not say: then it is read with the key.
    const project = minted.project !== undefined ? minted.project : me.project?.id ? { id: me.project.id, name: me.project.name } : undefined;
    const refused = this.#otherAccount(me) ?? this.#otherProject(project) ?? (id ? null : new Refusal("sign_in_not_expected", oauth.SIGN_IN_SENTENCES.not_expected, 502));
    if (refused || !id) {
      await undo();
      throw refused;
    }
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
    this.#mintAfter.delete(id);
    // Nothing is taken back on Sensei here. Sensei holds one sign-in for a person and a program: a second sign-in of
    // the same person is the same one, with a new refresh token and a new key, and the key before is off already.
    this.#ctx.telemetry.record("team.signed_in", {}, { level: this.levelOf(id), people: this.signedIn() });
    this.#ctx.hub.changed("team", "settings");
    return { session: this.sealer.sign(session), next: flow.next };
  }

  /** The name Sensei shows for this Genba, on its consent page and on its Keys page: its host, cut to what Sensei takes so that it reads. */
  #keyName(): string {
    return oauth.genbaName(this.config.host);
  }

  /** Why a person is not of this Genba's account. Null: they are. */
  #otherAccount(me: Me): Refusal | null {
    const own = this.#ctx.me;
    const account = own?.account?.id ?? null;
    if (!account) return new Refusal("sign_in_not_ready", REFUSALS.sign_in_not_ready, 503);
    // The sentence names nothing of this Genba's account: the one reading it is not of it.
    if (me.account?.id !== account) return new Refusal("other_account", REFUSALS.other_account, 403);
    return null;
  }

  /**
   * Whether a key is for another project than this Genba's, or for none.
   * Sensei makes a key for the account's default project at that moment
   * and takes no other: so this is asked at sign-in and at each renewal.
   * `undefined`: Sensei did not say which project the key is for.
   */
  #project(theirs: { id: string; name: string | null } | null | undefined): { code: "other_project" | "no_project"; theirs: string | null } | null {
    const own = this.#ctx.me?.project?.id ?? null;
    if (!own || theirs === undefined) return null;
    if (theirs === null) return { code: "no_project", theirs: null };
    return theirs.id === own ? null : { code: "other_project", theirs: cutName(theirs.name)?.slice(0, PROJECT_NAME_MOST) ?? null };
  }

  /** The refusal for it at sign-in. The person is of this Genba's account, so both projects are named. */
  #otherProject(theirs: { id: string; name: string | null } | null | undefined): Refusal | null {
    const other = this.#project(theirs);
    if (!other) return null;
    const note = this.sealer.seal(JSON.stringify({ theirs: other.theirs, until: this.#now + FLOW_FOR_MS }), "note");
    return new SignInRefusal(other.code, projectSentence(other.code, this.#ownProject, other.theirs), 403, note);
  }

  get #ownProject(): string | null {
    return cutName(this.#ctx.me?.project?.name)?.slice(0, PROJECT_NAME_MOST) ?? null;
  }

  /**
   * The sentence for a sign-in that was refused, by the code in the address
   * the person landed on. A sentence that names a project is said only with
   * the note Genba sealed for that person: without it, it names nothing.
   */
  sentenceOf(code: string, note: string | null): string | null {
    if ((code === "other_project" || code === "no_project") && note) {
      const opened = this.sealer.open(note, "note");
      try {
        const read = opened ? (JSON.parse(opened) as { theirs?: unknown; until?: unknown }) : null;
        if (read && typeof read.until === "number" && read.until > this.#now) {
          return projectSentence(code, this.#ownProject, typeof read.theirs === "string" ? read.theirs : null);
        }
      } catch {
        // Not a note of Genba's: the sentence without a name.
      }
    }
    return signInSentence(code);
  }

  /** The session id a cookie holds, when the cookie is one this Genba signed. */
  #sessionOf(cookie: string | null): string | null {
    return cookie ? this.sealer.unsign(cookie) : null;
  }

  /** Why the session of a cookie is over, when Genba ended it because Sensei ended the sign-in. Null: it did not. */
  endedSentence(cookie: string | null): string | null {
    const session = this.#sessionOf(cookie);
    const ended = session ? this.#ctx.data.team().ended[hashOf(session)] : undefined;
    if (!ended || this.#now - Date.parse(ended.at) >= ENDED_FOR_MS) return null;
    if (ended.why === "role") return oauth.SIGN_IN_SENTENCES.role_changed;
    if (ended.why === "project") return projectSentence(ended.theirs === undefined ? "other_project" : ended.theirs === null ? "no_project" : "other_project", this.#ownProject, ended.theirs ?? null);
    return SIGN_IN_AGAIN;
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
    const session = this.#sessionOf(cookie);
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
    // The key this call goes out with, as it is kept: a refusal that comes back after a new key was made asks for no other.
    const seen = this.#ctx.data.team().people[id]?.kept ?? null;
    try {
      return await work(this.#clientOf(id));
    } catch (thrown) {
      if (thrown instanceof Refusal) throw thrown;
      const problem = toProblem(thrown, "");
      if (problem.status === 401) {
        await this.mint(id, seen);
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

  /**
   * Makes a new key for a person with their refresh token. One at a time
   * for a person: requests that arrive together share one. `seen` is the
   * key a refused call went out with: when the one kept is another by now,
   * a new key is in hand and Sensei is not asked. After Sensei could not
   * make one for now, it is not asked again until the time it named.
   * `early`: the key in hand has not ended. A person whose role gets no
   * new key then stays with the one they have until it ends.
   */
  mint(id: string, seen?: string | null, early = false): Promise<void> {
    if (seen !== undefined && (this.#ctx.data.team().people[id]?.kept ?? null) !== seen) return Promise.resolve();
    const going = this.#minting.get(id);
    if (going) return going;
    const later = this.#mintAfter.get(id);
    if (later && this.#now >= later.from && this.#now < later.until) return Promise.reject(renewLater(later.code));
    const minting = (async () => {
      const kept = this.#ctx.data.team().people[id]?.kept ?? null;
      const held = this.#held(id);
      if (!held) throw signInAgain();
      try {
        const found = await this.#find();
        const client = await this.#client(found);
        const tokens = await oauth.refresh(this.#server, found, client, held.refresh);
        const minted = await oauth.mintKey(this.#server, tokens.access, this.#keyName());
        // The account's default project is another by now: this key is not for this Genba's work, and is not used.
        const other = this.#project(minted.project);
        if (other) {
          await oauth.revoke(this.#server, found, client, tokens.refresh).catch(() => undefined);
          this.#gone(id, { why: "project", theirs: other.theirs });
          throw signInAgain(projectSentence(other.code, this.#ownProject, other.theirs));
        }
        this.#ctx.data.changeTeam((team) => {
          const person = team.people[id];
          // The person signed in again meanwhile: what that sign-in kept is newer, and stays.
          if (!person || person.kept !== kept) return;
          team.people[id] = { ...person, kept: this.sealer.seal(JSON.stringify({ key: minted.key, refresh: tokens.refresh } satisfies Held), `person:${id}`), key_until: minted.expires_at };
        });
        this.#clients.delete(id);
        this.#mintAfter.delete(id);
      } catch (thrown) {
        if (thrown instanceof Refusal) throw thrown;
        this.#seen(thrown);
        if (thrown instanceof oauth.SignInProblem && !thrown.passing) {
          if (thrown.code === "not_known") this.#forgetClient();
          // The role is read by Sensei at this moment: one that cannot connect any more gets no new key.
          const role = thrown.code === "role_cannot_connect";
          // Asked before the key in hand ended: that key still reads, so the sign-in stays until it ends.
          // What the person may do is read again at their next request.
          if (role && early) {
            this.#readAt.delete(id);
            throw renewLater(thrown.code);
          }
          this.#gone(id, { why: role ? "role" : "over" });
          throw signInAgain(role ? oauth.SIGN_IN_SENTENCES.role_changed : SIGN_IN_AGAIN);
        }
        // For now only: the sign-in stays, and Sensei is asked again after the time it named, or ten seconds.
        const code = thrown instanceof oauth.SignInProblem ? thrown.code : "unreachable";
        const wait = thrown instanceof oauth.SignInProblem && thrown.code === "busy" ? thrown.wait * 1000 : MINT_AGAIN_MS;
        this.#mintAfter.set(id, { from: this.#now, until: this.#now + wait, code });
        throw renewLater(code);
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
    void this.mint(id, undefined, true).then(
      () => this.#renewTried.delete(id),
      () => undefined,
    );
  }

  /**
   * A person's sign-in is over: what Genba holds of it is dropped. Who they
   * are, their level and who is asked stay. Why it ended is kept for each
   * of their browsers, so the sign-in page can say it once they come back.
   */
  #gone(id: string, why: Omit<TeamEnded, "at"> = { why: "over" }): void {
    const now = this.#now;
    this.#ctx.data.changeTeam((team) => {
      const person = team.people[id];
      if (person) team.people[id] = { ...person, kept: null };
      for (const [hash, one] of Object.entries(team.ended)) if (now - Date.parse(one.at) >= ENDED_FOR_MS) delete team.ended[hash];
      for (const [hash, one] of Object.entries(team.sessions)) {
        if (one.person !== id) continue;
        delete team.sessions[hash];
        delete team.ended[hash];
        team.ended[hash] = { ...why, at: new Date(now).toISOString() };
      }
      const kept = Object.keys(team.ended);
      for (const old of kept.slice(0, Math.max(0, kept.length - ENDED_MOST))) delete team.ended[old];
    });
    this.#forget(id);
    this.#ctx.hub.changed("team", "session");
    this.onGone(id);
  }

  #forget(id: string): void {
    this.#clients.delete(id);
    this.#readAt.delete(id);
    this.#renewTried.delete(id);
    this.#mintAfter.delete(id);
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
          const found = await this.#find();
          await oauth.revoke(this.#server, found, await this.#client(found), held.refresh);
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

  /**
   * What Sensei says a person may do. For someone signed in here it is what
   * their own key last read. For anyone else it is the newer of that and
   * Sensei's list of the project's people.
   */
  onSensei(id: string): PersonLevel | null {
    const kept = this.#ctx.data.team().people[id];
    const people = this.#ctx.people;
    const listed = people?.all.find((one) => one.id === id);
    const fromList: PersonLevel | null = listed ? (listed.admin ? "change" : listed.can_answer ? "answer" : "see") : null;
    if (!kept) return fromList;
    if (kept.kept || fromList === null || !people) return levelOnSensei(kept.can);
    return Date.parse(kept.read_at) >= people.read_ms ? levelOnSensei(kept.can) : fromList;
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
    return { level: to, sentence: to === "see" ? `${name} can only see now.` : `${name} can answer and give a line an issue again.` };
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
    if (thrown.code === "off") return new Refusal("sign_in_off", thrown.message, 503);
    return new Refusal(`sign_in_${thrown.code}`, thrown.message, status);
  }
  return new Refusal("sign_in_not_expected", oauth.SIGN_IN_SENTENCES.not_expected, 502);
}

/** What a person reads when their key cannot be made new for now. Their sign-in stays. */
function renewLater(code: oauth.SignInCode): Refusal {
  const sentence =
    code === "busy"
      ? "Sensei is asked too often, so Genba cannot renew your sign-in yet. Try again in a minute."
      : code === "off"
        ? "Sign-in is turned off on this Sensei, so Genba cannot renew your sign-in until whoever runs Sensei turns it on."
        : "Genba cannot reach Sensei to renew your sign-in. Try again in a moment.";
  return new Refusal("sensei_unreachable", sentence, 503);
}

function unreachable(problem: SenseiProblem): Refusal {
  if (problem.passing) return new Refusal("sign_in_unreachable", oauth.SIGN_IN_SENTENCES.unreachable, 503);
  return new Refusal("sign_in_not_expected", oauth.SIGN_IN_SENTENCES.not_expected, 502);
}
