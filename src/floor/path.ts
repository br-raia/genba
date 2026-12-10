/**
 * The path of a line from being made to its first pull request: made,
 * tried, turned on, given an issue, decided by a person, pull request open.
 *
 * Where a line is on it is read from what Genba already keeps: the line's
 * record, its tries and its issues. Nothing is written down for it, so
 * another tab, a refresh, another day and another person all see the same
 * place. Nothing here calls Sensei.
 */
import type { GoTo, HomeWork, PathAction, PathResponse, PathRow, PathStep, PathView } from "../shared/api.js";
import type { TryRecord } from "../data/state.js";
import type { Context, KnownLine } from "../engine/context.js";
import { draftLeft, stepNow, tryOf } from "./items.js";
import { count, elsewhere, pausedOf, sourceOf } from "./lines.js";
import { mayAnswer, waitsView, whoWord } from "./people.js";
import { cut, DRAFT_LEFT, pullRequestView } from "./read.js";
import { brief, type Item } from "./store.js";
import { lastTry, triedWords, tryTally, type TryTally } from "./tries.js";

/** A line that did not move for this long is no longer walked along the path: it was left. */
const LEFT_AFTER_MS = 14 * 24 * 3600 * 1000;
/** The finished path stays this long after the first pull request. */
const DONE_FOR_MS = 24 * 3600 * 1000;
/** How many other lines in setup are listed under the path. */
const OTHERS = 3;

/** An issue that is being worked on, as Home and the path show it. */
export function workOf(ctx: Context, item: Item, line: KnownLine | undefined = ctx.line(item.line)): HomeWork {
  const read = item.detail ? stepNow(item, item.detail.stations) : undefined;
  const step = read?.name ?? line?.stations.find((one) => one.id === item.station)?.name ?? null;
  const working = item.state === "working";
  return {
    item: brief(item),
    line_name: line?.name ?? item.line,
    step,
    doing: working ? (read?.doing ?? null) : null,
    since: working ? (read?.started_at ?? item.since) : item.since,
    try_id: tryOf(ctx, item)?.id ?? null,
    sentence: working ? `${step ?? "A step"} is working on it.` : item.state === "needs_person" ? `It waits for ${whoWord(waitsView(ctx, item))}.` : "It waits to start.",
  };
}

/** What Genba knows of one line's way so far. */
interface Way {
  line: KnownLine;
  on: boolean;
  /** Sensei has a line of this name that this Genba did not send. What that line did is not this one's way. */
  elsewhere: boolean;
  attempt: TryRecord | undefined;
  tally: TryTally | null;
  live: Item[];
  /** The line's own finished issues that Genba holds, newest first. */
  ended: Item[];
  /** Whether an issue of it ever got to a result: a pull request, or the end of a line that opens none. */
  result: boolean;
  /** The first issue that got there, when Genba still holds it. */
  first: Item | undefined;
  /** When the line last moved, as far as Genba can tell. Empty: it cannot. */
  moved: string;
}

function wayOf(ctx: Context, line: KnownLine): Way {
  const store = ctx.store;
  const opens = line.stations.some((station) => station.kind === "repo");
  // Sensei's line of this name has its own issues. Until it is taken over they are not steps this line took from here.
  const there = elsewhere(ctx, line);
  const live = there ? [] : store.live(line.id).flatMap((id) => store.get(id) ?? []);
  const ended = there ? [] : store.recent(line.id);
  const totals = there ? { prs: 0, out: 0 } : store.totals(line.id);
  const got = (item: Item): boolean => (opens ? item.pr_url !== null : item.state === "out");
  const results = ended.filter(got);
  const result = (opens ? totals.prs : totals.out) > 0 || results.length > 0;
  // The first result is only known when Genba holds every one of them.
  const first = results.length >= (opens ? totals.prs : totals.out) ? results.at(-1) : undefined;
  const attempt = there ? undefined : lastTry(ctx, line.id);
  const moved = [line.record.pushed?.at ?? "", attempt?.at ?? "", store.newest(line.id), ...ended.slice(0, 1).map((item) => item.finished_at ?? "")].sort().at(-1) ?? "";
  return { line, on: line.record.pushed !== null && line.record.on, elsewhere: there, attempt, tally: attempt ? tryTally(ctx, attempt) : null, live, ended, result, first, moved };
}

