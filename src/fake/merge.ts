/**
 * The fake Sensei's merging: the two keys on a run, the four routes, the
 * switch on a repository, and what GitHub does meanwhile, all on the
 * fake's clock. It follows Sensei as built (the last section of the
 * contract, and Sensei's own `merging.py`) and the shapes in
 * `src/sensei/merge.ts`. When Sensei's side differs in a word, this and
 * that are the two places to change.
 *
 * Nothing merges by itself here either: a person allows, and the made-up
 * GitHub merges once the branch's rules are met. When they are met
 * already, it merges at once, as Sensei does.
 */
import { MERGE_METHODS, type Merge, type MergeBecause, type MergeMethod, type MergeNow, type MergeOf, type Reverted, type Who } from "../sensei/merge.js";
import type { PullRequest, Repo } from "../sensei/types.js";
import { WRITER_ROLES } from "./oauth.js";
import { publicName, Refused, type Runs } from "./runs.js";
import { fullSha, type Kept, type Pull, type World } from "./world.js";

export { fullSha };

const SECOND = 1000;
const HOUR = 3600 * SECOND;

/** An allowance ends after this long. */
export const ALLOWANCE_FOR_MS = 24 * HOUR;
/** How long GitHub's auto-merge takes once the checks of a waiting pull request pass. */
export const MERGES_AFTER_MS = 20 * SECOND;
/** How long the checks of a pull request that reverts a change run. */
export const REVERT_CHECKS_MS = 60 * SECOND;
/** GitHub's words are kept this long, as Sensei cuts them. */
export const WHY_KEPT = 300;

/** Sensei's own words for each way an allowance ends. Genba never reads them to know which: `because` says. */
export const WHY: Record<Exclude<MergeBecause, "github" | "person" | "base_changed" | "head_moved">, string> = {
  expired: "24 hours went by before the branch's rules were met. Allow the merge again.",
  sensei_pushed: "Sensei pushed a new commit to the pull request's branch. Allow the merge again for the new commit.",
  closed: "The pull request was closed before GitHub merged it.",
  repository: "An admin switched merging off for this repository.",
};
export const WHY_DISCONNECTED = "The repository was disconnected from Sensei.";
export const WHY_AUTO_MERGE_OFF =
  "GitHub turned auto-merge off on this pull request: a person did on GitHub, or GitHub would not merge it as it is. Allow the merge again when it is ready.";

const NO_MERGING = "An admin has not allowed merging into this repository. An admin allows it on Sensei's dashboard, under Runs, Connections.";
const NOT_ANSWERED = "GitHub did not answer, so nothing was allowed. Try again in a moment.";

const short = (sha: string | null | undefined): string => String(sha ?? "").slice(0, 7);

/** Other people's words as Sensei keeps them: one line, cut. */
function oneLine(words: string, most = WHY_KEPT): string {
  // eslint-disable-next-line no-control-regex -- control characters are what is taken out
  const line = words.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return line.length <= most ? line : `${line.slice(0, most - 1).trimEnd()}…`;
}

/** What a repository's merging depends on: the switch on Sensei, and what the repository is like on GitHub. */
export interface RepoMerging {
  /** An admin switched merging on, on Sensei's dashboard. */
  on: boolean;
  /** The base branch has required checks on GitHub. */
  rules: boolean;
  /** The repository allows auto-merge on GitHub. */
  auto_merge: boolean;
  /** The base branch has a merge queue. */
  queue: boolean;
  /** The ways the repository lets a pull request be merged. */
  methods: MergeMethod[];
  /** GitHub refuses every merge with these words, for a reason that has no code. Null: it does not. */
  refuses: string | null;
  /** GitHub will not open a pull request that reverts one, with these words. Null: it will. */
  no_revert: string | null;
}

type OnGitHub = Partial<Pick<RepoMerging, "rules" | "auto_merge" | "queue" | "methods" | "refuses" | "no_revert">>;

