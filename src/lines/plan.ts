/**
 * Plan before push. `look` reads what Sensei has of a line, `plan` says
 * exactly what turning the line on would create or change, and `push` does
 * that and nothing else. `drift` tells, from lists Genba reads anyway,
 * whether the file or Sensei moved since.
 */
import { createHash } from "node:crypto";
import type { Schedule } from "@senselab-ai/sensei";
import type { Plan, PlanStep, SyncState } from "../shared/api.js";
import type { Pushed } from "../data/state.js";
import type { Have } from "../sensei/abilities.js";
import type { SenseiClient } from "../sensei/client.js";
import type { Agent, Definition, Rule, RuleSpec, Source } from "../sensei/types.js";
import { Refusal } from "../refusal.js";
import { baseOf, READS, type Compiled } from "./compile.js";

/** What Sensei has of one line, as far as it was read. */
export interface OnSensei {
  agents: Map<string, Agent | null>;
  rule: Rule | null;
  schedule: Schedule | null;
  /** The repository as a source. Null when it is not connected, or Sensei has no sources. */
  source: Source | null;
  /** Another rule of the project that starts from this line's label in the same repository. */
  label_taken_by: string | null;
  /** How many rules the project has. Sensei allows 20. */
  rules: number;
}

export async function look(client: SenseiClient, compiled: Compiled, have: Have): Promise<OnSensei> {
  const names = compiled.agents.map((agent) => agent.agent as string);
  const [agents, rules, schedules, sources] = await Promise.all([
    Promise.all(names.map((name) => client.agent(name))),
    have.rules ? client.rules() : Promise.resolve([] as Rule[]),
    client.schedules(compiled.parent),
    have.sources && compiled.start.kind === "rule" ? client.sources() : Promise.resolve([] as Source[]),
  ]);
  const repo = compiled.start.kind === "rule" ? compiled.start.repo : null;
  const label = compiled.start.kind === "rule" ? compiled.start.rule.when.label.toLowerCase() : null;
  // Sensei keeps a label to one rule in a repository, whatever its case.
  const other = rules.find(
    (rule) => rule.start?.agent !== compiled.parent && rule.source?.where.toLowerCase() === repo?.toLowerCase() && rule.when.label.toLowerCase() === label,
  );
  return {
    label_taken_by: other ? (other.name ?? other.start?.agent ?? "another rule") : null,
    rules: rules.length,
    agents: new Map(names.map((name, index) => [name, agents[index]])),
    rule: rules.find((rule) => rule.start?.agent === compiled.parent) ?? null,
    schedule: schedules.find((schedule) => schedule.agent === compiled.parent) ?? null,
    source: sources.find((source) => source.kind === "github" && source.where.toLowerCase() === repo?.toLowerCase()) ?? null,
  };
}

// ---------------------------------------------------------------- the plan

/** How many rules Sensei lets a project have. */
const MOST_RULES = 20;

const RULE_FIELDS = ["name", "when", "start", "at_once", "a_day_usd", "a_month_usd", "an_item_usd"] as const;

