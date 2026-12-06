/**
 * What went wrong when Genba asked Sensei, as one sentence a person can
 * read. Nothing here carries a stack trace or the key.
 */
import { SenseiError } from "@senselab-ai/sensei";
import { MERGE_REFUSALS } from "./merge.js";

/** Sentences for the codes Sensei answers with. The fallback is by status. */
const BY_CODE: Record<string, string> = {
  unauthenticated: "Sensei did not get a key. Save a key in Settings.",
  invalid_api_key: "Sensei did not accept the key. Save a new key in Settings.",
  not_a_sensei_key: "This is a SenseLab key, not a Sensei key. Make a Sensei key and save it in Settings.",
  credits_used_up: "The credit on Sensei is used up. Add credit on Sensei, then try again.",
  sensei_not_started: "Sensei is not started on this account. Start it on the Sensei dashboard.",
  too_many_runs: "Sensei is already working on as many issues as it allows at once. Try again when one ends.",
  run_not_found: "Sensei does not have this piece of work.",
  agent_not_found: "Sensei does not have this line. Turn the line on again.",
  run_not_waiting: "This issue is not waiting for an answer any more.",
  nothing_to_approve: "There is no change to open. Say what to change instead.",
  run_finished: "The work on this issue has finished, so it cannot hear you.",
  run_waiting: "This issue waits for an answer. Answer it instead.",
  nothing_working: "No step is working on this issue now.",
  several_working: "Several steps are working on this issue at once. Open the step and say it there.",
  too_many_unread: "The step has not read what you said before. Wait until it has.",
  missing_text: "Say what to change.",
  text_too_long: "That is too long for Sensei to take. Make it shorter.",
  run_not_finished: "The work on this issue has not finished yet.",
  schedule_not_found: "Sensei does not have this line's schedule. Turn the line on again.",
  too_many_schedules: "The account has as many schedules as Sensei allows. Remove one on Sensei first.",
  invalid_schedule: "Sensei could not read when this line should start. Write it as \"every weekday at 09:00\".",
  rule_not_found: "Sensei does not have this line's rule. Turn the line on again.",
  source_not_found: "Sensei does not have this repository as a source. Connect it on Sensei.",
  item_not_found: "There is no open issue with that number in the repository.",
  invalid_cursor: "Genba asked Sensei for a page it does not have. Load the list again.",
  source_lapsed: "Sensei has no access to the repository now. Connect it again on Sensei, then try again.",
  source_unreachable: "GitHub did not answer Sensei. Try again in a moment.",
  source_refused: "GitHub would not show this to Sensei. Check what the repository is connected with on Sensei.",
  sources_unavailable: "This Sensei cannot reach repositories at all.",
  source_cannot_start: "Sensei cannot start work from this repository. Connect it through Sensei's GitHub App.",
  label_taken: "Another rule on Sensei already starts from this label in this repository. Give the line another label.",
  too_many_rules: "The project has as many rules as Sensei allows, which is 20. Turn a line off first.",
  invalid_items: "Give 1 to 5 different issue numbers.",
  item_refused: "Sensei will not work on an issue written by someone who cannot push to the repository.",
  missing_person: "Pick who to ask.",
  invalid_note: "The note is too long. Keep it to 500 characters.",
  person_not_found: "Sensei does not have this person any more. Pick someone else.",
  person_cannot_answer: "This person cannot answer a line's questions on Sensei. Pick someone who can.",
  asked_too_often: "This question was handed on five times. It must be answered now.",
  body_too_large: "That is too much for Sensei to take at once. Make it shorter.",
  invalid_json: "Sensei could not read what Genba sent. Try again.",
  rule_cannot_start: "Sensei no longer has what this line's rule starts. Turn the line on again.",
  ...MERGE_REFUSALS,
};

export class SenseiProblem extends Error {
  /** The HTTP status, or 0 when Sensei was not reached. */
  readonly status: number;
  readonly code: string;
  /** True when it may work on a later try: the network, a busy or broken service. */
  readonly passing: boolean;
  /** What Sensei said itself, cut, when Genba says a sentence of its own for the code. Other people's text. */
  readonly said: string | null;

  constructor(status: number, code: string, sentence: string, said: string | null = null) {
    super(sentence);
    this.name = "SenseiProblem";
    this.status = status;
    this.code = code;
    this.said = said;
    this.passing = status === 0 || status === 429 || status >= 500;
  }

  /** True when the route or the key of a body is not there: an older Sensei. */
  get missing(): boolean {
    return this.status === 404 || this.status === 405;
  }
}

function clean(text: string, secret: string): string {
  const cut = text.replace(/\s+/g, " ").trim().slice(0, 300);
  return secret ? cut.split(secret).join("[key]") : cut;
}

/**
 * Turns anything thrown while calling Sensei into a `SenseiProblem`.
 * `secret` is the key: it is cut out of whatever Sensei or the network said.
 */
export function toProblem(thrown: unknown, secret: string): SenseiProblem {
  if (thrown instanceof SenseiProblem) return thrown;
  if (thrown instanceof SenseiError && thrown.status > 0) {
    const code = thrown.code ?? `http_${thrown.status}`;
    const known = thrown.code ? BY_CODE[thrown.code] : undefined;
    // `item_not_found` and the like come with a status that says "try again" on some routes: the code says more.
    if (known) return new SenseiProblem(thrown.status, code, known, clean(thrown.message, secret) || null);
    if (thrown.status === 401) return new SenseiProblem(401, code, BY_CODE.invalid_api_key);
    if (thrown.status === 404) return new SenseiProblem(404, code, "Sensei does not have this.");
    if (thrown.status === 429) return new SenseiProblem(429, code, "Sensei is busy. Try again in a moment.");
    if (thrown.status >= 500) return new SenseiProblem(thrown.status, code, "Sensei had a problem. Try again in a moment.");
    const said = clean(thrown.message, secret);
    return new SenseiProblem(thrown.status, code, said ? `Sensei refused: ${said}` : "Sensei refused the request.");
  }
  // Anything else never reached Sensei: no network, a closed socket, a bad address.
  return new SenseiProblem(0, "unreachable", "Genba cannot reach Sensei. Check the connection.");
}
