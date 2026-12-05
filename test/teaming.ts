/**
 * What the tests of Genba on a server share: a made-up team on the fake
 * Sensei, a Genba in server mode in front of it, and a line that is on.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { planLine, turnOn } from "../src/actions/lines.js";
import type { Engine } from "../src/engine/engine.js";
import type { FakeSensei } from "../src/fake/sensei.js";
import type { FetchLike } from "@senselab-ai/sensei";
import { fakeWith, shapeLine, startTeam, type Seated, type TeamGenba, type TeamOptions } from "./help.js";
import { LINE } from "./stage3.js";

export const OTHER_ACCOUNT = "00000000-0000-4000-8000-0000000acc02";

export interface TeamStage {
  fake: FakeSensei;
  genba: TeamGenba;
  engine: Engine;
  /** Ana Lima made the server's key, and is an admin. */
  ana: string;
  /** Two developers. */
  dara: string;
  sam: string;
  /** A person whose role on Sensei answers nothing. */
  noor: string;
  /** An admin of another account. */
  lee: string;
}

export interface TeamReady extends TeamOptions {
  issues?: number;
  /** False: no line. A text: the line's file. Left out: the starting shape, turned on. */
  line?: false | string;
  /** A fake the test made itself. */
  use?: FakeSensei;
  /**
   * False: a Sensei that does not ask the person a line names by itself (no
   * `asks` in a step's policy), so Genba hands the question on as it did
   * before there was one. Left out: Sensei as it is now, which asks.
   */
  asks_policy?: boolean;
}

/** The made-up people every test of a team starts with, beside Ana Lima who made the server's key. */
export function people(fake: FakeSensei): Pick<TeamStage, "ana" | "dara" | "sam" | "noor" | "lee"> {
  const named = (name: string): string | undefined => fake.world.people.find((one) => one.name === name)?.id;
  return {
    ana: fake.world.keyMaker as string,
    dara: named("Dara Okafor") ?? fake.person({ name: "Dara Okafor" }).id,
    sam: named("Sam Reed") ?? fake.person({ name: "Sam Reed" }).id,
    noor: named("Noor Haddad") ?? fake.person({ name: "Noor Haddad", role: "user" }).id,
    lee: named("Lee Park") ?? fake.person({ name: "Lee Park", role: "admin", account: OTHER_ACCOUNT }).id,
  };
}

/** The line "Issues to pull requests", with `asks:` on the line or on its Review station. */
export function askingLine(who: string, station?: string): string {
  const rows = shapeLine({ limits: { at_once: 5 } }).text.split("\n");
  const at = station === undefined ? rows.findIndex((row) => row.startsWith("repo:")) : rows.findIndex((row) => row.trim() === `- name: ${station}`);
  if (at < 0) throw new Error("The line has no such station.");
  rows.splice(at + 1, 0, `${station === undefined ? "" : " ".repeat(rows[at].indexOf("-") + 2)}asks: ${who}`);
  return rows.join("\n");
}

const open: TeamGenba[] = [];

/** A Genba on a server in front of the fake, with its team and a line that is on. */
export async function team(options: TeamReady = {}): Promise<TeamStage> {
  const { issues, line, use, asks_policy, ...rest } = options;
  const fake = use ?? fakeWith({}, issues ?? 12);
  if (asks_policy === false) fake.world.parts.asks_policy = false;
  const crew = people(fake);
  const genba = await startTeam(fake, rest);
  open.push(genba);
  if (line !== false) {
    genba.engine.ctx.folder.write(LINE, line ?? shapeLine({ limits: { at_once: 5 } }).text);
    await turnOn(genba.engine, LINE, (await planLine(genba.engine, LINE)).digest);
  }
  return { fake, genba, engine: genba.engine, ...crew };
}

/** Closes every Genba a test started. */
export async function closeAll(): Promise<void> {
  for (const genba of open.splice(0)) await genba.close();
}

/** The data file as it is on the volume. */
export const stateText = (engine: Engine): string => readFileSync(join(engine.ctx.data.dir, "state.json"), "utf8");
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the file as it is on disk
export const stateOf = (engine: Engine): any => JSON.parse(stateText(engine));

/** The calls Sensei got with a key since `from`, as `METHOD path`, of one person (null: the server's own key). */
export function callsOf(fake: FakeSensei, person: string | null, from = 0): string[] {
  return fake.calls
    .slice(from)
    .filter((one) => one.person === person)
    .map((one) => one.call);
}

/** Everything a person holds that must never be shown: their keys, their tokens, Genba's registration, and the secrets given. */
export function held(fake: FakeSensei, ...more: string[]): string[] {
  const out = [...more];
  for (const key of fake.world.keys.values()) out.push(key.key);
  for (const grant of fake.oauth.grants.values()) {
    out.push(grant.refresh, grant.before?.refresh ?? "");
    out.push(...grant.access.keys());
  }
  for (const client of fake.oauth.clients.values()) out.push(client.secret ?? "");
  return out.filter((one) => one.length > 0);
}

/** The fake as a `fetch` that refuses the server's own key while `off.on` is true: a key that was revoked on Sensei. */
export function revocable(fake: FakeSensei): { fetch: FetchLike; off: { on: boolean } } {
  const off = { on: false };
  const fetch: FetchLike = async (url, init) => {
    const given = Object.entries(init.headers).find(([name]) => name.toLowerCase() === "authorization")?.[1] ?? "";
    if (off.on && given === `Bearer ${fake.key}`) {
      return { status: 401, body: null, text: async () => JSON.stringify({ error: { code: "invalid_api_key", message: "The key is not known." } }) };
    }
    return fake.fetch(url, init);
  };
  return { fetch, off };
}

/** The level a person has now, as their own page is told. */
export async function levelOf(person: Seated): Promise<string | null> {
  return (await person.api("GET", "/api/session")).json?.server?.viewer?.level ?? null;
}