export function plan(compiled: Compiled, sensei: OnSensei, have: Have): Plan {
  const steps: PlanStep[] = [];
  const blockers: string[] = [];
  const notes = [...compiled.notes];

  for (const definition of compiled.agents) {
    const name = definition.agent as string;
    const what = name === compiled.parent ? "the line" : `the step ${stationOf(compiled, name)}`;
    const saved = sensei.agents.get(name);
    if (!saved) {
      steps.push({ on: "agent", name, action: "create", sentence: `Sensei will save ${what} as ${name}.`, changes: [] });
      continue;
    }
    const changes = definitionDifferences(saved.definition ?? {}, definition);
    steps.push(
      changes.length === 0
        ? { on: "agent", name, action: "keep", sentence: `Sensei already has ${what} as the file says it.`, changes }
        : { on: "agent", name, action: "change", sentence: `Sensei will save a new version of ${what}.`, changes },
    );
  }

  const start = compiled.start;
  const wantsRule = start.kind === "rule" && have.rules === true;
  if (start.kind === "rule" && !wantsRule) {
    notes.push("This Sensei cannot start a line from a label yet. The line is saved, and starts by hand.");
  }
  if (start.kind === "rule" && wantsRule) {
    if (!sensei.source) {
      blockers.push(`${start.repo} is not connected to Sensei. Connect it on Sensei, then turn the line on.`);
    } else if (!sensei.source.can.start) {
      blockers.push(sensei.source.why ?? `Sensei cannot start work from ${start.repo}. Connect it through Sensei's GitHub App.`);
    }
    if (compiled.request.approve_before_push) {
      blockers.push("This Sensei cannot ask a person about an issue a label started. Remove the step where a person decides, or start the line by hand.");
    }
    const label = start.rule.when.label;
    if (sensei.label_taken_by) {
      blockers.push(`${sensei.label_taken_by} already starts from the label ${label} in ${start.repo}. Give this line another label.`);
    }
    if (!sensei.rule && sensei.rules >= MOST_RULES) {
      blockers.push(`The project has ${MOST_RULES} rules on Sensei, which is the most it allows. Turn a line off first.`);
    }
    if (!sensei.rule) {
      steps.push({
        on: "rule",
        name: start.rule.name,
        action: "create",
        sentence: `Sensei will start this line when an issue of ${start.repo} gets the label ${label}.`,
        changes: [],
      });
    } else {
      const changes = RULE_FIELDS.flatMap((field) => differences(sensei.rule?.[field], start.rule[field], field));
      steps.push({
        on: "rule",
        name: start.rule.name,
        action: changes.length === 0 ? "keep" : "change",
        sentence: changes.length === 0 ? "Sensei already starts this line as the file says." : "Sensei will change what starts this line and its limits.",
        changes,
      });
    }
  } else if (sensei.rule) {
    steps.push({
      on: "rule",
      name: sensei.rule.name ?? compiled.name,
      action: "remove",
      sentence: `Sensei will stop starting this line from the label ${sensei.rule.when.label}.`,
      changes: [],
    });
  }

  if (start.kind === "schedule") {
    if (compiled.request.approve_before_push) {
      blockers.push("This Sensei cannot ask a person about work a schedule started. Remove the step where a person decides, or start the line by hand.");
    }
    const wanted = start.schedule;
    if (!sensei.schedule) {
      steps.push({ on: "schedule", name: wanted.when, action: "create", sentence: `Sensei will start this line ${wanted.when}.`, changes: [] });
    } else {
      const changes = [
        ...differences(sensei.schedule.when, wanted.when, "when"),
        ...(wanted.timezone ? differences(sensei.schedule.timezone, wanted.timezone, "timezone") : []),
      ];
      steps.push({
        on: "schedule",
        name: wanted.when,
        action: changes.length === 0 ? "keep" : "change",
        sentence: changes.length === 0 ? "Sensei already starts this line at the times the file says." : "Sensei will change when this line starts.",
        changes,
      });
    }
  } else if (sensei.schedule) {
    steps.push({
      on: "schedule",
      name: sensei.schedule.when,
      action: "remove",
      sentence: "Sensei will stop starting this line on a schedule.",
      changes: [],
    });
  }

  const seen = {
    agents: [...sensei.agents].map(([name, agent]) => [name, agent?.version ?? null]),
    rule: sensei.rule ? [sensei.rule.id, sensei.rule.updated_at ?? null] : null,
    schedule: sensei.schedule?.id ?? null,
  };
  const digest = createHash("sha256").update(compiled.digest).update(JSON.stringify(seen)).digest("hex").slice(0, 16);
  return { line: compiled.line, digest, summary: summary(steps), steps, blockers, notes, can_turn_on: blockers.length === 0 };
}

function stationOf(compiled: Compiled, agent: string): string {
  const id = agent.split("--")[1];
  return compiled.stations.find((station) => station.id === id)?.name ?? id;
}

function summary(steps: PlanStep[]): string {
  const count = (action: PlanStep["action"]): number => steps.filter((step) => step.action === action).length;
  const parts = (
    [
      ["makes", count("create")],
      ["changes", count("change")],
      ["removes", count("remove")],
    ] as const
  )
    .filter(([, many]) => many > 0)
    // Only the first says what is counted: "makes 1 thing, changes 2 and removes 1".
    .map(([verb, many], place) => (place === 0 ? `${verb} ${many} ${many === 1 ? "thing" : "things"}` : `${verb} ${many}`));
  if (parts.length === 0) return "Sensei already has this line as the file says it. Turning it on changes nothing there.";
  const last = parts.pop() as string;
  return `Turning this line on ${parts.length > 0 ? `${parts.join(", ")} and ${last}` : last} on Sensei.`;
}

