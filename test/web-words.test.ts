/**
 * What the pages say and where they are: the words for numbers and states,
 * the addresses of the pages, and the palette's search. None of it draws.
 */
import { describe, expect, it } from "vitest";
import {
  askedLine,
  asksWord,
  count,
  cut,
  dayLabel,
  draftCost,
  draftNow,
  duration,
  eventData,
  eventWords,
  itemTone,
  itemWord,
  lampTone,
  lineTone,
  moment,
  money,
  moneyShort,
  needsSub,
  noteCount,
  percent,
  shortPath,
  since,
  stopTone,
  waitsTitle,
  weekday,
  whoWord,
} from "../src/web/lib/format.js";
import { findPeople, SEARCH_ABOVE } from "../src/shared/ask.js";
import { commands, fit, isNumber, results, search, workAsk, workCommands, type PaletteFacts } from "../src/web/lib/palette.js";
import { href, pageName, parse, title, to, topTab, trailOf, type Route } from "../src/web/lib/route.js";

describe("the words for who a waiting item waits for", () => {
  const you = { you: true, name: null, asked_at: null, sentence: null };
  const dara = { you: false, name: "Dara Okafor", asked_at: "2026-12-04T14:05:00.000Z", sentence: "Dara Okafor was asked" };
  const at = Date.parse("2026-12-04T14:30:00.000Z");

  it("says you, or the name of whoever else it is, and never leaves a station that asks without a word", () => {
    expect([whoWord(you), whoWord(dara), whoWord(null), whoWord(undefined)]).toEqual(["you", "Dara Okafor", "you", "you"]);
    expect([waitsTitle(you), waitsTitle(dara)]).toEqual(["Waits for you", "Waits for Dara Okafor"]);
    expect([asksWord(you), asksWord(dara), asksWord(null)]).toEqual(["asks you", "asks Dara Okafor", "asks you"]);
    // A long name is cut, so the word under a station does not run into the next one.
    const long = asksWord({ name: "Maximiliana Featherstonehaugh-Montgomery" }, 22);
    expect(long).toBe("asks Maximiliana Featherst...");
  });

  it("says who was asked and when, and nothing when nobody handed it on", () => {
    expect(askedLine(dara, at)).toBe(`Dara Okafor was asked, ${moment(dara.asked_at, at)}.`);
    expect(askedLine({ ...you, sentence: "You were asked", asked_at: dara.asked_at }, at)).toBe(`You were asked, ${moment(dara.asked_at, at)}.`);
    expect([askedLine(you, at), askedLine(null, at), askedLine(undefined, at)]).toEqual([null, null, null]);
    // Never a word about an email: Sensei may have told nobody.
    expect(askedLine(dara, at)?.toLowerCase().includes("email")).toBe(false);
  });

  it("says under Needs you how much waits for you and how much for someone else", () => {
    expect([needsSub(1, 0), needsSub(3, 0), needsSub(0, 0)]).toEqual(["One thing waits.", "3 things wait.", "0 things wait."]);
    expect(needsSub(4, 1)).toBe("3 things wait for you. 1 waits for someone else.");
    expect(needsSub(3, 2)).toBe("One thing waits for you. 2 wait for someone else.");
    expect(needsSub(2, 2)).toBe("Nothing waits for you. 2 wait for someone else.");
  });

  it("counts a note against its most", () => {
    expect([noteCount(0, 500), noteCount(501, 500)]).toEqual(["0 of 500", "501 of 500"]);
  });

  it("finds people by every word typed, in the name or the end of the id, whatever the case", () => {
    const people = [
      { label: "Dana Bakshi", mark: null },
      { label: "Sam Reed", mark: "0a1b2c" },
      { label: "Sam Reed", mark: "9f8e7d" },
      { label: "A person with no name", mark: null },
    ];
    expect(findPeople(people, "")).toEqual(people);
    expect(findPeople(people, "   ")).toEqual(people);
    expect(findPeople(people, "BAK dana").map((one) => one.label)).toEqual(["Dana Bakshi"]);
    expect(findPeople(people, "sam").map((one) => one.mark)).toEqual(["0a1b2c", "9f8e7d"]);
    expect(findPeople(people, "sam 9f8").map((one) => one.mark)).toEqual(["9f8e7d"]);
    expect(findPeople(people, "no name").map((one) => one.label)).toEqual(["A person with no name"]);
    expect(findPeople(people, "sam nobody")).toEqual([]);
    expect(SEARCH_ABOVE).toBe(8);
  });
});

