/**
 * What a line's own page says first: its state in one sentence, what that
 * means, and the one thing to do, or that nothing is needed. Built on
 * demand from what Genba keeps. Nothing here calls Sensei.
 */
import type { FloorLine, LineNow, LineSource, PathAction } from "../shared/api.js";
import type { Context, KnownLine } from "../engine/context.js";
import { count } from "./lines.js";
import { setupPathOf } from "./path.js";
import { mayAnswer } from "./people.js";

const go = (label: string, does: string, to: PathAction["to"], needs: PathAction["needs"] = null): PathAction => ({ label, does, do: "go", to, needs });

/**
 * What starts a line, in one sentence. That an issue can be given from here
 * is said of a line that is on, to someone who may give one. Someone who may
 * only see is not told they can.
 */
export function startsWords(source: LineSource, on: boolean, mayGive = true): string {
  const by = on && mayGive ? "You can also give it one from here." : "";
  if (source.kind === "github" && source.label) return `It starts when an issue gets the label ${source.label} on GitHub. ${by}`.trim();
  if (source.kind === "schedule") return `It starts ${source.text.charAt(0).toLowerCase()}${source.text.slice(1)}.`;
  return mayGive ? "It starts when you give it an issue." : "It starts when it is given an issue.";
}

/**
 * The state of a line and its one next action. What is wrong comes first,
 * then what waits for a person, then what the line does by itself.
 */
export function lineNow(ctx: Context, line: KnownLine, view: FloorLine): LineNow {
  const name = line.name;
  const id = line.id;
  const give = go("Give it an issue", "You pick open issues and Sensei starts on them for real.", { page: "setup", line: id }, "answer");
  const file = go("Open its file", "Opens the line's file, with each problem beside its place.", { page: "line", id, tab: "rules" });

  // A file that is gone cannot be opened: the sentence says what is left to do.
  if (line.file === null && line.record.pushed) {
    return { headline: `The file of ${name} is gone.`, means: view.sentence, action: null, second: null };
  }
  if (view.problems.length > 0) {
    return {
      headline: `${name} has ${count(view.problems.length, "problem")} in its file.`,
      means: line.record.pushed && line.record.on ? "It still runs as it was when it was turned on. A change to it takes effect once the file is right." : "It cannot be tried or turned on until that is fixed.",
      action: file,
      second: null,
    };
  }
  if (view.stopping) return { headline: `${name} is stopping.`, means: view.sentence, action: null, second: null };

  if (view.stopped) {
    const last = view.stopped.items[0];
    const resume: PathAction = { label: "Resume the line", does: "The line starts on issues again. Nothing that already ended is run again.", do: "resume", to: { page: "line", id }, needs: "change" };
    return {
      headline: `${name} stopped itself.`,
      means: `${view.stopped.sentence} It starts nothing until a person resumes it.`,
      action: last ? go(`Look at ${last.ref}`, "Opens the last issue that failed, with what each step did.", { page: "item", id: last.id }) : resume,
      second: last ? resume : null,
    };
  }
  if (view.paused) {
    return {
      headline: `${name} is paused.`,
      means: view.paused.by === "person" ? "A person paused it. It starts nothing until it is resumed. Work that was under way goes on." : view.paused.sentence,
      action: { label: "Resume the line", does: "The line starts on issues again.", do: "resume", to: { page: "line", id }, needs: "change" },
      second: null,
    };
  }

  // Until its first result a line is on the path, and says what the path says.
  const path = setupPathOf(ctx, line);
  if (path) return { headline: path.headline, means: path.means, action: path.action, second: path.second };

  if (!line.record.pushed || !line.record.on) {
    return {
      headline: `${name} is off.`,
      // Turning a line off starts nothing new. What it had begun is still followed, and the page says so.
      means:
        view.on_the_line > 0
          ? `Nothing new starts on it. ${view.on_the_line === 1 ? "The 1 issue it had begun is" : `The ${view.on_the_line} issues it had begun are`} still listed below, where each stands.`
          : "Nothing starts it. What it did before is still listed below.",
      // It was on before, so turning it on again is not a step of setting it up: the person stays on the line's page.
      action: { label: "Turn the line on", does: "From then on Sensei works for real on each issue the line is given.", do: "turn_on", to: { page: "line", id }, needs: "change" },
      second: null,
    };
  }
  if (view.needs?.item) {
    const ref = view.needs.item.ref;
    return view.needs.for_you
      ? { headline: `${ref} is waiting for you.`, means: "Sensei stopped before going on. Nothing happens on it until you answer.", action: go(`Look at ${ref}`, "Opens the issue with what was done, the proof and the answers.", { page: "item", id: view.needs.item.id }, "answer"), second: give }
      : { headline: view.needs.sentence, means: "Nothing happens on it until it is answered. The line goes on with its other issues.", action: null, second: go(`Open ${ref}`, "Opens the issue with what was done and the proof.", { page: "item", id: view.needs.item.id }) };
  }
  if (view.merges) {
    const many = view.merges.to_allow > 1;
    return {
      headline: view.merges.sentence,
      means: many
        ? "Each passed what the line asks for. A pull request is merged only when a person allows it, one at a time."
        : "It passed what the line asks for. It is merged only when a person allows it.",
      // What waits is listed in Needs you, where each has its card: the commit, its checks and the button.
      action: go(
        many ? "See the merges" : "See the merge",
        many ? "Opens Needs you at the one that waited longest. Each is allowed or left there, one at a time." : "Opens it in Needs you, where the merge is allowed or left.",
        { page: "needs_you", at: view.merges.first },
        "answer",
      ),
      second: give,
    };
  }
  // A revert lowered the line. Nothing is asked for: it says why, and where it can be raised again.
  if (view.lowered && !view.offer) {
    return {
      headline: `${name} was lowered after a revert.`,
      means: view.lowered,
      action: null,
      second: go("See what it may do", "Opens what the line may do by itself, where it can be raised again.", { page: "line", id, tab: "may" }),
    };
  }
  if (view.offer) {
    return {
      headline: `${name} can be allowed to do more.`,
      means: view.offer.sentence,
      action: go("See the offer", "Opens what the line may do by itself, with the offer and the numbers it is made from.", { page: "line", id, tab: "may" }, null),
      second: give,
    };
  }
  if (view.on_the_line > 0) {
    return {
      headline: view.on_the_line === 1 ? `${name} is working on 1 issue.` : `${name} is working on ${view.on_the_line} issues.`,
      means: "There is nothing to do. The picture below shows the step each one is at.",
      action: null,
      second: give,
    };
  }
  const full = view.limits.a_day.reached || view.limits.a_month.reached;
  return {
    headline: full ? `${name} is on, and has spent its limit.` : `${name} is on. Nothing is being worked on.`,
    means: full ? view.sentence : startsWords(view.source, true, mayAnswer(ctx)),
    action: full ? null : give,
    second: null,
  };
}
