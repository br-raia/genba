/**
 * What a person does to an issue a line works on: give the line one by
 * hand, answer it, say something to it while it is worked on, cancel it,
 * say how its pull request turned out. What the person typed goes to
 * Sensei and nowhere else.
 */
import type { AnswerRequest, Done, ItemDone, OutcomeRequest } from "../shared/api.js";
import type { KnownLine } from "../engine/context.js";
import type { Engine } from "../engine/engine.js";
import { count, limitsOf, pausedOf } from "../floor/lines.js";
import { brief, type Item } from "../floor/store.js";
import { lineOfAgent } from "../lines/names.js";
import { notFound, Refusal } from "../refusal.js";
import type { Run, StartRun } from "../sensei/types.js";
import { ISSUE_NOTE } from "../sensei/types.js";
import { mustLine } from "./lines.js";

const RUN_ID = /^[0-9a-f-]{36}$/;

/** The item, read from Sensei when Genba does not hold it. Only items of Genba's own lines are found. */
export async function mustItem(engine: Engine, id: string): Promise<Item> {
  if (!RUN_ID.test(id)) throw notFound("an issue of that id");
  const kept = engine.ctx.store.get(id);
  if (kept) return kept;
  const item = await engine.watcher.read(id).catch(() => undefined);
  if (!item) throw notFound("an issue of that id");
  return item;
}

/** What a station is given of an issue. With sources, Sensei reads the issue. Without, only its number is known. */
export async function issueInput(engine: Engine, line: KnownLine, number: number): Promise<{ input: Record<string, unknown>; read: boolean }> {
  const { ctx } = engine;
  const repo = line.line?.repo ?? (line.record.pushed?.start.kind === "rule" ? line.record.pushed.start.repo : null);
  const url = repo ? `https://github.com/${repo}/issues/${number}` : null;
  if (ctx.have.sources === true && repo) {
    ctx.lists.sources ??= await ctx.must().sources();
    const source = ctx.lists.sources.find((one) => one.kind === "github" && one.where.toLowerCase() === repo.toLowerCase());
    if (source) {
      const issue = await ctx.must().sourceItem(source.id, number);
      if (!issue.author_may_ask) {
        throw new Refusal("may_not_start", issue.why_not ?? "Sensei would not start on this issue: its author cannot push to the repository.", 409);
      }
      // The same shape a rule hands over, so a station reads the same thing however the item started.
      const { title, body, author, labels, comments_that_count } = issue;
      return {
        input: { issue: { note: ISSUE_NOTE, number, title, body, url: issue.url, author, labels, comments: comments_that_count ?? [] } },
        read: true,
      };
    }
  }
  return { input: { issue: { number, ...(url ? { url } : {}) } }, read: false };
}

/** Starts one item of a line. Genba keeps the line's limits itself here, since no rule of Sensei's is in the way. */
export async function sendItem(engine: Engine, lineId: string, issue: unknown): Promise<ItemDone> {
  const { ctx } = engine;
  ctx.must();
  const line = mustLine(engine, lineId);
  const pushed = line.record.pushed;
  if (!pushed || !line.record.on) throw new Refusal("line_is_off", "This line is off. Turn it on, then give it an issue.", 409);
  if (pausedOf(ctx, line)) throw new Refusal("line_is_paused", "This line is paused. Resume it, then give it an issue.", 409);
  const limits = limitsOf(ctx, line);
  const live = ctx.store.live(line.id).length;
  const most = line.line?.limits.at_once ?? limits.at_once.value ?? 3;
  if (live >= most) throw new Refusal("line_is_full", `This line is already working on ${count(live, "issue")}, which is its limit. Wait for one to finish.`, 409);
  if (limits.a_day.reached) throw new Refusal("limit_reached", "This line has spent what it may today. Raise the limit, or wait until tomorrow.", 409);
  if (limits.a_month.reached) throw new Refusal("limit_reached", "This line has spent what it may this month. Raise the limit to give it more.", 409);

  let input: Record<string, unknown> = {};
  let read = true;
  if (pushed.takes_issue) {
    if (typeof issue !== "number" || !Number.isInteger(issue) || issue < 1) throw new Refusal("bad_issue", "Give the issue's number.");
    ({ input, read } = await issueInput(engine, line, issue));
  }
  const body: StartRun = { agent: line.parent, input };
  if (pushed.request.budget_usd !== null) body.budget = { usd: pushed.request.budget_usd };
  if (pushed.request.dry_run || pushed.request.approve_before_push) {
    body.policy = {
      ...(pushed.request.dry_run ? { dry_run: true } : {}),
      ...(pushed.request.approve_before_push ? { approve_before_push: true } : {}),
    };
  }
  const run = await ctx.write((client) => client.start(body));
  const item = engine.watcher.take(run);
  if (!item) throw new Refusal("genba_problem", "Sensei started on the issue, but Genba could not read it. It will show on Home shortly.", 500);
  ctx.telemetry.record("item.sent", { line: line.id, run_id: run.id }, { by: "hand" });
  engine.watcher.soon();
  const ref = brief(item).ref;
  return {
    ok: true,
    item: brief(item),
    sentence: read ? `${ref} is being worked on.` : `${ref} is being worked on. This Sensei cannot read the issue for Genba, so the steps were given only its number.`,
  };
}

