/**
 * Merging and reverts, as Sensei says them. Everything Genba knows of
 * Sensei's shapes for this is here and in the client: the two keys on a
 * run, what the three routes answer, the codes they refuse with, and what
 * a repository says. When Sensei's side differs in a word, it is changed
 * here. `docs/merging.md` lists the same.
 *
 * A Sensei without merging has neither key on a run. A field may be
 * missing or of another kind on a Sensei that is behind or ahead, so
 * everything is read with care and nothing here throws.
 */
import type { PullRequest, Repo, Run } from "./types.js";

/** The states of an allowance. A word this Genba does not know is kept as it came, and shown as not known. */
export const MERGE_STATES = ["waiting", "merged", "refused", "lapsed", "taken_back"] as const;
export type MergeState = (typeof MERGE_STATES)[number];

export type MergeOf = "change" | "revert";

/** A person as Sensei names them on an allowance or a revert. Never an address. */
export interface Who {
  id: string;
  name: string | null;
}

/** The key `merge` on a run: the latest allowance on its pull request, or on the one that takes it back. */
export interface Merge {
  state: MergeState | (string & {});
  of: MergeOf;
  allowed_by: Who | null;
  allowed_at: string | null;
  /** The head commit the allowance is for. */
  sha: string | null;
  method: string | null;
  merged_at: string | null;
  /** GitHub's words when it refused, or which of the two reasons made it lapse. One line. */
  why: string | null;
}

/** The key `reverted` on a run. */
export interface Reverted {
  /** `proposed`: a pull request that takes the change back is open. `done`: the change is no longer on the default branch. */
  state: "proposed" | "done" | (string & {});
  pull_request: { url: string; number: number | null } | null;
  /** Null when Sensei only saw it. */
  asked_by: Who | null;
  at: string | null;
}

/** What `POST` and `DELETE /v1/runs/{id}/merge` answer. */
export interface MergeAnswer {
  pull_request?: PullRequest | null;
  merge: Merge | null;
}

/** What `POST /v1/runs/{id}/revert` answers. */
export interface RevertAnswer {
  reverted: Reverted | null;
}

/** A run with the two keys, when this Sensei has them. */
export type MergingRun = Run & { merge?: unknown; reverted?: unknown };

/** The events Sensei writes on a run for this. Genba reads none of them: the two keys say the same. */
export const MERGE_EVENTS = ["merge_allowed", "merged", "merge_refused", "merge_lapsed", "merge_taken_back", "revert_proposed", "reverted"] as const;

/** How long an allowance holds, as the contract says it. Only for words on a page: Sensei keeps the time. */
export const ALLOWANCE_HOURS = 24;

/** The longest of GitHub's words Genba keeps. A page shows less, with a way to read the rest. */
export const WHY_MAX = 2000;

const text = (value: unknown, most: number): string | null => {
  if (typeof value !== "string") return null;
  // GitHub's words are other people's text: one line, no control characters, and not without end.
  // eslint-disable-next-line no-control-regex -- control characters are what is taken out
  const clean = value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, most) : null;
};

const moment = (value: unknown): string | null => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? value : null);

function who(value: unknown): Who | null {
  if (typeof value !== "object" || value === null) return null;
  const { id, name } = value as { id?: unknown; name?: unknown };
  if (typeof id !== "string" || !id) return null;
  return { id: id.slice(0, 64), name: text(name, 120) };
}

/** The allowance a run carries. Null: there is none, or what is there cannot be read. */
export function mergeOf(run: MergingRun | null | undefined): Merge | null {
  const raw = run?.merge;
  if (typeof raw !== "object" || raw === null) return null;
  const one = raw as Record<string, unknown>;
  if (typeof one.state !== "string" || !one.state) return null;
  return {
    state: one.state.slice(0, 40),
    of: one.of === "revert" ? "revert" : "change",
    allowed_by: who(one.allowed_by),
    allowed_at: moment(one.allowed_at),
    sha: text(one.sha, 64),
    method: text(one.method, 20),
    merged_at: moment(one.merged_at),
    why: text(one.why, WHY_MAX),
  };
}

