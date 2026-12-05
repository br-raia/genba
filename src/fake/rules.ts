/**
 * The contract's part B on the fake Sensei: sources, what waits there, and
 * the rules that start a line when an issue gets a label. `label` stands in
 * for GitHub telling Sensei that a label was put on an issue.
 */
import type { Rule, RuleSpec, RunItem, Source, SourceItem, SourceItemFull, TryResult } from "../sensei/types.js";
import { isFinished, ISSUE_NOTE } from "../sensei/types.js";
import { isPersonId } from "../shared/ask.js";
import { ASKS_IS } from "./definitions.js";
import type { Runs } from "./runs.js";
import { Refused } from "./runs.js";
import type { Issue, Kept, World } from "./world.js";

interface RuleRecord extends Omit<RuleSpec, "name" | "start"> {
  id: string;
  name: string | null;
  /** Null: the plain run on the source's repository, which Genba never asks for and the fake does not run. */
  start: { agent: string } | null;
  draft: boolean;
  /** The person the rule's runs ask when they wait. Null: nobody named. */
  asks: string | null;
  paused: boolean;
  paused_why: string | null;
  created_at: string;
  updated_at: string;
  /** Issue numbers waiting for a place, in order. */
  queue: number[];
  /** The runs it started, oldest first. */
  runs: string[];
}

export type Labelled = "started" | "waits" | "refused" | "no_rule";

const DAY = 86_400_000;
const MOST_RULES = 20;
/** The most one run may spend. */
const MOST_AN_ITEM = 50;
/** In the order Sensei lists them to whoever sent another. `asks` only on a Sensei that has it. */
const RULE_KEYS = ["source_id", "when", "name", "start", "at_once", "a_day_usd", "a_month_usd", "an_item_usd", "draft", "asks"] as const;

export class Rules {
  readonly rules = new Map<string, RuleRecord>();
  /** What a rule refused, each with why: on Sensei this is a comment on the issue. */
  readonly refused: { rule: string; number: number; why: string }[] = [];

  constructor(
    private readonly world: World,
    private readonly runs: Runs,
  ) {
    world.onEnd = () => {
      // A place came free, on one rule or under the account's limit.
      for (const rule of this.rules.values()) this.#next(rule);
    };
  }

  // ---------------------------------------------------------------- sources

  sources(): Source[] {
    return this.world.repos
      .filter((repo) => repo.provider === "github")
      .map((repo) => {
        const lapsed = Boolean(repo.error);
        const app = repo.connection === "github_app";
        return {
          id: repo.id,
          kind: "github",
          where: repo.url.replace("https://github.com/", ""),
          url: repo.url,
          state: lapsed ? "lapsed" : "connected",
          can: { read: !lapsed, start: app && !lapsed, write_back: app && !lapsed },
          why: lapsed
            ? "Sensei's GitHub App was removed from this repository."
            : app
              ? null
              : "This repository is connected with a token, so nothing that happens there reaches Sensei.",
        };
      });
  }

  source(id: string): Source {
    const source = this.sources().find((one) => one.id === id);
    if (!source) throw new Refused(404, "source_not_found", "No such source.");
    return source;
  }