function refreshed(engine: Engine, id: string, run?: Run): Promise<Item | undefined> {
  if (run && lineOfAgent(run.agent)) engine.watcher.take(run);
  engine.watcher.soon();
  return engine.watcher.read(id).catch(() => engine.ctx.store.get(id));
}

export async function answerItem(engine: Engine, id: string, request: AnswerRequest): Promise<ItemDone> {
  const { ctx } = engine;
  const item = await mustItem(engine, id);
  const decision = request?.decision;
  if (decision !== "approve" && decision !== "correct" && decision !== "reject") {
    throw new Refusal("bad_decision", "Say approve, correct or reject.");
  }
  const text = typeof request.text === "string" ? request.text.trim() : "";
  if (decision === "correct" && !text) throw new Refusal("missing_text", "Say what to change.");
  if (text.length > 20_000) throw new Refusal("text_too_long", "That is too long for Sensei to take. Make it shorter.");
  const kind = item.detail?.question?.kind ?? "approval";
  const waited = item.since ? Math.max(0, Math.round((ctx.now().getTime() - Date.parse(item.since)) / 1000)) : undefined;
  const run = await ctx.write((client) => client.answer(id, decision, text || undefined));
  ctx.telemetry.record("item.answered", { line: item.line, run_id: id, station: item.station }, { decision, waited_s: waited });
  const now = (await refreshed(engine, id, run)) ?? item;
  const sentence =
    decision === "correct"
      ? "The step works on it again with what you said."
      : kind === "action"
        ? decision === "approve"
          ? "The step goes on."
          : "The step was told no, and goes on without it."
        : decision === "approve"
          ? "Sensei is pushing the change."
          : "The issue was stopped. Nothing was opened.";
  return { ok: true, item: brief(now), sentence };
}

export async function sayToItem(engine: Engine, id: string, text: unknown): Promise<Done> {
  const { ctx } = engine;
  const item = await mustItem(engine, id);
  const words = typeof text === "string" ? text.trim() : "";
  if (!words) throw new Refusal("missing_text", "Say something for the step to read.");
  if (words.length > 4000) throw new Refusal("text_too_long", "That is too long for Sensei to take. Keep it under 4,000 characters.");
  await ctx.write((client) => client.say(id, words));
  ctx.telemetry.record("item.said", { line: item.line, run_id: id, station: item.station });
  return { ok: true, sentence: "The step reads it as soon as it can." };
}

export async function cancelItem(engine: Engine, id: string): Promise<ItemDone> {
  const { ctx } = engine;
  const item = await mustItem(engine, id);
  const run = await ctx.write((client) => client.cancel(id));
  ctx.telemetry.record("item.cancelled", { line: item.line, run_id: id, station: item.station });
  const now = (await refreshed(engine, id, run)) ?? item;
  // Sensei cancels at once what is queued, waits, or is between two steps. What is at work it only tells to stop:
  // the run stays `running` with this error until its next step, and is cancelled then.
  const stopping = run.status === "running" && run.error === "cancel_requested";
  return { ok: true, item: brief(now), sentence: now.state === "cancelled" ? "The work on it was cancelled." : stopping ? "Sensei is stopping the work on it." : "The work on it had already finished." };
}

/** A person says what became of an item's pull request. Only for when Sensei cannot say. */
export async function sayOutcome(engine: Engine, id: string, request: OutcomeRequest): Promise<ItemDone> {
  const { ctx } = engine;
  const item = await mustItem(engine, id);
  if (request?.turned_out !== "merged" && request?.turned_out !== "closed") throw new Refusal("bad_outcome", "Say merged or closed.");
  if (ctx.have.pull_request_fate === true && item.pull && item.pull.state !== "unread") {
    throw new Refusal("already_known", "Sensei already knows what became of this pull request.", 409);
  }
  const note = typeof request.note === "string" ? request.note.trim().slice(0, 2000) : "";
  const run = await ctx.write((client) => client.outcome(id, request.turned_out === "merged" ? "right" : "wrong", note || undefined));
  ctx.telemetry.record("item.outcome", { line: item.line, run_id: id }, { turned_out: request.turned_out });
  const now = (await refreshed(engine, id, run)) ?? item;
  ctx.hub.changed("numbers");
  return { ok: true, item: brief(now), sentence: "Sensei was told how it turned out. It learns from that." };
}
