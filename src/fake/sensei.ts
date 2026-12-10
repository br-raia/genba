/**
 * A fake Sensei, in this process. It answers the routes Genba calls the way
 * the fact sheet and the contract say Sensei does, and holds everything in
 * memory. The tests run against it and `genba --demo` shows it.
 *
 * It is reached two ways: `fetch` hands a call straight to it, and `listen`
 * puts it behind a real address on this machine.
 */
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { FetchLike, FetchResponse } from "@senselab-ai/sensei";
import type { Agent, Definition, Repo } from "../sensei/types.js";
import { check, givenBack, kept, type CheckFor } from "./definitions.js";
import { Merging } from "./merge.js";
import { OAuth, WRITER_ROLES } from "./oauth.js";
import { publicName, Refused, Runs } from "./runs.js";
import { Rules } from "./rules.js";
import { Schedules } from "./schedules.js";
import type { FakePerson, Issue, Parts, Pull, PullReads, StepScript } from "./world.js";
import { ACCOUNT_ID, ALL_PARTS, World } from "./world.js";

export interface FakeOptions {
  /** The key it accepts. It is made up: it opens nothing anywhere else. */
  key?: string;
  parts?: Partial<Parts>;
  /** The time its clock starts at. */
  start?: number;
  /** True: the clock follows the real time. False: a test moves it. */
  real_time?: boolean;
  /** When this Sensei reads a pull request again. Left out: before it answers. */
  pull_reads?: PullReads;
}

/** The largest body the fake takes. Sensei's own number may differ: Genba never sends near it. */
export const BODY_MAX = 1_000_000;

export const FAKE_KEY = "amfs_fake_key_for_the_fake_sensei_only_0000000";

interface Call {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  body: unknown;
  /** The address the call came to, as `https://host`. The sign-in's documents are written with it. */
  origin?: string;
}

interface Answer {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
  /** A page, instead of JSON: the fake's own consent page. */
  html?: string;
}

/** One call the fake got, with whose key it came. For tests that look at who a write was made as. */
export interface SeenCall {
  call: string;
  /** The id of the key. `first`: the key the fake was made with. */
  key: string;
  /** The person the key is of. Null: the fake's first key. */
  person: string | null;
}

type Handler = (call: Call, ...parts: string[]) => Answer;

const ok = (body: unknown, status = 200): Answer => ({ status, body });
const list = (data: unknown[]): Answer => ok({ object: "list", data });

export class FakeSensei {
  readonly key: string;
  readonly world: World;
  readonly runs: Runs;
  readonly rules: Rules;
  readonly schedules: Schedules;
  /** The sign-in: clients, grants and the consent page. */
  readonly oauth: OAuth;
  /** Merging and reverts: the switch on a repository, and what GitHub does meanwhile. */
  readonly merging: Merging;
  /** Every call that came with a key, newest last, with whose key it was. */
  readonly calls: SeenCall[] = [];
  /** The usage events it kept, by id. */
  readonly clientEvents = new Map<string, Record<string, unknown>>();
  /** True: the account has usage events off, and Sensei keeps none. */
  clientEventsOff = false;
  #eventCalls: number[] = [];
  /** Every call it got, as `GET /v1/runs`, newest last. For tests that count calls. */
  readonly seen: string[] = [];
  /** Answer the next calls with this status, as a busy or broken Sensei would. With `only`, just the calls it matches, written as `POST /v1/runs`. */
  failing: { times: number; status: number; only?: RegExp } | null = null;
  /** True: every call fails as if the network were gone. */
  down = false;
  #realTime: boolean;
  readonly #routes: [string, RegExp, Handler][];
  #server: Server | null = null;

