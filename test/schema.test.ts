import { describe, expect, it } from "vitest";
import { parseLine } from "../src/lines/schema.js";
import { SHAPES, shapeText } from "../src/lines/shapes.js";

const read = (text: string) => parseLine(text, "a-line", "lines/a-line.yaml");

const GOOD = `name: Issues to pull requests
repo: acme/app
starts_when:
  issue_labeled: genba
stations:
  - name: Triage
    passes_when: the issue is clear
    instructions: Read the issue.
  - name: Build
    changes_repo: true
    instructions: Make the change.
  - name: Review
    person: true
limits:
  at_once: 2
  a_day: $25
  an_item: 4
may: open_pull_requests
`;

describe("a line's file", () => {
  it("reads a good file into a line", () => {
    const { line, problems } = read(GOOD);
    expect(problems).toEqual([]);
    expect(line).toMatchObject({
      id: "a-line",
      file: "lines/a-line.yaml",
      name: "Issues to pull requests",
      repo: "acme/app",
      starts_when: { kind: "issue_labeled", label: "genba" },
      limits: { at_once: 2, a_day: 25, a_month: null, an_item: 4 },
      may: "open_pull_requests",
    });
    expect(line?.stations.map((station) => [station.id, station.kind])).toEqual([
      ["triage", "agent"],
      ["build", "agent"],
      ["review", "person"],
    ]);
  });

  it("reads each starting shape", () => {
    for (const shape of SHAPES) {
      const text = shapeText({ shape: shape.id, name: "A line", repo: "acme/app", starts_when: { issue_labeled: "go" } });
      const { line, problems } = read(text);
      expect(problems).toEqual([]);
      expect(line?.stations.map((station) => station.name)).toEqual(shape.stations.map((station) => station.name));
      expect(line?.may).toBe(shape.may);
    }
  });

  it("may only propose unless the file says more", () => {
    expect(read(GOOD.replace("may: open_pull_requests\n", "")).line?.may).toBe("propose_only");
  });

  it("reads a schedule and a line that starts by hand", () => {
    const scheduled = read(GOOD.replace("issue_labeled: genba", 'schedule: every weekday at 09:00\n  timezone: Europe/Lisbon'));
    expect(scheduled.line?.starts_when).toEqual({ kind: "schedule", when: "every weekday at 09:00", timezone: "Europe/Lisbon" });
    expect(read(GOOD.replace("issue_labeled: genba", "by_hand: true")).line?.starts_when).toEqual({ kind: "by_hand" });
  });

  it("says where the YAML cannot be read", () => {
    const { line, problems } = read("name: A line\nrepo: [acme/app\n");
    expect(line).toBeNull();
    expect(problems[0].line).toBeGreaterThanOrEqual(2);
    expect(problems[0].sentence).toMatch(/^The file cannot be read as YAML here: /);
  });

  it("names a key it does not know, with its line", () => {
    const { problems } = read(GOOD.replace("may: open_pull_requests", "mays: open_pull_requests"));
    expect(problems).toEqual([{ line: 18, sentence: "Genba does not know `mays` in a line. Remove it, or check how it is written." }]);
  });

  it("says what is missing", () => {
    const { problems } = read("name: A line\nstarts_when:\n  by_hand: true\nstations:\n  - name: Triage\n    instructions: Read.\n");
    expect(problems).toEqual([{ line: 1, sentence: "`repo` is missing. It must be a GitHub repository written as owner/name, such as acme/app." }]);
  });

  it("takes may: merge, and says the three words when it is none of them", () => {
    const { line, problems } = read(GOOD.replace("may: open_pull_requests", "may: merge"));
    expect(problems).toEqual([]);
    expect(line?.may).toBe("merge");
    expect(read(GOOD.replace("may: open_pull_requests", "may: auto_merge")).problems).toEqual([{ line: 18, sentence: "`may` must be propose_only, open_pull_requests or merge." }]);
  });

  it("wants a person right after a station that changes the repository", () => {
    const text = GOOD.replace("  - name: Build\n    changes_repo: true\n    instructions: Make the change.\n", "");
    const { problems } = read(text);
    expect(problems).toHaveLength(1);
    expect(problems[0].line).toBe(9);
    expect(problems[0].sentence).toMatch(/^Station 2 is a person, so it must come right after a station that changes the repository\./);
  });

  it("finds every problem at once, in the order of the file", () => {
    const text = GOOD.replace("repo: acme/app", "repo: not a repo").replace("at_once: 2", "at_once: 2\n  an_item: 80").replace("  an_item: 4\n", "");
    const { problems } = read(text);
    expect(problems.map((problem) => problem.line)).toEqual([2, 16]);
    expect(problems[1].sentence).toBe("`limits.an_item` can be at most $50: that is the most Sensei lets one item cost.");
  });

  it("refuses two stations of one name, and a fixed branch on a line that starts from issues", () => {
    const twice = read(GOOD.replace("- name: Build", "- name: Triage"));
    expect(twice.problems[0].sentence).toMatch(/^Two stations are called `triage`\./);
    const branch = read(GOOD.replace("    changes_repo: true\n", "    changes_repo: true\n    branch: updates\n"));
    expect(branch.problems[0]).toMatchObject({ line: 11 });
    expect(branch.problems[0].sentence).toMatch(/^A fixed `branch` only goes on a line that starts on a schedule\./);
  });

  it("reads the file as data only", () => {
    // A YAML tag that would build a function in a careless reader gives plain text here.
    const { line } = read(GOOD.replace("name: Issues to pull requests", "name: !!js/function 'function () { throw 1 }'"));
    expect(typeof line?.name).toBe("string");
  });

  it("writes no sentence with a stack trace, an em dash or an exclamation mark", () => {
    const bad = [GOOD.replace("may: open_pull_requests", "may: merge"), "stations: 3", "name: x\nrepo: a/b\nstarts_when: {}\nstations: []", ""];
    for (const text of bad) {
      for (const problem of read(text).problems) {
        expect(problem.sentence).not.toMatch(/—|!| at .*\(|Error:/);
        expect(problem.sentence).toMatch(/\.$/);
      }
    }
  });
});