/** Whether the path still has something to say about a line. */
function inSetup(ctx: Context, way: Way): boolean {
  const now = ctx.now().getTime();
  if (way.result) return way.first !== undefined && now - Date.parse(way.first.finished_at ?? "") < DONE_FOR_MS;
  if (way.live.length > 0 || (way.tally !== null && !way.tally.done)) return true;
  // A line that waits to be taken over waits until it is: Genba does nothing with it by itself.
  if (way.elsewhere) return true;
  return way.moved === "" || now - Date.parse(way.moved) < LEFT_AFTER_MS;
}

const setup = (line: string | null): GoTo => ({ page: "setup", line });

function turnOn(way: Way, label: string): PathAction {
  const asks = way.line.stations.some((station) => station.kind === "person");
  return {
    label,
    does: asks ? "From then on Sensei works for real on each issue you give it, and asks you before it opens a pull request." : "From then on Sensei works for real on each issue you give it.",
    do: "turn_on",
    to: setup(way.line.id),
    needs: "change",
  };
}

const go = (label: string, does: string, to: GoTo, needs: PathAction["needs"] = null): PathAction => ({ label, does, do: "go", to, needs });

type Place = Pick<PathView, "at" | "headline" | "means" | "action" | "second" | "next" | "item" | "pull" | "after">;

const NOTHING = { item: null, pull: null, after: [] };

