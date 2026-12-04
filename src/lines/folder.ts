/**
 * The `lines/` folder: one YAML file a line. Genba reads it, watches it,
 * and writes to it only when a person makes or changes a line in the pages.
 *
 * A line's id is its file name, and an id holds only small letters, digits
 * and dashes, so nothing a person types can name a file outside the folder.
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Line, Problem } from "../shared/lines.js";
import { Refusal } from "../refusal.js";
import { isLineId, LINE_ID_MAX } from "./names.js";
import { parseLine } from "./schema.js";

export interface LineFile {
  id: string;
  /** From the folder Genba runs in: `lines/issues-to-prs.yaml`. */
  file: string;
  text: string;
  line: Line | null;
  problems: Problem[];
}

export interface FolderChange {
  added: string[];
  changed: string[];
  removed: string[];
}

interface Kept extends LineFile {
  stamp: string;
}

const ENDINGS = [".yaml", ".yml"];

export class LinesFolder {
  readonly dir: string;
  #kept = new Map<string, Kept>();
  /** Files in the folder that are not lines, each with why. */
  #strays: { file: string; sentence: string }[] = [];

  constructor(root: string) {
    this.dir = join(root, "lines");
  }

  all(): LineFile[] {
    return [...this.#kept.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  get(id: string): LineFile | undefined {
    return this.#kept.get(id);
  }

  strays(): { file: string; sentence: string }[] {
    return this.#strays;
  }

  /** Reads what changed on disk since the last look. Cheap: a file is read again only when it changed. */
  refresh(): FolderChange {
    const change: FolderChange = { added: [], changed: [], removed: [] };
    const seen = new Set<string>();
    const strays: { file: string; sentence: string }[] = [];
    let names: string[] = [];
    try {
      names = readdirSync(this.dir).sort();
    } catch {
      // No folder yet: no lines.
    }
    for (const name of names) {
      const ending = ENDINGS.find((one) => name.endsWith(one));
      if (!ending) continue;
      const id = name.slice(0, -ending.length);
      const file = `lines/${name}`;
      if (!isLineId(id)) {
        strays.push({ file, sentence: `Name the file with small letters, digits and dashes, at most ${LINE_ID_MAX} characters.` });
        continue;
      }
      if (seen.has(id)) {
        strays.push({ file, sentence: `There is already a line called ${id}. Remove one of the two files.` });
        continue;
      }
      const path = join(this.dir, name);
      const stat = lstatSync(path);
      if (!stat.isFile()) {
        // A link could point anywhere on the machine, so it is not followed.
        strays.push({ file, sentence: "Genba reads plain files only, not links or folders." });
        continue;
      }
      seen.add(id);
      const stamp = `${name}:${stat.mtimeMs}:${stat.size}`;
      const before = this.#kept.get(id);
      if (before?.stamp === stamp) continue;
      const text = readFileSync(path, "utf8");
      if (before?.text === text) {
        before.stamp = stamp;
        continue;
      }
      this.#kept.set(id, { id, file, text, stamp, ...parseLine(text, id, file) });
      (before ? change.changed : change.added).push(id);
    }
    for (const id of [...this.#kept.keys()]) {
      if (!seen.has(id)) {
        this.#kept.delete(id);
        change.removed.push(id);
      }
    }
    this.#strays = strays;
    return change;
  }

  /** Calls back a moment after the folder changes. Returns how to stop. */
  watch(onChange: (change: FolderChange) => void): () => void {
    mkdirSync(this.dir, { recursive: true });
    let timer: NodeJS.Timeout | undefined;
    const look = (): void => {
      const change = this.refresh();
      if (change.added.length + change.changed.length + change.removed.length > 0) onChange(change);
    };
    const watcher = watch(this.dir, () => {
      // An editor saves in several small steps. Wait until it is quiet.
      clearTimeout(timer);
      timer = setTimeout(look, 120);
    });
    watcher.on("error", () => undefined);
    return () => {
      clearTimeout(timer);
      watcher.close();
    };
  }

  /** Writes a line's file. The text is checked first: a file with problems is not written. */
  write(id: string, text: string): LineFile {
    this.#mustBeId(id);
    const name = this.#nameOf(id);
    const parsed = parseLine(text, id, `lines/${name}`);
    if (parsed.problems.length > 0) {
      throw new Refusal("line_has_problems", "The line has problems, so it was not saved.", 422, parsed.problems);
    }
    mkdirSync(this.dir, { recursive: true });
    const path = join(this.dir, name);
    const beside = `${path}.${process.pid}.tmp`;
    writeFileSync(beside, text.endsWith("\n") ? text : `${text}\n`);
    renameSync(beside, path);
    this.refresh();
    return this.#kept.get(id) as LineFile;
  }

  remove(id: string): void {
    this.#mustBeId(id);
    rmSync(join(this.dir, this.#nameOf(id)), { force: true });
    this.refresh();
  }

  #mustBeId(id: string): void {
    if (!isLineId(id)) {
      throw new Refusal("bad_line_name", `A line's name in the address must be small letters, digits and dashes, at most ${LINE_ID_MAX} characters.`);
    }
  }

  /** The file a line is in, or will be in. */
  #nameOf(id: string): string {
    const kept = this.#kept.get(id);
    if (kept) return kept.file.slice("lines/".length);
    return existsSync(join(this.dir, `${id}.yml`)) ? `${id}.yml` : `${id}.yaml`;
  }
}