describe("the words for numbers", () => {
  it("says money without cents when there are none, and never guesses", () => {
    expect([money(4), money(1.4), money(0), money(0.115)]).toEqual(["$4", "$1.40", "$0", "$0.12"]);
    expect([money(null), money(undefined), money(Number.NaN)]).toEqual(["not known", "not known", "not known"]);
    expect([moneyShort(212.4), moneyShort(99.999), moneyShort(71.08), moneyShort(null)]).toEqual(["$212", "$100", "$71.08", "not known"]);
  });

  it("counts one thing and many", () => {
    expect([count(1, "item"), count(0, "item"), count(3, "item"), count(2, "person", "people")]).toEqual(["1 item", "0 items", "3 items", "2 people"]);
  });

  it("says how long something took in the largest unit that fits", () => {
    expect([duration(0), duration(40), duration(59.6), duration(60), duration(360), duration(3600), duration(3900), duration(86_400), duration(200_000)]).toEqual([
      "0 s",
      "40 s",
      "60 s",
      "1 min",
      "6 min",
      "1 h",
      "1 h 5 min",
      "1 day",
      "2 days",
    ]);
    expect([duration(null), duration(-1), duration(Number.POSITIVE_INFINITY)]).toEqual(["not known", "not known", "not known"]);
  });

  it("says how long ago a moment was", () => {
    const now = Date.parse("2026-12-04T12:00:00Z");
    const ago = (seconds: number): string | null => since(new Date(now - seconds * 1000).toISOString(), now);
    expect([ago(5), ago(59), ago(60), ago(38 * 60), ago(2 * 3600 + 59 * 60), ago(3 * 86_400)]).toEqual(["now", "now", "1 min", "38 min", "2 h", "3 days"]);
    // A clock a little ahead is not a time in the future.
    expect(ago(-30)).toBe("now");
    expect([since(null, now), since("not a date", now)]).toEqual([null, null]);
  });

  it("says a share, a day and a moment", () => {
    expect([percent(0.864), percent(1), percent(0), percent(null)]).toEqual(["86%", "100%", "0%", "not known"]);
    expect([dayLabel("2026-12-04"), dayLabel("2026-01-31"), dayLabel("soon")]).toEqual(["Dec 4", "Jan 31", "soon"]);
    expect([weekday("2026-12-04"), weekday("2026-12-06"), weekday("soon")]).toEqual(["Fri", "Sun", ""]);
    const now = new Date(2026, 11, 4, 15, 0).getTime();
    expect(moment(new Date(2026, 11, 4, 9, 5).toISOString(), now)).toBe("09:05");
    expect(moment(new Date(2026, 11, 3, 14, 5).toISOString(), now)).toBe("Dec 3, 14:05");
    expect([moment(null, now), moment("not a date", now)]).toEqual(["not known", "not known"]);
  });

  it("cuts text at a word when one is near, and says it was cut", () => {
    expect(cut("Triage", 10)).toBe("Triage");
    expect(cut("Issues to pull requests", 16)).toBe("Issues to pull...");
    expect(cut("Reproduce", 6)).toBe("Repro...");
    expect(cut("Issues to pull requests", 16).length).toBeLessThanOrEqual(18);
  });

  it("fits a path by leaving out its first folders, never by cutting a name", () => {
    expect(shortPath("src/ui/Table.tsx", 20)).toBe("src/ui/Table.tsx");
    expect(shortPath("src/orders/total.test.ts", 20)).toBe(".../total.test.ts");
    expect(shortPath("packages/app/src/lib/dates.ts", 20)).toBe(".../src/lib/dates.ts");
    expect(shortPath("packages/app/src/lib/dates.ts", 19)).toBe(".../lib/dates.ts");
    // A name longer than the room is kept whole: the page cuts it with the full path one hover away.
    expect(shortPath("src/a-very-long-file-name-of-a-test.test.ts", 20)).toBe(".../a-very-long-file-name-of-a-test.test.ts");
    expect(shortPath("a-very-long-file-name-of-a-test.test.ts", 20)).toBe("a-very-long-file-name-of-a-test.test.ts");
  });

  it("says a usage event in words", () => {
    expect([eventWords("line.turned_on"), eventWords("page.viewed"), eventWords("")]).toEqual(["Line turned on", "Page viewed", ""]);
    expect(eventData({ page: "floor", items: 3, would_open: 2, ok: true, sent: false, code: null })).toBe("page floor, items 3, would open 2, ok yes, sent no, code none");
    expect(eventData({})).toBe("");
  });
});

