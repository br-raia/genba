/**
 * What the pages say first where a person arrives from somewhere else:
 * each part of Settings, an issue whose pull request waits to be merged
 * here or was reverted, and a line where merges wait or that was lowered.
 */
import { describe, expect, it } from "vitest";
import { askRevert } from "../src/actions/merge.js";
import { lineNow } from "../src/floor/line.js";
import { floorLine } from "../src/floor/lines.js";
import type { ItemDetail, LineNow } from "../src/shared/api.js";
import { filesSay, limitsSay, teamSay, thisGenbaSay } from "../src/web/lib/settings.js";
import { mainIsPull, storyPill } from "../src/web/lib/work.js";
import { detail, mergedByHand, mergedHere, mergeNeeds, merging, out, reverted, waiting } from "./merging.js";
import { LINE, pass, type Stage } from "./stage3.js";

const stageOf = (options: Parameters<typeof merging>[0] = {}): Promise<Stage> => merging(options);
const top = (item: ItemDetail): Pick<ItemDetail, "headline" | "means" | "after"> => ({ headline: item.headline, means: item.means, after: item.after });
const now = (stage: Stage): LineNow => {
  const line = stage.engine.ctx.line(LINE)!;
  return lineNow(stage.engine.ctx, line, floorLine(stage.engine.ctx, line));
};

describe("what each part of Settings says first", () => {
  it("says where Genba runs and whether it is signed in, and asks for a key only when there is none", () => {
    expect(thisGenbaSay("demo")).toEqual({ head: "This is a demo on this machine, with made-up data.", means: "It reaches no real Sensei and spends nothing. Nothing here needs doing." });
    expect(thisGenbaSay("ok")).toEqual({ head: "Genba runs on this machine and is signed in to Sensei.", means: "Below is where it keeps its files and which key it uses. Nothing here needs doing." });
    expect(thisGenbaSay("unreachable").head).toBe("Genba runs on this machine, and Sensei cannot be reached.");
    expect(thisGenbaSay("unreachable").means).not.toContain("Nothing here needs doing.");
    expect(thisGenbaSay("no_key")).toEqual({ head: "Genba runs on this machine and is not signed in to Sensei.", means: "Nothing runs until it is. Paste a key under Sign-in to Sensei and press Save the key." });
    expect(thisGenbaSay("refused")).toEqual({ head: "Genba runs on this machine, and Sensei refused its key.", means: "Nothing runs until Sensei takes a key. Paste a new one under Sign-in to Sensei and press Save the key." });
  });

  it("tells each person on a server what they may do there", () => {
    expect(teamSay("see").means).toBe("You can see every page and change nothing. What a person may do follows their role on Sensei. Nothing here needs doing.");
    expect(teamSay("answer").means).toBe("You can answer what waits and give a line an issue. What a person may do follows their role on Sensei. Nothing here needs doing.");
    expect(teamSay("change").means).toBe("You can change lines and limits, and set a developer to see only. What a person may do follows their role on Sensei. Nothing here needs doing.");
    expect(teamSay(null)).toEqual({ head: "This Genba is a server. Everyone signs in with Sensei.", means: "What a person may do follows their role on Sensei. Nothing here needs doing." });
  });

  it("says where a limit is changed, and who changes it", () => {
    expect(limitsSay(0, true)).toEqual({ head: "There is no line yet, so there are no limits yet.", means: "A limit says how many issues a line works on at once and how much it may spend. Each line gets its own when it is made." });
    expect(limitsSay(1, true).head).toBe("The two rules Genba goes by, and the limits of the line.");
    expect(limitsSay(4, true)).toEqual({
      head: "The two rules Genba goes by, and the limits of 4 lines.",
      means: "A limit says how many issues a line works on at once and how much it may spend. Nothing here needs doing. To change a limit, open the line.",
    });
    expect(limitsSay(4, false).means).toBe("A limit says how many issues a line works on at once and how much it may spend. Nothing here needs doing. An admin changes a limit on the line's page.");
  });

  it("says of the files what is wrong first, then what changed, then that nothing is needed", () => {
    expect(filesSay(0, 0, 0)).toEqual({ head: "There is no line yet, so there is no file yet.", means: "A line is one file: its steps, what each is told, what starts it and its limits." });
    expect(filesSay(3, 1, 2)).toEqual({ head: "1 line has a problem in its file.", means: "Each of the 3 lines is one file. A line with a problem cannot be turned on. Open its file to see where the problem is." });
    expect(filesSay(3, 2, 0).head).toBe("2 lines have a problem in their files.");
    expect(filesSay(3, 0, 1)).toEqual({ head: "1 line is not on Sensei as its file says.", means: "Each of the 3 lines is one file. A file that changed does nothing until the line is turned on again. Open its file to see what would change." });
    expect(filesSay(3, 0, 2).head).toBe("2 lines are not on Sensei as their files say.");
    // A line that was never tried or turned on is not a fault: it is said, and nothing is asked for.
    expect(filesSay(1, 0, 0, 1)).toEqual({ head: "The line is not on Sensei yet.", means: "The line is one file. It is sent to Sensei when the line is tried or turned on. Nothing here needs doing." });
    expect(filesSay(2, 0, 0, 2).head).toBe("No line is on Sensei yet.");
    expect(filesSay(4, 0, 0, 1)).toEqual({ head: "3 of 4 lines are on Sensei as their files say.", means: "Each of the 4 lines is one file. The rest were not tried or turned on yet. Nothing here needs doing." });
    expect(filesSay(1, 0, 0)).toEqual({ head: "The line is on Sensei as its file says.", means: "The line is one file. Nothing here needs doing." });
    expect(filesSay(4, 0, 0)).toEqual({ head: "Every line is on Sensei as its file says.", means: "Each of the 4 lines is one file. Nothing here needs doing." });
  });
});

