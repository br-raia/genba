/**
 * Finds the Sensei sign-in where the `sensei` command keeps it, and saves a
 * new key in that same place. Genba has no copy of its own: the key is never
 * written to Genba's data folder, never logged, and never sent to a page.
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SenseiClient } from "../sensei/client.js";
import { toProblem } from "../sensei/errors.js";
import type { Me } from "../sensei/types.js";

export const DEFAULT_URL = "https://runs.sense-lab.ai";

export type Env = Record<string, string | undefined>;

export interface FoundSignIn {
  /** Null when there is no key anywhere. */
  key: string | null;
  url: string;
  from: "environment" | "sensei_command" | null;
}

/** Where `sensei login` keeps the key, under a home folder. */
export function configFile(home: string): string {
  return join(home, ".config", "sensei", "config.json");
}

function readSaved(home: string): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(readFileSync(configFile(home), "utf8"));
    if (typeof saved !== "object" || saved === null) return {};
    return Object.fromEntries(Object.entries(saved).filter((pair): pair is [string, string] => typeof pair[1] === "string"));
  } catch {
    // No file, or one that cannot be read: the same as not signed in.
    return {};
  }
}

/** The same order the `sensei` command and the SDK use: the environment, then the file. */
export function findSignIn(env: Env, home: string): FoundSignIn {
  const saved = readSaved(home);
  const url = (env.SENSEI_RUNS_URL || saved.url || DEFAULT_URL).trim().replace(/\/+$/, "");
  const fromEnv = (env.SENSEI_API_KEY || env.SENSELAB_API_KEY || "").trim();
  if (fromEnv) return { key: fromEnv, url, from: "environment" };
  const fromFile = (saved.api_key || "").trim();
  if (fromFile) return { key: fromFile, url, from: "sensei_command" };
  return { key: null, url, from: null };
}

/** A Sensei key is `amfs_` and 43 more characters. Only the shape is looked at here. */
export function looksLikeKey(key: string): boolean {
  return /^amfs_[A-Za-z0-9_-]{20,200}$/.test(key);
}

export function looksLikeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || (parsed.protocol === "http:" && ["127.0.0.1", "localhost"].includes(parsed.hostname));
  } catch {
    return false;
  }
}

/**
 * Writes the key where the `sensei` command reads it: the folder is only
 * the person's (0700), the file too (0600). What else the file holds stays.
 */
export function saveKey(home: string, key: string, url?: string): void {
  const file = configFile(home);
  const saved = readSaved(home);
  saved.api_key = key;
  if (url) saved.url = url.replace(/\/+$/, "");
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  // Written beside the file and moved over it, so a crash cannot leave half a key.
  const beside = `${file}.${process.pid}.tmp`;
  writeFileSync(beside, `${JSON.stringify(saved, null, 2)}\n`, { mode: 0o600 });
  chmodSync(beside, 0o600);
  renameSync(beside, file);
}

export type KeyCheck =
  | { ok: true; me: Me | null }
  | { ok: false; state: "refused" | "unreachable"; sentence: string };

/**
 * Asks Sensei one cheap thing to learn whether it takes the key: who the
 * key is, or on a Sensei without that route, one run.
 */
export async function checkKey(client: SenseiClient): Promise<KeyCheck> {
  try {
    return { ok: true, me: await client.me() };
  } catch (thrown) {
    const problem = toProblem(thrown, "");
    if (!problem.missing) return refusal(problem.status, problem.message);
  }
  try {
    await client.runs({ limit: 1 });
    return { ok: true, me: null };
  } catch (thrown) {
    const problem = toProblem(thrown, "");
    return refusal(problem.status, problem.message);
  }
}

function refusal(status: number, sentence: string): KeyCheck {
  const refused = status === 401 || status === 403;
  return { ok: false, state: refused ? "refused" : "unreachable", sentence };
}
