/**
 * Lines: the list of them, and the page of one. A line's page says how the
 * line stands and the one thing to do, then what it does as a picture,
 * whether it is on, what starts it, its limits, its tries and its newest
 * issues. It is where a person changes how a line works.
 */
import { useEffect, useState } from "react";
import type { Dot, Done, FloorLine, FloorResponse, LimitsRequest, LineDetail, WorkRow } from "../../shared/api.js";
import { withQuery } from "../api.js";
import { Link, useAct, useApp, useMay, useRead } from "../ctx.js";
import { C, CrateSvg, Glyph, MarkSvg, Tiny } from "../draw.js";
import { lineTone, moment, money, since } from "../lib/format.js";
import { href, to, type Route } from "../lib/route.js";
import { fromElsewhere, linesSub, onPill, tryPill, whenWords, withoutTry, workTone } from "../lib/work.js";
import { Cannot, Help, Loading, PageProblem, Pager, ProblemLine, Switch, Unable } from "../ui.js";
import { Lane } from "./Floor.js";
import { Head, PlanDialog } from "./parts.js";
import { NextAction, useSaysNext } from "./path.js";

type LinesRoute = Extract<Route, { page: "lines" }>;

const enc = encodeURIComponent;

/** How many lines a page of the list holds. */
export const LINES_PAGE = 30;

const dots = (line: FloorLine): Dot[] => line.stations.map((station) => (station.lamp === "asks" ? "asks" : station.lamp === "working" ? "working" : station.lamp === "stopped" ? "stopped" : "idle"));

// ------------------------------------------------------------------ the list