  /** A source Sensei can read now. */
  #readable(id: string): Source {
    const source = this.source(id);
    if (source.state === "lapsed") throw new Refused(409, "source_lapsed", source.why ?? "Sensei has no access to the repository now.");
    return source;
  }

  /** The repository is gone from Sensei's reach: its rules are paused until a person resumes them. */
  lapse(where: string, why = "Sensei's GitHub App was removed from this repository."): void {
    const repo = this.world.repos.find((one) => one.url === `https://github.com/${where}`);
    if (!repo) throw new Error(`The fake has no repository ${where}.`);
    repo.error = why;
    for (const rule of this.rules.values()) {
      if (rule.source_id === repo.id && !rule.paused) this.pause(rule.id, "its source lapsed");
    }
  }

  /** The repository is connected again. Its rules stay paused until resumed. */
  reconnect(where: string): void {
    const repo = this.world.repos.find((one) => one.url === `https://github.com/${where}`);
    if (repo) repo.error = null;
  }

  #issue(where: string, number: number): Issue | undefined {
    return this.world.issues.get(where)?.find((issue) => issue.number === number);
  }

  #brief(where: string, issue: Issue): SourceItem {
    return {
      number: issue.number,
      title: issue.title,
      url: `https://github.com/${where}/issues/${issue.number}`,
      labels: issue.labels,
      assignees: issue.assignees,
      author: issue.author,
      author_may_ask: issue.author_may_ask,
      why_not: issue.why_not,
      comments: issue.comments.length,
      created_at: issue.created_at,
      updated_at: issue.updated_at,
      run_id: this.#liveOn(where, issue.number)?.run.id ?? null,
    };
  }

  #liveOn(where: string, number: number, ruleId?: string): Kept | undefined {
    for (const id of this.world.open) {
      const kept = this.world.runs.get(id) as Kept;
      if (kept.rule_id && kept.item?.where === where && kept.item.number === number && (!ruleId || kept.rule_id === ruleId)) {
        if (kept.run.policy.dry_run !== true) return kept;
      }
    }
    return undefined;
  }

  items(sourceId: string, query: { label?: string; assignee?: string; limit?: number; cursor?: string }): { items: SourceItem[]; next: string | null } {
    const source = this.#readable(sourceId);
    // A limit outside 1 to 100 is brought inside, not refused. The cursor is the page's number, as text.
    const limit = Math.min(100, Math.max(1, Math.trunc(query.limit ?? 30) || 30));
    if (query.cursor !== undefined && !/^[1-9]\d{0,5}$/.test(query.cursor)) throw new Refused(400, "invalid_cursor", "The cursor is the next of the page before.");
    const page = Number(query.cursor ?? 1);
    const from = (page - 1) * limit;
    const all = [...(this.world.issues.get(source.where) ?? [])]
      .filter((issue) => (!query.label || issue.labels.includes(query.label)) && (!query.assignee || issue.assignees.includes(query.assignee)))
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.number - a.number);
    const shown = all.slice(from, from + limit);
    return { items: shown.map((issue) => this.#brief(source.where, issue)), next: from + limit < all.length ? String(page + 1) : null };
  }

  item(sourceId: string, number: number): SourceItemFull {
    const source = this.#readable(sourceId);
    const issue = this.#issue(source.where, number);
    if (!issue) throw new Refused(404, "item_not_found", "No such item.");
    // `comments` stays the count. What a run would be given is beside it.
    return { ...this.#brief(source.where, issue), body: issue.body.slice(0, 12_000), comments_that_count: issue.comments.slice(-20) };
  }

  shape(sourceId: string): { labels: { name: string; color: string }[]; columns: string[]; assignees: string[] } {
    const source = this.#readable(sourceId);
    const issues = this.world.issues.get(source.where) ?? [];
    const labels = [...new Set(issues.flatMap((issue) => issue.labels))].sort();
    const assignees = [...new Set(issues.flatMap((issue) => issue.assignees))].sort();
    return { labels: labels.map((name) => ({ name, color: name === "bug" ? "d73a4a" : "6d5df6" })), columns: [], assignees };
  }

  // ---------------------------------------------------------------- rules

  public(rule: RuleRecord): Rule {
    const source = this.sources().find((one) => one.id === rule.source_id);
    const now = this.world.clock.now;
    const day = now - (now % DAY);
    const date = new Date(now);
    const month = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    let started = 0;
    let live = 0;
    let today = 0;
    let thisMonth = 0;
    for (let index = rule.runs.length - 1; index >= 0; index--) {
      const kept = this.world.runs.get(rule.runs[index]) as Kept;
      const at = Date.parse(kept.run.created_at);
      const dry = kept.run.policy.dry_run === true;
      if (!dry && !isFinished(kept.run)) live += 1;
      if (at < month) break;
      thisMonth += kept.run.usage.usd ?? 0;
      if (at < day) continue;
      today += kept.run.usage.usd ?? 0;
      if (!dry) started += 1;
    }
    return {
      id: rule.id,
      name: rule.name,
      source_id: rule.source_id,
      when: rule.when,
      start: rule.start,
      at_once: rule.at_once,
      a_day_usd: rule.a_day_usd,
      a_month_usd: rule.a_month_usd,
      an_item_usd: rule.an_item_usd,
      draft: rule.draft,
      // On every rule of a Sensei that asks by itself, null on the ones that name nobody. Not there at all on one that does not.
      ...(this.world.parts.asks_policy ? { asks: rule.asks } : {}),
      paused: rule.paused,
      paused_why: rule.paused_why,
      created_at: rule.created_at,
      updated_at: rule.updated_at,
      source: { kind: "github", where: source?.where ?? "" },
      today: { started, live, waiting: rule.queue.length, spent_usd: Math.round(today * 100) / 100 },
      month: { spent_usd: Math.round(thisMonth * 100) / 100 },
      created_by: null,
    };
  }

  list(): Rule[] {
    return [...this.rules.values()].map((rule) => this.public(rule));
  }

  get(id: string): RuleRecord {
    const rule = this.rules.get(id);
    if (!rule) throw new Refused(404, "rule_not_found", "No such rule.");
    return rule;
  }

  #check(body: Record<string, unknown>, self?: string): Partial<RuleSpec> & { draft?: boolean; asks?: string | null } {
    const bad = (message: string): never => {
      throw new Refused(400, "invalid_rule", message);
    };
    const keys = RULE_KEYS.filter((key) => key !== "asks" || this.world.parts.asks_policy);
    for (const key of Object.keys(body)) {
      // `paused` is not a key: pause and resume are routes.
      if (!(keys as readonly string[]).includes(key)) bad(`Unknown key '${key}'. A rule takes: ${keys.join(", ")}.`);
    }
    const sent = body as Partial<RuleSpec> & { draft?: boolean; asks?: string | null };
    if (sent.when !== undefined) {
      const label = (sent.when as { label?: unknown } | null)?.label;
      if (typeof label !== "string" || !label || label.length > 50) bad("when is a label of at most 50 characters.");
    }
    if (sent.at_once !== undefined && (!Number.isInteger(sent.at_once) || sent.at_once < 1 || sent.at_once > 20)) bad("at_once is 1 to 20.");
    if (sent.name !== undefined && sent.name !== null && (typeof sent.name !== "string" || sent.name.length > 80)) bad("A rule's name is at most 80 characters.");
    if (sent.draft !== undefined && typeof sent.draft !== "boolean") bad("draft is true or false.");
    for (const key of ["a_day_usd", "a_month_usd", "an_item_usd"] as const) {
      const value = sent[key];
      const most = key === "an_item_usd" ? MOST_AN_ITEM : 1_000_000;
      if (value !== undefined && value !== null && (typeof value !== "number" || value < 0.01 || value > most)) bad(`${key} is 0.01 to ${most}, or null.`);
    }
    if (sent.start !== undefined && sent.start !== null) {
      const definition = typeof sent.start.agent === "string" ? this.world.definition(sent.start.agent) : undefined;
      if (!definition) bad("The agent is not on the project.");
      if (definition?.tasks !== undefined) bad("A rule cannot start a batch.");
      const input = (definition?.input ?? {}) as Record<string, unknown>;
      if (!("issue" in input) && !("issue?" in input)) bad("The agent's input does not take an issue.");
    }
    const mine = self ? this.rules.get(self) : undefined;
    const sourceId = sent.source_id ?? mine?.source_id;
    if (sent.source_id !== undefined) {
      if (typeof sent.source_id !== "string") bad("source_id is a source's id.");
      const source = this.source(sent.source_id);
      if (!source.can.start) throw new Refused(409, "source_cannot_start", source.why ?? "Sensei cannot start work from this source.");
    }
    // A label is one rule's in a repository, whatever its case.
    const label = (sent.when?.label ?? mine?.when.label)?.toLowerCase();
    for (const other of this.rules.values()) {
      if (other.id !== self && other.source_id === sourceId && other.when.label.toLowerCase() === label) {
        throw new Refused(409, "label_taken", "Another rule of the project on that source has the label.");
      }
    }
    if (sent.asks !== undefined && sent.asks !== null) {
      // The person the rule's runs ask when they wait: an id, never taken at its word.
      if (!isPersonId(typeof sent.asks === "string" ? sent.asks.trim() : sent.asks)) bad(`${ASKS_IS} Send null for the person each run is started for.`);
      const who = (sent.asks as string).trim().toLowerCase();
      const why = this.world.cannotAnswer(who);
      if (why === "no_person") throw new Refused(404, "person_not_found", "No such person in this account. GET /v1/people lists them.");
      if (why) throw new Refused(409, "person_cannot_answer", "That person can read runs and not answer them. Ask someone who can, or have an admin change their role under Team.");
      sent.asks = who;
    }
    return sent;
  }

  create(body: Record<string, unknown>): Rule {
    if (typeof body.source_id !== "string" || body.when === undefined) throw new Refused(400, "invalid_rule", "A rule needs source_id and when.");
    const sent = this.#check(body);
    if (this.rules.size >= MOST_RULES) throw new Refused(409, "too_many_rules", `The project has ${MOST_RULES} rules.`);
    const cents = (value: number | null | undefined): number | null => (typeof value === "number" ? Math.round(value * 100) / 100 : null);
    const now = this.world.clock.iso();
    const rule: RuleRecord = {
      id: this.world.id(),
      name: sent.name ?? null,
      source_id: body.source_id,
      when: { label: (sent.when as { label: string }).label },
      start: sent.start ?? null,
      at_once: sent.at_once ?? 3,
      a_day_usd: cents(sent.a_day_usd),
      a_month_usd: cents(sent.a_month_usd),
      an_item_usd: cents(sent.an_item_usd),
      draft: sent.draft ?? true,
      asks: sent.asks ?? null,
      paused: false,
      paused_why: null,
      created_at: now,
      updated_at: now,
      queue: [],
      runs: [],
    };
    this.rules.set(rule.id, rule);
    return this.public(rule);
  }

  update(id: string, body: Record<string, unknown>): Rule {
    const rule = this.get(id);
    const sent = this.#check(body, id);
    if (Object.keys(body).length === 0) throw new Refused(400, "invalid_rule", "There is nothing to change.");
    for (const key of RULE_KEYS) {
      if (sent[key] !== undefined) Object.assign(rule, { [key]: sent[key] });
    }
    rule.updated_at = this.world.clock.iso();
    this.#next(rule);
    return this.public(rule);
  }

  remove(id: string): void {
    this.get(id);
    this.rules.delete(id);
  }

  pause(id: string, why = "by a person"): Rule {
    const rule = this.get(id);
    rule.paused = true;
    rule.paused_why = why;
    rule.updated_at = this.world.clock.iso();
    return this.public(rule);
  }

  resume(id: string): Rule {
    const rule = this.get(id);
    const source = this.sources().find((one) => one.id === rule.source_id);
    if (source?.state === "lapsed") throw new Refused(409, "source_lapsed", source.why ?? "The rule's source is still lapsed.");
    rule.paused = false;
    rule.paused_why = null;
    rule.updated_at = this.world.clock.iso();
    this.#next(rule);
    return this.public(rule);
  }

  // ---------------------------------------------------------------- starting items

  /** GitHub says a label was put on an issue. */
  label(where: string, number: number, label: string): Labelled {
    const issue = this.#issue(where, number);
    if (!issue) throw new Error(`The fake has no issue ${number} in ${where}.`);
    if (!issue.labels.includes(label)) issue.labels.push(label);
    issue.updated_at = this.world.clock.iso();
    if (!this.world.parts.rules) return "no_rule";
    const source = this.sources().find((one) => one.where === where);
    const rule = [...this.rules.values()].find((one) => one.source_id === source?.id && one.when.label === label);
    if (!rule || !source?.can.start) return "no_rule";

    const refuse = (why: string): Labelled => {
      this.refused.push({ rule: rule.id, number, why });
      return "refused";
    };
    // A paused rule is asked nothing new.
    if (rule.paused) return refuse("The rule is paused.");
    if (!rule.start) return "no_rule";
    if (!issue.author_may_ask) return refuse(issue.why_not ?? "The author cannot push to the repository.");
    if (this.#liveOn(where, number, rule.id) || rule.queue.includes(number)) return refuse("Sensei is already on this.");
    const over = this.#overCap(rule);
    if (over) return refuse(over);
    if (this.#live(rule) >= rule.at_once || this.world.busy() >= 20) {
      if (rule.queue.length >= 50) return refuse("Too many already wait for this rule.");
      rule.queue.push(number);
      return "waits";
    }
    this.#start(rule, where, issue, false);
    return "started";
  }

  #live(rule: RuleRecord): number {
    return this.public(rule).today.live;
  }

  #overCap(rule: RuleRecord): string | null {
    const shown = this.public(rule);
    if (rule.a_day_usd !== null && shown.today.spent_usd >= rule.a_day_usd) return "The rule has spent what it may in a day.";
    if (rule.a_month_usd !== null && shown.month.spent_usd >= rule.a_month_usd) return "The rule has spent what it may in a month.";
    return null;
  }

  #start(rule: RuleRecord, where: string, issue: Issue, dry: boolean): Kept {
    const item: RunItem = {
      source: "github",
      where,
      number: issue.number,
      url: `https://github.com/${where}/issues/${issue.number}`,
      title: issue.title,
    };
    const input = {
      issue: {
        note: ISSUE_NOTE,
        number: issue.number,
        title: issue.title,
        body: issue.body,
        url: item.url,
        author: issue.author,
        labels: issue.labels,
        comments: issue.comments.slice(-20),
      },
    };
    const kept = this.runs.start(rule.start?.agent ?? "", input, {
      rule_id: rule.id,
      item,
      budget: rule.an_item_usd !== null ? { usd: rule.an_item_usd } : undefined,
      // A try is the caller's own and asks nobody the rule names. A person who left, or can no longer answer, is left off:
      // sent on, the run would be refused, and every run of the rule after it.
      policy: dry ? { dry_run: true } : rule.asks !== null && this.world.parts.asks_policy && this.world.cannotAnswer(rule.asks) === null ? { asks: rule.asks } : {},
    });
    rule.runs.push(kept.run.id);
    return kept;
  }

  /** Starts what waits, in order, for as long as there is a place. */
  #next(rule: RuleRecord): void {
    const source = this.sources().find((one) => one.id === rule.source_id);
    while (source && !rule.paused && rule.queue.length > 0 && this.#live(rule) < rule.at_once && this.world.busy() < 20) {
      const number = rule.queue.shift() as number;
      const issue = this.#issue(source.where, number);
      const over = this.#overCap(rule);
      if (over) this.refused.push({ rule: rule.id, number, why: over });
      else if (issue) this.#start(rule, source.where, issue, false);
    }
  }

  /** Dry runs on real items, in the caller's name. They take no place of `at_once` and are not counted. */
  try(id: string, items: unknown, estimateOnly: unknown): TryResult {
    const rule = this.get(id);
    const numbers = Array.isArray(items) ? (items as unknown[]) : [];
    const good = numbers.length >= 1 && numbers.length <= 5 && numbers.every((one) => Number.isInteger(one) && (one as number) > 0);
    if (!good || new Set(numbers).size !== numbers.length || (estimateOnly !== undefined && typeof estimateOnly !== "boolean")) {
      throw new Refused(400, "invalid_items", "Give 1 to 5 different issue numbers.");
    }
    const definition = rule.start ? this.world.definition(rule.start.agent) : undefined;
    const each = rule.an_item_usd ?? definition?.limit?.usd ?? 5;
    const estimate = {
      estimate_usd: Math.round(numbers.length * each * 100) / 100,
      estimate_note: `A ceiling: each item may spend up to $${each.toFixed(2)}, and most spend less.`,
    };
    // With `estimate_only`, GitHub is not asked: nothing below is looked at.
    if (estimateOnly === true) return { ...estimate, runs: [] };
    const source = this.#readable(rule.source_id);
    if (!definition) throw new Refused(409, "rule_cannot_start", "The rule's agent is gone.");
    const issues = numbers.map((number) => {
      const issue = this.#issue(source.where, number as number);
      if (!issue) throw new Refused(400, "item_not_found", `Issue ${number} is not an issue of the source.`);
      if (!issue.author_may_ask) throw new Refused(409, "item_refused", issue.why_not ?? "It was written by someone who cannot push to the repository.");
      return issue;
    });
    return { ...estimate, runs: issues.map((issue) => this.world.public(this.#start(rule, source.where, issue, true))) };
  }
}
