/**
 * Repositories, a part of Settings: the repositories work comes from, what
 * waits in each, which lines start from it, and what it cannot do with the
 * reason. A repository is connected on Sensei, and the page says so.
 */
import { useEffect, useState } from "react";
import type { Page, SourceItem, SourceShape, SourcesResponse, SourceView } from "../../shared/api.js";
import { withQuery } from "../api.js";
import { Link, useApp, useLacks, useMay, useRead } from "../ctx.js";
import { C, Glyph, MarkSvg } from "../draw.js";
import { moment } from "../lib/format.js";
import { to, type Route } from "../lib/route.js";
import { Lacks, Loading, PageProblem, Pager, ProblemLine } from "../ui.js";
import { SettingsHead } from "./Settings.js";

type SourcesRoute = Extract<Route, { page: "sources" }>;

const enc = encodeURIComponent;
const PAGE = 25;

/** What a source can and cannot do, each with a word. */
function Can({ source }: { source: SourceView }) {
  const rows: { ok: boolean; yes: string; no: string }[] = [
    { ok: source.can.read, yes: "Sensei can read its issues.", no: "Sensei cannot read its issues." },
    { ok: source.can.start, yes: "A line can start from it.", no: "A line cannot start from it." },
    { ok: source.can.write_back, yes: "A line can open pull requests in it.", no: "A line cannot open pull requests in it." },
  ];
  return (
    <ul className="cant">
      {rows.map((row) => (
        <li key={row.yes}>
          <Glyph name={row.ok ? "check" : "x"} s={14} c={row.ok ? C.done : C.bad} w={2.4} />
          <span>{row.ok ? row.yes : row.no}</span>
        </li>
      ))}
      {source.why && (
        <li>
          <Glyph name="warn" s={14} c={C.ask} />
          <span>{source.why}</span>
        </li>
      )}
    </ul>
  );
}

