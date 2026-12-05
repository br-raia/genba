/**
 * What the pages draw of a merge, without drawing it: the three stops of
 * its path with a word each, how long an allowance still holds, and what
 * a line on the floor says of the merges that wait on it.
 */
import { afterEach, describe, expect, it } from "vitest";
import { allowMerge } from "../src/actions/merge.js";
import { floor, needsYouCount } from "../src/floor/lines.js";
import { mergeWaits } from "../src/floor/merges.js";
import type { MergeView } from "../src/shared/api.js";
import { endsIn, mergePath, mergeTone } from "../src/web/lib/merge.js";

import { detail, merging, mergedByHand, mergedHere, out, takenBack } from "./merging.js";
import { LINE, pass } from "./stage3.js";
import { closeAll } from "./teaming.js";

afterEach(closeAll);

const HOUR = 3600_000;

function view(change: Partial<MergeView> & { checks?: MergeView["pull"]["checks"] } = {}): MergeView {
  const { checks, ...rest } = change;
  return {
    of: "change",
    pull: { url: "https://github.com/acme/app/pull/7", number: 7, branch: "sensei/7", checks: checks ?? "passed", checks_words: "Its checks pass." },
    state: "none",
    word: "Not allowed yet",
    sentence: "Nobody has allowed the merge yet.",
    allowed_by: null,
    by_you: false,
    allowed_at: null,
    ends_at: null,
    merged_at: null,
    why: null,
    why_whole: null,
    will: [],
    can: { allow: true, take_back: false },
    not_possible: null,
    ...rest,
  };
}

const words = (merge: MergeView): string[] => mergePath(merge).map((stop) => stop.word);
const tones = (merge: MergeView): string[] => mergePath(merge).map((stop) => `${stop.tone}${stop.ahead ? "?" : ""}`);

describe("the path of a merge: a person allows it, its checks pass, GitHub merges it", () => {
  const allowed = { allowed_at: "2026-12-05T10:00:00.000Z", allowed_by: "Dara Okafor" };

  it("has three stops, each with a word, in every state", () => {
    const states: MergeView["state"][] = ["none", "waiting", "merged", "refused", "lapsed", "taken_back", "not_known"];
    for (const state of states) {
      const stops = mergePath(view({ state, ...allowed }));
      expect(stops.map((stop) => stop.id), state).toEqual(["allowed", "checks", "merged"]);
      for (const stop of stops) expect(stop.word.length, `${state} ${stop.id}`).toBeGreaterThan(3);
    }
  });

  it("shows a merge nobody allowed as waiting for a person, and nothing after it as done", () => {
    expect(words(view())).toEqual(["Waits for a person", "Checks pass", "Not merged"]);
    expect(tones(view())).toEqual(["ask?", "done", "idle?"]);
    expect(words(view({ checks: "pending" }))[1]).toBe("Checks running");
    expect(words(view({ checks: "failing" }))[1]).toBe("Checks fail");
    expect(tones(view({ checks: "failing" }))[1]).toBe("bad");
    // A pull request that takes a change back: Genba does not know its checks.
    expect(words(view({ of: "revert", checks: "not_known" }))[1]).toBe("Checks on GitHub");
  });

  it("does not ask the person who cannot allow it", () => {
    // Someone else's to allow: still a person it waits for.
    expect(words(view({ can: { allow: false, take_back: false }, for_other: "an admin or a developer" }))[0]).toBe("Waits for a person");
    // Nobody can, here: it is not drawn as a question.
    const closed = view({ can: { allow: false, take_back: false }, not_possible: "This Sensei cannot merge yet." });
    expect([words(closed)[0], tones(closed)[0], mergeTone(closed)]).toEqual(["Not allowed", "idle?", "idle"]);
  });

  it("names who allowed it, and you when it was you", () => {
    expect(words(view({ state: "waiting", ...allowed, checks: "pending" }))).toEqual(["Allowed by Dara Okafor", "Checks running", "GitHub merges it"]);
    expect(words(view({ state: "waiting", ...allowed, by_you: true }))[0]).toBe("Allowed by you");
    // Sensei gave no name.
    expect(words(view({ state: "waiting", allowed_at: allowed.allowed_at }))[0]).toBe("Allowed");
    // A long name is cut, so the word stays beside its stop.
    expect(words(view({ state: "waiting", allowed_at: allowed.allowed_at, allowed_by: "Maximiliana Featherstonehaugh-Montgomery" }))[0]).toBe("Allowed by Maximiliana Featherst...");
  });

  it("shows a merged one as done all the way, and one merged by hand as not allowed here", () => {
    const merged = view({ state: "merged", ...allowed, checks: "failing", merged_at: "2026-12-05T10:01:00.000Z" });
    // What its checks say now does not matter: it is merged.
    expect(words(merged)).toEqual(["Allowed by Dara Okafor", "Checks passed", "Merged"]);
    expect(tones(merged)).toEqual(["done", "done", "done"]);
    expect(mergeTone(merged)).toBe("done");
    expect(words(view({ state: "merged" }))).toEqual(["Not through Sensei", "Checks passed", "Merged"]);
    expect(words(view({ state: "merged", of: "revert", ...allowed }))[2]).toBe("Taken back");
  });

  it("shows a refusal at the last stop, and an allowance that ended at the first", () => {
    const refused = view({ state: "refused", ...allowed });
    expect([words(refused), tones(refused)[2], mergeTone(refused)]).toEqual([["Allowed by Dara Okafor", "Checks pass", "GitHub refused"], "bad", "bad"]);
    expect(words(view({ state: "lapsed", ...allowed }))).toEqual(["Allowance ended", "Checks pass", "Not merged"]);
    expect(words(view({ state: "taken_back", ...allowed }))).toEqual(["Allowance taken back", "Checks pass", "Not merged"]);
    // Neither is shown as allowed: the first stop is an outline again.
    expect(tones(view({ state: "lapsed", ...allowed }))[0]).toBe("idle?");
    expect(tones(view({ state: "taken_back", ...allowed }))[0]).toBe("idle?");
    expect(words(view({ state: "not_known" }))[0]).toBe("Not known");
  });

  it("says how long a waiting allowance still holds, and nothing for one that does not wait", () => {
    const at = Date.parse("2026-12-05T10:00:00.000Z");
    const waiting = view({ state: "waiting", ...allowed, ends_at: new Date(at + 24 * HOUR).toISOString() });
    expect(endsIn(waiting, at)).toBe("ends in 24 h");
    expect(endsIn(waiting, at + 2.5 * HOUR)).toBe("ends in 21 h");
    expect(endsIn(waiting, at + 23.5 * HOUR)).toBe("ends in 30 min");
    expect(endsIn(waiting, at + 24 * HOUR + 1)).toBe("ends now");
    expect(endsIn(view({ state: "waiting", ...allowed }), at)).toBeNull();
    expect(endsIn(view({ state: "waiting", ...allowed, ends_at: "not a time" }), at)).toBeNull();
    expect(endsIn(view({ state: "merged", ...allowed, ends_at: waiting.ends_at }), at)).toBeNull();
    expect(mergeTone(waiting)).toBe("work");
  });
});