function placeOf(ctx: Context, way: Way): Place {
  const { line, tally, attempt } = way;
  const name = line.name;
  const id = line.id;
  const asks = line.stations.some((station) => station.kind === "person");
  const opens = line.stations.some((station) => station.kind === "repo");
  const source = sourceOf(ctx, line);
  const stationOf = (item: Item): string => line.stations.find((one) => one.id === item.station)?.name ?? "a step";

  if (way.result && way.first) {
    const item = way.first;
    const pull = pullRequestView(item.pr_url, ctx.have.pull_request_fate === true ? (item.pull ?? undefined) : undefined, item.outcome, draftLeft(ctx, item));
    const ref = brief(item).ref;
    const starts = source.kind === "github" && source.label ? `put the label ${source.label} on an issue, or start one from the line's page` : "start an issue from the line's page";
    const after = [
      `From now on, ${starts}. ${asks ? "Sensei works on it and asks in Needs you before it opens a pull request." : "Sensei works on it and opens a pull request."}`,
      "Home says what needs you, what is being worked on and what was done. Numbers says what it costs.",
    ];
    if (!pull) {
      return { at: "done", headline: `${name} finished its first issue: ${ref}.`, means: "This line opens no pull request. Its result is on the issue's page.", action: go(`Open ${ref}`, "Opens the issue with what each step did.", { page: "item", id: item.id }), second: null, next: `${name} finished its first issue.`, item: null, pull: null, after };
    }
    const number = pull.number !== null ? ` #${pull.number}` : "";
    const left = pull.fate === "merged" ? "It is merged. Nothing is left to do." : pull.fate === "closed" ? "It was closed without merging." : pull.draft ? DRAFT_LEFT : "What is left is yours: read it and merge it on GitHub. The issue closes then.";
    return {
      at: "done",
      headline: `${name} opened its first pull request${pull.draft ? " as a draft" : ""}:${number || " it is on GitHub"}.`,
      means: left,
      action: go("Open it on GitHub", "Opens the pull request on GitHub.", { page: "url", url: pull.url }),
      second: go(`See what was done on ${ref}`, "Opens the issue with what each step did and the proof.", { page: "item", id: item.id }),
      next: `${name} opened its first pull request.`,
      item: null,
      pull: { number: pull.number, url: pull.url, word: pull.word },
      after,
    };
  }

  const waiting = way.live.filter((item) => item.state === "needs_person");
  if (waiting.length > 0) {
    const whos = new Map(waiting.map((item) => [item, waitsView(ctx, item)]));
    const item = waiting.find((one) => whos.get(one)?.you) ?? waiting[0];
    const who = whos.get(item);
    const ref = brief(item).ref;
    const to: GoTo = { page: "item", id: item.id };
    const action = item.detail?.question?.kind === "action";
    const what = action ? "A step wants to do something that needs a yes first." : "Sensei made a change and stopped before opening anything.";
    if (who?.you !== false) {
      return {
        at: "waiting",
        headline: `${ref} is waiting for you.`,
        means: `${what} Nothing happens until you answer.`,
        action: go(`Look at ${ref}`, "Opens the issue with what was done, the proof and the three answers.", to, "answer"),
        second: null,
        next: `${ref} is waiting for you.`,
        ...NOTHING,
        item: workOf(ctx, item, line),
      };
    }
    return {
      at: "waiting_other",
      headline: `${ref} is waiting for ${whoWord(who)}.`,
      means: `${what} Nothing happens until it is answered. You can answer it too.`,
      action: null,
      second: go(`Open ${ref}`, "Opens the issue with what was done and the proof.", to),
      next: `${ref} is waiting for ${whoWord(who)}.`,
      ...NOTHING,
      item: workOf(ctx, item, line),
    };
  }

  if (way.live.length > 0) {
    const item = way.live.find((one) => one.state === "working") ?? way.live[0];
    const ref = brief(item).ref;
    const more = way.live.length > 1 ? ` and ${count(way.live.length - 1, "more issue")}` : "";
    const then = asks ? "When the change is ready it waits for you here, before any pull request is opened." : opens ? "When the change is ready Sensei opens a pull request." : "It is listed under What it did when it ends.";
    return {
      at: "working",
      headline: item.state === "working" ? `Sensei is working on ${ref}${more}.` : `${ref} waits to start.`,
      means: `There is nothing to do. ${then}`,
      action: null,
      second: go(`Watch ${ref}`, "Opens the issue, where each step fills in as it goes.", { page: "item", id: item.id }),
      next: item.state === "working" ? `Sensei is working on ${ref}.` : `${ref} waits to start.`,
      ...NOTHING,
      item: workOf(ctx, item, line),
    };
  }

  if (!way.result && way.ended.length > 0) {
    const item = way.ended[0];
    const ref = brief(item).ref;
    const at = stationOf(item);
    const headline = item.state === "sent_back" ? (item.rejected ? `A person said no to the change of ${ref}.` : `${ref} was stopped at ${at}.`) : item.state === "cancelled" ? `${ref} was cancelled.` : `${ref} failed at ${at}.`;
    const why = item.rejected ? null : cut(item.failed?.reason ?? item.why, 200);
    return {
      at: "stopped",
      headline,
      means: `${why ? `${why} ` : ""}No pull request was opened.`,
      action: go("See why", "Opens the issue with what each step did.", { page: "item", id: item.id }),
      second: way.on ? go("Give it another issue", "You pick open issues and Sensei starts on them for real.", setup(id), "answer") : null,
      next: `${ref} ended with no pull request.`,
      ...NOTHING,
    };
  }

  if (tally && attempt && !tally.done) {
    return {
      at: "trying",
      headline: `Sensei is trying ${name} on ${count(tally.issues, "issue")}.`,
      means: "There is nothing to do. Nothing changes on GitHub during a try.",
      action: go("Watch the try", "Opens the try, where each issue says what step it is at.", { page: "try", id: attempt.id }),
      second: null,
      next: `A try of ${name} is running.`,
      ...NOTHING,
    };
  }

  if (way.on) {
    const paused = pausedOf(ctx, line);
    if (paused) {
      return {
        at: "held",
        headline: `${name} is paused.`,
        means: paused.sentence,
        action: go("Open the line", "Opens the line's page, where it is resumed.", { page: "line", id }),
        second: null,
        next: `${name} is paused.`,
        ...NOTHING,
      };
    }
    const label = source.kind === "github" ? source.label : null;
    return {
      at: "on",
      headline: way.result ? `${name} is on.` : `${name} is on. It has no issue yet.`,
      // Someone who may only see is not told they can start one.
      means: label
        ? `It starts by itself when an issue gets the label ${label} on GitHub.${mayAnswer(ctx) ? " You can also start one from here." : ""}`
        : mayAnswer(ctx)
          ? "It starts when you give it an issue."
          : "It starts when it is given an issue.",
      action: go("Give it an issue", "You pick open issues and Sensei starts on them for real.", setup(id), "answer"),
      second: null,
      next: way.result ? `${name} is on.` : `Next: give ${name} its first issue.`,
      ...NOTHING,
    };
  }

  if (line.problems.length > 0) {
    return {
      at: "problems",
      headline: `${name} has ${count(line.problems.length, "problem")} in its file.`,
      means: "It cannot be tried or turned on until that is fixed.",
      action: go("Open its file", "Opens the line's file, with each problem beside its place.", { page: "line", id, tab: "rules" }),
      second: null,
      next: `${name} has a problem in its file.`,
      ...NOTHING,
    };
  }

  if (way.elsewhere) {
    return {
      at: "elsewhere",
      headline: `Sensei already has a line named ${name}.`,
      means: "This Genba did not send it: another Genba did, or this folder is new. It may be on and working there. Taking it over makes it what this file says, and it is run from here from then on.",
      action: { label: "Take it over", does: "Shows what would change on Sensei first. Nothing changes until you press the button there.", do: "turn_on", to: setup(id), needs: "change" },
      second: go("Open its file", "Opens the line's file, where Genba says how it stands on Sensei.", { page: "line", id, tab: "rules" }),
      next: `Sensei already has a line named ${name}.`,
      ...NOTHING,
    };
  }

  if (tally && attempt) {
    const see = go("See the try", "Opens the try, with what Sensei did on each issue.", { page: "try", id: attempt.id });
    if (tally.worked > 0) {
      return {
        at: "tried",
        headline: tally.issues === 1 ? "The try worked on the issue." : `The try worked on ${tally.worked} of ${tally.issues} issues.`,
        means: "Nothing changed on GitHub: a try is a rehearsal. Turn the line on to have Sensei work for real.",
        action: turnOn(way, "Turn the line on"),
        second: see,
        next: `Next: turn on ${name}.`,
        ...NOTHING,
      };
    }
    return {
      at: "tried_none",
      headline: tally.issues === 1 ? "The try did not work on the issue." : `The try worked on none of ${tally.issues} issues.`,
      means: "Nothing changed on GitHub. See what stopped each issue, then change the line or try other issues.",
      action: { ...see, label: "See why" },
      second: go("Try other issues", "Opens the setup of this line, where you pick issues for another try.", setup(id), "change"),
      next: `The try of ${name} worked on no issue.`,
      ...NOTHING,
    };
  }

  return {
    at: "made",
    headline: `${name} is saved. It is off.`,
    means: "Nothing runs yet. A try shows what Sensei would do with a few of your issues, and changes nothing on GitHub.",
    action: go("Try it on a few issues", "You pick up to five open issues. Sensei works on each as a rehearsal and opens nothing.", setup(id), "change"),
    second: turnOn(way, "Turn it on without a try"),
    next: `Next: try ${name} on a few issues.`,
    ...NOTHING,
  };
}

