/**
 * The addresses of Genba's pages. `parse` reads one, `href` writes one, and
 * the two agree: `parse(href(route))` is the route again.
 */
import type { PageName } from "../../shared/telemetry.js";

/** `about` is a line's own page. The names of the others are older than the pages, and are kept so old links still open. */
export type StationTab = "about" | "now" | "history" | "may" | "rules";
export type ItemTab = "journey" | "change" | "sensei";
export type SettingsTab = "genba" | "limits" | "lines" | "usage";
export type Days = 7 | 30 | 90;
/** How a piece of work ended, as the Work page filters by it. */
export type WorkEnded = "going" | "finished" | "stopped" | "failed" | "cancelled";
export const WORK_ENDED: readonly WorkEnded[] = ["going", "finished", "stopped", "failed", "cancelled"];

export type Route =
  | { page: "floor"; state: string | null; q: string }
  /** Everything that ran, across lines. `tries`: only tries. */
  | { page: "work"; line: string | null; ended: WorkEnded | null; q: string; tries: boolean }
  /** The list of lines. */
  | { page: "lines"; q: string }
  | { page: "station"; line: string; station: string | null; tab: StationTab }
  | { page: "item"; id: string; tab: ItemTab }
  /** `line`: the line whose setup is open. `fresh`: a new line, whatever lines there are. Neither: the setup goes on where it was left. */
  | { page: "start"; line: string | null; fresh: boolean }
  | { page: "try"; id: string }
  | { page: "needs_you"; at: string | null }
  | { page: "numbers"; days: Days; line: string | null }
  | { page: "sources"; source: string | null }
  | { page: "settings"; tab: SettingsTab }
  | { page: "not_found" };

const STATION_TABS: readonly StationTab[] = ["about", "now", "history", "may", "rules"];
const ITEM_TABS: readonly ItemTab[] = ["journey", "change", "sensei"];
const SETTINGS_TABS: readonly SettingsTab[] = ["genba", "limits", "lines", "usage"];

function oneOf<T extends string>(list: readonly T[], value: string | null, otherwise: T): T {
  return list.includes(value as T) ? (value as T) : otherwise;
}

