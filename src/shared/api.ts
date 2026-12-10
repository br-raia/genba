/**
 * Everything the pages read from and send to the engine, under `/api`.
 * `docs/internal-api.md` shows an example of each.
 *
 * Three rules hold everywhere:
 * - every state comes with one plain `sentence` a person can read as it is;
 * - text from an issue or a pull request (`title`, `summary`, `evidence`,
 *   `why`, `body`) is other people's text: render it as text, never as HTML;
 * - what Sensei cannot tell is `null` or "not_known", never a guess.
 */
import type { Limits, Line, May, Problem } from "./lines.js";
import type { Level } from "./rules.js";
import type { PageName, TelemetryEvent } from "./telemetry.js";
import type { Viewer } from "./team.js";

// ---------------------------------------------------------------- common

/** Every answer that is not 2xx. */
export interface ApiError {
  error: {
    /** A stable word for the kind of problem: `not_found`, `sensei_refused`, ... */
    code: string;
    sentence: string;
    /** For a line's file that could not be read. */
    problems?: Problem[];
    /** What Sensei said itself, with GitHub's words in it, cut. Other people's text: shown apart from the sentence. */
    said?: string;
  };
}

/** A list, one page at a time. Pass `next` back as `?cursor=`. */
export interface Page<T> {
  items: T[];
  next: string | null;
  total: number;
}

/** A station's lamp. */
export type Lamp = "working" | "asks" | "stopped" | "idle";

// ---------------------------------------------------------------- session

export type SignInState = "ok" | "no_key" | "refused" | "unreachable" | "demo";

export interface SignIn {
  state: SignInState;
  sentence: string;
  /** Where the key was found. The key itself is never sent to a page. */
  key_from: "environment" | "sensei_command" | null;
  sensei_url: string;
}

export interface TelemetrySummary {
  on: boolean;
  sentence: string;
}

/** `GET /api/session` */
export interface Session {
  version: string;
  /** True when everything shown is made up. Say so on every page. */
  demo: boolean;
  where: { kind: "this_machine" | "server"; address: string; sentence: string };
  /** The folder Genba runs in. Lines are in `lines/` under it. */
  dir: string;
  sign_in: SignIn;
  person: { name: string | null } | null;
  project: { name: string | null; team: boolean } | null;
  /** What is left on Sensei, in dollars. Null when Sensei does not say. */
  credits_usd: number | null;
  /** Send it back as the `x-genba-token` header on every write. */
  token: string;
  telemetry: TelemetrySummary;
  needs_you: number;
  /**
   * Only on a server. `viewer` is who looks at the page, or null when
   * nobody is signed in: then the page shows the sign-in, and everything
   * else in this answer is empty. `problem` says why the last sign-in was
   * refused, or why the one before it ended. `sign_in_off` is set when
   * this Sensei has sign-in turned off: the sentence for it.
   */
  server?: {
    viewer: Viewer | null;
    problem: string | null;
    sign_in_off: string | null;
    lines_kept_in: string | null;
    /** What the person reads where an action is not theirs: who can do it. Empty for a level they have. */
    cannot: { answer: string; change: string };
  };
}

/** `POST /api/session/key` */
export interface SaveKeyRequest {
  key: string;
  /** Only for a Sensei that is not the usual one. */
  url?: string;
}

/** What `POST /api/session/key` and `POST /api/session/look` answer with. */
export interface SignedIn extends Done {
  sign_in: SignIn;
}

// ---------------------------------------------------------------- abilities

export type AbilityId = "step_policy" | "sources" | "rules" | "whoami" | "pull_request_fate" | "usage_events" | "ask_someone" | "merge" | "asks_policy";

export interface Ability {
  id: AbilityId;
  /** Null: not known yet. */
  have: boolean | null;
  /** What it means for a person. Empty when Sensei has the ability. */
  sentence: string;
}

/** `GET /api/abilities` */
export interface AbilitiesResponse {
  checked_at: string | null;
  abilities: Ability[];
}

// ---------------------------------------------------------------- items

export type ItemState = "waiting_to_start" | "working" | "needs_person" | "out" | "sent_back" | "failed" | "cancelled";

/** One item, small enough to draw as a box. */
export interface ItemBrief {
  /** The id of the item's run on Sensei. */
  id: string;
  line: string;
  /** `#482`, or the day and time for an item that is not an issue. */
  ref: string;
  /** Other people's text. */
  title: string | null;
  state: ItemState;
  /** The id of the station it is on, or where it stopped. */
  station: string | null;
  /** When it reached this state, when known. */
  since: string | null;
  cost_usd: number;
  /** A try: nothing is opened whatever it does. */
  try: boolean;
  started_at: string;
  finished_at: string | null;
}

export interface Choice {
  decision: "approve" | "correct" | "reject";
  label: string;
  key: "A" | "C" | "R";
  /** `correct` needs the person to say what to change. */
  needs_text: boolean;
  /** What this answer does, in one sentence. */
  does?: string;
}

export interface Question {
  kind: "approval" | "action";
  text: string;
  /** Why the station asks. Other people's text when it comes from a run. */
  why: string | null;
  /** For `action`: what the station wants to do, as `tool.action`. */
  action: string | null;
  /** The id of the station that asks. */
  station: string | null;
  since: string | null;
  choices: Choice[];
}

/**
 * Who a waiting item waits for. Sensei says it: the person its question
 * was last handed to, else the person who started it.
 */
export interface WaitsFor {
  /** True when it waits for you. Also true when Sensei does not say who you are, or names nobody. */
  you: boolean;
  /** The word to show when it is not you: a name, "a person with no name", or "someone else". Other people's text. */
  name: string | null;
  /** When the question was handed on. Null: nobody handed it on. */
  asked_at: string | null;
  /** `Dara Okafor was asked`, with no full stop: the page puts the time after it. Null: nobody handed it on. */
  sentence: string | null;
}

export type StationRunState =
  | "passed"
  | "working"
  | "waiting_to_start"
  | "asks"
  | "sent_back"
  | "failed"
  | "cancelled"
  | "skipped"
  | "ahead";

export type StationKind = "agent" | "repo" | "person";

