/**
 * What the pages do with the stream of changes, and what the keys do.
 * Both are plain functions over plain data: no page is needed.
 */
import { describe, expect, it } from "vitest";
import { closesDialog, isTyping, listKey, needsYouKey, opensPalette, paletteKeyName } from "../src/web/lib/keys.js";
import { FIRST_LINK, Latest, linkAfter, linkIsDown, Readers, touches, type Link } from "../src/web/lib/stream.js";

describe("the stream of changes", () => {
  it("makes only the readers that show a changed topic read again, each once", () => {
    const readers = new Readers();
    const read: string[] = [];
    readers.add(["floor"], () => read.push("floor"));
    readers.add(["line:bugs", "floor"], () => read.push("line"));
    readers.add(["item:r1"], () => read.push("item"));
    readers.add(["try:t1"], () => read.push("try"));

    expect(readers.changed(["floor", "line:bugs", "needs_you"])).toBe(2);
    expect(read).toEqual(["floor", "line"]);
    expect(readers.changed(["item:r2", "numbers"])).toBe(0);
    expect(readers.changed(["item:r1", "try:t1"])).toBe(2);
    expect(read).toEqual(["floor", "line", "item", "try"]);
    expect(readers.changed([])).toBe(0);
    expect(touches(["a", "b"], ["c", "b"])).toBe(true);
    expect(touches([], ["a"])).toBe(false);
  });

  it("forgets a reader that went away, also when it goes while the others read", () => {
    const readers = new Readers();
    const read: string[] = [];
    const leave = readers.add(["floor"], () => read.push("first"));
    readers.add(["floor"], () => {
      read.push("second");
      leaveThird();
    });
    const leaveThird = readers.add(["floor"], () => read.push("third"));
    expect(readers.size).toBe(3);
    leave();
    leave();
    expect(readers.size).toBe(2);
    readers.changed(["floor"]);
    // The round that was under way still reaches the third. The next one does not.
    expect(read).toEqual(["second", "third"]);
    expect(readers.size).toBe(1);
    expect(readers.changed(["floor"])).toBe(1);
  });

  it("reads everything again only when the stream comes back after it was lost", () => {
    let link: Link = FIRST_LINK;
    const step = (type: "hello" | "broke"): boolean => {
      const next = linkAfter(link, { type });
      link = next.link;
      return next.readAll;
    };
    // The first hello: every page has just read what it shows.
    expect(step("hello")).toBe(false);
    expect(link).toEqual({ state: "open", breaks: 0 });
    expect(step("hello")).toBe(false);

    expect(step("broke")).toBe(false);
    expect(link).toEqual({ state: "lost", breaks: 1 });
    // One break is a blink. Two in a row is worth a sentence on the page.
    expect(linkIsDown(link)).toBe(false);
    expect(step("broke")).toBe(false);
    expect(linkIsDown(link)).toBe(true);

    // It is back: what happened meanwhile is not known.
    expect(step("hello")).toBe(true);
    expect(link).toEqual({ state: "open", breaks: 0 });
    expect(linkIsDown(link)).toBe(false);

    const readers = new Readers();
    let read = 0;
    readers.add(["floor"], () => (read += 1));
    readers.add(["numbers"], () => (read += 1));
    expect(readers.all()).toBe(2);
    expect(read).toBe(2);
  });

  it("does not say Genba is lost before the first hello", () => {
    expect(linkIsDown(FIRST_LINK)).toBe(false);
    expect(linkAfter(FIRST_LINK, { type: "broke" }).link).toEqual({ state: "lost", breaks: 1 });
  });

  it("shows the newest answer, whatever order the answers come in", () => {
    const latest = new Latest();
    const first = latest.ask();
    const second = latest.ask();
    const third = latest.ask();
    // The second answers before the first: the first is old news by then.
    expect(latest.takes(second)).toBe(true);
    expect(latest.takes(first)).toBe(false);
    expect(latest.takes(third)).toBe(true);
    expect(latest.takes(second)).toBe(false);
    expect(latest.takes(latest.ask())).toBe(true);
  });
});

