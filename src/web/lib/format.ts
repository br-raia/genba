/**
 * How numbers and times are said on a page. Nothing here draws: each takes
 * a value and gives the few words that stand beside a picture.
 */
import type { ItemState, Lamp, LineState, StationRunState, WaitsFor } from "../../shared/api.js";

/** `$4`, `$1.40`. Null is said as it is: Genba does not guess. */
export function money(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return "not known";
  return Number.isInteger(usd) ? `$${usd}` : `$${usd.toFixed(2)}`;
}

/** A sum that is shown small: whole dollars from a hundred up. */
export function moneyShort(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return "not known";
  return usd >= 100 ? `$${Math.round(usd)}` : money(Math.round(usd * 100) / 100);
}

/** `3 issues`, `1 issue`. */
export function count(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The host of an address, as a person names a site. An address that cannot be read is shown as it is. */
export function hostOf(address: string): string {
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

/** How long something took: `40 s`, `6 min`, `1 h 5 min`, `2 days`. */
export function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "not known";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? `${hours} h` : `${hours} h ${minutes % 60} min`;
  const days = Math.round(hours / 24);
  return count(days, "day");
}

/** How long since a moment: `now`, `38 min`, `2 h`, `3 days`. Null when the moment is not known. */
export function since(iso: string | null | undefined, now: number): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const seconds = Math.max(0, (now - at) / 1000);
  if (seconds < 60) return "now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return count(Math.floor(hours / 24), "day");
}