/** One station of an item's journey. */
export interface ItemStation {
  id: string;
  name: string;
  kind: StationKind;
  state: StationRunState;
  /** The station's own run on Sensei. A person station has none. */
  run_id: string | null;
  on_sensei: string | null;
  started_at: string | null;
  finished_at: string | null;
  /** Seconds Sensei worked. Waiting for a person is not in it. */
  seconds: number | null;
  cost_usd: number | null;
  tries: number;
  /** What it is doing now, for a station that works. */
  doing: string | null;
  /** How far along, 0 to 1, when it can be told. */
  progress: number | null;
  summary: string | null;
  /** What it checked. */
  evidence: string[];
  /** What it was not sure of. */
  not_sure: string[];
  /** Why it sent the item back or failed. */
  why: string | null;
}

export interface ChangedFile {
  path: string;
  added: number;
  removed: number;
}

/** The size of a change. The text of it is at `GET /api/items/:id/change`. */
export interface Change {
  files: ChangedFile[];
  total_files: number;
  added: number;
  removed: number;
  branch: string | null;
}

export type FateState = "open" | "merged" | "closed" | "missing" | "not_known";

/** What became of a pull request, in one word to draw: an open one whose checks fail is its own. */
export type Fate = "open" | "checks_failing" | "merged" | "closed" | "missing" | "not_known";

export interface PullRequestView {
  url: string;
  number: number | null;
  state: FateState;
  checks: "none" | "pending" | "passed" | "failing" | "failed" | "not_known";
  fate: Fate;
  /** The fate in a word or three, to put beside its picture. */
  word: string;
  merged_at: string | null;
  closed_at: string | null;
  /** When Sensei last read it from GitHub. Null when it does not say. */
  read_at: string | null;
  sentence: string;
  /**
   * True: it opened as a draft that a person marks ready for review on
   * GitHub before it can be merged, and it is not merged or closed. False:
   * it opened ready, or is no longer open. Null: Genba has not read how it
   * opened, or its merge is offered here and Sensei marks it ready. Sensei
   * does not say whether a person marked it ready since it opened.
   */
  draft: boolean | null;
}

/** Where the merge of a pull request stands. `none`: nobody allowed it yet. `not_known`: Sensei says a word this Genba does not know. */
export type MergeState = "none" | "waiting" | "merged" | "refused" | "lapsed" | "taken_back" | "not_known";

/**
 * The merge of an item's pull request, or of the pull request that takes
 * its change back: what it is, where it stands, and what this person can
 * do about it. A person allows each merge. GitHub does it once its checks
 * pass. Nothing here merges by itself.
 */
export interface MergeView {
  /** `change`: the item's own pull request. `revert`: the one that reverts it. */
  of: "change" | "revert";
  pull: {
    url: string;
    number: number | null;
    /** The branch the change is on. Null when Genba has not read it. */
    branch: string | null;
    /** The branch it merges into, as Sensei read it from GitHub for the card that is open. Null until then. Other people's text. */
    base: string | null;
    /** Whether it is a draft, read the same way. Null until then. */
    draft: boolean | null;
    checks: PullRequestView["checks"];
    /** The checks in words: `Its checks pass.` */
    checks_words: string;
  };
  state: MergeState;
  /** The state in a word or three, to put beside its picture. */
  word: string;
  /** Where it stands, in one sentence. */
  sentence: string;
  /** Who allowed it, by name. Null: nobody yet, or Sensei gave no name. Other people's text. */
  allowed_by: string | null;
  /** True when the person looking is the one who allowed it. */
  by_you: boolean;
  allowed_at: string | null;
  /** While it waits: when the allowance ends by itself. */
  ends_at: string | null;
  merged_at: string | null;
  /**
   * Why it lapsed or was refused, as Sensei's code: `expired`, `head_moved`,
   * `sensei_pushed`, `closed`, `base_changed`, `repository`, `person` or
   * `github`. Null when it did neither, or Sensei sent no code. The
   * sentence is written from this, never from the words of `why`.
   */
  because: string | null;
  /** GitHub's words when it refused, or Sensei's on why the allowance ended. Cut short. Other people's text. */
  why: string | null;
  /** All of it, when `why` was cut. */
  why_whole: string | null;
  /** The commit, by its short name: the one that was allowed, or the head as it was read for the card that is open. */
  commit: string | null;
  /**
   * What allowing would allow at this moment, read from Sensei for the one
   * card that is open (`GET /api/items/:id/merge`). Null in a list, and
   * where this person could not allow it anyway.
   */
  now: MergeNowView | null;
  /** What happens when it is allowed, as a few short lines. Empty when it cannot be allowed. */
  will: string[];
  /** `allow`: this person can allow it, as far as Genba knows without asking Sensei. With `now`, only when Sensei says it can be allowed now. */
  can: { allow: boolean; take_back: boolean };
  /** Why nobody can allow it here now: this Sensei cannot merge, or the repository is not switched on. Null when someone can. */
  not_possible: string | null;
  /** On a server: set when it is not this person's to allow. The words for who can. */
  for_other?: string;
}

/** What allowing a merge would allow at this moment, as Sensei read the pull request from GitHub. */
export interface MergeNowView {
  /** `yes`: it can be allowed. `no`: Sensei says it cannot, and `why` says what to do. `not_read`: Sensei did not say, so nothing is known and nothing is allowed from here. */
  can: "yes" | "no" | "not_read";
  /** Sensei's code when it cannot. */
  code: string | null;
  /** When it cannot, or was not read: one sentence a person can act on. */
  why: string | null;
  /** The head commit in full. The page sends it back when the person allows, so Sensei allows nothing if the pull request moved. */
  sha: string | null;
  /** How GitHub will merge it. `rebase` writes no merge commit, so no name. Null when not read. */
  method: "squash" | "merge" | "rebase" | null;
  read_at: string;
}

/** `GET /api/items/:id/merge?of=change|revert` */
export interface MergeLooked {
  /** The merge with `now` filled in. Null when the item has no such pull request. */
  merge: MergeView | null;
}

