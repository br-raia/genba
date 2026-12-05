/**
 * The last check on a draft and on a new line: the file is read with the
 * rules a file written by hand is read with. The rules before it leave it
 * nothing to catch that these tests could type, so here the reading itself
 * is made to find a problem, to see that Genba listens to it.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as Schema from "../src/lines/schema.js";

const reading = vi.hoisted(() => ({ finds: null as string | null, read: [] as string[] }));

vi.mock("../src/lines/schema.js", async (original) => {
  const real = await original<typeof Schema>();
  return {
    ...real,
    parseLine: (text: string, id: string, file: string) => {
      reading.read.push(text);
      const found = real.parseLine(text, id, file);
      return reading.finds === null ? found : { ...found, problems: [{ line: 1, sentence: reading.finds }] };
    },
  };
});

const { checkDraft } = await import("../src/lines/draft.js");
const { fakeWith, startGenba } = await import("./help.js");

const FORM = { about: "a_line", repo: "acme/app", starts: "label", label: "bug", does: "fix", more: false, person: "", may: "pull_requests", a_day_usd: 10 };
const SAID = "Fix issues labelled bug in acme/app and open a pull request, at most $10 a day";
const HAS = { sources: [{ where: "acme/app", can_start: true, why: null }], people: null, server: false };

afterEach(() => {
  reading.finds = null;
  reading.read = [];
});

describe("a draft is read as a line's file before it is shown", () => {
  it("reads the file the draft would be saved as: its repository, its label, its limits and what it may do", () => {
    const checked = checkDraft(FORM, SAID, HAS);
    expect(checked.kind).toBe("line");
    expect(reading.read).toHaveLength(1);
    const [text] = reading.read;
    expect(text).toContain("repo: acme/app");
    expect(text).toContain("issue_labeled: bug");
    expect(text).toContain("a_day: 10");
    expect(text).toContain("may: open_pull_requests");
  });

  it("is no draft when that file has a problem, whatever the form says", () => {
    reading.finds = "Something a line's file may not hold.";
    expect(checkDraft(FORM, SAID, HAS)).toEqual({ kind: "unreadable" });
  });
});

describe("a new line is read as a line's file before it is written", () => {
  it("is refused with the problem, and no file is made", async () => {
    const genba = await startGenba(fakeWith());
    try {
      const dir = join(genba.engine.ctx.dir, "lines");
      const before = existsSync(dir) ? readdirSync(dir) : [];
      reading.finds = "Something a line's file may not hold.";
      const refused = await genba.api("POST", "/api/lines", { shape: "fix-it", name: "A line", repo: "acme/app", starts_when: { issue_labeled: "bug" }, level: "asks" });
      expect(refused.status).toBe(422);
      expect(refused.json.error).toMatchObject({ code: "line_has_problems", sentence: "Something a line's file may not hold." });
      expect(existsSync(dir) ? readdirSync(dir) : []).toEqual(before);
      reading.finds = null;
      expect((await genba.api("POST", "/api/lines", { shape: "fix-it", name: "A line", repo: "acme/app", starts_when: { issue_labeled: "bug" }, level: "asks" })).status).toBe(200);
      expect(existsSync(dir) ? readdirSync(dir) : []).toHaveLength(before.length + 1);
    } finally {
      await genba.close();
    }
  });
});
