/**
 * The answers that are about Genba itself and about where work comes
 * from: the session, the settings, the sources and their issues.
 */
import { relative } from "node:path";
import type {
  AbilitiesResponse,
  LineFileText,
  Page,
  Session,
  SettingsResponse,
  SourceItem,
  SourceItemPreview,
  SourceShape,
  SourcesResponse,
  SourceView,
} from "../shared/api.js";
import type { Context, KnownLine } from "../engine/context.js";
import { floorLine, limitsOf, needsCount, startOf } from "../floor/lines.js";
import { drift } from "../lines/plan.js";
import { notFound, Refusal } from "../refusal.js";
import { describe, WITHOUT } from "../sensei/abilities.js";
import { OFFER_AFTER_LEAST, OFFER_AFTER_MOST, offerRule, STOP_AFTER, STOP_RULE } from "../shared/rules.js";
import type { Source, SourceItem as SenseiItem } from "../sensei/types.js";

function whereOf(address: string): Session["where"] {
  return { kind: "this_machine", address, sentence: "Genba runs on this machine. Only this machine can open it." };
}

export function session(ctx: Context, address: string, token: string): Session {
  const telemetry = ctx.telemetry.state();
  return {
    version: ctx.version,
    demo: ctx.demo,
    where: whereOf(address),
    dir: ctx.dir,
    sign_in: ctx.signIn,
    person: ctx.me?.person ? { name: ctx.me.person.name } : null,
    project: ctx.me?.project ? { name: ctx.me.project.name, team: ctx.me.project.team === true } : null,
    credits_usd: ctx.me?.credits_usd ?? null,
    token,
    telemetry: { on: telemetry.on, sentence: telemetry.sentence },
    needs_you: needsCount(ctx, ctx.lines().map((line) => floorLine(ctx, line))),
  };
}

export function abilities(ctx: Context): AbilitiesResponse {
  return { checked_at: ctx.checked_at, abilities: describe(ctx.have) };
}

function syncOf(ctx: Context, line: KnownLine) {
  return drift(line.record.pushed, line.compiled?.digest ?? null, ctx.lists, line.record.on, line.parent);
}

export function settings(ctx: Context, address: string): SettingsResponse {
  const lines = ctx.lines();
  return {
    where: whereOf(address),
    sign_in: ctx.signIn,
    team: { available: false, sentence: "Genba is for one person on one machine for now. Working as a team comes later." },
    server: { available: false, sentence: "Genba runs on this machine only for now. Running it on a server comes later." },
    limits: lines.filter((line) => line.line || line.record.pushed).map((line) => ({ line: line.id, name: line.name, limits: limitsOf(ctx, line) })),
    line_files: [
      ...lines
        .filter((line) => line.file !== null)
        .map((line) => ({ id: line.id, file: line.file ?? "", name: line.line?.name ?? null, problems: line.problems, sync: syncOf(ctx, line) })),
      // Files in lines/ that are not lines, so a person sees why nothing came of them.
      ...ctx.folder.strays().map((stray) => ({
        id: "",
        file: stray.file,
        name: null,
        problems: [{ line: null, sentence: stray.sentence }],
        sync: { state: "not_pushed" as const, sentence: "Genba does not read this as a line.", pushed_at: null },
      })),
    ],
    data: {
      folder: relative(ctx.dir, ctx.data.path()) || ".",
      sentence: ctx.data.newer
        ? "These notes were written by a newer Genba. This one keeps what it does not know as it is. Update Genba to see all of it."
        : "Genba keeps its own notes here: what it sent to Sensei, the usage events, and the history of each line. No key is kept here.",
      newer: ctx.data.newer,
    },
    rules: {
      stop: { after: STOP_AFTER, sentence: STOP_RULE },
      offer: { after: ctx.data.rules().offer_after, least: OFFER_AFTER_LEAST, most: OFFER_AFTER_MOST, sentence: offerRule(ctx.data.rules().offer_after) },
    },
    telemetry: ctx.telemetry.state(),
  };
}

export function lineFile(ctx: Context, id: string): LineFileText {
  const file = ctx.folder.get(id);
  if (!file) throw notFound("a file for that line");
  return { file: file.file, text: file.text, problems: file.problems };
}

// ---------------------------------------------------------------- sources

const NO_SOURCES = WITHOUT.sources;