describe("what the server says for the pages", () => {
  it("gives a waiting allowance the time it ends at, 24 hours after it was allowed, and no other state one", async () => {
    const stage = await merging();
    const [waits, open] = await out(stage, "pending", 1, 2);
    await allowMerge(stage.engine, waits.id, {});
    const view = detail(stage, waits.id).merge;
    expect(view?.state).toBe("waiting");
    expect(Date.parse(view!.ends_at!) - Date.parse(view!.allowed_at!)).toBe(24 * HOUR);
    expect(detail(stage, open.id).merge?.ends_at).toBeNull();
    const merged = await mergedHere(stage, 3);
    expect(detail(stage, merged.id).merge).toMatchObject({ state: "merged", ends_at: null });
  });

  it("says on the floor how many merges wait on a line, which waited longest, and counts them once", async () => {
    const stage = await merging();
    const items = await out(stage, "passed", 1, 2, 3);
    const line = () => floor(stage.engine.ctx, { limit: 10, cursor: 0 }).items.find((one) => one.id === LINE)!;
    expect(line().merges).toMatchObject({ to_allow: 3, first: `merge:${items[0].id}`, sentence: "3 pull requests wait for a person to allow their merge." });
    expect(line().merges?.for_other).toBeUndefined();
    expect(needsYouCount(stage.engine.ctx)).toBe(3);

    // One that is allowed and waits for its checks no longer waits for a person.
    stage.fake.pull(items[0].pr_url as string, null, "pending");
    await allowMerge(stage.engine, items[0].id, {});
    expect(line().merges).toMatchObject({ to_allow: 2, first: `merge:${items[1].id}` });
    await allowMerge(stage.engine, items[1].id, {});
    await pass(stage, 60);
    expect(line().merges).toMatchObject({ to_allow: 1, sentence: "1 pull request waits for a person to allow its merge." });
    await allowMerge(stage.engine, items[2].id, {});
    await pass(stage, 60);
    expect(line().merges).toBeNull();
    expect(mergeWaits(stage.engine.ctx).size).toBe(0);
  });

  it("says nothing waits on a line that only opens pull requests, on a Sensei that cannot merge, or where the repository is not switched on", async () => {
    for (const options of [{ level: "opens" as const }, { fake: { parts: { merge: false } } }, { switched: false }]) {
      const stage = await merging(options);
      await out(stage, "passed", 1, 2);
      const line = floor(stage.engine.ctx, { limit: 10, cursor: 0 }).items.find((one) => one.id === LINE)!;
      expect(line.merges, JSON.stringify(options)).toBeNull();
      expect(needsYouCount(stage.engine.ctx), JSON.stringify(options)).toBe(0);
    }
  });

  it("says on the floor that a revert lowered a line, until a person raises it again", async () => {
    const stage = await merging();
    const [item] = await mergedByHand(stage, 1);
    const line = () => floor(stage.engine.ctx, { limit: 10, cursor: 0 }).items.find((one) => one.id === LINE)!;
    expect(line().lowered).toBeNull();
    await takenBack(stage, item.id);
    expect(line().lowered).toBe("The change of #1 was taken back, so this line opens pull requests again and its merges are not offered.");
    // Its open pull requests are no longer offered a merge.
    await out(stage, "passed", 2);
    expect(line().merges).toBeNull();
  });
});