describe("one meaning for each colour", () => {
  it("purple works, amber asks a person, red stopped, green is done, grey is quiet", () => {
    expect((["flowing", "needs_person", "stopped", "quiet", "off", "not_pushed"] as const).map((state) => lineTone(state).tone)).toEqual(["work", "ask", "bad", "idle", "idle", "idle"]);
    expect((["working", "asks", "stopped", "idle"] as const).map(lampTone)).toEqual(["work", "ask", "bad", "idle"]);
    expect((["working", "needs_person", "out", "failed", "sent_back", "waiting_to_start", "cancelled"] as const).map(itemTone)).toEqual(["work", "ask", "done", "bad", "ask", "idle", "idle"]);
  });

  it("has a word beside every colour", () => {
    for (const state of ["flowing", "needs_person", "stopped", "quiet", "off", "not_pushed"] as const) expect(lineTone(state).word).not.toBe("");
    // A line that takes nothing new says who made it so. A person who paused it does not read "Stopped".
    expect([lineTone("stopped", "person"), lineTone("stopped", "sensei"), lineTone("stopped", "itself"), lineTone("stopped")].map((one) => one.word)).toEqual(["Paused", "Paused by Sensei", "Stopped itself", "Stopped"]);
    expect(lineTone("quiet", "person").word).toBe("On");
    for (const state of ["working", "needs_person", "out", "failed", "sent_back", "waiting_to_start", "cancelled"] as const) expect(itemWord(state)).not.toBe("");
    // A station an item passed needs no word, and one it has not come to has none yet.
    expect(stopTone("passed")).toEqual({ tone: "done", word: null, reached: true });
    expect(stopTone("ahead")).toEqual({ tone: "idle", word: null, reached: false });
    expect(stopTone("asks")).toEqual({ tone: "ask", word: "asks you", reached: true });
    expect(stopTone("failed").tone).toBe("bad");
    expect(stopTone("skipped").reached).toBe(false);
  });
});