describe("the keys", () => {
  const list = { count: 3, at: 1, choices: ["A", "C", "R"] };

  it("moves through Needs you with J and K and the arrows, and stops at the ends", () => {
    expect(needsYouKey({ key: "j" }, list)).toEqual({ do: "move", to: 2 });
    expect(needsYouKey({ key: "J", shiftKey: true }, list)).toEqual({ do: "move", to: 2 });
    expect(needsYouKey({ key: "ArrowDown" }, list)).toEqual({ do: "move", to: 2 });
    expect(needsYouKey({ key: "k" }, list)).toEqual({ do: "move", to: 0 });
    expect(needsYouKey({ key: "ArrowUp" }, list)).toEqual({ do: "move", to: 0 });
    expect(needsYouKey({ key: "j" }, { ...list, at: 2 })).toBeNull();
    expect(needsYouKey({ key: "k" }, { ...list, at: 0 })).toBeNull();
  });

  it("answers with A, C and R, and opens the journey with Enter", () => {
    expect(needsYouKey({ key: "a" }, list)).toEqual({ do: "answer", decision: "approve" });
    expect(needsYouKey({ key: "c" }, list)).toEqual({ do: "answer", decision: "correct" });
    expect(needsYouKey({ key: "R" }, list)).toEqual({ do: "answer", decision: "reject" });
    expect(needsYouKey({ key: "Enter" }, list)).toEqual({ do: "open" });
    expect(needsYouKey({ key: "x" }, list)).toBeNull();
  });

  it("answers only what the open question takes", () => {
    // A stopped line is in the list too. It has no question.
    expect(needsYouKey({ key: "a" }, { ...list, choices: [] })).toBeNull();
    expect(needsYouKey({ key: "c" }, { ...list, choices: ["A", "R"] })).toBeNull();
    expect(needsYouKey({ key: "r" }, { ...list, choices: ["A", "R"] })).toEqual({ do: "answer", decision: "reject" });
    // An answer is on its way: a second press does not send a second one, but moving still works.
    expect(needsYouKey({ key: "a" }, { ...list, busy: true })).toBeNull();
    expect(needsYouKey({ key: "j" }, { ...list, busy: true })).toEqual({ do: "move", to: 2 });
    expect(needsYouKey({ key: "a" }, { count: 0, at: 0, choices: ["A"] })).toBeNull();
  });

  it("leaves a letter alone while a person types, or holds a modifier", () => {
    expect(needsYouKey({ key: "a", typing: true }, list)).toBeNull();
    expect(needsYouKey({ key: "j", typing: true }, list)).toBeNull();
    expect(needsYouKey({ key: "r", metaKey: true }, list)).toBeNull();
    expect(needsYouKey({ key: "a", ctrlKey: true }, list)).toBeNull();
    expect(needsYouKey({ key: "c", altKey: true }, list)).toBeNull();
  });

  it("knows a field a person types in from a button", () => {
    expect(isTyping({ tagName: "INPUT", type: "text" })).toBe(true);
    expect(isTyping({ tagName: "INPUT", type: "password" })).toBe(true);
    expect(isTyping({ tagName: "INPUT" })).toBe(true);
    expect(isTyping({ tagName: "TEXTAREA" })).toBe(true);
    expect(isTyping({ tagName: "SELECT" })).toBe(true);
    expect(isTyping({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTyping({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(isTyping({ tagName: "BUTTON" })).toBe(false);
    expect(isTyping({ tagName: "A" })).toBe(false);
    expect(isTyping(null)).toBe(false);
  });

  it("opens the palette with Cmd or Ctrl and K, while typing too", () => {
    expect(opensPalette({ key: "k", metaKey: true })).toBe(true);
    expect(opensPalette({ key: "K", ctrlKey: true, typing: true })).toBe(true);
    expect(opensPalette({ key: "k" })).toBe(false);
    expect(opensPalette({ key: "k", ctrlKey: true, shiftKey: true })).toBe(false);
    expect(opensPalette({ key: "k", metaKey: true, altKey: true })).toBe(false);
    expect(opensPalette({ key: "j", metaKey: true })).toBe(false);
    expect([paletteKeyName("MacIntel"), paletteKeyName("Win32"), paletteKeyName("Linux x86_64")]).toEqual(["⌘K", "Ctrl K", "Ctrl K"]);
  });

  it("moves through a list under a search field, around its ends", () => {
    expect(listKey({ key: "ArrowDown" }, { count: 3, at: 2 })).toEqual({ do: "move", to: 0 });
    expect(listKey({ key: "ArrowUp" }, { count: 3, at: 0 })).toEqual({ do: "move", to: 2 });
    expect(listKey({ key: "ArrowDown" }, { count: 3, at: 0 })).toEqual({ do: "move", to: 1 });
    expect(listKey({ key: "Enter" }, { count: 3, at: 0 })).toEqual({ do: "pick" });
    expect(listKey({ key: "Enter" }, { count: 0, at: 0 })).toBeNull();
    expect(listKey({ key: "ArrowDown", metaKey: true }, { count: 3, at: 0 })).toBeNull();
    expect(listKey({ key: "a" }, { count: 3, at: 0 })).toBeNull();
    // Escape closes it, with nothing in the list too.
    expect(listKey({ key: "Escape" }, { count: 0, at: 0 })).toEqual({ do: "close" });
    expect([closesDialog({ key: "Escape" }), closesDialog({ key: "Enter" })]).toEqual([true, false]);
  });
});
