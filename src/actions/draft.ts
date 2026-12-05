/**
 * A line drafted from a sentence: asking Sensei for the draft, waiting for
 * it, and handing it to the person who asked. `lines/draft.ts` holds what
 * is sent and how what comes back is checked.
 *
 * One call starts a draft: `POST /v1/runs` with a definition that has no
 * name, so Sensei saves nothing, and a limit of a quarter of a dollar. It
 * goes out with the key of the person who asked. A draft is kept in memory
 * only, one for each person, and nobody else is shown it. Nothing is
 * written to disk until that person makes the line, the way every line is
 * made: `createLine`.
 */
import { randomUUID } from "node:crypto";
import type { Context } from "../engine/context.js";
import type { Engine } from "../engine/engine.js";
import { money } from "../floor/lines.js";
import { NO_NAME, readPeople } from "../floor/people.js";
import { checkDraft, draftRun, oneRow, sentenceProblem, type DraftHas } from "../lines/draft.js";
import { notFound, notSignedIn, Refusal } from "../refusal.js";
import { toProblem } from "../sensei/errors.js";
import { isFinished, type Run } from "../sensei/types.js";
import type { DraftLine, DraftRequest, DraftState, DraftsView, DraftView } from "../shared/api.js";
import { DRAFT_AT_MOST_USD, DRAFT_LONGEST, DRAFTED_SAYS } from "../shared/draft.js";

/** How long Genba waits for a draft before it stops the run. */
export const DRAFT_WAIT_MS = 90_000;
/** How long Genba then waits for Sensei to say the run has stopped, and what it cost. A run at work stops at its next step, not at once. */
export const DRAFT_STOP_MS = 10_000;
/** A run that has waited this long for a computer says so. Every run waits a moment for one. */
export const DRAFT_QUEUED_MS = 10_000;
/** Sensei is asked how the draft is doing at most this often, however often a page asks Genba. */
export const DRAFT_LOOK_MS = 1000;
/** A draft nobody kept is forgotten after this long. */
export const DRAFT_KEPT_MS = 30 * 60_000;

/** What a person is told when no draft can be made. Each ends with what there is instead. */
export const DRAFT_SAYS = {
  // Sensei looks at the limit between two calls of the model, so a draft can end a little past it. "At most" would not be true.
  cost: `Sensei stops a draft at ${money(DRAFT_AT_MOST_USD)}.`,
  working: "Sensei is drafting the line.",
  // Sensei gives every run a computer, also one that only reads a sentence, and has a few of them.
  queued: "Sensei has no computer free yet. The draft starts when one is.",
  stopping: "Genba is stopping the draft.",
  drafted: DRAFTED_SAYS.plain,
  drafted_noted: DRAFTED_SAYS.noted,
  drafted_no_repo: DRAFTED_SAYS.no_repo,
  not_a_line: "That does not read as a line of work. Say where the work comes from and what to do with it.",
  unreadable: "Sensei did not hand back a draft Genba could read. Try again, or pick a starting point below.",
  failed: "Sensei could not draft the line. Try again, or pick a starting point below.",
  limit: "Sensei stopped the draft at its limit before it was done. Try again, or pick a starting point below.",
  no_credit: "The credit on Sensei ran out, so there is no draft. Add credit on Sensei, or pick a starting point below.",
  slow: "Sensei took too long to draft the line, so Genba stopped it. Try again, or pick a starting point below.",
  no_computer: "Sensei had no computer free for the draft, so Genba stopped it. Try again in a moment, or pick a starting point below.",
  unreachable: "Genba cannot reach Sensei, so it cannot draft a line now. Pick a starting point below.",
  role: "Your role on Sensei cannot start work, so Genba cannot draft a line for you. Pick a starting point below.",
  already: "Genba is drafting a line for you already. Wait for it to come back.",
} as const;

type Result = "ok" | "not_enough" | "not_a_line" | "unreadable" | "failed" | "slow" | "not_started";

/** The reasons Sensei gives for a run it stopped at one of its limits. */
const AT_LIMIT = ["budget_usd", "budget_minutes", "budget_steps"];

/** The code a failed run's error starts with, as Sensei writes one: `budget_steps`, `budget_minutes during setup`, `no_action`. */
function codeOf(error: unknown): string | null {
  return typeof error === "string" ? (/^[a-z][a-z0-9_]{0,39}/.exec(error)?.[0] ?? null) : null;
}

