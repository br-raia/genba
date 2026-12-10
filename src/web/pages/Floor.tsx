/**
 * The lines as Home and Lines draw them. While they are few each is drawn
 * in full: where its work comes in, the belt, its steps with what is at
 * each, and where the work goes out. With more lines than fit, they are
 * sorted by what needs someone.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { FloorLine, FloorResponse, FloorStation, ItemBrief, LineState } from "../../shared/api.js";
import { Link, useApp, useMay, useOpen, useWidth } from "../ctx.js";
import { C, Crate, CrateSvg, LinePicture, MarkSvg, Spark, toneColor } from "../draw.js";
import { count, itemTone, lineTone, since } from "../lib/format.js";
import { laneLayout, moves, moveX, queueSpots, type LaneLayout, type Places } from "../lib/layout.js";
import { href, to, type Route } from "../lib/route.js";
import { tell, type TellDo } from "../lib/tell.js";
import { Pager } from "../ui.js";
import { ResumeButton } from "./May.js";
import { PlanDialog, Strip } from "./parts.js";

type FloorRoute = Extract<Route, { page: "floor" }>;

export const PAGE = 60;

function TellButton({ line, button, small = true, quiet = false, onPlan }: { line: FloorLine; button: TellDo; small?: boolean; quiet?: boolean; onPlan(): void }) {
  const size = small ? "btn small" : "btn";
  const may = useMay();
  if (button === "answer") {
    // What waits for someone else is not yours to do: the way to it is there, and it is not the main thing.
    // Nor is it the main thing when the page already has one: `quiet`.
    const yours = line.needs?.for_you !== false && !quiet;
    return (
      <Link className={yours ? `${size} primary` : size} to={to.needsYou(line.needs?.item?.id ?? null)}>
        {line.needs?.for_you !== false ? "Answer" : "Open it"}
      </Link>
    );
  }
  if (button === "resume") {
    const last = line.stopped?.items[0];
    return (
      <>
        {last && (
          <Link className={size} to={to.item(last.id)}>
            Look at {last.ref}
          </Link>
        )}
        {may.change && <ResumeButton line={line.id} size={small ? "small" : ""} quiet={quiet} />}
      </>
    );
  }
  if (button === "offer") {
    return (
      <Link className={size} to={to.line(line.id, "may")}>
        See the offer
      </Link>
    );
  }
  if (button === "merge") {
    const yours = line.merges?.for_other === undefined && !quiet;
    return (
      <Link className={yours ? `${size} primary` : size} to={to.needsYou(line.merges?.first ?? null)}>
        {line.merges?.for_other === undefined ? (line.merges?.to_allow === 1 ? "See the merge" : "See the merges") : "Open it"}
      </Link>
    );
  }
  if (button === "lowered") {
    return (
      <Link className={size} to={to.line(line.id, "may")}>
        See why
      </Link>
    );
  }
  if (button === "why") {
    return (
      <Link className={size} to={to.needsYou(line.id)}>
        See why
      </Link>
    );
  }
  if (button === "fix") {
    if (!may.writes) return null;
    return (
      <Link className={size} to={to.line(line.id, "rules")}>
        Fix its file
      </Link>
    );
  }
  if (button === "plan") {
    // The plan is for whoever turns lines on.
    if (!may.change) return null;
    return (
      <button type="button" className={size} onClick={onPlan}>
        {line.state === "not_pushed" || line.state === "off" ? "Turn it on" : "See the plan"}
      </button>
    );
  }
  return null;
}

interface Traveller {
  key: string;
  from: number;
  to: number;
  c: string;
}

function placesOf(line: FloorLine): Places {
  const places = new Map<string, number>();
  line.stations.forEach((station, at) => station.items.forEach((item) => places.set(item.id, at)));
  return places;
}

/** The boxes that travel along the belt when an item's run moves on. */
function useTravellers(line: FloorLine, layout: LaneLayout | null): Traveller[] {
  const [travellers, setTravellers] = useState<Traveller[]>([]);
  const before = useRef<{ places: Places; out: number } | null>(null);
  const serial = useRef(0);
  useEffect(() => {
    const places = placesOf(line);
    const was = before.current;
    before.current = { places, out: line.out_today };
    if (!was || !layout) return;
    const moved = moves(was.places, places, line.out_today > was.out).map((move) => {
      serial.current += 1;
      return { key: `${move.id}-${serial.current}`, from: moveX(layout, move.from), to: moveX(layout, move.to), c: move.to === "out" ? C.done : C.work };
    });
    if (moved.length === 0) return;
    setTravellers((now) => [...now, ...moved]);
    const keys = new Set(moved.map((one) => one.key));
    const timer = window.setTimeout(() => setTravellers((now) => now.filter((one) => !keys.has(one.key))), 1400);
    return () => window.clearTimeout(timer);
    // Only what the line holds matters here: the layout is read as it is when the line changes.
  }, [line]);
  return travellers;
}

