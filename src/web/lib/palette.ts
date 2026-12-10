/**
 * The palette: everything a person can go to or do, as one list that is
 * searched by typing. Building the list and searching it are plain functions.
 */
import { to } from "./route.js";

export interface Command {
  id: string;
  /** What is shown, and what is searched. */
  label: string;
  /** A word on the right that says what kind of thing it is. */
  kind: "Go to" | "Line" | "Try" | "Issue" | "Issue of a try" | "Do";
  /** More words to find it by. They are not shown. */
  also?: string;
  /** An address to go to. */
  to?: string;
  /** Or something to do, by name. The shell knows what each means. */
  act?: "stop_all" | "new_line" | "usage_on" | "usage_off";
}

export interface PaletteFacts {
  lines: { id: string; name: string; repo: string | null }[];
  /** The tries Genba keeps, newest first. Left out: none. */
  tries?: { id: string; line: string; line_name: string; said: string }[];
  needsYou: number;
  usageOn: boolean;
  usageCanSwitch: boolean;
  /** False: the person does not change lines, so what changes them is not listed. Left out: they do. */
  mayChange?: boolean;
  /** False: lines are not made here, by this person or at all. Left out: they are. */
  mayWrite?: boolean;
  /** True: Genba runs on a server, so its first settings page is the team and the server. */
  server?: boolean;
}

/** Every command, in the order shown when nothing is typed. */
export function commands(facts: PaletteFacts): Command[] {
  const list: Command[] = [
    { id: "go-floor", label: "Home", kind: "Go to", to: to.floor(), also: "start lines next steps" },
    { id: "go-needs", label: facts.needsYou > 0 ? `Needs you (${facts.needsYou})` : "Needs you", kind: "Go to", to: to.needsYou(), also: "answer questions waiting approve" },
    { id: "go-work", label: "Work", kind: "Go to", to: to.work(), also: "issues tries history everything ran pull requests" },
    { id: "go-lines", label: "Lines", kind: "Go to", to: to.lines(), also: "list all change turn on off" },
    { id: "go-numbers", label: "Numbers", kind: "Go to", to: to.numbers(), also: "charts spend cost output" },
    facts.server
      ? { id: "go-settings", label: "Team and server", kind: "Go to", to: to.settings(), also: "settings people levels sign out who is asked" }
      : { id: "go-settings", label: "Settings", kind: "Go to", to: to.settings(), also: "sign-in folder version" },
    { id: "go-sources", label: "Settings: repositories", kind: "Go to", to: to.sources(), also: "sources issues github connect" },
    { id: "go-limits", label: "Settings: limits", kind: "Go to", to: to.settings("limits"), also: "money budget at once" },
    { id: "go-files", label: "Settings: files of the lines", kind: "Go to", to: to.settings("lines"), also: "yaml text" },
    { id: "go-usage", label: "Settings: usage events", kind: "Go to", to: to.settings("usage"), also: "telemetry privacy" },
  ];
  const mayChange = facts.mayChange !== false;
  if (mayChange) {
    if (facts.mayWrite !== false) list.push({ id: "do-new", label: "New line", kind: "Do", act: "new_line", also: "start create add" });
    list.push({ id: "do-stop", label: "Stop all lines", kind: "Do", act: "stop_all", also: "pause halt emergency" });
  }
  if (facts.usageCanSwitch && mayChange) {
    list.push(
      facts.usageOn
        ? { id: "do-usage-off", label: "Turn usage events off", kind: "Do", act: "usage_off", also: "telemetry" }
        : { id: "do-usage-on", label: "Turn usage events on", kind: "Do", act: "usage_on", also: "telemetry" },
    );
  }
  for (const line of facts.lines) {
    list.push({ id: `line-${line.id}`, label: line.name, kind: "Line", to: to.line(line.id), also: `${line.id} ${line.repo ?? ""}` });
  }
  for (const one of facts.tries ?? []) {
    // `Tried on 3 issues: 2 of 3 worked.` becomes the end of the label, so two tries of a line can be told apart.
    const said = one.said.replace(/^Tried on /, "on ").replace(/^A try is running on /, "running on ").replace(/\.$/, "");
    list.push({ id: `try-${one.id}`, label: `A try of ${one.line_name}, ${said}`, kind: "Try", to: to.try(one.id), also: `tries rehearsal ${one.line}` });
  }
  return list;
}

/** A piece of work as the palette is given it. */
export interface PaletteWork {
  item: { id: string; ref: string; title: string | null; try: boolean };
  line_name: string;
}

/** The longest title the palette shows whole. */
const TITLE = 60;

/** The work the server found for what was typed, as commands. An issue of a try says it is one. */
export function workCommands(found: readonly PaletteWork[]): Command[] {
  return found.map(({ item, line_name }) => {
    const title = item.title && item.title.length > TITLE ? `${item.title.slice(0, TITLE - 1).trimEnd()}…` : item.title;
    return { id: `issue-${item.id}`, label: title ? `${item.ref} ${title}` : item.ref, kind: item.try ? "Issue of a try" : "Issue", to: to.item(item.id), also: line_name };
  });
}

/** True when what was typed is the number of an issue: `12` or `#12`. */
export const isNumber = (typed: string): boolean => /^#?\d+$/.test(typed.trim());

/**
 * What to ask the server's list of work for. Null: nothing yet. A number
 * is asked for at once; words only from the third letter, so a list of
 * thousands is not searched on every key.
 */
export function workAsk(typed: string): string | null {
  const asked = typed.trim();
  if (isNumber(asked)) return asked.replace(/^#/, "");
  return asked.length >= 3 ? asked.slice(0, 80) : null;
}

/** How many pieces of work the palette shows among the rest. */
const MOST_WORK = 4;

/**
 * What the palette lists: the commands that fit, and the work the server
 * found. A number typed is the number of an issue, so the work comes
 * first then. Otherwise pages, lines and tries come first.
 */
export function results(list: readonly Command[], work: readonly Command[], typed: string, most = 8): Command[] {
  const issues = work.slice(0, MOST_WORK);
  const fits = search(list, typed, most);
  if (isNumber(typed)) return [...issues, ...fits].slice(0, most);
  return [...fits.slice(0, most - issues.length), ...issues];
}

const words = (text: string): string[] => text.toLowerCase().split(/[^a-z0-9#]+/).filter(Boolean);

/**
 * How well a command fits what was typed. Every word typed must be the start
 * of a word of the command; a fit in the label counts more than one in the
 * hidden words, and a fit at the label's start most. Null: it does not fit.
 */
export function fit(command: Command, typed: string): number | null {
  const asked = words(typed);
  if (asked.length === 0) return 0;
  const label = words(command.label);
  const also = words(command.also ?? "");
  let score = 0;
  for (const word of asked) {
    const inLabel = label.findIndex((one) => one.startsWith(word));
    if (inLabel === 0) score += 4;
    else if (inLabel > 0) score += 3;
    else if (also.some((one) => one.startsWith(word))) score += 1;
    else if (label.some((one) => one.includes(word))) score += 0.5;
    else return null;
  }
  return score;
}

/** The commands that fit what was typed, best first. The order given breaks ties. */
export function search(list: readonly Command[], typed: string, most = 8): Command[] {
  return list
    .map((command, at) => ({ command, at, score: fit(command, typed) }))
    .filter((one): one is { command: Command; at: number; score: number } => one.score !== null)
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .slice(0, most)
    .map((one) => one.command);
}