  constructor(options: FakeOptions = {}) {
    this.key = options.key ?? FAKE_KEY;
    this.#realTime = options.real_time ?? false;
    this.world = new World(options.start ?? Date.now(), { ...ALL_PARTS, ...options.parts });
    this.world.pullReads = options.pull_reads ?? "at_once";
    this.runs = new Runs(this.world);
    this.rules = new Rules(this.world, this.runs);
    this.schedules = new Schedules(this.world, this.runs);
    this.oauth = new OAuth(this.world);
    this.merging = new Merging(this.world, this.runs);
    this.#routes = this.#table();
  }

  get parts(): Parts {
    return this.world.parts;
  }

  // ---------------------------------------------------------------- setting a scene

  /** Connects a repository, as a person would on Sensei's dashboard. */
  repo(where: string, connection: "github_app" | "token" = "github_app"): Repo {
    const repo: Repo = {
      id: this.world.id(),
      object: "repo",
      url: `https://github.com/${where}`,
      host: "github.com",
      provider: "github",
      connection,
      default_branch: "main",
      token: connection === "token" ? "…a1b2" : null,
      error: null,
      created_at: this.world.clock.iso(),
    };
    this.world.repos.push(repo);
    this.world.issues.set(where, []);
    return repo;
  }

  issue(where: string, issue: Partial<Issue> & { number: number; title: string }): Issue {
    const now = this.world.clock.iso();
    const full: Issue = {
      body: "",
      labels: [],
      assignees: [],
      author: "leo",
      author_may_ask: true,
      why_not: null,
      comments: [],
      created_at: now,
      updated_at: now,
      ...issue,
    };
    const issues = this.world.issues.get(where);
    if (!issues) throw new Error(`The fake has no repository ${where}.`);
    issues.push(full);
    return full;
  }

  /** Adds a person to the account. Left out: a developer, who can answer. */
  person(person: { name: string | null; role?: string; id?: string; removed?: boolean; account?: string }): FakePerson {
    const full: FakePerson = { id: person.id ?? this.world.id(), name: person.name, role: person.role ?? "developer", removed: person.removed ?? false, ...(person.account ? { account: person.account } : {}) };
    this.world.people.push(full);
    return full;
  }

  /** Removes a person from the account, as an admin would on Sensei. */
  removePerson(id: string): void {
    const person = this.world.people.find((one) => one.id === id);
    if (!person) throw new Error(`The fake has no person ${id}.`);
    person.removed = true;
  }

  /** Says what a station does with an item: `agent` is the station's saved agent, `issue` one item or all. */
  script(agent: string, script: StepScript, issue?: number): void {
    this.world.scripts.set(issue === undefined ? agent : `${agent}#${issue}`, script);
  }

  /** GitHub says a label was put on an issue. */
  label(where: string, number: number, label: string): string {
    return this.rules.label(where, number, label);
  }

  /**
   * What happens to a pull request on GitHub. `where` is `acme/app`, or the
   * pull request's address. A run shows it the next time Sensei reads it.
   */
  pull(where: string, number: number | null, to: "merged" | "closed" | "failing" | "passed" | "pending" | "missing"): Pull {
    return this.runs.movePull(number === null ? where : `https://github.com/${where}/pull/${number}`, to);
  }

  /**
   * What the next drafts come back as: a script, or a function of the
   * run's input. Left alone, the fake reads the sentence for a few English
   * words and does what it says.
   */
  draft(script: StepScript | ((input: Record<string, unknown>) => StepScript)): void {
    this.world.oneOff = typeof script === "function" ? script : () => script;
  }

  /** Moves the clock, and everything that was due with it. */
  advance(seconds: number): void {
    this.world.clock.advance(seconds * 1000);
  }

  /** From here on the clock follows the real time. The demo calls it once its past is made. */
  followRealTime(): void {
    this.#realTime = true;
    this.tick();
  }