/** What a run says of its change being taken back. Null: nothing, or what is there cannot be read. */
export function revertedOf(run: MergingRun | null | undefined): Reverted | null {
  const raw = run?.reverted;
  if (typeof raw !== "object" || raw === null) return null;
  const one = raw as Record<string, unknown>;
  if (typeof one.state !== "string" || !one.state) return null;
  const pull = one.pull_request as { url?: unknown; number?: unknown } | null | undefined;
  const url = typeof pull === "object" && pull !== null && typeof pull.url === "string" && /^https:\/\//.test(pull.url) ? pull.url.slice(0, 300) : null;
  return {
    state: one.state.slice(0, 40),
    pull_request: url ? { url, number: typeof pull?.number === "number" && Number.isInteger(pull.number) ? pull.number : null } : null,
    asked_by: who(one.asked_by),
    at: moment(one.at),
  };
}

/** Which of the two reasons made an allowance lapse, as a code: the 24 hours, or a new commit. `other` when the words say neither. */
export function lapsedBy(why: string | null | undefined): "time" | "head" | "other" {
  if (!why) return "other";
  if (/\b(hours?|expired|time)\b/i.test(why)) return "time";
  if (/\b(commit|head|pushed|moved)\b/i.test(why)) return "head";
  return "other";
}

/** Whether this Sensei can merge: told by the key `merge` being on a run. Null when there is no run to tell by. */
export function mergeFrom(runs: Run[]): boolean | null {
  if (runs.length === 0) return null;
  return runs.some((run) => "merge" in run);
}

/** A repository as `GET /v1/repos` says it, with what the contract adds. */
export type MergingRepo = Repo & { can?: { merge?: unknown } | null; merge_why?: unknown };

/** Whether merging is switched on for a repository. Null: this Sensei does not say. */
export function repoCanMerge(repo: MergingRepo | null | undefined): { can: boolean | null; why: string | null } {
  const can = repo?.can?.merge;
  return { can: typeof can === "boolean" ? can : null, why: text(repo?.merge_why, 300) };
}

/**
 * Every code the three routes refuse with, each with a sentence a person
 * can act on. Sensei sends a sentence too. Genba says its own, so the same
 * refusal reads the same wherever it shows.
 */
export const MERGE_REFUSALS: Record<string, string> = {
  key_cannot_merge: "Sensei takes a merge only from a key a person made for themselves, and this key is not one. Sign in to Sensei as yourself, then try again.",
  role_cannot_merge: "Your role on Sensei cannot allow a merge. An admin or a developer can.",
  repository_does_not_allow_merging: "No admin has allowed merging into this repository. An admin allows it in Sensei, under Runs, Connections.",
  no_pull_request: "This item has no pull request to merge.",
  not_open: "The pull request is not open any more. It was merged or closed on GitHub.",
  conflicts: "The pull request has conflicts with its base branch. Resolve them on GitHub, then allow the merge again.",
  connection_cannot_merge: "Sensei is not connected to this repository in a way it can merge through. Connect it with Sensei's GitHub App, under Runs, Connections.",
  branch_has_no_rules: "The base branch has no required checks on GitHub, so nothing would hold a merge back. Add a rule with required checks to the branch on GitHub, then allow the merge again.",
  auto_merge_is_off: "The repository does not allow auto-merge on GitHub. Turn on \"Allow auto-merge\" in its settings on GitHub, then allow the merge again.",
  github_did_not_answer: "GitHub did not answer Sensei, so nothing was allowed. Try again in a moment.",
  not_waiting: "This merge is not waiting any more, so there is nothing to take back.",
  not_merged: "This change is not merged, so there is nothing to take back.",
  already_reverted: "This change was taken back already.",
};

/** The codes after which what Genba holds of the item is old, and is read again. */
export const MERGE_STALE: ReadonlySet<string> = new Set(["not_open", "not_waiting", "not_merged", "already_reverted", "no_pull_request", "conflicts"]);
