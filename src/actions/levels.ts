/**
 * What a person does about what a line may do: accept an offer, decline
 * it, lower the line, and step up from the lowest level by hand. And what
 * Genba does by itself, which is only this: make an offer, and take one
 * back. Nothing here raises a line without a person.
 *
 * A change is made the way a line change already is: the plan for the
 * changed file is shown, and only on a yes the file is written and pushed.
 */
import type { DeclineRequest, Done, LevelPlan, LevelRequest, RulesRequest } from "../shared/api.js";
import { compareLevels, isLevel, levelAbove, LEVEL_WORDS, OFFER_AFTER_LEAST, OFFER_AFTER_MOST, offerRule, type Level } from "../shared/rules.js";
import type { LevelChange, OfferRecord } from "../data/state.js";
import type { KnownLine } from "../engine/context.js";
import type { Engine } from "../engine/engine.js";
import { does, levelNow, mayOffer, standing } from "../floor/levels.js";
import { compile, READS, type Compiled } from "../lines/compile.js";
import { levelOf, levelText } from "../lines/levels.js";
import { look, plan, type OnSensei } from "../lines/plan.js";
import { parseLine } from "../lines/schema.js";
import { Refusal } from "../refusal.js";
import { WITHOUT } from "../sensei/abilities.js";
import { freshPeople, mustLine, newestOnSensei, sendLine } from "./lines.js";

const ANSWERED = "This offer was answered already, or taken back. Look at the line again.";

// ---------------------------------------------------------------- the offer, made and taken back

/**
 * Looks at one line: makes the offer of its next level when its numbers
 * earn it, and takes an open offer back when they no longer do. Called when
 * an item of the line finished. It asks Sensei for nothing.
 */
export function considerOffer(engine: Engine, id: string): void {
  const { ctx } = engine;
  const line = ctx.line(id);
  if (!line) return;
  const stand = standing(ctx, line);
  const open = line.record.offer;
  const now = ctx.now().toISOString();

  if (open) {
    // An offer stands while its row does. A line that is paused or out of step for a while keeps it.
    const broken = stand.now !== open.from || (stand.countable && stand.numbers.in_a_row < stand.after);
    if (!broken) return;
    const gone = ctx.data.changeLine(id, (kept) => (kept.offer?.id === open.id ? { offer: null } : null));
    if (!gone) return;
    ctx.data.note(id, "offer_taken_back", "The offer to let the line do more was taken back: its issues no longer finished in a row without a correction.", now);
    ctx.hub.changed("floor", "needs_you", `line:${id}`);
    return;
  }

  if (!stand.now || !stand.next || !mayOffer(ctx, line, stand)) return;
  const from = stand.now;
  const to = stand.next;
  let made: OfferRecord | null = null;
  ctx.data.changeLine(id, (kept) => {
    // Another Genba on this folder may have made it a moment ago: one offer, one id.
    if (kept.offer) return null;
    const count = (kept.offers_made ?? 0) + 1;
    made = { id: `${id}-o${count}`, from, to, at: now, numbers: stand.numbers };
    return { offer: made, offers_made: count };
  });
  if (!made) return;
  const numbers = stand.numbers;
  ctx.data.note(id, "offered", `Genba offered to let the line do more: ${does(to)}.`, now);
  ctx.telemetry.record(
    "level.offered",
    { line: id, rule_id: line.record.pushed?.rule_id },
    { from, to, in_a_row: numbers.in_a_row, out: numbers.out, corrected: numbers.corrected, merged: numbers.merged, closed: numbers.closed, open: numbers.open },
  );
  ctx.hub.changed("floor", "needs_you", `line:${id}`);
}

// ---------------------------------------------------------------- the plan of a change

interface Ready {
  line: KnownLine;
  from: Level;
  to: Level;
  text: string;
  /** True when the file says this level already: only what Genba keeps changes, and nothing is sent. */
  written: boolean;
  compiled: Compiled;
  sensei: OnSensei;
  plan: LevelPlan;
}