/**
 * One line, drawn in full. `quiet`: the page has its one main button
 * already, so the lane's is drawn as a plain one. `bare`: the page says the
 * line's state itself, so the lane is the picture only.
 */
export function Lane({ line, quiet = false, bare = false }: { line: FloorLine; quiet?: boolean; bare?: boolean }) {
  const { now } = useApp();
  const open = useOpen();
  const [ref, width] = useWidth<HTMLDivElement>();
  const [plan, setPlan] = useState(false);
  const layout = useMemo(() => (width > 0 ? laneLayout(width, line.stations.length) : null), [width, line.stations.length]);
  const travellers = useTravellers(line, layout);
  const state = lineTone(line.state, line.paused?.by ?? null);
  const said = tell(line);
  const off = line.state === "stopped" || line.state === "off" || line.state === "not_pushed";
  const waited = said?.button === "answer" || said?.button === "why" || said?.button === "resume" ? since(line.needs?.since ?? line.paused?.since, now) : null;
  // What a stopped line says is said at the station that stopped: the sentence points up at it.
  const stoppedAt = line.stopped && layout ? layout.stations[line.stations.findIndex((station) => station.id === line.stopped?.station)] : undefined;

  const link = (station: FloorStation, drawn: ReactNode) => (
    <a href={to.station(line.id, station.id)} onClick={open(to.station(line.id, station.id))} aria-label={`Open the step ${station.name} of ${line.name}`}>
      {drawn}
    </a>
  );
  const waiting: { item: ItemBrief; x: number }[] = [];
  if (layout) {
    line.stations.forEach((station, at) => {
      const queued = station.items.filter((item) => item.state === "waiting_to_start");
      queueSpots(layout, at, queued.length).forEach((x, index) => waiting.push({ item: queued[index], x }));
    });
  }

  return (
    <section className={`lane${off ? " off" : ""}${bare ? " bare" : ""}`} data-line={line.id} data-state={line.state} aria-label={bare ? `What ${line.name} does` : line.name}>
      <div className="who">
        {bare ? (
          <span className="nm">What it does</span>
        ) : (
          <Link className="nm" to={to.line(line.id)}>
            {line.name}
          </Link>
        )}
        {/* On the line's own page the headline says how it stands, so the picture does not say it again. */}
        {!bare && <div className={`pill ${state.tone}`}>{state.word}</div>}
        <div className="sp">
          <Spark values={line.week} tone={line.state === "stopped" ? "bad" : "done"} label={`Done on each of the last seven days: ${line.week.join(", ")}`} />
          <span>
            <b>{line.out_today}</b> done today
          </span>
        </div>
      </div>
      <div className="view" ref={ref}>
        {layout && (
          <LinePicture
            layout={layout}
            source={line.source}
            stations={line.stations}
            atOnce={line.limits.at_once.value ?? 3}
            out={line.out_today}
            outWord="done today"
            off={off}
            link={link}
            label={`${line.name}: ${line.sentence}`}
          >
            {waiting.map(({ item, x }) => (
              <a key={item.id} href={to.item(item.id)} onClick={open(to.item(item.id))} aria-label={`${item.ref} waits to start`}>
                <title>{`${item.ref} ${item.title ?? ""}: waits to start`}</title>
                <Crate x={x} y={layout.belt.y - 14} c={toneColor(itemTone(item.state))} />
              </a>
            ))}
            {travellers.map((one) => (
              <g key={one.key} className="travel" style={{ "--from": `${one.from}px`, "--to": `${one.to}px` } as CSSProperties} aria-hidden="true">
                <Crate x={0} y={layout.belt.y - 14} c={one.c} />
              </g>
            ))}
          </LinePicture>
        )}
        <div className={`tell${stoppedAt && !bare ? " pointed" : ""}`} style={stoppedAt && !bare ? ({ "--x": `${stoppedAt.cx}px` } as CSSProperties) : undefined} data-stopped={line.stopped ? (line.stopped.station ?? "") : undefined}>
          {bare && <span className="mute">Each box is a step. Open one to see what it does and what is at it.</span>}
          {said && !bare && (
            <>
              <i className="dot" style={{ background: C[said.tone] }} />
              <span>
                {said.sentence}
                {waited && waited !== "now" && <em className="mute"> {waited}</em>}
              </span>
              <TellButton line={line} button={said.button} quiet={quiet} onPlan={() => setPlan(true)} />
            </>
          )}
        </div>
      </div>
      {plan && <PlanDialog line={line.id} name={line.name} onClose={() => setPlan(false)} />}
    </section>
  );
}

