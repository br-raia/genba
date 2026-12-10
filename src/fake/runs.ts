/**
 * How the fake Sensei moves runs: a run with steps starts each step as a
 * run of its own, a step works for as long as its script says and then
 * passes, sends back, fails or waits for a person. The states and events are
 * the ones the fact sheet lists.
 */
import type { Definition, LineStep, Run, RunItem, StepPolicy } from "../sensei/types.js";
import { isFinished } from "../sensei/types.js";
import { ASK_CAP, cleanNote, isPersonId, NOTE_MAX } from "../shared/ask.js";
import { ASKS_IS, policyProblem } from "./definitions.js";
import { evaluate, resolve } from "./expr.js";
import { checkShape, fitInput, parseShape, resolveBudget, ShapeError, type Shape, type Spec } from "./shape.js";
import type { Kept, Pull, ScriptFile, StepScript, World } from "./world.js";
import { fullSha, PROJECT_ID, USER_ID } from "./world.js";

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
  /** As it was sent: anything Sensei cannot read as a number above zero is taken as not said. */
  budget?: unknown;
  policy?: Record<string, unknown>;
  rule_id?: string | null;
  item?: RunItem | null;
  schedule_id?: string | null;
  parent?: Kept;
  step?: string;
  /** A problem found while the step was made ready. The run is made, and fails at once. */
  broken?: string;
  /** A definition sent with the request instead of a saved agent's name. */
  inline?: Definition;
  /**
   * Looks at the definition sent with the request, at the point where
   * Sensei does: refuses one it would not take, and saves one that has a
   * name. Answers with that name, or null when nothing was saved.
   */
  vet?: () => string | null;
}

