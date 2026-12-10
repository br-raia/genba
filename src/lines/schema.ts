/**
 * Reads a line's file. What comes back is either the line, or every problem
 * in the file with the line to look at and one plain sentence.
 *
 * The YAML is only ever read as data. Nothing in a file is run.
 */
import { isMap, isScalar, LineCounter, parseDocument, type Document } from "yaml";
import { z } from "zod";
import type { AgentStation, Ask, Limits, Line, May, Problem, StartsWhen, Station } from "../shared/lines.js";
import { isStationId, stationIdFrom } from "./names.js";

type Path = (string | number)[];

/** Sensei's own limits, so a file that cannot be pushed is caught here. */
const MAX_INSTRUCTIONS = 19_000;
const MAX_AN_ITEM = 50;
const MAX_STATIONS = 20;
const FIELD_TYPES = ["text", "number", "boolean", "list", "object", "any"];

const StationShape = z.strictObject({
  name: z.string().trim().min(1).max(40),
  id: z.string().optional(),
  person: z.boolean().optional(),
  instructions: z.string().optional(),
  passes_when: z.string().trim().min(1).max(300).optional(),
  changes_repo: z.boolean().optional(),
  input: z.record(z.string(), z.string()).optional(),
  output: z.record(z.string(), z.string()).optional(),
  check: z.string().trim().min(1).max(2000).optional(),
  draft: z.boolean().optional(),
  branch: z.string().trim().min(1).max(200).optional(),
  asks: z.string().trim().min(1).max(120).optional(),
});

const Money = z.union([z.number(), z.string()]);

const FileShape = z.strictObject({
  name: z.string().trim().min(1).max(80),
  repo: z.string().trim().min(1).max(200),
  starts_when: z.strictObject({
    issue_labeled: z.string().trim().min(1).max(50).optional(),
    schedule: z.string().trim().min(1).max(200).optional(),
    timezone: z.string().trim().min(1).max(60).optional(),
    by_hand: z.boolean().optional(),
  }),
  stations: z.array(StationShape).min(1).max(MAX_STATIONS),
  limits: z
    .strictObject({
      at_once: z.number().int().min(1).max(20).optional(),
      a_day: Money.optional(),
      a_month: Money.optional(),
      an_item: Money.optional(),
    })
    .optional(),
  may: z.enum(["propose_only", "open_pull_requests", "merge"]).optional(),
  asks: z.string().trim().min(1).max(120).optional(),
});

type RawFile = z.infer<typeof FileShape>;
type RawStation = z.infer<typeof StationShape>;

/** What each key must be, said so it finishes the sentence "`key` ...". */
const MUST: Record<string, string> = {
  "": "must be a group of keys: name, repo, starts_when, stations",
  name: "must be text of at most 80 characters",
  repo: "must be a GitHub repository written as owner/name, such as acme/app",
  starts_when: "must say what starts the line: issue_labeled, schedule or by_hand",
  "starts_when.issue_labeled": "must be the name of a label, at most 50 characters",
  "starts_when.schedule": "must say when in words, such as \"every weekday at 09:00\"",
  "starts_when.timezone": "must be the name of a time zone, such as Europe/Lisbon",
  "starts_when.by_hand": "must be true",
  stations: `must be a list of 1 to ${MAX_STATIONS} steps`,
  "stations.*": "must be a step: a group of keys that starts with name",
  "stations.*.name": "must be text of at most 40 characters",
  "stations.*.id": "must be text",
  "stations.*.person": "must be true or false",
  "stations.*.instructions": "must be text that says what the step does",
  "stations.*.passes_when": "must say in words when an issue may move on, in at most 300 characters",
  "stations.*.changes_repo": "must be true or false",
  "stations.*.input": "must be a group of names, each with a value or an expression such as $input.issue",
  "stations.*.input.*": "must be text: a value, or an expression such as $input.issue",
  "stations.*.output": "must be a group of names, each with a kind such as text",
  "stations.*.output.*": "must be a kind: text, number, boolean, list, object, any, or a choice such as bug | feature",
  "stations.*.check": "must be the command that tests a change, on one line",
  "stations.*.draft": "must be true or false",
  "stations.*.branch": "must be the name of a branch",
  "stations.*.asks": "must be the name of one person of the project on Sensei, or their id",
  limits: "must be a group of keys: at_once, a_day, a_month, an_item",
  "limits.at_once": "must be a whole number from 1 to 20",
  "limits.a_day": "must be an amount in dollars, such as 25 or $25",
  "limits.a_month": "must be an amount in dollars, such as 300 or $300",
  "limits.an_item": "must be an amount in dollars, such as 4 or $4",
  may: "must be propose_only, open_pull_requests or merge",
  asks: "must be the name of one person of the project on Sensei, or their id",
};

