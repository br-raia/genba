/**
 * Set up a line, one step at a time: choose a repository, choose what the
 * line does, try it on a few issues, turn it on, give it an issue. One step
 * is in focus. The ones before it are one line each, with what was chosen
 * and a way to change it.
 *
 * Once the line is saved, the page knows where its setup stands from what
 * Genba keeps: coming back, from any tab on any day, opens the step that is
 * next. A blank form is only ever shown for a line that is not made yet.
 *
 * A sentence is one more way in: Genba drafts the line from it, and the
 * draft fills in the same steps.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type {
  DraftLine,
  DraftPart,
  DraftsView,
  DraftView,
  ItemBrief,
  ItemDone,
  LineDetail,
  NewLineRequest,
  Page,
  PathResponse,
  PathView,
  Shape,
  SourceItem,
  SourceShape,
  SourcesResponse,
  SourceView,
  TryStarted,
} from "../../shared/api.js";
import { LINE_NAMES } from "../../shared/draft.js";
import { withQuery, write } from "../api.js";
import { Link, useAct, useApp, useLacks, useMay, useRead, useWidth } from "../ctx.js";
import { C, Glyph, MarkSvg, MiniLine } from "../draw.js";
import { extraForShape, marksLeft, repoOfDraft, requestOfDraft, type DraftExtra } from "../lib/draft.js";
import { count, draftNow } from "../lib/format.js";
import { to, type Route } from "../lib/route.js";
import { githubPages, keptSetupOf, labelCheck, SETUP_KEY, setupStep, setupTouched, startWords, typedIssues, type KeptSetup, type LabelCheck, type SetupStep } from "../lib/setup.js";
import { Cannot, Help, Lacks, Loading, PageProblem, Pager, ProblemLine, Unable } from "../ui.js";
import { Crumbs, Go, NextAction } from "./path.js";
import { DraftCard, type Drafted } from "./StartDraft.js";

type StartRoute = Extract<Route, { page: "start" }>;

const enc = encodeURIComponent;
const MOST = 5;
const PAGE = 20;
/** How often the page asks how a draft is doing while Sensei makes it. */
const DRAFT_EVERY_MS = 1500;

const NAMES: Record<string, string> = LINE_NAMES;

const STEP_NAMES: Record<SetupStep, string> = {
  1: "Choose a repository",
  2: "Choose what Sensei does with an issue",
  3: "Try it on a few issues",
  4: "Turn it on",
  5: "Give it an issue",
};

function Ok() {
  return (
    <i className="okc">
      <Glyph name="check" s={13} c={C.done} w={2.6} />
    </i>
  );
}

/**
 * One step of the setup. The one in focus is open, with its sentence and
 * what it needs. A step that is done is one line: what came of it, and the
 * ways to see or change it. A step that is ahead is its name.
 */