  /** Does what became due since the last call, when the clock follows the real time. */
  tick(): void {
    if (this.#realTime) this.world.clock.advanceTo(Date.now());
  }

  // ---------------------------------------------------------------- being called

  /** The fake as a `fetch`: what Genba's client is given in tests and in the demo. */
  readonly fetch: FetchLike = async (url, init) => {
    if (this.down) throw new TypeError("fetch failed");
    const target = new URL(url);
    let body: unknown;
    if (init.body && init.body.length > BODY_MAX) return respond({ status: 413, body: errorBody(413, "body_too_large", "The body is too large.") });
    const headers = Object.fromEntries(Object.entries(init.headers).map(([name, value]) => [name.toLowerCase(), value]));
    try {
      body = readBody(init.body, headers["content-type"]);
    } catch {
      return respond({ status: 400, body: errorBody(400, "invalid_json", "The body is not JSON.") });
    }
    return respond(this.handle({ method: init.method, path: target.pathname, query: target.searchParams, headers, body, origin: target.origin }));
  };

  handle(call: Call): Answer {
    this.tick();
    this.seen.push(`${call.method} ${call.path}`);
    if (this.seen.length > 5000) this.seen.splice(0, 1000);
    if (this.failing && this.failing.times > 0 && (!this.failing.only || this.failing.only.test(`${call.method} ${call.path}`))) {
      this.failing.times -= 1;
      return { status: this.failing.status, body: errorBody(this.failing.status, "fake_failure", "The fake was told to fail.") };
    }
    // The sign-in has no key yet: a client's secret or a token stands in for one.
    try {
      const signIn = this.oauth.handle(call);
      if (signIn) return signIn;
    } catch (thrown) {
      if (thrown instanceof Refused) return { status: thrown.status, body: errorBody(thrown.status, thrown.code, thrown.message) };
      throw thrown;
    }
    const given = call.headers.authorization?.replace(/^Bearer /, "") ?? call.headers["x-api-key"];
    if (!given) return { status: 401, body: errorBody(401, "unauthenticated", "No key.") };
    // A key the sign-in made for a person is taken too, until it ends, is switched off, or its person is removed.
    const own = given === this.key ? null : this.world.keys.get(given);
    if (given !== this.key) {
      const person = own ? this.world.people.find((one) => one.id === own.person && !one.removed) : undefined;
      if (!own || own.off || own.until <= this.world.clock.now || !person) {
        return { status: 401, body: errorBody(401, "invalid_api_key", "The key is not known.") };
      }
    }
    this.calls.push({ call: `${call.method} ${call.path}`, key: own?.id ?? "first", person: own?.person ?? null });
    if (this.calls.length > 5000) this.calls.splice(0, 1000);

    // A person whose role changes nothing may read with their key, and write nothing.
    const role = own ? this.world.people.find((one) => one.id === own.person)?.role : undefined;
    // The routes that allow a merge say so themselves, with a code of their own.
    const merging = /^\/v1\/runs\/[^/]+\/(merge|revert)$/.test(call.path) && this.parts.merge;
    if (own && call.method !== "GET" && !merging && !WRITER_ROLES.includes(role ?? "")) {
      return { status: 403, body: errorBody(403, "role_cannot_change", "This person's role cannot change anything.") };
    }

    this.world.acting = own?.person ?? null;
    try {
      for (const [method, pattern, handler] of this.#routes) {
        if (method !== call.method) continue;
        const hit = pattern.exec(call.path);
        if (!hit) continue;
        try {
          return handler(call, ...hit.slice(1).map(decodeURIComponent));
        } catch (thrown) {
          if (thrown instanceof Refused) return { status: thrown.status, body: errorBody(thrown.status, thrown.code, thrown.message) };
          throw thrown;
        }
      }
      return { status: 404, body: errorBody(404, "not_found", "Not found.") };
    } finally {
      this.world.acting = null;
    }
  }

  /**
   * The same as `handle`, for a call that came in over HTTP to another
   * program's address: the demo puts the fake's consent page under Genba's.
   */
  page(method: string, path: string, query: URLSearchParams): Answer {
    this.tick();
    return this.oauth.handle({ method, path, query, headers: {}, body: undefined }) ?? { status: 404, body: errorBody(404, "not_found", "Not found.") };
  }

  /** Switches a person's key off, as they would on Sensei's Keys page: the grant behind it is taken back with it. */
  switchOff(personId: string): void {
    for (const key of this.world.keys.values()) {
      if (key.person !== personId || key.off) continue;
      key.off = true;
      if (key.grant) this.oauth.revoke(key.grant);
    }
  }

  /** Puts the fake behind an address on this machine. Returns the address. */
  listen(port = 0): Promise<string> {
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const target = new URL(request.url ?? "/", "http://127.0.0.1");
        const text = Buffer.concat(chunks).toString("utf8");
        const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name, String(value)]));
        let answer: Answer;
        try {
          const body: unknown = readBody(text, headers["content-type"]);
          answer = this.handle({ method: request.method ?? "GET", path: target.pathname, query: target.searchParams, headers, body, origin: `http://${headers.host ?? "127.0.0.1"}` });
        } catch {
          answer = { status: 400, body: errorBody(400, "invalid_json", "The body is not JSON.") };
        }
        if (answer.html !== undefined) {
          response.writeHead(answer.status, { "content-type": "text/html; charset=utf-8", ...answer.headers });
          return void response.end(answer.html);
        }
        response.writeHead(answer.status, { "content-type": "application/json", ...answer.headers });
        response.end(answer.body === undefined || answer.body === null ? "" : JSON.stringify(answer.body));
      });
    });
    this.#server = server;
    return new Promise((done) => {
      server.listen(port, "127.0.0.1", () => done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
    });
  }

  close(): Promise<void> {
    return new Promise((done) => {
      if (!this.#server) return done();
      this.#server.closeAllConnections();
      this.#server.close(() => done());
    });
  }

  /** The person who made the key, as `GET /v1/me` says them. A key nobody made, or whose maker was removed, has none. */
  #maker(): { id: string | null; name: string | null } {
    const maker = this.world.people.find((one) => one.id === this.world.keyMaker && !one.removed);
    return maker ? { id: maker.id, name: maker.name } : { id: null, name: null };
  }

  // ---------------------------------------------------------------- agents

  #agent(name: string, withDefinition: boolean): Agent {
    const saved = this.world.agents.get(name);
    const latest = saved?.versions.at(-1);
    if (!saved || !latest) throw new Refused(404, "agent_not_found", "No such agent.");
    return {
      object: "agent",
      name,
      version: latest.version,
      description: latest.definition.description ?? null,
      kind: latest.definition.steps ? "steps" : "agent",
      source: latest.source,
      updated_at: latest.created_at,
      ...(withDefinition
        ? {
            definition: givenBack(latest.definition),
            versions: saved.versions.map(({ version, source, created_at }) => ({ version, source, created_at })),
            kept: [],
          }
        : {}),
    };
  }

  /** What the check of a definition needs to know of this Sensei. */
  #checkFor(): CheckFor {
    const { parts } = this;
    return { stepPolicy: parts.step_policy, asks: parts.step_policy && parts.asks_policy, title: parts.title_policy, cannotAnswer: (id) => this.world.cannotAnswer(id) };
  }

  #saveAgent(name: string, body: unknown): Answer {
    const sent = (body as { definition?: Definition } | undefined)?.definition;
    const checked = check(sent, (other) => this.world.definition(other), this.#checkFor());
    if (checked.error) throw new Refused(400, "invalid_definition", checked.error);
    if (!sent || sent.agent !== name) throw new Refused(400, "invalid_definition", "The definition's agent must be the name.");
    const definition = kept(sent);
    const text = createHash("sha256").update(JSON.stringify(definition)).digest("hex");
    const saved = this.world.agents.get(name) ?? { name, versions: [] };
    const created = saved.versions.length === 0;
    // Saving the same text again makes no new version.
    if (saved.versions.at(-1)?.text !== text) {
      // The part C that keeps `genba` as where a version came from.
      const source = this.parts.me ? "genba" : "api";
      saved.versions.push({ version: saved.versions.length + 1, definition, text, source, created_at: this.world.clock.iso() });
    }
    this.world.agents.set(name, saved);
    const connected = this.world.repos.some((repo) => repo.url === definition.repo);
    return ok(
      { ...this.#agent(name, true), created, missing_tools: [], repo: definition.repo ?? null, repo_connected: connected, warnings: [] },
      created ? 201 : 200,
    );
  }

  #removeAgent(name: string): Answer {
    this.#agent(name, false);
    for (const other of this.world.agents.values()) {
      const steps = other.versions.at(-1)?.definition.steps ?? [];
      if (other.name !== name && steps.some((step) => step.agent === name)) {
        throw new Refused(409, "agent_in_use", `It is a step of ${other.name}.`);
      }
    }
    this.world.agents.delete(name);
    const mine = this.schedules.list(name);
    for (const schedule of mine) this.schedules.remove(schedule.id);
    return ok({ deleted: true, name, schedules_removed: mine.length });
  }

  #checkAgent(body: unknown): Answer {
    const definition = (body as { definition?: Definition } | undefined)?.definition;
    const checked = check(definition, (other) => this.world.definition(other), this.#checkFor());
    if (checked.error) return ok({ ok: false, error: checked.error, missing_tools: [], missing_secrets: [] });
    return ok({
      ok: true,
      missing_tools: [],
      missing_secrets: [],
      needs: {
        kind: checked.kind,
        steps: checked.steps,
        computer: null,
        tools: [],
        asks_first: [],
        check: Boolean(definition?.check),
        input: definition?.input ?? {},
        output: definition?.output ?? {},
      },
    });
  }

  // ---------------------------------------------------------------- usage events

  /**
   * Usage events, as Sensei takes them: six calls a minute for a key, at
   * most 200 events a call, an event that breaks a rule dropped and the
   * rest kept, the same id again counted as kept, and nothing kept while
   * the account has them off.
   */
  #keepEvents(body: unknown): Answer {
    const now = this.world.clock.now;
    this.#eventCalls = this.#eventCalls.filter((at) => now - at < 60_000);
    if (this.#eventCalls.length >= 6) throw new Refused(429, "rate_limited", "Too many calls with events. Try again in a minute.");
    this.#eventCalls.push(now);
    const sent = body as { client?: unknown; events?: unknown };
    if (typeof sent?.client !== "string" || !/^[a-z][a-z0-9-]{1,19}$/.test(sent.client)) {
      throw new Refused(400, "invalid_client", "Say which client sends the events.");
    }
    if (!Array.isArray(sent.events)) throw new Refused(400, "invalid_events", "Send the events as a list.");
    if (sent.events.length > 200) throw new Refused(400, "too_many_events", "Send at most 200 events in a call.");
    if (this.clientEventsOff) return ok({ kept: 0, dropped: sent.events.length, off: true });
    let kept = 0;
    let dropped = 0;
    for (const event of sent.events as Record<string, unknown>[]) {
      if (!goodEvent(event, now)) dropped += 1;
      else {
        if (!this.clientEvents.has(event.id as string)) this.clientEvents.set(event.id as string, event);
        kept += 1;
      }
    }
    return ok({ kept, dropped, off: false });
  }

  // ---------------------------------------------------------------- the routes

  #table(): [string, RegExp, Handler][] {
    const { world, runs, rules, schedules } = this;
    const part = (name: keyof Parts): void => {
      // A Sensei without the part has no such route.
      if (!world.parts[name]) throw new Refused(404, "not_found", "Not found.");
    };
    const body = (call: Call): Record<string, unknown> => (call.body ?? {}) as Record<string, unknown>;
    const number = (call: Call, name: string): number | undefined => {
      const value = call.query.get(name);
      return value === null || value === "" ? undefined : Number(value);
    };
    const text = (call: Call, name: string): string | undefined => call.query.get(name) || undefined;
    const ID = "([0-9a-f-]{36})";
    const routes: [string, string, Handler][] = [
      ["GET", "/v1/me", (call) => {
        part("me");
        const credits_usd = Math.round(world.credits_usd * 100) / 100;
        const given = call.headers.authorization?.replace(/^Bearer /, "") ?? call.headers["x-api-key"] ?? "";
        const own = world.keys.get(given);
        const person = own ? world.people.find((one) => one.id === own.person) : undefined;
        if (own && person) {
          // A key the sign-in made: who the person is, and what they may do.
          return ok({
            account: { id: person.account ?? ACCOUNT_ID },
            project: own.project ? { ...own.project, team: true } : null,
            person: { id: person.id, name: publicName(person.name), role: person.role },
            can: { change: WRITER_ROLES.includes(person.role), admin: person.role === "admin" || person.role === "owner" },
            key: { id: own.id, prefix: own.key.slice(0, 12), name: own.name, kind: "person", signed_in: true, expires_at: new Date(own.until).toISOString() },
            credits_usd,
          });
        }
        return ok({
          account: { id: ACCOUNT_ID },
          project: { id: world.project.id, name: world.project.name, team: false },
          person: this.#maker(),
          key: { id: "00000000-0000-4000-8000-00000000c0de", prefix: this.key.slice(0, 9) },
          credits_usd,
        });
      }],

      ["GET", "/v1/people", () => {
        part("people");
        return ok(runs.people());
      }],

      ["POST", "/v1/runs", (call) => {
        const sent = body(call);
        const input = (sent.input as Record<string, unknown> | undefined) ?? {};
        const options = { budget: sent.budget, policy: (sent.policy as Record<string, unknown> | undefined) ?? {} };
        if (sent.definition !== undefined) {
          // A definition sent with the request is run once. One with a name is saved as that agent too, unless the request says not to.
          const definition = sent.definition as Definition;
          const vet = (): string | null => {
            const checked = check(definition, (name) => world.definition(name), this.#checkFor());
            if (checked.error) throw new Refused(400, "invalid_definition", checked.error);
            if (typeof definition.agent === "string" && sent.save !== false) {
              this.#saveAgent(definition.agent, { definition });
              return definition.agent;
            }
            if (checked.kind !== "agent" || definition.repo !== undefined) {
              throw new Refused(400, "invalid_definition", "The fake Sensei runs a definition that is not saved only when it has no repository and no steps.");
            }
            return null;
          };
          return ok(world.public(runs.start(null, input, { ...options, inline: definition, vet })), 202);
        }
        if (typeof sent.agent !== "string") {
          throw new Refused(400, "missing_task", "The fake Sensei runs a saved agent, or a definition sent with the request.");
        }
        return ok(world.public(runs.start(sent.agent, input, options)), 202);
      }],
      ["GET", "/v1/runs", (call) => {
        const rule = text(call, "rule");
        if (rule) part("rules");
        // A value that is not a rule's id: there is no such rule.
        if (rule && !rules.rules.has(rule)) throw new Refused(404, "rule_not_found", "No such rule.");
        return list(runs.list({
          status: text(call, "status"),
          agent: text(call, "agent"),
          parent: text(call, "parent"),
          rule: text(call, "rule"),
          limit: number(call, "limit"),
        }));
      }],
      ["GET", `/v1/runs/${ID}`, (_call, id) => ok(world.public(runs.get(id), true))],
      ["GET", `/v1/runs/${ID}/events`, (call, id) => {
        runs.get(id);
        const after = number(call, "after") ?? 0;
        return list((world.events.get(id) ?? []).filter((event) => event.seq > after).slice(0, 500));
      }],
      ["POST", `/v1/runs/${ID}/answer`, (call, id) => {
        const sent = body(call);
        return ok(runs.answer(id, sent.decision, sent.text ?? sent.guidance), 202);
      }],
      ["POST", `/v1/runs/${ID}/approve`, (call, id) => {
        // Acts on the run named, not on a step of it.
        const kept = runs.get(id);
        if (kept.run.waiting_for !== "approval") throw new Refused(409, "run_not_waiting", "The run is not waiting.");
        return ok(runs.answer(id, "approve", body(call).guidance), 202);
      }],
      ["POST", `/v1/runs/${ID}/ask`, (call, id) => {
        part("people");
        return ok(runs.ask(id, body(call).person, body(call).note), 202);
      }],
      ["POST", `/v1/runs/${ID}/say`, (call, id) => ok(runs.say(id, body(call).text), 202)],
      ["POST", `/v1/runs/${ID}/cancel`, (_call, id) => {
        const changed = runs.cancel(id);
        return ok(world.public(runs.get(id)), changed ? 202 : 200);
      }],
      ["POST", `/v1/runs/${ID}/outcome`, (call, id) => ok(runs.outcome(id, body(call).outcome, body(call).note))],
      ["GET", `/v1/runs/${ID}/merge`, (call, id) => {
        part("merge");
        return ok(this.merging.look(id, call.query.get("of") ?? undefined));
      }],
      ["POST", `/v1/runs/${ID}/merge`, (call, id) => {
        part("merge");
        const answer = this.merging.allow(id, body(call));
        return ok(answer.body, answer.status);
      }],
      ["DELETE", `/v1/runs/${ID}/merge`, (_call, id) => {
        part("merge");
        return ok(this.merging.takeBack(id));
      }],
      ["POST", `/v1/runs/${ID}/revert`, (_call, id) => {
        part("merge");
        const answer = this.merging.revert(id);
        return ok(answer.body, answer.status);
      }],

      ["GET", "/v1/agents", () => list([...world.agents.keys()].map((name) => this.#agent(name, false)))],
      ["POST", "/v1/agents/check", (call) => this.#checkAgent(call.body)],
      ["GET", "/v1/agents/([^/]+)", (_call, name) => ok(this.#agent(name, true))],
      ["PUT", "/v1/agents/([^/]+)", (call, name) => this.#saveAgent(name, call.body)],
      ["DELETE", "/v1/agents/([^/]+)", (_call, name) => this.#removeAgent(name)],

      ["GET", "/v1/schedules", (call) => list(schedules.list(text(call, "agent")))],
      ["POST", "/v1/schedules", (call) => ok(schedules.create(body(call)), 201)],
      ["PATCH", `/v1/schedules/${ID}`, (call, id) => ok(schedules.update(id, body(call)))],
      ["DELETE", `/v1/schedules/${ID}`, (_call, id) => {
        schedules.remove(id);
        return ok({ deleted: true });
      }],

      ["GET", "/v1/repos", () => list(world.repos.map((repo) => this.merging.repo(repo)))],

      ["GET", "/v1/sources", () => {
        part("sources");
        return ok({ sources: rules.sources() });
      }],
      ["GET", `/v1/sources/${ID}/items`, (call, id) => {
        part("sources");
        return ok(rules.items(id, { label: text(call, "label"), assignee: text(call, "assignee"), limit: number(call, "limit"), cursor: text(call, "cursor") }));
      }],
      ["GET", `/v1/sources/${ID}/shape`, (_call, id) => {
        part("sources");
        return ok(rules.shape(id));
      }],
      ["GET", `/v1/sources/${ID}/items/(\\d+)`, (_call, id, issue) => {
        part("sources");
        return ok(rules.item(id, Number(issue)));
      }],

      ["GET", "/v1/rules", (call) => {
        part("rules");
        const source = text(call, "source_id");
        return ok({ rules: rules.list().filter((rule) => !source || rule.source_id === source) });
      }],
      ["POST", "/v1/rules", (call) => {
        part("rules");
        return ok(rules.create(body(call)), 201);
      }],
      ["GET", `/v1/rules/${ID}`, (_call, id) => {
        part("rules");
        return ok(rules.public(rules.get(id)));
      }],
      ["PATCH", `/v1/rules/${ID}`, (call, id) => {
        part("rules");
        return ok(rules.update(id, body(call)));
      }],
      ["DELETE", `/v1/rules/${ID}`, (_call, id) => {
        part("rules");
        rules.remove(id);
        return { status: 204, body: undefined };
      }],
      ["POST", `/v1/rules/${ID}/pause`, (_call, id) => {
        part("rules");
        return ok(rules.pause(id));
      }],
      ["POST", `/v1/rules/${ID}/resume`, (_call, id) => {
        part("rules");
        return ok(rules.resume(id));
      }],
      ["POST", `/v1/rules/${ID}/try`, (call, id) => {
        part("rules");
        return ok(rules.try(id, body(call).items, body(call).estimate_only));
      }],

      ["POST", "/v1/client-events", (call) => {
        part("client_events");
        return this.#keepEvents(call.body);
      }],
      ["GET", "/v1/client-events", (call) => {
        part("client_events");
        const limit = Math.max(1, Math.min(500, number(call, "limit") ?? 100));
        const data = this.clientEventsOff ? [] : [...this.clientEvents.values()].reverse().slice(0, limit);
        return ok({ object: "list", data, next: null, off: this.clientEventsOff });
      }],
    ];
    return routes.map(([method, path, handler]) => [method, new RegExp(`^${path}$`), handler]);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_LABELS = new Set(["id", "at", "kind", "data", "run_id", "rule_id", "agent"]);

/** Whether Sensei keeps an event: its id, time, kind, labels and data are each within what it takes. */
function goodEvent(event: Record<string, unknown>, now: number): boolean {
  if (typeof event !== "object" || event === null) return false;
  if (typeof event.id !== "string" || !UUID.test(event.id)) return false;
  const at = typeof event.at === "string" ? Date.parse(event.at) : NaN;
  if (Number.isNaN(at) || at > now + 24 * 3600_000 || at < now - 30 * 24 * 3600_000) return false;
  if (typeof event.kind !== "string" || !/^[a-z0-9_.]{1,64}$/.test(event.kind)) return false;
  const data = event.data ?? {};
  if (typeof data !== "object" || Array.isArray(data) || Buffer.byteLength(JSON.stringify(data)) > 2000) return false;
  const labels = Object.entries(event).filter(([name, value]) => !NOT_LABELS.has(name) && value !== null && value !== undefined);
  if (labels.length > 8) return false;
  return labels.every(([name, value]) => /^[a-z_]{1,32}$/.test(name) && typeof value === "string" && value.length <= 200);
}

const TYPES: Record<number, string> = { 401: "authentication_error", 402: "insufficient_quota", 403: "permission_error", 429: "rate_limit_error" };

function errorBody(status: number, code: string, message: string): unknown {
  const type = TYPES[status] ?? (status >= 500 ? "server_error" : "invalid_request_error");
  return { error: { message, type, code } };
}

/** A body as it was sent: JSON, or a form as the sign-in's token route takes it. */
function readBody(text: string | undefined, type: string | undefined): unknown {
  if (!text) return undefined;
  if ((type ?? "").toLowerCase().startsWith("application/x-www-form-urlencoded")) return Object.fromEntries(new URLSearchParams(text));
  return JSON.parse(text);
}

/** An answer as `fetch` gives it. The headers are there for the one caller that reads them: the sign-in reads `Retry-After`. */
function respond(answer: Answer): FetchResponse {
  const headers = Object.fromEntries(Object.entries(answer.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]));
  const read = { get: (name: string): string | null => headers[name.toLowerCase()] ?? null };
  return Object.assign({ status: answer.status, body: null, text: async () => (answer.body === undefined || answer.body === null ? "" : JSON.stringify(answer.body)) }, { headers: read });
}