function linesOf(ctx: Context, source: Source): SourceView["lines"] {
  return ctx
    .lines()
    .filter((line) => {
      const start = startOf(line);
      const repo = line.line?.repo ?? (start?.kind === "rule" ? start.repo : null);
      return source.kind === "github" && repo?.toLowerCase() === source.where.toLowerCase();
    })
    .map((line) => ({ id: line.id, name: line.name }));
}

const LATER: SourcesResponse["later"] = [
  { kind: "linear", name: "Linear", sentence: "Linear is not a source yet. It comes later." },
  { kind: "jira", name: "Jira", sentence: "Jira is not a source yet. It comes later." },
];

export async function sources(ctx: Context): Promise<SourcesResponse> {
  if (ctx.have.sources === false) return { have: false, sentence: NO_SOURCES, sources: [], later: LATER };
  if (!ctx.client) return { have: false, sentence: ctx.signIn.sentence, sources: [], later: LATER };
  const list = await ctx.client.sources().catch((thrown: unknown) => {
    if ((thrown as { missing?: boolean }).missing) return null;
    throw thrown;
  });
  if (!list) return { have: false, sentence: NO_SOURCES, sources: [], later: LATER };
  ctx.lists.sources = list;
  return {
    have: true,
    sentence: list.length === 0 ? "No repository is connected to Sensei yet. Connect one with the sensei command." : null,
    sources: list.map((source) => ({
      id: source.id,
      kind: source.kind,
      where: source.where,
      url: source.url,
      state: source.state === "lapsed" ? "lapsed" : "connected",
      can: source.can,
      why: source.why,
      lines: linesOf(ctx, source),
    })),
    later: LATER,
  };
}

function mustHaveSources(ctx: Context): void {
  if (ctx.have.sources === false) throw new Refusal("no_sources", NO_SOURCES, 409);
}

const SOURCE_ID = /^[\w.:-]{1,80}$/;

function mustSourceId(id: string): string {
  if (!SOURCE_ID.test(id)) throw notFound("a source of that id");
  return id;
}

function itemOf(ctx: Context, item: Pick<SenseiItem, keyof SenseiItem>): SourceItem {
  return {
    number: item.number,
    title: item.title,
    url: item.url,
    labels: item.labels ?? [],
    assignees: item.assignees ?? [],
    author: item.author,
    may_start: item.author_may_ask !== false,
    why_not: item.author_may_ask === false ? (item.why_not ?? "Its author cannot push to the repository, so Sensei would not start on it.") : null,
    comments: item.comments,
    created_at: item.created_at,
    updated_at: item.updated_at,
    // Only an item Genba holds is named: a run of something else is not Genba's to show.
    item_id: item.run_id && ctx.store.get(item.run_id) ? item.run_id : null,
  };
}

export async function sourceShape(ctx: Context, id: string): Promise<SourceShape> {
  mustHaveSources(ctx);
  const shape = await ctx.must().sourceShape(mustSourceId(id));
  return {
    labels: (shape.labels ?? []).map((label) => ({ name: label.name, color: label.color ?? null })),
    columns: shape.columns ?? [],
    assignees: shape.assignees ?? [],
  };
}

export interface SourceItemsQuery {
  label?: string;
  assignee?: string;
  q?: string;
  limit: number;
  cursor?: string;
}

/**
 * A source's issues, one page of Sensei's at a time. Sensei cannot search,
 * so `q` narrows only the page that was read, and `total` counts that page.
 */
export async function sourceItems(ctx: Context, id: string, query: SourceItemsQuery): Promise<Page<SourceItem>> {
  mustHaveSources(ctx);
  const page = await ctx.must().sourceItems(mustSourceId(id), { label: query.label, assignee: query.assignee, limit: query.limit, cursor: query.cursor });
  const q = query.q?.toLowerCase();
  const items = page.items.map((item) => itemOf(ctx, item)).filter((item) => !q || item.title.toLowerCase().includes(q) || String(item.number) === q.replace(/^#/, ""));
  return { items, next: page.next ?? null, total: items.length };
}

export async function sourceItem(ctx: Context, id: string, number: number): Promise<SourceItemPreview> {
  mustHaveSources(ctx);
  const item = await ctx.must().sourceItem(mustSourceId(id), number);
  return {
    ...itemOf(ctx, item),
    body: item.body ?? "",
    comments_text: (item.comments_that_count ?? []).map((comment) => ({ author: comment.author ?? null, body: comment.body ?? "" })),
  };
}
