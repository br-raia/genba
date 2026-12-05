/**
 * Lines kept in a git repository the server reads. Genba fetches one
 * commit, lists the folder of lines in it, and copies each line's text out
 * itself into a folder of its own. Nothing of the repository is ever
 * checked out, so nothing in it can act: no link is followed, no hook runs,
 * no submodule is fetched, and no file lands where the repository says.
 *
 * `git` is run with its arguments as a list, never through a shell, with a
 * time limit. The token goes to git in its environment and is cut out of
 * anything git says before Genba passes it on.
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RepoConfig } from "../team/config.js";
import { isLineId, LINE_ID_MAX } from "./names.js";

/** A line's file is at most this large. A larger one is not read. */
export const FILE_MOST_BYTES = 256 * 1024;
/** At most this many lines are read from a repository. */
export const FILES_MOST = 500;
const FETCH_TIMEOUT_MS = 60_000;
const READ_TIMEOUT_MS = 15_000;
const ENDINGS = [".yaml", ".yml"];

export interface LinesRead {
  ok: boolean;
  /** How many lines the repository holds. */
  lines: number;
  /** How many files were written or removed here by this reading. */
  changed: number;
  /** Why it failed, in one sentence. Null: it did not. */
  problem: string | null;
}

/** Where a server's lines are kept when that is a repository, and how the last reading went. */
export interface LinesSource {
  /** The address as it may be shown: no name, no token. */
  readonly shown: string;
  readonly branch: string | null;
  /** The folder the copies are in. The lines are in `lines/` under it. */
  readonly dir: string;
  read_at: string | null;
  problem: string | null;
  /** The commit last read. */
  commit: string | null;
  /** Files of the repository's folder that are not read, each with why. */
  skipped: { file: string; sentence: string }[];
  read(): Promise<LinesRead>;
}

interface Entry {
  mode: string;
  type: string;
  object: string;
  size: number;
  name: string;
}

export class GitLines implements LinesSource {
  readonly shown: string;
  readonly branch: string | null;
  readonly dir: string;
  read_at: string | null = null;
  problem: string | null = null;
  commit: string | null = null;
  skipped: { file: string; sentence: string }[] = [];
  readonly #repo: RepoConfig;
  readonly #git: string;
  readonly #now: () => Date;
  /** The object each copied file was made from, so a file that did not change is not read again. */
  readonly #copied = new Map<string, string>();
  #reading: Promise<LinesRead> | null = null;

  constructor(repo: RepoConfig, dataDir: string, now: () => Date = () => new Date()) {
    this.#repo = repo;
    this.shown = repo.shown;
    this.branch = repo.branch;
    this.#git = join(dataDir, "lines-repo");
    this.dir = join(dataDir, "lines-kept");
    this.#now = now;
    mkdirSync(join(this.dir, "lines"), { recursive: true });
  }

  /** Cuts the token, and the address when it could hold one, out of what git said. */
  #clean(text: string): string {
    let out = text.replace(/\s+/g, " ").trim();
    if (this.#repo.token) out = out.split(this.#repo.token).join("[token]");
    const basic = this.#repo.token ? Buffer.from(`x-access-token:${this.#repo.token}`).toString("base64") : "";
    if (basic) out = out.split(basic).join("[token]");
    return out.replace(/https?:\/\/[^\s/@]+@/g, "https://").slice(0, 200);
  }