/** A line that waits for a person or stopped, as a card that says so in words. */
function AttentionCard({ line }: { line: FloorLine }) {
  const { now } = useApp();
  const [plan, setPlan] = useState(false);
  const state = lineTone(line.state, line.paused?.by ?? null);
  const said = tell(line) ?? { sentence: line.sentence, tone: "idle" as const, button: null };
  const waited = since(line.needs?.since ?? line.paused?.since, now);
  return (
    <article className={`at ${state.tone}`} data-line={line.id} data-state={line.state}>
      <div className="ath">
        <MarkSvg kind={line.source.kind} s={26} />
        <div>
          <Link to={to.line(line.id)}>
            <b>{line.name}</b>
          </Link>
          <em>{line.repo ?? line.source.text}</em>
        </div>
        <span className={`pill ${state.tone}`}>{state.word}</span>
      </div>
      <Strip stations={line.stations} />
      <div className="atf">
        <p>
          {said.sentence}
          {waited && waited !== "now" && <em>{waited}</em>}
        </p>
        <TellButton line={line} button={said.button} onPlan={() => setPlan(true)} />
      </div>
      {plan && <PlanDialog line={line.id} name={line.name} onClose={() => setPlan(false)} />}
    </article>
  );
}

/** A line that flows, as a tile: its name, the boxes on it now, and what came out today. */
function Tile({ line }: { line: FloorLine }) {
  // Each box sits where its station is along the belt.
  const boxes: { id: string; x: number; c: string }[] = [];
  line.stations.forEach((station, at) => {
    const mid = 10 + ((at + 0.5) * 130) / line.stations.length;
    station.items.slice(0, 3).forEach((item, n) => boxes.push({ id: item.id, x: mid - 7 + n * 16 - (Math.min(3, station.items.length) - 1) * 8, c: toneColor(itemTone(item.state)) }));
  });
  return (
    <Link className="tile" to={to.line(line.id)} data-line={line.id} data-state={line.state} aria-label={`${line.name}: ${count(line.on_the_line, "issue")} being worked on, ${line.out_today} done today`}>
      <MarkSvg kind={line.source.kind} s={24} />
      <div className="tn">
        <b>{line.name}</b>
        <em>{line.repo ?? line.source.text}</em>
      </div>
      <div className="to">
        <b>{line.out_today}</b>
        <em>done today</em>
      </div>
      <svg className="tb" width="150" height="24" viewBox="0 0 150 24" aria-hidden="true">
        <path d="M4 17H146" stroke="#dcdce6" strokeWidth="6" strokeLinecap="round" />
        {boxes.map((box) => (
          <Crate key={box.id} x={box.x} y={4} c={box.c} />
        ))}
      </svg>
      {line.lowered ? (
        <span className="ton ask" data-lowered title={line.lowered}>
          lowered by a revert
        </span>
      ) : line.merges ? (
        <span className="ton ask" data-merges={line.merges.to_allow}>
          {line.merges.to_allow === 1 ? "1 merge to allow" : `${line.merges.to_allow} merges to allow`}
        </span>
      ) : (
        <span className="ton">{line.on_the_line} being worked on</span>
      )}
    </Link>
  );
}