/**
 * What Sensei fills in by itself when it saves a definition, so that it is
 * there when the definition is read back although the file never said it:
 * the order its fields were written in, the computer every run gets unless
 * told otherwise, and empty lists and groups (no tools, nothing asked
 * first, no limit, no output). A value that says something is not one:
 * tools that are there when the file names none were taken out of the file.
 */
function filledIn(key: string, value: unknown): boolean {
  if (key === "order") return true;
  if (key === "computer") return value === "plain";
  return value === null || (isList(value) && value.length === 0) || (isGroup(value) && Object.keys(value).length === 0);
}

/**
 * Where a definition Sensei has differs from the one the file comes to.
 * What Sensei filled in itself is no difference: saving the same definition
 * again would give the same thing back.
 */
export function definitionDifferences(saved: object, wanted: object): ReturnType<typeof differences> {
  const has = saved as Record<string, unknown>;
  const says = wanted as Record<string, unknown>;
  return differences(saved, wanted).filter((one) => !(says[one.what] === undefined && one.what in has && filledIn(one.what, has[one.what])));
}

/** Every place two values differ, as a path and the two sides. Long text is cut. */
export function differences(from: unknown, to: unknown, at = ""): { what: string; from: string | null; to: string | null }[] {
  if (isList(from) && isList(to) && from.every(hasId) && to.every(hasId)) {
    // Steps are told apart by their id, so a step that moved reads as itself.
    const ids = [...new Set([...from, ...to].map((one) => (one as { id: string }).id))];
    return ids.flatMap((id) =>
      differences(
        from.find((one) => (one as { id: string }).id === id),
        to.find((one) => (one as { id: string }).id === id),
        at ? `${at}.${id}` : id,
      ),
    );
  }
  if (isGroup(from) && isGroup(to)) {
    const keys = [...new Set([...Object.keys(from), ...Object.keys(to)])];
    return keys.flatMap((key) => differences(from[key], to[key], at ? `${at}.${key}` : key));
  }
  if (JSON.stringify(from ?? null) === JSON.stringify(to ?? null)) return [];
  return [{ what: at, from: shown(from), to: shown(to) }];
}

const isList = (value: unknown): value is unknown[] => Array.isArray(value);
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const hasId = (value: unknown): boolean => isGroup(value) && typeof value.id === "string";

function shown(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 240 ? `${text.slice(0, 240)}...` : text;
}

// ---------------------------------------------------------------- the push

/**
 * Does what the plan said. The stations are saved before the line that
 * names them, and what starts the line comes last, so nothing starts a line
 * that is only half there.
 */
export async function push(
  client: SenseiClient,
  compiled: Compiled,
  sensei: OnSensei,
  have: Have,
  at: string,
  /** False for a try: the stations are saved, and nothing that starts the line is touched. */
  startToo = true,
): Promise<Pushed> {
  // A person the line names may have left in the moment since they were read. Sensei is asked first, so the stations
  // are not saved for a line it then refuses.
  if (compiled.asks) await mustAsk(client, compiled);
  const versions: Record<string, number> = {};
  for (const definition of compiled.agents) {
    const saved = await client.saveAgent(definition as Definition);
    versions[definition.agent as string] = saved.version;
  }

  let ruleId: string | null = sensei.rule?.id ?? null;
  let schedule: Schedule | null = sensei.schedule;
  const start = compiled.start;
  if (startToo) {
    if (start.kind === "rule" && have.rules === true && sensei.source) {
      const spec: RuleSpec = { ...start.rule, source_id: sensei.source.id };
      ruleId = (sensei.rule ? await client.updateRule(sensei.rule.id, spec) : await client.createRule(spec)).id;
    } else if (sensei.rule) {
      await client.removeRule(sensei.rule.id);
      ruleId = null;
    }
    if (start.kind === "schedule") {
      schedule = sensei.schedule
        ? await client.updateSchedule(sensei.schedule.id, { when: start.schedule.when, timezone: start.schedule.timezone })
        : await client.createSchedule(start.schedule);
    } else if (sensei.schedule) {
      await client.removeSchedule(sensei.schedule.id);
      schedule = null;
    }
  }

  return {
    at,
    digest: compiled.digest,
    name: compiled.name,
    may: compiled.request.dry_run ? "propose_only" : "open_pull_requests",
    agents: versions,
    start,
    rule_id: ruleId,
    schedule_id: schedule?.id ?? null,
    schedule_cron: schedule?.cron ?? null,
    stations: compiled.stations,
    request: compiled.request,
    takes_issue: compiled.takes_issue,
    ...(compiled.asks ? { asks: compiled.asks, base: baseOf(compiled) } : {}),
    reads: READS,
  };
}