/** Whether an item's merged change was reverted. */
export interface RevertView {
  /** `none`: it stands. `proposed`: a pull request that reverts it is open. `done`: it is gone from the default branch. */
  state: "none" | "proposed" | "done" | "not_known";
  word: string;
  sentence: string;
  /** The pull request that reverts it. */
  pull: { url: string; number: number | null } | null;
  /** Who asked for it through Sensei, by name. Null when Sensei only saw it, or gave no name. */
  asked_by: string | null;
  at: string | null;
  /** The merge of the pull request that reverts it, while one is open. */
  merge: MergeView | null;
  /** `ask`: this person can ask Sensei to open the pull request that reverts the change. */
  can: { ask: boolean };
  not_possible: string | null;
  for_other?: string;
}

/** `GET /api/items/:id` */
export interface ItemDetail extends ItemBrief {
  line_name: string;
  sentence: string;
  /** The state in plain words, for the top of the page: `It is waiting for you.` */
  headline: string;
  /** What that means, and what is needed now or happens next. */
  means: string;
  /** What is left for a person, or what happens by itself. Null when nothing is. */
  after: string | null;
  /** The try it is of. Null: it is the line's own work. */
  try_id: string | null;
  source: { kind: SourceKind; text: string; url: string | null };
  stations: ItemStation[];
  question: Question | null;
  change: Change | null;
  pull_request: PullRequestView | null;
  /** What a person said about how it turned out. */
  outcome: { said: "right" | "wrong"; note: string | null; at: string | null } | null;
  on_sensei: string | null;
  worked_s: number;
  /** Seconds it waited for a person. Null when Genba could not measure it. */
  waited_s: number | null;
  /** When Genba last read the stations from Sensei. Null: only the outline is known. */
  read_at: string | null;
  /** Who it waits for. Null when it does not wait. */
  waits_for: WaitsFor | null;
  /** `ask`: its question can be handed to someone else. False on a Sensei without that. */
  can: { answer: boolean; ask: boolean; say: boolean; cancel: boolean; say_outcome: boolean };
  /** The merge of its pull request. Null when its line does not offer merges and nobody allowed one. */
  merge: MergeView | null;
  /** Whether its change was reverted, once it is merged. Null when that cannot be said or done here. */
  revert: RevertView | null;
}

/** `POST /api/items/:id/merge` */
export interface MergeRequest {
  /** Left out: the item's own pull request. `revert`: the one that reverts it. */
  of?: "change" | "revert";
  /** The head commit the person was shown, in full, as `now.sha` gave it. Sensei allows nothing when the pull request moved past it. */
  sha?: string;
}

/** What allowing a merge, taking an allowance back, and asking for a revert answer. */
export interface MergeDone extends ItemDone {
  merge: MergeView | null;
  revert: RevertView | null;
}

/** One person who can be asked. There is never an address in it. */
export interface AskPerson {
  id: string;
  /** Other people's text. Null: the person has no name on Sensei. */
  name: string | null;
  /** What to show: the name, or `A person with no name`. */
  label: string;
  /** A short piece of the id, shown only where two people would otherwise read the same. */
  mark: string | null;
  you: boolean;
  /** True for the person the item waits for now. */
  asked_now: boolean;
}

/** `GET /api/items/:id/ask` */
export interface AskOptions {
  item: ItemBrief;
  /** The people who can answer, by name. People who cannot answer are not listed. */
  people: AskPerson[];
  /** True when the account has more people than Sensei lists: the list is not whole. */
  truncated: boolean;
  /** How many listed people cannot answer, so were left out. */
  cannot_answer: number;
  /** On a server: how many who can answer on Sensei are left out, because an admin set them to see only here. */
  see_only: number;
  waits_for: WaitsFor;
  /** How often this wait was handed on, and how often it still can be. */
  handed: number;
  left: number;
  /** One sentence about where the question is now. */
  sentence: string;
}

/** `POST /api/items/:id/ask` */
export interface AskRequest {
  /** The person's id, from `GET /api/items/:id/ask`. */
  person: string;
  /** At most 500 characters. It goes to Sensei and is kept nowhere here. */
  note?: string;
}

export interface AskDone extends ItemDone {
  waits_for: WaitsFor;
}

/** One line of `genba people`. */
export interface PersonRow {
  id: string;
  label: string;
  can_answer: boolean;
  you: boolean;
}

export interface PeopleList {
  people: PersonRow[];
  truncated: boolean;
  sentence: string;
}

/** `GET /api/items/:id/change` */
export interface ChangeText {
  /** A unified diff, as text. Other people's text. */
  patch: string | null;
  sentence: string;
}

/** `POST /api/items/:id/answer` */
export interface AnswerRequest {
  decision: "approve" | "correct" | "reject";
  /** What to change. Needed for `correct`. */
  text?: string;
}

/** `POST /api/items/:id/say` */
export interface SayRequest {
  text: string;
}

/** `POST /api/items/:id/outcome` */
export interface OutcomeRequest {
  turned_out: "merged" | "closed";
  note?: string;
}

/** What every action answers with. */
export interface Done {
  ok: true;
  sentence: string;
}

export interface ItemDone extends Done {
  item: ItemBrief;
}

// ---------------------------------------------------------------- the floor

export type LineState = "flowing" | "needs_person" | "stopped" | "quiet" | "off" | "not_pushed";

export type SourceKind = "github" | "schedule" | "hand";

/** The dock on the left of a line: where its work comes from. */
export interface LineSource {
  kind: SourceKind;
  /** `GitHub Issues`, `Every weekday at 09:00`, `By hand`. */
  text: string;
  label: string | null;
  /** How many wait to start. Null when Sensei does not say. */
  waiting: number | null;
}

export interface FloorStation {
  id: string;
  name: string;
  kind: StationKind;
  lamp: Lamp;
  /** How many items are on it now. */
  on: number;
  /** The first few of them, to draw as boxes. */
  items: ItemBrief[];
  /** For a station that asks, when nothing on it waits for you: who it waits for, as `Dara Okafor`. Null otherwise. */
  waits_for: string | null;
}

export type SyncStateName =
  | "not_pushed"
  | "in_sync"
  | "file_changed"
  | "sensei_changed"
  | "both_changed"
  | "missing_on_sensei"
  | "not_known";

export interface SyncState {
  state: SyncStateName;
  sentence: string;
  pushed_at: string | null;
}

export type KeptBy = "sensei" | "genba" | "nobody";

export interface LimitView {
  value: number | null;
  /** Who keeps the limit when Genba is closed. */
  kept_by: KeptBy;
  sentence: string;
}

