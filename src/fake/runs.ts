/**
 * How the fake Sensei moves runs: a run with steps starts each step as a
 * run of its own, a step works for as long as its script says and then
 * passes, sends back, fails or waits for a person. The states and events are
 * the ones the fact sheet lists.
 */
import type { Definition, LineStep, Run, RunItem, StepPolicy } from "../sensei/types.js";
import { isFinished } from "../sensei/types.js";
import { ASK_CAP, cleanNote, isPersonId, NOTE_MAX } from "../shared/ask.js";
import { missingInput, policyProblem } from "./definitions.js";
import { evaluate, resolve } from "./expr.js";
import type { Kept, Pull, ScriptFile, StepScript, World } from "./world.js";
import { PROJECT_ID, USER_ID } from "./world.js";

/** A person's name as Sensei answers it: none when there is none, or when it is an email address. */
export function publicName(name: string | null): string | null {
  const text = name?.trim() ?? "";
  return text && !/^\S+@\S+$/.test(text) ? text : null;
}

/** An answer that is not 2xx, in Sensei's error shape. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface StartOptions {
  budget?: { usd?: number; minutes?: number; steps?: number };
  policy?: Record<string, unknown>;
  rule_id?: string | null;
  item?: RunItem | null;
  schedule_id?: string | null;
  parent?: Kept;
  step?: string;
  /** A problem found while the step was made ready. The run is made, and fails at once. */
  broken?: string;
  /** A definition sent with the request instead of a saved agent's name. It has no name, and nothing is saved. */
  inline?: Definition;
}

const REQUEST_POLICY = "open_pr approve_before_push branch callback_url dry_run test_command image pr draft closes pool try_ref".split(" ");
const CARRIED = ["open_pr", "approve_before_push", "dry_run"];
const DASHBOARD = "https://sensei.demo.invalid";

const DEFAULT_DOING = {
  agent: ["Reading the issue", "Writing down what it found"],
  repo: ["Reading the code", "Making the change", "Running the tests"],
};

export class Runs {
  constructor(private readonly world: World) {}

  // ---------------------------------------------------------------- starting