function part(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/** The page an address names. An address Genba does not have is `not_found`. */
export function parse(pathname: string, search = ""): Route {
  const query = new URLSearchParams(search);
  const parts = pathname.split("/").filter(Boolean).map(part);
  if (parts.some((one) => one === null)) return { page: "not_found" };
  const [first, second, third, fourth] = parts as string[];
  const more = parts.length;

  if (more === 0) return { page: "floor", state: query.get("state"), q: query.get("q") ?? "" };
  if (first === "work" && more === 1) {
    const ended = query.get("ended");
    return { page: "work", line: query.get("line") || null, ended: WORK_ENDED.includes(ended as WorkEnded) ? (ended as WorkEnded) : null, q: query.get("q") ?? "", tries: query.get("tries") === "1" };
  }
  if (first === "lines" && more === 1) return { page: "lines", q: query.get("q") ?? "" };
  if (first === "lines" && second && more === 2) return { page: "station", line: second, station: null, tab: oneOf(STATION_TABS, query.get("tab"), "about") };
  // A step of a line. `stations` is the older word for it: links that were kept still open.
  if (first === "lines" && second && (third === "steps" || third === "stations") && fourth && more === 4) {
    const tab = oneOf(STATION_TABS, query.get("tab"), "now");
    return { page: "station", line: second, station: fourth, tab: tab === "about" ? "now" : tab };
  }
  if (first === "items" && second && more === 2) return { page: "item", id: second, tab: oneOf(ITEM_TABS, query.get("tab"), "journey") };
  if (first === "start" && more === 1) {
    const line = query.get("line") || null;
    return { page: "start", line, fresh: line === null && query.get("new") === "1" };
  }
  if (first === "tries" && second && more === 2) return { page: "try", id: second };
  if (first === "needs-you" && more === 1) return { page: "needs_you", at: query.get("at") };
  if (first === "numbers" && more === 1) {
    const days = Number(query.get("days"));
    return { page: "numbers", days: days === 7 || days === 90 ? days : 30, line: query.get("line") };
  }
  // The repositories are a part of Settings. `/sources` is where they were: a link that was kept still opens them.
  if ((first === "sources" && more === 1) || (first === "settings" && second === "repositories" && more === 2)) return { page: "sources", source: query.get("source") };
  if (first === "settings" && more <= 2) {
    if (second !== undefined && !SETTINGS_TABS.includes(second as SettingsTab)) return { page: "not_found" };
    return { page: "settings", tab: oneOf(SETTINGS_TABS, second ?? null, "genba") };
  }
  return { page: "not_found" };
}

function withQuery(path: string, query: Record<string, string | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

/** The address of a page. */
export function href(route: Route): string {
  switch (route.page) {
    case "floor":
      return withQuery("/", { state: route.state, q: route.q });
    case "work":
      return withQuery("/work", { line: route.line, ended: route.ended, q: route.q, tries: route.tries ? "1" : null });
    case "lines":
      return withQuery("/lines", { q: route.q });
    case "station":
      return route.station === null
        ? withQuery(`/lines/${encodeURIComponent(route.line)}`, { tab: route.tab === "about" ? null : route.tab })
        : withQuery(`/lines/${encodeURIComponent(route.line)}/steps/${encodeURIComponent(route.station)}`, { tab: route.tab === "now" ? null : route.tab });
    case "item":
      return withQuery(`/items/${encodeURIComponent(route.id)}`, { tab: route.tab === "journey" ? null : route.tab });
    case "start":
      return withQuery("/start", { line: route.line, new: route.fresh && route.line === null ? "1" : null });
    case "try":
      return `/tries/${encodeURIComponent(route.id)}`;
    case "needs_you":
      return withQuery("/needs-you", { at: route.at });
    case "numbers":
      return withQuery("/numbers", { days: route.days === 30 ? null : String(route.days), line: route.line });
    case "sources":
      return withQuery("/settings/repositories", { source: route.source });
    case "settings":
      return route.tab === "genba" ? "/settings" : `/settings/${route.tab}`;
    case "not_found":
      return "/";
  }
}

/** Short ways to write the addresses pages link to most. */
export const to = {
  floor: (): string => "/",
  /** Everything that ran. With a line, only its work. */
  work: (how: { line?: string | null; ended?: WorkEnded | null; q?: string; tries?: boolean } = {}): string =>
    href({ page: "work", line: how.line ?? null, ended: how.ended ?? null, q: how.q ?? "", tries: how.tries ?? false }),
  /** The list of lines. */
  lines: (q = ""): string => href({ page: "lines", q }),
  /** A line's own page. `rules` is its file, `may` what it may do by itself, `history` its issues. */
  line: (line: string, tab: StationTab = "about"): string => href({ page: "station", line, station: null, tab }),
  /** One step of a line. */
  station: (line: string, station: string, tab: StationTab = "now"): string => href({ page: "station", line, station, tab }),
  item: (id: string, tab: ItemTab = "journey"): string => href({ page: "item", id, tab }),
  /** The setup, where it was left. With a line, the setup of that line. */
  start: (line: string | null = null): string => href({ page: "start", line, fresh: false }),
  /** The setup of a new line, whatever lines there are. */
  newLine: (): string => href({ page: "start", line: null, fresh: true }),
  try: (id: string): string => href({ page: "try", id }),
  needsYou: (at: string | null = null): string => href({ page: "needs_you", at }),
  numbers: (days: Days = 30, line: string | null = null): string => href({ page: "numbers", days, line }),
  sources: (source: string | null = null): string => href({ page: "sources", source }),
  settings: (tab: SettingsTab = "genba"): string => href({ page: "settings", tab }),
};

/** One place on the way from Home to a page. */
export interface Crumb {
  name: string;
  to: string;
}

/**
 * Where a page below the top level sits, after Home: the line, then the
 * try when the page is of one, then the step when it is one. The page's
 * own name comes after, and is not a link.
 */
export function trailOf(where: { line: string; line_name: string; try_id?: string | null; step?: { id: string; name: string } | null }): Crumb[] {
  const trail: Crumb[] = [{ name: where.line_name, to: to.line(where.line) }];
  if (where.try_id) trail.push({ name: "A try", to: to.try(where.try_id) });
  if (where.step) trail.push({ name: where.step.name, to: to.station(where.line, where.step.id) });
  return trail;
}

/** The tab of the top bar a page belongs to. */
export type TopTab = "floor" | "needs_you" | "work" | "lines" | "numbers" | "settings";

export function topTab(route: Route): TopTab | null {
  switch (route.page) {
    case "floor":
      return "floor";
    // An issue and a try are things that ran: they are in Work.
    case "work":
    case "item":
    case "try":
      return "work";
    // A line, a step of it and its setup are under Lines, where a line is made and changed.
    case "lines":
    case "station":
    case "start":
      return "lines";
    // Connecting a repository is a setting.
    case "sources":
      return "settings";
    case "needs_you":
      return "needs_you";
    case "numbers":
      return "numbers";
    case "settings":
      return "settings";
    case "not_found":
      return null;
  }
}

/** The name a page view is recorded under. Null: the page is not one Genba counts. */
export function pageName(route: Route): PageName | null {
  return route.page === "not_found" ? null : route.page;
}

/**
 * The title of the browser's tab. With something waiting for the person it
 * starts with how many, so a tab in the background says it too.
 */
export function title(route: Route, needsYou = 0): string {
  const names: Record<Route["page"], string> = {
    floor: "Home",
    work: "Work",
    lines: "Lines",
    station: "A line",
    item: "An issue",
    start: "Set up a line",
    try: "A try",
    needs_you: "Needs you",
    numbers: "Numbers",
    sources: "Repositories",
    settings: "Settings",
    not_found: "Not here",
  };
  const name = route.page === "station" && route.station !== null ? "A step of a line" : names[route.page];
  return `${needsYou > 0 ? `(${needsYou}) ` : ""}${name} · Genba`;
}