describe("the addresses of the pages", () => {
  const routes: Route[] = [
    { page: "floor", state: null, q: "" },
    { page: "floor", state: "needs_person", q: "bugs first" },
    { page: "work", line: null, ended: null, q: "", tries: false },
    { page: "work", line: "issues-to-prs", ended: "stopped", q: "471", tries: true },
    { page: "lines", q: "" },
    { page: "lines", q: "bugs" },
    { page: "station", line: "issues-to-prs", station: null, tab: "about" },
    { page: "station", line: "issues-to-prs", station: null, tab: "rules" },
    { page: "station", line: "issues-to-prs", station: null, tab: "history" },
    { page: "station", line: "issues-to-prs", station: "triage", tab: "now" },
    { page: "station", line: "issues-to-prs", station: "read_it", tab: "rules" },
    { page: "item", id: "00000000-0000-4000-8000-0000000000f3", tab: "journey" },
    { page: "item", id: "run 1/2", tab: "change" },
    { page: "start", line: null, fresh: false },
    { page: "start", line: "issues-to-prs", fresh: false },
    { page: "start", line: null, fresh: true },
    { page: "try", id: "8372d0c7" },
    { page: "needs_you", at: null },
    { page: "needs_you", at: "issues-to-prs" },
    { page: "numbers", days: 30, line: null },
    { page: "numbers", days: 90, line: "bugs" },
    { page: "sources", source: null },
    { page: "sources", source: "acme/app" },
    { page: "settings", tab: "genba" },
    { page: "settings", tab: "usage" },
  ];

  it("reads back every address it writes", () => {
    for (const route of routes) {
      const address = new URL(href(route), "http://genba.test");
      expect(parse(address.pathname, address.search), href(route)).toEqual(route);
    }
  });

  it("writes short addresses, with what is usual left out", () => {
    expect(routes.map(href)).toEqual([
      "/",
      "/?state=needs_person&q=bugs+first",
      "/work",
      "/work?line=issues-to-prs&ended=stopped&q=471&tries=1",
      "/lines",
      "/lines?q=bugs",
      "/lines/issues-to-prs",
      "/lines/issues-to-prs?tab=rules",
      "/lines/issues-to-prs?tab=history",
      "/lines/issues-to-prs/steps/triage",
      "/lines/issues-to-prs/steps/read_it?tab=rules",
      "/items/00000000-0000-4000-8000-0000000000f3",
      "/items/run%201%2F2?tab=change",
      "/start",
      "/start?line=issues-to-prs",
      "/start?new=1",
      "/tries/8372d0c7",
      "/needs-you",
      "/needs-you?at=issues-to-prs",
      "/numbers",
      "/numbers?days=90&line=bugs",
      "/settings/repositories",
      "/settings/repositories?source=acme%2Fapp",
      "/settings",
      "/settings/usage",
    ]);
    expect([to.line("bugs"), to.line("bugs", "may"), to.station("bugs", "fix"), to.item("r1", "sensei"), to.numbers(7), to.settings("limits"), to.work({ line: "bugs" }), to.lines()]).toEqual([
      "/lines/bugs",
      "/lines/bugs?tab=may",
      "/lines/bugs/steps/fix",
      "/items/r1?tab=sensei",
      "/numbers?days=7",
      "/settings/limits",
      "/work?line=bugs",
      "/lines",
    ]);
  });

  it("takes what it does not know as the usual, and an address it does not have as not found", () => {
    expect(parse("/numbers", "?days=12")).toEqual({ page: "numbers", days: 30, line: null });
    expect(parse("/items/r1", "?tab=team")).toEqual({ page: "item", id: "r1", tab: "journey" });
    // A line's own page is what its address opens: how it stands, and the one thing to do.
    expect(parse("/lines/bugs/", "")).toEqual({ page: "station", line: "bugs", station: null, tab: "about" });
    expect(parse("/lines/bugs", "?tab=zebra")).toEqual({ page: "station", line: "bugs", station: null, tab: "about" });
    // A step has no page of its own called `about`: it opens on what is at it now.
    expect(parse("/lines/bugs/steps/fix", "?tab=about")).toEqual({ page: "station", line: "bugs", station: "fix", tab: "now" });
    expect(parse("/work", "?ended=lost&tries=yes")).toEqual({ page: "work", line: null, ended: null, q: "", tries: false });
    for (const address of ["/team", "/settings/team", "/lines/bugs/steps", "/lines/bugs/stations", "/lines/bugs/parts/fix", "/items/a/b", "/start/now", "/work/all", "/sources/acme", "/%E0%A4%A"]) {
      expect(parse(address), address).toEqual({ page: "not_found" });
    }
  });

  it("still opens an address that was kept from before the pages were renamed", () => {
    // A bookmark to the repositories, to a step by its older word, to the setup, and to a line with a tab.
    expect(parse("/sources")).toEqual({ page: "sources", source: null });
    expect(parse("/sources", "?source=acme%2Fapp")).toEqual({ page: "sources", source: "acme/app" });
    expect(href(parse("/sources", "?source=acme%2Fapp"))).toBe("/settings/repositories?source=acme%2Fapp");
    expect(parse("/lines/bugs/stations/fix")).toEqual({ page: "station", line: "bugs", station: "fix", tab: "now" });
    expect(parse("/lines/bugs/stations/fix", "?tab=history")).toEqual({ page: "station", line: "bugs", station: "fix", tab: "history" });
    expect(href(parse("/lines/bugs/stations/fix"))).toBe("/lines/bugs/steps/fix");
    expect(parse("/start")).toEqual({ page: "start", line: null, fresh: false });
    expect(parse("/lines/bugs", "?tab=rules")).toEqual({ page: "station", line: "bugs", station: null, tab: "rules" });
    expect(parse("/lines/bugs", "?tab=may")).toEqual({ page: "station", line: "bugs", station: null, tab: "may" });
  });

  it("says which tab of the top bar a page is under, and the name its view is recorded by", () => {
    expect(routes.map(topTab)).toEqual([
      "floor",
      "floor",
      // Everything that ran is Work: the list, an issue and a try.
      "work",
      "work",
      // A line, a step of it and its setup are under Lines, where a line is made and changed.
      "lines",
      "lines",
      "lines",
      "lines",
      "lines",
      "lines",
      "lines",
      "work",
      "work",
      "lines",
      "lines",
      "lines",
      "work",
      "needs_you",
      "needs_you",
      "numbers",
      "numbers",
      // Connecting a repository is a setting.
      "settings",
      "settings",
      "settings",
      "settings",
    ]);
    expect(routes.map(pageName)).toEqual(routes.map((route) => route.page));
    expect(title({ page: "work", line: null, ended: null, q: "", tries: false })).toBe("Work · Genba");
    expect(title({ page: "lines", q: "" })).toBe("Lines · Genba");
    expect(title({ page: "station", line: "bugs", station: null, tab: "about" })).toBe("A line · Genba");
    expect(title({ page: "station", line: "bugs", station: "fix", tab: "now" })).toBe("A step of a line · Genba");
    expect(title({ page: "sources", source: null })).toBe("Repositories · Genba");
    expect(topTab({ page: "not_found" })).toBeNull();
    expect(pageName({ page: "not_found" })).toBeNull();
    expect(pageName({ page: "needs_you", at: null })).toBe("needs_you");
    expect(title({ page: "numbers", days: 30, line: null })).toBe("Numbers · Genba");
  });

  it("names the setup by its line, and a new line apart from where the setup was left", () => {
    expect([to.start(), to.start("bugs"), to.newLine()]).toEqual(["/start", "/start?line=bugs", "/start?new=1"]);
    // A line named in the address wins over `new`: the setup of a line is never a blank form.
    expect(parse("/start", "?line=bugs&new=1")).toEqual({ page: "start", line: "bugs", fresh: false });
    expect(parse("/start", "?new=0")).toEqual({ page: "start", line: null, fresh: false });
  });

  it("puts how many things wait for the person at the start of the tab's title", () => {
    expect(title({ page: "floor", state: null, q: "" })).toBe("Home · Genba");
    expect(title({ page: "floor", state: null, q: "" }, 2)).toBe("(2) Home · Genba");
    expect(title({ page: "item", id: "r1", tab: "journey" }, 1)).toBe("(1) An issue · Genba");
    expect(title({ page: "start", line: null, fresh: false }, 0)).toBe("Set up a line · Genba");
  });
});