function stepsOf(way: Way, at: PathView["at"]): PathStep[] {
  const { line, tally, attempt } = way;
  const asks = line.stations.some((station) => station.kind === "person");
  const opens = line.stations.some((station) => station.kind === "repo");
  const all = [...way.live, ...way.ended];
  const given = all.length > 0 || way.result;
  const oldest = [...all].sort((a, b) => a.started_at.localeCompare(b.started_at))[0];
  const on = way.on || given;
  const steps: PathStep[] = [
    { id: "make", name: "Make a line", state: "done", said: `${line.name} is saved.`, to: setup(line.id) },
    tally && attempt
      ? { id: "try", name: "Try it", state: "done", said: triedWords(tally), to: { page: "try", id: attempt.id } }
      : way.elsewhere
        ? { id: "try", name: "Try it", state: "skipped", said: "Not before it is taken over: a try would change the line Sensei has.", to: null }
        : { id: "try", name: "Try it", state: on ? "skipped" : "ahead", said: on ? "Skipped: it was turned on without a try." : null, to: null },
    { id: "turn_on", name: "Turn it on", state: on ? "done" : "ahead", said: on ? "It is on." : null, to: on ? { page: "line", id: line.id } : null },
    {
      id: "give",
      name: "Give it an issue",
      state: given ? "done" : "ahead",
      said: oldest ? `It started on ${brief(oldest).ref}.` : given ? "It has worked on issues." : null,
      to: oldest ? { page: "item", id: oldest.id } : null,
    },
    ...(asks ? [{ id: "decide" as const, name: "You decide", state: way.result ? ("done" as const) : ("ahead" as const), said: way.result ? "A person said yes." : at === "working" ? "Not yet. Sensei is still working." : null, to: null }] : []),
    {
      id: "result",
      name: opens ? "Pull request" : "First issue done",
      state: way.result ? "done" : "ahead",
      said: way.first ? (opens ? "The first pull request is open." : `${brief(way.first).ref} is done.`) : null,
      to: way.first ? { page: "item", id: way.first.id } : null,
    },
  ];
  if (at === "done") return steps;
  // The step the headline is about is lit, also when it was done before: a try that worked on nothing is still the step to do.
  // While Sensei works the issue was given, so that step is ticked and the one that comes next is lit.
  const coming: PathStep["id"] = asks ? "decide" : "result";
  const lit: PathStep["id"] = at === "waiting" || at === "waiting_other" ? (asks ? "decide" : "give") : at === "working" ? coming : at === "stopped" || at === "on" || at === "held" ? "give" : at === "tried" || at === "elsewhere" ? "turn_on" : "try";
  const index = steps.findIndex((step) => step.id === lit);
  return steps.map((step, here) => (here === index ? { ...step, state: "now" } : here > index && step.state !== "done" ? { ...step, state: "ahead" } : step));
}