async function prepare(engine: Engine, id: string, to: unknown): Promise<Ready> {
  const { ctx } = engine;
  const client = ctx.must();
  if (ctx.have.step_policy === null || ctx.have.rules === null) await engine.abilities();
  await freshPeople(engine, id);
  const line = mustLine(engine, id);
  const from = levelNow(line);
  if (!from) throw new Refusal("no_levels", "This line changes no repository, so there is nothing to allow it.", 409);
  if (!isLevel(to)) throw new Refusal("bad_level", "Say which level: proposes, asks, draft, opens or merge.");
  if (to === from) throw new Refusal("same_level", `This line already ${does(from)}.`, 409);
  const locked = standing(ctx, line).locked;
  if (locked) throw new Refusal("level_locked", locked, 409);
  // The top step changes nothing on Sensei, so it needs nothing of Sensei's stations.
  if (ctx.have.step_policy !== true && to !== "proposes" && to !== "merge") throw new Refusal("no_step_policy", WITHOUT.step_policy, 409);
  const file = ctx.folder.get(id);
  // A line a revert lowered still says `merge` in its file. Raising it again changes only what Genba keeps.
  const written = to === "merge" && levelOf(line.line) === "merge";
  // What a line may do is written in its file, and a file kept in a repository is changed there.
  if (ctx.repo && !written) throw new Refusal("kept_in_git", `This line is kept in ${ctx.repo.shown}. Change it with a pull request there.`, 409);
  if (!file || !line.line) throw new Refusal("no_file", "This line has no file here, so what it may do cannot be changed here.", 409);

  const text = written ? file.text : levelText(file.text, to);
  const parsed = parseLine(text, id, file.file);
  if (!parsed.line || levelOf(parsed.line) !== to) {
    throw new Refusal("level_not_written", "Genba could not write this level into the line's file. Change the file by hand.", 422, parsed.problems);
  }
  const compiled = compile(parsed.line, ctx.compileFor(id, parsed.line));
  const sensei = await look(client, compiled, ctx.have);
  const made = plan(compiled, sensei, ctx.have);
  return {
    line,
    from,
    to,
    text,
    written,
    compiled,
    sensei,
    plan: { ...made, summary: made.summary.replace("Turning this line on", "Saying yes").replace("Turning it on", "Saying yes"), from, to },
  };
}

/** What changing the line's level would make or change on Sensei. It changes nothing. */
export async function planLevel(engine: Engine, id: string, to: unknown): Promise<LevelPlan> {
  return (await prepare(engine, id, to)).plan;
}

/** The same for the top step alone, which a developer may plan too. */
export function planMerge(engine: Engine, id: string): Promise<LevelPlan> {
  return planLevel(engine, id, "merge");
}

// ---------------------------------------------------------------- accept, lower, step up

/**
 * Changes what a line may do. Up only by accepting the line's open offer,
 * or from the lowest step by hand, or back to the top step after a revert
 * lowered the line. Down at any time.
 *
 * The top step, `merge`, is one a developer may set too: the route says
 * which level a person needs, and `only` holds it to that step.
 */
