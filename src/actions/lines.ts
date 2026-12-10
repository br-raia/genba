/**
 * What a person does to a line: make it, plan it, turn it on and off,
 * pause and resume it, change its limits, stop all of them.
 *
 * A pause is kept on Sensei wherever Sensei has something to pause, so it
 * holds when Genba is closed. Each action says where it was kept.
 */
import { isMap, parseDocument } from "yaml";
import type { Done, LimitsRequest, NewLineRequest, PausedBy, Plan, StopAllResult } from "../shared/api.js";
import type { Line } from "../shared/lines.js";
import type { Level } from "../shared/rules.js";
import type { LineRecord, Pushed } from "../data/state.js";
import type { KnownLine } from "../engine/context.js";
import type { Engine } from "../engine/engine.js";
import { pausedOf, startOf } from "../floor/lines.js";
import { isLive } from "../floor/store.js";
import { digestsBefore, type Compiled } from "../lines/compile.js";
import { levelBelowMerge, levelOf } from "../lines/levels.js";
import { isLineId, lineAgent, lineIdFrom, lineOfAgent, PREFIX } from "../lines/names.js";
import { drift, look, plan, push, type OnSensei } from "../lines/plan.js";
import { parseLine } from "../lines/schema.js";
import { isShapeId, shapeText } from "../lines/shapes.js";
import { notFound, Refusal } from "../refusal.js";
import { toProblem } from "../sensei/errors.js";
import { draftKept } from "./draft.js";
import { readPeople } from "../floor/people.js";

export function mustLine(engine: Engine, id: string): KnownLine {
  const line = isLineId(id) ? engine.ctx.line(id) : undefined;
  if (!line) throw notFound("a line of that name");
  return line;
}

/**
 * The `created_at` of the newest item Sensei has for a line. Only items
 * made after it count as new, so what is new is told by Sensei's clock and
 * never by this machine's. One small read. What Genba holds is the fallback.
 */
export async function newestOnSensei(engine: Engine, line: KnownLine): Promise<string> {
  const { ctx } = engine;
  const held = ctx.store.newest(line.id);
  try {
    const [run] = await ctx.must().runs({ agent: line.parent, limit: 1 });
    return [held, run?.created_at ?? ""].sort().at(-1) ?? "";
  } catch {
    return held;
  }
}

// ---------------------------------------------------------------- making and changing the file

export function createLine(engine: Engine, request: NewLineRequest): KnownLine {
  const { ctx } = engine;
  if (ctx.repo) throw new Refusal("kept_in_git", `The lines are kept in ${ctx.repo.shown}. Add a line with a pull request there.`, 409);
  const name = typeof request?.name === "string" ? request.name.trim() : "";
  if (!isShapeId(request?.shape)) throw new Refusal("bad_shape", "Pick one of the starting shapes.");
  if (!name || name.length > 80) throw new Refusal("bad_name", "Give the line a name of at most 80 characters.");
  if (typeof request.repo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(request.repo)) {
    throw new Refusal("bad_repo", "Write the repository as owner/name.");
  }
  // A new line only proposes, or asks before it pushes. More is offered once its work holds up, and merging is never set.
  if (request.level !== undefined && request.level !== "proposes" && request.level !== "asks") {
    throw new Refusal("bad_level", "A new line only proposes, or asks a person before it pushes. It is offered more once its work holds up.");
  }
  const asks = askedBy(engine, request.asks);
  const text = shapeText({ ...request, name }, { asks });
  // The same rules a file written by hand is read with, before anything is written.
  const problems = parseLine(text, "new", "lines/new.yaml").problems;
  if (problems.length > 0) throw new Refusal("line_has_problems", problems[0].sentence, 422, problems);
  const base = lineIdFrom(name) || "line";
  let id = base;
  // A new line is a line of its own. One that Sensei already has under the same name, sent by another Genba
  // or left from a line removed here, keeps its name there, and this one gets the next.
  const onSensei = (one: string): boolean => ctx.lists.agents?.some((agent) => agent.name === lineAgent(one) || agent.name.startsWith(`${lineAgent(one)}--`)) ?? false;
  for (let n = 2; ctx.folder.get(id) || ctx.data.line(id).pushed || onSensei(id); n++) id = `${base.slice(0, 28)}-${n}`;
  ctx.folder.write(id, text);
  const line = mustLine(engine, id);
  if (request.draft !== undefined) draftKept(engine, request.draft, id);
  ctx.telemetry.record("shape.picked", { line: id }, { shape: request.shape });
  ctx.telemetry.record("line.created", { line: id }, { shape: request.shape, stations: line.stations.length, starts: line.line?.starts_when.kind });
  ctx.hub.changed("floor", "settings", `line:${id}`);
  return line;
}

