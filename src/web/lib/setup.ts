/**
 * What the setup of a line works out from what it was given: which of its
 * five steps is the one to do, and what to say about the label that starts
 * the line. Plain functions, so their answers are held by tests.
 */
import type { PathAt } from "../../shared/api.js";

/** The steps of the setup, in order: repository, what the line does, try it, turn it on, give it an issue. */
export type SetupStep = 1 | 2 | 3 | 4 | 5;

/** The step a saved line is at. A line that is saved is past the first two. */
export function setupStep(at: PathAt): SetupStep {
  switch (at) {
    case "no_line":
      return 1;
    case "made":
    case "problems":
    case "trying":
    case "tried_none":
      return 3;
    // A line Sensei has from another Genba is taken over where a line is turned on.
    case "tried":
    case "elsewhere":
      return 4;
    default:
      return 5;
  }
}

/** How many labels of a repository Genba can read. With that many read, a label that is not among them may still be there. */
export const LABELS_READ = 100;

export interface LabelCheck {
  /**
   * `none`: no label is set. `there`: the repository has it. `missing`: it has not. `not_seen`: not among the ones read.
   * `not_known`: the labels could not be read. `taken`: something on Sensei already starts from it in this repository.
   */
  state: "none" | "there" | "missing" | "not_seen" | "not_known" | "taken";
  sentence: string;
}

/**
 * Whether a repository has the label that starts a line. GitHub does not tell labels apart by case, so neither does this.
 * `taken`: the labels that already start something on Sensei, given for a line that is not made yet.
 */
export function labelCheck(label: string, labels: readonly string[] | null, repo: string, taken: readonly { label: string; by: string }[] = []): LabelCheck {
  const wanted = label.trim();
  if (wanted === "") return { state: "none", sentence: "With no label, the line starts only on the issues you give it here." };
  // Sensei keeps a label to one line in a repository, whatever its case. Said before the line is saved, and not when it is turned on.
  const other = taken.find((one) => one.label.toLowerCase() === wanted.toLowerCase());
  if (other) return { state: "taken", sentence: `Sensei already has a line named ${other.by} that starts from the label ${wanted} in ${repo}, and one label starts one line. Give this line another label, or none.` };
  if (labels === null) return { state: "not_known", sentence: `Genba could not read the labels of ${repo}. Check on GitHub that it has the label ${wanted}.` };
  if (labels.some((one) => one.toLowerCase() === wanted.toLowerCase())) return { state: "there", sentence: `${repo} has the label ${wanted}.` };
  if (labels.length >= LABELS_READ) {
    return { state: "not_seen", sentence: `${wanted} is not among the first ${LABELS_READ} labels of ${repo}, which is all Genba can read. Check it on GitHub.` };
  }
  return { state: "missing", sentence: `${repo} has no label ${wanted} yet. Make it on GitHub, or pick a label it has. Genba cannot make one.` };
}

/** The numbers typed into a field, as up to `most` issue numbers, each once. */
export function typedIssues(text: string, most: number): number[] {
  return [...new Set(text.split(/[\s,#]+/).filter((one) => /^\d+$/.test(one)).map(Number))].filter((one) => one > 0).slice(0, most);
}

/**
 * What a button that starts work on ticked issues says. With none ticked
 * it cannot be pressed, so it says what to do first instead of what it
 * would do.
 */
export function startWords(verb: "Try it on" | "Start on", items: readonly number[]): string {
  if (items.length === 0) return "Tick an issue first";
  return `${verb} ${items.length === 1 ? (verb === "Start on" ? `#${items[0]}` : "1 issue") : `${items.length} issues`}`;
}

/** What a browser keeps of the first two steps of a setup, until the line is saved. */
export interface KeptSetup {
  focus: 1 | 2;
  /** The id of the repository picked. Null: none was. */
  source: string | null;
  repoTyped: string;
  shape: string;
  /** Null: the label of the shape, untouched. */
  label: string | null;
  /** Null: the name of the shape, untouched. */
  name: string | null;
}

export const SETUP_KEY = "genba.setup";

const short = (value: unknown, most: number): string | null => (typeof value === "string" ? value.slice(0, most) : null);

/** Reads what the browser kept. Anything it cannot read is nothing kept. */
export function keptSetupOf(kept: string | null): KeptSetup | null {
  try {
    // Anything that is not an object has no shape, and so is nothing kept.
    const read = (JSON.parse(kept ?? "null") ?? {}) as Partial<Record<keyof KeptSetup, unknown>>;
    const shape = short(read.shape, 40);
    if (!shape) return null;
    return { focus: read.focus === 2 ? 2 : 1, source: short(read.source, 200), repoTyped: short(read.repoTyped, 200) ?? "", shape, label: short(read.label, 100), name: short(read.name, 80) };
  } catch {
    return null;
  }
}

/** Whether a person chose anything yet: a setup nobody touched is not worth keeping, or saying anything about. */
export function setupTouched(kept: KeptSetup, firstShape = "fix-it"): boolean {
  return kept.focus === 2 || kept.source !== null || kept.repoTyped.trim() !== "" || kept.shape !== firstShape || kept.label !== null || kept.name !== null;
}

/** The pages of a repository on GitHub that the setup links to. */
export function githubPages(repo: string): { issues: string; labels: string } {
  const at = `https://github.com/${repo}`;
  return { issues: `${at}/issues`, labels: `${at}/labels` };
}
