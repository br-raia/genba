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
  kind: "Go to" | "Line" | "Do";
  /** More words to find it by. They are not shown. */
  also?: string;
  /** An address to go to. */
  to?: string;
  /** Or something to do, by name. The shell knows what each means. */
  act?: "stop_all" | "new_line" | "usage_on" | "usage_off";
}

export interface PaletteFacts {
  lines: { id: string; name: string; repo: string | null }[];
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
    { id: "go-floor", label: "Home", kind: "Go to", to: to.floor(), also: "lines floor start working" },
    { id: "go-needs", label: facts.needsYou > 0 ? `Needs you (${facts.needsYou})` : "Needs you", kind: "Go to", to: to.needsYou(), also: "answer questions waiting approve" },
    { id: "go-numbers", label: "Numbers", kind: "Go to", to: to.numbers(), also: "charts spend cost output" },
    { id: "go-sources", label: "Sources", kind: "Go to", to: to.sources(), also: "repositories issues github" },
    facts.server
      ? { id: "go-settings", label: "Team and server", kind: "Go to", to: to.settings(), also: "settings people levels sign out who is asked" }
      : { id: "go-settings", label: "Settings", kind: "Go to", to: to.settings(), also: "sign-in folder version" },
    { id: "go-limits", label: "Settings: limits", kind: "Go to", to: to.settings("limits"), also: "money budget at once" },
    { id: "go-lines", label: "Settings: lines", kind: "Go to", to: to.settings("lines"), also: "files yaml" },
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
  return list;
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