export class Merging {
  /** True: GitHub does not answer Sensei. */
  githubDown = false;
  /** True: merging is not ready on the service yet. Every route answers 503 `merging_unavailable`. */
  unready = false;
  /** True: who a key belongs to cannot be read. Every route answers 503 `role_not_read`. */
  roleUnread = false;
  /** Set: every allowance that lapses or is refused says these words, whatever its cause. For a test of what Genba reads. */
  whyAs: string | null = null;
  readonly #repos = new Map<string, RepoMerging>();

  constructor(
    private readonly world: World,
    private readonly runs: Runs,
  ) {
    world.onPull = (pull, how) => this.#moved(pull, how);
    world.onRead = (pull) => this.#settle(pull);
  }

  // ---------------------------------------------------------------- setting a scene

  #settings(where: string): RepoMerging {
    const key = where.toLowerCase();
    let found = this.#repos.get(key);
    if (!found) this.#repos.set(key, (found = { on: false, rules: true, auto_merge: true, queue: false, methods: [...MERGE_METHODS], refuses: null, no_revert: null }));
    return found;
  }

  /** An admin switches merging on or off for a repository, as on Sensei's dashboard under Runs, Connections. Off ends what waits there. */
  switch(where: string, on = true): void {
    this.#settings(where).on = on;
    if (!on) this.#settleAll(where);
  }

  /** What the repository is like on GitHub: its branch's rules, its queue, the ways it merges, and whether it refuses. */
  github(where: string, change: OnGitHub): void {
    Object.assign(this.#settings(where), change);
  }

  /** A person disconnects a repository from Sensei. What waits there ends. */
  disconnect(where: string): void {
    const at = this.world.repos.findIndex((one) => one.url.toLowerCase() === `https://github.com/${where}`.toLowerCase());
    if (at >= 0) this.world.repos.splice(at, 1);
    this.#settleAll(where);
  }

  /** A repository as `GET /v1/repos` answers it: `can` holds `merge` and nothing else. */
  repo(repo: Repo): Repo {
    if (!this.world.parts.merge) return repo;
    const where = repo.url.replace("https://github.com/", "");
    const connected = repo.connection === "github_app";
    const on = this.#settings(where).on;
    const why = !connected
      ? "This repository is connected with a token, which Sensei does not merge with. Connect it through Sensei's GitHub App under Runs, Connections."
      : !on
        ? NO_MERGING
        : null;
    return { ...repo, can: { merge: why === null }, merge_why: why };
  }

  #public(pull: Pull): PullRequest {
    return { url: pull.url, number: pull.number, state: pull.state, checks: pull.checks, merged_at: pull.merged_at, closed_at: pull.closed_at, read_at: this.world.clock.iso() };
  }

  /** An allowance as a route answers it. A Sensei from before `because` sends no such key. */
  #said(merge: Merge): Merge {
    return this.world.sayMerge(merge) as unknown as Merge;
  }

  // ---------------------------------------------------------------- who asks

  /** The person a call is from. A key no person made allows nothing, and neither does a role that changes nothing. */
  #person(): Who {
    const { world } = this;
    if (this.roleUnread) throw new Refused(503, "role_not_read", "Who this key belongs to could not be read just now. Try again in a moment.");
    const id = world.acting ?? world.keyMaker;
    const person = id ? world.people.find((one) => one.id === id) : undefined;
    if (!person) throw new Refused(403, "key_cannot_merge", "This key cannot allow a merge: it was made for a run, or no person made it.");
    if (person.removed) throw new Refused(403, "role_cannot_merge", "The person who made this key is no longer on the account, so it cannot allow a merge.");
    if (!WRITER_ROLES.includes(person.role)) throw new Refused(403, "role_cannot_merge", "Only an admin or a developer of the account allows a merge.");
    return { id: person.id, name: publicName(person.name) };
  }

  #ready(): void {
    if (this.unready) throw new Refused(503, "merging_unavailable", "Merging is not ready on this service yet. Try again in a moment.");
  }

  /** The run named, and the run with no parent it is a step of. */
  #item(id: string): Kept {
    let kept = this.runs.get(id);
    while (kept.run.parent_run_id) kept = this.runs.get(kept.run.parent_run_id);
    return kept;
  }

  #where(kept: Kept): string {
    const steps = kept.definition.steps ?? [];
    const own = kept.definition.repo ?? steps.map((step) => this.world.definition(step.agent)?.repo).find((repo) => repo);
    return (own ?? "").replace("https://github.com/", "");
  }

  #connection(where: string): Repo | undefined {
    return this.world.repos.find((one) => one.url.toLowerCase() === `https://github.com/${where}`.toLowerCase());
  }

  /** The run's pull request and its repository, when a merge into it can be allowed at all. In Sensei's order. */
  #target(kept: Kept, none: "no_pull_request" | "not_merged"): { own: Pull; where: string } {
    const own = kept.pull ? this.world.pulls.get(kept.pull) : undefined;
    if (!own) throw new Refused(409, none, "This run led to no pull request.");
    const where = this.#where(kept);
    const repo = this.#connection(where);
    if (!repo) throw new Refused(409, "connection_cannot_merge", "The run's repository is no longer connected. Connect it through Sensei's GitHub App under Runs, Connections.");
    if (repo.connection !== "github_app") {
      throw new Refused(409, "connection_cannot_merge", "This repository is connected with a token, which Sensei does not merge with. Connect it through Sensei's GitHub App under Runs, Connections.");
    }
    if (!this.#settings(where).on) throw new Refused(403, "repository_does_not_allow_merging", NO_MERGING);
    return { own, where };
  }

  /** What a merge would be allowed on, as GitHub has it now. Else the refusal. */
  #readyFor(kept: Kept, of: MergeOf): { own: Pull; pull: Pull; settings: RepoMerging } {
    const { world } = this;
    const { own, where } = this.#target(kept, "no_pull_request");
    let pull = own;
    if (of === "revert") {
      if (own.reverted?.state === "done") throw new Refused(409, "not_open", "The change was already reverted.");
      const other = own.reverted?.state === "proposed" && own.reverted.pull_request ? world.pulls.get(own.reverted.pull_request.url) : undefined;
      if (!other) throw new Refused(409, "no_pull_request", "No pull request reverts this change yet. Ask for one first.");
      pull = other;
    }
    if (this.githubDown) throw new Refused(502, "github_did_not_answer", NOT_ANSWERED);
    if (pull.state === "missing") throw new Refused(409, "no_pull_request", `GitHub has no pull request #${pull.number} in this repository that Sensei's App can see.`);
    if (pull.state === "merged") throw new Refused(409, "not_open", "The pull request is already merged.");
    if (pull.state !== "open") throw new Refused(409, "not_open", "The pull request is closed.");
    if (pull.conflicts) throw new Refused(409, "conflicts", `The pull request has conflicts with ${pull.base}. Resolve them, then allow the merge.`);
    const settings = this.#settings(where);
    if (settings.queue) throw new Refused(409, "merge_queue", `${pull.base} has a merge queue. A queue writes its own commits, so Sensei does not merge into it. Add the pull request to the queue on GitHub.`);
    if (!settings.rules) throw new Refused(409, "branch_has_no_rules", `${pull.base} requires no checks on GitHub, so nothing would hold a merge back. Add a rule that requires checks to the branch, then allow the merge.`);
    return { own, pull, settings };
  }

  // ---------------------------------------------------------------- the four routes

  /** `GET /v1/runs/{id}/merge?of=`: what allowing now would allow. It writes nothing. */
  look(id: string, of: unknown): { pull_request: PullRequest; merge: Merge | null; now: MergeNow } {
    this.#person();
    if (of !== undefined && of !== null && of !== "change" && of !== "revert") throw new Refused(400, "invalid_of", "of is one of change, revert.");
    const kind: MergeOf = of === "revert" ? "revert" : "change";
    const kept = this.#item(id);
    this.#ready();
    const { own, pull, settings } = this.#readyFor(kept, kind);
    return {
      pull_request: this.#public(own),
      merge: own.allowance ? this.#said(own.allowance) : null,
      now: { of: kind, number: pull.number, url: pull.url, title: pull.title ?? null, base: pull.base, sha: pull.head, draft: pull.draft, methods: [...settings.methods] },
    };
  }

  /** `POST /v1/runs/{id}/merge`. Answers the status with the body. */
  allow(id: string, body: Record<string, unknown>): { status: number; body: { pull_request: PullRequest; merge: Merge } } {
    const { world } = this;
    const who = this.#person();
    const method = body.method ?? "squash";
    const of = body.of ?? "change";
    if (typeof method !== "string" || !(MERGE_METHODS as readonly string[]).includes(method)) throw new Refused(400, "invalid_method", "method is one of squash, merge, rebase.");
    if (of !== "change" && of !== "revert") throw new Refused(400, "invalid_of", "of is one of change, revert.");
    const seen = body.sha;
    if (seen !== undefined && seen !== null && !(typeof seen === "string" && /^[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$/.test(seen))) {
      throw new Refused(400, "invalid_sha", "sha is the commit the pull request was at when it was looked at.");
    }
    const kept = this.#item(id);
    this.#ready();
    const { own, pull, settings } = this.#readyFor(kept, of);
    if (typeof seen === "string" && seen.toLowerCase() !== pull.head.toLowerCase()) {
      throw new Refused(409, "head_moved", `The pull request moved to ${short(pull.head)} since you looked at it. Look at it again, then allow the merge.`);
    }

    const before = own.allowance;
    if (before && before.state === "waiting" && before.of === of && before.sha === pull.head) {
      // Asking twice is safe: the same head is allowed already, by whoever asked first.
      return { status: 200, body: { pull_request: this.#public(pull), merge: this.#said(before) } };
    }
    if (!settings.auto_merge) throw new Refused(409, "auto_merge_is_off", "Auto-merge is off for this repository on GitHub. Turn on \"Allow auto-merge\" in the repository's settings, then allow the merge.");

    const merge: Merge = { state: "waiting", of, allowed_by: who, allowed_at: world.clock.iso(), sha: pull.head, method, merged_at: null, why: null, because: null };
    own.allowance = merge;
    const wasDraft = pull.draft;
    // A draft is marked ready when its merge is allowed, and stays ready when the allowance is taken back.
    pull.draft = false;
    world.emit(kept.run.id, "merge_allowed", { number: pull.number, of, sha: pull.head, method, by: who });

    if (settings.refuses !== null || !settings.methods.includes(method as MergeMethod)) {
      // GitHub would not, for a reason that has no code: the allowance ends as refused, with GitHub's words.
      const words = settings.refuses ?? `${method.charAt(0).toUpperCase()}${method.slice(1)} merges are not allowed on this repository.`;
      pull.draft = wasDraft;
      this.#end(kept, own, pull, "refused", "github", words);
      return { status: 202, body: { pull_request: this.#public(pull), merge: this.#said(merge) } };
    }
    if (pull.checks === "passed") {
      // The branch's rules are met already. GitHub refuses auto-merge then, so Sensei asks for the merge now, at the allowed commit.
      const stale = this.#public(pull);
      this.#merge(pull, merge);
      // Sensei's answer carries the pull request as it last read it: still open. The allowance says merged.
      return { status: 202, body: { pull_request: stale, merge: this.#said(merge) } };
    }
    world.clock.later(ALLOWANCE_FOR_MS, () => {
      if (own.allowance === merge && merge.state === "waiting") this.#end(kept, own, pull, "lapsed", "expired", WHY.expired);
    });
    return { status: 202, body: { pull_request: this.#public(pull), merge: this.#said(merge) } };
  }

  /** `DELETE /v1/runs/{id}/merge`. */
  takeBack(id: string): { pull_request: PullRequest; merge: Merge } {
    const who = this.#person();
    const kept = this.#item(id);
    this.#ready();
    const own = kept.pull ? this.world.pulls.get(kept.pull) : undefined;
    const merge = own?.allowance;
    if (!own || !merge || merge.state !== "waiting") {
      const what = merge?.state === "merged" ? " GitHub merged it a moment ago." : merge?.state === "lapsed" ? " It lapsed a moment ago." : "";
      throw new Refused(409, "not_waiting", merge ? `The allowance is no longer waiting.${what}` : "No allowance of this run's pull request is waiting.");
    }
    if (this.githubDown) throw new Refused(502, "github_did_not_answer", "GitHub did not answer, so the allowance still waits. Try again in a moment.");
    merge.state = "taken_back";
    merge.why = `${who.name ?? "A person"} took the allowance back.`;
    const pull = this.#target2(own, merge);
    this.world.emit(kept.run.id, "merge_taken_back", { number: pull.number, of: merge.of, by: who });
    return { pull_request: this.#public(pull), merge: this.#said(merge) };
  }

  /** `POST /v1/runs/{id}/revert`. Answers the status with the body. */
  revert(id: string): { status: number; body: { reverted: Reverted } } {
    const who = this.#person();
    const kept = this.#item(id);
    this.#ready();
    const { own, where } = this.#target(kept, "not_merged");
    if (own.reverted?.state === "done") throw new Refused(409, "already_reverted", "The change was already reverted.");
    if (own.reverted?.state === "proposed") return { status: 200, body: { reverted: { ...own.reverted } } };
    if (this.githubDown) {
      throw new Refused(502, "github_did_not_answer", "GitHub did not answer, so it is not known whether the pull request was opened. If it was, it shows here within a few minutes.");
    }
    if (own.state !== "merged") throw new Refused(409, "not_merged", "The run's pull request is not merged, so there is nothing to revert.");
    const no = this.#settings(where).no_revert;
    if (no !== null) throw new Refused(409, "revert_refused", `GitHub would not open the pull request that reverts it: ${oneLine(no)}`);
    const reverted = this.#propose(kept, own, who);
    return { status: 202, body: { reverted: { ...reverted } } };
  }

  // ---------------------------------------------------------------- what GitHub does meanwhile

  /** The pull request an allowance is on: the run's own, or the one that reverts it. */
  #target2(own: Pull, merge: Merge): Pull {
    const other = merge.of === "revert" && own.reverted?.pull_request ? this.world.pulls.get(own.reverted.pull_request.url) : undefined;
    return other ?? own;
  }

  /** Opens the pull request that reverts a merged change. Its checks run for a minute. */
  #propose(kept: Kept, own: Pull, who: Who | null): Reverted {
    const { world } = this;
    const number = world.nextPull(own.where);
    const pull: Pull = {
      url: `https://github.com/${own.where}/pull/${number}`,
      number,
      state: "open",
      checks: "pending",
      merged_at: null,
      closed_at: null,
      where: own.where,
      branch: `revert-${own.number}-${own.branch.replace(/\//g, "-")}`,
      draft: false,
      closes: null,
      seen: null,
      read_at: null,
      head: fullSha(`revert of ${own.url} as ${number}`),
      base: own.base,
      title: `Revert "${own.title ?? `#${own.number}`}"`,
      allowance: null,
      reverted: null,
      reverts: own.url,
      conflicts: false,
      message: null,
    };
    world.pulls.set(pull.url, pull);
    world.clock.later(REVERT_CHECKS_MS, () => {
      if (pull.state === "open" && pull.checks === "pending") this.runs.movePull(pull.url, "passed");
    });
    const reverted: Reverted = { state: "proposed", pull_request: { url: pull.url, number }, asked_by: who, at: world.clock.iso() };
    own.reverted = reverted;
    world.emit(kept.run.id, "revert_proposed", { number, ...(who ? { by: who } : {}) });
    return reverted;
  }

  /** GitHub merges at the allowed commit. With a rebase there is no merge commit, so no name is written. */
  #merge(pull: Pull, merge: Merge): void {
    pull.message = merge.method === "rebase" ? null : `Allowed by ${merge.allowed_by?.name ?? "a person"} through Sensei`;
    this.runs.movePull(pull.url, "merged");
  }

  /** Merges a waiting allowance a moment after the checks pass, as GitHub's auto-merge does. */
  #consider(own: Pull, pull: Pull): void {
    const merge = own.allowance;
    if (!merge || merge.state !== "waiting" || pull.checks !== "passed" || pull.state !== "open") return;
    this.world.clock.later(MERGES_AFTER_MS, () => {
      if (own.allowance !== merge || merge.state !== "waiting" || pull.checks !== "passed" || pull.state !== "open" || pull.head !== merge.sha) return;
      this.#merge(pull, merge);
    });
  }

  /** A waiting allowance ends without a merge: lapsed or refused, with why as a code and in words. */
  #end(kept: Kept, own: Pull, pull: Pull, to: "lapsed" | "refused", because: MergeBecause, why: string): void {
    const merge = own.allowance;
    if (!merge || merge.state !== "waiting") return;
    merge.state = to;
    merge.because = because;
    merge.why = oneLine(this.whyAs ?? why);
    this.world.emit(kept.run.id, to === "lapsed" ? "merge_lapsed" : "merge_refused", { number: pull.number, of: merge.of, sha: merge.sha, why: merge.why });
  }

  /** The run with no parent whose pull request this is, or that this one reverts. */
  #owner(pull: Pull): { kept: Kept; own: Pull } | null {
    const own = pull.reverts ? this.world.pulls.get(pull.reverts) : pull;
    if (!own) return null;
    for (const kept of this.world.runs.values()) {
      if (!kept.run.parent_run_id && kept.pull === own.url) return { kept, own };
    }
    return null;
  }

  /**
   * What Sensei's worker finds at its next read of a waiting allowance: the
   * repository switched off or disconnected, or the person who allowed it
   * removed or no longer able to.
   */
  #settle(own: Pull): void {
    const merge = own.allowance;
    if (!merge || merge.state !== "waiting") return;
    const found = this.#owner(own);
    if (!found) return;
    const pull = this.#target2(own, merge);
    const end = (because: MergeBecause, why: string): void => this.#end(found.kept, own, pull, "lapsed", because, why);
    if (!this.#connection(own.where)) return end("repository", WHY_DISCONNECTED);
    if (!this.#settings(own.where).on) return end("repository", WHY.repository);
    const person = this.world.people.find((one) => one.id === merge.allowed_by?.id);
    const who = merge.allowed_by?.name ?? "The person who allowed it";
    if (!person || person.removed) return end("person", `${who} is no longer on the account.`);
    if (!WRITER_ROLES.includes(person.role)) return end("person", `${who} may no longer allow merges.`);
  }

  #settleAll(where: string): void {
    for (const pull of this.world.pulls.values()) {
      if (pull.where.toLowerCase() === where.toLowerCase()) this.#settle(pull);
    }
  }

  /** A pull request changed on GitHub: its checks, a merge, a close, a new commit. */
  #moved(pull: Pull, how: "state" | "checks" | "head" | "sensei_head"): void {
    const found = this.#owner(pull);
    if (!found) return;
    const { kept, own } = found;
    const merge = own.allowance;
    const mine = merge && this.#target2(own, merge) === pull ? merge : null;
    if (how === "head" || how === "sensei_head") {
      if (!mine) return;
      if (how === "sensei_head") this.#end(kept, own, pull, "lapsed", "sensei_pushed", WHY.sensei_pushed);
      else this.#end(kept, own, pull, "lapsed", "head_moved", `The pull request's head moved to ${short(pull.head)} after ${short(mine.sha)} was allowed. Allow the merge again for the new commit.`);
      return;
    }
    if (how === "checks") {
      if (mine) this.#consider(own, pull);
      return;
    }
    if (pull.state === "merged") {
      if (mine?.state === "waiting") {
        mine.state = "merged";
        mine.merged_at = pull.merged_at;
        this.world.emit(kept.run.id, "merged", { number: pull.number, of: mine.of, sha: mine.sha, method: mine.method, merged_at: mine.merged_at, ...(mine.allowed_by ? { by: mine.allowed_by } : {}) });
      }
      // The pull request that reverts a change was merged, by whoever: the change is gone from the default branch.
      if (pull.reverts && own.reverted) {
        own.reverted = { ...own.reverted, state: "done", at: this.world.clock.iso() };
        this.world.emit(kept.run.id, "reverted", { number: pull.number, ...(own.reverted.asked_by ? { by: own.reverted.asked_by } : {}) });
      }
    } else if (pull.state === "closed" || pull.state === "missing") {
      if (mine?.state === "waiting") this.#end(kept, own, pull, "lapsed", "closed", pull.state === "missing" ? "GitHub no longer has this pull request." : WHY.closed);
      // A pull request that would have reverted the change was closed: nothing reverts it any more.
      if (pull.reverts && own.reverted?.state === "proposed") own.reverted = null;
    }
  }

  #pull(url: string): Pull {
    const pull = this.world.pulls.get(url);
    if (!pull) throw new Error(`The fake has no pull request ${url}.`);
    return pull;
  }

  /** Someone pushes a commit to a pull request on GitHub. `sensei`: Sensei itself does, as a run that works on the branch. */
  push(url: string, by: "person" | "sensei" = "person"): Pull {
    const pull = this.#pull(url);
    pull.head = fullSha(this.world.id().slice(-7));
    this.#moved(pull, by === "sensei" ? "sensei_head" : "head");
    return pull;
  }

  /** Someone changes the branch a pull request goes into, on GitHub. */
  rebase(url: string, base: string): Pull {
    const pull = this.#pull(url);
    pull.base = base;
    const found = this.#owner(pull);
    const merge = found?.own.allowance;
    if (found && merge && this.#target2(found.own, merge) === pull) {
      this.#end(found.kept, found.own, pull, "lapsed", "base_changed", `The pull request's base branch was changed to ${oneLine(base, 100)}.`);
    }
    return pull;
  }

  /** The 24 hours of a waiting allowance are over, without the clock moving: for a demo, where everything else hangs on the clock. */
  expire(url: string): void {
    const pull = this.#pull(url);
    const found = this.#owner(pull);
    const merge = found?.own.allowance;
    if (!found || !merge || merge.state !== "waiting" || this.#target2(found.own, merge) !== pull) throw new Error(`No merge of ${url} is waiting.`);
    this.#end(found.kept, found.own, pull, "lapsed", "expired", WHY.expired);
  }

  /** GitHub will not merge a waiting pull request: a review asks for changes, a rule forbids it. `why` are its words. */
  refuse(url: string, why: string): void {
    const pull = this.world.pulls.get(url);
    const found = pull ? this.#owner(pull) : null;
    const merge = found?.own.allowance;
    if (!pull || !found || !merge || merge.state !== "waiting" || this.#target2(found.own, merge) !== pull) throw new Error(`No merge of ${url} is waiting.`);
    this.#end(found.kept, found.own, pull, "refused", "github", why);
  }

  /** Says whether a pull request has conflicts with its base branch. One that waits is refused for it. */
  conflicts(url: string, has = true): void {
    const pull = this.#pull(url);
    pull.conflicts = has;
    const found = has ? this.#owner(pull) : null;
    const merge = found?.own.allowance;
    if (found && merge && this.#target2(found.own, merge) === pull) this.#end(found.kept, found.own, pull, "refused", "github", `The pull request has conflicts with ${pull.base}.`);
  }

  /** Makes a pull request a draft again, as a person would on GitHub. */
  draft(url: string, is = true): void {
    this.#pull(url).draft = is;
  }

  /**
   * A person reverts a merged change on GitHub, without Sensei: they open
   * the pull request that does it (`proposed`), or the change is gone from
   * the default branch already (`done`). Sensei only sees it.
   */
  revertedOnGitHub(id: string, how: "proposed" | "done"): Reverted {
    const kept = this.#item(id);
    const own = kept.pull ? this.world.pulls.get(kept.pull) : undefined;
    if (!own || own.state !== "merged") throw new Error("The run's pull request is not merged.");
    if (how === "proposed") return this.#propose(kept, own, null);
    const open = own.reverted?.pull_request ? this.world.pulls.get(own.reverted.pull_request.url) : undefined;
    if (open && open.state === "open") {
      this.runs.movePull(open.url, "merged");
      return own.reverted as Reverted;
    }
    own.reverted = { state: "done", pull_request: own.reverted?.pull_request ?? null, asked_by: own.reverted?.asked_by ?? null, at: this.world.clock.iso() };
    this.world.emit(kept.run.id, "reverted", { number: own.number });
    return own.reverted;
  }
}