export interface ParsedLine {
  line: Line | null;
  problems: Problem[];
}

export function parseLine(text: string, id: string, file: string): ParsedLine {
  const counter = new LineCounter();
  const doc = parseDocument(text, { lineCounter: counter, prettyErrors: false });
  if (doc.errors.length > 0) {
    return {
      line: null,
      problems: doc.errors.map((error) => ({
        line: counter.linePos(error.pos[0]).line,
        sentence: `The file cannot be read as YAML here: ${error.message.replace(/\s+/g, " ").replace(/\.$/, "")}.`,
      })),
    };
  }
  const raw: unknown = doc.toJS();
  const at = (path: Path, key?: string): number | null => lineAt(doc, counter, path, key);

  const shaped = FileShape.safeParse(raw);
  if (!shaped.success) {
    const problems = shaped.error.issues.flatMap((issue) => fromIssue(issue, raw, at));
    return { line: null, problems: sorted(problems) };
  }
  const problems: Problem[] = [];
  const line = build(shaped.data, id, file, (path, sentence, key) => problems.push({ line: at(path, key), sentence }), at);
  return problems.length > 0 ? { line: null, problems: sorted(problems) } : { line, problems: [] };
}

// ---------------------------------------------------------------- from zod's issues to sentences

function fromIssue(issue: z.core.$ZodIssue, raw: unknown, at: (path: Path, key?: string) => number | null): Problem[] {
  const path = issue.path as Path;
  if (issue.code === "unrecognized_keys") {
    return issue.keys.map((key) => ({
      line: at(path, key),
      sentence: `Genba does not know \`${key}\` ${path.length === 0 ? "in a line" : `in ${label(path)}`}. Remove it, or check how it is written.`,
    }));
  }
  const must = MUST[path.map((part) => (typeof part === "number" ? "*" : part)).join(".").replace(/(input|output)\.[^.]+$/, "$1.*")];
  const missing = valueAt(raw, path) === undefined;
  if (!must) return [{ line: at(path), sentence: `${label(path)} is not what Genba expects here.` }];
  return [{ line: at(path), sentence: missing ? `${label(path)} is missing. It ${must}.` : `${label(path)} ${must}.` }];
}

/** `stations.1.name` becomes "`name` of step 2". The key in the file stays `stations`: a person reads "step" everywhere else. */
function label(path: Path): string {
  if (path.length === 0) return "The file";
  if (path[0] === "stations" && typeof path[1] === "number") {
    const rest = path.slice(2).join(".");
    return rest ? `\`${rest}\` of step ${path[1] + 1}` : `Step ${path[1] + 1}`;
  }
  return `\`${path.join(".")}\``;
}

function valueAt(raw: unknown, path: Path): unknown {
  let value = raw;
  for (const part of path) {
    if (typeof value !== "object" || value === null) return undefined;
    value = (value as Record<string | number, unknown>)[part];
  }
  return value;
}

/** The line in the file where a path is written, or the nearest thing above it. */
function lineAt(doc: Document, counter: LineCounter, path: Path, key?: string): number | null {
  if (key !== undefined) {
    const parent = path.length === 0 ? doc.contents : doc.getIn(path, true);
    if (isMap(parent)) {
      const pair = parent.items.find((item) => isScalar(item.key) && item.key.value === key);
      const range = pair && isScalar(pair.key) ? pair.key.range : undefined;
      if (range) return counter.linePos(range[0]).line;
    }
  }
  for (let length = path.length; length >= 0; length--) {
    const node = length === 0 ? doc.contents : doc.getIn(path.slice(0, length), true);
    const range = (node as { range?: [number, number, number] } | null | undefined)?.range;
    if (range) {
      // A key's own line reads better than the line its value starts on.
      const parent = length > 0 ? doc.getIn(path.slice(0, length - 1), true) : null;
      const name = path[length - 1];
      if (isMap(parent) && typeof name === "string") {
        const pair = parent.items.find((item) => isScalar(item.key) && item.key.value === name);
        if (pair && isScalar(pair.key) && pair.key.range) return counter.linePos(pair.key.range[0]).line;
      }
      return counter.linePos(range[0]).line;
    }
  }
  return null;
}

