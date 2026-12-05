/**
 * A station, opened: what it does, what is on it now, what passed today,
 * its small charts, and the controls of the station and of its line. The
 * line's text is edited here too, and saving shows the plan first.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Done, ItemBrief, ItemDone, ItemState, LimitsRequest, LineDetail, LineFileText, Page, StationChart, StationDetail } from "../../shared/api.js";
import type { Problem } from "../../shared/lines.js";
import { withQuery } from "../api.js";
import { Link, useAct, useApp, useLacks, useMay, useOpen, useRead, useWidth } from "../ctx.js";
import { C, Crate, Glyph, Icon, MiniLine, Ring, Spark, toneColor } from "../draw.js";
import { bars } from "../lib/charts.js";
import { count, cut, itemTone, itemWord, lampTone, lineTone, moment, money, percent, since } from "../lib/format.js";
import { lettersIn } from "../lib/layout.js";
import { to, type Route, type StationTab } from "../lib/route.js";
import { Cannot, Chips, Dialog, Help, Lacks, Loading, PageProblem, Pager, ProblemLine, Seg, Switch } from "../ui.js";
import { MayTab } from "./May.js";
import { PlanDialog } from "./parts.js";

type StationRoute = Extract<Route, { page: "station" }>;

const enc = encodeURIComponent;

// ------------------------------------------------------------------ now: the station as a machine

type Bench = StationDetail["on_the_bench"][number];

function QuestionMark({ x, y }: { x: number; y: number }): ReactNode {
  return (
    <g aria-hidden="true">
      <circle cx={x} cy={y} r="18" fill="#fff" stroke={C.ask} strokeWidth="2" />
      <text x={x} y={y + 6} textAnchor="middle" fontSize="18" fontWeight="700" fill="#b3740a">
        ?
      </text>
    </g>
  );
}

function BenchCard({ x, w, item, asks }: { x: number; w: number; item: Bench; asks: boolean }) {
  const open = useOpen();
  const c = asks ? C.ask : C.work;
  const mid = x + w / 2;
  const letters = lettersIn(w - 36, 6.6);
  return (
    <a href={to.item(item.id)} onClick={open(to.item(item.id))} aria-label={`Open ${item.ref}`}>
      <rect x={x} y="64" width={w} height="200" rx="16" fill="#fff" stroke={asks ? "#f3d59a" : "#d9d9e4"} strokeWidth="1.5" />
      <Crate x={x + 18} y={82} c={c} s={18} />
      <text x={x + 44} y="96" className="t13b">
        {item.ref}
      </text>
      {item.tries > 1 && (
        <g transform={`translate(${x + w - 50} 80)`}>
          <title>{count(item.tries, "try", "tries")}</title>
          <rect width="34" height="22" rx="11" fill="#f1efff" />
          <Icon name="loop" x={3} y={3} s={16} c={C.work} />
          <text x="24" y="15" className="t11p" textAnchor="middle">
            {item.tries}
          </text>
        </g>
      )}
      <text x={x + 18} y="120" className="t12m">
        {cut(item.title ?? "", letters)}
      </text>
      <Ring cx={mid} cy={160} r={26} share={asks ? 1 : (item.progress ?? 0.25)} c={c} />
      {asks ? (
        <Icon name="review" x={mid - 10} y={150} c={c} />
      ) : (
        <g className="spin" style={{ transformOrigin: `${mid}px 160px` }}>
          <Icon name="build" x={mid - 10} y={150} c={c} />
        </g>
      )}
      <text x={mid} y="206" className="t12" textAnchor="middle">
        {cut(asks ? "Waits for a person" : (item.doing ?? "Working"), letters + 2)}
      </text>
      <Icon name="clock" x={x + 22} y={224} s={16} c={C.mute} />
      <text x={x + 42} y="236" className="t12m">
        {item.minutes} min
      </text>
      <Icon name="coin" x={x + w - 84} y={224} s={16} c={C.mute} />
      <text x={x + w - 64} y="236" className="t12m">
        {money(item.cost_usd)}
      </text>
    </a>
  );
}

function Machine({ detail }: { detail: StationDetail }) {
  const open = useOpen();
  const [ref, width] = useWidth<HTMLDivElement>();
  const { station } = detail;
  const asks = station.kind === "person";
  const tone = lampTone(station.lamp);
  const left = 100;
  const right = 112;
  const room = Math.max(120, width - left - right - 56);
  const shown = detail.on_the_bench.slice(0, room >= 660 ? 3 : room >= 420 ? 2 : 1);
  // An item that asked a person a question waits beside the station until it is answered.
  // The one that waits for you comes before one that waits for someone else.
  const asking = detail.waiting.find((item) => item.state === "needs_person" && !item.waits_for?.name) ?? detail.waiting.find((item) => item.state === "needs_person");
  const askingWho = asking?.waits_for?.name ?? null;
  const many = Math.max(1, shown.length);
  const w = Math.min(222, Math.floor((room - (many - 1) * 12) / many));
  const start = left + 30 + Math.max(0, (room - (many * w + (many - 1) * 12)) / 2);
  const passedX = width - right + 6;
  const arrow = (x: number): ReactNode => <path d={`M${x} 164h18m-6-6 6 6-6 6`} fill="none" stroke={C.idle} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />;
  return (
    <div className="machine" ref={ref}>
      <div className="what">
        <span className="t">
          <i className="lampdot" style={{ background: C[tone], color: C[tone] }} />
          {station.name}
        </span>
        <p>
          {[station.does, station.passes_when ? `It passes when ${station.passes_when}.` : null].filter(Boolean).join(" ") ||
            (asks ? "A person looks at the change before anything is pushed." : "")}
        </p>
      </div>
      {width > 0 && (
        <svg width={width} height="280" viewBox={`0 0 ${width} 280`} role="group" aria-label={`${station.name}: ${detail.waiting.length} waiting, ${detail.on_the_bench.length} on it, ${detail.passed.today} passed today`}>
          <text x="24" y="52" className="t11">
            WAITING
          </text>
          {detail.waiting.slice(0, 5).map((item, at) => (
            <a key={item.id} href={to.item(item.id)} onClick={open(to.item(item.id))} aria-label={item.waits_for?.name ? `Open ${item.ref}, which waits for ${item.waits_for.name}` : `Open ${item.ref}`}>
              {item.waits_for?.name && <title>{`${item.ref} waits for ${item.waits_for.name}`}</title>}
              <Crate x={24} y={64 + at * 30} c={item.state === "needs_person" ? C.ask : C.idle} s={20} />
              <text x="52" y={79 + at * 30} className="t12m">
                {item.ref}
              </text>
            </a>
          ))}
          {detail.waiting.length === 0 && (
            <text x="24" y="79" className="t12m">
              none
            </text>
          )}
          {detail.waiting.length > 5 && (
            <text x="24" y={79 + 5 * 30} className="t12m">
              +{detail.waiting.length - 5} more
            </text>
          )}
          {arrow(left)}
          {shown.map((item, at) => (
            <BenchCard key={item.id} x={start + at * (w + 12)} w={w} item={item} asks={asks} />
          ))}
          {shown.length === 0 && !asking && (
            <>
              <rect x={start} y="64" width={w} height="200" rx="16" fill="#fff" stroke={C.idle} strokeWidth="1.5" strokeDasharray="5 5" />
              <text x={start + w / 2} y="168" className="t12m" textAnchor="middle">
                Nothing is on it now.
              </text>
            </>
          )}
          {shown.length === 0 && asking && (
            <>
              <rect x={start} y="64" width={w} height="200" rx="16" fill="#fffaf0" stroke={C.ask} strokeWidth="1.5" />
              <QuestionMark x={start + w / 2} y={128} />
              <text x={start + w / 2} y="176" className="t13b" textAnchor="middle">
                {askingWho ? cut(`${asking.ref} waits for ${askingWho}.`, lettersIn(w - 16, 7.4)) : `${asking.ref} waits for an answer.`}
              </text>
              <a href={to.needsYou(asking.id)} onClick={open(to.needsYou(asking.id))}>
                <text x={start + w / 2} y="200" className="t12p" textAnchor="middle" data-waits-for={askingWho ?? "you"}>
                  {askingWho ? "Open it" : "Answer it"}
                </text>
              </a>
            </>
          )}
          {detail.on_the_bench.length > shown.length && (
            <text x={start + many * (w + 12) - 12} y="278" className="t11" textAnchor="end">
              +{detail.on_the_bench.length - shown.length} more on it
            </text>
          )}
          {arrow(width - right - 26)}
          <text x={passedX} y="52" className="t11">
            PASSED TODAY
          </text>
          {Array.from({ length: Math.min(detail.passed.today, 9) }, (_, at) => (
            <Crate key={at} x={passedX + (at % 3) * 24} y={64 + Math.floor(at / 3) * 24} c={C.done} s={18} />
          ))}
          <text x={passedX} y={detail.passed.today > 0 ? 154 : 79} className="t12m">
            {detail.passed.today > 9 ? `${detail.passed.today} in all` : detail.passed.today === 0 ? "none" : `${detail.passed.today}`}
          </text>
          <text x={passedX} y="186" className="t11">
            SENT BACK
          </text>
          {Array.from({ length: Math.min(detail.sent_back.today, 3) }, (_, at) => (
            <Crate key={at} x={passedX + at * 24} y={198} c={C.ask} s={18} />
          ))}
          <text x={passedX} y={detail.sent_back.today > 0 ? 236 : 213} className="t12m">
            {detail.sent_back.today === 0 ? "none" : `${detail.sent_back.today}`}
          </text>
        </svg>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ controls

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

function SendDialog({ line, issues, onClose }: { line: string; issues: boolean; onClose(): void }) {
  const { say } = useApp();
  const act = useAct();
  const [number, setNumber] = useState("");
  const lacks = useLacks("sources");
  const send = async (): Promise<void> => {
    const done = await act.run<ItemDone>("POST", `/api/lines/${enc(line)}/send`, issues ? { issue: Number(number) } : {});
    if (!done) return;
    say(done.sentence);
    onClose();
  };
  return (
    <Dialog
      title="Send an item by hand"
      name="send"
      onClose={onClose}
      buttons={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Not now
          </button>
          <button type="submit" form="send-form" className="btn primary" disabled={act.busy || (issues && !/^\d+$/.test(number))}>
            Send it
          </button>
        </>
      }
    >
      <form
        id="send-form"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        {issues ? (
          <label className="field">
            <span>The number of the issue</span>
            <input data-first inputMode="numeric" value={number} placeholder="482" onChange={(event) => setNumber(event.target.value.replace(/\D/g, ""))} />
          </label>
        ) : (
          <p className="say">The line starts one item now.</p>
        )}
        <Lacks sentence={lacks} />
        <ProblemLine problem={act.problem} />
      </form>
    </Dialog>
  );
}

const MAY_WORDS: Record<string, string> = {
  open_pull_requests: "It may open pull requests.",
  propose_only: "It only proposes. It opens nothing.",
};

function Controls({ line, detail }: { line: LineDetail; detail: StationDetail }) {
  const { say } = useApp();
  const may = useMay();
  // The limits are part of the line's text, so they are changed where the text is kept.
  const limitsHere = may.change && !may.keptIn;
  const act = useAct();
  const [dialog, setDialog] = useState<"send" | "plan" | null>(null);
  const lacks = useLacks("step_policy");
  const { limits } = detail.controls;
  const onSensei = line.state !== "off" && line.state !== "not_pushed";

  const change = async (limit: LimitsRequest): Promise<void> => {
    const done = await act.run<Done>("PATCH", `/api/lines/${enc(line.id)}/limits`, limit);
    if (done) say(done.sentence);
  };
  const run = async (on: boolean): Promise<void> => {
    const done = await act.run<Done>("POST", `/api/lines/${enc(line.id)}/${on ? "resume" : "pause"}`);
    if (done) say(done.sentence);
  };
  const atOnce = limits.at_once.value ?? 1;
  const keepers = [limits.at_once, limits.an_item, limits.a_day, limits.a_month];
  const kept = keepers.every((limit) => limit.kept_by === "sensei" || limit.value === null) ? "Limits are kept by Sensei." : "Some limits are kept by Genba, only while it runs.";

  return (
    <aside className="ctl" aria-label="Controls">
      <h3>Controls</h3>
      {onSensei ? (
        <div className="row">
          <span>Running</span>
          {may.change ? <Switch on={detail.controls.running} label="The line is running" disabled={act.busy} change={(on) => void run(on)} /> : <em>{detail.controls.running ? "Yes" : "No"}</em>}
        </div>
      ) : (
        <div className="row">
          <span>{lineTone(line.state).word}</span>
          {may.change && (
            <button type="button" className="btn small primary" onClick={() => setDialog("plan")}>
              Turn it on
            </button>
          )}
        </div>
      )}
      <div className="row">
        <span>At once</span>
        {limitsHere ? (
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
      <div className="row">
        <span>Most an item may cost</span>
        {limitsHere ? (
          <MoneyField label="Most an item may cost, in dollars" value={limits.an_item.value} busy={act.busy} save={(value) => void change({ an_item: value })} />
        ) : (
          <em>{limits.an_item.value === null ? "none" : money(limits.an_item.value)}</em>
        )}
      </div>
      <div className="row">
        <span>
          Most in a day
          {limits.a_day.spent_usd !== null && <span className="of"> · {money(limits.a_day.spent_usd)} spent</span>}
        </span>
        {limitsHere ? (
          <MoneyField label="Most the line may spend in a day, in dollars" value={limits.a_day.value} busy={act.busy} save={(value) => void change({ a_day: value })} />
        ) : (
          <em>{limits.a_day.value === null ? "none" : money(limits.a_day.value)}</em>
        )}
      </div>
      <div className="row">
        <span>A person is asked first</span>
        <em>{detail.controls.asks_a_person ? "Yes" : "No"}</em>
      </div>
      {may.answer && (
        <button type="button" className="btn wide" disabled={!onSensei} onClick={() => setDialog("send")}>
          <Glyph name="plus" s={14} w={2} /> Send an item by hand
        </button>
      )}
      <p className="kept">
        <Glyph name="lock" s={13} c={C.mute} /> {kept}
        <span className="help left">
          <Help label="How each limit is kept">
            {keepers.map((limit) => (
              <span key={limit.sentence} style={{ display: "block", marginBottom: 4 }}>
                {limit.sentence}
              </span>
            ))}
            {line.may && <span style={{ display: "block" }}>{MAY_WORDS[line.may]}</span>}
          </Help>
        </span>
      </p>
      <Lacks sentence={lacks} />
      {may.change && may.keptIn && (
        <p className="lacks" data-kept-in>
          <Glyph name="lock" c="var(--mute)" />
          <span>The limits are in the line's text, kept in {may.keptIn}. Change them with a pull request there.</span>
        </p>
      )}
      <Cannot words={may.cannot(may.answer ? "change" : "answer")} needs={may.answer ? "change" : "answer"} />
      <ProblemLine problem={act.problem} />
      {dialog === "send" && <SendDialog line={line.id} issues={line.source.kind === "github"} onClose={() => setDialog(null)} />}
      {dialog === "plan" && <PlanDialog line={line.id} name={line.name} onClose={() => setDialog(null)} />}
    </aside>
  );
}

// ------------------------------------------------------------------ charts

const known = (chart: StationChart): boolean => chart.series.some((value) => value !== null);

function Charts({ detail }: { detail: StationDetail }) {
  const { charts } = detail;
  const most = Math.max(1, ...charts.why_it_sends_back.map((one) => one.count));
  return (
    <>
      <div className="charts">
        <div className="card">
          <h4>Passes</h4>
          {known(charts.passes) ? (
            <svg width="250" height="92" viewBox="0 0 250 92" role="img" aria-label={`${percent(charts.passes.typical)} of items pass`}>
              <Ring cx={46} cy={46} r={32} share={charts.passes.typical ?? 0} c={C.done} w={9} />
              <text x="46" y="52" textAnchor="middle" className="t18b">
                {percent(charts.passes.typical)}
              </text>
              <g transform="translate(104 22)">
                <Spark values={charts.passes.series} tone="done" w={136} h={50} label="The share that passed on each of the last seven days" />
              </g>
            </svg>
          ) : (
            <p className="nothing">Nothing to count yet.</p>
          )}
        </div>
        <div className="card">
          <h4>
            Time for an item {charts.minutes_for_an_item.typical !== null && <em>{Math.round(charts.minutes_for_an_item.typical)} min</em>}
          </h4>
          {known(charts.minutes_for_an_item) ? (
            <svg width="250" height="92" viewBox="0 0 250 92" role="img" aria-label="Minutes for an item on each of the last seven days">
              <g transform="translate(6 26)">
                {bars(charts.minutes_for_an_item.series, 236, 58).map((bar) => (
                  <rect key={bar.at} x={bar.x} y={bar.y} width={bar.w} height={bar.h} rx="3" fill={C.work} opacity={bar.at === charts.minutes_for_an_item.series.length - 1 ? 1 : 0.45} />
                ))}
              </g>
            </svg>
          ) : (
            <p className="nothing">Nothing to count yet.</p>
          )}
        </div>
        <div className="card">
          <h4>Cost of an item {charts.cost_of_an_item.typical !== null && <em>{money(Math.round(charts.cost_of_an_item.typical * 100) / 100)}</em>}</h4>
          {known(charts.cost_of_an_item) ? (
            <svg width="250" height="92" viewBox="0 0 250 92" role="img" aria-label="Cost of an item on each of the last seven days">
              <g transform="translate(6 22)">
                <Spark values={charts.cost_of_an_item.series} tone="work" w={236} h={62} label="The cost of an item on each of the last seven days" />
              </g>
            </svg>
          ) : (
            <p className="nothing">Nothing to count yet.</p>
          )}
        </div>
        <div className="card">
          <h4>Why it sends back</h4>
          {charts.why_it_sends_back.length === 0 && <p className="nothing">It sent nothing back.</p>}
          {charts.why_it_sends_back.slice(0, 3).map((one) => (
            <div className="hb" key={one.why} title={`${one.why}: ${one.count}`}>
              <span>{one.why}</span>
              <i style={{ width: `${Math.max(8, (one.count / most) * 100)}%` }} />
            </div>
          ))}
        </div>
      </div>
      <p className="built">Built from the {count(charts.built_from, "item")} Genba has read. Each chart shows the last seven days.</p>
    </>
  );
}

// ------------------------------------------------------------------ history: the items

const STATES: { id: "all" | ItemState; name: string }[] = [
  { id: "all", name: "All" },
  { id: "working", name: "Working" },
  { id: "needs_person", name: "Wait for a person" },
  { id: "out", name: "Came out" },
  { id: "sent_back", name: "Sent back" },
  { id: "failed", name: "Failed" },
];

const PAGE = 20;

function History({ line, station }: { line: LineDetail; station: string | null }) {
  const { now } = useApp();
  const [state, setState] = useState<"all" | ItemState>("all");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  const [cursors, setCursors] = useState<string[]>([]);
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(typed.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [typed]);
  useEffect(() => setCursors([]), [state, q, station]);
  const items = useRead<Page<ItemBrief>>(
    withQuery(`/api/lines/${enc(line.id)}/items`, { limit: PAGE, station, state: state === "all" ? null : state, q, cursor: cursors[cursors.length - 1] }),
    [`line:${line.id}`],
  );
  const names = new Map(line.stations.map((one) => [one.id, one.name]));
  return (
    <div className="list">
      <div className="list-tools">
        <Chips<"all" | ItemState> label="Which items to show" choices={STATES} on={state} pick={setState} />
        <input className="find" type="search" placeholder="Find an item" aria-label="Find an item by its number or its title" value={typed} onChange={(event) => setTyped(event.target.value)} />
      </div>
      <ProblemLine problem={items.problem} retry={items.reload} />
      {items.data && items.data.items.length === 0 && <p className="nothing" style={{ padding: "18px" }}>No item fits that.</p>}
      <ul className="rows">
        {(items.data?.items ?? []).map((item) => (
          <li key={item.id} style={{ gridTemplateColumns: "64px minmax(0, 1fr) 150px 90px 64px 96px" }}>
            <Link className="ref" to={to.item(item.id)}>
              {item.ref}
            </Link>
            <span className="ttl">{item.title}</span>
            <span>
              <span className={`pill ${itemTone(item.state)}`}>{itemWord(item.state)}</span>
            </span>
            <span className="mute ttl">{item.station ? (names.get(item.station) ?? item.station) : ""}</span>
            <span className="num">{money(item.cost_usd)}</span>
            <span className="num">{item.finished_at ? moment(item.finished_at, now) : (since(item.started_at, now) ?? "")}</span>
          </li>
        ))}
      </ul>
      {items.data && (
        <Pager
          from={cursors.length * PAGE}
          shown={items.data.items.length}
          total={items.data.total}
          unit="items"
          back={cursors.length > 0 ? () => setCursors(cursors.slice(0, -1)) : null}
          next={items.data.next ? () => setCursors([...cursors, items.data?.next as string]) : null}
        />
      )}
    </div>
  );
}

// ------------------------------------------------------------------ rules: the line's text

function Editor({ line }: { line: LineDetail }) {
  const { say, go, now } = useApp();
  const may = useMay();
  const file = useRead<LineFileText>(`/api/lines/${enc(line.id)}/file`, [`line:${line.id}`]);
  const save = useAct();
  const act = useAct();
  const [text, setText] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [dialog, setDialog] = useState<"plan" | "remove" | null>(null);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const gutter = useRef<HTMLDivElement | null>(null);
  const saved = file.data?.text ?? null;
  const shown = text ?? saved ?? "";
  const dirty = text !== null && text !== saved;
  // What is on disk is shown until the person types. A change on disk replaces it only while nothing was typed.
  useEffect(() => {
    if (!dirty && file.data) {
      setText(null);
      setProblems(file.data.problems);
    }
    // Only a new text on disk matters here.
  }, [file.data]);

  const lines = useMemo(() => shown.split("\n").length, [shown]);
  const bad = new Set(problems.map((problem) => problem.line).filter((one): one is number => one !== null));
  const jump = (to: number | null): void => {
    const field = area.current;
    if (!field || to === null) return;
    const rows = shown.split("\n");
    const start = rows.slice(0, to - 1).reduce((sum, row) => sum + row.length + 1, 0);
    field.focus();
    field.setSelectionRange(start, start + (rows[to - 1]?.length ?? 0));
    field.scrollTop = Math.max(0, (to - 4) * 19);
  };
  const store = async (): Promise<void> => {
    const done = await save.run<LineFileText>("PUT", `/api/lines/${enc(line.id)}/file`, { text: shown });
    if (!done) return;
    setText(null);
    setProblems(done.problems);
    file.reload();
    say("Saved. Nothing has changed on Sensei yet.");
    setDialog("plan");
  };
  useEffect(() => {
    if (save.problem) setProblems(save.problem.problems);
  }, [save.problem]);

  const onSensei = line.state !== "off" && line.state !== "not_pushed";
  const keptIn = file.data?.kept_in ?? null;
  // The text is changed here only by someone who changes lines, and only when it is kept here.
  const writes = may.change && keptIn === null;
  const notes = file.data?.notes ?? [];
  const asks = file.data?.asks ?? [];
  const starts = line.source.label ? `${line.source.text}, label ${line.source.label}` : line.source.text;

  return (
    <div className="editor">
      <div>
        {!file.data && file.loading && <Loading what="Reading the line's text" />}
        <ProblemLine problem={file.problem} retry={file.reload} />
        {file.data && (
          <div className="code">
            <div className="gutter" ref={gutter} aria-hidden="true">
              {Array.from({ length: lines }, (_, at) => (
                <b key={at} className={bad.has(at + 1) ? "bad" : undefined}>
                  {at + 1}
                </b>
              ))}
            </div>
            <textarea
              ref={area}
              aria-label={`The text of ${line.name}`}
              spellCheck={false}
              value={shown}
              readOnly={!writes}
              onChange={(event) => writes && setText(event.target.value)}
              onScroll={(event) => {
                if (gutter.current) gutter.current.scrollTop = (event.target as HTMLTextAreaElement).scrollTop;
              }}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                  event.preventDefault();
                  if (dirty && writes) void store();
                }
              }}
            />
          </div>
        )}
      </div>
      <div className="side">
        <div className="card">
          <h3>
            The line's text
            <Help>
              {keptIn
                ? "The line is this text. Genba reads it from the repository every minute, and a line that is on follows it by itself. A line that is new is turned on here once."
                : "The line is this text. Saving it changes nothing on Sensei: Genba shows the plan first, and you turn it on from there. Genba reads the text again when it changes on disk."}
            </Help>
          </h3>
          {problems.length > 0 ? (
            <ul className="probs" aria-label="What is wrong in the text">
              {problems.map((problem, at) => (
                <li key={at}>
                  {problem.line !== null ? (
                    <button type="button" onClick={() => jump(problem.line)}>
                      Line {problem.line}
                    </button>
                  ) : (
                    <span>All of it</span>
                  )}
                  <span>{problem.sentence}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mute" style={{ marginBottom: 12 }}>
              {dirty ? "Changed here, not saved yet." : line.sync.sentence}
            </p>
          )}
          {notes.length > 0 && (
            <ul className="notes" data-notes aria-label="What to know about the text">
              {notes.map((note, at) => (
                <li key={at}>
                  {note.line !== null && (
                    <button type="button" className="lnk" onClick={() => jump(note.line)}>
                      Line {note.line}
                    </button>
                  )}{" "}
                  {note.sentence}
                </li>
              ))}
            </ul>
          )}
          {keptIn && (
            <p className="lacks" data-kept-in>
              <Glyph name="lock" c="var(--mute)" />
              <span>{keptIn}</span>
            </p>
          )}
          {save.problem && save.problem.problems.length === 0 && <ProblemLine problem={save.problem} />}
          <Cannot words={may.cannot("change")} needs="change" />
          {may.change && (
            <div className="row-btns" style={{ justifyContent: "flex-start" }}>
              {writes && (
                <button type="button" className="btn primary" disabled={!dirty || save.busy} onClick={() => void store()}>
                  Save and see the plan
                </button>
              )}
              {dirty && (
                <button type="button" className="btn" onClick={() => setText(null)}>
                  Undo
                </button>
              )}
              {!dirty && (
                <button type="button" className={writes ? "btn" : "btn primary"} onClick={() => setDialog("plan")}>
                  {onSensei ? "See the plan" : "Turn it on"}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="card" style={{ marginTop: 12 }}>
          <dl className="facts">
            <dt>Kept in</dt>
            <dd className="mono">{line.file ?? "Sensei only"}</dd>
            <dt>Starts from</dt>
            <dd>{starts}</dd>
            <dt>It may</dt>
            <dd>{line.may === "open_pull_requests" ? "open pull requests" : line.may === "propose_only" ? "only propose" : "not known"}</dd>
            {asks.length > 0 && (
              <>
                <dt>It asks</dt>
                <dd data-asks>
                  {asks.map((ask, at) => (
                    <span key={at} className="asked-who">
                      <Glyph name="review" s={14} c={ask.found ? C.ask : C.mute} />
                      {ask.who}
                      <span className="mute">{ask.station === null ? "for the whole line" : `at ${ask.station}`}</span>
                    </span>
                  ))}
                </dd>
              </>
            )}
          </dl>
          <div className="row-btns" style={{ justifyContent: "flex-start", marginTop: 12 }}>
            {!may.change ? null : onSensei ? (
              <button
                type="button"
                className="btn small"
                disabled={act.busy}
                onClick={async () => {
                  const done = await act.run<Done>("POST", `/api/lines/${enc(line.id)}/off`);
                  if (done) say(done.sentence);
                }}
              >
                Turn it off
              </button>
            ) : keptIn === null ? (
              <button type="button" className="btn small danger" onClick={() => setDialog("remove")}>
                Remove this line
              </button>
            ) : null}
          </div>
          <ProblemLine problem={act.problem} />
        </div>
        {line.history.length > 0 && (
          <div className="card" style={{ marginTop: 12 }}>
            <h4>What was done to the line</h4>
            <ul className="hist">
              {line.history.slice(0, 5).map((one, at) => (
                <li key={at}>
                  <time dateTime={one.at}>{moment(one.at, now)}</time>
                  <span>{one.sentence}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {dialog === "plan" && <PlanDialog line={line.id} name={line.name} onClose={() => setDialog(null)} />}
      {dialog === "remove" && (
        <Dialog
          title={`Remove ${line.name}?`}
          name="remove"
          onClose={() => setDialog(null)}
          buttons={
            <>
              <button type="button" className="btn" data-first onClick={() => setDialog(null)}>
                Keep it
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={act.busy}
                onClick={async () => {
                  const done = await act.run<Done>("DELETE", `/api/lines/${enc(line.id)}`);
                  if (!done) return;
                  say(done.sentence);
                  go(to.floor());
                }}
              >
                Remove it
              </button>
            </>
          }
        >
          <p className="say">Its text ({line.file}) is removed from this folder.</p>
          <p className="mute">What it made on Sensei stays there, so its items can still be read.</p>
          <ProblemLine problem={act.problem} />
        </Dialog>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ the page

export function StationPage({ route }: { route: StationRoute }) {
  const { go } = useApp();
  const open = useOpen();
  const line = useRead<LineDetail>(`/api/lines/${enc(route.line)}`, [`line:${route.line}`, "floor"]);
  const first = line.data?.stations[0]?.id ?? null;
  const station = route.station ?? (route.tab === "now" ? first : null);
  const detail = useRead<StationDetail>(station && route.tab === "now" ? `/api/lines/${enc(route.line)}/stations/${enc(station)}` : null, [`line:${route.line}`]);
  const [crumbs, width] = useWidth<HTMLDivElement>();

  useEffect(() => {
    // A line opened on "now" with no station named shows its first one.
    if (route.station === null && route.tab === "now" && first) go(to.station(route.line, first), { replace: true });
  }, [route.station, route.tab, route.line, first, go]);

  if (!line.data) return line.problem ? <PageProblem problem={line.problem} retry={line.reload} /> : <Loading what="Reading the line" />;
  const found = line.data;
  const here = found.stations.find((one) => one.id === station) ?? null;
  const tabTo = (tab: StationTab): string => (station ? to.station(route.line, station, tab) : tab === "now" && first ? to.station(route.line, first) : to.line(route.line, tab));
  const miniW = Math.max(0, Math.min(560, width - 590));
  const lineDrawn = miniW >= 260;

  return (
    <>
      <div className="crumbs" ref={crumbs}>
        <Link to={to.floor()}>Floor</Link>
        <b>›</b>
        {here ? <Link to={to.line(found.id)}>{found.name}</Link> : <span>{found.name}</span>}
        {here && (
          <>
            <b>›</b>
            <span>{here.name}</span>
          </>
        )}
        {lineDrawn && (
          <div className="mini">
            <MiniLine
              width={miniW}
              stations={found.stations}
              kind={found.source.kind}
              selected={station}
              tones={found.stations.map((one) => (one.lamp === "idle" ? null : lampTone(one.lamp)))}
              link={(at, drawn) => {
                const one = found.stations[at];
                const where = to.station(found.id, one.id, route.tab);
                return (
                  <a href={where} onClick={open(where)} aria-current={one.id === station ? "page" : undefined} aria-label={`${one.name}: ${one.on > 0 ? `${one.on} on it` : "nothing on it"}`}>
                    {drawn}
                  </a>
                );
              }}
            />
          </div>
        )}
        <Seg
          label="What to show of this station"
          on={route.tab}
          tabs={[
            { id: "now", name: "Now", to: tabTo("now") },
            { id: "history", name: "History", to: tabTo("history") },
            { id: "may", name: "May do", to: tabTo("may") },
            { id: "rules", name: "Rules", to: tabTo("rules") },
          ]}
        />
      </div>
      {found.stations.length > 1 && route.tab !== "rules" && route.tab !== "may" && (!lineDrawn || route.tab === "history") && (
        <nav className="pick" aria-label="The stations of this line" style={{ marginBottom: 12 }}>
          {/* With room for it the line itself is drawn above, and its stations are the way to the others. */}
          {(lineDrawn ? [] : found.stations).map((one) => (
            <Link key={one.id} className={`chipp${one.id === station ? " on" : ""}`} aria-current={one.id === station ? "page" : undefined} to={to.station(found.id, one.id, route.tab)}>
              <StationDot c={toneColor(lampTone(one.lamp))} /> {one.name}
              {one.on > 0 ? ` ${one.on}` : ""}
            </Link>
          ))}
          {route.tab === "history" && station && (
            <Link className="chipp" to={to.line(found.id, "history")}>
              Every station
            </Link>
          )}
        </nav>
      )}
      {route.tab === "now" &&
        (detail.data ? (
          <>
            <div className="open">
              <Machine detail={detail.data} />
              <Controls line={found} detail={detail.data} />
            </div>
            <Charts detail={detail.data} />
          </>
        ) : detail.problem ? (
          <PageProblem problem={detail.problem} retry={detail.reload} />
        ) : (
          <Loading what="Reading the station" />
        ))}
      {route.tab === "history" && <History line={found} station={station} />}
      {route.tab === "may" && <MayTab line={found} />}
      {route.tab === "rules" && <Editor line={found} />}
    </>
  );
}

function StationDot({ c }: { c: string }) {
  return (
    <svg className="glyph" width="9" height="9" viewBox="0 0 9 9" aria-hidden="true">
      <circle cx="4.5" cy="4.5" r="4.5" fill={c} />
    </svg>
  );
}