function Step({
  n,
  state,
  title,
  sub,
  said,
  actions,
  children,
}: {
  n: SetupStep;
  state: "done" | "now" | "ahead" | "skipped";
  title?: string;
  sub?: ReactNode;
  said?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const name = title ?? STEP_NAMES[n];
  if (state === "now") {
    return (
      <section className="sustep now card" data-step={n} data-state="now" aria-current="step" aria-label={`Step ${n} of 5: ${name}`}>
        <header>
          <span className="sn">{n}</span>
          <div>
            <h2>{name}</h2>
            {sub && <p className="why">{sub}</p>}
          </div>
          <span className="sof mute">Step {n} of 5</span>
        </header>
        {children}
      </section>
    );
  }
  return (
    <section className={`sustep ${state}`} data-step={n} data-state={state} aria-label={`Step ${n} of 5: ${name}, ${state === "ahead" ? "not yet" : state}`}>
      <span className="sn" aria-hidden="true">
        {state === "done" ? <Glyph name="check" s={13} c="#fff" w={2.6} /> : state === "skipped" ? <Glyph name="x" s={12} c={C.mute} w={2.2} /> : n}
      </span>
      <b>{name}</b>
      <span className="said cutline">{said}</span>
      <span className="acts">{actions}</span>
    </section>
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
      <p>{shape.sentence}</p>
    </button>
  );
}

/** The open issues of a repository, a page at a time, with the ones picked. */
function IssuePicker({ source, picked, toggle, most }: { source: SourceView; picked: readonly SourceItem[]; toggle(item: SourceItem): void; most: number }) {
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
  const full = picked.length >= most;
  return (
    <div className="supick">
      <label className="field">
        <span>Find an open issue of {source.where}</span>
        <input className="input" type="search" value={typed} placeholder="A word of its title, or its number" onChange={(event) => setTyped(event.target.value)} />
      </label>
      <ProblemLine problem={issues.problem} retry={issues.reload} />
      {!issues.data && issues.loading && <Loading what="Reading the issues" />}
      {issues.data && issues.data.items.length === 0 && <p className="nothing">{q ? "No open issue fits that." : `${source.where} has no open issue.`}</p>}
      {issues.data && issues.data.items.length > 0 && (
        <ul className="issues" aria-label={`Open issues of ${source.where}`}>
          {issues.data.items.map((item) => {
            const why = item.item_id ? "Sensei already works on it." : item.may_start ? null : (item.why_not ?? "A line would not start on it.");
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
    </div>
  );
}

/** What the page says about the label that starts the line, with the way to GitHub when it is not there. */
function LabelLine({ check, repo }: { check: LabelCheck; repo: string }) {
  const pages = githubPages(repo);
  const tone = check.state === "there" ? "ok" : check.state === "none" ? "" : "warn";
  return (
    <p className={`sulabel ${tone}`} data-label={check.state}>
      {check.state === "there" ? <Ok /> : <Glyph name={check.state === "none" ? "hand" : "warn"} s={15} c={check.state === "none" ? C.mute : C.ask} />}
      <span>
        {check.sentence}
        {check.state !== "there" && check.state !== "none" && check.state !== "taken" && (
          <>
            {" "}
            <a className="lnk" href={pages.labels} target="_blank" rel="noreferrer">
              Open the labels of {repo} on GitHub
            </a>
          </>
        )}
      </span>
    </p>
  );
}

/** Whether the repository has a label, read from the first labels Genba can see. Null until they are read. `fresh`: for a line that is not made yet. */
function useLabelCheck(source: SourceView | null, label: string, repo: string, fresh = false): LabelCheck | null {
  const labels = useRead<SourceShape>(source ? `/api/sources/${enc(source.id)}/shape` : null, ["sources"]);
  return useMemo(() => {
    if (!repo) return null;
    if (label.trim() === "") return labelCheck("", [], repo);
    if (!source || labels.problem) return labelCheck(label, null, repo);
    if (!labels.data) return null;
    // Only a line that is not made yet is told that its label is taken: a saved line's own rule is one of them.
    return labelCheck(label, labels.data.labels.map((one) => one.name), repo, fresh ? (labels.data.starts ?? []) : []);
  }, [source, labels.data, labels.problem, label, repo, fresh]);
}

function readKept(): KeptSetup | null {
  try {
    return keptSetupOf(window.localStorage.getItem(SETUP_KEY));
  } catch {
    return null;
  }
}

function writeKept(kept: KeptSetup | null): void {
  try {
    if (kept && setupTouched(kept)) window.localStorage.setItem(SETUP_KEY, JSON.stringify(kept));
    else window.localStorage.removeItem(SETUP_KEY);
  } catch {
    // A browser that keeps nothing holds the choices until the page is left.
  }
}

/**
 * The first two steps: a line that is not made yet. Genba keeps nothing of
 * it until the line is saved. This browser keeps what was chosen, so
 * leaving the page loses nothing, and the page says so on the way back.
 */
function NewLine() {
  const { session, go, say } = useApp();
  const may = useMay();
  const sources = useRead<SourcesResponse>("/api/sources", ["sources"]);
  const shapes = useRead<Shape[]>("/api/shapes", []);
  const noRules = useLacks("rules");
  const noSources = useLacks("sources");

  // What this browser kept of a setup that was left before the line was saved.
  const [before] = useState<KeptSetup | null>(readKept);
  const [cameBack, setCameBack] = useState(before !== null);
  const [focus, setFocus] = useState<1 | 2>(before?.focus ?? 1);
  const [sourceId, setSourceId] = useState<string | null>(before?.source ?? null);
  const [repoTyped, setRepoTyped] = useState(before?.repoTyped ?? "");
  const [shapeId, setShapeId] = useState<string>(before?.shape ?? "fix-it");
  const [label, setLabel] = useState<string | null>(before?.label ?? null);
  const [name, setName] = useState<string | null>(before?.name ?? null);
  const act = useAct();
  useEffect(() => writeKept({ focus, source: sourceId, repoTyped, shape: shapeId, label, name }), [focus, sourceId, repoTyped, shapeId, label, name]);

  // A line from a sentence: what was typed, the draft, and the parts of it the steps have no field for.
  const drafts = useRead<DraftsView>(may.change ? "/api/drafts" : null, []);
  const [typed, setTyped] = useState("");
  const [draft, setDraft] = useState<DraftView | null>(null);
  const [extra, setExtra] = useState<DraftExtra | null>(null);
  const [saying, setSaying] = useState(false);
  /** True when a draft named no repository this Genba has: none is picked until the person picks one. */
  const [unpicked, setUnpicked] = useState(false);
  /** The parts the person changed since the draft: they are theirs now, and are not marked. */
  const [touched, setTouched] = useState<ReadonlySet<DraftPart>>(new Set());
  const drafting = useAct();
  const going = useRead<DraftView>(draft?.state === "working" ? `/api/drafts/${enc(draft.id)}` : null, []);

  const usable = useMemo(() => (sources.data?.sources ?? []).filter((one) => one.can.start), [sources.data]);
  const source = unpicked ? null : ((sources.data?.sources ?? []).find((one) => one.id === sourceId) ?? usable[0] ?? null);
  const shape = (shapes.data ?? []).find((one) => one.id === shapeId) ?? shapes.data?.[0] ?? null;
  const labels = useRead<SourceShape>(source ? `/api/sources/${enc(source.id)}/shape` : null, ["sources"]);
  const have = sources.data?.have !== false;
  const repo = source?.where ?? repoTyped.trim();
  const theLabel = (label ?? shape?.label ?? "").trim();
  const theName = (name ?? (shape ? (NAMES[shape.id] ?? shape.name) : "")).trim();
  const check = useLabelCheck(source, theLabel, repo, true);

  /** Puts a drafted line into the steps. Every value in it passed Genba's checks on the way here. */
  const take = (found: DraftView): void => {
    setDraft(found);
    setSaying(true);
    const line: DraftLine | null = found.state === "drafted" ? found.line : null;
    if (!line) return;
    setTouched(new Set());
    setShapeId(line.shape);
    setName(null);
    setLabel(line.label ?? "");
    const named = repoOfDraft(line, sources.data?.have === false ? null : (sources.data?.sources ?? []));
    if (named.source) setSourceId(named.source);
    setRepoTyped(named.typed);
    setUnpicked(named.unpicked);
    setExtra({ draft: found.id, asks: line.asks?.id ?? null, level: line.level, limits: line.limits });
    // The draft chose the line: what is left is to look at it and save it. With no repository, that is chosen first.
    setFocus(named.unpicked ? 1 : 2);
  };

  // The draft this person asked for last is still theirs after the page is loaded again.
  const kept = drafts.data?.draft;
  const restored = useRef(false);
  useEffect(() => {
    // Once, and never over what the person did since: a draft they dropped stays dropped.
    if (!kept || draft || !sources.data || restored.current) return;
    restored.current = true;
    setTyped(kept.said);
    take(kept);
    // Only when the page first reads it: after that the page holds the draft itself.
  }, [kept, sources.data]);

  // While Sensei makes the draft, the page asks how it is doing.
  const { reload: lookAgain } = going;
  useEffect(() => {
    if (draft?.state !== "working") return;
    const timer = window.setInterval(lookAgain, DRAFT_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [draft?.state, lookAgain]);
  useEffect(() => {
    if (going.data && going.data.state !== "working" && going.data.id === draft?.id && draft.state === "working") take(going.data);
  }, [going.data]);

  const draftIt = async (): Promise<void> => {
    // A new draft takes the place of the one before it. What the steps hold stays.
    restored.current = true;
    setDraft(null);
    setExtra(null);
    setTouched(new Set());
    setUnpicked(false);
    const started = await drafting.run<DraftView>("POST", "/api/drafts", { sentence: typed });
    if (started) take(started);
  };

  /** The draft is put away: the steps are as they were before it, and Genba forgets it. */
  const dropIt = (): void => {
    // Genba may have forgotten it already. Either way it is gone from here.
    if (draft) write("DELETE", `/api/drafts/${enc(draft.id)}`).catch(() => undefined);
    drafting.clear();
    restored.current = true;
    setDraft(null);
    setExtra(null);
    setTouched(new Set());
    setUnpicked(false);
    setTyped("");
    setShapeId("fix-it");
    setLabel(null);
    setName(null);
    setRepoTyped("");
  };

  /** A part of the drafted line was changed by the person: it is theirs now. */
  const touch = (part: DraftPart): void => setTouched((now) => new Set(now).add(part));
  const pickShape = (id: string): void => {
    setShapeId(id);
    const next = (shapes.data ?? []).find((one) => one.id === id);
    if (extra && next && next.id !== shape?.id) setExtra(extraForShape(extra, next));
    if (extra) touch("does");
  };
  const pickSource = (id: string): void => {
    setSourceId(id);
    setUnpicked(false);
    if (extra) touch("repo");
  };

  const save = async (): Promise<void> => {
    if (!shape) return;
    const request: NewLineRequest = {
      shape: shape.id,
      name: theName,
      repo,
      starts_when: theLabel ? { issue_labeled: theLabel } : { by_hand: true },
      // A line that came from a draft keeps what the draft said, as the person left it.
      ...requestOfDraft(extra),
    };
    const line = await act.run<LineDetail>("POST", "/api/lines", request);
    if (!line) return;
    // The line is saved: Genba keeps it from here, so the browser lets its copy go.
    writeKept(null);
    say(`${line.name} is saved. It is off.`);
    // From here on the address names the line, so coming back opens its setup where it was left.
    go(to.start(line.id), { replace: true });
  };

  if (!may.writes) {
    return (
      <div className="card empty" data-refused="change">
        <p className="qq">This page sets up a new line.</p>
        <Unable needs="change" text />
        <div className="row-btns">
          <Link className="btn primary" to={to.floor()}>
            Go home
          </Link>
        </div>
      </div>
    );
  }
  if (!sources.data || !shapes.data) {
    const problem = sources.problem ?? shapes.problem;
    return problem ? <PageProblem problem={problem} retry={() => (sources.reload(), shapes.reload())} /> : <Loading what="Looking at what is there" />;
  }
  const repoOk = /^[\w.-]+\/[\w.-]+$/.test(repo);
  const ready = shape !== null && theName !== "" && repoOk;
  const person = session.person?.name;
  const line: Drafted | null =
    draft?.state === "drafted" && draft.line && extra && shape
      ? {
          shapes: shapes.data,
          shape,
          sources: have ? sources.data.sources : null,
          source,
          repoTyped,
          label: label ?? shape.label,
          labels: (labels.data?.labels ?? []).map((one) => one.name),
          people: draft.people,
          asks: extra.asks,
          level: extra.level,
          limits: extra.limits,
          ...marksLeft(draft.line, touched),
          saved: null,
          change: (part, change) => {
            touch(part);
            if (change.source !== undefined) pickSource(change.source);
            if (change.repoTyped !== undefined) setRepoTyped(change.repoTyped);
            if (change.label !== undefined) setLabel(change.label);
            if (change.shape !== undefined) pickShape(change.shape);
            if (change.asks !== undefined) setExtra({ ...extra, asks: change.asks });
            if (change.level !== undefined) setExtra({ ...extra, level: change.level });
            if (change.limits !== undefined) setExtra({ ...extra, limits: change.limits });
          },
        }
      : null;

  return (
    <div className="setup" data-page="setup" data-setup="new">
      <Crumbs trail={[{ name: "Lines", to: to.lines() }]} here="Set up a line" />
      <div className="head">
        <h1>Set up a line</h1>
        <p className="sub">Five steps. Nothing runs, and nothing changes on GitHub, until you turn the line on.</p>
      </div>
      {cameBack && (
        <p className="sukept" role="status" data-kept>
          <Glyph name="clock" s={14} c="currentColor" />
          <span>These choices are not saved yet. This browser kept them from last time. They are saved when you press Save the line in step 2.</span>
          <button
            type="button"
            className="lnk"
            data-do="start-over"
            onClick={() => {
              writeKept(null);
              setCameBack(false);
              setFocus(1);
              setSourceId(null);
              setRepoTyped("");
              setShapeId("fix-it");
              setLabel(null);
              setName(null);
            }}
          >
            Start over
          </button>
        </p>
      )}

      {focus === 1 ? (
        <Step n={1} state="now" sub="Sensei reads the issues of this repository, and later opens its pull requests there. Choosing it changes nothing.">
          <div className="found">
            <Ok />
            <span>{session.sign_in.state === "demo" ? "Signed in to the demo's Sensei" : person ? `Signed in to Sensei as ${person}` : "Signed in to Sensei"}</span>
          </div>
          <div className="susrcs">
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
                    onClick={() => pickSource(one.id)}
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
              </>
            ) : (
              <div className="sutyped">
                <Lacks sentence={noSources ?? sources.data.sentence} />
                <label className="field">
                  <span>The repository, as owner/name</span>
                  <input
                    className="input"
                    value={repoTyped}
                    placeholder="acme/app"
                    onChange={(event) => {
                      setRepoTyped(event.target.value);
                      if (extra) touch("repo");
                    }}
                  />
                </label>
              </div>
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
          </div>
          {have && sources.data.sentence && <p className="mute">{sources.data.sentence}</p>}
          <div className="sudo">
            <button type="button" className="btn primary" data-do="next" disabled={!repoOk} onClick={() => setFocus(2)}>
              {repoOk ? `Go on with ${repo}` : "Choose a repository"}
            </button>
            <p className="does">Goes to the next step. Nothing is saved yet.</p>
          </div>
        </Step>
      ) : (
        <Step
          n={1}
          state="done"
          title="Repository"
          said={repo}
          actions={
            <button type="button" className="lnk" data-do="change-1" onClick={() => setFocus(1)}>
              Change
            </button>
          }
        />
      )}

      {focus === 2 ? (
        <Step n={2} state="now" sub="Each choice is drawn as its steps, left to right. Pick the one that fits, then save the line.">
          <div className="sushapes" role="group" aria-label="What the line does">
            {shapes.data.map((one) => (
              <ShapeTile key={one.id} shape={one} on={shape?.id === one.id} pick={() => pickShape(one.id)} />
            ))}
          </div>
          <div className="sufields">
            <label className="field">
              <span>The name of the line</span>
              <input className="input" value={name ?? (shape ? (NAMES[shape.id] ?? shape.name) : "")} maxLength={80} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="field">
              <span>
                The label that starts it
                <Help>When an issue of the repository gets this label on GitHub, the line starts on it by itself. Leave it empty and the line starts only on the issues you give it here.</Help>
              </span>
              <input
                className="input"
                list="start-labels"
                value={label ?? shape?.label ?? ""}
                placeholder="no label"
                onChange={(event) => {
                  setLabel(event.target.value);
                  if (extra) touch("starts");
                }}
              />
              <datalist id="start-labels">
                {(labels.data?.labels ?? []).map((one) => (
                  <option key={one.name} value={one.name} />
                ))}
              </datalist>
            </label>
          </div>
          {check && <LabelLine check={check} repo={repo} />}
          <Lacks sentence={theLabel ? noRules : null} />
          <div className="sudo">
            <button type="button" className="btn primary" data-do="save-line" disabled={!ready || act.busy} onClick={() => void save()}>
              Save the line
            </button>
            <p className="does">Saves the line, turned off. Nothing runs yet, and nothing changes on GitHub.</p>
          </div>
          <ProblemLine problem={act.problem} seen />
        </Step>
      ) : (
        <Step n={2} state="ahead" />
      )}
      <Step n={3} state="ahead" />
      <Step n={4} state="ahead" />
      <Step n={5} state="ahead" />

      {saying || draft ? (
        <DraftCard about={drafts.data} typed={typed} setTyped={setTyped} busy={drafting.busy} problem={drafting.problem ?? (draft?.state === "working" ? going.problem : null)} draft={draftNow(draft, going.data)} line={line} onDraft={() => void draftIt()} onDrop={dropIt} />
      ) : (
        <p className="suother">
          <button type="button" className="lnk" data-do="say-it" onClick={() => setSaying(true)}>
            Or say what the line should do in a sentence
          </button>
          <span className="mute">Sensei drafts the line from it, and the draft fills in these steps.</span>
        </p>
      )}
    </div>
  );
}

/** What a try of some issues would cost, as Genba says it. Null until it has said. */
function useTryCost(line: string, items: readonly number[], may: boolean): string | null {
  const [said, setSaid] = useState<{ key: string; sentence: string } | null>(null);
  const key = items.join(",");
  useEffect(() => {
    if (!may || key === "") return;
    let mine = true;
    write<TryStarted>("POST", `/api/lines/${enc(line)}/try`, { items: key.split(",").map(Number), estimate_only: true }).then(
      (found) => {
        if (mine) setSaid({ key, sentence: found.estimate.sentence });
      },
      () => undefined,
    );
    return () => {
      mine = false;
    };
  }, [line, key, may]);
  return said?.key === key ? said.sentence : null;
}

/** The issues picked, by ticking them in the list, or by number when this Sensei cannot list them. */
function useIssues(source: SourceView | null, most: number): { items: number[]; picker: ReactNode; clear(): void } {
  const [picked, setPicked] = useState<SourceItem[]>([]);
  const [numbers, setNumbers] = useState("");
  const toggle = (item: SourceItem): void =>
    setPicked((now) => (now.some((one) => one.number === item.number) ? now.filter((one) => one.number !== item.number) : now.length >= most ? now : [...now, item]));
  const items = source ? picked.slice(0, Math.max(0, most)).map((item) => item.number) : typedIssues(numbers, most);
  const picker = source ? (
    <IssuePicker source={source} picked={picked} toggle={toggle} most={most} />
  ) : (
    <div className="supick">
      <label className="field">
        <span>The numbers of up to {most} issues</span>
        <input className="input" value={numbers} placeholder="482, 479" onChange={(event) => setNumbers(event.target.value)} />
      </label>
      <p className="mute">This Sensei cannot list the issues of the repository, so they are given by number.</p>
    </div>
  );
  return {
    items,
    picker,
    clear: () => {
      setPicked([]);
      setNumbers("");
    },
  };
}

/** The issues picked so far, as small tags. */
function Picked({ items }: { items: readonly number[] }) {
  if (items.length === 0) return null;
  return (
    <div className="its">
      {items.map((number) => (
        <span key={number}>#{number}</span>
      ))}
    </div>
  );
}

/** Step 3 of a saved line: pick issues and try the line on them. */
function TryStep({ line, path, source }: { line: LineDetail; path: PathView; source: SourceView | null }) {
  const { go, say } = useApp();
  const may = useMay();
  const act = useAct();
  const { items, picker } = useIssues(source, MOST);
  const cost = useTryCost(line.id, items, may.change);
  const tried = path.steps.find((step) => step.id === "try");

  // Places where a try cannot start: one is running, the file has a problem, or the line is Sensei's from another Genba.
  if (path.at === "trying" || path.at === "problems" || path.at === "elsewhere") {
    return (
      <div className="sunote" data-at={path.at}>
        <p className="qq">{path.headline}</p>
        <p className="why">{path.means}</p>
        {path.action && (
          <div className="sudo">
            <NextAction action={path.action} line={path.line} name={path.line_name} />
            <p className="does">{path.action.does}</p>
          </div>
        )}
      </div>
    );
  }
  const tryIt = async (): Promise<void> => {
    const started = await act.run<TryStarted>("POST", `/api/lines/${enc(line.id)}/try`, { items });
    if (!started) return;
    if (started.try_id) go(to.try(started.try_id));
    else say(started.sentence);
  };
  return (
    <>
      {tried?.state === "done" && tried.said && (
        <p className="sulast" data-last-try>
          The last try: {tried.said}{" "}
          {tried.to && (
            <Go where={tried.to} className="lnk">
              See it
            </Go>
          )}
        </p>
      )}
      <div className="subody">
        {picker}
        <aside className="suside" aria-label="The try">
          <b className="sucount" data-count={items.length}>
            {items.length === 0 ? `Tick up to ${MOST} issues` : `${count(items.length, "issue")} picked`}
          </b>
          <Picked items={items} />
          <p className="mute" data-cost>
            {items.length === 0 ? "Small ones with a clear ask show the most." : (cost ?? "Reading what it costs...")}
          </p>
          {may.change ? (
            <>
              <button type="button" className="btn primary" disabled={items.length === 0 || act.busy} data-do="try" onClick={() => void tryIt()}>
                <Glyph name="play" s={13} c="#fff" w={2.2} /> {startWords("Try it on", items)}
              </button>
              <p className="does">Sensei works on each as a rehearsal while you watch. It opens no pull request and changes no issue.</p>
              <ProblemLine problem={act.problem} seen />
              {path.second?.do === "turn_on" && !line.problems.length && (
                <div className="suskip">
                  <NextAction action={path.second} line={line.id} name={line.name} small quiet />
                  <span className="mute">Then the first real issue is the try.</span>
                </div>
              )}
            </>
          ) : (
            <Cannot words={may.cannot("change")} needs="change" />
          )}
        </aside>
      </div>
    </>
  );
}

/** Step 5 of a saved line: start it on issues from here, or with its label on GitHub. */
function GiveStep({ line, path, source }: { line: LineDetail; path: PathView; source: SourceView | null }) {
  const { go, say } = useApp();
  const may = useMay();
  const act = useAct();
  const noRules = useLacks("rules");
  const room = Math.max(0, Math.min(MOST, (line.limits.at_once.value ?? 3) - line.on_the_line));
  const { items, picker, clear } = useIssues(source, room);
  const repo = line.repo ?? "";
  const label = line.source.kind === "github" ? (line.source.label ?? "") : "";
  const check = useLabelCheck(source, label, repo);
  const asks = line.stations.some((station) => station.kind === "person");
  const opens = line.stations.some((station) => station.kind === "repo");
  const pages = githubPages(repo);
  const busyWith = path.item && (path.at === "working" || path.at === "waiting" || path.at === "waiting_other") ? path : null;

  const give = async (): Promise<void> => {
    const started: ItemBrief[] = [];
    for (const issue of items) {
      const done = await act.run<ItemDone>("POST", `/api/lines/${enc(line.id)}/send`, { issue });
      if (!done) break;
      started.push(done.item);
    }
    if (started.length === 0) return;
    clear();
    say(started.length === 1 ? `Sensei started on ${started[0].ref}.` : `Sensei started on ${count(started.length, "issue")}.`);
    // One issue: its own page, where each step fills in. Several: Home, where all of them show.
    if (started.length === items.length) go(started.length === 1 ? to.item(started[0].id) : to.floor());
  };

  return (
    <>
      {(busyWith || path.at === "stopped" || path.at === "done" || path.at === "held") && (
        <p className="sulast" data-at={path.at}>
          {path.headline}{" "}
          {(path.action ?? path.second) && (path.action ?? path.second)?.to.page !== "setup" && (
            <Go where={(path.action ?? path.second)!.to} className="lnk">
              {(path.action ?? path.second)!.label}
            </Go>
          )}
        </p>
      )}
      <div className="subody">
        {room > 0 ? (
          picker
        ) : (
          <div className="supick">
            <p className="nothing" data-full>
              {line.name} already works on {count(line.on_the_line, "issue")}, which is as many as it takes at once. Give it another when one ends.{" "}
              <Link className="lnk" to={to.line(line.id)}>
                See what it works on
              </Link>
            </p>
          </div>
        )}
        <aside className="suside" aria-label="Start it">
          {/* A line with no room is said once, beside this. No button is shown that cannot be pressed. */}
          {room > 0 && (
            <b className="sucount" data-count={items.length}>
              {items.length === 0 ? `Tick up to ${room === 1 ? "1 issue" : `${room} issues`}` : `${count(items.length, "issue")} picked`}
            </b>
          )}
          <Picked items={items} />
          {room === 0 ? null : may.answer ? (
            <>
              <button type="button" className="btn primary" disabled={items.length === 0 || act.busy} data-do="give" onClick={() => void give()}>
                <Glyph name="play" s={13} c="#fff" w={2.2} /> {startWords("Start on", items)}
              </button>
              <p className="does">
                {asks
                  ? "Sensei works on it for real. When the change is ready it stops and asks you, before any pull request is opened."
                  : opens
                    ? "Sensei works on it for real, and opens a pull request when the change is ready."
                    : "Sensei works on it for real."}
              </p>
              <ProblemLine problem={act.problem} seen />
            </>
          ) : (
            <Cannot words={may.cannot("answer")} needs="answer" />
          )}
          {label && (
            <div className="suway" data-way="label">
              <b>{room > 0 ? "Or let GitHub start it" : "Its label on GitHub"}</b>
              <p>
                Put the label <code>{label}</code> on an issue of {repo}. Sensei starts on it within seconds of GitHub telling it, and it shows on Home by itself.
              </p>
              {check && <LabelLine check={check} repo={repo} />}
              <Lacks sentence={noRules} />
              <a className="lnk" href={pages.issues} target="_blank" rel="noreferrer">
                Open the issues of {repo} on GitHub
              </a>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

/** The setup of a line that is saved: its first two steps are done, and the page opens at the one that is next. */
function LineSetup({ id }: { id: string }) {
  const may = useMay();
  const at = `/api/lines/${enc(id)}`;
  const read = useRead<PathResponse>(`/api/path?line=${enc(id)}`, ["floor", "needs_you", `line:${id}`]);
  const detail = useRead<LineDetail>(at, ["floor", `line:${id}`]);
  const sources = useRead<SourcesResponse>("/api/sources", ["sources"]);
  // The step the person opened by hand. It is let go when the line moves on.
  const [opened, setOpened] = useState<SetupStep | null>(null);
  const place = read.data?.path?.at;
  useEffect(() => setOpened(null), [place]);

  const path = read.data?.path;
  const line = detail.data;
  if (!path || !line) {
    const problem = read.problem ?? detail.problem;
    return problem ? <PageProblem problem={problem} retry={() => (read.reload(), detail.reload())} back={{ label: "See the lines", to: to.lines() }} /> : <Loading what="Reading where the setup stands" />;
  }
  const source = sources.data?.have === false ? null : ((sources.data?.sources ?? []).find((one) => one.where === line.repo) ?? null);
  const waitsForSources = !sources.data && !sources.problem;
  const next = setupStep(path.at);
  const focus = opened ?? next;
  const step = (name: string) => path.steps.find((one) => one.id === name);
  const tried = step("try");
  const on = step("turn_on")?.state === "done";
  const given = step("give");
  const first = given?.state !== "done";
  const label = line.source.kind === "github" ? line.source.label : null;
  const does = `${line.stations.map((station) => station.name).join(", ")}. ${label ? `Starts on the label ${label}.` : "Starts on the issues you give it."}`;
  const change = may.writes ? (
    <Link className="lnk" to={to.line(id, "rules")} title="Opens the line's file, where this is changed.">
      Change
    </Link>
  ) : null;

  return (
    <div className="setup" data-page="setup" data-setup={path.at} data-line={id}>
      <Crumbs trail={[{ name: line.name, to: to.line(id) }]} here="Its setup" />
      <div className="head">
        <h1>Set up {line.name}</h1>
        <p className="sub">{path.at === "done" ? path.headline : `Step ${next} of 5 is next. Leave any time: this page opens where you left it.`}</p>
      </div>

      <Step n={1} state="done" title="Repository" said={line.repo ?? line.source.text} actions={change} />
      <Step n={2} state="done" title="What it does" said={does} actions={change} />

      {focus === 3 ? (
        <Step n={3} state="now" sub="A try is a rehearsal. Sensei works on each issue you tick and shows what it would have opened. Nothing changes on GitHub.">
          {waitsForSources ? <Loading what="Reading the issues" /> : <TryStep line={line} path={path} source={source} />}
        </Step>
      ) : (
        <Step
          n={3}
          state={tried?.state === "skipped" ? "skipped" : tried?.state === "done" ? "done" : "ahead"}
          title="Try it"
          said={tried?.said}
          actions={
            <>
              {tried?.to && (
                <Go where={tried.to} className="lnk">
                  See the try
                </Go>
              )}
              {may.change && path.at !== "elsewhere" && (
                <button type="button" className="lnk" data-do="try-again" onClick={() => setOpened(3)}>
                  {tried?.state === "done" ? "Try again" : "Try it now"}
                </button>
              )}
            </>
          }
        />
      )}

      {focus === 4 ? (
        <Step n={4} state="now" sub={on ? "It is on." : path.at === "tried" || path.at === "elsewhere" ? `${path.headline} ${path.means}` : "Turning it on is what makes it real."}>
          {on ? (
            <div className="sudo">
              <Link className="btn" to={to.line(id)}>
                Open the line
              </Link>
              <p className="does">The line's page is where it is paused, turned off or changed.</p>
            </div>
          ) : (
            <div className="sudo">
              {path.at === "elsewhere" && path.action ? (
                <>
                  <NextAction action={path.action} line={id} name={line.name} />
                  <p className="does">{path.action.does}</p>
                </>
              ) : path.action?.do === "turn_on" ? (
                <>
                  <NextAction action={path.action} line={id} name={line.name} />
                  <p className="does">
                    {path.action.does} {label ? `It starts by itself on an issue that gets the label ${label}, and on the ones you give it here.` : "It starts only on the issues you give it."} You can turn it off again on the line's page.
                  </p>
                </>
              ) : path.second?.do === "turn_on" ? (
                <>
                  <NextAction action={path.second} line={id} name={line.name} />
                  <p className="does">{path.second.does}</p>
                </>
              ) : (
                <p className="does">{path.means}</p>
              )}
            </div>
          )}
        </Step>
      ) : (
        <Step
          n={4}
          state={on ? "done" : "ahead"}
          said={on ? "It is on." : null}
          actions={
            on ? (
              <Link className="lnk" to={to.line(id)}>
                Open the line
              </Link>
            ) : focus > 4 || !may.change ? null : (
              <button type="button" className="lnk" data-do="open-4" onClick={() => setOpened(4)}>
                Turn it on without a try
              </button>
            )
          }
        />
      )}

      {focus === 5 ? (
        <Step n={5} state="now" title={first ? "Give it its first issue" : "Give it an issue"} sub="Tick open issues and Sensei starts on them. This is for real: it can end in a pull request on GitHub.">
          {!on ? (
            <p className="nothing">The line is off. Turn it on first.</p>
          ) : waitsForSources ? (
            <Loading what="Reading the issues" />
          ) : (
            <GiveStep line={line} path={path} source={source} />
          )}
        </Step>
      ) : (
        <Step
          n={5}
          state={given?.state === "done" ? "done" : "ahead"}
          said={given?.state === "done" ? given.said : null}
          actions={
            on && may.answer ? (
              <button type="button" className="lnk" data-do="open-5" onClick={() => setOpened(5)}>
                Give it an issue
              </button>
            ) : null
          }
        />
      )}
    </div>
  );
}

export function StartPage({ route }: { route: StartRoute }) {
  const { go } = useApp();
  // With no line named, the setup goes on where it was left: the line the path follows.
  const resume = route.line === null && !route.fresh;
  const lead = useRead<PathResponse>(resume ? "/api/path" : null, []);
  const left = lead.data?.path?.line ?? null;
  useEffect(() => {
    // The address names the line from here on, so a reload and a shared link open the same setup.
    if (resume && left) go(to.start(left), { replace: true });
  }, [resume, left, go]);

  if (route.line !== null) return <LineSetup id={route.line} />;
  if (resume) {
    if (!lead.data) return lead.problem ? <PageProblem problem={lead.problem} retry={lead.reload} /> : <Loading what="Reading where the setup stands" />;
    if (left) return null;
  }
  return <NewLine />;
}
