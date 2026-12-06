/**
 * Work: everything that ran, across lines, newest first. One row for each
 * issue a line worked on, for real or in a try, and a try says it is one.
 * The list is read a page at a time, so it holds at thousands of rows, and
 * what it is filtered by is in the address.
 */
import { useEffect, useState } from "react";
import type { WorkResponse, WorkRow } from "../../shared/api.js";
import { withQuery } from "../api.js";
import { Link, useApp, useMay, useRead } from "../ctx.js";
import { C, CrateSvg } from "../draw.js";
import { since, type Tone } from "../lib/format.js";
import { href, to, type Route, type WorkEnded } from "../lib/route.js";
import { ENDED_CHOICES, whenWords, withoutTry, workSub, workTone } from "../lib/work.js";
import { Chips, Loading, PageProblem, Pager, ProblemLine, Unable } from "../ui.js";
import { Head } from "./parts.js";
import { useSaysNext } from "./path.js";

type WorkRoute = Extract<Route, { page: "work" }>;

/** How many rows a page of Work holds. */
export const WORK_PAGE = 50;

const FATE_TONE: Record<NonNullable<WorkRow["pull"]>["fate"], Tone> = { open: "work", checks_failing: "ask", merged: "done", closed: "bad", missing: "idle", not_known: "idle" };

function Rows({ rows }: { rows: WorkRow[] }) {
  const { now } = useApp();
  return (
    <ul className="hrows did wrows" data-work-rows>
      {rows.map((row) => {
        const going = row.ended === "going";
        return (
          <li key={row.item.id} data-work={row.result} data-try={row.item.try ? "yes" : undefined}>
            <CrateSvg c={C[workTone(row)]} />
            <Link className="hmain" to={to.item(row.item.id)}>
              <b>{row.item.ref}</b>
              <span className="cutline">{row.item.title}</span>
            </Link>
            <span className="hsaid">
              {row.item.try && <span className="pill idle">A try</span>}
              <span className="cutline" title={row.why ?? undefined}>
                <b>{row.item.try ? withoutTry(row.words) : row.words}</b>
                {row.why ? `: ${row.why}` : ""}
              </span>
              {row.pull && (
                <>
                  <span className={`pill ${FATE_TONE[row.pull.fate]}`}>{row.pull.word}</span>
                  <a className="lnk" href={row.pull.url} target="_blank" rel="noreferrer">
                    On GitHub
                  </a>
                </>
              )}
              {row.try_id && (
                <Link className="lnk" to={to.try(row.try_id)}>
                  Its try
                </Link>
              )}
            </span>
            <Link className="mute cutline wline" to={to.line(row.item.line)}>
              {row.line_name}
            </Link>
            <span className="mute hn">{whenWords(since(row.at, now), going)}</span>
          </li>
        );
      })}
    </ul>
  );
}

export function WorkPage({ route }: { route: WorkRoute }) {
  const { go } = useApp();
  const may = useMay();
  const [typed, setTyped] = useState(route.q);
  const [cursors, setCursors] = useState<string[]>([]);
  useEffect(() => setTyped(route.q), [route.q]);
  // What is typed becomes the search a moment after the last key.
  useEffect(() => {
    if (typed.trim() === route.q) return;
    const timer = window.setTimeout(() => go(href({ ...route, q: typed.trim() }), { replace: true }), 250);
    return () => window.clearTimeout(timer);
  }, [typed, route, go]);
  // A new filter starts at its first page.
  useEffect(() => setCursors([]), [route.line, route.ended, route.q, route.tries]);

  const work = useRead<WorkResponse>(
    withQuery("/api/work", { limit: WORK_PAGE, line: route.line, ended: route.ended, q: route.q, tries: route.tries ? "true" : null, cursor: cursors[cursors.length - 1] }),
    ["floor", "needs_you"],
  );
  const found = work.data;
  // With no line the page's own button is the next step, so the strip under the top bar stays away.
  useSaysNext(Boolean(found && found.lines.length === 0 && may.writes));
  if (!found) return work.problem ? <PageProblem problem={work.problem} retry={work.reload} /> : <Loading what="Reading what ran" />;

  // With nothing at all there is nothing to filter: the page says why it is empty, whatever the address asked for.
  const filtered = Boolean(route.line || route.ended || route.q || route.tries) && found.everything > 0;
  const set = (change: Partial<WorkRoute>): void => go(href({ ...route, ...change }), { replace: true });
  const noLine = found.lines.length === 0;

  return (
    <div className="workp" data-page="work">
      <Head title="Work" sub={workSub(found.total, found.everything, filtered)} />
      {found.everything > 0 && (
        <div className="list-tools wtools">
          <Chips<"all" | WorkEnded> label="Show work by how it ended" choices={ENDED_CHOICES} on={route.ended ?? "all"} pick={(id) => set({ ended: id === "all" ? null : id })} />
          <button type="button" className={`chipp${route.tries ? " on" : ""}`} aria-pressed={route.tries} data-do="only-tries" onClick={() => set({ tries: !route.tries })}>
            Only tries
          </button>
          {found.lines.length > 1 && (
            <select aria-label="Show the work of one line" value={route.line ?? ""} onChange={(event) => set({ line: event.target.value || null })}>
              <option value="">All lines</option>
              {found.lines.map((line) => (
                <option key={line.id} value={line.id}>
                  {line.name}
                </option>
              ))}
            </select>
          )}
          <input className="find" type="search" placeholder="A number or a word of a title" aria-label="Find work by the number of an issue or a word of its title" value={typed} onChange={(event) => setTyped(event.target.value)} />
        </div>
      )}
      <ProblemLine problem={work.problem} retry={work.reload} />
      {found.empty ? (
        <div className="card empty" data-empty={filtered ? "filtered" : noLine ? "no-line" : "nothing-ran"}>
          <p className="qq">{found.empty}</p>
          {filtered ? (
            <div className="row-btns">
              <Link className="btn" to={to.work()} data-do="show-all">
                Show everything
              </Link>
            </div>
          ) : noLine ? (
            may.writes ? (
              <div className="row-btns">
                <Link className="btn primary" to={to.newLine()} data-do="next">
                  Set up a line
                </Link>
              </div>
            ) : (
              <Unable needs="change" text />
            )
          ) : (
            <div className="row-btns">
              <Link className="btn" to={to.lines()}>
                Open the lines
              </Link>
            </div>
          )}
        </div>
      ) : (
        <>
          <Rows rows={found.items} />
          <Pager
            from={cursors.length * WORK_PAGE}
            shown={found.items.length}
            total={found.total}
            unit={found.total === 1 ? "issue" : "issues"}
            back={cursors.length > 0 ? () => setCursors(cursors.slice(0, -1)) : null}
            next={found.next ? () => setCursors([...cursors, found.next as string]) : null}
          />
        </>
      )}
    </div>
  );
}
