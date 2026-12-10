/**
 * What the fake Sensei checks when a definition is saved, as the fact sheet
 * and the contract's part A say Sensei does. It checks what Genba can get
 * wrong, not everything Sensei checks.
 */
import type { Definition, LineStep } from "../sensei/types.js";
import { isPersonId } from "../shared/ask.js";
import { whyNot } from "./expr.js";
import { limitOf, parseShape, ShapeError } from "./shape.js";

const NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;
const STEP_ID = /^[a-z][a-z0-9_]{0,39}$/;
const TOP_KEYS = new Set(
  "agent description instructions input output computer repo ref image tools ask_first check services setup env secrets limit steps order tasks parallel together deliver total".split(
    " ",
  ),
);
const NOT_BESIDE_STEPS = "computer repo ref image tools ask_first check services setup env secrets".split(" ");
const STEP_KEYS = ["id", "agent", "input", "when", "for_each", "parallel"];
const POLICY_KEYS: Record<string, "boolean" | "number" | "string"> = {
  draft: "boolean",
  closes: "number",
  title: "string",
  branch: "string",
  pr: "number",
  approve_before_push: "boolean",
  open_pr: "boolean",
};
/** The computers a run can be given. Every run gets one: nothing here asks for none. */
export const COMPUTERS = ["plain", "browser"];
/** What `asks` holds, as Sensei says it to whoever wrote something else. */
export const ASKS_IS = "asks is the id of a person of this account, as GET /v1/people lists it.";

/** What the check needs to know of the Sensei it stands for. */
export interface CheckFor {
  /** The contract's part A: a step's `policy`. */
  stepPolicy: boolean;
  /** Whether `asks` is a key of a step's policy. */
  asks: boolean;
  /** Whether `title` is a key of a step's policy. Left out: it is. */
  title?: boolean;
  /** Why a person cannot be asked: not of this account (or removed), or of a role that answers nothing. Null: they can. */
  cannotAnswer?: (id: string) => "no_person" | "cannot_answer" | null;
}

export interface Checked {
  error: string | null;
  kind: "steps" | "repo" | "agent";
  steps: string[];
}