function sorted(problems: Problem[]): Problem[] {
  return [...problems].sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
}

// ---------------------------------------------------------------- from the shape to a line

type Report = (path: Path, sentence: string, key?: string) => void;

function build(raw: RawFile, id: string, file: string, report: Report, at: (path: Path, key?: string) => number | null): Line {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(raw.repo)) report(["repo"], `\`repo\` ${MUST.repo}.`);
  const starts_when = startsWhen(raw, report);
  const stations = raw.stations.map((station, index) => buildStation(station, index, starts_when, report, raw.stations[index + 1]?.person === true));
  checkOrder(stations, report);
  // Who is asked is kept beside the stations: it is not part of what Sensei is sent.
  const asks: Ask[] = [];
  if (raw.asks !== undefined) asks.push({ station: null, name: raw.asks, line: at([], "asks") });
  raw.stations.forEach((station, index) => {
    if (station.asks !== undefined) asks.push({ station: stations[index].id, name: station.asks, line: at(["stations", index], "asks") });
  });
  return {
    id,
    file,
    name: raw.name,
    repo: raw.repo,
    starts_when,
    stations,
    limits: limits(raw, report),
    may: (raw.may ?? "propose_only") as May,
    ...(asks.length > 0 ? { asks } : {}),
  };
}

function startsWhen(raw: RawFile, report: Report): StartsWhen {
  const { issue_labeled, schedule, timezone, by_hand } = raw.starts_when;
  const given = [issue_labeled !== undefined, schedule !== undefined, by_hand !== undefined].filter(Boolean).length;
  if (given !== 1) {
    report(["starts_when"], "`starts_when` must name one thing that starts the line: issue_labeled, schedule or by_hand.");
  }
  if (by_hand === false) report(["starts_when", "by_hand"], "`starts_when.by_hand` must be true.");
  if (timezone !== undefined && schedule === undefined) {
    report(["starts_when", "timezone"], "`starts_when.timezone` only goes with a schedule. Remove it.");
  }
  if (issue_labeled !== undefined) {
    if (/[,\n]/.test(issue_labeled)) report(["starts_when", "issue_labeled"], "A label's name cannot hold a comma.");
    return { kind: "issue_labeled", label: issue_labeled };
  }
  if (schedule !== undefined) return { kind: "schedule", when: schedule, timezone: timezone ?? null };
  return { kind: "by_hand" };
}

/** `looked`: the station right after is a person, who looks at this station's change before it is pushed. */
function buildStation(raw: RawStation, index: number, starts: StartsWhen, report: Report, looked: boolean): Station {
  const at: Path = ["stations", index];
  const id = raw.id ?? stationIdFrom(raw.name);
  if (!isStationId(id)) {
    report(
      raw.id === undefined ? [...at, "name"] : [...at, "id"],
      `Step ${index + 1} needs an \`id\`: a small letter, then at most 23 small letters, digits and _. Genba could not make one from its name.`,
    );
  }
  if (raw.person === true) {
    for (const key of ["instructions", "passes_when", "changes_repo", "input", "output", "check", "draft", "branch"] as const) {
      if (raw[key] !== undefined) {
        report(at, `Step ${index + 1} is a person, so it cannot have \`${key}\`. Remove it.`, key);
      }
    }
    return { kind: "person", id, name: raw.name };
  }
  const repo = raw.changes_repo === true;
  if (raw.instructions === undefined || raw.instructions.trim() === "") {
    report(at, `\`instructions\` of step ${index + 1} is missing. It ${MUST["stations.*.instructions"]}.`);
  } else if (raw.instructions.length > MAX_INSTRUCTIONS) {
    report([...at, "instructions"], `\`instructions\` of step ${index + 1} is too long. Sensei takes at most ${MAX_INSTRUCTIONS} characters.`);
  }
  if (repo && raw.output !== undefined) {
    report([...at, "output"], `Step ${index + 1} changes the repository, so Sensei decides what it hands on. Remove \`output\`.`);
  }
  if (!repo) {
    for (const key of ["check", "draft", "branch"] as const) {
      if (raw[key] !== undefined) {
        report(at, `\`${key}\` only goes on a step that changes the repository. Remove it from step ${index + 1}, or add changes_repo: true.`, key);
      }
    }
  }
  if (raw.branch !== undefined) {
    if (starts.kind !== "schedule") {
      report([...at, "branch"], "A fixed `branch` only goes on a line that starts on a schedule. Two issues at once would push to the same branch.");
    } else if (!/^[A-Za-z0-9._/-]+$/.test(raw.branch) || raw.branch.includes("..")) {
      report([...at, "branch"], `\`branch\` of step ${index + 1} ${MUST["stations.*.branch"]}.`);
    }
  }
  for (const [field, kind] of Object.entries(raw.output ?? {})) {
    if (!/^[a-z][a-z0-9_]{0,39}\??$/.test(field) || ["passes", "why", "issue"].includes(field.replace("?", ""))) {
      report([...at, "output"], `\`${field}\` cannot be the name of an output of step ${index + 1}. Use small letters, digits and _, and not passes, why or issue.`, field);
    }
    const choices = kind.split("|").map((part) => part.trim());
    if (!FIELD_TYPES.includes(kind) && (choices.length < 2 || choices.some((part) => !/^[A-Za-z0-9_ -]+$/.test(part)))) {
      report([...at, "output", field], `\`output.${field}\` of step ${index + 1} ${MUST["stations.*.output.*"]}.`);
    }
  }
  const station: AgentStation = {
    kind: "agent",
    id,
    name: raw.name,
    instructions: (raw.instructions ?? "").trim(),
    passes_when: raw.passes_when ?? null,
    changes_repo: repo,
    input: raw.input ?? null,
    output: raw.output ?? null,
    check: raw.check ?? null,
    // Left out: a change a person approved first opens ready for review, since GitHub merges no draft. One nobody looked at opens as a draft.
    draft: raw.draft ?? !looked,
    branch: raw.branch ?? null,
  };
  return station;
}