  start(agent: string | null, input: Record<string, unknown>, options: StartOptions = {}): Kept {
    const world = this.world;
    const saved = agent === null ? undefined : world.agents.get(agent);
    const definition = agent === null ? options.inline : saved?.versions.at(-1)?.definition;
    if (!definition || (agent !== null && !saved)) throw new Refused(404, "agent_not_found", "No such agent.");
    const policy = options.policy ?? {};
    if (!options.parent) {
      for (const key of Object.keys(policy)) {
        if (!REQUEST_POLICY.includes(key)) throw new Refused(400, "invalid_policy", `Unknown policy key "${key}".`);
      }
      const missing = missingInput(definition.input as Record<string, unknown> | undefined, input);
      if (missing) throw new Refused(400, "invalid_input", `The input needs "${missing}".`);
      if (world.credits_usd <= 0) throw new Refused(402, "credits_used_up", "The credit is used up.");
      if (world.busy() >= 20) throw new Refused(429, "too_many_runs", "Too many runs at once.");
    }

    const kind = definition.steps ? "steps" : definition.repo ? "repo" : "agent";
    const issue = (input.issue as { number?: number } | undefined)?.number ?? null;
    const usd = Math.min(50, options.budget?.usd ?? definition.limit?.usd ?? 5);
    const id = world.id();
    const run: Run = {
      id,
      object: "run",
      project_id: PROJECT_ID,
      agent,
      agent_version: saved?.versions.length ?? null,
      input,
      output: null,
      ask: null,
      parent_run_id: options.parent?.run.id ?? null,
      step: options.step ?? null,
      step_item: null,
      schedule_id: options.schedule_id ?? null,
      // A step is started by whoever started the run it is a step of.
      started_by: options.parent ? (options.parent.run.started_by ?? null) : (world.acting ?? world.keyMaker),
      outcome: null,
      outcome_note: null,
      outcome_at: null,
      repo_url: definition.repo ?? "",
      base_ref: null,
      base_sha: null,
      task: agent ?? "",
      model: "Sensei",
      budget: { usd, minutes: Math.min(120, options.budget?.minutes ?? definition.limit?.minutes ?? 30), steps: Math.min(200, options.budget?.steps ?? definition.limit?.steps ?? 60) },
      attempts: 1,
      policy,
      status: "queued",
      waiting_for: null,
      result: null,
      usage: {},
      error: null,
      created_at: world.clock.iso(),
      started_at: null,
      finished_at: null,
      url: `${DASHBOARD}/sensei/runs/${id}`,
    };
    const kept: Kept = {
      run,
      kind,
      definition,
      script: agent === null ? world.oneOff(input) : world.script(agent, typeof issue === "number" ? issue : null, kind),
      phase: 0,
      at_step: 0,
      children: {},
      scope: { input },
      summary: ((definition.steps ?? []) as LineStep[]).map((step) => ({ id: step.id, status: "pending" })),
      pull: null,
      told_waiting: null,
      rule_id: options.rule_id ?? options.parent?.rule_id ?? null,
      item: options.item ?? null,
    };
    // A run with steps says where each step stands for as long as it lives.
    if (kind === "steps") run.result = { kind: "steps", steps: kept.summary };
    world.runs.set(id, kept);
    world.order.push(id);
    if (!options.parent) world.open.add(id);
    world.emit(id, "status", { status: "queued" });

    if (options.broken) {
      this.#later(kept, 1000, () => this.#finish(kept, "failed", options.broken));
    } else if (kind === "steps") {
      this.#later(kept, 1000, () => {
        run.started_at = world.clock.iso();
        this.#look(kept);
      });
    } else {
      this.#later(kept, 1000, () => this.#work(kept));
    }
    return kept;
  }

  /** Does `act` later, unless the run changed course before then. */
  #later(kept: Kept, ms: number, act: () => void): void {
    const phase = kept.phase;
    this.world.clock.later(ms, () => {
      if (kept.phase === phase && !isFinished(kept.run)) act();
    });
  }

  // ---------------------------------------------------------------- a run with steps

  /** Looks at where a run with steps stands and moves it as far as it can go. */
  #look(parent: Kept): void {
    const world = this.world;
    const steps = (parent.definition.steps ?? []) as LineStep[];
    if (isFinished(parent.run)) return;
    this.#sumUsage(parent);

    for (;;) {
      const step = steps[parent.at_step];
      if (!step) return this.#endParent(parent);
      const childId = parent.children[step.id];
      const line = parent.summary[parent.at_step];

      if (!childId) {
        if ((parent.run.usage.usd ?? 0) >= (parent.run.budget.usd ?? 5)) {
          this.#cancelChildren(parent);
          return this.#finish(parent, "failed", "budget_usd");
        }
        if (step.when !== undefined && !evaluate(step.when, parent.scope)) {
          line.status = "skipped";
          world.emit(parent.run.id, "stage", { step: step.id, status: "skipped", runs: [] });
          parent.at_step += 1;
          continue;
        }
        const child = this.#startStep(parent, step);
        parent.children[step.id] = child.run.id;
        line.status = "running";
        line.runs = [child.run.id];
        parent.run.status = "running";
        parent.run.waiting_for = "steps";
        world.emit(parent.run.id, "stage", { step: step.id, status: "started", runs: [child.run.id] });
        return;
      }

      const child = world.runs.get(childId) as Kept;
      if (child.run.status === "waiting") {
        parent.run.status = "waiting";
        parent.run.waiting_for = "step";
        line.status = "waiting";
        if (parent.told_waiting !== `${childId}:${child.run.attempts}`) {
          parent.told_waiting = `${childId}:${child.run.attempts}`;
          world.emit(parent.run.id, "waiting", { for: "step", step: step.id, run: childId, ...(child.run.ask ?? {}) });
        }
        return;
      }
      if (!isFinished(child.run)) {
        parent.run.status = "running";
        parent.run.waiting_for = "steps";
        line.status = "running";
        return;
      }
      if (child.run.status === "failed" || child.run.status === "cancelled") {
        line.status = "failed";
        world.emit(parent.run.id, "stage", { step: step.id, status: "failed", runs: [childId], message: child.run.error });
        return this.#finish(parent, "failed", child.run.error === "out_of_credits" ? "out_of_credits" : `step_failed: ${step.id}`);
      }
      const output = this.#handsOn(child);
      parent.scope[step.id] = { output };
      line.status = child.run.status;
      line.output = output;
      if (child.pull) parent.pull = child.pull;
      world.emit(parent.run.id, "stage", { step: step.id, status: "finished", runs: [childId] });
      parent.at_step += 1;
    }
  }

  #startStep(parent: Kept, step: LineStep): Kept {
    const scope = parent.scope;
    const input: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(step.input ?? {})) input[name] = resolve(value, scope);

    const policy: Record<string, unknown> = {};
    for (const key of CARRIED) {
      if (parent.run.policy[key] !== undefined) policy[key] = parent.run.policy[key];
    }
    let broken: string | undefined;
    for (const [key, value] of Object.entries((step.policy ?? {}) as StepPolicy)) {
      const resolved = resolve(value, scope);
      // A value that resolves to nothing leaves its key out, as a key left out of a request does.
      if (resolved === null || resolved === undefined) continue;
      const problem = policyProblem(key, resolved);
      if (problem) broken ??= `steps.${step.id}.policy: ${problem}`;
      policy[key] = resolved;
    }
    // A try opens nothing, whatever a step says.
    if (parent.run.policy.dry_run === true) policy.dry_run = true;

    const left = Math.max(0.01, (parent.run.budget.usd ?? 5) - (parent.run.usage.usd ?? 0));
    return this.start(step.agent, input, { parent, step: step.id, policy, budget: { usd: left }, broken });
  }

  /** What a step hands the next one. */
  #handsOn(child: Kept): unknown {
    const result = child.run.result ?? {};
    if (child.kind !== "repo") return result.output ?? null;
    const out: Record<string, unknown> = { status: child.run.status };
    for (const key of ["summary", "pr_url", "branch", "diff_stat"]) {
      if (result[key] !== undefined && result[key] !== null) out[key] = result[key];
    }
    if (this.world.parts.step_policy) {
      const pull = child.pull ? this.world.pulls.get(child.pull) : undefined;
      if (pull?.number) out.pr_number = pull.number;
      if (result.commit) out.commit = result.commit;
    }
    return out;
  }

  #endParent(parent: Kept): void {
    const last = [...parent.summary].reverse().find((one) => one.status !== "skipped" && one.status !== "pending");
    parent.run.result = { kind: "steps", steps: parent.summary, output: last?.output };
    parent.run.output = last?.output ?? null;
    this.#finish(parent, last?.status === "verified" || last?.status === "unverified" ? last.status : "done");
  }

  #sumUsage(parent: Kept): void {
    let usd = 0;
    let seconds = 0;
    let asked = 0;
    for (const id of Object.values(parent.children)) {
      const usage = this.world.runs.get(id)?.run.usage ?? {};
      usd += usage.usd ?? 0;
      seconds += usage.seconds ?? 0;
      asked += (usage.asked as number | undefined) ?? 0;
    }
    parent.run.usage = { usd: round(usd), seconds, asked };
  }

  /**
   * A step moved. Sensei sets the parent to `queued` for a moment before it
   * looks at its steps again, keeping `waiting_for`. The fake does the same,
   * because a reader of the public run has to live with it.
   */
  #wake(parent: Kept): void {
    if (isFinished(parent.run)) return;
    parent.run.status = "queued";
    this.#later(parent, 300, () => this.#look(parent));
  }

  // ---------------------------------------------------------------- a step at work

  #work(kept: Kept): void {
    const { world } = this;
    const run = kept.run;
    run.status = "running";
    run.waiting_for = null;
    run.started_at ??= world.clock.iso();
    world.emit(run.id, "status", { status: "working" });
    const seconds = kept.script.seconds ?? (kept.kind === "repo" ? 90 : 20);
    const doing = kept.script.doing ?? DEFAULT_DOING[kept.kind === "repo" ? "repo" : "agent"];
    doing.forEach((text, index) => {
      this.#later(kept, (seconds * 1000 * index) / doing.length + 500, () => world.emit(run.id, "note", { text }));
    });
    this.#later(kept, seconds * 1000, () => this.#worked(kept, seconds));
    this.#moved(kept);
  }

  #worked(kept: Kept, seconds: number): void {
    const { world } = this;
    const { run, script } = kept;
    const asked = script.usd ?? (kept.kind === "repo" ? 0.6 : 0.04);
    // A run of a definition sent with the request stops at its limit, as Sensei stops any run.
    const over = run.agent === null && asked > (run.budget.usd ?? 5);
    const usd = over ? (run.budget.usd ?? 5) : asked;
    run.usage = {
      ...run.usage,
      usd: round((run.usage.usd ?? 0) + usd),
      seconds: (run.usage.seconds ?? 0) + seconds,
      steps: ((run.usage.steps as number | undefined) ?? 0) + 6,
    };
    world.credits_usd = round(world.credits_usd - usd);
    if (over) return this.#finish(kept, "failed", "budget_usd");
    const end = script.end ?? "pass";
    if (end === "fail") {
      const words = script.why === undefined ? "The work could not be finished." : script.why;
      // An empty reason is a failure Sensei gives no reason for.
      return this.#finish(kept, "failed", script.code ? (words ? `${script.code}: ${words}` : script.code) : words || undefined);
    }

    if (kept.kind === "agent") {
      if (end === "ask" && run.attempts === 1) {
        const ask = script.ask ?? { tool: "github", action: "create_comment", why: "It wants to ask the author a question." };
        run.ask = { arguments: {}, ...ask };
        run.result = { kind: "agent", ask: run.ask };
        return this.#wait(kept, "ask", { for: "ask", ...run.ask });
      }
      const output = "raw" in script ? script.raw : made(kept.definition.output as Record<string, unknown> | undefined, script, end !== "send_back");
      run.result = {
        kind: "agent",
        output,
        summary: script.summary ?? "",
        evidence: script.evidence ?? [],
        not_sure: script.not_sure ?? [],
        steps: 6,
      };
      run.output = output;
      return this.#finish(kept, "done");
    }

    // A change to a repository. A correction is taken to have fixed what did not verify.
    const verified = end !== "unverified" || run.attempts > 1;
    const files = script.files ?? [{ path: "src/index.ts", added: 12, removed: 3 }];
    run.result = {
      attempt: run.attempts,
      summary: script.summary ?? "Made the change.",
      evidence: script.evidence ?? [],
      not_sure: script.not_sure ?? [],
      verification: { ok: verified, command: kept.definition.check ?? "npm test" },
      diff_stat: shortstat(files),
      changed_files: files.map((file) => file.path),
      patch: script.patch ?? patchOf(files),
      base_sha: "4f1c2aa",
    };
    if (run.policy.dry_run === true) return this.#finish(kept, verified ? "verified" : "unverified");
    if (run.policy.approve_before_push === true || !verified) {
      return this.#wait(kept, "approval", {
        for: "approval",
        status: verified ? "verified" : "unverified",
        verification: run.result.verification,
        diff_stat: run.result.diff_stat,
      });
    }
    this.#deliver(kept, "verified");
  }

  #wait(kept: Kept, what: "ask" | "approval", data: Record<string, unknown>): void {
    kept.run.status = "waiting";
    kept.run.waiting_for = what;
    kept.run.usage = { ...kept.run.usage, asked: ((kept.run.usage.asked as number | undefined) ?? 0) + 1 };
    if (this.world.waitShowsAfter_s > 0) this.#later(kept, this.world.waitShowsAfter_s * 1000, () => this.world.emit(kept.run.id, "waiting", data));
    else this.world.emit(kept.run.id, "waiting", data);
    this.#moved(kept);
  }

  /** Pushes the change and opens or updates the pull request. */
  #deliver(kept: Kept, status: "verified" | "unverified"): void {
    const { world } = this;
    const { run } = kept;
    const where = (kept.definition.repo ?? "").replace("https://github.com/", "");
    const commit = run.id.slice(-7);
    const result = run.result ?? {};
    const working = typeof run.policy.pr === "number" ? [...world.pulls.values()].find((pull) => pull.where === where && pull.number === run.policy.pr) : undefined;
    if (typeof run.policy.pr === "number" && !working) {
      return this.#finish(kept, "failed", `There is no open pull request ${run.policy.pr} in ${where}.`);
    }
    const branch = working?.branch ?? (typeof run.policy.branch === "string" ? run.policy.branch : `sensei/${run.id.slice(-8)}`);
    Object.assign(result, { branch, commit, pr_url: null, delivery: "branch" });
    if (working) {
      Object.assign(result, { pr_url: working.url, delivery: "pull_request_update", comment_url: `${working.url}#issuecomment-${commit}` });
      kept.pull = working.url;
    } else if (run.policy.open_pr !== false) {
      const number = world.nextPull(where);
      const pull: Pull = {
        url: `https://github.com/${where}/pull/${number}`,
        number,
        state: "open",
        checks: "passed",
        merged_at: null,
        closed_at: null,
        where,
        branch,
        draft: run.policy.draft === true,
        closes: typeof run.policy.closes === "number" ? run.policy.closes : null,
        seen: null,
        read_at: null,
      };
      world.pulls.set(pull.url, pull);
      Object.assign(result, { pr_url: pull.url, delivery: "pull_request" });
      kept.pull = pull.url;
      const fate = kept.script.fate;
      if (fate && "checks" in fate) pull.checks = fate.checks;
      else if (fate) world.clock.later(fate.after_s * 1000, () => this.movePull(pull.url, fate.state));
    }
    run.result = result;
    world.emit(run.id, "change", { branch, pr_url: result.pr_url, diff_stat: result.diff_stat });
    this.#finish(kept, status);
  }

  /**
   * What happens to a pull request on GitHub: someone merges it, closes it,
   * its checks fail or pass, or it is gone. A run shows it once Sensei has
   * read it again. For tests and the demo.
   */
  movePull(url: string, to: "merged" | "closed" | "failing" | "passed" | "missing"): Pull {
    const pull = this.world.pulls.get(url);
    if (!pull) throw new Error(`The fake has no pull request ${url}.`);
    if (to === "failing" || to === "passed") pull.checks = to;
    else {
      pull.state = to;
      if (to === "merged") pull.merged_at = this.world.clock.iso();
      if (to === "closed") pull.closed_at = this.world.clock.iso();
    }
    return pull;
  }

  #finish(kept: Kept, status: string, error?: string): void {
    const { run } = kept;
    kept.phase += 1;
    run.status = status;
    run.waiting_for = null;
    run.error = error ?? null;
    run.started_at ??= this.world.clock.iso();
    run.finished_at = this.world.clock.iso();
    if (kept.kind === "steps") this.#sumUsage(kept);
    this.world.emit(run.id, "done", { status, error: run.error, usage: run.usage });
    this.#moved(kept);
  }

  #moved(kept: Kept): void {
    const parent = kept.run.parent_run_id ? this.world.runs.get(kept.run.parent_run_id) : undefined;
    if (parent) this.#wake(parent);
    else this.world.settled(kept);
  }

  // ---------------------------------------------------------------- what a person does

  get(id: string): Kept {
    const kept = this.world.runs.get(id);
    if (!kept) throw new Refused(404, "run_not_found", "No such run.");
    return kept;
  }

  /** The step that waits under a run, followed down. */
  #waitingLeaf(kept: Kept): Kept {
    if (kept.kind !== "steps") return kept;
    for (const id of Object.values(kept.children)) {
      const child = this.world.runs.get(id) as Kept;
      if (child.run.status === "waiting") return this.#waitingLeaf(child);
    }
    return kept;
  }

  answer(id: string, decision: unknown, text: unknown): Run & { answered_step_of?: string; kept?: boolean } {
    const { world } = this;
    const named = this.get(id);
    if (decision !== "approve" && decision !== "correct" && decision !== "reject") {
      throw new Refused(400, "invalid_decision", "The decision is approve, correct or reject.");
    }
    const words = typeof text === "string" ? text.trim() : "";
    if (decision === "correct" && !words) throw new Refused(400, "missing_text", "Say what to change.");
    const waits = named.run.status === "waiting" || (named.run.status === "queued" && named.run.waiting_for === "step");
    const leaf = waits ? this.#waitingLeaf(named) : named;
    if (leaf.run.status !== "waiting" || (leaf.run.waiting_for !== "ask" && leaf.run.waiting_for !== "approval")) {
      throw new Refused(409, "run_not_waiting", "The run is not waiting.");
    }
    const approval = leaf.run.waiting_for === "approval";
    if (approval && decision === "approve" && !leaf.run.result?.patch) {
      throw new Refused(409, "nothing_to_approve", "There is no change to push.");
    }
    const kept = decision === "correct";
    // A call with a person's own key is written down as that person's.
    const who = world.acting ?? USER_ID;
    world.emit(leaf.run.id, "answer", { decision, text: words, by: "api", user_id: who, kept });
    leaf.phase += 1;

    if (approval && decision === "reject") {
      leaf.run.status = "cancelled";
      leaf.run.waiting_for = null;
      leaf.run.finished_at = world.clock.iso();
      world.emit(leaf.run.id, "done", { status: "cancelled", by: "api", user_id: who });
      this.#moved(leaf);
    } else {
      leaf.run.status = "queued";
      leaf.run.waiting_for = null;
      world.emit(leaf.run.id, "status", { status: "queued", resume: decision, guidance: words, by: "api", user_id: who });
      if (approval && decision === "approve") {
        const status = (leaf.run.result?.verification as { ok?: boolean } | undefined)?.ok === false ? "unverified" : "verified";
        this.#later(leaf, 1500, () => this.#deliver(leaf, status));
      } else {
        // Another attempt, with what the person said.
        leaf.run.attempts += 1;
        this.#later(leaf, 1000, () => this.#work(leaf));
      }
      this.#moved(leaf);
    }
    const answer: Run & { answered_step_of?: string; kept?: boolean } = { ...world.public(named), kept };
    if (leaf !== named) answer.answered_step_of = named.run.id;
    return answer;
  }

  /**
   * Hands a waiting run's question to a person, as Sensei does: the checks
   * in Sensei's order, an `asked` event on the timeline of the run that
   * waits, at most five for one wait, and nothing written when that person
   * is the one the run waits for already.
   */
  ask(id: string, person: unknown, note: unknown): { asked: { id: string; name: string | null }; run_id: string } {
    const { world } = this;
    if (!isPersonId(person)) throw new Refused(400, "missing_person", "Say who to ask, by their id.");
    if (note !== undefined && note !== null && typeof note !== "string") throw new Refused(400, "invalid_note", "The note is text.");
    const words = typeof note === "string" ? cleanNote(note) : "";
    if ([...words].length > NOTE_MAX) throw new Refused(400, "invalid_note", `The note is at most ${NOTE_MAX} characters.`);
    const named = this.get(id);
    const waits = named.run.status === "waiting" || (named.run.status === "queued" && named.run.waiting_for === "step");
    const leaf = waits ? this.#waitingLeaf(named) : named;
    if (leaf.run.status !== "waiting" || (leaf.run.waiting_for !== "ask" && leaf.run.waiting_for !== "approval")) {
      throw new Refused(409, "run_not_waiting", "The run is not waiting for an answer.");
    }
    const found = world.people.find((one) => one.id.toLowerCase() === person.toLowerCase() && !one.removed && !one.account);
    if (!found) throw new Refused(404, "person_not_found", "No such person in this account.");
    if (found.role !== "admin" && found.role !== "developer") throw new Refused(409, "person_cannot_answer", "This person cannot answer a run.");
    const events = world.events.get(leaf.run.id) ?? [];
    const wait = events.findLastIndex((event) => event.kind === "waiting");
    const told = events.filter((event) => event.kind === "waiting").length;
    if (wait < 0 || told < ((leaf.run.usage.asked as number | undefined) ?? 0)) {
      throw new Refused(409, "run_not_waiting", "The wait is not on the timeline yet. Ask again in a moment.");
    }
    const since = events.slice(wait + 1).filter((event) => event.kind === "asked");
    // As Sensei does it: only a person named by an `asked` event of this wait is "already the one asked".
    // Asking the person who started the run, when nobody was asked yet, writes an event like any other.
    const now = (since.at(-1)?.data.user_id as string | undefined) ?? null;
    const answer = { asked: { id: found.id, name: publicName(found.name) }, run_id: leaf.run.id };
    if (now === found.id) return answer;
    if (since.length >= ASK_CAP) throw new Refused(429, "asked_too_often", "This wait was handed on five times.");
    world.emit(leaf.run.id, "asked", { user_id: found.id, by_user_id: world.acting ?? world.keyMaker, by: "genba", ...(words ? { note: words } : {}) });
    return answer;
  }

  /**
   * The account's people as `GET /v1/people` answers them: those not
   * removed, by name with the case folded and then by id, the ones with no
   * name last, 200 at most.
   */
  people(): { object: "list"; data: Record<string, unknown>[]; truncated: boolean } {
    const { world } = this;
    const maker = world.people.find((one) => one.id === (world.acting ?? world.keyMaker) && !one.removed)?.id ?? null;
    const all = world.people
      .filter((one) => !one.removed && !one.account)
      .map((one) => ({ id: one.id, name: publicName(one.name), role: one.role }))
      .sort((a, b) => {
        if ((a.name === null) !== (b.name === null)) return a.name === null ? 1 : -1;
        const [left, right] = [(a.name ?? "").toLowerCase(), (b.name ?? "").toLowerCase()];
        return left < right ? -1 : left > right ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
    return {
      object: "list",
      data: all.slice(0, 200).map((one) => ({
        ...one,
        can: { change: one.role === "admin" || one.role === "developer", admin: one.role === "admin" },
        you: one.id === maker,
      })),
      truncated: all.length > 200,
    };
  }

  say(id: string, text: unknown): Record<string, unknown> {
    const named = this.get(id);
    const words = typeof text === "string" ? text.trim() : "";
    if (!words) throw new Refused(400, "missing_text", "Say something.");
    if (words.length > 4000) throw new Refused(400, "text_too_long", "At most 4,000 characters.");
    if (isFinished(named.run)) throw new Refused(409, "run_finished", "The run has finished.");
    if (named.run.status === "waiting") throw new Refused(409, "run_waiting", "The run waits for an answer.");
    const working =
      named.kind === "steps"
        ? Object.values(named.children)
            .map((child) => this.world.runs.get(child) as Kept)
            .filter((child) => child.run.status === "running")
        : named.run.status === "running"
          ? [named]
          : [];
    if (working.length === 0) throw new Refused(409, "nothing_working", "Nothing is working.");
    if (working.length > 1) throw new Refused(409, "several_working", "Several steps are working.");
    const leaf = working[0];
    const event = this.world.emit(leaf.run.id, "said", { text: words, by: "api", user_id: this.world.acting ?? USER_ID });
    this.#later(leaf, 2000, () => this.world.emit(leaf.run.id, "heard", { seq: event.seq }));
    return {
      object: "said",
      run_id: leaf.run.id,
      seq: event.seq,
      status: leaf.run.status,
      url: leaf.run.url,
      ...(leaf !== named ? { said_to_step_of: named.run.id } : {}),
    };
  }

  /** Returns true when something was cancelled, false when the run had already finished. */
  cancel(id: string): boolean {
    const kept = this.get(id);
    if (isFinished(kept.run)) return false;
    this.#cancelChildren(kept);
    this.#stop(kept);
    this.#moved(kept);
    return true;
  }

  #cancelChildren(parent: Kept): void {
    for (const id of Object.values(parent.children)) {
      const child = this.world.runs.get(id) as Kept;
      if (!isFinished(child.run)) this.#stop(child);
    }
  }

  #stop(kept: Kept): void {
    kept.phase += 1;
    kept.run.status = "cancelled";
    kept.run.waiting_for = null;
    kept.run.finished_at = this.world.clock.iso();
    if (kept.kind === "steps") this.#sumUsage(kept);
    this.world.emit(kept.run.id, "done", { status: "cancelled", by: "api", user_id: this.world.acting ?? USER_ID });
  }

  outcome(id: string, outcome: unknown, note: unknown): Run & { learned_from: number } {
    const kept = this.get(id);
    const said = outcome === "right" || outcome === "success" ? "success" : outcome === "wrong" || outcome === "failure" ? "failure" : null;
    if (!said) throw new Refused(400, "invalid_outcome", "The outcome is right or wrong.");
    if (!isFinished(kept.run) || kept.run.status === "cancelled") throw new Refused(409, "run_not_finished", "The run has not finished.");
    kept.run.outcome = said;
    kept.run.outcome_note = typeof note === "string" ? note.slice(0, 2000) : null;
    kept.run.outcome_at = this.world.clock.iso();
    this.world.emit(id, "outcome", { outcome_type: said, verified_by: "user", note: kept.run.outcome_note, by: "api", ...(this.world.acting ? { user_id: this.world.acting } : {}) });
    return { ...this.world.public(kept), learned_from: 1 };
  }

  /** The newest runs first. Steps are left out unless `agent` names them, as on Sensei. */
  list(query: { status?: string; agent?: string; parent?: string; rule?: string; limit?: number }): Run[] {
    const { world } = this;
    if (query.parent) {
      const parent = world.runs.get(query.parent);
      return parent ? Object.values(parent.children).map((id) => world.public(world.runs.get(id) as Kept)) : [];
    }
    const limit = Math.min(200, Math.max(1, query.limit ?? 50));
    const found: Run[] = [];
    for (let index = world.order.length - 1; index >= 0 && found.length < limit; index--) {
      const kept = world.runs.get(world.order[index]) as Kept;
      if (kept.run.parent_run_id && !query.agent) continue;
      if (query.agent && kept.run.agent !== query.agent) continue;
      if (query.status && kept.run.status !== query.status) continue;
      if (query.rule && kept.rule_id !== query.rule) continue;
      found.push(world.public(kept));
    }
    return found;
  }
}

