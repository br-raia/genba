/**
 * Every call Genba makes to Sensei, typed. It sits on the published SDK:
 * the SDK's own methods where it has them, its `request` for the routes it
 * does not cover (the events list, and everything the contract adds).
 *
 * Reads are tried again on a network error, 429 and 5xx. Writes are sent
 * once: a person pressed something, and sending it twice could do it twice.
 */
import { Client, type AgentCheck, type FetchLike, type Schedule } from "@senselab-ai/sensei";
import { toProblem, type SenseiProblem } from "./errors.js";
import { Limiter } from "./limiter.js";
import type { MergeAnswer, MergeLook, MergeMethod, MergeOf, RevertAnswer } from "./merge.js";
import type {
  Agent,
  Asked,
  ClientEventsBody,
  ClientEventsKept,
  Definition,
  Me,
  People,
  Repo,
  Rule,
  RuleSpec,
  Run,
  RunEvent,
  Source,
  SourceItem,
  SourceItemFull,
  SourceShape,
  StartOnce,
  StartRun,
  TryResult,
} from "./types.js";

/** How long one call may take before Genba gives up on it. */
const CALL_TIMEOUT_MS = 20_000;

export interface SenseiClientOptions {
  key: string;
  url: string;
  /** For tests and the demo: a `fetch` that reaches a fake Sensei. */
  fetch?: FetchLike;
  limiter?: Limiter;
  /** How often a read is tried in all. */
  tries?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface RunsQuery {
  limit?: number;
  agent?: string;
  rule?: string;
  status?: string;
}

export interface ItemsQuery {
  label?: string;
  assignee?: string;
  limit?: number;
  cursor?: string;
}

type List<T> = { data: T[] };
const seg = encodeURIComponent;

export class SenseiClient {
  readonly url: string;
  readonly #sdk: Client;
  readonly #key: string;
  readonly #limiter: Limiter;
  readonly #tries: number;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(options: SenseiClientOptions) {
    this.url = options.url.replace(/\/+$/, "");
    this.#key = options.key;
    // Starting up and doing what a person pressed take a dozen or so calls at once. After that Genba keeps to a few a second.
    this.#limiter = options.limiter ?? new Limiter({ perSecond: 4, burst: 20 });
    this.#tries = options.tries ?? 3;
    this.#sleep = options.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    const reach: FetchLike =
      options.fetch ?? ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) }));
    // Both are given, so the SDK never looks in the environment or the config file itself.
    this.#sdk = new Client({ apiKey: options.key, baseUrl: this.url, fetch: reach, through: "genba" });
  }

  // ---------------------------------------------------------------- reads

  me(): Promise<Me> {
    return this.#read(() => this.#sdk.request<Me>("GET", "/v1/me"));
  }

  /** The newest runs, newest first. Sensei gives at most 200 and has no cursor. */
  async runs(query: RunsQuery = {}): Promise<Run[]> {
    const params = { limit: query.limit ?? 50, agent: query.agent, rule: query.rule, status: query.status };
    return (await this.#read(() => this.#sdk.request<List<Run>>("GET", "/v1/runs", { params }))).data;
  }

  /** One run. A run with steps comes with each step as a run of its own. */
  run(id: string): Promise<Run> {
    return this.#read(() => this.#sdk.runs.get(id) as Promise<Run>);
  }

  /** A run's events after `after`, oldest first, at most 500. */
  async events(id: string, after = 0): Promise<RunEvent[]> {
    const path = `/v1/runs/${seg(id)}/events`;
    return (await this.#read(() => this.#sdk.request<List<RunEvent>>("GET", path, { params: { after } }))).data;
  }

  agents(): Promise<Agent[]> {
    return this.#read(() => this.#sdk.agents.list() as Promise<Agent[]>);
  }

  /** A saved agent with its definition, or null when Sensei has none of that name. */
  agent(name: string): Promise<Agent | null> {
    return this.#orNull(() => this.#read(() => this.#sdk.agents.get(name) as Promise<Agent>));
  }

  /** Asks Sensei whether it would take a definition. It saves nothing. */
  checkAgent(definition: Definition): Promise<AgentCheck> {
    return this.#read(() => this.#sdk.agents.check(definition as Parameters<Client["agents"]["check"]>[0]));
  }

  async schedules(agent?: string): Promise<Schedule[]> {
    return (await this.#read(() => this.#sdk.request<List<Schedule>>("GET", "/v1/schedules", { params: { agent } })))
      .data;
  }

  repos(): Promise<Repo[]> {
    return this.#read(() => this.#sdk.repos.list() as Promise<Repo[]>);
  }

  async sources(): Promise<Source[]> {
    return (await this.#read(() => this.#sdk.request<{ sources: Source[] }>("GET", "/v1/sources"))).sources;
  }

  sourceItems(sourceId: string, query: ItemsQuery = {}): Promise<{ items: SourceItem[]; next: string | null }> {
    const path = `/v1/sources/${seg(sourceId)}/items`;
    const params = { label: query.label, assignee: query.assignee, limit: query.limit, cursor: query.cursor };
    return this.#read(() => this.#sdk.request("GET", path, { params }));
  }

  sourceItem(sourceId: string, number: number): Promise<SourceItemFull> {
    return this.#read(() => this.#sdk.request("GET", `/v1/sources/${seg(sourceId)}/items/${number}`));
  }

  sourceShape(sourceId: string): Promise<SourceShape> {
    return this.#read(() => this.#sdk.request("GET", `/v1/sources/${seg(sourceId)}/shape`));
  }

  async rules(): Promise<Rule[]> {
    return (await this.#read(() => this.#sdk.request<{ rules: Rule[] }>("GET", "/v1/rules"))).rules;
  }

  /** The account's people, 200 at most. No address is in it. */
  people(): Promise<People> {
    return this.#read(() => this.#sdk.request<People>("GET", "/v1/people"));
  }

  /** What Sensei kept of the usage events, so a person can see what was sent. */
  sentEvents(limit: number): Promise<unknown> {
    return this.#read(() => this.#sdk.request("GET", "/v1/client-events", { params: { client: "genba", limit } }));
  }

  // ---------------------------------------------------------------- writes

  start(body: StartRun): Promise<Run> {
    return this.#write(() => this.#sdk.request<Run>("POST", "/v1/runs", { body }));
  }

  /** Runs a definition once. It is sent whole and has no name, so nothing is saved on Sensei. */
  startOnce(body: StartOnce): Promise<Run> {
    return this.#write(() => this.#sdk.request<Run>("POST", "/v1/runs", { body }));
  }

  /** Answer the item's id: Sensei passes the answer to the step that waits. */
  answer(id: string, decision: "approve" | "correct" | "reject", text?: string): Promise<Run> {
    return this.#write(() => this.#sdk.runs.answer(id, decision, text) as Promise<Run>);
  }

  /**
   * Pushes the change a run waits with. Genba's pages use `answer`, which
   * does the same for a line; this is for a run that is not an item of a line.
   */
  approve(id: string, guidance?: string): Promise<Run> {
    const body = guidance ? { guidance } : {};
    return this.#write(() => this.#sdk.request<Run>("POST", `/v1/runs/${seg(id)}/approve`, { body }));
  }

  /**
   * Hands a waiting item's question to a person of the account. The id may
   * be the item's: Sensei finds the step that waits. Sent once.
   */
  ask(id: string, person: string, note?: string): Promise<Asked> {
    const body = note ? { person, note } : { person };
    return this.#write(() => this.#sdk.request<Asked>("POST", `/v1/runs/${seg(id)}/ask`, { body }));
  }

  say(id: string, text: string): Promise<unknown> {
    return this.#write(() => this.#sdk.runs.say(id, text));
  }

  cancel(id: string): Promise<Run> {
    return this.#write(() => this.#sdk.runs.cancel(id) as Promise<Run>);
  }

  outcome(id: string, outcome: "right" | "wrong", note?: string): Promise<Run> {
    return this.#write(() => this.#sdk.runs.outcome(id, outcome, note ? { note } : {}) as Promise<Run>);
  }

  saveAgent(definition: Definition): Promise<Agent> {
    return this.#write(
      () => this.#sdk.agents.save(definition as Parameters<Client["agents"]["save"]>[0]) as Promise<Agent>,
    );
  }

  createSchedule(body: { agent: string; when: string; timezone?: string; input?: Record<string, unknown> }) {
    return this.#write(() => this.#sdk.schedules.create(body));
  }

  updateSchedule(id: string, body: { enabled?: boolean; when?: string; timezone?: string }): Promise<Schedule> {
    return this.#write(() => this.#sdk.schedules.update(id, body));
  }

  removeSchedule(id: string): Promise<void> {
    return this.#write(() => this.#sdk.schedules.remove(id));
  }

  createRule(spec: RuleSpec): Promise<Rule> {
    return this.#write(() => this.#sdk.request<Rule>("POST", "/v1/rules", { body: spec }));
  }

  updateRule(id: string, patch: Partial<RuleSpec>): Promise<Rule> {
    return this.#write(() => this.#sdk.request<Rule>("PATCH", `/v1/rules/${seg(id)}`, { body: patch }));
  }

  async removeRule(id: string): Promise<void> {
    await this.#write(() => this.#sdk.request("DELETE", `/v1/rules/${seg(id)}`));
  }

  pauseRule(id: string): Promise<Rule> {
    return this.#write(() => this.#sdk.request<Rule>("POST", `/v1/rules/${seg(id)}/pause`));
  }

  resumeRule(id: string): Promise<Rule> {
    return this.#write(() => this.#sdk.request<Rule>("POST", `/v1/rules/${seg(id)}/resume`));
  }

  /** Dry runs of a rule on real items: nothing is pushed, opened or commented. */
  tryRule(id: string, items: number[], estimateOnly: boolean): Promise<TryResult> {
    const body = { items, estimate_only: estimateOnly };
    return this.#write(() => this.#sdk.request<TryResult>("POST", `/v1/rules/${seg(id)}/try`, { body }));
  }

  /**
   * What allowing a merge would allow at this moment: the pull request as
   * GitHub has it, for a person to read before they allow. Asked with that
   * person's key, as Sensei asks GitHub for it. It writes nothing, and a
   * refusal is the one allowing would get.
   */
  lookAtMerge(id: string, of: MergeOf): Promise<MergeLook> {
    return this.#read(() => this.#sdk.request<MergeLook>("GET", `/v1/runs/${seg(id)}/merge`, { params: of === "revert" ? { of } : {} }));
  }

  /**
   * A person allows the merge of an item's pull request, or of the one that
   * reverts it. Sent once, with that person's key. `sha` is the commit the
   * person was shown: Sensei allows nothing when the pull request moved
   * past it. GitHub does the merge when the branch's rules are met.
   */
  allowMerge(id: string, of: MergeOf, sha: string | null = null, method: MergeMethod | null = null): Promise<MergeAnswer> {
    const body = { ...(of === "revert" ? { of } : {}), ...(sha ? { sha } : {}), ...(method ? { method } : {}) };
    return this.#write(() => this.#sdk.request<MergeAnswer>("POST", `/v1/runs/${seg(id)}/merge`, { body }));
  }

  /** Takes a waiting allowance back. */
  takeBackMerge(id: string): Promise<MergeAnswer> {
    return this.#write(() => this.#sdk.request<MergeAnswer>("DELETE", `/v1/runs/${seg(id)}/merge`));
  }

  /** Asks Sensei to open the pull request that reverts a merged change. It merges nothing. */
  askRevert(id: string): Promise<RevertAnswer> {
    return this.#write(() => this.#sdk.request<RevertAnswer>("POST", `/v1/runs/${seg(id)}/revert`, { body: {} }));
  }

  sendEvents(body: ClientEventsBody): Promise<ClientEventsKept> {
    return this.#write(() => this.#sdk.request<ClientEventsKept>("POST", "/v1/client-events", { body }));
  }

  // ---------------------------------------------------------------- how a call is made

  async #read<T>(call: () => Promise<T>): Promise<T> {
    let problem: SenseiProblem | undefined;
    for (let attempt = 0; attempt < this.#tries; attempt++) {
      if (attempt > 0) await this.#sleep(400 * 2 ** (attempt - 1) * (0.75 + Math.random() / 2));
      await this.#limiter.take();
      try {
        return await call();
      } catch (thrown) {
        problem = toProblem(thrown, this.#key);
        if (!problem.passing) throw problem;
      }
    }
    throw problem;
  }

  async #write<T>(call: () => Promise<T>): Promise<T> {
    await this.#limiter.take();
    try {
      return await call();
    } catch (thrown) {
      throw toProblem(thrown, this.#key);
    }
  }

  async #orNull<T>(call: () => Promise<T>): Promise<T | null> {
    try {
      return await call();
    } catch (thrown) {
      if (toProblem(thrown, this.#key).status === 404) return null;
      throw thrown;
    }
  }
}