export interface LineLimits {
  at_once: LimitView;
  a_day: LimitView & { spent_usd: number | null; reached: boolean };
  a_month: LimitView & { spent_usd: number | null; reached: boolean };
  an_item: LimitView;
}

export type PausedBy = "person" | "itself" | "sensei";

/** A line that stopped itself: where, why, and the items to look at. */
export interface StopView {
  at: string;
  /** The id of the station that failed. Null when the line has no such station any more. */
  station: string | null;
  /** Why, in one sentence, to put at the station. */
  sentence: string;
  /** How many items in a row failed the same way. */
  count: number;
  /** The reason's code, when Sensei gave one. */
  code: string | null;
  /** True when the failures happened while Genba was closed, and the line was stopped when it opened. */
  late: boolean;
  /** The items that failed, newest first. */
  items: { id: string; ref: string }[];
  /** On a server: the person the line's file names, who the stop is for first. Their name, never an id. */
  told?: string | null;
}

/** The line's own numbers, as an offer shows them. */
export interface LevelNumbers {
  /** How many of the newest items in a row came out without a correction. */
  in_a_row: number;
  /** Of the items looked at: how many came out, and how many of those needed a correction. */
  looked_at: number;
  out: number;
  corrected: number;
  /** Pull requests of those items. Null when Sensei does not say what became of them. */
  merged: number | null;
  closed: number | null;
  open: number | null;
  /** Of those merged: how many were reverted. Null when this Sensei does not say. Left out by an older Genba. */
  reverted?: number | null;
}

/** An offer to let a line do more. Nothing changes until a person accepts it. */
export interface OfferView {
  id: string;
  line: string;
  from: Level;
  to: Level;
  /** When it was first made. */
  at: string;
  sentence: string;
  /** The rule it was made by, in words. */
  rule: string;
  numbers: LevelNumbers;
}

export interface LevelStep {
  id: Level;
  name: string;
  sentence: string;
  at: "below" | "now" | "above";
  /** What a person can do with this step now. */
  can: "lower" | "accept" | "raise" | null;
}

export interface LevelChangeView {
  at: string;
  from: Level | null;
  to: Level;
  /** Who changed it: an offer a person accepted, a person, a change to the file, or Genba after a change was reverted. */
  by: "offer" | "person" | "file" | "revert";
  sentence: string;
  numbers: LevelNumbers | null;
}

/** What a line may do by itself: the steps, the one it is on, and the offer if there is one. */
export interface LevelView {
  now: Level;
  steps: LevelStep[];
  offer: OfferView | null;
  /** How far the line is from an offer of the next step. Null at the top, and where Genba cannot count. */
  toward: { next: Level; in_a_row: number; needed: number } | null;
  /** One sentence under the picture: where the line stands. */
  sentence: string;
  numbers: LevelNumbers;
  /** The rule of an offer, in words. */
  rule: string;
  /** Why it cannot be changed now. Null when it can. */
  locked: string | null;
  /** What the line was allowed and why, newest first. */
  history: LevelChangeView[];
  /** Set while a revert holds the line below the top step: when, why, who can raise it again, and the line's numbers when it was lowered. */
  lowered: { at: string; sentence: string; who: string; item: { id: string; ref: string }; numbers: LevelNumbers | null } | null;
  /** One line about merging on this line, where there is something to say: this Sensei cannot merge, or the repository is not switched on. */
  merge_note: string | null;
  /** How many of this line's changes were reverted, of those Genba counted. */
  reverts: number;
}

/** `GET /api/lines/:line/level/plan?to=` */
export interface LevelPlan extends Plan {
  from: Level;
  to: Level;
}

/** `POST /api/lines/:line/level` */
export interface LevelRequest {
  to: Level;
  /** The digest of the plan that was shown. */
  digest: string;
  /** The offer this accepts. Left out when a person lowers the line. */
  offer?: string;
}

/** `POST /api/lines/:line/offer/decline` */
export interface DeclineRequest {
  offer: string;
}

export interface FloorLine {
  id: string;
  name: string;
  repo: string | null;
  /** The line's file, from the folder Genba runs in. Null: the line is on Sensei and has no file here. */
  file: string | null;
  state: LineState;
  sentence: string;
  source: LineSource;
  stations: FloorStation[];
  on_the_line: number;
  out_today: number;
  /** What came out on each of the last seven days, oldest first. */
  week: number[];
  limits: LineLimits;
  sync: SyncState;
  may: May | null;
  paused: { by: PausedBy; since: string | null; sentence: string } | null;
  /** Set when the line stopped itself. */
  stopped: StopView | null;
  /** True while Genba is stopping the line and Sensei has not taken the pause yet. The sentence says so. */
  stopping: boolean;
  /** The open offer to let the line do more. */
  offer: OfferView | null;
  /** The first thing on this line that waits for someone. `for_you` is false when it is an item that waits for someone else. */
  needs: { item: ItemBrief | null; station: string | null; since: string | null; sentence: string; for_you: boolean } | null;
  /** What is wrong in the line's file. A line with problems cannot be turned on. */
  problems: Problem[];
  /** The merges of this line that wait for a person to allow them. Null when there is none. */
  merges: { to_allow: number; first: string; since: string | null; sentence: string; for_other?: string } | null;
  /** Set while a revert holds the line below offering merges: why, in one sentence. */
  lowered: string | null;
}

export type FloorCounts = Record<LineState | "all", number>;

/** `GET /api/floor` */
export interface FloorResponse extends Page<FloorLine> {
  demo: boolean;
  counts: FloorCounts;
  needs_you: number;
  /** When Genba last heard from Sensei. Null: not yet. */
  read_at: string | null;
  /** Set when Genba cannot reach Sensei: what is shown may be old. */
  stale: string | null;
}

export interface StationChart {
  /** One number for the card's corner. Null: nothing to count yet. */
  typical: number | null;
  /** One for each of the last seven days, oldest first. Null: nothing to count that day. */
  series: (number | null)[];
}