describe("an issue whose pull request is merged from Genba", () => {
  it("says that it waits for you to allow the merge, and the main button is the one that allows it", async () => {
    const stage = await stageOf();
    const [item] = await out(stage, "passed", 1);
    const shown = detail(stage, item.id);
    expect(top(shown)).toEqual({
      headline: `Pull request #${shown.pull_request?.number} waits for you to allow its merge.`,
      means: "The pull request is open on GitHub. Nobody has allowed the merge yet.",
      after: "Nothing is merged until a person allows it. The card below shows the commit and has the button.",
    });
    expect(shown.merge?.can.allow).toBe(true);
    expect(mainIsPull(shown)).toBe(false);
  });

  it("says that nothing is left once the merge is allowed, and once GitHub merged it", async () => {
    const stage = await stageOf();
    const allowed = detail(stage, (await waiting(stage, 1)).id);
    expect(top(allowed)).toEqual({
      headline: `The merge of pull request #${allowed.pull_request?.number} is allowed.`,
      means: "You allowed the merge. GitHub merges it once its checks pass.",
      after: "There is nothing to do. This page says so when GitHub has merged it.",
    });
    expect(mainIsPull(allowed)).toBe(false);

    const merged = detail(stage, (await mergedHere(stage, 2)).id);
    expect(top(merged)).toEqual({
      headline: `Its pull request #${merged.pull_request?.number} was merged.`,
      means: "The change is in the repository.",
      after: "There is nothing to do. If the change turns out wrong, it can be reverted from the card below.",
    });
    // Once it is merged, opening it on GitHub is a way to look, not the thing to do.
    expect(mainIsPull(merged)).toBe(false);
  });

  it("leaves the merge to GitHub on a line that does not offer it, and the main button opens the pull request", async () => {
    const stage = await stageOf({ level: "opens" });
    const [item] = await out(stage, "passed", 1);
    const shown = detail(stage, item.id);
    expect(shown.merge).toBeNull();
    expect(top(shown)).toEqual({
      headline: `It opened pull request #${shown.pull_request?.number}.`,
      means: "The pull request is open on GitHub.",
      after: "What is left is yours: read it and merge it on GitHub. The issue closes then.",
    });
    expect(mainIsPull(shown)).toBe(true);
    expect(mainIsPull({ ...shown, try: true })).toBe(false);
    expect(mainIsPull({ ...shown, pull_request: null })).toBe(false);
  });

  it("says what became of a pull request that was closed, that is gone, or whose checks fail", async () => {
    const stage = await stageOf({ level: "opens" });
    const [closed, gone, failing] = await out(stage, "passed", 1, 2, 3);
    stage.fake.pull(closed.pr_url as string, null, "closed");
    stage.fake.pull(gone.pr_url as string, null, "missing");
    stage.fake.pull(failing.pr_url as string, null, "failing");
    await pass(stage, 1);
    const number = (id: string): number | null | undefined => detail(stage, id).pull_request?.number;
    expect(top(detail(stage, closed.id))).toEqual({ headline: `Its pull request #${number(closed.id)} was closed without merging.`, means: "The change did not go in.", after: null });
    const missing = detail(stage, gone.id);
    expect(top(missing)).toEqual({ headline: `Its pull request #${number(gone.id)} is gone from GitHub.`, means: missing.pull_request?.sentence, after: null });
    expect(top(detail(stage, failing.id))).toEqual({
      headline: `It opened pull request #${number(failing.id)}.`,
      means: "The pull request is open on GitHub and its checks fail.",
      after: "What is left is yours: read it and merge it on GitHub. The issue closes then.",
    });
  });

  it("says why a merge cannot be allowed here, in the place of what is left to do", async () => {
    const stage = await stageOf({ switched: false });
    const [item] = await out(stage, "passed", 1);
    const shown = detail(stage, item.id);
    expect(shown.merge?.not_possible).toContain("Sensei does not merge into acme/app yet.");
    expect(top(shown)).toEqual({ headline: `It opened pull request #${shown.pull_request?.number}.`, means: "The pull request is open on GitHub.", after: shown.merge?.not_possible });
  });

  it("says first that a merged change is being reverted, and then that it was", async () => {
    const stage = await stageOf();
    const [item] = await mergedByHand(stage, 1);
    await askRevert(stage.engine, item.id);
    await pass(stage, 90);
    const asked = detail(stage, item.id);
    expect(asked.revert?.state).toBe("proposed");
    expect(top(asked)).toEqual({
      headline: "Its change was merged. A pull request that reverts it is open.",
      means: asked.revert?.sentence,
      after: "Nothing is reverted until a person allows that merge. The card below has the button.",
    });
    expect(asked.means).toContain("would revert this change");

    const [other] = await mergedByHand(stage, 2);
    await reverted(stage, other.id);
    const gone = detail(stage, other.id);
    expect(top(gone)).toEqual({ headline: "Its change was merged, then reverted.", means: gone.revert?.sentence, after: null });
    expect(gone.means).toContain("This change was reverted.");

    // The pill above the headline says what became of the pull request, not that one was opened once.
    expect(storyPill(asked, "done", "Pull request opened")).toEqual({ tone: "done", words: "Merged" });
    expect(storyPill(gone, "done", "Pull request opened")).toEqual({ tone: "idle", words: "Merged, then reverted" });
    const [still] = await out(stage, "passed", 3);
    expect(storyPill(detail(stage, still.id), "done", "Pull request opened")).toEqual({ tone: "done", words: "Pull request opened" });
    expect(storyPill({ try: false, revert: null, pull_request: { ...asked.pull_request!, fate: "closed" } }, "done", "Pull request opened")).toEqual({ tone: "idle", words: "Closed without merging" });
    expect(storyPill({ try: false, revert: null, pull_request: { ...asked.pull_request!, fate: "missing" } }, "done", "Pull request opened")).toEqual({ tone: "idle", words: "Pull request gone" });
    expect(storyPill({ try: true, revert: null, pull_request: null }, "idle", "Worked")).toEqual({ tone: "idle", words: "Worked" });
  });
});