/** `find` gives a saved agent's definition by name. */
export function check(
  definition: unknown,
  find: (name: string) => Definition | undefined,
  sensei: CheckFor,
): Checked {
  const { stepPolicy } = sensei;
  const fail = (error: string): Checked => ({ error, kind: "agent", steps: [] });
  if (typeof definition !== "object" || definition === null || Array.isArray(definition)) {
    return fail("A definition is a mapping.");
  }
  const def = definition as Definition;
  for (const key of Object.keys(def)) {
    // The name of an agent is `agent`. There is no `name`.
    if (!TOP_KEYS.has(key)) return fail(`unknown key '${key}'. Known: ${[...TOP_KEYS].sort().join(", ")}`);
  }
  try {
    // What Sensei reads of every definition before it looks at anything else of it.
    limitOf(def.limit);
    parseShape(def.input, "input");
    parseShape(def.output, "output");
  } catch (thrown) {
    if (thrown instanceof ShapeError) return fail(thrown.message);
    throw thrown;
  }
  // A key that is there says one of the words: `computer: null` is refused like any other word.
  if ("computer" in def && !COMPUTERS.includes(def.computer as string)) {
    return fail(`computer: computer is one of: ${COMPUTERS.join(", ")}`);
  }
  if (def.agent !== undefined && !NAME.test(String(def.agent))) return fail("An agent's name is small letters, digits, - and _.");
  if (typeof def.instructions === "string" && def.instructions.length > 20_000) return fail("The instructions are over 20,000 characters.");
  if (def.steps === undefined) {
    // An agent says what to do. A batch says it in its tasks.
    if (def.tasks === undefined && (typeof def.instructions !== "string" || !def.instructions.trim())) {
      return fail("instructions: instructions are missing: what Sensei should do, in your words");
    }
    if (def.tools && def.repo) return fail("An agent that changes a repository cannot have tools.");
    return { error: null, kind: def.repo ? "repo" : "agent", steps: [] };
  }

  if (def.instructions !== undefined) return fail("An agent has instructions or steps, not both.");
  for (const key of NOT_BESIDE_STEPS) {
    if (key in def) return fail(`"${key}" belongs on the agent a step runs, not beside steps.`);
  }
  if (!Array.isArray(def.steps) || def.steps.length === 0 || def.steps.length > 20) return fail("An agent has 1 to 20 steps.");

  // What is written in a step's policy is read first, for every step. Then the people the steps ask are held
  // against the account, the first one found. Only after that are the agents the steps name looked up: so a
  // line that names someone who cannot be asked is refused for that, saved agents or not.
  if (stepPolicy) {
    const all = def.steps as LineStep[];
    for (const [index, step] of all.entries()) {
      const wrong = step?.policy === undefined ? null : policyWritten(step.policy, `steps[${index}].policy`, sensei);
      if (wrong) return fail(wrong);
    }
    for (const [index, step] of all.entries()) {
      const asks = (step?.policy as Record<string, unknown> | undefined)?.asks;
      if (typeof asks !== "string") continue;
      const at = `steps[${index}].policy`;
      const who = asks.trim().toLowerCase();
      const why = sensei.cannotAnswer?.(who) ?? null;
      if (why === "no_person") {
        return fail(
          `${at}: asks names a person by their id in one account, and ${who} is not a person of this one. A definition written for another account keeps that account's ids. GET /v1/people lists the people here: write the id of one of them, or leave asks out`,
        );
      }
      if (why) return fail(`${at}: asks names ${who}, who can read runs and not answer them. Name someone who can, or have an admin change their role under Team`);
    }
  }

  const known = new Set(["input"]);
  for (const step of def.steps as LineStep[]) {
    const allowed = stepPolicy ? [...STEP_KEYS, "policy"] : STEP_KEYS;
    for (const key of Object.keys(step)) {
      if (!allowed.includes(key)) return fail(`A step has no key "${key}".`);
    }
    if (!STEP_ID.test(String(step.id)) || known.has(step.id)) return fail(`"${step.id}" cannot be a step's id.`);

    let agent: Definition | undefined;
    if (typeof step.agent === "string") {
      agent = find(step.agent);
      if (!agent) return fail(`steps[${(def.steps as LineStep[]).indexOf(step)}].agent: there is no saved agent called '${step.agent}' on this project`);
    } else {
      agent = step.agent as Definition;
      const inner = check(agent, find, sensei);
      if (inner.error) return fail(`In the step "${step.id}": ${inner.error}`);
    }

    if (step.when !== undefined) {
      const why = whyNot(step.when, known);
      if (why) return fail(`In "when" of the step "${step.id}": ${why}.`);
    }
    for (const [name, value] of Object.entries(step.input ?? {})) {
      const why = typeof value === "string" && value.startsWith("$") ? whyNot(value, known) : null;
      if (why) return fail(`In the input "${name}" of the step "${step.id}": ${why}.`);
    }
    if (step.policy !== undefined) {
      const at = `steps[${(def.steps as LineStep[]).indexOf(step)}].policy`;
      const said = step.policy as Record<string, unknown>;
      // A key whose value is nothing is left out, as Sensei leaves it out.
      const asks = said.asks ?? undefined;
      // `asks` is not about a change: any step that can wait may say it, which is every step but a batch.
      const handsOver = Object.entries(said).some(([key, value]) => key !== "asks" && value !== null && value !== undefined);
      if (agent.tasks !== undefined) {
        return fail(
          handsOver || asks === undefined
            ? `${at}: a batch opens its own pull requests, on branches of its own: leave policy off this step`
            : `${at}: a batch never stops to ask about one of its tasks, so there is nobody for it to ask: leave asks off this step`,
        );
      }
      if (handsOver && !agent.repo) {
        return fail(`${at}: policy says how a change to a repository is handed over: it goes on a step whose agent has a repo${asks !== undefined ? "; asks alone may go on any step" : ""}`);
      }
      for (const [key, value] of Object.entries(step.policy)) {
        if (key === "asks" || value === null || value === undefined) continue;
        const wanted = POLICY_KEYS[key];
        if (typeof value === "string" && value.startsWith("$")) {
          const why = whyNot(value, known);
          if (why) return fail(`${at}: in "${key}", ${why}.`);
        } else if (typeof value !== wanted || (wanted === "number" && (!Number.isInteger(value) || (value as number) < 1))) {
          return fail(`${at}: "${key}" must be ${wanted === "number" ? "a whole number from 1" : wanted === "string" ? "text" : "true or false"}.`);
        }
      }
      if ("pr" in step.policy && "branch" in step.policy) return fail(`${at}: with "pr" there is no "branch", because a run on a pull request pushes to its branch.`);
    }
    known.add(step.id);
  }
  return { error: null, kind: "steps", steps: (def.steps as LineStep[]).map((step) => step.id) };
}

