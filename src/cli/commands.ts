/**
 * The commands that do in a terminal what the pages do to a line. Each one
 * calls the same action the page calls, and prints the same sentences. A
 * command that changes something shows what it would do and asks first.
 *
 * Nothing here reads or prints the Sensei key.
 */
import { askSomeone, mustHaveAsk, peopleList, personNamed } from "../actions/ask.js";
import { draftState, draftsView, DRAFT_WAIT_MS, startDraft } from "../actions/draft.js";
import { answerItem } from "../actions/items.js";
import { changeLevel, considerOffer, declineOffer, planLevel } from "../actions/levels.js";
import { createLine, planLine, turnOn } from "../actions/lines.js";
import { tryLine, tryState } from "../actions/try.js";
import type { Engine } from "../engine/engine.js";
import { does, levelNow, levelView, numbersSentence, openOffer } from "../floor/levels.js";
import { floorLine, money } from "../floor/lines.js";
import { needsYou, numbers } from "../floor/pages.js";
import { draftRequest } from "../lines/draft.js";
import { SHAPES } from "../lines/shapes.js";
import { Refusal } from "../refusal.js";
import type { DraftLine, DraftPart, Plan } from "../shared/api.js";
import { DRAFT_PARTS } from "../shared/draft.js";
import { compareLevels, LEVEL_WORDS, LEVELS } from "../shared/rules.js";
import type { Command } from "./args.js";

/** How a command speaks and asks. A test gives its own. */
export interface Io {
  say(line: string): void;
  /** Asks yes or no. Null when there is no terminal to ask in. */
  ask: ((question: string) => Promise<boolean>) | null;
  /** Waits between two looks at Sensei. */
  wait(ms: number): Promise<void>;
}

export type LineCommand = Extract<Command, { name: "needs" | "answer" | "people" | "ask" | "plan" | "push" | "try" | "numbers" | "may" | "draft" }>;

/** The name a usage event gives a command: `may.accept`, `push`. Never what was typed after it. */
export function commandCode(command: Exclude<Command, { name: "serve" | "help" | "version" }>): string {
  return command.name === "may" && command.act !== "show" ? `may.${command.act}` : command.name;
}

/** The line a person named, by its id or by its name. */
export function lineNamed(engine: Engine, text: string): string {
  const lines = engine.ctx.lines();
  const found = lines.find((line) => line.id === text) ?? lines.find((line) => line.name.toLowerCase() === text.toLowerCase());
  if (!found) throw new Refusal("not_found", `There is no line ${text} here. genba status lists the lines.`, 404);
  return found.id;
}

