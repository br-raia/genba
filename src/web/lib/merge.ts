/**
 * The merge of a pull request as a small path of three stops: a person
 * allows it, its checks pass, GitHub merges it. Each stop has its colour,
 * its picture and its word. None of it draws.
 */
import type { MergeView } from "../../shared/api.js";
import { cut, type Tone } from "./format.js";

export interface PathStop {
  id: "allowed" | "checks" | "merged";
  tone: Tone;
  icon: "check" | "hand" | "clock" | "x" | "q" | "pr";
  word: string;
  /** True for a stop that has not happened yet: drawn as an outline. */
  ahead: boolean;
}

const NAME = 22;

function allowed(merge: MergeView): PathStop {
  const by = merge.by_you ? "Allowed by you" : merge.allowed_by ? `Allowed by ${cut(merge.allowed_by, NAME)}` : "Allowed";
  const stop = (tone: Tone, icon: PathStop["icon"], word: string, ahead = false): PathStop => ({ id: "allowed", tone, icon, word, ahead });
  switch (merge.state) {
    case "waiting":
    case "refused":
      return stop("done", "check", by);
    case "merged":
      // One merged by hand on GitHub was never allowed here.
      return merge.allowed_at ? stop("done", "check", by) : stop("idle", "hand", "Not through Sensei");
    case "lapsed":
      return stop("idle", "clock", "Allowance ended", true);
    case "taken_back":
      return stop("idle", "x", "Allowance taken back", true);
    case "not_known":
      return stop("idle", "q", "Not known", true);
    default:
      return merge.can.allow || merge.for_other !== undefined ? stop("ask", "hand", "Waits for a person", true) : stop("idle", "hand", "Not allowed", true);
  }
}

function checks(merge: MergeView): PathStop {
  const stop = (tone: Tone, icon: PathStop["icon"], word: string, ahead = false): PathStop => ({ id: "checks", tone, icon, word, ahead });
  if (merge.state === "merged") return stop("done", "check", "Checks passed");
  switch (merge.pull.checks) {
    case "passed":
      return stop("done", "check", "Checks pass");
    case "pending":
      return stop("work", "clock", "Checks running");
    case "failing":
    case "failed":
      return stop("bad", "x", "Checks fail");
    case "none":
      return stop("idle", "q", "No checks", true);
    default:
      return stop("idle", "q", "Checks on GitHub", true);
  }
}

function merged(merge: MergeView): PathStop {
  const stop = (tone: Tone, word: string, ahead = false, icon: PathStop["icon"] = "pr"): PathStop => ({ id: "merged", tone, icon, word, ahead });
  if (merge.state === "merged") return stop("done", merge.of === "revert" ? "Taken back" : "Merged");
  if (merge.state === "refused") return stop("bad", "GitHub refused", false, "x");
  if (merge.state === "waiting") return stop("work", "GitHub merges it", true);
  return stop("idle", "Not merged", true);
}

/** The three stops of a merge, in order. */
export function mergePath(merge: MergeView): PathStop[] {
  return [allowed(merge), checks(merge), merged(merge)];
}

/** How long a waiting allowance still holds: `ends in 21 h`. Null when it does not wait, or its end is not known. */
export function endsIn(merge: MergeView, now: number): string | null {
  if (merge.state !== "waiting" || !merge.ends_at) return null;
  const left = Date.parse(merge.ends_at) - now;
  if (Number.isNaN(left)) return null;
  if (left <= 0) return "ends now";
  const minutes = Math.ceil(left / 60_000);
  return minutes < 60 ? `ends in ${minutes} min` : `ends in ${Math.floor(minutes / 60)} h`;
}

/** The tone of a merge as a whole, for its pill and its card. */
export function mergeTone(merge: MergeView): Tone {
  if (merge.state === "merged") return "done";
  if (merge.state === "refused") return "bad";
  if (merge.state === "waiting") return "work";
  return merge.can.allow ? "ask" : "idle";
}
