/**
 * The fake Sensei's merging: the two keys on a run, the three routes, the
 * switch on a repository, and what GitHub does meanwhile, all on the
 * fake's clock. It follows the contract in `docs/merging.md` and the
 * shapes in `src/sensei/merge.ts`. When Sensei's side differs in a word,
 * this and that are the two places to change.
 *
 * Nothing merges by itself here either: a person allows, and the made-up
 * GitHub merges once the checks pass.
 */
import type { Merge, MergeOf, Reverted, Who } from "../sensei/merge.js";
import type { PullRequest, Repo } from "../sensei/types.js";
import { WRITER_ROLES } from "./oauth.js";
import { publicName, Refused, type Runs } from "./runs.js";
import type { Kept, Pull, World } from "./world.js";

const SECOND = 1000;
const HOUR = 3600 * SECOND;

/** An allowance ends after this long. */
export const ALLOWANCE_FOR_MS = 24 * HOUR;
/** How long the made-up GitHub takes to merge once the checks pass. */
export const MERGES_AFTER_MS = 20 * SECOND;
/** How long the checks of a pull request that takes a change back run. */
export const REVERT_CHECKS_MS = 60 * SECOND;

export const LAPSED_BY_TIME = "24 hours went by before the checks passed.";
export const LAPSED_BY_HEAD = "The pull request got a new commit after the merge was allowed.";
export const LAPSED_BY_CLOSE = "The pull request was closed on GitHub.";

/** What a repository's merging depends on: the switch on Sensei, and three things on GitHub. */
export interface RepoMerging {
  /** An admin switched merging on, on Sensei's dashboard. */
  on: boolean;
  /** The base branch has required checks on GitHub. */
  rules: boolean;
  /** The repository allows auto-merge on GitHub. */
  auto_merge: boolean;
}

const METHODS = ["squash", "merge", "rebase"];

export class Merging {
  /** True: GitHub does not answer Sensei. */
  githubDown = false;
  readonly #repos = new Map<string, RepoMerging>();

  constructor(
    private readonly world: World,
    private readonly runs: Runs,
  ) {
    world.onPull = (pull, how) => this.#moved(pull, how);
  }

  // ---------------------------------------------------------------- setting a scene