/** What a person is told about a run that did not end with a form. */
function whyFailed(code: string | null): string {
  if (code !== null && AT_LIMIT.includes(code)) return DRAFT_SAYS.limit;
  if (code === "out_of_credits") return DRAFT_SAYS.no_credit;
  return DRAFT_SAYS.failed;
}

interface Held {
  id: string;
  /** The person it is for, by their id on Sensei. Empty on one machine, where there is one person. */
  owner: string;
  said: string;
  has: DraftHas;
  run: string;
  started_ms: number;
  looked_ms: number;
  state: DraftState;
  sentence: string;
  cost_usd: number | null;
  line: DraftLine | null;
  /** Set once Genba told Sensei to stop the run and Sensei has not said yet that it stopped: when, how it is counted, and what is said. */
  stopping?: { since_ms: number; result: Result; sentence: string };
}

/** The drafts a Genba holds, by who they are for. In memory only: a draft is gone when Genba stops. */
const held = new WeakMap<Context, Map<string, Held>>();

function draftsOf(ctx: Context): Map<string, Held> {
  let drafts = held.get(ctx);
  if (!drafts) held.set(ctx, (drafts = new Map()));
  const now = ctx.now().getTime();
  for (const [owner, draft] of drafts) if (now - draft.started_ms > DRAFT_KEPT_MS || now < draft.started_ms) drafts.delete(owner);
  return drafts;
}

/** Who asks. On a server that is the person the request is from, and a request from nobody is refused. */
function ownerOf(ctx: Context): string {
  if (!ctx.team) return "";
  const viewer = ctx.viewer.getStore();
  if (!viewer) throw new Refusal("sign_in_again", "Sign in to do this.", 401);
  return viewer.id;
}

const view = (draft: Held): DraftView => ({
  id: draft.id,
  state: draft.state,
  sentence: draft.sentence,
  said: draft.said,
  cost_usd: draft.cost_usd,
  line: draft.line,
  // Who can be asked, so the person can name someone else than the draft did. Names only.
  people: draft.line && draft.has.server ? (draft.has.people ?? []).filter((one) => one.can_answer).map((one) => ({ id: one.id, name: one.name ?? NO_NAME })) : null,
});

/** Why no line can be drafted for the one who asks. Null: one can. */
function whyNot(ctx: Context): Refusal | null {
  if (ctx.repo) return new Refusal("kept_in_git", `The lines are kept in ${ctx.repo.shown}. Add a line with a pull request there.`, 409);
  if (!ctx.client) return notSignedIn();
  // On a server what a person may do is their level, looked at before the request gets here.
  if (!ctx.team && ctx.me?.can?.change === false) return new Refusal("role_cannot_start", DRAFT_SAYS.role, 403);
  return null;
}

/** Whether a line can be drafted for the one who asks, what it costs, and the draft they asked for last. */
export function draftsView(engine: Engine): DraftsView {
  const { ctx } = engine;
  const cannot = whyNot(ctx);
  const mine = cannot ? undefined : draftsOf(ctx).get(ownerOf(ctx));
  return {
    can: cannot === null,
    sentence: cannot?.message ?? DRAFT_SAYS.cost,
    at_most_usd: DRAFT_AT_MOST_USD,
    longest: DRAFT_LONGEST,
    draft: mine ? view(mine) : null,
  };
}

/** What this Genba has that a draft is checked against, read now. */
async function whatIsHere(ctx: Context): Promise<DraftHas> {
  let sources: DraftHas["sources"] = null;
  if (ctx.have.sources !== false) {
    const list = await ctx.must().sources().catch((thrown: unknown) => {
      if (toProblem(thrown, "").missing) return null;
      throw thrown;
    });
    if (list) {
      ctx.lists.sources = list;
      sources = list.map((one) => ({ where: one.where, can_start: one.can.start === true, why: one.why }));
    }
  }
  let people: DraftHas["people"] = null;
  if (ctx.team) {
    // Read now, so someone who joined or left a moment ago is who Sensei says. When that fails, the people read last stand.
    const kept = await readPeople(ctx).catch(() => ctx.people);
    people = kept ? kept.all.map((one) => ({ id: one.id, name: one.name, can_answer: one.can_answer })) : null;
  }
  return { sources, people, server: ctx.team !== null, me: ctx.viewer.getStore()?.id ?? null };
}