/** What a person is told when Sensei would not ask someone the line names. Nothing was saved. */
export const CANNOT_ASK = "Sensei cannot ask someone this line names: they left the project, or their role can no longer answer. The line on Sensei is as it was. Look at the plan again.";

/**
 * Asks Sensei whether it would take the line with the people it names,
 * before anything is saved. A check saves nothing and starts nothing, and
 * Sensei looks at the people a definition names before it looks up the
 * agents its steps name, so the stations need not be there yet. Only a
 * refusal about who is asked stops the push: anything else is said by the
 * save itself, as it always was.
 */
async function mustAsk(client: SenseiClient, compiled: Compiled): Promise<void> {
  const checked = await client.checkAgent(compiled.agents.at(-1) as Definition).catch(() => null);
  if (checked && checked.ok === false && /\.policy(\.asks)?: asks /.test(checked.error ?? "")) throw new Refusal("cannot_ask", CANNOT_ASK, 409);
}

// ---------------------------------------------------------------- drift

/** The lists Genba reads on its rounds. Null: not read, so nothing can be said. */
export interface SenseiLists {
  agents: Agent[] | null;
  rules: Rule[] | null;
  schedules: Schedule[] | null;
}

const SYNC: Record<SyncState["state"], string> = {
  not_pushed: "This line is not on Sensei yet. Turn it on to send it.",
  in_sync: "Sensei has this line as the file says it.",
  file_changed: "The file changed since the line was sent to Sensei. Turn it on again to send the change.",
  sensei_changed: "Someone changed this line on Sensei. Turn it on again to put back what the file says.",
  both_changed: "The file and Sensei both changed since the line was sent. Look at the plan before you turn it on again.",
  missing_on_sensei: "Part of this line is gone from Sensei. Turn it on again to put it back.",
  not_known: "Genba has not heard from Sensei, so it cannot tell whether the line there matches the file.",
};

/** What is said when the file is as it was sent, and only who Sensei asks is not. */
export const ASKS_MOVED = "Sensei does not have who this line asks as it is now. Turn it on again to send it.";

/**
 * `digest` is the file's compiled digest now, or null when the file has
 * problems or is gone. `base` is the same with nobody asked: when that is
 * as it was sent, the file did not change, and who Sensei asks did (a
 * person left, or Sensei can ask by itself now).
 */
export function drift(pushed: Pushed | null, digest: string | null, lists: SenseiLists, on: boolean, parent: string, base: string | null = null): SyncState {
  const asksOnly = pushed !== null && digest !== pushed.digest && base !== null && base === baseOf(pushed);
  const say = (state: SyncState["state"]): SyncState => ({ state, sentence: state === "file_changed" && asksOnly ? ASKS_MOVED : SYNC[state], pushed_at: pushed?.at ?? null });
  if (!pushed) {
    // A line of this name that this Genba did not send: another machine did, or the data folder is new.
    if (lists.agents?.some((agent) => agent.name === parent)) {
      return { state: "sensei_changed", sentence: "Sensei has a line of this name that this Genba did not send. Turn it on to make it what the file says.", pushed_at: null };
    }
    return say("not_pushed");
  }
  const fileChanged = digest !== pushed.digest;
  if (!lists.agents) return fileChanged ? say("file_changed") : say("not_known");

  let missing = false;
  let changed = false;
  for (const [name, version] of Object.entries(pushed.agents)) {
    const there = lists.agents.find((agent) => agent.name === name);
    if (!there) missing = true;
    else if (there.version !== version) changed = true;
  }
  if (on && pushed.rule_id && lists.rules) {
    const rule = lists.rules.find((one) => one.id === pushed.rule_id);
    const wanted = pushed.start.kind === "rule" ? pushed.start.rule : null;
    if (!rule) missing = true;
    else if (wanted && RULE_FIELDS.some((field) => differences(rule[field], wanted[field]).length > 0)) changed = true;
  }
  if (on && pushed.schedule_id && lists.schedules) {
    const schedule = lists.schedules.find((one) => one.id === pushed.schedule_id);
    if (!schedule) missing = true;
    else if (pushed.schedule_cron && schedule.cron !== pushed.schedule_cron) changed = true;
  }
  if (missing) return say("missing_on_sensei");
  if (fileChanged && changed) return say("both_changed");
  if (fileChanged) return say("file_changed");
  return say(changed ? "sensei_changed" : "in_sync");
}