describe("the palette", () => {
  const facts: PaletteFacts = {
    lines: [
      { id: "issues-to-prs", name: "Issues to pull requests", repo: "acme/app" },
      { id: "bugs-reproduced-first", name: "Bugs, reproduced first", repo: "acme/billing" },
    ],
    needsYou: 3,
    usageOn: true,
    usageCanSwitch: true,
  };
  const list = commands(facts);

  it("lists every page, the main actions and every line", () => {
    // The six words of the top bar, in its order, then the parts of Settings.
    expect(list.filter((one) => one.kind === "Go to").map((one) => one.to)).toEqual(["/", "/needs-you", "/work", "/lines", "/numbers", "/settings", "/settings/repositories", "/settings/limits", "/settings/lines", "/settings/usage"]);
    expect(list.slice(0, 6).map((one) => one.label)).toEqual(["Home", "Needs you (3)", "Work", "Lines", "Numbers", "Settings"]);
    expect(list.filter((one) => one.kind === "Do").map((one) => one.act)).toEqual(["new_line", "stop_all", "usage_off"]);
    expect(list.filter((one) => one.kind === "Line").map((one) => one.to)).toEqual(["/lines/issues-to-prs", "/lines/bugs-reproduced-first"]);
    expect(list.find((one) => one.id === "go-needs")?.label).toBe("Needs you (3)");
    expect(new Set(list.map((one) => one.id)).size).toBe(list.length);
  });

  it("offers the usage switch only when it can be switched, and the way it would go", () => {
    expect(commands({ ...facts, usageOn: false }).some((one) => one.act === "usage_on")).toBe(true);
    const fixed = commands({ ...facts, usageCanSwitch: false });
    expect(fixed.some((one) => one.act === "usage_on" || one.act === "usage_off")).toBe(false);
    expect(commands({ ...facts, needsYou: 0 }).find((one) => one.id === "go-needs")?.label).toBe("Needs you");
  });

  it("shows the pages first when nothing is typed", () => {
    expect(search(list, "").map((one) => one.id)).toEqual(list.slice(0, 8).map((one) => one.id));
    expect(search(list, "   ", 3)).toHaveLength(3);
  });

  it("finds by the start of any word, the shown words before the hidden ones", () => {
    expect(search(list, "num")[0].id).toBe("go-numbers");
    expect(search(list, "stop")[0].id).toBe("do-stop");
    expect(search(list, "BUGS")[0].id).toBe("line-bugs-reproduced-first");
    // "lines" is a page's name, is in two other labels, and is in the hidden words of Home.
    expect(search(list, "lines").map((one) => one.id)).toEqual(["go-lines", "go-files", "do-stop", "go-floor"]);
    // The older words still find the pages they named.
    expect(search(list, "sources")[0].id).toBe("go-sources");
    expect(search(list, "repositories")[0].id).toBe("go-sources");
    expect(search(list, "history")[0].id).toBe("go-work");
    // A hidden word finds it too: the repository of a line, another word for stopping.
    expect(search(list, "billing").map((one) => one.id)).toEqual(["line-bugs-reproduced-first"]);
    expect(search(list, "pause").map((one) => one.id)).toEqual(["do-stop"]);
    expect(search(list, "telemetry").map((one) => one.id)).toEqual(["go-usage", "do-usage-off"]);
  });

  it("wants every typed word to fit", () => {
    expect(search(list, "settings usage").map((one) => one.id)).toEqual(["go-usage"]);
    expect(search(list, "settings zebra")).toEqual([]);
    expect(fit(list[0], "zebra")).toBeNull();
    expect(fit(list[0], "")).toBe(0);
  });

  it("finds a try by its line, and says how it went so two tries of a line can be told apart", () => {
    const withTries = commands({
      ...facts,
      tries: [
        { id: "t2", line: "issues-to-prs", line_name: "Issues to pull requests", said: "A try is running on 2 issues." },
        { id: "t1", line: "issues-to-prs", line_name: "Issues to pull requests", said: "Tried on 3 issues: 2 of 3 worked." },
      ],
    });
    const tries = withTries.filter((one) => one.kind === "Try");
    expect(tries.map((one) => [one.label, one.to])).toEqual([
      ["A try of Issues to pull requests, running on 2 issues", "/tries/t2"],
      ["A try of Issues to pull requests, on 3 issues: 2 of 3 worked", "/tries/t1"],
    ]);
    expect(search(withTries, "try").map((one) => one.id)).toEqual(["try-t2", "try-t1"]);
    expect(search(withTries, "tries").map((one) => one.id)).toEqual(["go-work", "try-t2", "try-t1"]);
    // With no tries kept, none is listed.
    expect(list.some((one) => one.kind === "Try")).toBe(false);
  });

  it("asks the server for work by a number at once, and by words only from the third letter", () => {
    expect([isNumber("12"), isNumber(" #12 "), isNumber("12a"), isNumber("#"), isNumber("")]).toEqual([true, true, false, false, false]);
    expect([workAsk("7"), workAsk("#471"), workAsk("lo"), workAsk("log"), workAsk("  "), workAsk("x".repeat(200))?.length]).toEqual(["7", "471", null, "log", null, 80]);
  });

  it("lists an issue the server found by its number and title, marks one of a try, and puts a number's issues first", () => {
    const long = "A title that goes on and on, far past what one row of the palette can hold in view";
    const work = workCommands([
      { item: { id: "i1", ref: "#471", title: "Login fails after a reset", try: false }, line_name: "Issues to pull requests" },
      { item: { id: "i2", ref: "#471", title: long, try: true }, line_name: "Bugs, reproduced first" },
      { item: { id: "i3", ref: "run 9", title: null, try: false }, line_name: "Docs" },
    ]);
    expect(work.map((one) => [one.id, one.kind, one.to])).toEqual([
      ["issue-i1", "Issue", "/items/i1"],
      ["issue-i2", "Issue of a try", "/items/i2"],
      ["issue-i3", "Issue", "/items/i3"],
    ]);
    expect(work[0].label).toBe("#471 Login fails after a reset");
    expect(work[1].label).toHaveLength("#471 ".length + 60);
    expect(work[1].label.endsWith("…")).toBe(true);
    expect(work[2].label).toBe("run 9");
    // A number is the number of an issue: what was found comes first. Words: the pages first, the issues after.
    expect(results(list, work, "471").map((one) => one.id)).toEqual(["issue-i1", "issue-i2", "issue-i3"]);
    expect(results(list, work, "num").map((one) => one.id)).toEqual(["go-numbers", "issue-i1", "issue-i2", "issue-i3"]);
    // Never more than the list holds, and at most four issues among the rest.
    const many = workCommands(Array.from({ length: 9 }, (_, at) => ({ item: { id: `m${at}`, ref: `#${at}`, title: "Line", try: false }, line_name: "x" })));
    expect(results(list, many, "line")).toHaveLength(8);
    expect(results(list, many, "line").filter((one) => one.kind === "Issue")).toHaveLength(4);
    expect(results(list, many, "3").filter((one) => one.kind === "Issue")).toHaveLength(4);
  });
});