describe("a line where merges wait, or that a revert lowered", () => {
  it("leads to the merge that waits in Needs you, and to the oldest when several do", async () => {
    const stage = await stageOf();
    const [first] = await out(stage, "passed", 1);
    const one = now(stage);
    expect(one.headline).toBe(floorLine(stage.engine.ctx, stage.engine.ctx.line(LINE)!).merges?.sentence);
    expect(one.means).toBe("It passed what the line asks for. It is merged only when a person allows it.");
    // The way leads to the card of that merge in Needs you, by the id Needs you knows it by.
    expect(one.action).toMatchObject({ label: "See the merge", does: "Opens it in Needs you, where the merge is allowed or left.", to: { page: "needs_you", at: `merge:${first.id}` } });
    expect(mergeNeeds(stage).map((need) => need.id)).toContain(`merge:${first.id}`);

    await out(stage, "passed", 2, 3);
    const several = now(stage);
    expect(several.means).toBe("Each passed what the line asks for. A pull request is merged only when a person allows it, one at a time.");
    expect(several.action).toMatchObject({
      label: "See the merges",
      does: "Opens Needs you at the one that waited longest. Each is allowed or left there, one at a time.",
      to: { page: "needs_you", at: `merge:${first.id}` },
    });
  });

  it("says that it was lowered after a revert, asks for nothing, and shows where it is raised again", async () => {
    const stage = await stageOf();
    const [item] = await mergedByHand(stage, 1);
    await reverted(stage, item.id);
    const view = floorLine(stage.engine.ctx, stage.engine.ctx.line(LINE)!);
    expect(view.lowered).not.toBeNull();
    expect(now(stage)).toEqual({
      headline: "Issues to pull requests was lowered after a revert.",
      means: view.lowered,
      action: null,
      second: { label: "See what it may do", does: "Opens what the line may do by itself, where it can be raised again.", do: "go", to: { page: "line", id: LINE, tab: "may" }, needs: null },
    });
  });
});