/** What waits in a source: a page of Sensei's at a time, with the filters Sensei has. */
function Waiting({ source }: { source: SourceView }) {
  const { now } = useApp();
  const shape = useRead<SourceShape>(`/api/sources/${enc(source.id)}/shape`, ["sources"]);
  const [label, setLabel] = useState("");
  const [assignee, setAssignee] = useState("");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(typed.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [typed]);
  useEffect(() => setCursors([]), [label, assignee, q]);
  const issues = useRead<Page<SourceItem>>(withQuery(`/api/sources/${enc(source.id)}/items`, { limit: PAGE, label, assignee, q, cursor: cursors[cursors.length - 1] }), ["sources", "floor"]);

  return (
    <div className="list" data-list="issues">
      <div className="list-tools">
        <b>What waits in {source.where}</b>
        <span className="grow" />
        <label>
          <span className="sr">Only with this label</span>
          <select value={label} onChange={(event) => setLabel(event.target.value)}>
            <option value="">Any label</option>
            {(shape.data?.labels ?? []).map((one) => (
              <option key={one.name} value={one.name}>
                {one.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr">Only given to this person</span>
          <select value={assignee} onChange={(event) => setAssignee(event.target.value)}>
            <option value="">Anyone</option>
            {(shape.data?.assignees ?? []).map((one) => (
              <option key={one} value={one}>
                {one}
              </option>
            ))}
          </select>
        </label>
        <input className="find" type="search" value={typed} placeholder="Find on this page" aria-label="Find an issue on this page by a word of its title or its number" onChange={(event) => setTyped(event.target.value)} />
      </div>
      <ProblemLine problem={issues.problem} retry={issues.reload} />
      {!issues.data && issues.loading && <Loading what="Reading the issues" />}
      {issues.data && issues.data.items.length === 0 && (
        <p className="nothing" style={{ padding: 18 }}>
          {q || label || assignee ? "No issue on this page fits that." : "No open issue waits there."}
        </p>
      )}
      <ul className="rows">
        {(issues.data?.items ?? []).map((item) => (
          <li key={item.number} style={{ gridTemplateColumns: "56px minmax(0, 1fr) minmax(0, 96px) 96px 92px" }} data-issue={item.number}>
            <a className="ref" href={item.url} target="_blank" rel="noreferrer">
              #{item.number}
            </a>
            <span className="ttl" title={item.title}>
              {item.title}
            </span>
            <span className="ttl mute">{item.labels.join(", ")}</span>
            <span>
              {item.item_id ? (
                <Link className="pill work" to={to.item(item.item_id)}>
                  a line has it
                </Link>
              ) : item.may_start ? (
                <span className="pill idle">waits</span>
              ) : (
                <span className="pill bad" title={item.why_not ?? undefined}>
                  cannot start
                </span>
              )}
            </span>
            <span className="num">{item.updated_at ? moment(item.updated_at, now) : ""}</span>
          </li>
        ))}
      </ul>
      {issues.data && (
        <Pager
          from={cursors.length * PAGE}
          shown={issues.data.items.length}
          total={null}
          unit="issues"
          back={cursors.length > 0 ? () => setCursors(cursors.slice(0, -1)) : null}
          next={issues.data.next ? () => setCursors([...cursors, issues.data?.next as string]) : null}
        />
      )}
    </div>
  );
}

export function SourcesPage({ route }: { route: SourcesRoute }) {
  const sources = useRead<SourcesResponse>("/api/sources", ["sources", "floor"]);
  const lacks = useLacks("sources");
  const may = useMay();
  const found = sources.data;
  if (!found) {
    return (
      <>
        <SettingsHead on="repositories" />
        {sources.problem ? <PageProblem problem={sources.problem} retry={sources.reload} /> : <Loading what="Reading the repositories" />}
      </>
    );
  }
  const open = found.sources.find((one) => one.id === route.source) ?? found.sources[0] ?? null;
  const none = found.have && found.sources.length === 0;

  return (
    <>
      <SettingsHead on="repositories" />
      <div className="reposay" data-repositories={found.sources.length}>
        <p>
          <b>{none ? "No repository is connected yet." : "The repositories Sensei is connected to."}</b> A line takes its issues from one of them and opens its pull requests there. A repository is connected on Sensei, under Runs, Connections,
          not here: Genba shows the ones Sensei has.
        </p>
        {may.writes && !none && found.have && (
          <Link className="btn small" to={to.newLine()} data-do="new-line">
            Set up a line from one
          </Link>
        )}
      </div>
      {!found.have && (
        <div className="card" data-no-sources>
          <p className="qq">{lacks ?? found.sentence}</p>
          <ul className="cant">
            <li>
              <Glyph name="hand" s={14} c={C.done} />
              <span>A line can still be given an issue by hand, by its number.</span>
            </li>
            <li>
              <Glyph name="clock" s={14} c={C.done} />
              <span>A line can still start on a schedule.</span>
            </li>
          </ul>
        </div>
      )}
      {found.have && (
        <div className="cols">
          <div className="srcl">
            {found.sources.map((one) => (
              <Link key={one.id} className={`src${open?.id === one.id ? " on" : ""}`} to={to.sources(one.id)} aria-current={open?.id === one.id ? "true" : undefined} data-source={one.where}>
                <MarkSvg kind="github" s={30} />
                <div>
                  <b>{one.where}</b>
                  <span>{one.lines.length === 0 ? "No line starts from it" : one.lines.length === 1 ? "1 line starts from it" : `${one.lines.length} lines start from it`}</span>
                </div>
                <em style={{ color: one.state === "connected" ? "var(--done-ink)" : "var(--bad-ink)" }}>{one.state === "connected" ? "connected" : "lapsed"}</em>
              </Link>
            ))}
            {found.sources.length === 0 && found.sentence && (
              <p className="card" data-empty="repositories">
                {found.sentence} It is listed here a moment after.
              </p>
            )}
            {found.later.map((one) => (
              <div className="src later" key={one.kind} title={one.sentence}>
                <MarkSvg kind={one.kind} s={30} />
                <div>
                  <b>{one.name}</b>
                </div>
                <em className="soon">later</em>
              </div>
            ))}
            {open && (
              <div className="card" data-source-facts>
                <h4>
                  {open.where}
                  <a className="lnk" href={open.url} target="_blank" rel="noreferrer" style={{ marginLeft: "auto" }}>
                    Open it
                  </a>
                </h4>
                <Can source={open} />
                <h4 style={{ marginTop: 14 }}>Lines that start from it</h4>
                {open.lines.length === 0 && <p className="nothing">None yet.</p>}
                <ul className="cant">
                  {open.lines.map((line) => (
                    <li key={line.id}>
                      <Link className="lnk" to={to.line(line.id)}>
                        {line.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {open ? <Waiting key={open.id} source={open} /> : <div />}
        </div>
      )}
      {found.have && <Lacks sentence={lacks} />}
    </>
  );
}