/** A share from 0 to 1 as `86%`. */
export function percent(share: number | null | undefined): string {
  if (share === null || share === undefined || !Number.isFinite(share)) return "not known";
  return `${Math.round(share * 100)}%`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** `2026-12-04` as `Dec 4`. */
export function dayLabel(day: string): string {
  const [, month, date] = day.split("-").map(Number);
  if (!month || !date) return day;
  return `${MONTHS[month - 1]} ${date}`;
}

/** `2026-12-04` as `Fri`. */
export function weekday(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  if (!year || !month || !date) return "";
  return DAYS[new Date(year, month - 1, date, 12).getDay()];
}

/** A moment as `14:05` when it is today, else `Dec 3, 14:05`. */
export function moment(iso: string | null | undefined, now: number): string {
  if (!iso) return "not known";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "not known";
  const two = (n: number): string => String(n).padStart(2, "0");
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`;
  const today = new Date(now);
  const same = at.getFullYear() === today.getFullYear() && at.getMonth() === today.getMonth() && at.getDate() === today.getDate();
  return same ? time : `${MONTHS[at.getMonth()]} ${at.getDate()}, ${time}`;
}

/** The five meanings a colour has on every page. */
export type Tone = "work" | "ask" | "bad" | "done" | "idle";

/**
 * The word and the colour of a line's state. A line that takes nothing new
 * says who made it so: a person paused it, Sensei did, or it stopped itself.
 */
export function lineTone(state: LineState, by: "person" | "sensei" | "itself" | null = null): { tone: Tone; word: string } {
  switch (state) {
    case "flowing":
      return { tone: "work", word: "Working" };
    case "needs_person":
      return { tone: "ask", word: "Needs a person" };
    case "stopped":
      return { tone: "bad", word: by === "person" ? "Paused" : by === "sensei" ? "Paused by Sensei" : by === "itself" ? "Stopped itself" : "Stopped" };
    case "quiet":
      return { tone: "idle", word: "On" };
    case "off":
      return { tone: "idle", word: "Off" };
    case "not_pushed":
      return { tone: "idle", word: "Not turned on yet" };
  }
}

export function lampTone(lamp: Lamp): Tone {
  return lamp === "working" ? "work" : lamp === "asks" ? "ask" : lamp === "stopped" ? "bad" : "idle";
}

/** The colour of an issue's box. */
export function itemTone(state: ItemState): Tone {
  switch (state) {
    case "working":
      return "work";
    case "needs_person":
      return "ask";
    case "out":
      return "done";
    case "failed":
      return "bad";
    case "sent_back":
      return "ask";
    case "waiting_to_start":
    case "cancelled":
      return "idle";
  }
}

/** The word for the state of an issue a line works on. */
export function itemWord(state: ItemState): string {
  switch (state) {
    case "working":
      return "Working";
    case "needs_person":
      return "Waits for a person";
    case "out":
      return "Finished";
    case "failed":
      return "Failed";
    case "sent_back":
      return "Stopped";
    case "waiting_to_start":
      return "Waits to start";
    case "cancelled":
      return "Cancelled";
  }
}

/**
 * The word at the top of an issue's story. An issue of a try says so, and
 * one that ended says what came of it in words a newcomer knows.
 */
export function storyWord(state: ItemState, isTry: boolean, pull: boolean, draft = false): string {
  const word = ((): string => {
    switch (state) {
      case "working":
        return "Working";
      case "needs_person":
        return "Waits for a person";
      case "waiting_to_start":
        return "Waits to start";
      case "out":
        return isTry ? "Worked" : pull ? (draft ? "Draft pull request opened" : "Pull request opened") : "Done";
      case "sent_back":
        return "Stopped";
      case "failed":
        return "Failed";
      case "cancelled":
        return "Cancelled";
    }
  })();
  return isTry ? `A try: ${word.charAt(0).toLowerCase()}${word.slice(1)}` : word;
}

/** How a step of an issue's story is drawn, and the word under it. */
export function stopTone(state: StationRunState): { tone: Tone; word: string | null; reached: boolean } {
  switch (state) {
    case "passed":
      return { tone: "done", word: null, reached: true };
    case "working":
      return { tone: "work", word: "working", reached: true };
    case "waiting_to_start":
      return { tone: "idle", word: "waits to start", reached: true };
    case "asks":
      return { tone: "ask", word: "asks you", reached: true };
    case "sent_back":
      return { tone: "ask", word: "stopped it", reached: true };
    case "failed":
      return { tone: "bad", word: "failed", reached: true };
    case "cancelled":
      return { tone: "idle", word: "cancelled", reached: true };
    case "skipped":
      return { tone: "idle", word: "skipped", reached: false };
    case "ahead":
      return { tone: "idle", word: null, reached: false };
  }
}

/** Text cut to a width in characters, at a word when one is near, with `...` to say it was cut. */
export function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  const head = text.slice(0, Math.max(1, most - 1));
  const space = head.lastIndexOf(" ");
  return `${(space > most * 0.6 ? head.slice(0, space) : head).trimEnd()}...`;
}

/** A path made to fit by leaving out its first folders, never by cutting a name: `.../orders/total.test.ts`. */
export function shortPath(path: string, most: number): string {
  if (path.length <= most) return path;
  const parts = path.split("/");
  while (parts.length > 1) {
    parts.shift();
    const short = `.../${parts.join("/")}`;
    if (short.length <= most) return short;
  }
  return parts.length === 1 && path.includes("/") ? `.../${parts[0]}` : path;
}

/** A usage event's kind in words: `line.turned_on` is `Line turned on`. */
export function eventWords(kind: string): string {
  const words = kind.replace(/[._]/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : kind;
}

/** What a usage event carries, as `page floor, items 3`. */
export function eventData(data: Record<string, number | boolean | string | null>): string {
  return Object.entries(data)
    .map(([key, value]) => `${key.replace(/_/g, " ")} ${value === null ? "none" : value === true ? "yes" : value === false ? "no" : String(value)}`)
    .join(", ");
}

// ------------------------------------------------------------------ who a waiting item waits for

/** `you`, or the word for whoever else it is. */
export function whoWord(waits: Pick<WaitsFor, "name"> | null | undefined): string {
  return waits?.name ?? "you";
}

/** The heading of a waiting item: `Waits for you`, `Waits for Dara Okafor`. */
export function waitsTitle(waits: Pick<WaitsFor, "name"> | null | undefined): string {
  return `Waits for ${whoWord(waits)}`;
}

/** The word under a station that asks: `asks you`, `asks Dara Okafor`. */
export function asksWord(waits: Pick<WaitsFor, "name"> | null | undefined, most = 22): string {
  return `asks ${cut(whoWord(waits), most)}`;
}

/** That a question was handed on, and when: `Dara Okafor was asked, 14:05.` Null when nobody handed it on. */
export function askedLine(waits: WaitsFor | null | undefined, now: number): string | null {
  if (!waits?.sentence) return null;
  return waits.asked_at ? `${waits.sentence}, ${moment(waits.asked_at, now)}.` : `${waits.sentence}.`;
}

/** What Needs you says under its title: how much waits for you, and how much for someone else. */
export function needsSub(total: number, forOthers: number): string {
  const mine = total - forOthers;
  if (forOthers <= 0) return total === 1 ? "One thing waits." : `${total} things wait.`;
  const others = `${forOthers} ${forOthers === 1 ? "waits" : "wait"} for someone else.`;
  if (mine <= 0) return `Nothing waits for you. ${others}`;
  return `${mine === 1 ? "One thing waits" : `${mine} things wait`} for you. ${others}`;
}

/** How many characters of a note are used: `12 of 500`. */
export function noteCount(length: number, most: number): string {
  return `${length} of ${most}`;
}

/**
 * The draft a page shows. The page holds the draft it started, and asks
 * Genba how it is doing while it is at work. What Genba says of it changes
 * on the way (it waits for a computer, it is being stopped), so the page
 * says the newest of that, and takes the draft whole once it is no longer at work.
 */
export function draftNow<T extends { id: string; state: string; sentence: string }>(held: T | null, read: T | null | undefined): T | null {
  if (!held || held.state !== "working" || !read || read.id !== held.id || read.state !== "working") return held;
  return read.sentence === held.sentence ? held : { ...held, sentence: read.sentence };
}

/** What a draft that came to nothing cost, when Sensei said and it was not nothing. Null: nothing is said about cost, as for a draft that never got a computer. */
export function draftCost(draft: { cost_usd: number | null }): number | null {
  return draft.cost_usd !== null && draft.cost_usd > 0 ? draft.cost_usd : null;
}
