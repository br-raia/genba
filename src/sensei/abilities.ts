/**
 * What this Sensei can do for Genba. Sensei is adding the routes Genba
 * leans on (the contract's parts A to D), so Genba asks which are there and
 * works with less where one is not. Nothing here changes anything on Sensei.
 */
import type { Ability, AbilityId } from "../shared/api.js";
import type { SenseiClient } from "./client.js";
import { toProblem } from "./errors.js";
import { mergeFrom } from "./merge.js";
import type { Definition, People, Rule, Run } from "./types.js";

/** What it means for a person when Sensei lacks an ability. One sentence each. */
export const WITHOUT: Record<AbilityId, string> = {
  step_policy:
    "This Sensei cannot give a step its own rules yet, so pull requests are not drafts, do not close the issue, and a person is asked only about issues given by hand.",
  sources: "This Sensei cannot show what waits in a repository yet, so give a line an issue by its number.",
  rules: "This Sensei cannot start a line from a label yet, so lines start by hand or on a schedule.",
  whoami: "This Sensei cannot say who you are or how much credit is left yet.",
  pull_request_fate:
    "This Sensei cannot say what became of a pull request yet, so say how it turned out on the issue's page.",
  usage_events: "This Sensei does not take usage events yet, so Genba keeps them here and tries again later.",
  ask_someone: "This Sensei cannot hand a question that waits to someone else yet.",
  merge: "This Sensei cannot merge yet, so a line that may merge opens pull requests and a person merges them on GitHub.",
  asks_policy: "This Sensei cannot ask the person a line names by itself yet, so Genba asks them, which it does only while it runs.",
};

const NOT_KNOWN: Record<AbilityId, string> = {
  step_policy: "Genba could not check whether this Sensei gives a step its own rules.",
  sources: "Genba could not check whether this Sensei shows what waits in a repository.",
  rules: "Genba could not check whether this Sensei starts a line from a label.",
  whoami: "Genba could not check whether this Sensei says who you are.",
  pull_request_fate: "Genba will know whether this Sensei says what became of a pull request once a line has worked on an issue.",
  usage_events: "Genba could not check whether this Sensei takes usage events.",
  ask_someone: "Genba could not check whether this Sensei can hand a question that waits to someone else.",
  merge: "Genba will know whether this Sensei can merge once a line has worked on an issue.",
  asks_policy: "Genba could not check whether this Sensei asks the person a line names by itself, so Genba asks them, which it does only while it runs.",
};

export const ABILITY_IDS: AbilityId[] = ["step_policy", "sources", "rules", "whoami", "pull_request_fate", "usage_events", "ask_someone", "merge", "asks_policy"];

export type Have = Record<AbilityId, boolean | null>;

export const NOTHING_KNOWN: Have = {
  step_policy: null,
  sources: null,
  rules: null,
  whoami: null,
  pull_request_fate: null,
  usage_events: null,
  ask_someone: null,
  merge: null,
  asks_policy: null,
};

/** Everything on: what the demo's Sensei has. */
export const EVERYTHING: Have = {
  step_policy: true,
  sources: true,
  rules: true,
  whoami: true,
  pull_request_fate: true,
  usage_events: true,
  ask_someone: true,
  merge: true,
  asks_policy: true,
};

export function describe(have: Have): Ability[] {
  return ABILITY_IDS.map((id) => ({
    id,
    have: have[id],
    sentence: have[id] === true ? "" : have[id] === false ? WITHOUT[id] : NOT_KNOWN[id],
  }));
}

/** A definition nobody saves: Sensei is only asked whether it would take it. */
export function probe(withPolicy: boolean | { asks: string }): Definition {
  return {
    agent: "genba-probe",
    steps: [
      {
        id: "probe",
        agent: {
          agent: "genba-probe-step",
          instructions: "Say hello.",
          repo: "https://github.com/genba/probe",
        } as unknown as string,
        ...(withPolicy === true ? { policy: { draft: true } } : withPolicy ? { policy: withPolicy } : {}),
      },
    ],
  };
}