const REQUEST_POLICY = "open_pr approve_before_push branch callback_url dry_run test_command image pr draft closes pool try_ref".split(" ");
/** What a step takes from the run above unless it says its own. `asks` only on a Sensei that has it. */
const CARRIED = ["open_pr", "approve_before_push", "dry_run"];
const DASHBOARD = "https://sensei.demo.invalid";
/** The longest title Sensei keeps. */
const MAX_TITLE = 250;
/** A title as the one line a commit and a pull request take: a line break or a control character is a space, and a long one is cut. */
function oneLine(text: string): string {
  // eslint-disable-next-line no-control-regex
  const line = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").split(/\s+/).filter(Boolean).join(" ");
  return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1)}…` : line;
}
/** What the same two things are called on the ask route, in Sensei's words. */
const NO_PERSON = "No such person in this account. GET /v1/people lists them.";
const CANNOT_ANSWER = "That person can read runs and not answer them. Ask someone who can, or have an admin change their role under Team.";
/** A computer costs half a cent a minute, by the second, for as long as it is up. */
export const COMPUTER_USD_A_SECOND = 0.005 / 60;
/** How long a run that is working takes to stop once it is told to. */
export const STOPS_AFTER_MS = 2000;
/** The turns the model takes in a run nobody scripted otherwise: Sensei looks at the limits between two of them. */
const TURNS = 6;

const DEFAULT_DOING = {
  agent: ["Reading the issue", "Writing down what it found"],
  repo: ["Reading the code", "Making the change", "Running the tests"],
};

export class Runs {
  constructor(private readonly world: World) {}

  // ---------------------------------------------------------------- starting

  start(agent: string | null, input: Record<string, unknown>, options: StartOptions = {}): Kept {
    const world = this.world;
    const top = !options.parent;
    // In Sensei's order: the policy and the person it names, the credit, how many runs there are, the definition, then the input.
    const policy = top ? this.policyOf(options.policy) : (options.policy ?? {});
    if (top) {
      if (world.credits_usd <= 0) {
        throw new Refused(402, "credits_used_up", "Your Sensei credits are used up. Add credits on the Usage & cost page of your Sensei dashboard to keep using the endpoint; your sessions and data are still there.");
      }
      if (world.busy() >= 20) throw new Refused(429, "too_many_runs", "20 runs are already queued or running; wait for one to finish.");
      if (agent === null) agent = options.vet?.() ?? null;
    }
    const saved = agent === null ? undefined : world.agents.get(agent);
    const definition = agent === null ? options.inline : saved?.versions.at(-1)?.definition;
    if (!definition || (agent !== null && !saved)) throw new Refused(404, "agent_not_found", "No such agent.");
    if (top) {
      if (definition.tasks !== undefined && policy.asks !== undefined) {
        throw new Refused(400, "invalid_policy", "A batch never stops to ask about one of its tasks, so there is nobody for it to ask: leave asks out.");
      }
      try {
        input = fitInput(definition, input);
      } catch (thrown) {
        if (thrown instanceof ShapeError) throw new Refused(400, "invalid_definition", thrown.message);
        throw thrown;
      }
    }

    const kind = definition.steps ? "steps" : definition.repo ? "repo" : "agent";
    const issue = (input.issue as { number?: number } | undefined)?.number ?? null;
    const budget = resolveBudget(definition.limit, options.budget);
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
      budget,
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

  /**
   * A request's policy as Sensei settles it, before anything else of the
   * request is looked at: a key it does not know is refused with the keys
   * it does, a key that says nothing is left out, and `asks` names a person
   * of the account who can answer.
   */
  policyOf(sent: unknown): Record<string, unknown> {
    const { world } = this;
    const keys = [...REQUEST_POLICY, ...(world.parts.asks_policy ? ["asks"] : [])];
    const policy: Record<string, unknown> = { ...((sent as Record<string, unknown> | null | undefined) ?? {}) };
    const unknown = Object.keys(policy).find((key) => !keys.includes(key));
    if (unknown !== undefined) throw new Refused(400, "invalid_policy", `Unknown policy key '${unknown}'. Allowed: ${[...keys].sort().join(", ")}.`);
    if (!("asks" in policy)) return policy;
    if (policy.asks === null || policy.asks === undefined) {
      delete policy.asks;
      return policy;
    }
    if (!isPersonId(typeof policy.asks === "string" ? policy.asks.trim() : policy.asks)) throw new Refused(400, "invalid_policy", ASKS_IS);
    const who = (policy.asks as string).trim().toLowerCase();
    const why = world.cannotAnswer(who);
    if (why === "no_person") throw new Refused(404, "person_not_found", NO_PERSON);
    if (why) throw new Refused(409, "person_cannot_answer", CANNOT_ANSWER);
    policy.asks = who;
    return policy;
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
          this.#cancelChildren(parent, false);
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
    // A run with steps does not wait itself, so `asks` said to it is said for its steps.
    for (const key of [...CARRIED, ...(this.world.parts.asks_policy ? ["asks"] : [])]) {
      if (parent.run.policy[key] !== undefined) policy[key] = parent.run.policy[key];
    }
    let broken: string | undefined;
    for (const [key, value] of Object.entries((step.policy ?? {}) as StepPolicy)) {
      const resolved = resolve(value, scope);
      // A value that resolves to nothing leaves its key out, as a key left out of a request does.
      if (resolved === null || resolved === undefined) continue;
      const problem = policyProblem(key, resolved);
      if (problem) broken ??= `steps.${step.id}.policy: ${problem}`;
      if (key === "title" && typeof resolved === "string") {
        // One line, as Sensei keeps it. Text that comes to nothing is nothing said.
        const title = oneLine(resolved);
        if (title) policy.title = title;
        continue;
      }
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
    // No computer is free: it stays queued, at no cost, and looks again.
    if (world.computers_full && run.status === "queued") return this.#later(kept, 1000, () => this.#work(kept));
    run.status = "running";
    run.waiting_for = null;
    run.error = null;
    run.started_at ??= world.clock.iso();
    kept.working_since = world.clock.now;
    world.emit(run.id, "status", { status: "working" });
    const whole = kept.script.seconds ?? (kept.kind === "repo" ? 90 : 20);
    const stop = kept.kind === "agent" ? this.#stopsAt(kept, whole) : null;
    const seconds = stop ? stop.seconds : whole;
    const doing = kept.script.doing ?? DEFAULT_DOING[kept.kind === "repo" ? "repo" : "agent"];
    doing.forEach((text, index) => {
      const at = (whole * 1000 * index) / doing.length + 500;
      if (at < seconds * 1000) this.#later(kept, at, () => world.emit(run.id, "note", { text }));
    });
    this.#later(kept, seconds * 1000, () => this.#worked(kept, seconds, stop));
    this.#moved(kept);
  }

  /**
   * Where Sensei stops a run with no repository at one of its limits. It
   * looks between two turns of the model, never in the middle of one: a
   * run is past its limit by what that turn cost when it is stopped, and
   * a last turn that hands in the output is not stopped at all.
   */
  #stopsAt(kept: Kept, whole: number): { seconds: number; usd: number; turns: number; why: "budget_usd" | "budget_minutes" } | null {
    const { run, script } = kept;
    const all = script.usd ?? 0.04;
    const before = run.usage.usd ?? 0;
    for (let turn = 1; turn < TURNS; turn++) {
      const seconds = (whole * turn) / TURNS;
      const usd = (all * turn) / TURNS;
      // Time is looked at first, then money.
      if (seconds > (run.budget.minutes ?? 30) * 60) return { seconds, usd, turns: turn, why: "budget_minutes" };
      if (before + usd > (run.budget.usd ?? 5)) return { seconds, usd, turns: turn, why: "budget_usd" };
    }
    return null;
  }

  /** Adds what a stretch of work used: the model's calls, and the computer for the seconds it was up. */
  #used(kept: Kept, usd: number, seconds: number, steps: number): void {
    const { run } = kept;
    const computer = Math.min(usd, seconds * COMPUTER_USD_A_SECOND);
    const sum = (name: string, more: number): number => round(((run.usage[name] as number | undefined) ?? 0) + more);
    run.usage = {
      ...run.usage,
      usd: sum("usd", usd),
      seconds: (run.usage.seconds ?? 0) + seconds,
      steps: ((run.usage.steps as number | undefined) ?? 0) + steps,
      asked: (run.usage.asked as number | undefined) ?? 0,
      // Of `usd`: what the model's calls cost, and the computer.
      tokens_usd: sum("tokens_usd", usd - computer),
      computer_usd: sum("computer_usd", computer),
      computer_seconds: Math.round((((run.usage.computer_seconds as number | undefined) ?? 0) + seconds) * 10) / 10,
    };
    this.world.credits_usd = round(this.world.credits_usd - usd);
  }

  #worked(kept: Kept, seconds: number, stop: { usd: number; turns: number; why: string } | null = null): void {
    const { world } = this;
    const { run, script } = kept;
    if (stop) {
      this.#used(kept, stop.usd, seconds, stop.turns);
      run.result = { kind: "agent", steps: stop.turns, computer: "plain", stopped_on: stop.why, summary: script.summary ?? "" };
      return this.#finish(kept, "failed", stop.why);
    }
    const asked = script.usd ?? (kept.kind === "repo" ? 0.6 : 0.04);
    const end = script.end ?? "pass";

    if (kept.kind === "agent") {
      const shape = shapeOf(kept.definition);
      let output = "raw" in script ? script.raw : made(shape, script, end !== "send_back");
      if (end === "pass" || end === "send_back") {
        // A model that wrote the object as text.
        if (typeof output === "string" && shape) {
          try {
            output = JSON.parse(output);
          } catch {
            // It is held against the shape as the text it is.
          }
        }
        const wrong = script.unchecked ? [] : output === null || output === undefined ? ["submit needs an output."] : shape ? checkShape(output, shape) : [];
        if (wrong.length > 0) {
          // Sent back each time it is handed in, until the steps are used up. Nothing is handed on.
          const steps = run.budget.steps ?? 60;
          for (let index = 1; index <= Math.min(steps, 3); index++) {
            world.emit(run.id, "step", { index, tool: "submit", summary: script.summary ?? "", rejected: `The output is not in the shape that was asked for:\n- ${wrong.slice(0, 10).join("\n- ")}\nFix it and call submit again.` });
          }
          this.#used(kept, asked, seconds, steps);
          run.result = { kind: "agent", steps, computer: "plain", stopped_on: "steps", summary: script.summary ?? "" };
          return this.#finish(kept, "failed", "budget_steps");
        }
      }
      this.#used(kept, asked, seconds, TURNS);
      if (end === "fail") return this.#failed(kept);
      if (end === "ask" && run.attempts === 1) {
        const ask = script.ask ?? { tool: "github", action: "create_comment", why: "It wants to ask the author a question." };
        run.ask = { arguments: {}, ...ask };
        run.result = { kind: "agent", ask: run.ask };
        return this.#wait(kept, "ask", { for: "ask", ...run.ask });
      }
      run.result = {
        kind: "agent",
        output,
        summary: script.summary ?? "",
        evidence: script.evidence ?? [],
        not_sure: script.not_sure ?? [],
        steps: TURNS,
        computer: "plain",
      };
      run.output = output;
      return this.#finish(kept, "done");
    }

    // A change to a repository: always a saved agent's, here.
    this.#used(kept, asked, seconds, TURNS);
    if (end === "fail") return this.#failed(kept);

    // A change to a repository. A correction is taken to have fixed what did not verify.
    const verified = end !== "unverified" || run.attempts > 1;
    const files = script.files ?? [{ path: "src/index.ts", added: 12, removed: 3 }];
    run.result = {
      attempt: run.attempts,
      summary: script.summary ?? "Made the change.",
      // As Sensei gives it: no list of what was checked, but the check itself. A status, and when the script
      // says so its sentence and how far a verified check goes. A correction is checked anew, so what was said
      // of a check that did not hold is not said of the one after it.
      verification: { status: verified ? "verified" : "unverified", ...(end === "unverified" && verified ? {} : (script.check ?? {})), command: kept.definition.check ?? "npm test" },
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

  /** A scripted failure: the reason as the script says it, with its code before the words when it has one. */
  #failed(kept: Kept): void {
    const { script } = kept;
    const words = script.why === undefined ? "The work could not be finished." : script.why;
    // An empty reason is a failure Sensei gives no reason for.
    this.#finish(kept, "failed", script.code ? (words ? `${script.code}: ${words}` : script.code) : words || undefined);
  }

  #wait(kept: Kept, what: "ask" | "approval", data: Record<string, unknown>): void {
    kept.run.status = "waiting";
    kept.run.waiting_for = what;
    kept.run.usage = { ...kept.run.usage, asked: ((kept.run.usage.asked as number | undefined) ?? 0) + 1 };
    // The wait and the question to the person the policy names are written together: nothing comes between the two.
    const told = (): void => {
      this.world.emit(kept.run.id, "waiting", data);
      this.#askByPolicy(kept);
    };
    if (this.world.waitShowsAfter_s > 0) this.#later(kept, this.world.waitShowsAfter_s * 1000, told);
    else told();
    this.#moved(kept);
  }

  /**
   * A run that begins to wait asks the person its policy names: an `asked`
   * event right after its `waiting` one, written the way the ask route
   * writes it and counted among the five of the wait. The person is read
   * again now: one who left since, or who can no longer answer, is not
   * asked, and the wait is the starter's as it is for a run that names nobody.
   */
  #askByPolicy(kept: Kept): void {
    const { world } = this;
    const asks = kept.run.policy.asks;
    if (typeof asks !== "string" || world.cannotAnswer(asks) !== null) return;
    const person = world.people.find((one) => one.id.toLowerCase() === asks.toLowerCase()) as { id: string };
    world.emit(kept.run.id, "asked", { user_id: person.id, by_user_id: null, by: "policy" });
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
      // A new commit on a pull request: an allowance for the old one no longer holds.
      working.head = fullSha(commit);
      world.onPull(working, "sensei_head");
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
        head: fullSha(commit),
        base: "main",
        title: typeof run.policy.title === "string" ? run.policy.title : typeof result.title === "string" ? result.title : null,
        allowance: null,
        reverted: null,
        reverts: null,
        conflicts: false,
        message: null,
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
  movePull(url: string, to: "merged" | "closed" | "failing" | "passed" | "pending" | "missing"): Pull {
    const pull = this.world.pulls.get(url);
    if (!pull) throw new Error(`The fake has no pull request ${url}.`);
    if (to === "failing" || to === "passed" || to === "pending") pull.checks = to;
    else {
      pull.state = to;
      if (to === "merged") pull.merged_at = this.world.clock.iso();
      if (to === "closed") pull.closed_at = this.world.clock.iso();
    }
    this.world.onPull(pull, to === "failing" || to === "passed" || to === "pending" ? "checks" : "state");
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
        const status = (leaf.run.result?.verification as { status?: string } | undefined)?.status === "unverified" ? "unverified" : "verified";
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
    if (!isPersonId(person)) throw new Refused(400, "missing_person", "person is the id of the person to ask. GET /v1/people lists the people of the account.");
    if (note !== undefined && note !== null && typeof note !== "string") throw new Refused(400, "invalid_note", `note is text, up to ${NOTE_MAX} characters.`);
    const words = typeof note === "string" ? cleanNote(note) : "";
    if ([...words].length > NOTE_MAX) throw new Refused(400, "invalid_note", `That note is ${[...words].length} characters; a note is up to ${NOTE_MAX}.`);
    const named = this.get(id);
    const waits = named.run.status === "waiting" || (named.run.status === "queued" && named.run.waiting_for === "step");
    const leaf = waits ? this.#waitingLeaf(named) : named;
    if (leaf.run.status !== "waiting" || (leaf.run.waiting_for !== "ask" && leaf.run.waiting_for !== "approval")) {
      throw new Refused(409, "run_not_waiting", "The run is not waiting for an answer.");
    }
    const found = world.people.find((one) => one.id.toLowerCase() === person.toLowerCase() && !one.removed && !one.account);
    // Another account's person and a removed one are answered alike. The words are the ones a policy's `asks` is refused with.
    if (!found) throw new Refused(404, "person_not_found", NO_PERSON);
    if (found.role !== "admin" && found.role !== "developer") throw new Refused(409, "person_cannot_answer", CANNOT_ANSWER);
    const events = world.events.get(leaf.run.id) ?? [];
    const wait = events.findLastIndex((event) => event.kind === "waiting");
    const told = events.filter((event) => event.kind === "waiting").length;
    if (wait < 0 || told < ((leaf.run.usage.asked as number | undefined) ?? 0)) {
      throw new Refused(409, "run_not_waiting", "The run is no longer waiting for an answer. If it has only just begun to wait, ask again in a moment.");
    }
    const since = events.slice(wait + 1).filter((event) => event.kind === "asked");
    // As Sensei does it: only a person named by an `asked` event of this wait is "already the one asked".
    // Asking the person who started the run, when nobody was asked yet, writes an event like any other.
    const now = (since.at(-1)?.data.user_id as string | undefined) ?? null;
    const answer = { asked: { id: found.id, name: publicName(found.name) }, run_id: leaf.run.id };
    if (now === found.id) return answer;
    if (since.length >= ASK_CAP) throw new Refused(429, "asked_too_often", `This question was handed on ${ASK_CAP} times already. Answer it, or wait for the last person asked.`);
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

  /**
   * A person stops a run. One that is queued or waits is cancelled at
   * once, and so is a run with steps, which no worker holds between two of
   * them. One that is working is only told: it stays `running` with
   * `cancel_requested` as its error, and ends `cancelled` at its next step.
   * Returns false when the run had already finished.
   */
  cancel(id: string): boolean {
    const kept = this.get(id);
    if (isFinished(kept.run)) return false;
    this.#cancelChildren(kept);
    if (this.#stopSoon(kept)) return true;
    this.#stop(kept);
    this.#moved(kept);
    return true;
  }

  #cancelChildren(parent: Kept, soon = true): void {
    for (const id of Object.values(parent.children)) {
      const child = this.world.runs.get(id) as Kept;
      if (isFinished(child.run)) continue;
      this.#cancelChildren(child, soon);
      if (!soon || !this.#stopSoon(child)) this.#stop(child);
    }
  }

  /** Tells a run that is working to stop. False: it is not working, so there is nothing to wait for. */
  #stopSoon(kept: Kept): boolean {
    const { world } = this;
    const { run } = kept;
    if (kept.kind === "steps" || run.status !== "running") return false;
    if (run.error === "cancel_requested") return true;
    // What it was going to do is dropped. What it used until it stops is counted.
    kept.phase += 1;
    run.error = "cancel_requested";
    world.emit(run.id, "status", { status: "cancel_requested", by: "api", user_id: world.acting ?? USER_ID });
    const whole = kept.script.seconds ?? (kept.kind === "repo" ? 90 : 20);
    const all = kept.script.usd ?? (kept.kind === "repo" ? 0.6 : 0.04);
    this.#later(kept, STOPS_AFTER_MS, () => {
      const seconds = Math.min(whole, Math.max(0, (world.clock.now - (kept.working_since ?? world.clock.now)) / 1000));
      this.#used(kept, whole > 0 ? (all * seconds) / whole : 0, Math.round(seconds), Math.max(1, Math.round((TURNS * seconds) / Math.max(whole, 1))));
      this.#stop(kept, false);
      this.#moved(kept);
    });
    return true;
  }

  #stop(kept: Kept, said = true): void {
    kept.phase += 1;
    kept.run.status = "cancelled";
    kept.run.waiting_for = null;
    kept.run.error = null;
    kept.run.finished_at = this.world.clock.iso();
    if (kept.kind === "steps") this.#sumUsage(kept);
    // A run that was working ends as any run ends: its last event says how, and what it used.
    this.world.emit(kept.run.id, "done", said ? { status: "cancelled", by: "api", user_id: this.world.acting ?? USER_ID } : { status: "cancelled", error: null, usage: kept.run.usage });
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

/** The shape a definition asks its output in. Null: it asks for none. One Sensei would not read is none: it was refused when the definition was saved. */
function shapeOf(definition: Definition): Shape | null {
  try {
    const shape = parseShape(definition.output, "output");
    return Object.keys(shape).length > 0 ? shape : null;
  } catch {
    return null;
  }
}

/** A value of the kind a field asks for, when the script says nothing about it. */
function blank(spec: Spec): unknown {
  if (spec.kind === "boolean") return true;
  if (spec.kind === "number") return 1;
  if (spec.kind === "list") return [];
  if (spec.kind === "choice") return spec.options?.[0] ?? "";
  if (spec.kind === "object") return Object.fromEntries(Object.entries(spec.fields ?? {}).map(([name, one]) => [name, blank(one)]));
  return "";
}

/** An output of the shape the agent's definition asks for. */
function made(shape: Shape | null, script: StepScript, passes: boolean): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(shape ?? ({ summary: { kind: "text", optional: false } } satisfies Shape))) {
    if (name === "passes") out.passes = passes;
    else if (name === "why") out.why = passes ? "" : (script.why ?? "It did not pass.");
    else if (script.output && name in script.output) out[name] = script.output[name];
    else out[name] = name === "summary" ? (script.summary ?? "") : blank(spec);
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
