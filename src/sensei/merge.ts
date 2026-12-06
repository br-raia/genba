/**
 * Merging and reverts, as Sensei says them. Everything Genba knows of
 * Sensei's shapes for this is here and in the client: the two keys on a
 * run, what the four routes answer, the codes they refuse with, and what
 * a repository says. When Sensei's side differs in a word, it is changed
 * here. `docs/merging.md` lists the same.
 *
 * Lined up with Sensei as built (its `merging.py` and `merging_api.py`),
 * and with the two changes agreed after it: `because`, and the word
 * "revert".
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

/**
 * Why an allowance lapsed or was refused, as Sensei's code. Set when the
 * state is `lapsed` or `refused`. Genba never reads the words of `why` to
 * know which: a Sensei that sends no code gets one plain sentence.
 */
export const MERGE_BECAUSE = ["expired", "head_moved", "sensei_pushed", "closed", "base_changed", "repository", "person", "github"] as const;
export type MergeBecause = (typeof MERGE_BECAUSE)[number];

/** A person as Sensei names them on an allowance or a revert. Never an address. */
export interface Who {
  id: string;
  name: string | null;
}

/** The key `merge` on a run: the latest allowance on its pull request, or on the one that reverts it. */
export interface Merge {
  state: MergeState | (string & {});
  of: MergeOf;
  allowed_by: Who | null;
  allowed_at: string | null;
  /** The head commit the allowance is for. */
  sha: string | null;
  method: string | null;
  merged_at: string | null;
  /** Words for a person: GitHub's when it refused, Sensei's when it lapsed. One line. Never read to decide anything. */
  why: string | null;
  /** Why it lapsed or was refused, as a code. Null: it did neither, this Sensei sends none, or it is a word this Genba does not know. */
  because: MergeBecause | null;
}

/** The key `reverted` on a run. */
export interface Reverted {
  /** `proposed`: a pull request that reverts the change is open. `done`: the change is no longer on the default branch. */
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

/** The ways GitHub merges. Genba sends none while the repository allows `squash`, which is what Sensei then uses. */
export const MERGE_METHODS = ["squash", "merge", "rebase"] as const;
export type MergeMethod = (typeof MERGE_METHODS)[number];
/** What Sensei uses when no method is sent. */
export const METHOD_BY_DEFAULT: MergeMethod = "squash";

/**
 * The key `now` of `GET /v1/runs/{id}/merge`: what allowing the merge
 * would allow at this moment, as GitHub has the pull request. When it
 * cannot be allowed, that route answers the refusal `POST` would give
 * instead, and there is no `now`.
 */
export interface MergeNow {
  of: MergeOf;
  number: number | null;
  url: string | null;
  title: string | null;
  /** The branch it merges into. */
  base: string | null;
  /** The head commit: the one an allowance would be for. */
  sha: string;
  draft: boolean;
  /** The ways the repository lets a pull request be merged. */
  methods: MergeMethod[];
}

/** What `GET /v1/runs/{id}/merge` answers. Nothing is written by it. */
export interface MergeLook {
  pull_request?: PullRequest | null;
  merge: Merge | null;
  now: MergeNow | null;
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
    because: (MERGE_BECAUSE as readonly unknown[]).includes(one.because) ? (one.because as MergeBecause) : null,
  };
}

/** A commit as Sensei takes one in `sha`: 40 letters of hex, or 64. */
export const isSha = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{40}([0-9a-f]{24})?$/i.test(value);

/** What `GET /v1/runs/{id}/merge` says of this moment. Null: there is no `now`, or it names no commit that can be read. */
export function nowOf(answer: { now?: unknown } | null | undefined): MergeNow | null {
  const raw = answer?.now;
  if (typeof raw !== "object" || raw === null) return null;
  const one = raw as Record<string, unknown>;
  if (!isSha(one.sha)) return null;
  const methods = Array.isArray(one.methods) ? MERGE_METHODS.filter((method) => (one.methods as unknown[]).includes(method)) : [];
  return {
    of: one.of === "revert" ? "revert" : "change",
    number: typeof one.number === "number" && Number.isInteger(one.number) ? one.number : null,
    url: typeof one.url === "string" && /^https:\/\//.test(one.url) ? one.url.slice(0, 300) : null,
    title: text(one.title, 200),
    base: text(one.base, 200),
    sha: one.sha.toLowerCase(),
    draft: one.draft === true,
    // A Sensei that names none allows all three, as Sensei itself reads a GitHub that does not say.
    methods: methods.length > 0 ? methods : [...MERGE_METHODS],
  };
}

/**
 * The method Genba sends with an allowance. None while the repository
 * allows a squash, which is what Sensei then uses. Where it does not, the
 * first it allows of a merge commit and a rebase, so the allowance is not
 * refused for the method alone.
 */
export function methodFor(methods: readonly MergeMethod[] | null | undefined): MergeMethod | null {
  if (!methods || methods.length === 0 || methods.includes(METHOD_BY_DEFAULT)) return null;
  return methods.includes("merge") ? "merge" : methods.includes("rebase") ? "rebase" : null;
}

/** What a run says of its change being reverted. Null: nothing, or what is there cannot be read. */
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

/** Whether this Sensei can merge: told by the key `merge` being on a run. Null when there is no run to tell by. */
export function mergeFrom(runs: Run[]): boolean | null {
  if (runs.length === 0) return null;
  return runs.some((run) => "merge" in run);
}

/** A repository as `GET /v1/repos` says it, with what the contract adds. `can` holds `merge` and nothing else. */
export type MergingRepo = Repo & { can?: { merge?: unknown } | null; merge_why?: unknown };