const START: PathStep[] = [
  { id: "make", name: "Make a line", state: "now", said: null, to: null },
  { id: "try", name: "Try it", state: "ahead", said: null, to: null },
  { id: "turn_on", name: "Turn it on", state: "ahead", said: null, to: null },
  { id: "give", name: "Give it an issue", state: "ahead", said: null, to: null },
  { id: "decide", name: "You decide", state: "ahead", said: null, to: null },
  { id: "result", name: "Pull request", state: "ahead", said: null, to: null },
];

/** The path when there is no line at all. */
function noLine(): PathView {
  return {
    line: null,
    line_name: null,
    at: "no_line",
    headline: "There is no line yet.",
    means: "A line takes an issue from your repository, has Sensei make the change and run the tests, and asks you before it opens a pull request.",
    action: go("Set up a line", "You choose a repository and what Sensei does with an issue. Nothing runs until you say so.", setup(null), "change"),
    second: null,
    steps: START,
    next: "Next: set up a line.",
    item: null,
    pull: null,
    after: [],
    key: "none:no_line",
  };
}

function viewOf(ctx: Context, way: Way): PathView {
  const place = placeOf(ctx, way);
  return { line: way.line.id, line_name: way.line.name, ...place, steps: stepsOf(way, place.at), key: `${way.line.id}:${place.at}` };
}

/** The path of one line, wherever it is: for the setup page, which shows a line whether or not the path still follows it. */
export function pathOfLine(ctx: Context, line: KnownLine): PathView {
  return viewOf(ctx, wayOf(ctx, line));
}

/** The path of a line that has no result yet. Null once it has one: it is past its setup, and its own page says how it stands. */
export function setupPathOf(ctx: Context, line: KnownLine): PathView | null {
  const way = wayOf(ctx, line);
  return way.result ? null : viewOf(ctx, way);
}

/**
 * The path as Home and the strip show it: the whole of it for the line in
 * setup that moved last, one row for each of a few others, and a count of
 * the rest. With no line at all it is the path at its first step.
 */
export function path(ctx: Context): PathResponse {
  const lines = ctx.lines();
  if (lines.length === 0) return { path: noLine(), others: [], more: 0 };
  const ways = lines
    .map((line) => wayOf(ctx, line))
    .filter((way) => inSetup(ctx, way))
    // The one that moved last comes first. A line Genba cannot date comes after those it can.
    .sort((a, b) => b.moved.localeCompare(a.moved) || a.line.name.localeCompare(b.line.name));
  if (ways.length === 0) return { path: null, others: [], more: 0 };
  const lead = viewOf(ctx, ways[0]);
  const others: PathRow[] = ways.slice(1, 1 + OTHERS).map((way) => {
    const view = viewOf(ctx, way);
    return { line: way.line.id, line_name: way.line.name, next: view.next, to: view.action?.do === "go" ? view.action.to : setup(way.line.id) };
  });
  return { path: lead, others, more: Math.max(0, ways.length - 1 - OTHERS) };
}
