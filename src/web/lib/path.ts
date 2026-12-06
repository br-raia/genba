/**
 * The path in the browser: where a link of it leads, whether the strip
 * under the top bar is shown, what a person hid, and the clock beside
 * work that is under way. No React here, so each can be tested alone.
 */
import type { GoTo, PathView } from "../../shared/api.js";
import { to, type Route } from "./route.js";

/** The address a link of the path leads to. `outside`: it is not one of Genba's pages. */
export function addressOf(where: GoTo): { href: string; outside: boolean } {
  switch (where.page) {
    case "setup":
      return { href: to.start(where.line), outside: false };
    case "try":
      return { href: to.try(where.id), outside: false };
    case "item":
      return { href: to.item(where.id), outside: false };
    case "line":
      return { href: to.line(where.id, where.tab ?? "about"), outside: false };
    case "needs_you":
      return { href: to.needsYou(where.at), outside: false };
    case "lines":
      return { href: to.lines(), outside: false };
    case "work":
      return { href: to.work({ line: where.line }), outside: false };
    case "url":
      // Only an address of the web is followed. Anything else leads home.
      return /^https?:\/\//.test(where.url) ? { href: where.url, outside: true } : { href: to.floor(), outside: false };
  }
}

/** What a browser remembers of the path: the lines whose strip a person hid, and the finished paths they closed. */
export interface Hidden {
  strip: string[];
  done: string[];
}

export const HIDDEN_KEY = "genba.path";
/** A browser remembers this many of each, the newest. */
const MOST_HIDDEN = 50;

const names = (list: unknown): string[] => (Array.isArray(list) ? list.filter((one): one is string => typeof one === "string").slice(-MOST_HIDDEN) : []);

/** Reads what the browser kept. Anything it cannot read is nothing hidden. */
export function hiddenOf(kept: string | null): Hidden {
  try {
    const read = JSON.parse(kept ?? "{}") as { strip?: unknown; done?: unknown } | null;
    return { strip: names(read?.strip), done: names(read?.done) };
  } catch {
    return { strip: [], done: [] };
  }
}

/** The same with one more hidden. `what` is a line's id, or `none` for the path with no line. */
export function hide(hidden: Hidden, part: keyof Hidden, what: string): Hidden {
  return { ...hidden, [part]: [...hidden[part].filter((one) => one !== what), what].slice(-MOST_HIDDEN) };
}

/** The same with one of them shown again. */
export function show(hidden: Hidden, part: keyof Hidden, what: string): Hidden {
  return { ...hidden, [part]: hidden[part].filter((one) => one !== what) };
}

const nameOf = (path: PathView): string => path.line ?? "none";

/** Whether a person hid the strip of this path. Home says so then, and has the way to show it again. */
export function stripHidden(path: PathView | null | undefined, hidden: Hidden): boolean {
  return Boolean(path) && path?.at !== "done" && hidden.strip.includes(nameOf(path as PathView));
}

/**
 * Whether the strip `Next: ...` stands under the top bar. Home, the setup,
 * a try, the line's own page and the issue the strip leads to say the next
 * step themselves. It goes once the first pull request is open, and when a
 * person hid it for this line. `saysIt`: the page shown has the next step
 * as its own button (the issue of a try does), so the strip would say it
 * twice.
 *
 * The strip is a reminder and never a main button: what it offers is a
 * plain button. The filled button of a page is the page's own.
 */
export function stripShown(path: PathView | null | undefined, route: Route, hidden: Hidden, saysIt = false): boolean {
  if (!path || path.at === "done" || saysIt) return false;
  if (route.page === "floor" || route.page === "start" || route.page === "try" || route.page === "not_found") return false;
  // The page of the line the path is about says the same thing as its headline.
  if (route.page === "station" && route.station === null && route.tab === "about" && route.line === path.line) return false;
  // The page the strip would lead to says it itself.
  const leads = (path.action ?? path.second)?.to;
  if (route.page === "item" && leads?.page === "item" && leads.id === route.id) return false;
  return !hidden.strip.includes(nameOf(path));
}

/** What the strip offers beside its words: the next thing to do, else the smaller way on. Always drawn as a plain button. */
export function stripOffer(path: PathView): PathView["action"] {
  return path.action ?? path.second;
}

/** Whether Home shows the path: always while a line is on it, and the finished one until a person closes it. */
export function pathShown(path: PathView | null | undefined, hidden: Hidden): boolean {
  if (!path) return false;
  return path.at !== "done" || !hidden.done.includes(nameOf(path));
}

export const hiddenName = nameOf;

/** A clock that counts up from `since`: `0:07`, `4:32`, `1:02:09`. Empty when the start is not known. */
export function clock(since: string | null | undefined, now: number): string {
  const from = since ? Date.parse(since) : NaN;
  if (Number.isNaN(from)) return "";
  const all = Math.max(0, Math.floor((now - from) / 1000));
  const two = (value: number): string => String(value).padStart(2, "0");
  const hours = Math.floor(all / 3600);
  const minutes = Math.floor((all % 3600) / 60);
  const seconds = all % 60;
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${minutes}:${two(seconds)}`;
}

/** The same read out: `4 minutes 32 seconds`. */
export function clockWords(since: string | null | undefined, now: number): string {
  const from = since ? Date.parse(since) : NaN;
  if (Number.isNaN(from)) return "";
  const all = Math.max(0, Math.floor((now - from) / 1000));
  const minutes = Math.floor(all / 60);
  const seconds = all % 60;
  const part = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
  return minutes > 0 ? `${part(minutes, "minute")} ${part(seconds, "second")}` : part(seconds, "second");
}