/** Whether merging is switched on for a repository. Null: this Sensei does not say. */
export function repoCanMerge(repo: MergingRepo | null | undefined): { can: boolean | null; why: string | null } {
  const can = repo?.can?.merge;
  return { can: typeof can === "boolean" ? can : null, why: text(repo?.merge_why, 300) };
}

/** What was asked of Sensei when it refused: the same code can mean another thing to do. */
export type MergeAsk = "look" | "allow" | "take_back" | "revert";

/**
 * Every code the four routes refuse with, each with a sentence a person
 * can act on. Sensei sends a sentence too. Genba says its own, so the same
 * refusal reads the same wherever it shows.
 */
export const MERGE_REFUSALS: Record<string, string> = {
  key_cannot_merge: "Sensei takes a merge only from a key a person made for themselves, and this key is not one. Sign in to Sensei as yourself, then try again.",
  role_cannot_merge: "Your role on Sensei cannot allow a merge, or you are no longer on the account. An admin or a developer can.",
  repository_does_not_allow_merging: "No admin has allowed merging into this repository. An admin allows it in Sensei, under Runs, Connections.",
  no_pull_request: "This issue has no pull request to merge.",
  not_open: "The pull request is not open any more. It was merged or closed on GitHub.",
  conflicts: "The pull request has conflicts with its base branch. Resolve them on GitHub, then allow the merge again.",
  connection_cannot_merge:
    "Sensei cannot merge through its connection to this repository: it is connected with a token or a runner, the GitHub App was removed, or the repository is no longer connected. Connect it with Sensei's GitHub App, under Runs, Connections.",
  branch_has_no_rules: "The base branch has no required checks on GitHub, so nothing would hold a merge back. Add a rule with required checks to the branch on GitHub, then allow the merge again.",
  merge_queue: "The base branch has a merge queue on GitHub, and Sensei does not merge into a queue. Add the pull request to the queue on GitHub.",
  auto_merge_is_off: "The repository does not allow auto-merge on GitHub. Turn on \"Allow auto-merge\" in its settings on GitHub, then allow the merge again.",
  head_moved: "The pull request got a new commit since you looked at it, so nothing was allowed. Look at the new commit, then allow the merge.",
  invalid_sha: "Sensei could not read the commit Genba sent, so nothing was allowed. Look at the issue's page again, then allow the merge.",
  github_did_not_answer: "GitHub did not answer Sensei, so nothing was allowed. Try again in a moment.",
  merging_unavailable: "Merging is not ready on this Sensei yet, so nothing was done. Try again in a moment.",
  role_not_read: "Sensei could not read who your key belongs to, so nothing was done. Try again in a moment.",
  not_waiting: "This merge is not waiting any more, so there is nothing to take back.",
  not_merged: "This change is not merged, so there is nothing to revert.",
  already_reverted: "This change was reverted already.",
  revert_refused: "GitHub would not open the pull request that reverts this change. Revert it on GitHub instead.",
};

/** Where the same code asks for something else: by what was asked. */
const REFUSALS_FOR: Record<MergeAsk, Record<string, string>> = {
  look: {
    github_did_not_answer: "GitHub did not answer Sensei, so Genba could not read the pull request. Try again in a moment.",
    merging_unavailable: "Merging is not ready on this Sensei yet, so Genba could not read the pull request. Try again in a moment.",
    role_not_read: "Sensei could not read who your key belongs to, so Genba could not read the pull request. Try again in a moment.",
    conflicts: "The pull request has conflicts with its base branch. Resolve them on GitHub, then allow the merge.",
    branch_has_no_rules: "The base branch has no required checks on GitHub, so nothing would hold a merge back. Add a rule with required checks to the branch on GitHub, then allow the merge.",
    auto_merge_is_off: "The repository does not allow auto-merge on GitHub. Turn on \"Allow auto-merge\" in its settings on GitHub, then allow the merge.",
  },
  allow: {},
  take_back: {
    github_did_not_answer: "GitHub did not answer Sensei, so the allowance still waits. Try again in a moment.",
    role_cannot_merge: "Your role on Sensei cannot take an allowance back, or you are no longer on the account. An admin or a developer can.",
  },
  revert: {
    github_did_not_answer: "GitHub did not answer Sensei, so Genba does not know whether the pull request that reverts the change was opened. If it was, it shows here within a few minutes.",
    role_cannot_merge: "Your role on Sensei cannot revert a change, or you are no longer on the account. An admin or a developer can.",
    key_cannot_merge: "Sensei takes a revert only from a key a person made for themselves, and this key is not one. Sign in to Sensei as yourself, then try again.",
  },
};

/** For the pull request that reverts a change: what the same code means there. */
const REFUSALS_OF_REVERT: Record<string, string> = {
  no_pull_request: "No pull request that reverts this change is open any more. Revert the change again from its issue's page.",
  not_open: "The pull request that reverts this change is not open any more. It was merged or closed on GitHub.",
};

/** The sentence for a code Sensei refused with, for what was asked. Undefined for a code that is not one of merging's. */
export function refusalWords(code: string, ask: MergeAsk, of: MergeOf = "change"): string | undefined {
  if (!(code in MERGE_REFUSALS)) return undefined;
  return REFUSALS_FOR[ask][code] ?? (of === "revert" ? REFUSALS_OF_REVERT[code] : undefined) ?? MERGE_REFUSALS[code];
}

/** The codes after which what Genba holds of the item is old, and is read again. */
export const MERGE_STALE: ReadonlySet<string> = new Set(["not_open", "not_waiting", "not_merged", "already_reverted", "no_pull_request", "conflicts", "head_moved"]);
