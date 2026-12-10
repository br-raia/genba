/**
 * Home: what needs you, what is being worked on, and what was done lately.
 * Built on demand from the store. Nothing here calls Sensei.
 */
import type { HomeDid, HomeResponse } from "../shared/api.js";
import type { Context } from "../engine/context.js";
import { tryOf } from "./items.js";
import { elsewhere, pausedOf, sourceOf } from "./lines.js";
import { needsYou } from "./pages.js";
import { mayAnswer } from "./people.js";
import { path, workOf } from "./path.js";
import { cut, pullRequestView } from "./read.js";
import { brief, isLive, type Item } from "./store.js";

/** How many rows each part of Home shows. */
const NEEDS = 3;
const WORKING = 6;
const DID = 8;

/** One thing that ended, as a row: what came of it in a few words, and why when it did not get through. */
export function didOf(ctx: Context, item: Item): HomeDid {
  const line = ctx.line(item.line);
  const at = line?.stations.find((one) => one.id === item.station)?.name ?? "a step";
  const base = { item: brief(item), line_name: line?.name ?? item.line, try_id: tryOf(ctx, item)?.id ?? null, at: item.finished_at, why: null, pull: null };
  if (item.state === "out") {
    if (item.try) return { ...base, result: "done", words: "A try: it worked. Nothing was opened." };
    const pull = pullRequestView(item.pr_url, ctx.have.pull_request_fate === true ? (item.pull ?? undefined) : undefined, item.outcome);
    if (!pull) return { ...base, result: "done", words: "Got through every step" };
    return { ...base, result: "pull_request", words: `Opened pull request${pull.number !== null ? ` #${pull.number}` : ""}`, pull: { number: pull.number, url: pull.url, word: pull.word, fate: pull.fate } };
  }
  const tried = item.try ? "A try: " : "";
  if (item.state === "sent_back") {
    return { ...base, result: "stopped", words: item.rejected ? "A person said no to the change" : `${tried}${tried ? "stopped" : "Stopped"} at ${at}`, why: item.rejected ? null : cut(item.why, 160) };
  }
  if (item.state === "cancelled") return { ...base, result: "cancelled", words: `${tried}${tried ? "cancelled" : "Cancelled"}` };
  return { ...base, result: "failed", words: `${tried}${tried ? "failed" : "Failed"} at ${at}`, why: cut(item.failed?.reason ?? item.why, 160) };
}

export function home(ctx: Context): HomeResponse {
  const lines = ctx.lines();
  const needs = needsYou(ctx, NEEDS, 0);
  // What waits for someone else is not yours to do: Home lists what is.
  const mine = needs.items.slice(0, Math.min(NEEDS, needs.for_you));
  const live = ctx.store
    .allLive()
    .filter((item) => item.state !== "needs_person")
    .sort((a, b) => Number(b.state === "working") - Number(a.state === "working") || a.started_at.localeCompare(b.started_at));
  const ended = ctx.store
    .all()
    .filter((item) => !isLive(item) && item.finished_at !== null)
    .sort((a, b) => (b.finished_at ?? "").localeCompare(a.finished_at ?? ""))
    .slice(0, DID);
  const on = lines.filter((line) => line.record.pushed !== null && line.record.on);
  const only = on.length === 1 ? on[0] : null;
  const source = only ? sourceOf(ctx, only) : null;
  // A line that is on and paused starts nothing: Home says that, and not what would start it.
  const allPaused = on.length > 0 && on.every((line) => pausedOf(ctx, line) !== null);
  // Someone who may only see is not told they can give a line an issue.
  const give = mayAnswer(ctx);
  const starts =
    lines.length === 0
      ? "There is no line yet."
      : on.length === 0
        ? // A line Sensei has from another Genba may be on there: only what is run from here is said to be off.
          lines.some((line) => elsewhere(ctx, line))
          ? "No line is run from here, so nothing starts from here."
          : "No line is on, so nothing starts."
        : allPaused
          ? only
            ? `${only.name} is paused, so it starts nothing.`
            : "Every line that is on is paused, so nothing starts."
          : only && source?.kind === "github" && source.label
          ? `${only.name} starts when an issue gets the label ${source.label}${give ? ", or when you give it one" : ""}.`
          : only && source?.kind === "schedule"
            ? `${only.name} starts ${source.text.charAt(0).toLowerCase()}${source.text.slice(1)}.`
            : only
              ? give
                ? `${only.name} starts when you give it an issue.`
                : `${only.name} starts when it is given an issue.`
              : "A line starts when one of its issues comes in.";
  return {
    ...path(ctx),
    lines: lines.length,
    needs: {
      for_you: needs.for_you,
      for_others: needs.for_others,
      items: mine,
      // Someone who may only see is asked nothing, and is told so instead of being told to wait for a question.
      idle: !mayAnswer(ctx) ? "You can see what the lines do. Nothing is asked of you." : on.length === 0 ? "Sensei asks here when a line is on and a change is ready." : "Sensei asks here when a change is ready and it needs your answer.",
    },
    working: { items: live.slice(0, WORKING).map((item) => workOf(ctx, item)), more: Math.max(0, live.length - WORKING), idle: `Nothing is being worked on. ${starts}` },
    did: { items: ended.map((item) => didOf(ctx, item)), idle: "Nothing has ended yet. Pull requests, stopped issues and tries are listed here." },
  };
}