/**
 * Makes a line for a page. A line that names who is asked is checked
 * against the people as Sensei has them now, not as Genba read them last.
 */
export async function makeLine(engine: Engine, request: NewLineRequest): Promise<KnownLine> {
  const { ctx } = engine;
  // When Sensei cannot be asked, the people read last stand.
  if (ctx.team && !ctx.repo && request?.asks) await readPeople(ctx).catch(() => undefined);
  // The names Sensei has now, so the new line does not take one of them. When Sensei cannot be asked, the ones read last stand.
  if (!ctx.repo) await engine.watcher.refreshLists();
  return createLine(engine, request);
}

/**
 * Who a new line asks, as its file names them: the person's name when one
 * person of the project has it, their id otherwise. The person is one of
 * the project's people who can answer, or the line is not made.
 */
function askedBy(engine: Engine, id: unknown): string | undefined {
  const { ctx } = engine;
  if (id === undefined || id === null || id === "") return undefined;
  if (!ctx.team) throw new Refusal("bad_asks", "A line names who is asked only when Genba runs on a server. On this machine it asks you.");
  const people = ctx.people?.all;
  const person = typeof id === "string" ? people?.find((one) => one.id === id) : undefined;
  if (!person) throw new Refusal("bad_asks", "Genba does not have that person among the project's people. Pick who is asked again.");
  if (!person.can_answer) throw new Refusal("bad_asks", `${person.name ?? "That person"} cannot answer a line's questions on Sensei. Pick someone who can.`);
  const sameName = person.name === null ? 0 : (people ?? []).filter((one) => one.name !== null && one.name.trim().toLowerCase() === (person.name as string).trim().toLowerCase()).length;
  return sameName === 1 ? (person.name as string) : person.id;
}

/** Saves the text of a line's file. A text with problems is refused, and says where they are. */
export function saveFile(engine: Engine, id: string, text: unknown): KnownLine {
  const { ctx } = engine;
  if (typeof text !== "string" || text.length > 200_000) throw new Refusal("bad_text", "Send the file's text.");
  mustLine(engine, id);
  const elsewhere = keptElsewhere(engine);
  if (elsewhere) throw elsewhere;
  ctx.folder.write(id, text);
  const line = mustLine(engine, id);
  ctx.telemetry.record("line.changed", { line: id }, { stations: line.stations.length, starts: line.line?.starts_when.kind, problems: 0 });
  ctx.hub.changed("floor", "settings", `line:${id}`);
  return line;
}

export function removeLine(engine: Engine, id: string): Done {
  const { ctx } = engine;
  const line = mustLine(engine, id);
  if (line.record.on) throw new Refusal("line_is_on", "Turn the line off first. Then its file can be removed.", 409);
  if (ctx.repo && line.file !== null) throw keptElsewhere(engine) as Refusal;
  ctx.folder.remove(id);
  ctx.data.forgetLine(id);
  ctx.store.forget(id);
  engine.watcher.forget(id);
  ctx.hub.changed("floor", "settings", "numbers", `line:${id}`);
  return { ok: true, sentence: "The line's file was removed. What it saved on Sensei is still there and starts nothing." };
}

// ---------------------------------------------------------------- plan, on, off

interface Prepared {
  line: KnownLine;
  compiled: Compiled;
  sensei: OnSensei;
  plan: Plan;
}

/**
 * A line that names who is asked is sent with the people as they are now,
 * not as they were a minute ago: someone who left since is not sent to
 * Sensei, and the file says so at its line. Does nothing on one machine,
 * for a line that names nobody, and on a Sensei that does not ask by itself.
 */
export async function freshPeople(engine: Engine, id: string): Promise<void> {
  const { ctx } = engine;
  if (!ctx.team || !ctx.line(id)?.line?.asks?.length) return;
  if (ctx.have.asks_policy === null) await engine.abilities();
  else if (ctx.have.asks_policy === true) await readPeople(ctx).catch(() => null);
}