const round = (usd: number): number => Math.round(usd * 10_000) / 10_000;

/** An output of the shape the agent's definition asks for. */
function made(shape: Record<string, unknown> | undefined, script: StepScript, passes: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [field, kind] of Object.entries(shape ?? { summary: "text" })) {
    const name = field.replace(/\?$/, "");
    if (name === "passes") out.passes = passes;
    else if (name === "why") out.why = passes ? "" : (script.why ?? "It did not pass.");
    else if (script.output && name in script.output) out[name] = script.output[name];
    else if (kind === "boolean") out[name] = true;
    else if (kind === "number") out[name] = 1;
    else if (kind === "list") out[name] = [];
    else out[name] = name === "summary" ? (script.summary ?? "") : "";
  }
  return out;
}

function shortstat(files: ScriptFile[]): string {
  const added = files.reduce((sum, file) => sum + file.added, 0);
  const removed = files.reduce((sum, file) => sum + file.removed, 0);
  return ` ${files.length} file${files.length === 1 ? "" : "s"} changed, ${added} insertion${added === 1 ? "" : "s"}(+), ${removed} deletion${removed === 1 ? "" : "s"}(-)`;
}

/** A unified diff with the right number of lines in and out of each file. */
function patchOf(files: ScriptFile[]): string {
  return files
    .map((file) => {
      const out = Array.from({ length: file.removed }, (_, index) => `-  // line ${index + 1} as it was`);
      const into = Array.from({ length: file.added }, (_, index) => `+  // line ${index + 1} as it is now`);
      return [
        `diff --git a/${file.path} b/${file.path}`,
        `--- a/${file.path}`,
        `+++ b/${file.path}`,
        `@@ -1,${file.removed} +1,${file.added} @@`,
        ...out,
        ...into,
      ].join("\n");
    })
    .join("\n");
}
