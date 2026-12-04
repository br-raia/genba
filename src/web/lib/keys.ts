/**
 * What the keys do. Each function takes a key press as plain data and says
 * what should happen, so it can be tested without a page.
 */

/** A key press, as much of it as Genba looks at. */
export interface Press {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  /** True when the press was in a field a person types in. */
  typing?: boolean;
}

/** What is under the cursor when a key is pressed, as much of it as matters. */
export interface Target {
  tagName?: string;
  isContentEditable?: boolean;
  type?: string;
}

const TEXT_INPUTS = new Set(["text", "search", "password", "number", "email", "url", "tel", ""]);

/** True when a key press there is a person typing, so a single letter must not act. */
export function isTyping(target: Target | null | undefined): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? "").toLowerCase();
  if (tag === "textarea" || tag === "select") return true;
  return tag === "input" && TEXT_INPUTS.has((target.type ?? "").toLowerCase());
}

/** Cmd+K on a Mac, Ctrl+K elsewhere. It works while typing too. */
export function opensPalette(press: Press): boolean {
  return press.key.toLowerCase() === "k" && (press.metaKey === true || press.ctrlKey === true) && !press.altKey && !press.shiftKey;
}

const plain = (press: Press): boolean => !press.metaKey && !press.ctrlKey && !press.altKey && !press.typing;

export type Decision = "approve" | "correct" | "reject";

export type NeedsYouAct = { do: "move"; to: number } | { do: "answer"; decision: Decision } | { do: "open" } | null;

/**
 * Needs you: `J` and `K` (and the arrows) move through the list, `A`, `C`
 * and `R` answer the one that is open, Enter opens its journey.
 * `choices` are the keys the open question takes; an open line has none.
 */
export function needsYouKey(press: Press, list: { count: number; at: number; choices: readonly string[]; busy?: boolean }): NeedsYouAct {
  if (!plain(press) || list.count === 0) return null;
  const key = press.key.length === 1 ? press.key.toLowerCase() : press.key;
  if (key === "j" || key === "ArrowDown") return list.at < list.count - 1 ? { do: "move", to: list.at + 1 } : null;
  if (key === "k" || key === "ArrowUp") return list.at > 0 ? { do: "move", to: list.at - 1 } : null;
  if (key === "Enter") return { do: "open" };
  if (list.busy) return null;
  const decisions: Record<string, Decision> = { a: "approve", c: "correct", r: "reject" };
  const decision = decisions[key];
  if (!decision || !list.choices.includes(key.toUpperCase())) return null;
  return { do: "answer", decision };
}

export type ListAct = { do: "move"; to: number } | { do: "pick" } | { do: "close" } | null;

/** A list under a search field: the arrows move, Enter picks, Escape closes. It wraps around. */
export function listKey(press: Press, list: { count: number; at: number }): ListAct {
  if (press.key === "Escape") return { do: "close" };
  if (press.metaKey || press.ctrlKey || press.altKey) return null;
  if (list.count === 0) return null;
  if (press.key === "ArrowDown") return { do: "move", to: (list.at + 1) % list.count };
  if (press.key === "ArrowUp") return { do: "move", to: (list.at - 1 + list.count) % list.count };
  if (press.key === "Enter") return { do: "pick" };
  return null;
}

/** The keys that close a dialog. */
export function closesDialog(press: Press): boolean {
  return press.key === "Escape";
}

/** How the palette's key is written on this machine. */
export function paletteKeyName(platform: string): string {
  return /mac|iphone|ipad/i.test(platform) ? "⌘K" : "Ctrl K";
}