async function prepare(engine: Engine, id: string): Promise<Prepared> {
  const { ctx } = engine;
  const client = ctx.must();
  if (ctx.have.step_policy === null || ctx.have.rules === null) await engine.abilities();
  await freshPeople(engine, id);
  const line = mustLine(engine, id);
  if (!line.compiled) {
    if (line.file === null) throw new Refusal("no_file", "This line has no file in lines/ any more, so there is nothing to send.", 409);
    throw new Refusal("line_has_problems", "The line's file has problems. Fix them, then look at the plan.", 422, line.problems);
  }
  const sensei = await look(client, line.compiled, ctx.have);
  return { line, compiled: line.compiled, sensei, plan: plan(line.compiled, sensei, ctx.have) };
}

/**
 * Sends a line to Sensei. A Sensei from before `title` was a key of a
 * step's policy refuses the line for that key: it is then sent once more
 * without it, and every line is compiled without it while the server runs.
 * Nobody has to do anything, and nothing of it is shown: the pull request
 * is given the title Sensei gave it before.
 */
export async function sendLine(engine: Engine, id: string, compiled: Compiled, sensei: OnSensei, at: string, startToo = true): Promise<Pushed> {
  const { ctx } = engine;
  try {
    return await push(ctx.must(), compiled, sensei, ctx.have, at, startToo);
  } catch (thrown) {
    const problem = toProblem(thrown, "");
    if (ctx.noTitle || problem.status !== 400 || !/unknown key ['"`]?title\b/i.test(problem.message)) throw thrown;
    ctx.noTitle = true;
    // The same file, compiled for the Sensei this is.
    const without = ctx.line(id)?.compiled;
    if (!without) throw thrown;
    return push(ctx.must(), without, sensei, ctx.have, at, startToo);
  }
}

/** What turning the line on would make or change on Sensei. It changes nothing. */
export async function planLine(engine: Engine, id: string): Promise<Plan> {
  return (await prepare(engine, id)).plan;
}

/**
 * What a line's record says of its level once its file was sent to Sensei:
 * what the file says. A line a revert lowered stays lowered while its file
 * still says `merge`: sending the file again is not a person raising it.
 */
export function levelSent(kept: LineRecord, file: Line | null | undefined, after: string | null, now: string): { change: Partial<LineRecord>; to_merge: boolean; from: Level | null } {
  const said = levelOf(file);
  const before = kept.pushed ? (kept.level ?? null) : null;
  const held = said === "merge" && kept.held ? kept.held : null;
  const level = held ? levelBelowMerge(file) : said;
  // What the line may do is written down each time it changes, also when the file was changed by hand.
  const moved = level !== null && level !== before;
  return {
    change: {
      level,
      held,
      ...(moved ? { level_after: after, offer: null, levels: [...(kept.levels ?? []), { at: now, from: before, to: level, by: "file" as const, numbers: null }] } : {}),
    },
    to_merge: moved && level === "merge",
    from: before,
  };
}

/** Does what the plan said, and only if it is still the plan that was shown. */
export async function turnOn(engine: Engine, id: string, digest: unknown): Promise<Done> {
  const { ctx } = engine;
  const client = ctx.must();
  const ready = await prepare(engine, id);
  if (ready.plan.digest !== digest) {
    throw new Refusal("plan_changed", "The line or Sensei changed since the plan was shown. Look at the plan again.", 409);
  }
  if (!ready.plan.can_turn_on) throw new Refusal("cannot_turn_on", ready.plan.blockers[0], 409);
  const now = ctx.now().toISOString();
  const pushed = await sendLine(engine, id, ready.compiled, ready.sensei, now);
  // A rule or schedule that was paused before starts again: turning on means on.
  if (pushed.rule_id && ready.sensei.rule?.paused) await client.resumeRule(pushed.rule_id);
  if (pushed.schedule_id && ready.sensei.schedule && !ready.sensei.schedule.enabled) await client.updateSchedule(pushed.schedule_id, { enabled: true });
  const after = await newestOnSensei(engine, ready.line);
  ctx.stopping.delete(id);
  let sent: ReturnType<typeof levelSent> | null = null;
  ctx.data.changeLine(id, (kept) => {
    sent = levelSent(kept, ready.line.line, after, now);
    return { pushed, on: true, was_on: true, paused: null, failures_after: after, ...sent.change };
  });
  toldMerge(engine, id, pushed.rule_id, sent);
  const made = (action: string): number => ready.plan.steps.filter((step) => step.action === action).length;
  ctx.data.note(id, "turned_on", "The line was turned on.", now);
  ctx.telemetry.record(
    "line.turned_on",
    { line: id, rule_id: pushed.rule_id },
    { stations: ready.compiled.stations.length, starts: pushed.start.kind, created: made("create"), changed: made("change"), removed: made("remove") },
  );
  await engine.watcher.refreshLists();
  ctx.hub.changed("floor", "settings", "sources", `line:${id}`);
  engine.watcher.soon();
  const how =
    pushed.start.kind === "rule" && pushed.rule_id
      ? `It starts when an issue of ${pushed.start.repo} gets the label ${pushed.start.rule.when.label}.`
      : pushed.start.kind === "schedule"
        ? `It starts ${pushed.start.schedule.when}.`
        : "It starts when you give it an issue.";
  return { ok: true, sentence: `The line is on. ${how}` };
}

/**
 * On a server whose lines are kept in a repository: a line that is on
 * follows its file. What changed there is sent to Sensei without asking,
 * since the change was agreed where the file is kept. A line that is off,
 * a file with problems and a plan Sensei would not take are left as they
 * are: what already runs keeps running.
 */
export async function followFiles(engine: Engine): Promise<{ sent: number; could_not: number }> {
  const { ctx } = engine;
  let sent = 0;
  let couldNot = 0;
  if (!ctx.repo || !ctx.client) return { sent, could_not: couldNot };
  for (const known of ctx.lines()) {
    if (!known.record.on || !known.record.pushed || !known.compiled || known.compiled.digest === known.record.pushed.digest) continue;
    // The file is as it was sent, and only how Genba reads it moved: that is sent on the next round, and is no change of the repository's.
    if (readAnew(engine, known)) continue;
    try {
      const done = await ctx.turn(known.id, async () => {
        const ready = await prepare(engine, known.id);
        const record = ctx.data.line(known.id);
        if (!record.on || !record.pushed || record.pushed.digest === ready.compiled.digest || !ready.plan.can_turn_on) return false;
        const now = ctx.now().toISOString();
        const pushed = await sendLine(engine, known.id, ready.compiled, ready.sensei, now);
        const after = await newestOnSensei(engine, ready.line);
        let sent: ReturnType<typeof levelSent> | null = null;
        ctx.data.changeLine(known.id, (kept) => {
          sent = levelSent(kept, ready.line.line, after, now);
          return { pushed, ...sent.change };
        });
        toldMerge(engine, known.id, pushed.rule_id, sent);
        ctx.data.note(known.id, "followed", `The line was sent to Sensei as ${ctx.repo?.shown ?? "the repository"} has it now.`, now);
        return true;
      });
      if (done) sent += 1;
      else couldNot += 1;
    } catch {
      // Sensei did not take it now. The next reading tries again, and the line runs on as it was.
      couldNot += 1;
    }
  }
  if (sent > 0) {
    await engine.watcher.refreshLists();
    ctx.hub.changed("floor", "settings", "sources");
  }
  return { sent, could_not: couldNot };
}

/** How often Genba tries to send one line again by itself before it is left to a person. */
const REREAD_TRIES = 3;

/** Whether a line is on with the file it was sent with, and this Genba compiles that file to something else than was sent. */
function readAnew(engine: Engine, known: KnownLine): boolean {
  const { ctx } = engine;
  const pushed = known.record.pushed;
  if (!known.record.on || !pushed || !known.line || !known.compiled || known.compiled.digest === pushed.digest) return false;
  return digestsBefore(known.line, ctx.compileFor(known.id, known.line), pushed.reads).includes(pushed.digest);
}

/**
 * A line that is on, whose file is as it was sent, and that this Genba
 * reads differently than the Genba that sent it: it is sent again without
 * asking, since nobody changed anything a person would have to look at.
 * Only while Sensei has the line as it was sent. A line someone changed
 * there, a file that changed, and a plan Sensei would not take are left
 * for a person, as before. Never throws: the line runs on as it was.
 */
export async function sendReread(engine: Engine): Promise<number> {
  const { ctx } = engine;
  let sent = 0;
  if (!ctx.client) return sent;
  for (const known of ctx.lines()) {
    if (!readAnew(engine, known)) continue;
    const pushed = known.record.pushed as Pushed;
    if (drift(pushed, pushed.digest, ctx.lists, true, known.parent).state !== "in_sync") continue;
    const key = `${known.id} ${pushed.digest}`;
    const tried = ctx.reread.get(key) ?? 0;
    if (tried >= REREAD_TRIES) continue;
    ctx.reread.set(key, tried + 1);
    try {
      const done = await ctx.turn(known.id, async () => {
        const ready = await prepare(engine, known.id);
        // Whatever was done to the line while this waited its turn is looked at again.
        if (!readAnew(engine, ready.line) || !ready.plan.can_turn_on) return false;
        const now = ctx.now().toISOString();
        const again = await sendLine(engine, known.id, ready.compiled, ready.sensei, now);
        // This Sensei took the line only as it had it: nothing moved, and nothing is said.
        if (again.digest === pushed.digest) return false;
        const after = await newestOnSensei(engine, ready.line);
        ctx.data.changeLine(known.id, (kept) => ({ pushed: again, ...levelSent(kept, ready.line.line, after, now).change }));
        ctx.data.note(known.id, "reread", "Genba sent the line to Sensei again as it reads the file now. The file did not change.", now);
        return true;
      });
      if (done) sent += 1;
    } catch {
      // Sensei did not take it now. A later round tries again, and the line runs on as it was.
    }
  }
  if (sent > 0) {
    await engine.watcher.refreshLists();
    ctx.hub.changed("floor", "settings", "sources");
  }
  return sent;
}

/** Says, as a usage event, that a line's file set it to offer merges. */
function toldMerge(engine: Engine, id: string, rule: string | null, sent: ReturnType<typeof levelSent> | null): void {
  if (sent?.to_merge) engine.ctx.telemetry.record("level.merge_set", { line: id, rule_id: rule }, { from: sent.from, by: "file" });
}

/** Why a line's file cannot be changed from the pages: it is kept in a repository. Null: it can. */
export function keptElsewhere(engine: Engine): Refusal | null {
  const repo = engine.ctx.repo;
  return repo ? new Refusal("kept_in_git", `This line is kept in ${repo.shown}. Change it with a pull request there.`, 409) : null;
}

/** Takes away what starts the line. Its saved agents stay, so its items can still be read. */
export async function turnOff(engine: Engine, id: string): Promise<Done> {
  const { ctx } = engine;
  const client = ctx.must();
  const line = mustLine(engine, id);
  const pushed = line.record.pushed;
  if (!pushed) throw new Refusal("not_on_sensei", "This line is not on Sensei, so there is nothing to turn off.", 409);
  await engine.watcher.refreshLists();
  const { rule, schedule } = ctx.starts(line);
  if (rule) await client.removeRule(rule.id);
  if (schedule) await client.removeSchedule(schedule.id);
  const now = ctx.now().toISOString();
  ctx.stopping.delete(id);
  // Only a line that was on is turned off. A line turned on before Genba wrote that down has it written down here.
  ctx.data.setLine(id, { pushed: { ...pushed, rule_id: null, schedule_id: null, schedule_cron: null }, on: false, paused: null, ...(line.record.on ? { was_on: true } : {}) });
  ctx.data.note(id, "turned_off", "The line was turned off.", now);
  ctx.telemetry.record("line.turned_off", { line: id });
  await engine.watcher.refreshLists();
  ctx.hub.changed("floor", "settings", "sources", `line:${id}`);
  const working = ctx.store.live(id).length;
  return { ok: true, sentence: working > 0 ? `The line is off. ${working === 1 ? "The 1 issue being worked on finishes" : `The ${working} issues being worked on finish`}.` : "The line is off. Nothing starts it." };
}

// ---------------------------------------------------------------- pause and resume

/** Pauses what starts a line, on Sensei where Sensei has it. Returns where the pause is kept. */
export async function pauseOnSensei(engine: Engine, line: KnownLine): Promise<"sensei" | "genba"> {
  const { ctx } = engine;
  const { rule, schedule } = ctx.starts(line);
  const ruleId = rule?.id ?? line.record.pushed?.rule_id;
  const scheduleId = schedule?.id ?? line.record.pushed?.schedule_id;
  if (ruleId) await ctx.must().pauseRule(ruleId);
  if (scheduleId) await ctx.must().updateSchedule(scheduleId, { enabled: false });
  return ruleId || scheduleId ? "sensei" : "genba";
}

export function pauseLine(engine: Engine, id: string, by: PausedBy = "person", why = ""): Promise<Done> {
  const { ctx } = engine;
  // One thing is done to a line at a time: a pause waits for a stop or a resume that is under way.
  return ctx.turn(id, async () => {
    const line = mustLine(engine, id);
    if (!line.record.pushed || !line.record.on) throw new Refusal("line_is_off", "This line is off, so there is nothing to pause.", 409);
    const keptOn = await pauseOnSensei(engine, line);
    const now = ctx.now().toISOString();
    ctx.stopping.delete(id);
    // A line that stopped itself a moment ago keeps saying so: a person's pause does not hide why.
    ctx.data.changeLine(id, (kept) => (kept.paused?.by === "itself" ? null : { paused: { by, at: now, why } }));
    ctx.data.note(id, "paused", "The line was paused.", now);
    ctx.telemetry.record("line.paused", { line: id, rule_id: line.record.pushed.rule_id }, { by, kept_on: keptOn });
    await engine.watcher.refreshLists();
    ctx.hub.changed("floor", "needs_you", "settings", `line:${id}`);
    return {
      ok: true,
      sentence:
        keptOn === "sensei"
          ? "The line is paused on Sensei. It stays paused when Genba is closed. Issues being worked on finish."
          : "The line is paused here. It starts by hand, so Genba sends it nothing until you resume it.",
    };
  });
}

/** Starts a line again, whoever paused it. Only items Sensei makes after this count toward stopping it again. */
export function resumeLine(engine: Engine, id: string): Promise<Done> {
  const { ctx } = engine;
  return ctx.turn(id, async () => {
    const line = mustLine(engine, id);
    if (!line.record.pushed || !line.record.on) throw new Refusal("line_is_off", "This line is off. Turn it on instead.", 409);
    await engine.watcher.refreshLists();
    const was = pausedOf(ctx, line);
    const { rule, schedule } = ctx.starts(line);
    if (rule?.paused) await ctx.must().resumeRule(rule.id);
    if (schedule && !schedule.enabled) await ctx.must().updateSchedule(schedule.id, { enabled: true });
    const now = ctx.now().toISOString();
    // What failed before the pause does not count again toward stopping the line.
    const after = await newestOnSensei(engine, line);
    ctx.stopping.delete(id);
    ctx.data.setLine(id, { paused: null, failures_after: after });
    ctx.data.note(id, "resumed", "The line was resumed.", now);
    const stopped = was?.since ? Math.max(0, Math.round((Date.parse(now) - Date.parse(was.since)) / 1000)) : null;
    ctx.telemetry.record(
      "line.resumed",
      { line: id, rule_id: line.record.pushed.rule_id },
      { kept_on: rule || schedule ? "sensei" : "genba", after: was?.by ?? "nobody", stopped_s: stopped },
    );
    await engine.watcher.refreshLists();
    ctx.hub.changed("floor", "needs_you", "settings", `line:${id}`);
    engine.watcher.soon();
    return { ok: true, sentence: "The line runs again." };
  });
}

/**
 * Pauses every line. It reads the rules and schedules from Sensei itself,
 * so a line this Genba has no file for is paused too, and it says which
 * could not be paused.
 */
export async function stopAll(engine: Engine): Promise<StopAllResult> {
  const { ctx } = engine;
  const client = ctx.must();
  const now = ctx.now().toISOString();
  const paused: StopAllResult["paused"] = [];
  const couldNot: StopAllResult["could_not"] = [];
  const nameOf = (line: string, otherwise?: string | null): string => ctx.line(line)?.name ?? otherwise ?? line;
  const done = new Set<string>();
  const mark = (line: string, name: string): void => {
    if (done.has(line)) return;
    done.add(line);
    paused.push({ line, name });
    if (ctx.data.line(line).pushed) {
      ctx.data.setLine(line, { paused: { by: "person", at: now, why: "" } });
      ctx.data.note(line, "paused", "The line was paused with Stop all lines.", now);
    }
  };
  const failed = (line: string, name: string, thrown: unknown): void => {
    couldNot.push({ line, name, sentence: toProblem(thrown, "").message });
  };

  if (ctx.have.rules !== false) {
    try {
      for (const rule of await client.rules()) {
        const line = lineOfAgent(rule.start?.agent);
        if (!line || rule.paused) continue;
        try {
          await client.pauseRule(rule.id);
          mark(line, nameOf(line, rule.name));
        } catch (thrown) {
          failed(line, nameOf(line, rule.name), thrown);
        }
      }
    } catch (thrown) {
      if (!toProblem(thrown, "").missing) couldNot.push({ line: "", name: "Lines that start from a label", sentence: `Genba could not read the rules from Sensei. ${toProblem(thrown, "").message}` });
    }
  }
  try {
    for (const schedule of await client.schedules()) {
      const line = schedule.agent.startsWith(PREFIX) ? lineOfAgent(schedule.agent) : null;
      if (!line || !schedule.enabled) continue;
      try {
        await client.updateSchedule(schedule.id, { enabled: false });
        mark(line, nameOf(line));
      } catch (thrown) {
        failed(line, nameOf(line), thrown);
      }
    }
  } catch (thrown) {
    couldNot.push({ line: "", name: "Lines that start on a schedule", sentence: `Genba could not read the schedules from Sensei. ${toProblem(thrown, "").message}` });
  }
  // Lines that start by hand have nothing on Sensei to pause: Genba stops sending to them.
  for (const line of ctx.lines()) {
    if (line.record.on && !line.record.paused && startOf(line)?.kind === "by_hand" && !done.has(line.id)) mark(line.id, line.name);
  }

  const working = ctx.store.allLive().filter((item) => !item.try && isLive(item) && item.state !== "needs_person").length;
  ctx.telemetry.record("stop_all", {}, { paused: paused.length, could_not: couldNot.length, still_working: working });
  await engine.watcher.refreshLists();
  ctx.hub.changed("floor", "needs_you", "settings");
  const parts = [
    paused.length === 0 ? "No line was running" : paused.length === 1 ? "1 line was paused" : `${paused.length} lines were paused`,
    couldNot.length > 0 ? `${couldNot.length} could not be paused` : "",
  ].filter(Boolean);
  const rest = working > 0 ? ` ${working === 1 ? "The 1 issue being worked on finishes" : `The ${working} issues being worked on finish`}.` : "";
  return { ok: true, sentence: `${parts.join(", and ")}.${rest}`, paused, could_not: couldNot, still_working: working };
}

// ---------------------------------------------------------------- limits

const LIMITS = ["at_once", "a_day", "a_month", "an_item"] as const;

/** Changes a line's limits in its file, and sends them to Sensei when the line is on and was in step. */
export async function changeLimits(engine: Engine, id: string, request: LimitsRequest): Promise<Done> {
  const { ctx } = engine;
  const line = mustLine(engine, id);
  const file = ctx.folder.get(id);
  const elsewhere = keptElsewhere(engine);
  if (elsewhere) throw elsewhere;
  if (!file || !line.line) throw new Refusal("line_has_problems", "The line's file has problems. Fix them first.", 422, line.problems);
  const inStep = line.record.on && line.record.pushed?.digest === line.compiled?.digest;
  const doc = parseDocument(file.text);
  if (!isMap(doc.get("limits"))) doc.set("limits", doc.createNode({}));
  const changed: (typeof LIMITS)[number][] = [];
  for (const key of LIMITS) {
    const value = request?.[key];
    if (value === undefined) continue;
    if (value === null && key !== "at_once") doc.deleteIn(["limits", key]);
    else if (typeof value === "number" && Number.isFinite(value) && value > 0) doc.setIn(["limits", key], value);
    else throw new Refusal("bad_limit", "A limit is a number above zero.");
    changed.push(key);
  }
  if (changed.length === 0) throw new Refusal("bad_limit", "Say which limit to change.");
  ctx.folder.write(id, doc.toString({ lineWidth: 0 }));
  for (const key of changed) {
    ctx.telemetry.record("limit.changed", { line: id }, { limit: key, value: request[key] ?? -1 });
  }
  ctx.hub.changed("floor", "settings", `line:${id}`);
  if (!inStep) return { ok: true, sentence: "The limit is saved in the line's file. Turn the line on to send it to Sensei." };
  const ready = await prepare(engine, id);
  if (!ready.plan.can_turn_on) return { ok: true, sentence: `The limit is saved in the line's file. It was not sent: ${ready.plan.blockers[0]}` };
  const pushed = await sendLine(engine, id, ready.compiled, ready.sensei, ctx.now().toISOString());
  ctx.data.setLine(id, { pushed });
  await engine.watcher.refreshLists();
  ctx.hub.changed("floor", `line:${id}`);
  return { ok: true, sentence: "The limit is saved in the line's file and on Sensei." };
}