/** What is wrong with a step's policy as it is written, before anything it names is looked up. Null: nothing. */
function policyWritten(policy: unknown, at: string, sensei: CheckFor): string | null {
  if (typeof policy !== "object" || policy === null || Array.isArray(policy)) return `${at}: policy is a mapping such as { draft: true, closes: $input.issue }`;
  const keys = [...Object.keys(POLICY_KEYS).filter((key) => key !== "title" || sensei.title !== false), ...(sensei.asks ? ["asks"] : [])];
  const unknown = Object.keys(policy)
    .filter((key) => !keys.includes(key))
    .sort()[0];
  // `dry_run` is not among them: the run above decides that, for every one of its steps.
  if (unknown !== undefined) return `${at}: unknown key '${unknown}'. Known: ${keys.join(", ")}`;
  const asks = (policy as Record<string, unknown>).asks ?? undefined;
  if (typeof asks === "string" && asks.trimStart().startsWith("$")) {
    return `${at}.asks: asks is a person's id written out, so it is checked when the definition is saved: it cannot be worked out when the step starts`;
  }
  if (asks !== undefined && !isPersonId(typeof asks === "string" ? asks.trim() : asks)) return `${at}: ${ASKS_IS}`;
  return null;
}

/** Why a resolved policy value cannot be used, or null. The same rules a request's policy has. */
export function policyProblem(key: string, value: unknown): string | null {
  if (key === "closes" || key === "pr") {
    return Number.isInteger(value) && (value as number) > 0 ? null : `${key} did not resolve to a whole number from 1.`;
  }
  if (key === "branch") {
    return typeof value === "string" && /^[A-Za-z0-9._/-]{1,200}$/.test(value) ? null : "branch did not resolve to a branch name.";
  }
  // Anyone's text, such as an issue's title: nothing in it is refused.
  if (key === "title") return typeof value === "string" ? null : "title is text, such as Fix the login page.";
  // Written out and checked when the definition was saved: nothing is left to resolve.
  if (key === "asks") return isPersonId(value) ? null : ASKS_IS;
  return typeof value === "boolean" ? null : `${key} did not resolve to true or false.`;
}


/**
 * A definition as Sensei gives it back. It fills in what the definition did
 * not say: the order its fields were written in, an output that is empty,
 * and on a definition that is not made of steps the computer, the tools,
 * what it asks first and its limit. Read from a Sensei on 10 December 2026.
 */
export function givenBack(definition: Definition): Definition {
  const order: Record<string, string[]> = {};
  for (const part of ["input", "output"] as const) {
    const shape = definition[part] as unknown;
    if (typeof shape === "object" && shape !== null && !Array.isArray(shape) && Object.keys(shape).length > 0) order[part] = Object.keys(shape);
  }
  const filled: Record<string, unknown> = { ...definition, output: definition.output ?? {} };
  if (Object.keys(order).length > 0) filled.order = order;
  if (!Array.isArray(definition.steps)) {
    for (const [key, empty] of [["limit", {}], ["computer", "plain"], ["tools", []], ["ask_first", []]] as const) filled[key] = (definition as Record<string, unknown>)[key] ?? empty;
  }
  return filled as Definition;
}

/**
 * A definition as Sensei keeps it, where that is not as it was written: in
 * a step's policy a key that says nothing is left out, a policy that says
 * nothing is left off, and the person a step asks is their id in small
 * letters with no spaces around it.
 */
export function kept(definition: Definition): Definition {
  if (!Array.isArray(definition.steps)) return definition;
  const steps = (definition.steps as LineStep[]).map((step) => {
    if (typeof step.policy !== "object" || step.policy === null) return step;
    const policy = Object.fromEntries(
      Object.entries(step.policy as Record<string, unknown>)
        .filter(([, value]) => value !== null && value !== undefined)
        .map(([key, value]) => [key, key === "asks" && typeof value === "string" ? value.trim().toLowerCase() : value]),
    );
    const { policy: _policy, ...rest } = step;
    return (Object.keys(policy).length > 0 ? { ...rest, policy } : rest) as LineStep;
  });
  return { ...definition, steps };
}