/** A problem with Sensei as the Start page says it: one sentence, and what there is instead. */
function cannotDraft(thrown: unknown): Refusal {
  if (thrown instanceof Refusal) return thrown;
  const problem = toProblem(thrown, "");
  if (problem.status === 0) return new Refusal("sensei_unreachable", DRAFT_SAYS.unreachable, 503);
  if (problem.status === 403) return new Refusal(`sensei_${problem.code}`, DRAFT_SAYS.role, 502);
  // What Sensei said, and that the starting points are still there.
  return new Refusal(`sensei_${problem.code}`, `${problem.message} Or pick a starting point below.`, 502);
}

/** Starts a draft: one small run on Sensei, with the key of the person who asks. Nothing is saved anywhere. */
export function startDraft(engine: Engine, request: DraftRequest): Promise<DraftView> {
  const { ctx } = engine;
  const cannot = whyNot(ctx);
  if (cannot) return Promise.reject(cannot);
  const owner = ownerOf(ctx);
  const said = oneRow(request?.sentence, DRAFT_LONGEST + 1);
  const problem = sentenceProblem(said);
  // A sentence Genba does not take costs nothing: Sensei is never asked.
  if (problem) return Promise.reject(new Refusal("bad_sentence", problem));
  // One at a time for a person: of two requests sent at once, the second finds the first one's draft at work.
  return ctx.turn(`draft:${owner}`, () => begin(ctx, owner, said));
}

async function begin(ctx: Context, owner: string, said: string): Promise<DraftView> {
  const drafts = draftsOf(ctx);
  if (drafts.get(owner)?.state === "working") throw new Refusal("draft_working", DRAFT_SAYS.already, 409);
  // A new draft takes the place of the one before it, also when it cannot be started.
  drafts.delete(owner);

  // That a draft was asked for, and never what was typed.
  ctx.telemetry.record("line.drafted", {}, { phase: "asked" });
  let has: DraftHas;
  let run: Run;
  try {
    has = await whatIsHere(ctx);
    run = await ctx.write((client) => client.startOnce(draftRun(said, has)));
  } catch (thrown) {
    ctx.telemetry.record("line.drafted", {}, { phase: "drafted", result: "not_started" });
    throw cannotDraft(thrown);
  }
  const now = ctx.now().getTime();
  const draft: Held = { id: randomUUID(), owner, said, has, run: run.id, started_ms: now, looked_ms: now, state: "working", sentence: DRAFT_SAYS.working, cost_usd: null, line: null };
  drafts.set(owner, draft);
  return view(draft);
}

/** The draft comes to an end: what it is now, and one usage event that says how it went. */
function settle(ctx: Context, draft: Held, result: Result, state: DraftState, sentence: string, run: Run | null, code?: string): void {
  draft.state = state;
  draft.sentence = sentence;
  delete draft.stopping;
  draft.cost_usd = typeof run?.usage?.usd === "number" ? run.usage.usd : draft.cost_usd;
  ctx.telemetry.record(
    "line.drafted",
    { run_id: draft.run },
    {
      phase: "drafted",
      result,
      // Why Sensei ended a run that failed, as its code and never its words.
      code: code ?? (result === "failed" && run?.status === "failed" ? (codeOf(run.error) ?? undefined) : undefined),
      filled: draft.line?.filled.length ?? 0,
      noted: draft.line?.notes.length ?? 0,
      usd: draft.cost_usd ?? undefined,
      seconds: typeof run?.usage?.seconds === "number" ? run.usage.seconds : undefined,
    },
  );
}

