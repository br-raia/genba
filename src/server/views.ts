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
import { limitsOf, needsYouCount, startOf } from "../floor/lines.js";
import { drift } from "../lines/plan.js";
import { baseOf } from "../lines/compile.js";
import { notFound, Refusal } from "../refusal.js";
import { describe, WITHOUT } from "../sensei/abilities.js";
import { OFFER_AFTER_LEAST, OFFER_AFTER_MOST, offerRule, STOP_AFTER, STOP_RULE } from "../shared/rules.js";
import type { Source, SourceItem as SenseiItem } from "../sensei/types.js";
import { MOST_PEOPLE, NO_NAME } from "../floor/people.js";
import { askProblems, asksOf, asksView } from "../team/asks.js";
import type { Seat, Team } from "../team/team.js";
import { levelHere, levelOnSensei, mayDo, type PersonLevel, type TeamPersonView, type TeamResponse, type Viewer } from "../shared/team.js";

function whereOf(ctx: Context, address: string): Session["where"] {
  if (ctx.team) return { kind: "server", address, sentence: "Genba runs on a server. Everyone signs in with Sensei." };
  return { kind: "this_machine", address, sentence: "Genba runs on this machine. Only this machine can open it." };
}

/** Who looks at the page, as a page may know them: never a session, never a token. */
function viewerOf(seat: Seat): Viewer {
  return { id: seat.id, name: seat.name, role: seat.role, level: seat.level, lowered: seat.lowered };
}

/** What the sign-in page of a server says to someone who is not signed in. */
export interface Nobody {
  /** Why the last sign-in was refused, or why the one before ended. Null: nothing to say. */
  problem: string | null;
  /** Set when this Sensei has sign-in turned off: the sentence for it. It is nobody's mistake, and is not said as one. */
  off: string | null;
}

export function session(ctx: Context, address: string, token: string, seat: Seat | null = null, nobody: Nobody = { problem: null, off: null }): Session {
  if (ctx.team && !seat) {
    // Nobody is signed in: the answer says so and nothing else. Not the project, not the version, not a count.
    return {
      version: "",
      demo: ctx.demo,
      where: { kind: "server", address, sentence: "" },
      dir: "",
      sign_in: { state: ctx.demo ? "demo" : "ok", sentence: "", key_from: null, sensei_url: "" },
      person: null,
      project: null,
      credits_usd: null,
      token: "",
      telemetry: { on: false, sentence: "" },
      needs_you: 0,
      server: { viewer: null, problem: nobody.problem, sign_in_off: nobody.off, lines_kept_in: null, cannot: { answer: "", change: "" } },
    };
  }
  const telemetry = ctx.telemetry.state();
  return {
    version: ctx.version,
    demo: ctx.demo,
    where: whereOf(ctx, address),
    // On a server the folder is the server's own, and is not a page's to know.
    dir: ctx.team ? "" : ctx.dir,
    sign_in: ctx.signIn,
    person: seat ? { name: seat.name } : ctx.me?.person ? { name: ctx.me.person.name } : null,
    project: ctx.me?.project ? { name: ctx.me.project.name, team: ctx.me.project.team === true } : null,
    credits_usd: ctx.me?.credits_usd ?? null,
    token: seat ? seat.token : token,
    telemetry: { on: telemetry.on, sentence: telemetry.sentence },
    needs_you: needsYouCount(ctx),
    ...(seat && ctx.team
      ? {
          server: {
            viewer: viewerOf(seat),
            problem: null,
            sign_in_off: null,
            lines_kept_in: ctx.repo?.shown ?? null,
            cannot: {
              answer: mayDo(seat.level, "answer") ? "" : ctx.team.cannot(seat, "answer"),
              change: mayDo(seat.level, "change") ? "" : ctx.team.cannot(seat, "change"),
            },
          },
        }
      : {}),
  };
}

// ---------------------------------------------------------------- the team

const RANK: Record<PersonLevel, number> = { change: 0, answer: 1, see: 2 };