const SECTIONS: { id: string; title: string; tone: "ask" | "work" | "idle"; states: LineState[] }[] = [
  { id: "attention", title: "Waiting for someone", tone: "ask", states: ["needs_person", "stopped"] },
  { id: "flowing", title: "Working", tone: "work", states: ["flowing"] },
  { id: "quiet", title: "On, nothing to work on", tone: "idle", states: ["quiet"] },
  { id: "off", title: "Off", tone: "idle", states: ["off", "not_pushed"] },
];

export function ManyLines({ floor, route }: { floor: FloorResponse; route: FloorRoute }) {
  const { go } = useApp();
  const [typed, setTyped] = useState(route.q);
  useEffect(() => setTyped(route.q), [route.q]);
  // What is typed becomes the search a moment after the last key.
  useEffect(() => {
    if (typed === route.q) return;
    const timer = window.setTimeout(() => go(href({ ...route, q: typed.trim() }), { replace: true }), 250);
    return () => window.clearTimeout(timer);
  }, [typed, route, go]);

  const chips: { state: string | null; name: string; n: number }[] = [
    { state: null, name: "All", n: floor.counts.all },
    { state: "needs_person", name: "Needs a person", n: floor.counts.needs_person },
    { state: "stopped", name: "Stopped", n: floor.counts.stopped },
    { state: "flowing", name: "Working", n: floor.counts.flowing },
    { state: "quiet", name: "On", n: floor.counts.quiet },
    { state: "off", name: "Off", n: floor.counts.off },
    { state: "not_pushed", name: "Not turned on yet", n: floor.counts.not_pushed },
  ].filter((chip) => chip.state === null || chip.n > 0 || chip.state === route.state);

  return (
    <>
      <div className="head">
        <div className="pick" role="group" aria-label="Which lines to show">
          {chips.map((chip) => (
            <Link key={chip.name} className={`chipp${route.state === chip.state ? " on" : ""}`} aria-current={route.state === chip.state ? "true" : undefined} to={href({ ...route, state: chip.state })}>
              {chip.name} {chip.n}
            </Link>
          ))}
        </div>
        <input className="find" type="search" placeholder="Find a line" aria-label="Find a line" value={typed} onChange={(event) => setTyped(event.target.value)} />
      </div>
      {floor.items.length === 0 && (
        <div className="card empty">
          <p className="qq">No line fits that.</p>
          <div className="row-btns">
            <Link className="btn" to={to.floor()}>
              Show all lines
            </Link>
          </div>
        </div>
      )}
      {SECTIONS.map((section) => {
        const lines = floor.items.filter((line) => section.states.includes(line.state));
        if (lines.length === 0) return null;
        const total = section.states.reduce((sum, state) => sum + floor.counts[state], 0);
        return (
          <section key={section.id} aria-label={section.title} data-section={section.id}>
            <h2 className="sec">
              <i style={{ background: C[section.tone] }} />
              {section.title} <em>{route.q ? lines.length : total}</em>
              {section.id === "flowing" && (
                <span className="key">
                  <CrateSvg c={C.work} /> one issue being worked on
                </span>
              )}
              {section.id === "quiet" && (
                <span className="qts">
                  {lines.map((line) => (
                    <Link key={line.id} className="qt" to={to.line(line.id)} data-line={line.id} data-state={line.state}>
                      <MarkSvg kind={line.source.kind} s={18} />
                      {line.name}
                      <em>{line.repo}</em>
                    </Link>
                  ))}
                </span>
              )}
            </h2>
            {(section.id === "attention" || section.id === "off") && (
              <div className="atg">
                {lines.map((line) => (
                  <AttentionCard key={line.id} line={line} />
                ))}
              </div>
            )}
            {section.id === "flowing" && (
              <div className="tiles">
                {lines.map((line) => (
                  <Tile key={line.id} line={line} />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

/** The pager of the many-lines view. It is its own part so the list above stays a plain function of the page read. */
export function CursorKeeper({ next, cursor, setCursor, total, shown }: { next: string | null; cursor: string[]; setCursor(next: string[]): void; total: number; shown: number }) {
  if (cursor.length === 0 && !next) return null;
  return (
    <Pager
      from={cursor.length * PAGE}
      shown={shown}
      total={total}
      unit="lines"
      back={cursor.length > 0 ? () => setCursor(cursor.slice(0, -1)) : null}
      next={next ? () => setCursor([...cursor, next]) : null}
    />
  );
}