  /** Runs git with a list of arguments. Never a shell, always a time limit, and nothing asked of a terminal. */
  #run(args: string[], timeout: number, most = 4 * 1024 * 1024): Promise<Buffer> {
    const env: Record<string, string> = {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      // No configuration of the machine or of a person is read, and no terminal is asked for a password.
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
      GIT_ASKPASS: "true",
      HOME: this.#git,
      LC_ALL: "C",
    };
    const settings = [
      // Only https is spoken, or a folder of this machine in tests. Nothing the repository names is run.
      ["protocol.allow", "never"],
      [this.#repo.url.startsWith("/") ? "protocol.file.allow" : "protocol.https.allow", "always"],
      ["core.hooksPath", "/dev/null"],
      ["core.fsmonitor", "false"],
      ["credential.helper", ""],
      ["http.followRedirects", "false"],
      ["fetch.recurseSubmodules", "false"],
      ["gc.auto", "0"],
    ];
    if (this.#repo.token) {
      settings.push(["http.extraHeader", `Authorization: Basic ${Buffer.from(`x-access-token:${this.#repo.token}`).toString("base64")}`]);
    }
    env.GIT_CONFIG_COUNT = String(settings.length);
    settings.forEach(([key, value], at) => {
      env[`GIT_CONFIG_KEY_${at}`] = key;
      env[`GIT_CONFIG_VALUE_${at}`] = value;
    });
    return new Promise((done, failed) => {
      execFile("git", args, { env, timeout, maxBuffer: most, encoding: "buffer", windowsHide: true, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
        if (!error) return done(stdout);
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") return failed(new GitProblem("Genba cannot find git on this machine."));
        if (error.killed) return failed(new GitProblem("The repository took too long to answer."));
        if (code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return failed(new GitProblem("The repository answered with more than Genba reads."));
        failed(new GitProblem(this.#clean(stderr.toString("utf8")) || "git could not read the repository."));
      });
    });
  }

  /** Reads the repository again. One reading at a time: a second asked meanwhile gets the first's answer. */
  read(): Promise<LinesRead> {
    this.#reading ??= this.#read().finally(() => {
      this.#reading = null;
    });
    return this.#reading;
  }

  async #read(): Promise<LinesRead> {
    try {
      const done = await this.#copy();
      this.problem = null;
      this.read_at = this.#now().toISOString();
      return { ok: true, ...done, problem: null };
    } catch (thrown) {
      // What already runs keeps running on the copies made before.
      const said = thrown instanceof GitProblem ? thrown.message : "Genba could not read the repository.";
      this.problem = `Genba could not read ${this.shown}. ${said.endsWith(".") ? said : `${said}.`}`;
      return { ok: false, lines: this.#copied.size, changed: 0, problem: this.problem };
    }
  }

  async #copy(): Promise<{ lines: number; changed: number }> {
    if (!existsSync(join(this.#git, "HEAD"))) {
      mkdirSync(this.#git, { recursive: true });
      await this.#run(["init", "--bare", "--quiet", this.#git], READ_TIMEOUT_MS);
    }
    const git = ["--git-dir", this.#git];
    const ref = this.#repo.branch ? `refs/heads/${this.#repo.branch}` : "HEAD";
    await this.#run([...git, "fetch", "--quiet", "--depth=1", "--no-tags", "--no-recurse-submodules", "--force", "--", this.#repo.url, ref], FETCH_TIMEOUT_MS);
    const commit = (await this.#run([...git, "rev-parse", "--verify", "FETCH_HEAD^{commit}"], READ_TIMEOUT_MS)).toString("utf8").trim();
    if (!/^[0-9a-f]{40,64}$/.test(commit)) throw new GitProblem("The repository has no commit to read.");

    const folder = `${this.#repo.folder ? `${this.#repo.folder}/` : ""}lines`;
    let listed: Buffer;
    try {
      listed = await this.#run([...git, "ls-tree", "-l", "-z", `${commit}:${folder}`], READ_TIMEOUT_MS);
    } catch {
      throw new GitProblem(`It has no folder ${folder}.`);
    }
    const { files, skipped } = pick(parseTree(listed), folder);

    const dir = join(this.dir, "lines");
    mkdirSync(dir, { recursive: true });
    let changed = 0;
    for (const file of files) {
      if (this.#copied.get(file.name) === file.object && existsSync(join(dir, file.name))) continue;
      const text = await this.#run([...git, "cat-file", "blob", file.object], READ_TIMEOUT_MS, FILE_MOST_BYTES + 1024);
      // The name was checked to be a line's name, so the file can only land in this folder.
      const path = join(dir, file.name);
      if (!sameAs(path, text)) {
        const beside = `${path}.${process.pid}.tmp`;
        writeFileSync(beside, text);
        renameSync(beside, path);
        changed += 1;
      }
      this.#copied.set(file.name, file.object);
    }
    const wanted = new Set(files.map((file) => file.name));
    for (const name of readdirSync(dir)) {
      if (wanted.has(name)) continue;
      rmSync(join(dir, name), { force: true, recursive: true });
      this.#copied.delete(name);
      changed += 1;
    }
    this.commit = commit;
    this.skipped = skipped;
    return { lines: files.length, changed };
  }
}

export class GitProblem extends Error {}

/**
 * Makes a small repository in `dir` that holds these lines, for the demo
 * of a server and for tests. It is a folder on this machine and nothing
 * else: no address, no person's git settings, nothing pushed anywhere.
 */
export function makeLinesRepo(dir: string, files: { id: string; text: string }[], message = "The lines"): string {
  const env = { PATH: process.env.PATH ?? "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0", HOME: dir, LC_ALL: "C" };
  const git = (...args: string[]): void => {
    execFileSync("git", ["-c", "user.name=Genba", "-c", "user.email=genba@example.invalid", "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], { cwd: dir, env, timeout: READ_TIMEOUT_MS, stdio: "ignore" });
  };
  const fresh = !existsSync(join(dir, ".git"));
  mkdirSync(join(dir, "lines"), { recursive: true });
  if (fresh) git("init", "--quiet", "--initial-branch=main");
  for (const name of readdirSync(join(dir, "lines"))) rmSync(join(dir, "lines", name), { force: true, recursive: true });
  for (const file of files) writeFileSync(join(dir, "lines", `${file.id}.yaml`), file.text);
  git("add", "--all");
  git("commit", "--quiet", "--allow-empty", "--message", message);
  return dir;
}

/** True when a file is there and holds exactly `text`. */
function sameAs(path: string, text: Buffer): boolean {
  try {
    return readFileSync(path).equals(text);
  } catch {
    return false;
  }
}

/** The entries of a `git ls-tree -l -z`: mode, type, object, size and name, each ended by a zero. */
export function parseTree(listed: Buffer): Entry[] {
  const out: Entry[] = [];
  for (const row of listed.toString("utf8").split("\0")) {
    const tab = row.indexOf("\t");
    if (tab < 0) continue;
    const [mode, type, object, size] = row.slice(0, tab).split(/ +/);
    out.push({ mode, type, object, size: Number(size), name: row.slice(tab + 1) });
  }
  return out;
}

/** The entries that are lines Genba reads, and the ones it does not with why. */
export function pick(entries: Entry[], folder: string): { files: Entry[]; skipped: { file: string; sentence: string }[] } {
  const files: Entry[] = [];
  const skipped: { file: string; sentence: string }[] = [];
  const ids = new Set<string>();
  for (const entry of entries.sort((one, other) => one.name.localeCompare(other.name))) {
    const ending = ENDINGS.find((one) => entry.name.endsWith(one));
    if (!ending) continue;
    const file = `${folder}/${entry.name.replace(/[^\x20-\x7e]/g, "?").slice(0, 80)}`;
    const id = entry.name.slice(0, -ending.length);
    if (!isLineId(id)) {
      skipped.push({ file, sentence: `Name the file with small letters, digits and dashes, at most ${LINE_ID_MAX} characters.` });
    } else if (entry.type !== "blob" || (entry.mode !== "100644" && entry.mode !== "100755")) {
      // A link could point anywhere, and a submodule is another repository: neither is read.
      skipped.push({ file, sentence: "Genba reads plain files only, not links or folders." });
    } else if (!/^[0-9a-f]{40,64}$/.test(entry.object) || !Number.isFinite(entry.size)) {
      skipped.push({ file, sentence: "Genba could not read this file from the repository." });
    } else if (entry.size > FILE_MOST_BYTES) {
      skipped.push({ file, sentence: `This file is larger than ${FILE_MOST_BYTES / 1024} KB, so Genba does not read it.` });
    } else if (ids.has(id)) {
      skipped.push({ file, sentence: `There is already a line called ${id}. Remove one of the two files.` });
    } else if (files.length >= FILES_MOST) {
      skipped.push({ file, sentence: `Genba reads ${FILES_MOST} lines from a repository at most.` });
    } else {
      ids.add(id);
      files.push(entry);
    }
    if (skipped.length > 50) skipped.length = 50;
  }
  return { files, skipped };
}
