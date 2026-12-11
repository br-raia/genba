/**
 * One word for one thing, everywhere a person reads: an issue, a step,
 * Home, being worked on, a story, finished, stopped. This reads every
 * sentence in the source (what a page shows, what the server says, what the
 * command line prints) and fails on an older word. A word that is part of a
 * file format or of the API is not a sentence, and is listed here by name.
 */
import { type Dirent, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..");

/** The older words, and what is said now. */
export const OLD_WORDS: { old: RegExp; now: string }[] = [
  { old: /\bitems?\b/i, now: "issue" },
  { old: /\bstations?\b/i, now: "step" },
  { old: /\bfloor\b/i, now: "Home" },
  { old: /\bjourneys?\b/i, now: "story" },
  { old: /\bon the line\b(?!'s)/i, now: "being worked on" },
  { old: /\b(came|comes?|coming) out\b/i, now: "finished, or a pull request was opened" },
  { old: /\b(sent|sends?|sending) (it |them |one |nothing |an issue )?back\b/i, now: "stopped" },
  { old: /\blines?'s? (own )?text\b|\btext of (a|the) line\b/i, now: "the line's file" },
];

/**
 * Sentences that keep an older word because the word is the name of
 * something a person types or reads in a file: a key of a line's YAML, a
 * field of the API, a command. Each is matched whole or by its start.
 */
const KEPT: RegExp[] = [
  // The keys of a line's file, named in what Genba says about the file.
  /`stations`|`station`|"stations"|stations:|\bstations\[|keys: name, repo, starts_when, stations/,
  /\ban_item\b|\bitem_usd\b/,
  // The command line's own commands and flags.
  /\bgenba items?\b|--station\b|--item\b/,
  // What Genba sends to Sensei as the instructions of a step, and of the run that drafts a line. Sensei's
  // models read these, not a person, and a line that is on is compared with them: other words would
  // make every line that is on look changed.
  /^You are the station "|^This station passes when:|, a station of the Genba line "|^You fill in a form about one line of work/,
];

/** The attributes of a tag that hold no sentence. */
const NOT_PROSE = /^(className|class|key|id|type|role|href|to|d|points|transform|viewBox|fill|stroke|name|htmlFor|form|rel|target|inputMode|autoComplete|textAnchor|strokeLinecap|strokeLinejoin|strokeDasharray|fontSize|fontWeight|x|y|rx|width|height|kind|tone|size|page|tab|on|needs|at|unitKey|do)$/;

const FOLDERS = ["src/web", "src/floor", "src/server", "src/actions", "src/engine", "src/lines", "src/cli", "src/shared", "src/team", "src/signin", "src/sensei", "src/telemetry", "src/data"];

function files(folder: string): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(folder, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
  });
}

interface Said {
  file: string;
  line: number;
  text: string;
}

/** Whether a string is a sentence a person may read, and not a key, a path or a name in code. */
function isProse(text: string, jsxText: boolean): boolean {
  const trimmed = text.trim();
  if (trimmed === "") return false;
  if (jsxText) return /[a-z]/i.test(trimmed);
  // A key, an address, a class: no space in it. One word with a capital first letter is a label.
  if (!/\s/.test(trimmed)) return /^[A-Z][a-z]+s?$/.test(trimmed);
  // An address with a query, a selector, a CSS value.
  if (/^[./#[]|^https?:|^\w+\/\w+|^[a-z-]+: [a-z0-9#(]/.test(trimmed) && !/[.!?]$/.test(trimmed)) return false;
  return true;
}

function attributeOf(node: ts.Node): string | null {
  for (let up: ts.Node | undefined = node.parent; up; up = up.parent) {
    if (ts.isJsxAttribute(up)) return up.name.getText();
    if (ts.isJsxElement(up) || ts.isJsxSelfClosingElement(up) || ts.isBlock(up) || ts.isArrowFunction(up)) return null;
  }
  return null;
}

/** Every sentence of a source file: the strings, the parts of a template, the text between tags. */
export function sentencesOf(path: string, tags = path.endsWith(".tsx")): Said[] {
  const source = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, tags ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found: Said[] = [];
  const add = (node: ts.Node, text: string, jsxText = false): void => {
    if (!isProse(text, jsxText)) return;
    found.push({ file: relative(ROOT, path), line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, text: text.replace(/\s+/g, " ").trim() });
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) return;
    if (ts.isJsxText(node)) add(node, node.text, true);
    else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || node.kind === ts.SyntaxKind.TemplateHead || node.kind === ts.SyntaxKind.TemplateMiddle || node.kind === ts.SyntaxKind.TemplateTail) {
      const attribute = attributeOf(node);
      const text = (node as ts.LiteralLikeNode).text;
      // The name of a thrown-away case, a key of an object: not said to anyone.
      const key = ts.isPropertyAssignment(node.parent) && node.parent.name === node;
      const compared = ts.isBinaryExpression(node.parent) && /^[!=]==?$/.test(node.parent.operatorToken.getText());
      const caseOf = ts.isCaseClause(node.parent);
      // One word is a sentence too where it is shown as one: in a tag's label, or counted, as in count(3, "issue").
      const counted = ts.isCallExpression(node.parent) && node.parent.expression.getText() === "count";
      const shown = (attribute !== null && ts.isJsxAttribute(node.parent)) || counted;
      if (!key && !compared && !caseOf && !(attribute && (NOT_PROSE.test(attribute) || attribute.startsWith("data-")))) add(node, text, shown);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

function oldIn(said: Said): string | null {
  if (KEPT.some((kept) => kept.test(said.text))) return null;
  const hit = OLD_WORDS.find((word) => word.old.test(said.text));
  return hit ? `${said.file}:${said.line} says "${said.text}" (now: ${hit.now})` : null;
}

describe("one word for one thing, everywhere", () => {
  const all = FOLDERS.flatMap((folder) => files(join(ROOT, folder)));

  it("reads the source it is meant to read", () => {
    expect(all.length).toBeGreaterThan(80);
    expect(all.some((file) => file.endsWith("pages/Home.tsx"))).toBe(true);
    expect(all.some((file) => file.endsWith("cli/commands.ts"))).toBe(true);
  });

  it("finds a sentence in a string, in a template and between tags, and leaves keys and addresses alone", () => {
    // The sample is a page kept as text, so nothing else reads it as code.
    const here = join(ROOT, "test/fixtures/words-sample.tsx.txt");
    const texts = sentencesOf(here, true).map((one) => one.text);
    expect(texts).toContain("Nothing is on the line.");
    expect(texts).toContain("items came out today");
    expect(texts).toContain("Open the station");
    expect(texts).toContain("Floor");
    // One word that is counted is read by a person: count(3, "journey") says "3 journeys".
    expect(texts).toContain("journey");
    expect(texts).not.toContain("item");
    expect(texts).not.toContain("floor");
    expect(texts).not.toContain("/api/items");
    expect(texts).not.toContain("row item");
    expect(sentencesOf(here, true).map(oldIn).filter(Boolean)).toHaveLength(5);
  });

  it("says no older word in any sentence of the pages, the server or the command line", () => {
    const old = all.flatMap((file) => sentencesOf(file)).map(oldIn).filter((one): one is string => one !== null);
    expect(old).toEqual([]);
  });

  it("says no older word in the README or the docs a person reads", () => {
    const docs = ["README.md", "docs/first-use.md", "docs/telemetry.md", "docs/using-genba.md"];
    const old: string[] = [];
    for (const doc of docs) {
      let fenced = false;
      readFileSync(join(ROOT, doc), "utf8")
        .split("\n")
        .forEach((line, at) => {
          if (line.startsWith("```")) fenced = !fenced;
          // What is in a fence or in backticks is a file, a command or an address, as it is typed. So is where a link leads.
          const prose = fenced ? "" : line.replace(/`[^`]*`/g, "").replace(/\]\([^)]*\)/g, "]");
          const hit = OLD_WORDS.find((word) => word.old.test(prose));
          if (hit) old.push(`${doc}:${at + 1} says "${line.trim()}" (now: ${hit.now})`);
        });
    }
    expect(old).toEqual([]);
  });
});
