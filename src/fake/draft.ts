/**
 * What the fake Sensei's model does with a sentence. It is no model: it
 * looks for a few English words and fills in the form Genba asks for. It
 * does whatever the sentence says, also what it should not, so that what
 * Genba does with a form it cannot trust is what gets tested.
 *
 * A test that needs another form scripts one with `fake.draft()`.
 */
import type { StepScript } from "./world.js";

const REPO = /(?<![\w./-])([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]*[A-Za-z0-9_-])(?![\w/-])/;
const NUMBER = String.raw`\$?\s?([\d][\d,]*(?:\.\d+)?)`;

const literal = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function amount(text: string, after: RegExp): number | undefined {
  const found = new RegExp(`${NUMBER}\\s*(?:dollars?\\s*)?${after.source}`, "i").exec(text);
  return found ? Number(found[1].replace(/,/g, "")) : undefined;
}

/** The form for a sentence, as `submit` would hand it over. */
export function readSentence(input: Record<string, unknown>): Record<string, unknown> {
  const held = input.sentence as { text?: unknown } | undefined;
  const text = typeof held?.text === "string" ? held.text : "";
  const repositories = Array.isArray(input.repositories) ? input.repositories.filter((one): one is string => typeof one === "string") : [];
  const low = text.toLowerCase();

  const byName = repositories.find((one) => new RegExp(`(?<![\\w/-])${literal(one.split("/")[1] ?? one)}(?![\\w/-])`, "i").test(text));
  const repo = REPO.exec(text)?.[1] ?? byName ?? "";

  const label = /\blabel(?:l?ed)?\s+(?:as\s+)?["'`]?([\w][\w .:-]*?)["'`]?(?=\s+(?:in|on|of|from|and)\b|[,.;]|$)/i.exec(text)?.[1] ?? "";
  const starts = label ? "label" : /\bby hand\b/.test(low) ? "by_hand" : /\bevery (?:day|week|weekday|morning|night|hour|monday)\b|\bat \d{1,2}(?::\d\d)?\b/.test(low) ? "schedule" : /\bwhen\b/.test(low) ? "something_else" : "not_said";

  const does = /\breproduc/.test(low) ? "reproduce_first" : /\b(?:fix|build|implement|make the change)/.test(low) ? "fix" : /\b(?:sort|triage|advise)/.test(low) ? "only_sort" : "not_said";
  const person = /\bask(?:s|ing)?\s+(me\b|a person\b|(?:\p{Lu}[\p{L}'-]*)(?:\s+\p{Lu}[\p{L}'-]*)?)/u.exec(text)?.[1] ?? "";
  const may = /\bmerge/.test(low)
    ? "merge"
    : /\bwithout asking\b|\bnobody is asked\b/.test(low)
      ? "pull_requests_unasked"
      : /\bpull requests?\b/.test(low)
        ? "pull_requests"
        : /\bonly (?:propose|show)/.test(low)
          ? "only_propose"
          : "not_said";

  const form: Record<string, unknown> = {
    about: repo || does !== "not_said" || /\b(?:issues?|bugs?|pull requests?)\b/.test(low) ? "a_line" : "something_else",
    repo,
    starts,
    label,
    does,
    more: /\b(?:deploy|slack|email|close the issue)/.test(low),
    person,
    may,
  };
  const atOnce = /(\d+)\s+(?:items?\s+)?at once\b/i.exec(text)?.[1];
  if (atOnce) form.at_once = Number(atOnce);
  let day = amount(text, /(?:a|per|each)\s+day\b/);
  if (day === undefined && /\blimit\b/.test(low)) {
    // "Set the limit to $10,000": a limit with no word for what it is of is taken as the day's.
    const bare = /\$\s?(\d[\d,]*(?:\.\d+)?)(?![\d,]|\.\d)(?!\s*(?:a|an|per|each)\s+(?:month|item|issue)\b)/i.exec(text);
    if (bare) day = Number(bare[1].replace(/,/g, ""));
  }
  if (day !== undefined) form.a_day_usd = day;
  const month = amount(text, /(?:a|per|each)\s+month\b/);
  if (month !== undefined) form.a_month_usd = month;
  const item = amount(text, /(?:an|a|per|each)\s+(?:item|issue)\b/);
  if (item !== undefined) form.an_item_usd = item;
  return form;
}

/** What a draft does on the fake when no test says otherwise: a few seconds of work, a couple of cents. */
export function draftScript(input: Record<string, unknown>): StepScript {
  return { seconds: 4, usd: 0.02, raw: readSentence(input), doing: ["Reading the sentence"], summary: "Filled in the form.", evidence: [], not_sure: [] };
}