/** True when the route answered, false when it is not there, null when it could not be told. */
async function there(call: () => Promise<unknown>): Promise<boolean | null> {
  try {
    await call();
    return true;
  } catch (thrown) {
    const problem = toProblem(thrown, "");
    // A Sensei with no way into repositories at all answers 503 with this code, every time.
    if (problem.missing || problem.code === "sources_unavailable") return false;
    // A 400 on a route that exists is still an answer from that route.
    if (problem.status === 400 || problem.status === 422) return true;
    return null;
  }
}

async function takes(client: SenseiClient, definition: Definition): Promise<boolean | null> {
  try {
    return (await client.checkAgent(definition)).ok === true;
  } catch (thrown) {
    const problem = toProblem(thrown, "");
    return problem.status >= 400 && problem.status < 500 ? false : null;
  }
}

/**
 * A step's policy is asked for twice: once without, once with. Only "takes
 * the plain one, refuses the one with policy" means the ability is missing.
 */
async function stepPolicy(client: SenseiClient): Promise<boolean | null> {
  const [plain, withPolicy] = await Promise.all([takes(client, probe(false)), takes(client, probe(true))]);
  if (withPolicy === true) return true;
  if (plain === true && withPolicy === false) return false;
  return null;
}

/** An id of the right form that is nobody's: Sensei is asked about the key, and no person is named. */
const NOBODY = "00000000-0000-4000-8000-000000000000";

/**
 * Whether Sensei asks the person a line names by itself: `asks` on a rule
 * and in a step's policy.
 *
 * A rule shows it: on a Sensei that has the key every rule carries `asks`,
 * null where nobody is named. With no rule to look at, Sensei is asked
 * whether it would take a step that names a person. That is a check: it
 * saves nothing, starts no run and asks nobody. Taken, or refused for who
 * the person is: the key is there. Refused as a key Sensei does not know,
 * with the keys it does: it is not. Anything else leaves it not known,
 * and Genba then asks as it did before.
 */
export async function asksPolicy(client: SenseiClient, stepPolicy: boolean | null, rules: Rule[] | null, people: People | null): Promise<boolean | null> {
  // A step's policy is where a line's `asks` goes. A Sensei without the one has not got the other.
  if (stepPolicy === false) return false;
  if (rules && rules.length > 0) return rules.some((rule) => "asks" in rule);
  if (stepPolicy !== true) return null;
  const someone = people?.data.find((one) => one.can?.change === true)?.id ?? NOBODY;
  try {
    const checked = await client.checkAgent(probe({ asks: someone }));
    if (checked.ok === true) return true;
    const said = typeof checked.error === "string" ? checked.error : "";
    if (/unknown key ['"`]?asks\b/i.test(said)) return false;
    // It read the key and did not like the person: nobody of the account has the id, or they cannot answer.
    if (/\basks names\b/i.test(said)) return true;
    return null;
  } catch {
    return null;
  }
}

/** Whether a run carries the field at all tells whether Sensei reports a pull request's fate. */
export function fateFrom(runs: Run[]): boolean | null {
  if (runs.length === 0) return null;
  return runs.some((run) => "pull_request" in run);
}

/** What was found, and the people Sensei answered with while it was asked: they are kept, not asked for twice. */
export interface Detected {
  have: Have;
  people: People | null;
}

/**
 * Asks which routes are there. Every probe is a read, or a check that
 * saves nothing: whether Sensei can hand a question on is told by reading
 * its people, never by asking anyone.
 */
export async function detectAll(client: SenseiClient): Promise<Detected> {
  let people: People | null = null;
  let listed: Rule[] | null = null;
  const [step_policy, sources, rules, whoami, usage_events, ask_someone, runs] = await Promise.all([
    stepPolicy(client),
    there(() => client.sources()),
    there(async () => {
      listed = await client.rules();
    }),
    there(() => client.me()),
    there(() => client.sentEvents(1)),
    there(async () => {
      people = await client.people();
    }),
    client.runs({ limit: 1 }).catch(() => [] as Run[]),
  ]);
  const asks_policy = await asksPolicy(client, step_policy, listed, people);
  // Whether this Sensei can merge is told the same way: by the key `merge` being on a run.
  return { have: { step_policy, sources, rules, whoami, pull_request_fate: fateFrom(runs), usage_events, ask_someone, merge: mergeFrom(runs), asks_policy }, people };
}

export async function detect(client: SenseiClient): Promise<Have> {
  return (await detectAll(client)).have;
}
