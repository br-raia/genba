/**
 * What a person may do in a Genba on a server, for the server and the
 * pages alike. There are three levels, each holding the one before.
 *
 * A level follows the person's role on Sensei. An admin of the project can
 * lower a developer here to seeing only. Nobody is raised above what Sensei
 * says, and an admin on Sensei is not lowered here.
 */

export type PersonLevel = "see" | "answer" | "change";

export const PERSON_LEVELS: readonly PersonLevel[] = ["see", "answer", "change"];

/** How far up a level is: 1 to 3. */
export const levelRank = (level: PersonLevel): number => PERSON_LEVELS.indexOf(level) + 1;

export const mayDo = (has: PersonLevel, needs: PersonLevel): boolean => levelRank(has) >= levelRank(needs);

/** The level Sensei's answer gives a person, before anyone lowered it. */
export function levelOnSensei(can: { change: boolean; admin: boolean } | null | undefined): PersonLevel {
  if (can?.admin) return "change";
  if (can?.change) return "answer";
  return "see";
}

/** The level a person has here: what Sensei says, or seeing only when an admin lowered a developer. */
export function levelHere(onSensei: PersonLevel, lowered: boolean): PersonLevel {
  return lowered && onSensei === "answer" ? "see" : onSensei;
}

/** One word for a level, and what it allows, as the pages say them. */
export const LEVEL_WORDS: Record<PersonLevel, { word: string; allows: string }> = {
  see: { word: "Sees", allows: "Sees every page and changes nothing." },
  answer: { word: "Answers", allows: "Answers what waits and gives a line an issue." },
  change: { word: "Changes", allows: "Changes lines, limits and what people may do." },
};

/** Who has a level on Sensei, as a role. */
export const LEVEL_ROLE: Record<PersonLevel, string> = {
  see: "Any other role on Sensei",
  answer: "A developer on Sensei",
  change: "An admin on Sensei",
};

/** What a person reads when the level they have is not enough. `admins` are the names of people who can. */
export function refusalWords(needs: PersonLevel, lowered: boolean, admins: string[]): string {
  const named = admins.slice(0, 2);
  const who = named.length === 0 ? "" : named.length === 1 ? ` ${named[0]} is one.` : ` ${named[0]} and ${named[1]} are.`;
  if (needs === "change") return `Only an admin of the project on Sensei can do this.${who}`;
  if (lowered) return `An admin set you to see only here. Ask an admin to change it back.${who}`;
  return "You can see this Genba and change nothing in it. A developer or an admin of the project on Sensei can do this.";
}

/** `GET /api/session` on a server: who looks at the page. */
export interface Viewer {
  id: string;
  name: string | null;
  role: string | null;
  level: PersonLevel;
  /** True: an admin lowered this person here. */
  lowered: boolean;
}

/** A person on the Team and server page. */
export interface TeamPersonView {
  id: string;
  /** The name to show: the person's, or what stands in for a person with none. */
  label: string;
  role: string | null;
  level: PersonLevel;
  /** What Sensei alone would give. */
  on_sensei: PersonLevel;
  lowered: boolean;
  you: boolean;
  /**
   * `in`: signed in here. `before`: signed in here, before their role on
   * Sensei became one that answers nothing; they see only, until their key
   * cannot be made new. `again`: was signed in, and is asked to sign in
   * again. `never`: has not signed in here. `cannot`: their role on Sensei
   * answers nothing, so Sensei does not let them sign in here.
   */
  signed: "in" | "before" | "again" | "never" | "cannot";
  /** True: the one looking may lower this person, or put them back. */
  can_lower: boolean;
  /** Why not, when the one looking is an admin and still cannot. */
  why_not: string | null;
  /** The lines that ask this person. */
  asked_by: string[];
}

/** A line and who it asks, for the picture of who is asked. */
export interface AsksView {
  line: string;
  name: string;
  /** The person the line names, and whether Sensei has them. */
  asks: { said: string; /** The station's name. Null: the whole line. */ station: string | null; person: string | null; label: string | null; problem: string | null }[];
}

/** `GET /api/team` */
export interface TeamResponse {
  people: TeamPersonView[];
  /** How many people there are in all. The list holds at most 200. */
  total: number;
  counts: Record<PersonLevel, number> & { signed_in: number };
  asks: AsksView[];
  server: {
    address: string;
    version: string;
    sensei: string;
    project: string | null;
    /** Whether Sensei takes the server's own key. */
    key: { ok: boolean; sentence: string };
    lines: {
      kept: "folder" | "git";
      /** The folder on the volume, or the repository's address without anything secret. */
      where: string;
      branch: string | null;
      read_at: string | null;
      /** Why the last reading failed. Null: it did not. */
      problem: string | null;
      count: number;
    };
    behind_proxy: boolean;
    /** Set when the secret changed and everyone was signed out. */
    notice: string | null;
  };
}

/** `POST /api/team/people/:id/level` */
export interface LowerRequest {
  /** `see`: lower this developer to seeing only. `answer`: put them back to what Sensei says. */
  level: "see" | "answer";
}
