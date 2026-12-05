/**
 * What a Genba on a server is told when it starts, all from the
 * environment: its own address, its secret, whether a proxy stands in
 * front, and where its lines are kept. Each thing that is missing or wrong
 * is one sentence, and Genba does not start.
 */
import type { Env } from "../signin/config.js";
import { secretProblem } from "./seal.js";

/** Where the demo of a server keeps the made-up Sensei's own page, under Genba's address. */
export const DEMO_SENSEI = "/demo-sensei";

/** What a server says when Sensei does not take its own key: nobody can save one on a page there. */
export const KEY_REFUSED_ON_A_SERVER = "Sensei does not take this Genba's key. Whoever runs it sets a new SENSEI_API_KEY and starts it again.";

export interface RepoConfig {
  /** The address as given: https, with no name or password in it. */
  url: string;
  /** The address as it may be shown and logged. */
  shown: string;
  /** A token that can read it. Never shown, never logged. */
  token: string | null;
  /** Null: the repository's default branch. */
  branch: string | null;
  /** The folder in the repository that holds `lines/`. Empty: the top. */
  folder: string;
}

export interface ServerConfig {
  /** The address people type, without a slash at the end. */
  url: string;
  /** Its origin, as a browser names it. */
  origin: string;
  /** Its host with the port, as a browser sends it. */
  host: string;
  https: boolean;
  secret: string;
  /** True: `X-Forwarded-Proto` and `X-Forwarded-For` are believed. */
  behindProxy: boolean;
  repo: RepoConfig | null;
}

const LOCAL = new Set(["127.0.0.1", "localhost", "[::1]"]);
const yes = (value: string | undefined): boolean => ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());

/** Genba's own address, or the sentence that says why it cannot be used. */
export function readUrl(given: string | undefined): { url: URL } | { problem: string } {
  const text = (given ?? "").trim();
  if (!text) return { problem: "A server needs GENBA_URL, the address people open it at, such as https://genba.example.com." };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { problem: "GENBA_URL is not an address. Write it as https://genba.example.com." };
  }
  if (url.username || url.password) return { problem: "GENBA_URL must not hold a name or a password." };
  if (url.pathname !== "/" || url.search || url.hash) return { problem: "GENBA_URL is an address with nothing after the host, such as https://genba.example.com." };
  const local = LOCAL.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local)) {
    return { problem: "GENBA_URL must start with https://. Only an address on this machine may be http://." };
  }
  return { url };
}

/**
 * Sensei's address as a server is given it, or the sentence that says why
 * it cannot be used. A server sends Sensei its own key, each person's key
 * and its sign-in secret: so the address is https, and http only for a
 * Sensei on this machine. Left out: the usual Sensei.
 */
export function senseiUrlProblem(given: string | undefined): string | null {
  const text = (given ?? "").trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return "SENSEI_RUNS_URL is not an address. Write it as https://runs.sense-lab.ai.";
  }
  if (url.username || url.password) return "SENSEI_RUNS_URL must not hold a name or a password.";
  if (url.search || url.hash) return "SENSEI_RUNS_URL is an address with nothing after its path, such as https://runs.sense-lab.ai.";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL.has(url.hostname))) {
    return "SENSEI_RUNS_URL must start with https://. Only a Sensei on this machine may be http://, such as http://127.0.0.1:8000.";
  }
  return null;
}

/** A lines repository's address, or the sentence that says why it cannot be used. `local` lets a folder on this machine through, for tests. */
export function readRepo(env: Env, local = false): { repo: RepoConfig | null } | { problem: string } {
  const given = (env.GENBA_LINES_REPO ?? "").trim();
  if (!given) return { repo: null };
  const token = (env.GENBA_LINES_TOKEN ?? "").trim() || null;
  const branch = (env.GENBA_LINES_BRANCH ?? "").trim() || null;
  const folder = (env.GENBA_LINES_FOLDER ?? "").trim().replace(/^\/+|\/+$/g, "");
  if (branch !== null && !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/.test(branch)) return { problem: "GENBA_LINES_BRANCH is not the name of a branch." };
  if (folder.split("/").some((part) => part === ".." || part === ".") || /[\0\\:]/.test(folder) || folder.length > 200) {
    return { problem: "GENBA_LINES_FOLDER is a folder inside the repository, such as genba." };
  }
  if (local && given.startsWith("/")) return { repo: { url: given, shown: given, token, branch, folder } };
  let url: URL;
  try {
    url = new URL(given);
  } catch {
    return { problem: "GENBA_LINES_REPO is not an address. Write it as https://github.com/acme/lines." };
  }
  // The address is shown and logged, so a secret must never be part of it.
  if (url.username || url.password) return { problem: "GENBA_LINES_REPO must not hold a name or a token. Give the token as GENBA_LINES_TOKEN." };
  if (url.protocol !== "https:") return { problem: "GENBA_LINES_REPO must start with https://." };
  if (url.search || url.hash) return { problem: "GENBA_LINES_REPO is an address with nothing after the repository." };
  const shown = `${url.host}${url.pathname.replace(/\.git$/, "").replace(/\/+$/, "")}`;
  return { repo: { url: url.href, shown, token, branch, folder } };
}

/** Everything a server needs, or the first thing that is missing in one sentence. */
export function readServerConfig(env: Env, options: { localRepo?: boolean } = {}): { config: ServerConfig } | { problem: string } {
  const address = readUrl(env.GENBA_URL);
  if ("problem" in address) return address;
  const secret = secretProblem(env.GENBA_SECRET);
  if (secret) return { problem: secret };
  const repo = readRepo(env, options.localRepo);
  if ("problem" in repo) return repo;
  const sensei = senseiUrlProblem(env.SENSEI_RUNS_URL);
  if (sensei) return { problem: sensei };
  const url = address.url;
  return {
    config: {
      url: url.origin,
      origin: url.origin,
      host: url.host,
      https: url.protocol === "https:",
      secret: (env.GENBA_SECRET as string).trim(),
      behindProxy: yes(env.GENBA_BEHIND_PROXY),
      repo: repo.repo,
    },
  };
}