/** Reads the draft's run from Sensei and takes what it came to. */
async function look(ctx: Context, draft: Held): Promise<void> {
  const now = ctx.now().getTime();
  if (now - draft.looked_ms < DRAFT_LOOK_MS && now >= draft.looked_ms) return;
  draft.looked_ms = now;
  let run: Run | null = null;
  try {
    run = await ctx.write((client) => client.run(draft.run));
  } catch (thrown) {
    if (thrown instanceof Refusal) throw thrown;
    // Sensei did not answer this time. The draft may still come: it is asked again until the wait is over.
  }
  if (draft.state !== "working") return;
  // Genba told Sensei to stop it. A run at work stops at its next step: what it cost is known once it has.
  const stopping = draft.stopping;
  if (stopping) {
    if (run && isFinished(run)) return settle(ctx, draft, stopping.result, "failed", stopping.sentence, run);
    // Sensei has not said in time. The person is told now, and what it cost is left unsaid.
    if (now - stopping.since_ms >= DRAFT_STOP_MS || now < stopping.since_ms) settle(ctx, draft, stopping.result, "failed", stopping.sentence, null);
    return;
  }
  if (run && isFinished(run)) {
    // A run that did not end `done` has no form: Sensei hands one back only when it fits what was asked for.
    if (run.status !== "done") return settle(ctx, draft, "failed", "failed", whyFailed(run.status === "failed" ? codeOf(run.error) : null), run);
    const checked = checkDraft(run.output, draft.said, draft.has);
    if (checked.kind === "unreadable") return settle(ctx, draft, "unreadable", "failed", DRAFT_SAYS.unreadable, run);
    if (checked.kind === "not_a_line") return settle(ctx, draft, "not_a_line", "refused", DRAFT_SAYS.not_a_line, run);
    draft.line = checked.line;
    const { line } = checked;
    // What is missing, in one sentence. Why it is missing stands beside the part.
    if (line.repo === null) return settle(ctx, draft, "not_enough", "drafted", DRAFT_SAYS.drafted_no_repo, run);
    return settle(ctx, draft, "ok", "drafted", line.notes.length > 0 ? DRAFT_SAYS.drafted_noted : DRAFT_SAYS.drafted, run);
  }
  // It waits for a person, or it has taken too long: a draft does neither, so it is stopped.
  if (run?.status === "waiting" || now - draft.started_ms >= DRAFT_WAIT_MS) {
    const waits = run?.status === "waiting";
    // A run that never got a computer did not take long to draft: it never began, and it cost nothing.
    const queued = run?.status === "queued";
    const [result, sentence]: [Result, string] = waits ? ["failed", DRAFT_SAYS.failed] : queued ? ["slow", DRAFT_SAYS.no_computer] : ["slow", DRAFT_SAYS.slow];
    const stopped = await ctx.write((client) => client.cancel(draft.run)).catch(() => null);
    if (draft.state !== "working") return;
    // A run that waited or was queued is stopped at once. One at work only says it was told to stop.
    if (stopped && !isFinished(stopped)) {
      draft.stopping = { since_ms: now, result, sentence };
      draft.sentence = DRAFT_SAYS.stopping;
      return;
    }
    return settle(ctx, draft, result, "failed", sentence, stopped ?? run, queued ? "no_computer" : undefined);
  }
  if (run) draft.sentence = run.status === "queued" && now - draft.started_ms >= DRAFT_QUEUED_MS ? DRAFT_SAYS.queued : DRAFT_SAYS.working;
}

/** A person's own draft. While it is being made, Sensei is asked how it is doing. Anyone else's is not found. */
export async function draftState(engine: Engine, id: string): Promise<DraftView> {
  const { ctx } = engine;
  const draft = draftsOf(ctx).get(ownerOf(ctx));
  if (!draft || draft.id !== id) throw notFound("a draft of that name");
  if (draft.state === "working") await look(ctx, draft);
  return view(draft);
}

/** The person does not want their draft: it is forgotten, and a run still at work on it is stopped. */
export async function dropDraft(engine: Engine, id: string): Promise<DraftsView> {
  const { ctx } = engine;
  const drafts = draftsOf(ctx);
  const owner = ownerOf(ctx);
  const draft = drafts.get(owner);
  if (!draft || draft.id !== id) throw notFound("a draft of that name");
  drafts.delete(owner);
  if (draft.state === "working") {
    const stopped = await ctx.write((client) => client.cancel(draft.run)).catch(() => null);
    draft.cost_usd = typeof stopped?.usage?.usd === "number" ? stopped.usage.usd : null;
    ctx.telemetry.record("line.drafted", { run_id: draft.run }, { phase: "drafted", result: "dropped", usd: draft.cost_usd ?? undefined });
  }
  return draftsView(engine);
}

/**
 * A line was made from a draft: the draft is done with. Only the person it
 * was drafted for keeps it, and a draft Genba no longer holds changes
 * nothing: the line was made from what the person sent, not from the draft.
 */
export function draftKept(engine: Engine, id: unknown, line: string): void {
  const { ctx } = engine;
  const drafts = draftsOf(ctx);
  const owner = ownerOf(ctx);
  const draft = drafts.get(owner);
  if (typeof id !== "string" || !draft || draft.id !== id || draft.state !== "drafted") return;
  drafts.delete(owner);
  ctx.telemetry.record("line.drafted", { line, run_id: draft.run }, { phase: "kept", filled: draft.line?.filled.length ?? 0, noted: draft.line?.notes.length ?? 0 });
}
