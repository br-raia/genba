/**
 * What the fake Sensei checks when a definition is saved, as the fact sheet
 * and the contract's part A say Sensei does. It checks what Genba can get
 * wrong, not everything Sensei checks.
 */
import type { Definition, LineStep } from "../sensei/types.js";
import { whyNot } from "./expr.js";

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
  branch: "string",
  pr: "number",
  approve_before_push: "boolean",
  open_pr: "boolean",
};

export interface Checked {
  error: string | null;
  kind: "steps" | "repo" | "agent";
  steps: string[];
}

/** `find` gives a saved agent's definition by name. `stepPolicy` is the contract's part A. */
export function check(
  definition: unknown,
  find: (name: string) => Definition | undefined,
  stepPolicy: boolean,
): Checked {
  const fail = (error: string): Checked => ({ error, kind: "agent", steps: [] });
  if (typeof definition !== "object" || definition === null || Array.isArray(definition)) {
    return fail("A definition is a mapping.");
  }
  const def = definition as Definition;
  for (const key of Object.keys(def)) {
    if (!TOP_KEYS.has(key)) return fail(`Unknown key "${key}".`);
  }
  if (def.agent !== undefined && !NAME.test(String(def.agent))) return fail("An agent's name is small letters, digits, - and _.");
  if (typeof def.instructions === "string" && def.instructions.length > 20_000) return fail("The instructions are over 20,000 characters.");
  if (def.steps === undefined) {
    if (def.tools && def.repo) return fail("An agent that changes a repository cannot have tools.");
    return { error: null, kind: def.repo ? "repo" : "agent", steps: [] };
  }

  if (def.instructions !== undefined) return fail("An agent has instructions or steps, not both.");
  for (const key of NOT_BESIDE_STEPS) {
    if (key in def) return fail(`"${key}" belongs on the agent a step runs, not beside steps.`);
  }
  if (!Array.isArray(def.steps) || def.steps.length === 0 || def.steps.length > 20) return fail("An agent has 1 to 20 steps.");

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
      if (!agent) return fail(`The step "${step.id}" names the agent "${step.agent}", which is not saved.`);
    } else {
      agent = step.agent as Definition;
      const inner = check(agent, find, stepPolicy);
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
      if (typeof step.policy !== "object" || step.policy === null || Array.isArray(step.policy)) return fail(`${at}: a policy is a mapping.`);
      if (agent.tasks !== undefined) return fail(`${at}: a batch opens its own pull requests, so its step takes no policy.`);
      if (!agent.repo) return fail(`${at}: only a step whose agent changes a repository takes a policy.`);
      for (const [key, value] of Object.entries(step.policy)) {
        const wanted = POLICY_KEYS[key];
        if (key === "dry_run") return fail(`${at}: dry_run is the request's to say, not a step's.`);
        if (!wanted) return fail(`${at}: there is no key "${key}".`);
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

/** Why a resolved policy value cannot be used, or null. The same rules a request's policy has. */
export function policyProblem(key: string, value: unknown): string | null {
  if (key === "closes" || key === "pr") {
    return Number.isInteger(value) && (value as number) > 0 ? null : `${key} did not resolve to a whole number from 1.`;
  }
  if (key === "branch") {
    return typeof value === "string" && /^[A-Za-z0-9._/-]{1,200}$/.test(value) ? null : "branch did not resolve to a branch name.";
  }
  return typeof value === "boolean" ? null : `${key} did not resolve to true or false.`;
}

/** The names a shape needs: every field whose name does not end in `?`. */
export function missingInput(shape: Record<string, unknown> | undefined, input: Record<string, unknown>): string | null {
  for (const field of Object.keys(shape ?? {})) {
    if (!field.endsWith("?") && input[field] === undefined) return field;
  }
  return null;
}
