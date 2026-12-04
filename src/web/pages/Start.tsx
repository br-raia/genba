/**
 * Start a line: what Genba found, where the work comes from, what the line
 * does, then a try on up to five real issues before anything is turned on.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { LineDetail, NewLineRequest, Page, Shape, SourceItem, SourceShape, SourcesResponse, SourceView, TryEstimate, TryStarted } from "../../shared/api.js";
import { withQuery } from "../api.js";
import { useAct, useApp, useLacks, useRead, useWidth } from "../ctx.js";
import { C, Glyph, MarkSvg, MiniLine } from "../draw.js";
import { count, money } from "../lib/format.js";
import { to } from "../lib/route.js";
import { Help, Lacks, Loading, Pager, ProblemLine } from "../ui.js";
import { Head, PlanDialog } from "./parts.js";

const enc = encodeURIComponent;
const MOST = 5;
const PAGE = 20;

const NAMES: Record<string, string> = {
  "fix-it": "Issues to pull requests",
  "reproduce-first": "Bugs reproduced first",
  "only-sort": "Issues sorted",
};

function Ok() {
  return (
    <i className="okc">
      <Glyph name="check" s={13} c={C.done} w={2.6} />
    </i>
  );
}

/** One shape, drawn as a small line. */
function ShapeTile({ shape, on, pick }: { shape: Shape; on: boolean; pick(): void }) {
  const [ref, width] = useWidth<HTMLSpanElement>();
  return (
    <button type="button" className={`tp${on ? " on" : ""}`} aria-pressed={on} data-shape={shape.id} onClick={pick}>
      <b>{shape.name}</b>
      <span ref={ref} style={{ display: "block" }}>
        {width > 0 && <MiniLine width={width} stations={shape.stations} kind="github" height={40} />}
      </span>
      {on && <p>{shape.sentence}</p>}
    </button>
  );
}

/** The issues of a source, a page at a time, with the ones picked for the try. */
function IssuePicker({ source, picked, toggle }: { source: SourceView; picked: readonly SourceItem[]; toggle(item: SourceItem): void }) {
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(typed.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [typed]);
  useEffect(() => setCursors([]), [q, source.id]);
  const issues = useRead<Page<SourceItem>>(withQuery(`/api/sources/${enc(source.id)}/items`, { limit: PAGE, q, cursor: cursors[cursors.length - 1] }), ["sources"]);
  const has = new Set(picked.map((item) => item.number));
  const full = picked.length >= MOST;
  return (
    <>
      <label className="field">
        <span>Find an issue on this page</span>
        <input className="input" type="search" value={typed} placeholder="A word of its title, or its number" onChange={(event) => setTyped(event.target.value)} />
      </label>
      <ProblemLine problem={issues.problem} retry={issues.reload} />
      {!issues.data && issues.loading && <Loading what="Reading the issues" />}
      {issues.data && issues.data.items.length === 0 && <p className="nothing">{q ? "No issue on this page fits that." : "No open issue waits there."}</p>}
      {issues.data && issues.data.items.length > 0 && (
        <ul className="issues" aria-label={`Open issues of ${source.where}`}>
          {issues.data.items.map((item) => {
            const why = item.item_id ? "A line already works on it." : item.may_start ? null : (item.why_not ?? "A line would not start on it.");
            const off = why !== null || (full && !has.has(item.number));
            return (
              <li key={item.number} className={why ? "no" : undefined}>
                <label>
                  <input type="checkbox" checked={has.has(item.number)} disabled={off} data-issue={item.number} onChange={() => toggle(item)} />
                  <b>#{item.number}</b>
                  <span className="ttl" title={item.title}>
                    {item.title}
                  </span>
                  {why && <span className="whynot">{why}</span>}
                </label>
              </li>
            );
          })}
        </ul>
      )}
      {issues.data && (cursors.length > 0 || issues.data.next) && (
        <Pager
          from={cursors.length * PAGE}
          shown={issues.data.items.length}
          total={null}
          unit="issues"
          back={cursors.length > 0 ? () => setCursors(cursors.slice(0, -1)) : null}
          next={issues.data.next ? () => setCursors([...cursors, issues.data?.next as string]) : null}
        />
      )}
    </>
  );
}

