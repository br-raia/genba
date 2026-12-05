/**
 * What a line on the floor says when it is not simply flowing, and the one
 * thing to do about it. Kept apart from the drawing so its order is held
 * by tests.
 */
import type { FloorLine } from "../../shared/api.js";

export type TellDo = "answer" | "why" | "plan" | "fix" | "resume" | "offer" | "merge" | "lowered" | null;

/** One sentence and one button for a line, or null when it only flows. What holds work up comes first. */
export function tell(line: FloorLine): { sentence: string; tone: "ask" | "bad" | "idle"; button: TellDo } | null {
  if (line.problems.length > 0) return { sentence: line.problems[0].sentence, tone: "bad", button: "fix" };
  if (line.state === "needs_person") return { sentence: line.sentence, tone: "ask", button: "answer" };
  // A line that stopped itself says why in one sentence, at the station that stopped. The way on is the button.
  if (line.state === "stopped" && line.stopped) return { sentence: `This line stopped itself: ${line.stopped.sentence}`, tone: "bad", button: "resume" };
  if (line.state === "stopped") return { sentence: line.sentence, tone: "bad", button: line.paused?.by === "person" ? "resume" : "why" };
  if (line.state === "not_pushed" || line.state === "off") return { sentence: line.sentence, tone: "idle", button: "plan" };
  if (line.stopping) return { sentence: line.sentence, tone: "bad", button: null };
  const drifted = line.sync.state !== "in_sync" && line.sync.state !== "not_known" && line.sync.state !== "not_pushed";
  if (drifted) return { sentence: line.sync.sentence, tone: "idle", button: "plan" };
  // A revert lowered the line: said until a person raises it again. A pull request that takes a change back still shows in Needs you.
  if (line.lowered) return { sentence: line.lowered, tone: "ask", button: "lowered" };
  // A merge that waits holds no item up, so it comes after what does. Nothing merges until a person allows it.
  if (line.merges) return { sentence: line.merges.sentence, tone: "ask", button: "merge" };
  if (line.offer) return { sentence: line.offer.sentence, tone: "ask", button: "offer" };
  if (line.state === "quiet") return { sentence: line.sentence, tone: "idle", button: null };
  return null;
}