/** `GET /api/lines/:line/stations/:station` */
export interface StationDetail {
  line: { id: string; name: string; state: LineState; stations: FloorStation[]; source: LineSource };
  station: {
    id: string;
    name: string;
    kind: StationKind;
    lamp: Lamp;
    /** The first sentence of what the station is told to do. */
    does: string | null;
    passes_when: string | null;
  };
  /** What waits here. For an item that waits for a person, `waits_for` says who. */
  waiting: (ItemBrief & { waits_for: WaitsFor | null })[];
  on_the_bench: (ItemBrief & { doing: string | null; progress: number | null; tries: number; minutes: number })[];
  passed: { today: number; recent: ItemBrief[] };
  sent_back: { today: number; recent: ItemBrief[] };
  controls: {
    running: boolean;
    asks_a_person: boolean;
    limits: LineLimits;
  };
  charts: {
    /** Share of items that passed, 0 to 1. */
    passes: StationChart;
    minutes_for_an_item: StationChart;
    cost_of_an_item: StationChart;
    why_it_sends_back: { why: string; count: number }[];
    /** How many items the charts are built from. */
    built_from: number;
  };
}

/** How a piece of work ended. `going`: it has not. */
export type WorkEnded = "going" | "finished" | "stopped" | "failed" | "cancelled";

/** One piece of work: an issue a line worked on, for real or in a try. */
export interface WorkRow {
  item: ItemBrief;
  line_name: string;
  ended: WorkEnded;
  result: "working" | "waiting" | "pull_request" | "done" | "stopped" | "failed" | "cancelled";
  /** `Opened pull request #501`, `Stopped at Triage`, `A try: it worked. Nothing was opened.` */
  words: string;
  /** Why it was stopped or failed. Other people's text. */
  why: string | null;
  pull: { number: number | null; url: string; word: string; fate: Fate } | null;
  /** The try it is of. Null: it is the line's own work. */
  try_id: string | null;
  /** When it ended, or when it began while it has not. */
  at: string;
}

/** `GET /api/work` */
export interface WorkResponse extends Page<WorkRow> {
  /** How many fit what was asked for. */
  total: number;
  /** How many pieces of work Genba holds in all. */
  everything: number;
  /** The lines, to filter by. */
  lines: { id: string; name: string }[];
  /** Why the list is empty, in one sentence. Null: it is not. */
  empty: string | null;
}

/** A try, as a list shows it. */
export interface TryRow {
  id: string;
  line: string;
  line_name: string;
  at: string;
  /** `Tried on 3 issues: 2 of 3 worked.` */
  said: string;
  running: boolean;
  worked: number;
  issues: number;
}

/** `GET /api/tries` */
export interface TriesResponse {
  tries: TryRow[];
}

/** What a line's page says first: its state, what that means, and the one thing to do. */
export interface LineNow {
  headline: string;
  means: string;
  /** Null: nothing is needed, and `means` says what happens by itself. */
  action: PathAction | null;
  second: PathAction | null;
}

/** `GET /api/lines/:line` */
export interface LineDetail extends FloorLine {
  now: LineNow;
  /** What starts it, in one sentence. */
  starts: string;
  /** Its tries, newest first. A few. */
  tries: TryRow[];
  /** How many tries Genba keeps of it. */
  tried: number;
  /** The newest of its own work. A few. */
  recent: WorkRow[];
  /** The line as its file says it. Null when the file has problems. */
  definition: Line | null;
  /** What happened to the line itself, newest first. Only Genba keeps this. */
  history: { at: string; what: string; sentence: string }[];
  /** What the line may do. Null for a line that changes no repository. */
  level: LevelView | null;
  /** When the line stopped itself before, newest first. */
  stops: StopView[];
}

/** `GET /api/lines/:line/file` and the body of `PUT /api/lines/:line/file` */
export interface LineFileText {
  file: string;
  text: string;
  problems: Problem[];
  /** Things to know about the file that stop nothing: on one machine, that `asks` does nothing there. */
  notes?: Problem[];
  /** Set when the file is kept in a repository and cannot be changed here. It says where. */
  kept_in?: string;
  /** Who the file names to be asked: the station's name (null: the whole line), and the person's name as Sensei has it, or as written. */
  asks?: { station: string | null; who: string; found: boolean }[];
}

// ---------------------------------------------------------------- start, plan, try

export type ShapeId = "fix-it" | "reproduce-first" | "only-sort";

/** `GET /api/shapes` */
export interface Shape {
  id: ShapeId;
  name: string;
  sentence: string;
  stations: { name: string; kind: StationKind }[];
  may: May;
  /** The label a line of this shape waits for, unless the person picks another. */
  label: string;
  /** The limits a line of this shape starts with. */
  limits: Limits;
}

/** `POST /api/lines` */
export interface NewLineRequest {
  shape: ShapeId;
  name: string;
  repo: string;
  starts_when: { issue_labeled: string } | { schedule: string; timezone?: string } | { by_hand: true };
  limits?: Partial<{ at_once: number; a_day: number | null; a_month: number | null; an_item: number | null }>;
  /**
   * What the line may do when it is made. Left out: what the shape says.
   * A new line is never made above `asks`: more is offered once its work holds up.
   */
  level?: "proposes" | "asks";
  /** Who the line asks: a person's id on Sensei. Only on a server. */
  asks?: string | null;
  /** The draft this line is kept from, so Genba can note that it was kept. Nothing is read from the draft. */
  draft?: string;
}

// ---------------------------------------------------------------- a line drafted from a sentence

/** A part of a drafted line. */
export type DraftPart = "repo" | "starts" | "does" | "asks" | "may" | "limits";

export type DraftState = "working" | "drafted" | "refused" | "failed";

/** The line a draft came to. Every value passed Genba's own checks: none is the model's word alone. */
export interface DraftLine {
  shape: ShapeId;
  name: string;
  /** Null when the sentence names no repository this Genba has. */
  repo: string | null;
  /** The label that starts the line. Null: it starts by hand. */
  label: string | null;
  /** Who is asked. Null: nobody is named. */
  asks: { id: string; name: string } | null;
  /** Null for a line that changes no repository: there is nothing to allow. */
  level: "proposes" | "asks" | null;
  limits: Limits;
  /** The parts the sentence filled in. The others are what a line starts with. */
  filled: DraftPart[];
  /** What Genba could not work out, or left out: one sentence beside the part it is about. */
  notes: { part: DraftPart; sentence: string }[];
}

