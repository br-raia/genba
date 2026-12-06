/**
 * What a line is, once its file under `lines/` has been read. The server
 * builds these from the YAML; the pages only read them.
 */

/**
 * How much a line may do. With `merge` the line opens pull requests as with
 * `open_pull_requests`, and the merge of each is offered to a person in
 * Needs you. A line never merges by itself.
 */
export type May = "propose_only" | "open_pull_requests" | "merge";

export type StartsWhen =
  | { kind: "issue_labeled"; label: string }
  | { kind: "schedule"; when: string; timezone: string | null }
  | { kind: "by_hand" };

/** A field of an input or an output: `text`, `number`, `boolean`, `list`, `object`, `any`, or a choice `a | b`. */
export type FieldType = string;

/** A station Sensei works: one step of the line's agent. */
export interface AgentStation {
  kind: "agent";
  id: string;
  name: string;
  instructions: string;
  /** In words. Null means the station always passes. */
  passes_when: string | null;
  changes_repo: boolean;
  /** As written in the file. Null means Genba hands on the item and what the station before made. */
  input: Record<string, string> | null;
  /** Extra fields the station hands on. Only on a station that does not change the repository. */
  output: Record<string, FieldType> | null;
  /** The command that tests a change. Only on a station that changes the repository. */
  check: string | null;
  /**
   * Whether the pull request opens as a draft. Only on a station that changes the repository.
   * When the file does not say: ready for review if the station right after is a person, a draft otherwise.
   */
  draft: boolean;
  /** A fixed branch. Only on a line that starts on a schedule. */
  branch: string | null;
}

/** A person approves the change of the station before it, before anything is pushed. */
export interface PersonStation {
  kind: "person";
  id: string;
  name: string;
}

export type Station = AgentStation | PersonStation;

export interface Limits {
  at_once: number;
  /** Dollars. Null means no limit of its own. */
  a_day: number | null;
  a_month: number | null;
  an_item: number | null;
}

/** Who a line asks, as its file names them: `asks:` on the line or on a station. */
export interface Ask {
  /** The id of the station it is written on. Null: on the line, for every station that names nobody. */
  station: string | null;
  /** The person's name as written, or their id. */
  name: string;
  /** The line of the file it is written on. */
  line: number | null;
}

export interface Line {
  /** The file's name without its ending: stable, and what Sensei's names are made from. */
  id: string;
  /** Where the file is, from the folder Genba runs in: `lines/issues-to-prs.yaml`. */
  file: string;
  name: string;
  /** `owner/name` on GitHub. */
  repo: string;
  starts_when: StartsWhen;
  stations: Station[];
  limits: Limits;
  may: May;
  /** Who is asked. Left out when the file names nobody. It changes nothing on Sensei by itself. */
  asks?: Ask[];
}

/** Something wrong in a file a person can open, with the line to look at. */
export interface Problem {
  /** The line in the file, counted from 1. Null when it is about the whole file. */
  line: number | null;
  sentence: string;
}