  #settings(where: string): RepoMerging {
    const key = where.toLowerCase();
    let found = this.#repos.get(key);
    if (!found) this.#repos.set(key, (found = { on: false, rules: true, auto_merge: true }));
    return found;
  }

  /** An admin switches merging on or off for a repository, as on Sensei's dashboard under Runs, Connections. */
  switch(where: string, on = true): void {
    this.#settings(where).on = on;
  }

  /** What the repository is like on GitHub: whether its base branch has required checks, and whether it allows auto-merge. */
  github(where: string, change: Partial<Pick<RepoMerging, "rules" | "auto_merge">>): void {
    Object.assign(this.#settings(where), change);
  }

  /** A repository as `GET /v1/repos` answers it. */
  repo(repo: Repo): Repo {
    if (!this.world.parts.merge) return repo;
    const where = repo.url.replace("https://github.com/", "");
    const connected = repo.connection === "github_app";
    const on = this.#settings(where).on;
    return {
      ...repo,
      can: { merge: on && connected },
      merge_why: !on ? "An admin has not allowed merging into this repository." : !connected ? "This repository is connected with a token. Sensei merges only through its GitHub App." : null,
    };
  }

  #public(pull: Pull): PullRequest {
    return { url: pull.url, number: pull.number, state: pull.state, checks: pull.checks, merged_at: pull.merged_at, closed_at: pull.closed_at, read_at: this.world.clock.iso() };
  }

  // ---------------------------------------------------------------- who asks

  /** The person a call is from. A key no person made allows nothing, and neither does a role that changes nothing. */
  #person(): Who {
    const { world } = this;
    const id = world.acting ?? world.keyMaker;
    const person = id ? world.people.find((one) => one.id === id && !one.removed) : undefined;
    if (!person) throw new Refused(403, "key_cannot_merge", "Only a key a person made can allow a merge.");
    if (!WRITER_ROLES.includes(person.role)) throw new Refused(403, "role_cannot_merge", "Only an admin or a developer can allow a merge.");
    return { id: person.id, name: publicName(person.name) };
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

  #switched(where: string): void {
    if (!this.#settings(where).on) throw new Refused(403, "repository_does_not_allow_merging", "An admin has not allowed merging into this repository.");
  }

  #connected(where: string): void {
    const repo = this.world.repos.find((one) => one.url.toLowerCase() === `https://github.com/${where}`.toLowerCase());
    if (repo?.connection !== "github_app") {
      throw new Refused(409, "connection_cannot_merge", "The repository is not connected in a way Sensei can merge through.");
    }
  }

  // ---------------------------------------------------------------- the three routes

  /** `POST /v1/runs/{id}/merge`. Answers the status with the body. */
  allow(id: string, body: Record<string, unknown>): { status: number; body: { pull_request: PullRequest; merge: Merge } } {
    const { world } = this;
    const who = this.#person();
    const kept = this.#item(id);
    const where = this.#where(kept);
    this.#switched(where);
    const of: MergeOf = body.of === "revert" ? "revert" : "change";
    const method = typeof body.method === "string" && METHODS.includes(body.method) ? body.method : "squash";
    const own = kept.pull ? world.pulls.get(kept.pull) : undefined;
    const pull = of === "revert" ? (own?.reverted?.pull_request ? world.pulls.get(own.reverted.pull_request.url) : undefined) : own;
    if (!own || !pull) throw new Refused(409, "no_pull_request", of === "revert" ? "No pull request takes this change back." : "The run has no pull request.");
    if (pull.state !== "open") throw new Refused(409, "not_open", "The pull request is not open.");
    if (pull.conflicts) throw new Refused(409, "conflicts", "The pull request has conflicts with its base branch.");
    this.#connected(where);
    const settings = this.#settings(where);
    if (!settings.rules) throw new Refused(409, "branch_has_no_rules", `The branch ${pull.base} has no required checks on GitHub.`);
    if (!settings.auto_merge) throw new Refused(409, "auto_merge_is_off", "The repository does not allow auto-merge on GitHub.");
    if (this.githubDown) throw new Refused(502, "github_did_not_answer", "GitHub did not answer.");

    const before = own.allowance;
    if (before && before.state === "waiting" && before.of === of && before.sha === pull.head) {
      // Asking twice is safe: the same head is allowed already, by whoever asked first.
      return { status: 200, body: { pull_request: this.#public(pull), merge: { ...before } } };
    }
    const merge: Merge = { state: "waiting", of, allowed_by: who, allowed_at: world.clock.iso(), sha: pull.head, method, merged_at: null, why: null };
    own.allowance = merge;
    // A draft is marked ready when its merge is allowed.
    pull.draft = false;
    world.emit(kept.run.id, "merge_allowed", { number: pull.number, of, user: who });
    world.clock.later(ALLOWANCE_FOR_MS, () => {
      if (own.allowance === merge && merge.state === "waiting") this.#lapse(kept, own, pull, LAPSED_BY_TIME);
    });
    this.#consider(own, pull);
    return { status: 202, body: { pull_request: this.#public(pull), merge: { ...merge } } };
  }

  /** `DELETE /v1/runs/{id}/merge`. */
  takeBack(id: string): { pull_request: PullRequest; merge: Merge } {
    const who = this.#person();
    const kept = this.#item(id);
    const own = kept.pull ? this.world.pulls.get(kept.pull) : undefined;
    const merge = own?.allowance;
    if (!own || !merge || merge.state !== "waiting") throw new Refused(409, "not_waiting", "No allowance is waiting.");
    merge.state = "taken_back";
    const pull = this.#target(own, merge);
    this.world.emit(kept.run.id, "merge_taken_back", { number: pull.number, of: merge.of, user: who });
    return { pull_request: this.#public(pull), merge: { ...merge } };
  }

  /** `POST /v1/runs/{id}/revert`. Answers the status with the body. */
  revert(id: string): { status: number; body: { reverted: Reverted } } {
    const { world } = this;
    const who = this.#person();
    const kept = this.#item(id);
    const where = this.#where(kept);
    this.#switched(where);
    const own = kept.pull ? world.pulls.get(kept.pull) : undefined;
    if (!own || own.state !== "merged") throw new Refused(409, "not_merged", "The run's pull request is not merged.");
    if (own.reverted?.state === "done") throw new Refused(409, "already_reverted", "The change was taken back already.");
    this.#connected(where);
    if (own.reverted?.state === "proposed") return { status: 200, body: { reverted: { ...own.reverted } } };
    const reverted = this.#propose(kept, own, who);
    return { status: 202, body: { reverted: { ...reverted } } };
  }

  // ---------------------------------------------------------------- what GitHub does meanwhile

  /** The pull request an allowance is on: the run's own, or the one that takes it back. */
  #target(own: Pull, merge: Merge): Pull {
    const other = merge.of === "revert" && own.reverted?.pull_request ? this.world.pulls.get(own.reverted.pull_request.url) : undefined;
    return other ?? own;
  }

  /** Opens the pull request that takes a merged change back. Its checks run for a minute. */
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
      branch: `revert-${own.number}`,
      draft: false,
      closes: null,
      seen: null,
      read_at: null,
      head: `r${String(number).padStart(6, "0")}`,
      base: own.base,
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
    world.emit(kept.run.id, "revert_proposed", { number, ...(who ? { user: who } : {}) });
    return reverted;
  }

  /** Merges a waiting allowance once the checks pass, as GitHub's auto-merge does. */
  #consider(own: Pull, pull: Pull): void {
    const merge = own.allowance;
    if (!merge || merge.state !== "waiting" || pull.checks !== "passed" || pull.state !== "open") return;
    this.world.clock.later(MERGES_AFTER_MS, () => {
      if (own.allowance !== merge || merge.state !== "waiting" || pull.checks !== "passed" || pull.state !== "open" || pull.head !== merge.sha) return;
      pull.message = `Allowed by ${merge.allowed_by?.name ?? "a person"} through Sensei`;
      this.runs.movePull(pull.url, "merged");
    });
  }

  #lapse(kept: Kept, own: Pull, pull: Pull, why: string): void {
    const merge = own.allowance;
    if (!merge || merge.state !== "waiting") return;
    merge.state = "lapsed";
    merge.why = why;
    this.world.emit(kept.run.id, "merge_lapsed", { number: pull.number, of: merge.of });
  }

  /** The run with no parent whose pull request this is, or that this one takes back. */
  #owner(pull: Pull): { kept: Kept; own: Pull } | null {
    const own = pull.reverts ? this.world.pulls.get(pull.reverts) : pull;
    if (!own) return null;
    for (const kept of this.world.runs.values()) {
      if (!kept.run.parent_run_id && kept.pull === own.url) return { kept, own };
    }
    return null;
  }

  /** A pull request changed on GitHub: its checks, a merge, a close, a new commit. */
  #moved(pull: Pull, how: "state" | "checks" | "head"): void {
    const found = this.#owner(pull);
    if (!found) return;
    const { kept, own } = found;
    const merge = own.allowance;
    const mine = merge && this.#target(own, merge) === pull ? merge : null;
    if (how === "head") {
      if (mine) this.#lapse(kept, own, pull, LAPSED_BY_HEAD);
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
        this.world.emit(kept.run.id, "merged", { number: pull.number, of: mine.of, ...(mine.allowed_by ? { user: mine.allowed_by } : {}) });
      }
      // The pull request that takes a change back was merged, by whoever: the change is gone from the default branch.
      if (pull.reverts && own.reverted) {
        own.reverted = { ...own.reverted, state: "done", at: this.world.clock.iso() };
        this.world.emit(kept.run.id, "reverted", { number: pull.number, ...(own.reverted.asked_by ? { user: own.reverted.asked_by } : {}) });
      }
    } else if (pull.state === "closed" || pull.state === "missing") {
      if (mine?.state === "waiting") this.#lapse(kept, own, pull, LAPSED_BY_CLOSE);
      // A pull request that would have taken the change back was closed: nothing takes it back any more.
      if (pull.reverts && own.reverted?.state === "proposed") own.reverted = null;
    }
  }

  /** Someone pushes a commit to a pull request on GitHub. */
  push(url: string): Pull {
    const pull = this.world.pulls.get(url);
    if (!pull) throw new Error(`The fake has no pull request ${url}.`);
    pull.head = `c${this.world.id().slice(-6)}`;
    this.#moved(pull, "head");
    return pull;
  }

  /** GitHub will not merge a waiting pull request: a review asks for changes, a rule forbids it. `why` are its words. */
  refuse(url: string, why: string): void {
    const pull = this.world.pulls.get(url);
    const found = pull ? this.#owner(pull) : null;
    const merge = found?.own.allowance;
    if (!pull || !found || !merge || merge.state !== "waiting" || this.#target(found.own, merge) !== pull) throw new Error(`No merge of ${url} is waiting.`);
    merge.state = "refused";
    merge.why = why;
    this.world.emit(found.kept.run.id, "merge_refused", { number: pull.number, of: merge.of });
  }

  /** Says whether a pull request has conflicts with its base branch. */
  conflicts(url: string, has = true): void {
    const pull = this.world.pulls.get(url);
    if (!pull) throw new Error(`The fake has no pull request ${url}.`);
    pull.conflicts = has;
  }

  /**
   * A person takes a merged change back on GitHub, without Sensei: they
   * open the pull request that does it (`proposed`), or the change is gone
   * from the default branch already (`done`). Sensei only sees it.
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