/** `POST /api/drafts` and `GET /api/drafts/:id` */
export interface DraftView {
  id: string;
  state: DraftState;
  /** One sentence for the state: what is missing, why there is no draft, or that nothing is saved yet. */
  sentence: string;
  /** What the person typed. Only they are shown it. */
  said: string;
  /** What the draft cost on Sensei. Null until Sensei says. */
  cost_usd: number | null;
  /** Null unless `state` is "drafted". */
  line: DraftLine | null;
  /** On a server, beside a drafted line: the people of the project who can be asked. Null on one machine. */
  people: { id: string; name: string }[] | null;
}

/** `GET /api/drafts` */
export interface DraftsView {
  /** False when a line cannot be drafted for this person. `sentence` says why. */
  can: boolean;
  /** What a draft costs, or why there is none. */
  sentence: string;
  /** Sensei stops a draft at this much, in dollars. */
  at_most_usd: number;
  /** The longest sentence taken, in characters. */
  longest: number;
  /** The draft this person asked for last, while Genba holds it. */
  draft: DraftView | null;
}

/** `POST /api/drafts` */
export interface DraftRequest {
  sentence: string;
}

export interface PlanStep {
  on: "agent" | "rule" | "schedule";
  /** The name on Sensei. */
  name: string;
  action: "create" | "change" | "keep" | "remove";
  sentence: string;
  /** What differs, field by field. Long text is cut. */
  changes: { what: string; from: string | null; to: string | null }[];
}

/** `GET /api/lines/:line/plan` */
export interface Plan {
  line: string;
  /** Send it back to `POST /api/lines/:line/on`, so what is pushed is what was shown. */
  digest: string;
  summary: string;
  steps: PlanStep[];
  /** Why the line cannot be turned on. Empty when it can. */
  blockers: string[];
  /** What a person should know before turning it on. */
  notes: string[];
  can_turn_on: boolean;
}

/** `POST /api/lines/:line/on` */
export interface TurnOnRequest {
  digest: string;
}

/** `POST /api/lines/:line/send` */
export interface SendRequest {
  /** The issue's number. Left out on a line that does not work on issues. */
  issue?: number;
}

/** `PATCH /api/lines/:line/limits` */
export type LimitsRequest = Partial<{
  at_once: number;
  a_day: number | null;
  a_month: number | null;
  an_item: number | null;
}>;

export interface TryEstimate {
  items: number;
  /** The ceiling: Sensei stops an item at this. */
  at_most_usd: number;
  /** From what the line's items cost before. Null when there are too few to tell. */
  about_usd: number | null;
  sentence: string;
}

/** `POST /api/lines/:line/try` */
export interface TryRequest {
  /** Issue numbers, 1 to 5. */
  items: number[];
  /** True: only say what it would cost. */
  estimate_only?: boolean;
}

export interface TryStarted {
  estimate: TryEstimate;
  /** Null when only the estimate was asked for. */
  try_id: string | null;
  sentence: string;
}

/** One step of the line, for one issue of a try. */
export interface TryStep {
  id: string;
  name: string;
  kind: StationKind;
  state: StationRunState;
  /** Seconds Sensei worked on it, once it is done. */
  seconds: number | null;
  /** The state in a word or three: `done`, `working`, `not asked in a try`. */
  words: string;
}

export interface TryItem {
  number: number;
  /** The item to open for the whole story. */
  item_id: string | null;
  ref: string;
  title: string | null;
  result: "working" | "would_open" | "stopped" | "failed" | "cancelled";
  sentence: string;
  station: string | null;
  change: Change | null;
  /** The proof from the step that made the change, such as "214 tests pass". From the last step that gave any when none made a change. */
  checked: string | null;
  /** What Sensei says of a check that does not prove the change: the tests that were there pass, and nothing checks the new code. Null when the check proves it, or there is none. */
  unproven: string | null;
  /** While it works: what the step it is at says it is doing. Null when the step has not said. */
  doing: string | null;
  /** While it works: when the step it is at began, to count from. */
  step_since: string | null;
  /** The steps of the line for this issue, in order. Empty until Genba has read them. */
  steps: TryStep[];
  /** What Sensei did, in the words of the step that made the change. Other people's text, cut short. */
  did: string | null;
  /** Why it was stopped or failed. Other people's text, cut short. */
  why: string | null;
}

/** `GET /api/tries/:id` */
export interface TryView {
  id: string;
  line: string;
  line_name: string;
  started_at: string;
  done: boolean;
  estimate: TryEstimate;
  cost_usd: number;
  seconds: number;
  source: LineSource;
  /** The stations as a try sees them: `on` counts the tried issues at each, `got_through` those that passed it, and `said` says it in words. */
  stations: (FloorStation & { said: string; got_through: number })[];
  items: TryItem[];
  summary: string;
  /** What an item costs from here on. */
  from_here: string;
  /** The state in one sentence: `It worked on 3 of 3 issues.` */
  headline: string;
  /** What that means, in one sentence. */
  means: string;
  /** What a try does not do, said once it has ended: nothing changed on GitHub. Null while it runs. */
  did_not: string | null;
  /** How long an issue of this line usually takes, when Genba has finished ones to go by. */
  usual: string | null;
  /** The one thing to do next, with what it does. Null while it runs. */
  next: PathAction | null;
  /** Whether the line is on by now. */
  line_on: boolean;
}

// ---------------------------------------------------------------- the path, and home

/** Where a link leads. The page makes the address. */
export type GoTo =
  | { page: "setup"; line: string | null }
  | { page: "try"; id: string }
  | { page: "item"; id: string }
  /** A line's own page. `tab`: its file (`rules`), what it may do (`may`) or its issues (`history`). Left out: the page itself. */
  | { page: "line"; id: string; tab?: "rules" | "may" | "history" }
  | { page: "needs_you"; at: string | null }
  /** The list of lines. */
  | { page: "lines" }
  /** Everything that ran. With a line, only its work. */
  | { page: "work"; line?: string }
  | { page: "url"; url: string };

/** The one thing to do next. */
export interface PathAction {
  /** The words on the button. */
  label: string;
  /** What pressing it does, in one sentence. */
  does: string;
  /** `turn_on`: the button opens the plan of turning the line on. `resume`: it starts a line that is paused again. `go`: it leads to `to`. */
  do: "go" | "turn_on" | "resume";
  to: GoTo;
  /** The level a person needs for it. Null: anyone who can see. */
  needs: "answer" | "change" | null;
}