export function StartPage() {
  const { session, go, say } = useApp();
  const sources = useRead<SourcesResponse>("/api/sources", ["sources"]);
  const shapes = useRead<Shape[]>("/api/shapes", []);
  const noRules = useLacks("rules");
  const noSources = useLacks("sources");

  const [sourceId, setSourceId] = useState<string | null>(null);
  const [repoTyped, setRepoTyped] = useState("");
  const [shapeId, setShapeId] = useState<string>("fix-it");
  const [label, setLabel] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [picked, setPicked] = useState<SourceItem[]>([]);
  const [numbers, setNumbers] = useState("");
  const [plan, setPlan] = useState<{ id: string; name: string } | null>(null);
  const made = useRef<{ key: string; id: string } | null>(null);
  const act = useAct();

  const usable = useMemo(() => (sources.data?.sources ?? []).filter((one) => one.can.start), [sources.data]);
  const source = (sources.data?.sources ?? []).find((one) => one.id === sourceId) ?? usable[0] ?? null;
  const shape = (shapes.data ?? []).find((one) => one.id === shapeId) ?? shapes.data?.[0] ?? null;
  const labels = useRead<SourceShape>(source ? `/api/sources/${enc(source.id)}/shape` : null, ["sources"]);
  const have = sources.data?.have !== false;
  const repo = source?.where ?? repoTyped.trim();
  const theLabel = (label ?? shape?.label ?? "").trim();
  const theName = (name ?? (shape ? (NAMES[shape.id] ?? shape.name) : "")).trim();
  const typedNumbers = useMemo(() => [...new Set(numbers.split(/[\s,#]+/).filter((one) => /^\d+$/.test(one)).map(Number))].slice(0, MOST), [numbers]);
  const items = source ? picked.map((item) => item.number) : typedNumbers;
  const estimate = useRead<TryEstimate>(shape && items.length > 0 ? `/api/shapes/${enc(shape.id)}/estimate?items=${items.length}` : null, []);

  // Issues picked in one repository are not issues of another.
  useEffect(() => setPicked([]), [source?.id]);

  const toggle = (item: SourceItem): void =>
    setPicked((now) => (now.some((one) => one.number === item.number) ? now.filter((one) => one.number !== item.number) : now.length >= MOST ? now : [...now, item]));

  /** Makes the line as chosen, once: pressing again with the same choices uses the line already made. */
  const makeLine = async (): Promise<{ id: string; name: string } | null> => {
    if (!shape) return null;
    const request: NewLineRequest = { shape: shape.id, name: theName, repo, starts_when: theLabel ? { issue_labeled: theLabel } : { by_hand: true } };
    const key = JSON.stringify(request);
    if (made.current?.key === key) return { id: made.current.id, name: theName };
    const line = await act.run<LineDetail>("POST", "/api/lines", request);
    if (!line) return null;
    made.current = { key, id: line.id };
    return { id: line.id, name: line.name };
  };
  const tryIt = async (): Promise<void> => {
    const line = await makeLine();
    if (!line) return;
    const started = await act.run<TryStarted>("POST", `/api/lines/${enc(line.id)}/try`, { items });
    if (!started) return;
    if (started.try_id) go(to.try(started.try_id));
    else say(started.sentence);
  };
  const turnOn = async (): Promise<void> => {
    const line = await makeLine();
    if (line) setPlan(line);
  };

  if (!sources.data || !shapes.data) {
    const problem = sources.problem ?? shapes.problem;
    return problem ? <ProblemLine problem={problem} retry={() => (sources.reload(), shapes.reload())} /> : <Loading what="Looking at what is there" />;
  }
  const ready = shape !== null && theName !== "" && /^[\w.-]+\/[\w.-]+$/.test(repo);
  const person = session.person?.name;

  return (
    <>
      <Head title="Start a line" sub="Try it on real issues before it is turned on." />
      <div className="steps">
        <section className="stp" aria-label="Step 1: where the work comes from">
          <h3>
            <span className="num">1</span> Where the work comes from
          </h3>
          <div className="found">
            <Ok />
            <span>{session.sign_in.state === "demo" ? "Signed in to the demo's Sensei" : person ? `Signed in to Sensei as ${person}` : "Signed in to Sensei"}</span>
          </div>
          {have ? (
            <>
              {sources.data.sources.map((one) => (
                <button
                  type="button"
                  key={one.id}
                  className={`src${source?.id === one.id ? " on" : ""}`}
                  aria-pressed={source?.id === one.id}
                  disabled={!one.can.start}
                  title={one.can.start ? undefined : (one.why ?? undefined)}
                  data-source={one.where}
                  onClick={() => setSourceId(one.id)}
                >
                  <MarkSvg kind="github" s={30} />
                  <div>
                    <b>{one.where}</b>
                    <span>{one.can.start ? "GitHub Issues" : (one.why ?? "A line cannot start from it.")}</span>
                  </div>
                  {source?.id === one.id && (
                    <em>
                      <Ok />
                    </em>
                  )}
                </button>
              ))}
              {sources.data.sentence && <p className="mute">{sources.data.sentence}</p>}
            </>
          ) : (
            <>
              <Lacks sentence={noSources ?? sources.data.sentence} />
              <label className="field">
                <span>The repository, as owner/name</span>
                <input className="input" value={repoTyped} placeholder="acme/app" onChange={(event) => setRepoTyped(event.target.value)} />
              </label>
            </>
          )}
          {sources.data.later.map((one) => (
            <div className="src later" key={one.kind} title={one.sentence}>
              <MarkSvg kind={one.kind} s={30} />
              <div>
                <b>{one.name}</b>
              </div>
              <em className="soon">later</em>
            </div>
          ))}
          <div className="grow" />
          <label className="field">
            <span>
              Start when an issue gets this label
              <Help>Leave it empty and the line starts only when someone sends it an issue by hand.</Help>
            </span>
            <input className="input" list="start-labels" value={label ?? shape?.label ?? ""} placeholder="no label: by hand" onChange={(event) => setLabel(event.target.value)} />
            <datalist id="start-labels">
              {(labels.data?.labels ?? []).map((one) => (
                <option key={one.name} value={one.name} />
              ))}
            </datalist>
          </label>
          <Lacks sentence={theLabel ? noRules : null} />
        </section>

        <section className="stp" aria-label="Step 2: what the line does">
          <h3>
            <span className="num">2</span> What the line does
          </h3>
          {shapes.data.map((one) => (
            <ShapeTile key={one.id} shape={one} on={shape?.id === one.id} pick={() => setShapeId(one.id)} />
          ))}
          <div className="grow" />
          <label className="field">
            <span>The name of the line</span>
            <input className="input" value={name ?? (shape ? (NAMES[shape.id] ?? shape.name) : "")} maxLength={80} onChange={(event) => setName(event.target.value)} />
          </label>
        </section>

        <section className="stp" aria-label="Step 3: try it on real issues">
          <h3>
            <span className="num">3</span> Pick up to {MOST} issues to try it on
          </h3>
          {source ? (
            <IssuePicker source={source} picked={picked} toggle={toggle} />
          ) : (
            <label className="field">
              <span>The numbers of up to {MOST} issues</span>
              <input className="input" value={numbers} placeholder="482, 479" onChange={(event) => setNumbers(event.target.value)} />
            </label>
          )}
        </section>
      </div>

      <div className="trybar stick">
        <div className="tl">
          <b>{items.length === 0 ? "Pick an issue to try the line on" : `Try it on ${count(items.length, "issue")}`}</b>
          <span>
            {items.length === 0
              ? "A try opens nothing. It shows what the line would have opened, and what it cost."
              : (estimate.data?.sentence ?? (shape?.limits.an_item ? `It costs at most ${money(shape.limits.an_item * items.length)}.` : ""))}
          </span>
        </div>
        <div className="its">
          {items.map((number) => (
            <span key={number}>#{number}</span>
          ))}
        </div>
        <div className="end">
          <button type="button" className="btn" disabled={!ready || act.busy} data-do="turn-on" onClick={() => void turnOn()}>
            Turn it on without a try
          </button>
          <button type="button" className="btn primary" disabled={!ready || items.length === 0 || act.busy} data-do="try" onClick={() => void tryIt()}>
            <Glyph name="play" s={13} c="#fff" w={2.2} /> Try it
          </button>
        </div>
        <ProblemLine problem={act.problem} />
      </div>
      {plan && <PlanDialog line={plan.id} name={plan.name} onClose={() => setPlan(null)} onDone={() => go(to.floor())} />}
    </>
  );
}
