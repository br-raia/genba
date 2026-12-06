/**
 * The addresses of Genba's pages. `parse` reads one, `href` writes one, and
 * the two agree: `parse(href(route))` is the route again.
 */
import type { PageName } from "../../shared/telemetry.js";

export type StationTab = "now" | "history" | "may" | "rules";
export type ItemTab = "journey" | "change" | "sensei";
export type SettingsTab = "genba" | "limits" | "lines" | "usage";
export type Days = 7 | 30 | 90;

export type Route =
  | { page: "floor"; state: string | null; q: string }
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

const STATION_TABS: readonly StationTab[] = ["now", "history", "may", "rules"];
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
  if (first === "lines" && second && more === 2) return { page: "station", line: second, station: null, tab: oneOf(STATION_TABS, query.get("tab"), "rules") };
  if (first === "lines" && second && third === "stations" && fourth && more === 4) {
    return { page: "station", line: second, station: fourth, tab: oneOf(STATION_TABS, query.get("tab"), "now") };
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
  if (first === "sources" && more === 1) return { page: "sources", source: query.get("source") };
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
    case "station":
      return route.station === null
        ? withQuery(`/lines/${encodeURIComponent(route.line)}`, { tab: route.tab === "rules" ? null : route.tab })
        : withQuery(`/lines/${encodeURIComponent(route.line)}/stations/${encodeURIComponent(route.station)}`, { tab: route.tab === "now" ? null : route.tab });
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
      return withQuery("/sources", { source: route.source });
    case "settings":
      return route.tab === "genba" ? "/settings" : `/settings/${route.tab}`;
    case "not_found":
      return "/";
  }
}

/** Short ways to write the addresses pages link to most. */
export const to = {
  floor: (): string => "/",
  line: (line: string, tab: StationTab = "rules"): string => href({ page: "station", line, station: null, tab }),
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

/** The tab of the top bar a page belongs to. */
export type TopTab = "floor" | "needs_you" | "numbers" | "sources" | "settings";

export function topTab(route: Route): TopTab | null {
  // Setting a line up and trying it are steps of the path that Home shows, so they are under Home.
  switch (route.page) {
    case "floor":
    case "station":
    case "item":
    case "start":
    case "try":
      return "floor";
    case "sources":
      return "sources";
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
    station: "A line",
    item: "An issue",
    start: "Set up a line",
    try: "A try",
    needs_you: "Needs you",
    numbers: "Numbers",
    sources: "Sources",
    settings: "Settings",
    not_found: "Not here",
  };
  return `${needsYou > 0 ? `(${needsYou}) ` : ""}${names[route.page]} · Genba`;
}