export type PathStepId = "make" | "try" | "turn_on" | "give" | "decide" | "result";

export interface PathStep {
  id: PathStepId;
  /** `Try it`, `Turn it on`. */
  name: string;
  state: "done" | "now" | "ahead" | "skipped";
  /** What came of a step that is done: `Tried on 3 issues: 3 of 3 worked.` */
  said: string | null;
  /** Where its result is. */
  to: GoTo | null;
}

/** Where a line is on the way from being made to its first pull request. */
export type PathAt =
  | "no_line"
  | "problems"
  /** Sensei has a line of this name that this Genba did not send. Nothing is done to it from here until it is taken over. */
  | "elsewhere"
  | "made"
  | "trying"
  | "tried"
  | "tried_none"
  | "on"
  | "held"
  | "working"
  | "waiting"
  | "waiting_other"
  | "stopped"
  | "done";

export interface PathView {
  /** Null when there is no line yet. */
  line: string | null;
  line_name: string | null;
  at: PathAt;
  /** The state in one sentence. */
  headline: string;
  /** What it means, and what happens by itself when there is nothing to do. */
  means: string;
  /** The one thing to do. Null: nothing, and `means` says what happens by itself. */
  action: PathAction | null;
  /** A second, smaller way on. */
  second: PathAction | null;
  steps: PathStep[];
  /** One short line for the strip under the top bar: `Next: turn on Issues to pull requests.` */
  next: string;
  /** The issue the path is about now, when there is one. */
  item: HomeWork | null;
  /** The first pull request, once it is open. */
  pull: { number: number | null; url: string; word: string } | null;
  /** Once the path is complete: how to use the line from now on. */
  after: string[];
  /** Names this place on the path, so a browser can remember that a person hid it. */
  key: string;
}

/** A line in setup that is not the one the path is about. */
export interface PathRow {
  line: string;
  line_name: string;
  next: string;
  to: GoTo;
}

/** `GET /api/path` */
export interface PathResponse {
  /** Null: no line is in setup. */
  path: PathView | null;
  others: PathRow[];
  /** Lines in setup that are not listed. */
  more: number;
}

/** An issue that is being worked on. */
export interface HomeWork {
  item: ItemBrief;
  line_name: string;
  /** The name of the step it is at. */
  step: string | null;
  /** What that step says it is doing. Other people's text. */
  doing: string | null;
  /** When that step began, to count from. */
  since: string | null;
  /** The try it is of. Null: it is the line's own work. */
  try_id: string | null;
  /** In one sentence: `Build is working on it.` */
  sentence: string;
}

/** Something that ended. */
export interface HomeDid {
  item: ItemBrief;
  line_name: string;
  result: "pull_request" | "done" | "stopped" | "failed" | "cancelled";
  /** `Opened pull request #501`, `Stopped at Triage`. */
  words: string;
  /** Why it was stopped or failed. Other people's text. */
  why: string | null;
  pull: { number: number | null; url: string; word: string; fate: Fate } | null;
  try_id: string | null;
  at: string | null;
}

/** `GET /api/home` */
export interface HomeResponse extends PathResponse {
  /** How many lines there are. */
  lines: number;
  needs: {
    for_you: number;
    for_others: number;
    /** The first few, what waits longest first. */
    items: Need[];
    /** When nothing waits for you: what happens by itself. */
    idle: string;
  };
  working: {
    items: HomeWork[];
    more: number;
    /** When nothing is being worked on: what starts the next issue. */
    idle: string;
  };
  did: {
    items: HomeDid[];
    /** When nothing ended yet: what will be listed here. */
    idle: string;
  };
}

/** `POST /api/stop-all` */
export interface StopAllResult extends Done {
  paused: { line: string; name: string }[];
  /** What could not be paused, each with why. */
  could_not: { line: string; name: string; sentence: string }[];
  /** Items already at work. They finish. */
  still_working: number;
}

// ---------------------------------------------------------------- needs you

/** A small picture of a line: one dot a station. */
export type Dot = "done" | "working" | "asks" | "stopped" | "idle";

export type Need =
  | {
      kind: "item";
      /** The item's id. */
      id: string;
      line: string;
      line_name: string;
      since: string | null;
      sentence: string;
      dots: Dot[];
      item: ItemBrief;
      question: Question;
      waits_for: WaitsFor;
      /** True when its question can be handed to someone else. */
      can_ask: boolean;
    }
  | {
      kind: "line";
      /** The line's id. */
      id: string;
      line: string;
      line_name: string;
      since: string | null;
      sentence: string;
      dots: Dot[];
      stopped: StopView | null;
      /** On a server: set when it is not yours to act on. The word for who it is for: a name, or "an admin". */
      for_other?: string;
    }
  | {
      kind: "offer";
      /** The offer's id. */
      id: string;
      line: string;
      line_name: string;
      since: string | null;
      sentence: string;
      dots: Dot[];
      offer: OfferView;
      /** On a server: set when it is not yours to act on. */
      for_other?: string;
    }
  | {
      kind: "merge";
      /** `merge:` or `revert:` and the item's id. */
      id: string;
      line: string;
      line_name: string;
      since: string | null;
      sentence: string;
      dots: Dot[];
      item: ItemBrief;
      merge: MergeView;
      /** On a server: set when it is not yours to allow. */
      for_other?: string;
    };

/** `GET /api/needs-you` */
export interface NeedsYouResponse extends Page<Need> {
  demo: boolean;
  /** Of `total`: how many wait for you, and how many wait for someone else. The second come last in the list. */
  for_you: number;
  for_others: number;
}

// ---------------------------------------------------------------- numbers

export interface DayOut {
  /** `2026-12-04`, in this machine's time. */
  day: string;
  out: number;
  /** Of `out`, how many Sensei says were merged. Null when it does not say. */
  merged: number | null;
  sent_back: number;
  stopped: number;
}

