/**
 * Genba saying no, with a reason a person can read. The API turns it into
 * `{error: {code, sentence}}`; the command prints the sentence.
 */
import type { Problem } from "./shared/lines.js";
import { SenseiProblem } from "./sensei/errors.js";

export class Refusal extends Error {
  readonly code: string;
  /** The HTTP status the API answers with. */
  readonly status: number;
  readonly problems?: Problem[];

  constructor(code: string, sentence: string, status = 400, problems?: Problem[]) {
    super(sentence);
    this.name = "Refusal";
    this.code = code;
    this.status = status;
    this.problems = problems;
  }
}

export const notFound = (what: string): Refusal => new Refusal("not_found", `Genba does not have ${what}.`, 404);

export const notSignedIn = (): Refusal =>
  new Refusal("not_signed_in", "Genba has no Sensei key yet. Save a key in Settings.", 409);

/** What to tell a person about anything that was thrown. Never a stack trace. */
export function explain(thrown: unknown): { code: string; sentence: string; status: number; problems?: Problem[] } {
  if (thrown instanceof Refusal) {
    return { code: thrown.code, sentence: thrown.message, status: thrown.status, problems: thrown.problems };
  }
  if (thrown instanceof SenseiProblem) {
    // 502: Genba is fine, the service behind it said no.
    const code = thrown.status === 0 ? "sensei_unreachable" : `sensei_${thrown.code}`;
    return { code, sentence: thrown.message, status: thrown.status === 0 ? 503 : 502 };
  }
  return { code: "genba_problem", sentence: "Genba had a problem of its own. Try again.", status: 500 };
}