export function changeLevel(engine: Engine, id: string, request: LevelRequest, only?: Level): Promise<Done> {
  const { ctx } = engine;
  if (only !== undefined && request?.to !== only) return Promise.reject(new Refusal("bad_level", `This sets a line to ${only} and nothing else.`));
  // One thing is done to a line at a time: of two yeses to one offer, the second finds it answered.
  return ctx.turn(id, async () => {
    ctx.must();
    // A yes to an offer that is no longer open is told so first, whatever else changed since.
    if (request?.offer !== undefined && mustLine(engine, id).record.offer?.id !== request.offer) throw new Refusal("offer_answered", ANSWERED, 409);
    const ready = await prepare(engine, id, request?.to);
    const { from, to, line } = ready;
    const up = compareLevels(to, from) > 0;
    const offer = line.record.offer ?? null;
    const byHand = from === "proposes" && to === "asks";
    // A person raises a line again that a revert lowered: no offer is waited for.
    const again = to === "merge" && line.record.held != null;
    if (request?.offer !== undefined && (!offer || offer.id !== request.offer || offer.to !== to || offer.from !== from)) {
      throw new Refusal("offer_answered", ANSWERED, 409);
    }
    if (up && !byHand && !again && request?.offer === undefined) {
      throw new Refusal(
        "no_offer",
        to === levelAbove(from) ? "A line is raised only by accepting an offer, and this line has none now." : "A line is raised one step at a time, by accepting an offer.",
        409,
      );
    }
    if (ready.plan.digest !== request?.digest) {
      throw new Refusal("plan_changed", "The line or Sensei changed since the plan was shown. Look at the plan again.", 409);
    }
    if (!ready.plan.can_turn_on) throw new Refusal("cannot_turn_on", ready.plan.blockers[0], 409);

    const accepted = request.offer !== undefined ? offer : null;
    if (accepted) {
      // The offer is taken before anything is written, so it is answered once, whoever else looks.
      const taken = ctx.data.changeLine(id, (kept) => (kept.offer?.id === accepted.id ? { offer: null } : null));
      if (!taken) throw new Refusal("offer_answered", ANSWERED, 409);
    }
    const now = ctx.now().toISOString();
    let pushed = line.record.pushed as NonNullable<typeof line.record.pushed>;
    if (!ready.written) {
      ctx.folder.write(id, ready.text);
      // To and from the top step Sensei is told nothing: it has the line as one that opens pull requests already.
      const nothingToSend = (to === "merge" || from === "merge") && ready.plan.steps.every((step) => step.action === "keep");
      pushed = nothingToSend ? { ...pushed, at: now, digest: ready.compiled.digest, reads: READS } : await sendLine(engine, id, ready.compiled, ready.sensei, now);
    }
    const after = await newestOnSensei(engine, line);
    const numbers = accepted?.numbers ?? standing(ctx, line).numbers;
    const change: LevelChange = { at: now, from, to, by: accepted ? "offer" : "person", numbers };
    // Whatever a person sets takes the hold of a revert away: it is theirs now.
    ctx.data.changeLine(id, (kept) => ({ pushed, level: to, level_after: after, offer: null, held: null, levels: [...(kept.levels ?? []), change] }));
    ctx.data.note(id, "level", `${accepted ? "A person accepted the offer" : up ? "A person raised it" : "A person lowered it"}. The line now ${does(to)}.`, now);
    const about = { line: id, rule_id: pushed.rule_id };
    if (accepted) {
      const waited = Math.max(0, Math.round((Date.parse(now) - Date.parse(accepted.at)) / 1000));
      ctx.telemetry.record("level.accepted", about, { from, to, waited_s: waited, in_a_row: accepted.numbers.in_a_row });
    } else {
      ctx.telemetry.record(up ? "level.raised" : "level.lowered", about, { from, to });
    }
    if (to === "merge") ctx.telemetry.record("level.merge_set", about, { from, by: accepted ? "offer" : "person" });
    await engine.watcher.refreshLists();
    ctx.hub.changed("floor", "needs_you", "settings", "sources", `line:${id}`);
    engine.watcher.soon();
    return { ok: true, sentence: `This line now ${does(to)}. ${LEVEL_WORDS[to].sentence}` };
  });
}

/** Says no to an offer. The count toward the next one starts again. */
export function declineOffer(engine: Engine, id: string, request: DeclineRequest, only?: Level): Promise<Done> {
  const { ctx } = engine;
  return ctx.turn(id, async () => {
    const line = mustLine(engine, id);
    let declined: OfferRecord | null = null;
    ctx.data.changeLine(id, (kept) => {
      if (!kept.offer || kept.offer.id !== request?.offer) return null;
      // Through the route a developer may use, only an offer of the top step is answered.
      if (only !== undefined && kept.offer.to !== only) return null;
      declined = kept.offer;
      return { offer: null, level_after: ctx.store.newest(id) || (kept.level_after ?? null) };
    });
    const offer = declined as OfferRecord | null;
    if (!offer) throw new Refusal("offer_answered", ANSWERED, 409);
    const now = ctx.now().toISOString();
    ctx.data.note(id, "declined", `A person declined the offer. The line still ${does(offer.from)}.`, now);
    const waited = Math.max(0, Math.round((Date.parse(now) - Date.parse(offer.at)) / 1000));
    ctx.telemetry.record("level.declined", { line: id, rule_id: line.record.pushed?.rule_id }, { from: offer.from, to: offer.to, waited_s: waited });
    ctx.hub.changed("floor", "needs_you", `line:${id}`);
    return { ok: true, sentence: `The line still ${does(offer.from)}. Genba counts again from here before it offers more.` };
  });
}

// ---------------------------------------------------------------- the rule's number

/** Changes after how many items in a row the next level is offered. Every line's offer is looked at again. */
export function changeRules(engine: Engine, request: RulesRequest): Done {
  const { ctx } = engine;
  const after = request?.offer_after;
  if (typeof after !== "number" || !Number.isInteger(after) || after < OFFER_AFTER_LEAST || after > OFFER_AFTER_MOST) {
    throw new Refusal("bad_rule", `Write a whole number from ${OFFER_AFTER_LEAST} to ${OFFER_AFTER_MOST}.`);
  }
  ctx.data.setRules({ offer_after: after });
  ctx.telemetry.record("limit.changed", {}, { limit: "offer_after", value: after });
  engine.watcher.reconsider();
  ctx.hub.changed("settings", "floor", "needs_you");
  return { ok: true, sentence: offerRule(after) };
}