/** What only shows when the stations are looked at together. */
function checkOrder(stations: Station[], report: Report): void {
  const seen = new Set<string>();
  stations.forEach((station, index) => {
    if (seen.has(station.id)) {
      report(["stations", index, "name"], `Two steps are called \`${station.id}\`. Give step ${index + 1} another name or its own \`id\`.`);
    }
    seen.add(station.id);
    if (station.kind === "person") {
      const before = stations[index - 1];
      if (!before || before.kind !== "agent" || !before.changes_repo) {
        report(
          ["stations", index],
          `Step ${index + 1} is a person, so it must come right after a step that changes the repository. Sensei asks a person only to approve a change.`,
        );
      }
      return;
    }
    const firstChange = stations.find((one) => one.kind === "agent" && one.changes_repo);
    if (station.changes_repo && station.branch !== null && station !== firstChange) {
      report(
        ["stations", index, "branch"],
        `Step ${index + 1} works on the pull request that ${firstChange?.name} opened, so it pushes to that branch. Remove \`branch\`.`,
      );
    }
    const earlier = new Set(stations.slice(0, index).filter((one) => one.kind === "agent").map((one) => one.id));
    for (const [name, value] of Object.entries(station.input ?? {})) {
      const from = /^\$([a-z][a-z0-9_]*)/.exec(value)?.[1];
      if (value.startsWith("$") && (!from || (from !== "input" && !earlier.has(from)))) {
        report(
          ["stations", index, "input", name],
          `\`input.${name}\` of step ${index + 1} must read from $input or from a step before it.`,
        );
      }
    }
  });
  if (!stations.some((station) => station.kind === "agent")) {
    report(["stations"], "A line needs at least one step that Sensei works.");
  }
}

function limits(raw: RawFile, report: Report): Limits {
  const given = raw.limits ?? {};
  const money = (key: "a_day" | "a_month" | "an_item"): number | null => {
    const value = given[key];
    if (value === undefined) return null;
    const amount = typeof value === "number" ? value : /^\$?\d+(\.\d{1,2})?$/.test(value.trim()) ? Number(value.trim().replace("$", "")) : NaN;
    if (!Number.isFinite(amount) || amount < 0.01 || amount > 1_000_000) {
      report(["limits", key], `\`limits.${key}\` ${MUST[`limits.${key}`]}.`);
      return null;
    }
    return amount;
  };
  const an_item = money("an_item");
  if (an_item !== null && an_item > MAX_AN_ITEM) {
    report(["limits", "an_item"], `\`limits.an_item\` can be at most $${MAX_AN_ITEM}: that is the most Sensei lets one issue cost.`);
  }
  return { at_once: given.at_once ?? 3, a_day: money("a_day"), a_month: money("a_month"), an_item };
}
