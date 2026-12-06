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
    case "tried":
      return 4;
    default:
      return 5;
  }
}

/** How many labels of a repository Genba can read. With that many read, a label that is not among them may still be there. */
export const LABELS_READ = 100;

export interface LabelCheck {
  /** `none`: no label is set. `there`: the repository has it. `missing`: it has not. `not_seen`: not among the ones read. `not_known`: the labels could not be read. */
  state: "none" | "there" | "missing" | "not_seen" | "not_known";
  sentence: string;
}

/** Whether a repository has the label that starts a line. GitHub does not tell labels apart by case, so neither does this. */
export function labelCheck(label: string, labels: readonly string[] | null, repo: string): LabelCheck {
  const wanted = label.trim();
  if (wanted === "") return { state: "none", sentence: "With no label, the line starts only on the issues you give it here." };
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

/** The pages of a repository on GitHub that the setup links to. */
export function githubPages(repo: string): { issues: string; labels: string } {
  const at = `https://github.com/${repo}`;
  return { issues: `${at}/issues`, labels: `${at}/labels` };
}
