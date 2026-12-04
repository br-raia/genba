/**
 * The account's people, as Genba keeps them: who can be asked about a
 * waiting item, who "you" are, and who an item waits for. The list is
 * bounded (Sensei answers 200 at most), names are cut short, and there is
 * never an address in it, because Sensei sends none.
 *
 * It is read when the dialog opens, by the commands, and by the watcher at
 * most once a minute. Nothing here is written to disk.
 */
import type { Context } from "../engine/context.js";
import type { People } from "../sensei/types.js";
import type { WaitsFor } from "../shared/api.js";
import { toProblem } from "../sensei/errors.js";
import { cut } from "./read.js";
import type { Item } from "./store.js";

export interface KeptPerson {
  id: string;
  name: string | null;
  /** True when this person can answer an item, so they can be asked. */
  can_answer: boolean;
  you: boolean;
}

export interface KeptPeople {
  all: KeptPerson[];
  /** True when the account has more people than Sensei lists. */
  truncated: boolean;
  /** When they were read, on this machine's clock. Only used to wait a minute between readings. */
  read_ms: number;
}

/** The most people kept. Sensei lists no more. */
export const MOST_PEOPLE = 200;
/** The watcher reads the people again after this long, never sooner. */
export const PEOPLE_EVERY_MS = 60_000;

/** What a person with no name is called, and a person the list does not hold. */
export const NO_NAME = "a person with no name";
export const NOT_LISTED = "someone else";

export function keepPeople(ctx: Context, people: People): KeptPeople {
  const all = (Array.isArray(people?.data) ? people.data : []).slice(0, MOST_PEOPLE).flatMap((one): KeptPerson[] => {
    if (typeof one?.id !== "string") return [];
    return [{ id: one.id.slice(0, 64), name: cut(one.name, 120), can_answer: one.can?.change === true, you: one.you === true }];
  });
  ctx.people = { all, truncated: people?.truncated === true, read_ms: ctx.now().getTime() };
  return ctx.people;
}

/** True when the people were never read, or were read a minute ago or more. A clock put back counts as due. */
export function peopleDue(ctx: Context): boolean {
  const kept = ctx.people;
  if (!kept) return true;
  const passed = ctx.now().getTime() - kept.read_ms;
  return passed >= PEOPLE_EVERY_MS || passed < 0;
}

/**
 * Reads the people from Sensei and keeps them. On a Sensei without the
 * route it notes that, keeps nothing and answers null: nothing is thrown.
 */
export async function readPeople(ctx: Context): Promise<KeptPeople | null> {
  try {
    return keepPeople(ctx, await ctx.must().people());
  } catch (thrown) {
    const problem = toProblem(thrown, "");
    if (!problem.missing) throw problem;
    ctx.have.ask_someone = false;
    ctx.people = null;
    ctx.hub.changed("abilities", "floor", "needs_you");
    return null;
  }
}

/** The id of the person who made the key, when Sensei says who that is. */
export function youAre(ctx: Context): string | null {
  return ctx.people?.all.find((one) => one.you)?.id ?? ctx.me?.person?.id ?? null;
}

/** The most names kept of people the list does not hold. */
export const MOST_NAMED = 50;

/**
 * Keeps the name Sensei gave for a person who was asked from here, so an
 * account with more people than Sensei lists still reads who was asked.
 * The oldest goes when there are more than fifty.
 */
export function learnName(ctx: Context, id: string, name: string | null): void {
  ctx.named.delete(id);
  ctx.named.set(id, cut(name, 120));
  while (ctx.named.size > MOST_NAMED) ctx.named.delete(ctx.named.keys().next().value as string);
}

/** A person as the pages name them. Never an id, never an address. */
export function nameOf(ctx: Context, id: string): string {
  const person = ctx.people?.all.find((one) => one.id === id);
  if (person) return person.name ?? NO_NAME;
  if (ctx.named.has(id)) return ctx.named.get(id) ?? NO_NAME;
  return NOT_LISTED;
}

/** Who an item waits for, as Genba holds it. The person's id stays on this side: it is never put in a usage event. */
export interface Waits {
  /**
   * True when it counts as yours: it waits for the person who made the
   * key, or Genba cannot tell that it does not. That is so on a Sensei
   * without the routes, when Sensei does not say who you are, and when
   * Sensei names nobody: then everything counts as it did before.
   */
  you: boolean;
  /** The word for who it waits for when that is not "you": a name, "a person with no name", or "someone else". */
  name: string | null;
  /** When the question was handed to them. Null: nobody handed it on. */
  asked_at: string | null;
  /** How often this wait was handed on. */
  handed: number;
  person: string | null;
}

const YOURS: Waits = { you: true, name: null, asked_at: null, handed: 0, person: null };

/**
 * Who a waiting item waits for: the person Sensei's events name, when the
 * events were read since the item last changed.
 */
export function waitsFor(ctx: Context, item: Item): Waits {
  if (ctx.have.ask_someone !== true || item.state !== "needs_person") return YOURS;
  const read = item.detail_print === item.fingerprint ? item.detail?.waits_for : null;
  if (!read) return YOURS;
  const me = youAre(ctx);
  const view: Waits = { ...YOURS, asked_at: read.asked_at, handed: read.handed, person: read.person };
  if (!read.person || read.person === me) return view;
  // Sensei does not say who you are, and nobody handed the question on: it reads as it did before.
  if (!me && read.asked_at === null) return view;
  return { ...view, you: !me, name: nameOf(ctx, read.person) };
}

/** The same for a page: who to name, and the words for a question that was handed on. */
export function waitsView(ctx: Context, item: Item): WaitsFor {
  const who = waitsFor(ctx, item);
  return {
    you: who.you,
    name: who.name,
    asked_at: who.asked_at,
    sentence: who.asked_at === null ? null : who.name ? `${capital(who.name)} was asked` : "You were asked",
  };
}

/** The same with a capital, to start a sentence: "Dara Okafor", "A person with no name", "Someone else". */
export function capital(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** For a sentence: "you", or the name. */
export function whoWord(who: { name: string | null }): string {
  return who.name ?? "you";
}
