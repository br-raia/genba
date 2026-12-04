/**
 * What the tests of asking someone else share: a line with an item that
 * waits at Review, a few more people on the account, and ways to look at
 * what the fake Sensei was asked and what it wrote down.
 */
import { FAKE_KEY, type FakeSensei } from "../src/fake/sensei.js";
import type { RunEvent } from "../src/sensei/types.js";
import { fakeWith } from "./help.js";
import { ready, send, type ReadyOptions, type Stage } from "./stage3.js";

export interface Said {
  status: number;
  code: string | null;
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any -- a test reads whatever came back
}

/** One call to the fake, as it would come over the wire. */
export function call(fake: FakeSensei, method: string, path: string, body?: unknown, key: string | null = FAKE_KEY): Said {
  const answer = fake.handle({ method, path, query: new URLSearchParams(), headers: key ? { authorization: `Bearer ${key}` } : {}, body });
  const said = answer.body as { error?: { code?: string } } | undefined;
  return { status: answer.status, code: said?.error?.code ?? null, body: answer.body };
}

export const UNKNOWN = "99999999-0000-4000-8000-000000000000";

export interface Waiting extends Stage {
  /** The item that waits, and the station run of it that holds the wait. */
  item: string;
  step: string;
  dara: string;
  sam: string;
  /** A person whose role cannot answer. */
  kofi: string;
  /** A person who was removed. */
  gone: string;
}

/** The made-up people every test of asking starts with, beside Ana Lima who made the key. */
export function crew(fake: FakeSensei): Pick<Waiting, "dara" | "sam" | "kofi" | "gone"> {
  return {
    dara: fake.person({ name: "Dara Okafor" }).id,
    sam: fake.person({ name: "Sam Reed", role: "admin" }).id,
    kofi: fake.person({ name: "Kofi Mensah", role: "user" }).id,
    gone: fake.person({ name: "Lena Brandt", removed: true }).id,
  };
}

/** The station run of an item that waits now. */
export function stepOf(fake: FakeSensei, item: string): string {
  return Object.values(fake.world.runs.get(item)?.children ?? {}).find((id) => fake.world.runs.get(id)?.run.status === "waiting") as string;
}

/** A Genba with a line, one item that waits at Review, and a few more people on the account. */
export async function waiting(options: ReadyOptions & { people?: (fake: FakeSensei) => void } = {}): Promise<Waiting> {
  const fake = options.use ?? fakeWith(options.fake ?? {}, options.issues ?? 40);
  // The people are there before Genba connects, as on an account that has them.
  const people = crew(fake);
  options.people?.(fake);
  const stage = await ready({ ...options, use: fake });
  const item = (await send(stage, 1)).id;
  return { ...stage, item, step: stepOf(fake, item), ...people };
}

export const asked = (fake: FakeSensei, run: string): RunEvent[] => (fake.world.events.get(run) ?? []).filter((event) => event.kind === "asked");
export const ask = (fake: FakeSensei, run: string, body?: unknown): Said => call(fake, "POST", `/v1/runs/${run}/ask`, body);

/** The calls Sensei got since `from` that match. */
export const calls = (fake: FakeSensei, from: number, what: RegExp): string[] => fake.seen.slice(from).filter((one) => what.test(one));