/** The Team and server page: who may do what, who is asked, and the server's own state. */
export function teamView(ctx: Context, team: Team, seat: Seat | null): TeamResponse {
  const kept = ctx.data.team();
  const now = ctx.now().getTime();
  const seated = new Set(Object.values(kept.sessions).filter((one) => Date.parse(one.until) > now).map((one) => one.person));
  const asks = asksView(ctx);
  const askedBy = new Map<string, string[]>();
  for (const line of asks) {
    for (const ask of line.asks) {
      if (ask.person && !askedBy.get(ask.person)?.includes(line.name)) askedBy.set(ask.person, [...(askedBy.get(ask.person) ?? []), line.name]);
    }
  }
  const admin = seat?.level === "change";
  const people = new Map<string, TeamPersonView>();
  const add = (id: string, name: string | null, role: string | null, onSensei: PersonLevel, signed: TeamPersonView["signed"]): void => {
    const lowered = kept.lowered[id] !== undefined && onSensei === "answer";
    const label = name ?? NO_NAME;
    people.set(id, {
      id,
      label,
      role,
      level: levelHere(onSensei, lowered),
      on_sensei: onSensei,
      lowered,
      you: seat?.id === id,
      signed,
      can_lower: admin && onSensei === "answer",
      why_not: !admin
        ? null
        : onSensei === "change"
          ? "An admin on Sensei is not lowered here. Change the role on Sensei instead."
          : onSensei === "see"
            ? "This person can only see already."
            : null,
      asked_by: askedBy.get(id) ?? [],
    });
  };
  for (const one of Object.values(kept.people)) {
    const here = one.kept !== null && seated.has(one.id);
    // Someone signed in is read with their own key. Anyone else is as Sensei lists them now, which is the newer.
    const onSensei = here ? levelOnSensei(one.can) : (team.onSensei(one.id) ?? levelOnSensei(one.can));
    // Sensei lets only an admin or a developer sign a program in: a role that answers nothing cannot sign in here.
    // One who signed in before their role changed stays, seeing only, until their key cannot be made new.
    add(one.id, one.name, one.role, onSensei, here ? (onSensei === "see" ? "before" : "in") : onSensei === "see" ? "cannot" : "again");
  }
  // The project's other people, as Sensei lists them: what each could do here once they sign in.
  for (const one of ctx.people?.all ?? []) {
    if (people.has(one.id)) continue;
    const onSensei: PersonLevel = one.admin ? "change" : one.can_answer ? "answer" : "see";
    add(one.id, one.name, null, onSensei, onSensei === "see" ? "cannot" : "never");
  }
  const all = [...people.values()].sort(
    (one, other) => Number(other.you) - Number(one.you) || RANK[one.level] - RANK[other.level] || one.label.localeCompare(other.label) || one.id.localeCompare(other.id),
  );
  const counts = { see: 0, answer: 0, change: 0, signed_in: 0 };
  for (const one of all) {
    counts[one.level] += 1;
    if (one.signed === "in" || one.signed === "before") counts.signed_in += 1;
  }
  const repo = ctx.repo;
  return {
    people: all.slice(0, MOST_PEOPLE),
    total: all.length,
    counts,
    asks,
    server: {
      address: team.config.url,
      version: ctx.version,
      sensei: ctx.signIn.sensei_url,
      project: ctx.me?.project?.name ?? null,
      key: { ok: ctx.signIn.state === "ok" || ctx.signIn.state === "demo", sentence: ctx.signIn.sentence },
      lines: {
        kept: repo ? "git" : "folder",
        where: repo ? repo.shown : "lines",
        branch: repo?.branch ?? null,
        read_at: repo ? repo.read_at : null,
        problem: repo?.problem ?? null,
        count: ctx.folder.all().length,
      },
      behind_proxy: team.config.behindProxy,
      notice: team.notice,
    },
  };
}

export function abilities(ctx: Context): AbilitiesResponse {
  return { checked_at: ctx.checked_at, abilities: describe(ctx.have) };
}

function syncOf(ctx: Context, line: KnownLine) {
  return drift(line.record.pushed, line.compiled?.digest ?? null, ctx.lists, line.record.on, line.parent, line.compiled ? baseOf(line.compiled) : null);
}

export function settings(ctx: Context, address: string): SettingsResponse {
  const lines = ctx.lines();
  const repo = ctx.repo;
  return {
    where: whereOf(ctx, address),
    sign_in: ctx.signIn,
    team: ctx.team
      ? { available: true, sentence: "Everyone signs in with Sensei. What each may do follows their role there." }
      : { available: false, sentence: "Genba is for one person on one machine here. Start it with genba serve to work as a team." },
    server: ctx.team
      ? { available: true, sentence: "Genba runs on a server. Lines run as the project, and an answer is sent as the person who answered." }
      : { available: false, sentence: "Genba runs on this machine only here. docs/server.md says how to run it on a server." },
    ...(repo
      ? { lines_kept_in: { where: repo.shown, sentence: `The lines are kept in ${repo.shown}. Change one with a pull request there.`, read_at: repo.read_at, problem: repo.problem } }
      : {}),
    limits: lines.filter((line) => line.line || line.record.pushed).map((line) => ({ line: line.id, name: line.name, limits: limitsOf(ctx, line) })),
    line_files: [
      ...lines
        .filter((line) => line.file !== null)
        // On a server, a name in `asks` that Sensei does not have is a problem of the file too. It stops nothing.
        .map((line) => ({ id: line.id, file: line.file ?? "", name: line.line?.name ?? null, problems: [...line.problems, ...(ctx.team ? askProblems(ctx, line) : [])], sync: syncOf(ctx, line) })),
      // Files in lines/ that are not lines, so a person sees why nothing came of them.
      ...[...ctx.folder.strays(), ...(repo?.skipped ?? [])].map((stray) => ({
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
  const line = ctx.line(id);
  const asks = line ? askProblems(ctx, line) : [];
  const named = line ? asksOf(ctx, line) : [];
  return {
    file: file.file,
    text: file.text,
    // On a server, a name Sensei does not have is shown at its line of the file. On one machine `asks` only says it does nothing there.
    problems: ctx.team ? [...file.problems, ...asks] : file.problems,
    ...(!ctx.team && asks.length > 0 ? { notes: asks } : {}),
    ...(ctx.repo ? { kept_in: `This line is kept in ${ctx.repo.shown}. Change it with a pull request there.` } : {}),
    ...(line && named.length > 0
      ? {
          asks: named.map((ask) => ({
            station: ask.station === null ? null : (line.stations.find((one) => one.id === ask.station)?.name ?? ask.station),
            who: ask.label ?? ask.name,
            found: ask.person !== null,
          })),
        }
      : {}),
  };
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
  if (!SOURCE_ID.test(id)) throw notFound("a repository of that id");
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
  // What already starts from a label here, as far as the last round read it. A line that is not made yet cannot take one of these.
  const where = ctx.lists.sources?.find((source) => source.id === id)?.where.toLowerCase();
  const starts = (ctx.lists.rules ?? [])
    .filter((rule) => where !== undefined && rule.source?.kind === "github" && rule.source.where.toLowerCase() === where && typeof rule.when?.label === "string")
    .map((rule) => ({ label: rule.when.label, by: rule.name ?? "Another line" }));
  return {
    labels: (shape.labels ?? []).map((label) => ({ name: label.name, color: label.color ?? null })),
    starts,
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