describe("where a page sits", () => {
  it("leads from the line to the try and the step, in that order, and leaves each out when there is none", () => {
    const line = { line: "bugs", line_name: "Bugs, reproduced first" };
    expect(trailOf(line)).toEqual([{ name: "Bugs, reproduced first", to: "/lines/bugs" }]);
    // An issue of a try: the line, then the try. The issue's own name comes after, and is not a link.
    expect(trailOf({ ...line, try_id: "t1" })).toEqual([
      { name: "Bugs, reproduced first", to: "/lines/bugs" },
      { name: "A try", to: "/tries/t1" },
    ]);
    // A step of a line.
    expect(trailOf({ ...line, step: { id: "fix", name: "Fix" } })).toEqual([
      { name: "Bugs, reproduced first", to: "/lines/bugs" },
      { name: "Fix", to: "/lines/bugs/steps/fix" },
    ]);
    expect(trailOf({ ...line, try_id: null, step: null })).toHaveLength(1);
  });
});

describe("the draft a page shows while Sensei makes it", () => {
  const held = { id: "d1", state: "working", sentence: "Sensei is drafting the line.", said: "Fix the bugs" };

  it("says the newest of what Genba says while the draft is at work: it waits for a computer, it is being stopped", () => {
    expect(draftNow(held, { ...held, sentence: "Sensei has no computer free yet. The draft starts when one is." })?.sentence).toBe("Sensei has no computer free yet. The draft starts when one is.");
    expect(draftNow(held, { ...held, sentence: "Genba is stopping the draft." })?.sentence).toBe("Genba is stopping the draft.");
    // Nothing new: the same draft, so nothing is drawn again.
    expect(draftNow(held, { ...held })).toBe(held);
    expect(draftNow(held, null)).toBe(held);
    expect(draftNow(null, held)).toBeNull();
  });

  it("says what a draft that came to nothing cost only when it cost something", () => {
    expect(draftCost({ cost_usd: 0.3333 })).toBe(0.3333);
    // A draft that never got a computer, and one Sensei has not priced yet.
    expect(draftCost({ cost_usd: 0 })).toBeNull();
    expect(draftCost({ cost_usd: null })).toBeNull();
  });

  it("leaves a draft that came back, another draft's reading, and what the person changed since alone", () => {
    const back = { ...held, state: "drafted", sentence: "Nothing is saved yet. Try the line, or change any part." };
    // The page takes a draft that is back whole, in its own time: a reading of it is not mixed into the one at work.
    expect(draftNow(held, back)).toBe(held);
    expect(draftNow(back, { ...held, sentence: "Genba is stopping the draft." })).toBe(back);
    expect(draftNow(held, { ...held, id: "d0", sentence: "Genba is stopping the draft." })).toBe(held);
    expect(draftNow({ ...held, said: "Changed" }, { ...held, sentence: "Genba is stopping the draft." })).toEqual({ ...held, said: "Changed", sentence: "Genba is stopping the draft." });
  });
});