/** `GET /api/numbers` */
export interface NumbersResponse {
  days: number;
  /** The line the numbers are of. Null: all lines. */
  line: string | null;
  lines: { id: string; name: string }[];
  out_each_day: DayOut[];
  spend_each_day: { day: string; usd: number }[];
  where_items_go: {
    came_in: number;
    stations: { name: string; reached: number; stopped_here: number }[];
    came_out: number;
    merged: number | null;
  };
  cost_of_a_pull_request: {
    typical_usd: number | null;
    each_day: { day: string; usd: number | null }[];
    /** `merged` when Sensei says which were merged, else every pull request opened. */
    counts: "merged" | "opened";
    sentence: string;
  };
  where_the_time_goes: {
    working_s: number;
    waiting_for_a_person_s: number;
    waiting_to_start_s: number;
    sentence: string;
  };
  /** What became of the pull requests, for each line that opened one. */
  pull_requests: {
    /** False when this Sensei does not say what became of a pull request. */
    known: boolean;
    opened: number;
    merged: number;
    /** Closed without merging. */
    closed: number;
    /** Still open. `checks_failing` are among them. */
    open: number;
    checks_failing: number;
    /** Opened, and Sensei has not said what became of it. */
    not_known: number;
    /** Of those merged: reverted afterwards. Null when this Sensei does not say. */
    reverted: number | null;
    /** The lines that opened the most, a few. */
    lines: { id: string; name: string; opened: number; merged: number; closed: number; open: number; checks_failing: number; not_known: number; reverted: number }[];
    /** How many more lines opened one and are not listed. */
    more_lines: number;
    sentence: string;
  };
  /** What the numbers are built from, said plainly. */
  built_from: { items: number; sentence: string };
  /** Set when there is nothing to count: why, and what fills the page. */
  /** `line`: the one line the action is about, when it is about one. */
  empty: { headline: string; means: string; action: PathAction | null; line?: { id: string; name: string } } | null;
  /** Tries are not counted. How many were run, a sentence that says so, and the newest few to open. */
  tries: { count: number; sentence: string; newest: TryRow[] };
}

// ---------------------------------------------------------------- sources

export interface SourceView {
  id: string;
  kind: string;
  /** `acme/app` */
  where: string;
  url: string;
  state: "connected" | "lapsed";
  can: { read: boolean; start: boolean; write_back: boolean };
  why: string | null;
  /** The lines that take work from here. */
  lines: { id: string; name: string }[];
}

/** `GET /api/sources` */
export interface SourcesResponse {
  /** False when this Sensei cannot list sources yet. */
  have: boolean;
  sentence: string | null;
  sources: SourceView[];
  /** Kinds of source that are not here yet. */
  later: { kind: "linear" | "jira"; name: string; sentence: string }[];
}

/** `GET /api/sources/:id/shape` */
export interface SourceShape {
  labels: { name: string; color: string | null }[];
  /** The labels of this repository that already start a line on Sensei, with the name of what each starts. Sensei keeps a label to one. */
  starts: { label: string; by: string }[];
  columns: string[];
  assignees: string[];
}

export interface SourceItem {
  number: number;
  /** Other people's text. */
  title: string;
  url: string;
  labels: string[];
  assignees: string[];
  author: string | null;
  /** False: a line would not start on it, and `why_not` says why. */
  may_start: boolean;
  why_not: string | null;
  comments: number;
  created_at: string | null;
  updated_at: string | null;
  /** The item a line already has at work on it. */
  item_id: string | null;
}

/** `GET /api/sources/:id/items/:number` */
export interface SourceItemPreview extends SourceItem {
  /** Other people's text. */
  body: string;
  comments_text: { author: string | null; body: string }[];
}

// ---------------------------------------------------------------- settings

export interface TelemetryState {
  on: boolean;
  /** What turned it off, when it is off. */
  off_by: "GENBA_TELEMETRY" | "DO_NOT_TRACK" | "switch" | null;
  /** False when the environment turned it off: the switch cannot turn it on again. */
  can_switch: boolean;
  /** True in a demo: events are kept here and never sent. */
  never_sent: boolean;
  sentence: string;
  /** A random id of this copy of Genba. It is not tied to a person. */
  install: string;
  recorded: number;
  sent: number;
  waiting: number;
  dropped: number;
  last_sent_at: string | null;
}

export type SentState = "sent" | "waiting" | "dropped" | "kept_here";

export interface TelemetryEventView extends TelemetryEvent {
  sent: SentState;
}

/** `GET /api/telemetry` */
export interface TelemetryResponse extends Page<TelemetryEventView> {
  state: TelemetryState;
}

/** `PUT /api/telemetry` */
export interface TelemetrySwitch {
  on: boolean;
}

/** `POST /api/telemetry/seen` : the pages say what was looked at, never what was on it. */
export type SeenRequest = { page: PageName } | { error: string };

/** `GET /api/settings` */
export interface SettingsResponse {
  where: Session["where"];
  sign_in: SignIn;
  /** On one machine neither is there, and the sentence says so. On a server both are, and `GET /api/team` holds them. */
  team: { available: boolean; sentence: string };
  server: { available: boolean; sentence: string };
  limits: { line: string; name: string; limits: LineLimits }[];
  line_files: {
    id: string;
    file: string;
    name: string | null;
    problems: Problem[];
    sync: SyncState;
  }[];
  data: { folder: string; sentence: string; /** True when the notes were written by a newer Genba. */ newer: boolean };
  /** Set when the lines are kept in a repository the server reads. */
  lines_kept_in?: { where: string; sentence: string; read_at: string | null; problem: string | null };
  /** The rules Genba goes by, with their numbers. */
  rules: {
    stop: { after: number; sentence: string };
    offer: { after: number; least: number; most: number; sentence: string };
  };
  telemetry: TelemetryState;
}

/** `PATCH /api/settings/rules` */
export interface RulesRequest {
  offer_after: number;
}

// ---------------------------------------------------------------- the stream

/**
 * What changed, so a page reads again only what it shows:
 * `floor`, `needs_you`, `numbers`, `sources`, `settings`, `session`,
 * `abilities`, `telemetry`, `line:<id>`, `item:<id>`, `try:<id>`.
 */
export type Topic = string;

/** `GET /api/events`: each is sent as an event named by its `type`. */
export type StreamEvent =
  | { type: "hello"; demo: boolean; version: string }
  | { type: "change"; topics: Topic[]; at: string };