export function LinesPage({ route }: { route: LinesRoute }) {
  const { go } = useApp();
  const may = useMay();
  const [typed, setTyped] = useState(route.q);
  const [cursors, setCursors] = useState<string[]>([]);
  useEffect(() => setTyped(route.q), [route.q]);
  useEffect(() => {
    if (typed.trim() === route.q) return;
    const timer = window.setTimeout(() => go(href({ ...route, q: typed.trim() }), { replace: true }), 250);
    return () => window.clearTimeout(timer);
  }, [typed, route, go]);
  useEffect(() => setCursors([]), [route.q]);
  const lines = useRead<FloorResponse>(withQuery("/api/floor", { limit: LINES_PAGE, q: route.q, cursor: cursors[cursors.length - 1] }), ["floor"]);
  const found = lines.data;
  // With no line the page's own button is the next step, so the strip under the top bar stays away.
  useSaysNext(Boolean(found && found.counts.all === 0 && may.writes));
  if (!found) return lines.problem ? <PageProblem problem={lines.problem} retry={lines.reload} /> : <Loading what="Reading the lines" />;
  const none = found.counts.all === 0;

  return (
    <div className="linesp" data-page="lines">
      <Head title="Lines" sub={none ? null : linesSub(may.change)}>
        <div className="end">
          <Link className="lnk" to={to.sources()} data-do="repositories">
            Repositories
          </Link>
          {may.writes && !none && (
            <Link className="btn primary" to={to.newLine()} data-do="new-line">
              <Glyph name="plus" s={14} c="#fff" w={2.2} /> New line
            </Link>
          )}
        </div>
      </Head>
      {none ? (
        <div className="card empty" data-empty="no-line">
          <p className="qq">There is no line yet.</p>
          <p>A line takes an issue from your repository, has Sensei make the change and run the tests, and asks you before it opens a pull request.</p>
          {may.writes ? (
            <>
              <div className="row-btns">
                <Link className="btn primary" to={to.newLine()} data-do="next">
                  Set up a line
                </Link>
              </div>
              <p className="does">You choose a repository and what Sensei does with an issue. Nothing runs until you say so.</p>
            </>
          ) : (
            <Unable needs="change" text />
          )}
        </div>
      ) : (
        <div className="list">
          <div className="list-tools">
            <span className="mute">{found.counts.all === 1 ? "1 line" : `${found.counts.all} lines`}</span>
            <input className="find" type="search" placeholder="Find a line" aria-label="Find a line by its name or its repository" value={typed} onChange={(event) => setTyped(event.target.value)} />
          </div>
          {found.items.length === 0 && (
            <p className="nothing" style={{ padding: "18px" }} data-empty="filtered">
              No line fits that.{" "}
              <Link className="lnk" to={to.lines()}>
                Show all lines
              </Link>
            </p>
          )}
          <ul className="rows lrows" data-lines-rows>
            {found.items.map((line) => {
              const state = lineTone(line.state, line.paused?.by ?? null);
              return (
                <li key={line.id} data-line={line.id} data-state={line.state}>
                  <MarkSvg kind={line.source.kind} s={22} />
                  <Link className="lname" to={to.line(line.id)}>
                    <b className="ttl">{line.name}</b>
                    <em className="ttl">{line.repo ?? line.source.text}</em>
                  </Link>
                  <span>
                    <span className={`pill ${state.tone}`}>{state.word}</span>
                  </span>
                  <Tiny dots={dots(line)} w={Math.max(48, Math.min(110, line.stations.length * 22))} />
                  <span className="ttl mute" title={line.sentence}>
                    {line.sentence}
                  </span>
                  <span className="num">{line.out_today > 0 ? `${line.out_today} done today` : ""}</span>
                </li>
              );
            })}
          </ul>
          <Pager
            from={cursors.length * LINES_PAGE}
            shown={found.items.length}
            total={found.total}
            unit={found.total === 1 ? "line" : "lines"}
            back={cursors.length > 0 ? () => setCursors(cursors.slice(0, -1)) : null}
            next={found.next ? () => setCursors([...cursors, found.next as string]) : null}
          />
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ one line

/** A sum of money a person can change: empty means no limit. */
function MoneyField({ value, label, save, busy }: { value: number | null; label: string; save(value: number | null): void; busy: boolean }) {
  const [text, setText] = useState(value === null ? "" : String(value));
  useEffect(() => setText(value === null ? "" : String(value)), [value]);
  const commit = (): void => {
    const trimmed = text.trim();
    const next = trimmed === "" ? null : Number(trimmed);
    if (next !== null && (!Number.isFinite(next) || next <= 0)) return setText(value === null ? "" : String(value));
    if (next !== value) save(next);
  };
  return (
    <span className="money-in">
      $
      <input
        inputMode="decimal"
        aria-label={label}
        value={text}
        placeholder="none"
        disabled={busy}
        onChange={(event) => setText(event.target.value.replace(/[^0-9.]/g, ""))}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") (event.target as HTMLInputElement).blur();
        }}
      />
    </span>
  );
}

/** Whether the line is on, with the way to pause it or turn it off, and what starts it. */
function OnCard({ line }: { line: LineDetail }) {
  const { say } = useApp();
  const may = useMay();
  const act = useAct();
  const [plan, setPlan] = useState(false);
  const on = line.state !== "off" && line.state !== "not_pushed";
  const running = on && line.paused === null;
  // The card answers its own question: on, paused or off. How the line stands is said at the top of the page.
  const state = onPill(line.state, line.paused !== null, line.stopped !== null, fromElsewhere(line));
  // The headline has the button that turns the line on when that is the next thing. Here it is offered only when it is not.
  const offered = line.now.action?.do === "turn_on" || line.now.second?.do === "turn_on";
  const post = async (what: "resume" | "pause" | "off"): Promise<void> => {
    const done = await act.run<Done>("POST", `/api/lines/${enc(line.id)}/${what}`);
    if (done) say(done.sentence);
  };
  return (
    <section className="card lcard" data-card="on" aria-label="Whether it is on, and what starts it">
      <h3>
        Is it on?
        <span className={`pill ${state.tone}`}>{state.word}</span>
      </h3>
      {on ? (
        <div className="lrow">
          <span>Takes new issues</span>
          {may.change ? <Switch on={running} label="The line takes new issues" disabled={act.busy} change={(next) => void post(next ? "resume" : "pause")} /> : <em>{running ? "Yes" : "No, it is paused"}</em>}
        </div>
      ) : (
        <p className="mute">{line.state === "off" ? "It was turned off." : fromElsewhere(line) ? line.sentence : "It has not been turned on yet."}</p>
      )}
      {on && may.change && (
        <div className="lrow">
          <span className="mute">Paused, it starts nothing new and work under way goes on. Off, it is taken off Sensei.</span>
          <button type="button" className="btn small" disabled={act.busy} data-do="turn-off" onClick={() => void post("off")}>
            Turn it off
          </button>
        </div>
      )}
      {!on && may.change && !offered && line.problems.length === 0 && (
        <div className="lrow">
          <span className="mute">Turning it on shows what changes on Sensei first.</span>
          <button type="button" className="btn small" data-do="turn-on" onClick={() => setPlan(true)}>
            Turn it on
          </button>
        </div>
      )}
      <h4>What starts it</h4>
      <p data-starts>{line.starts}</p>
      <ProblemLine problem={act.problem} />
      {plan && <PlanDialog line={line.id} name={line.name} onClose={() => setPlan(false)} />}
    </section>
  );
}

/** The limits of the line: how many at once, and how much money. Changed here when the line's file is kept here. */
function LimitsCard({ line }: { line: LineDetail }) {
  const { say } = useApp();
  const may = useMay();
  // The limits are part of the line's file, so they are changed where the file is kept.
  const here = may.change && !may.keptIn;
  const act = useAct();
  const { limits } = line;
  const change = async (limit: LimitsRequest): Promise<void> => {
    const done = await act.run<Done>("PATCH", `/api/lines/${enc(line.id)}/limits`, limit);
    if (done) say(done.sentence);
  };
  const atOnce = limits.at_once.value ?? 1;
  const keepers = [limits.at_once, limits.an_item, limits.a_day, limits.a_month];
  const kept = keepers.every((limit) => limit.kept_by === "sensei" || limit.value === null) ? "Sensei keeps these limits." : "Genba keeps some of these limits, only while it runs.";
  return (
    <section className="card lcard" data-card="limits" aria-label="Its limits">
      <h3>
        Its limits
        <span className="help left">
          <Help label="How each limit is kept">
            {keepers.map((limit) => (
              <span key={limit.sentence} style={{ display: "block", marginBottom: 4 }}>
                {limit.sentence}
              </span>
            ))}
          </Help>
        </span>
      </h3>
      <div className="lrow">
        <span>Issues at once</span>
        {here ? (
          <span className="step">
            <button type="button" aria-label="One fewer at once" disabled={act.busy || atOnce <= 1} onClick={() => void change({ at_once: atOnce - 1 })}>
              −
            </button>
            <b aria-label={`${atOnce} at once`}>{atOnce}</b>
            <button type="button" aria-label="One more at once" disabled={act.busy || atOnce >= 20} onClick={() => void change({ at_once: atOnce + 1 })}>
              +
            </button>
          </span>
        ) : (
          <em>{atOnce}</em>
        )}
      </div>
      <div className="lrow">
        <span>Most for one issue</span>
        {here ? <MoneyField label="Most one issue may cost, in dollars" value={limits.an_item.value} busy={act.busy} save={(value) => void change({ an_item: value })} /> : <em>{limits.an_item.value === null ? "none" : money(limits.an_item.value)}</em>}
      </div>
      <div className="lrow">
        <span>
          Most in a day
          {limits.a_day.spent_usd !== null && <span className="of"> · {money(limits.a_day.spent_usd)} spent today</span>}
        </span>
        {here ? <MoneyField label="Most the line may spend in a day, in dollars" value={limits.a_day.value} busy={act.busy} save={(value) => void change({ a_day: value })} /> : <em>{limits.a_day.value === null ? "none" : money(limits.a_day.value)}</em>}
      </div>
      <div className="lrow">
        <span>
          Most in a month
          {limits.a_month.spent_usd !== null && <span className="of"> · {money(limits.a_month.spent_usd)} spent</span>}
        </span>
        {here ? <MoneyField label="Most the line may spend in a month, in dollars" value={limits.a_month.value} busy={act.busy} save={(value) => void change({ a_month: value })} /> : <em>{limits.a_month.value === null ? "none" : money(limits.a_month.value)}</em>}
      </div>
      <p className="kept">
        <Glyph name="lock" s={13} c={C.mute} /> {kept}
      </p>
      {may.change && may.keptIn && (
        <p className="lacks" data-kept-in>
          <Glyph name="lock" c="var(--mute)" />
          <span>The limits are in the line's file, kept in {may.keptIn}. Change them with a pull request there.</span>
        </p>
      )}
      <ProblemLine problem={act.problem} />
    </section>
  );
}

function TriesCard({ line }: { line: LineDetail }) {
  const { now } = useApp();
  return (
    <section className="card lcard" data-card="tries" aria-label="Its tries">
      <h3>Its tries</h3>
      {line.tries.length === 0 ? (
        <p className="mute" data-empty="tries">
          No try was run. A try shows what Sensei would do with a few issues, and changes nothing on GitHub.
        </p>
      ) : (
        <ul className="lmini">
          {line.tries.map((one) => (
            <li key={one.id} data-try={one.id}>
              <CrateSvg c={C[tryPill(!one.running, one.worked, one.issues).tone]} />
              <Link className="cutline" to={to.try(one.id)} title={one.said}>
                {one.said}
              </Link>
              <span className="mute hn">{moment(one.at, now)}</span>
            </li>
          ))}
        </ul>
      )}
      {line.tried > line.tries.length && (
        <Link className="lnk" to={to.work({ line: line.id, tries: true })}>
          All {line.tried} tries, issue by issue, in Work
        </Link>
      )}
    </section>
  );
}

function RecentCard({ line }: { line: LineDetail }) {
  const { now } = useApp();
  return (
    <section className="card lcard" data-card="recent" aria-label="Its newest issues">
      <h3>Its newest issues</h3>
      {line.recent.length === 0 ? (
        <p className="mute" data-empty="recent">
          It has worked on no issue for real yet. They are listed here once it is on and is given one.
        </p>
      ) : (
        <ul className="lmini">
          {line.recent.map((row: WorkRow) => (
            <li key={row.item.id} data-work={row.result}>
              <CrateSvg c={C[workTone(row)]} />
              <Link className="cutline" to={to.item(row.item.id)} title={row.item.title ?? undefined}>
                <b>{row.item.ref}</b> {row.item.try ? withoutTry(row.words) : row.words}
              </Link>
              <span className="mute hn">{whenWords(since(row.at, now), row.ended === "going")}</span>
            </li>
          ))}
        </ul>
      )}
      {line.recent.length > 0 && (
        <Link className="lnk" to={to.work({ line: line.id })}>
          All its issues in Work
        </Link>
      )}
    </section>
  );
}

/** The page of one line: how it stands and the one thing to do, then the line itself. */
export function LineAbout({ line }: { line: LineDetail }) {
  const may = useMay();
  const { now } = line;
  const tone = line.state === "needs_person" ? " ask" : line.state === "stopped" || line.problems.length > 0 ? " badc" : "";
  return (
    <div className="linep" data-page="line" data-line={line.id}>
      <section className={`card pathc lnow${tone}`} data-line-now={line.state} aria-label="How this line stands">
        <div className="pnow first">
          <div className="pwords">
            <h1 className="qq" data-headline>
              {now.headline}
            </h1>
            <p className="why">{now.means}</p>
          </div>
          <div className="pdo">
            {now.action && (
              <>
                <NextAction action={now.action} line={line.id} name={line.name} />
                <p className="does">{now.action.does}</p>
              </>
            )}
            {now.second && (
              <div className="psecond">
                <NextAction action={now.second} line={line.id} name={line.name} small quiet />
              </div>
            )}
          </div>
        </div>
      </section>
      <div className="floor">
        <Lane line={line} quiet bare />
      </div>
      {/* Said once for the whole page: the cards below show the line and hold nothing to press. */}
      {!may.change && <Cannot words={`You can read this line, not change it. ${may.cannot("change")}`} needs="change" />}
      <div className="lgrid">
        <OnCard line={line} />
        <LimitsCard line={line} />
        <TriesCard line={line} />
        <RecentCard line={line} />
      </div>
      <p className="lchange" data-change>
        <b>Change how it works:</b>
        <Link className="lnk" to={to.line(line.id, "rules")}>
          Its file
        </Link>
        <span className="mute">its steps, what each is told, and what starts it.</span>
        <Link className="lnk" to={to.line(line.id, "may")}>
          What it may do by itself
        </Link>
        {may.change && (
          <Link className="lnk" to={to.start(line.id)}>
            Its setup
          </Link>
        )}
      </p>
    </div>
  );
}