/** The issue a person named: the id `genba needs` prints for it, or its number when one waiting issue has it. */
function itemNamed(engine: Engine, text: string): string {
  const { store } = engine.ctx;
  if (store.get(text)) return text;
  const number = Number(text.replace(/^#/, ""));
  if (!Number.isInteger(number) || number < 1) return text;
  const waiting = store.allLive().filter((item) => item.state === "needs_person" && !item.try && item.number === number);
  if (waiting.length > 1) throw new Refusal("more_than_one", `${waiting.length} issues that wait are #${number}. Use the id that genba needs prints.`, 409);
  if (waiting.length === 0) throw new Refusal("not_found", `No issue #${number} waits for an answer. genba needs lists what waits.`, 404);
  return waiting[0].id;
}

/** True when the person said yes, or passed --yes. Refuses where there is nobody to ask. */
async function agreed(io: Io, yes: boolean, question: string): Promise<boolean> {
  if (yes) return true;
  if (!io.ask) throw new Refusal("nobody_to_ask", "This changes something on Sensei, and there is no terminal to ask in. Pass --yes to do it.", 409);
  return io.ask(question);
}

const ACT_WORD: Record<Plan["steps"][number]["action"], string> = { create: "Make", change: "Change", keep: "Keep", remove: "Remove" };

/** The plan as the dialog shows it: the summary, what stands in the way, each step, the notes. */
function sayPlan(io: Io, plan: Plan): void {
  io.say(plan.summary);
  for (const blocker of plan.blockers) io.say(`  In the way: ${blocker}`);
  for (const step of plan.steps) {
    io.say(`  ${ACT_WORD[step.action].padEnd(6)}  ${step.sentence}`);
    for (const change of step.changes.slice(0, 6)) {
      const cut = (text: string | null): string => (text === null ? "nothing" : text.length > 80 ? `${text.slice(0, 77)}...` : text);
      io.say(`            ${change.what}: ${cut(change.from)} -> ${change.to === null ? "taken away" : cut(change.to)}`);
    }
  }
  for (const note of plan.notes) io.say(`  Note: ${note}`);
}

function sayProblems(engine: Engine, io: Io, id: string): void {
  const line = engine.ctx.line(id);
  for (const problem of line?.problems ?? []) io.say(`${line?.file ?? id}${problem.line !== null ? `:${problem.line}` : ""}  ${problem.sentence}`);
}

async function needs(engine: Engine, io: Io): Promise<void> {
  const found = needsYou(engine.ctx, 200, 0);
  if (found.total === 0) return io.say("Nothing needs you.");
  const kinds = new Set<string>();
  for (const need of found.items) {
    kinds.add(need.kind);
    io.say(`${(need.kind === "item" ? "issue" : need.kind).padEnd(5)}  ${(need.kind === "item" ? need.id : need.kind === "merge" ? need.item.id : need.line).padEnd(36)}  ${need.line_name}: ${need.sentence}`);
  }
  if (found.total > found.items.length) io.say(`And ${found.total - found.items.length} more.`);
  if (kinds.has("item")) io.say("Answer an issue with: genba answer <issue> approve|correct|reject [words]");
  if (kinds.has("line")) io.say("Start a line again with: genba resume <line>");
  if (kinds.has("offer")) io.say("Answer an offer with: genba may <line> accept, or genba may <line> decline");
  // A merge is allowed by a person at a page. No command does it.
  if (kinds.has("merge")) io.say("Allow a merge on the issue's page. No command allows a merge.");
}

/** Who can be asked, and who cannot. An id is printed so that one of two people with the same name can be named. */
async function people(engine: Engine, io: Io): Promise<void> {
  const found = await peopleList(engine);
  const wide = Math.max(0, ...found.people.map((person) => person.label.length));
  for (const person of found.people) {
    io.say(`${person.label.padEnd(wide)}  ${(person.can_answer ? "can be asked" : "cannot answer").padEnd(13)}  ${(person.you ? "you" : "").padEnd(3)}  ${person.id}`);
  }
  io.say(found.sentence);
}

async function plan(engine: Engine, io: Io, id: string): Promise<Plan> {
  sayProblems(engine, io, id);
  const found = await planLine(engine, id);
  const line = engine.ctx.line(id);
  if (line) io.say(floorLine(engine.ctx, line).sync.sentence);
  sayPlan(io, found);
  if (!found.can_turn_on) throw new Refusal("cannot_turn_on", found.blockers[0], 409);
  return found;
}

async function push(engine: Engine, io: Io, id: string, yes: boolean): Promise<void> {
  const found = await plan(engine, io, id);
  const line = engine.ctx.line(id);
  // A line set to offer its merges changes nothing on Sensei, and is still a change Genba must take.
  const taken = line?.compiled?.digest === line?.record.pushed?.digest;
  if (line?.record.on && !line.record.paused && taken && found.steps.every((step) => step.action === "keep")) return io.say("Nothing was changed.");
  if (!(await agreed(io, yes, "Send this to Sensei and turn the line on?"))) return io.say("Nothing was changed.");
  io.say((await turnOn(engine, id, found.digest)).sentence);
}

/** How often a try is looked at, and for how long before the command stops waiting. */
const TRY_EVERY_MS = 2000;
const TRY_FOR_MS = 30 * 60_000;

async function tryIt(engine: Engine, io: Io, id: string, issues: number[], yes: boolean): Promise<void> {
  sayProblems(engine, io, id);
  const cost = await tryLine(engine, id, { items: issues, estimate_only: true });
  io.say(`${cost.sentence} A try pushes nothing and opens nothing.`);
  if (!(await agreed(io, yes, "Try it?"))) return io.say("Nothing was tried.");
  const started = await tryLine(engine, id, { items: issues });
  io.say(started.sentence);
  if (!started.try_id) return;
  let view = tryState(engine, started.try_id);
  for (let waited = 0; !view.done && waited < TRY_FOR_MS; waited += TRY_EVERY_MS) {
    await io.wait(TRY_EVERY_MS);
    await engine.watcher.round();
    view = tryState(engine, started.try_id);
  }
  for (const item of view.items) io.say(`${item.ref.padEnd(6)}  ${item.sentence}${item.checked ? ` It checked: ${item.checked.replace(/\.$/, "")}.` : ""}${item.unproven ? ` Not proven: ${item.unproven.replace(/\.$/, "")}.` : ""}`);
  if (!view.done) return io.say("The try is still running on Sensei. Open Genba to see how it ends.");
  io.say(view.summary);
  io.say(`It cost ${money(view.cost_usd)}. ${view.from_here}`);
}

async function lineNumbers(engine: Engine, io: Io, id: string): Promise<void> {
  const { ctx } = engine;
  await engine.watcher.fill(id);
  const line = ctx.line(id);
  if (!line) return;
  const found = numbers(ctx, 30, id);
  const go = found.where_items_go;
  const spent = Math.round(found.spend_each_day.reduce((sum, day) => sum + day.usd, 0) * 100) / 100;
  io.say(`${line.name}, the last ${found.days} days`);
  io.say(`Issues: ${go.came_in} started, ${go.came_out} finished.`);
  for (const station of go.stations) {
    if (station.stopped_here > 0) io.say(`  ${station.name} stopped ${station.stopped_here} of the ${station.reached} that reached it.`);
  }
  const pulls = found.pull_requests;
  io.say(`${pulls.sentence}${pulls.known && pulls.checks_failing > 0 ? ` ${pulls.checks_failing} of the open ${pulls.checks_failing === 1 ? "has" : "have"} failing checks.` : ""}`);
  const typical = found.cost_of_a_pull_request.typical_usd;
  io.say(`Spent: ${money(spent)}.${typical !== null ? ` A pull request that was ${found.cost_of_a_pull_request.counts} cost about ${money(typical)}.` : ""}`);
  io.say(found.where_the_time_goes.sentence);
  const level = levelView(ctx, line);
  if (level) io.say(`This line ${does(level.now)}. ${level.sentence}`);
  io.say(found.built_from.sentence);
}

async function may(engine: Engine, io: Io, id: string, command: Extract<Command, { name: "may" }>): Promise<void> {
  const { ctx } = engine;
  // The line's own issues are read now, so the offer is as its numbers stand.
  await engine.watcher.fill(id);
  considerOffer(engine, id);
  const line = ctx.line(id);
  const now = line ? levelNow(line) : null;
  const view = line ? levelView(ctx, line) : null;
  if (!line || !now || !view) throw new Refusal("no_levels", "This line changes no repository, so there is nothing to allow it.", 409);
  const offer = openOffer(ctx, line);

  if (command.act === "show") {
    io.say(line.name);
    const wide = Math.max(...view.steps.map((step) => step.name.length));
    for (const step of view.steps) {
      io.say(`${step.at === "now" ? ">" : " "} ${step.id.padEnd(9)} ${step.name.padEnd(wide)}  ${step.at === "now" ? "now" : step.can === "accept" ? "offered" : ""}`.trimEnd());
    }
    io.say(view.sentence);
    io.say(numbersSentence(offer?.numbers ?? view.numbers));
    io.say(view.rule);
    if (view.locked) io.say(view.locked);
    if (offer) io.say(`Say yes with: genba may ${id} accept. Say no with: genba may ${id} decline.`);
    return;
  }

  if (command.act === "accept" || command.act === "decline") {
    if (!offer) throw new Refusal("no_offer", `This line has no offer now. genba may ${id} says where it stands.`, 409);
    if (command.act === "decline") return io.say((await declineOffer(engine, id, { offer: offer.id })).sentence);
    const found = await planLevel(engine, id, offer.to);
    io.say(offer.sentence);
    io.say(numbersSentence(offer.numbers));
    sayPlan(io, found);
    if (!found.can_turn_on) throw new Refusal("cannot_turn_on", found.blockers[0], 409);
    if (!(await agreed(io, command.yes, "Let it?"))) return io.say("Nothing was changed. The offer still stands.");
    return io.say((await changeLevel(engine, id, { to: offer.to, digest: found.digest, offer: offer.id })).sentence);
  }

  const at = LEVELS.indexOf(now);
  const to = command.act === "lower" ? (command.to ?? LEVELS[at - 1]) : LEVELS[at + 1];
  if (command.act === "lower") {
    if (!to) throw new Refusal("lowest", "This line only proposes already. There is nothing lower.", 409);
    if (compareLevels(to, now) >= 0) throw new Refusal("not_lower", `That is not lower. This line ${does(now)}.`, 409);
  } else if (!to) {
    throw new Refusal("highest", "This line is on the top level already.", 409);
  }
  const found = await planLevel(engine, id, to);
  io.say(`This line ${does(now)}. After this it ${does(to)}.`);
  sayPlan(io, found);
  if (!found.can_turn_on) throw new Refusal("cannot_turn_on", found.blockers[0], 409);
  if (!(await agreed(io, command.yes, command.act === "lower" ? "Lower it?" : "Raise it?"))) return io.say("Nothing was changed.");
  io.say((await changeLevel(engine, id, { to, digest: found.digest })).sentence);
}

/** A part of a drafted line in words, as the page shows it in its fields. */
function partWords(line: DraftLine, part: DraftPart): string {
  const shape = SHAPES.find((one) => one.id === line.shape);
  switch (part) {
    case "repo":
      return line.repo ?? "none yet";
    case "starts":
      return line.label === null ? "by hand" : `when an issue gets the label ${line.label}`;
    case "does":
      return `${shape?.name ?? line.shape}: ${(shape?.stations ?? []).map((station) => station.name).join(", ")}`;
    case "asks":
      // The command runs on one machine, where a line asks whoever sits at it.
      return "you, on this machine";
    case "may":
      return line.level === null ? "nothing: it changes no repository" : LEVEL_WORDS[line.level].name.toLowerCase();
    case "limits": {
      const { limits } = line;
      const money$ = [limits.a_day !== null ? `${money(limits.a_day)} a day` : "", limits.a_month !== null ? `${money(limits.a_month)} a month` : "", limits.an_item !== null ? `${money(limits.an_item)} an issue` : ""];
      return [`${limits.at_once} at once`, ...money$.filter(Boolean)].join(", ");
    }
  }
}

/** How often a draft is looked at while Sensei makes it. */
const DRAFT_EVERY_MS = 1500;

/**
 * Drafts a line from a sentence and prints it. It says what a draft costs
 * and asks first. Nothing is saved without `--save`, and nothing is ever
 * turned on: that is `genba push`.
 */
async function draft(engine: Engine, io: Io, command: Extract<Command, { name: "draft" }>): Promise<void> {
  const about = draftsView(engine);
  if (!about.can) throw new Refusal("cannot_draft", about.sentence, 409);
  io.say(`${about.sentence} ${command.save ? "The draft is saved as a line's file, and nothing is turned on." : "Nothing is saved, and nothing is turned on."}`);
  if (!(await agreed(io, command.yes, "Draft it?"))) return io.say("Nothing was drafted.");
  let view = await startDraft(engine, { sentence: command.sentence });
  for (let waited = 0; view.state === "working" && waited <= DRAFT_WAIT_MS + DRAFT_EVERY_MS; waited += DRAFT_EVERY_MS) {
    await io.wait(DRAFT_EVERY_MS);
    view = await draftState(engine, view.id);
  }
  const { line } = view;
  // A draft that came to nothing can still have cost something, most of all one Sensei stopped at its limit.
  if (!line) throw new Refusal("no_draft", `${view.sentence}${view.cost_usd ? ` The draft cost ${money(view.cost_usd)}.` : ""}`, 409);
  io.say(line.name);
  const wide = Math.max(...DRAFT_PARTS.map((part) => part.word.length));
  for (const part of DRAFT_PARTS) {
    io.say(`  ${part.word.padEnd(wide)}  ${partWords(line, part.id)}${line.filled.includes(part.id) ? "  (from the sentence)" : ""}`);
    for (const note of line.notes.filter((one) => one.part === part.id)) io.say(`  ${" ".repeat(wide)}  Note: ${note.sentence}`);
  }
  if (view.cost_usd !== null) io.say(`The draft cost ${money(view.cost_usd)}.`);
  if (!command.save) return io.say("Nothing was saved. Add --save to save a draft as a line's file.");
  if (line.repo === null) throw new Refusal("draft_not_enough", "The draft has no repository, so nothing was saved. Name a connected repository in the sentence.", 409);
  const made = createLine(engine, draftRequest(line, line.repo, view.id));
  io.say(`Saved as ${made.file ?? made.id}. It is not on. Try it with genba try ${made.id} <issue>, or turn it on with genba push ${made.id}.`);
}

/** Runs one of the commands about a line. Throws a refusal with one sentence when it cannot. */
export async function runCommand(engine: Engine, command: LineCommand, io: Io): Promise<void> {
  switch (command.name) {
    case "needs":
      return needs(engine, io);
    case "answer": {
      const done = await answerItem(engine, itemNamed(engine, command.item), { decision: command.decision, text: command.text || undefined });
      return io.say(done.sentence);
    }
    case "people":
      return people(engine, io);
    case "ask": {
      mustHaveAsk(engine);
      const person = await personNamed(engine, command.person);
      const done = await askSomeone(engine, itemNamed(engine, command.item), { person, note: command.note || undefined });
      return io.say(done.sentence);
    }
    case "plan":
      await plan(engine, io, lineNamed(engine, command.line));
      return;
    case "push":
      return push(engine, io, lineNamed(engine, command.line), command.yes);
    case "try":
      return tryIt(engine, io, lineNamed(engine, command.line), command.issues, command.yes);
    case "numbers":
      return lineNumbers(engine, io, lineNamed(engine, command.line));
    case "may":
      return may(engine, io, lineNamed(engine, command.line), command);
    case "draft":
      return draft(engine, io, command);
  }
}
