/**
 * The floor. While the lines are few each is drawn in full: where its work
 * comes in, the belt, its stations with what is on each, and where the work
 * goes out. With more lines than fit, they are sorted by what needs someone.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { FloorLine, FloorResponse, FloorStation, ItemBrief, LineState } from "../../shared/api.js";
import { withQuery } from "../api.js";
import { Link, useApp, useMay, useOpen, useRead, useWidth } from "../ctx.js";
import { C, Crate, CrateSvg, Glyph, LinePicture, MarkSvg, Spark, toneColor } from "../draw.js";
import { count, itemTone, lineTone, since } from "../lib/format.js";
import { drawnInFull, laneLayout, moves, moveX, queueSpots, type LaneLayout, type Places } from "../lib/layout.js";
import { href, to, type Route } from "../lib/route.js";
import { Lacks, Loading, PageProblem, Pager, Unable } from "../ui.js";
import { ResumeButton } from "./May.js";
import { Head, PlanDialog, Strip } from "./parts.js";

type FloorRoute = Extract<Route, { page: "floor" }>;

const PAGE = 60;

type TellDo = "answer" | "why" | "plan" | "fix" | "resume" | "offer" | "merge" | "lowered" | null;

/** What a line that is not simply flowing says, and the one thing to do about it. */
function tell(line: FloorLine): { sentence: string; tone: "ask" | "bad" | "idle"; button: TellDo } | null {
  if (line.problems.length > 0) return { sentence: line.problems[0].sentence, tone: "bad", button: "fix" };
  if (line.state === "needs_person") return { sentence: line.sentence, tone: "ask", button: "answer" };
  // A line that stopped itself says why in one sentence, at the station that stopped. The way on is the button.
  if (line.state === "stopped" && line.stopped) return { sentence: `This line stopped itself: ${line.stopped.sentence}`, tone: "bad", button: "resume" };
  if (line.state === "stopped") return { sentence: line.sentence, tone: "bad", button: line.paused?.by === "person" ? "resume" : "why" };
  if (line.state === "not_pushed" || line.state === "off") return { sentence: line.sentence, tone: "idle", button: "plan" };
  if (line.stopping) return { sentence: line.sentence, tone: "bad", button: null };
  const drifted = line.sync.state !== "in_sync" && line.sync.state !== "not_known" && line.sync.state !== "not_pushed";
  if (drifted) return { sentence: line.sync.sentence, tone: "idle", button: "plan" };
  // A revert lowered the line: said until a person raises it again. A pull request that takes a change back still shows in Needs you.
  if (line.lowered) return { sentence: line.lowered, tone: "ask", button: "lowered" };
  // A merge that waits holds no item up, so it comes after what does. Nothing merges until a person allows it.
  if (line.merges) return { sentence: line.merges.sentence, tone: "ask", button: "merge" };
  if (line.offer) return { sentence: line.offer.sentence, tone: "ask", button: "offer" };
  if (line.state === "quiet") return { sentence: line.sentence, tone: "idle", button: null };
  return null;
}

function TellButton({ line, button, small = true, onPlan }: { line: FloorLine; button: TellDo; small?: boolean; onPlan(): void }) {
  const size = small ? "btn small" : "btn";
  const may = useMay();
  if (button === "answer") {
    // What waits for someone else is not yours to do: the way to it is there, and it is not the main thing.
    const yours = line.needs?.for_you !== false;
    return (
      <Link className={yours ? `${size} primary` : size} to={to.needsYou(line.needs?.item?.id ?? null)}>
        {yours ? "Answer" : "Open it"}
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
        {may.change && <ResumeButton line={line.id} size={small ? "small" : ""} />}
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
    const yours = line.merges?.for_other === undefined;
    return (
      <Link className={yours ? `${size} primary` : size} to={to.needsYou(line.merges?.first ?? null)}>
        {yours ? (line.merges?.to_allow === 1 ? "See the merge" : "See the merges") : "Open it"}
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
      <Link className={size} to={to.line(line.id)}>
        Fix its text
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

/** One line, drawn in full. */
function Lane({ line }: { line: FloorLine }) {
  const { now } = useApp();
  const open = useOpen();
  const [ref, width] = useWidth<HTMLDivElement>();
  const [plan, setPlan] = useState(false);
  const layout = useMemo(() => (width > 0 ? laneLayout(width, line.stations.length) : null), [width, line.stations.length]);
  const travellers = useTravellers(line, layout);
  const state = lineTone(line.state);
  const said = tell(line);
  const off = line.state === "stopped" || line.state === "off" || line.state === "not_pushed";
  const waited = said?.button === "answer" || said?.button === "why" || said?.button === "resume" ? since(line.needs?.since ?? line.paused?.since, now) : null;
  // What a stopped line says is said at the station that stopped: the sentence points up at it.
  const stoppedAt = line.stopped && layout ? layout.stations[line.stations.findIndex((station) => station.id === line.stopped?.station)] : undefined;

  const link = (station: FloorStation, drawn: ReactNode) => (
    <a href={to.station(line.id, station.id)} onClick={open(to.station(line.id, station.id))} aria-label={`Open the station ${station.name} of ${line.name}`}>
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
    <section className={`lane${off ? " off" : ""}`} data-line={line.id} data-state={line.state} aria-label={line.name}>
      <div className="who">
        <Link className="nm" to={to.line(line.id)}>
          {line.name}
        </Link>
        <div className={`pill ${state.tone}`}>{state.word}</div>
        <div className="sp">
          <Spark values={line.week} tone={line.state === "stopped" ? "bad" : "done"} label={`Out on each of the last seven days: ${line.week.join(", ")}`} />
          <span>
            <b>{line.out_today}</b> out today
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
            outWord="out today"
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
        <div className={`tell${stoppedAt ? " pointed" : ""}`} style={stoppedAt ? ({ "--x": `${stoppedAt.cx}px` } as CSSProperties) : undefined} data-stopped={line.stopped ? (line.stopped.station ?? "") : undefined}>
          {said && (
            <>
              <i className="dot" style={{ background: C[said.tone] }} />
              <span>
                {said.sentence}
                {waited && waited !== "now" && <em className="mute"> {waited}</em>}
              </span>
              <TellButton line={line} button={said.button} onPlan={() => setPlan(true)} />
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
  const state = lineTone(line.state);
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
    <Link className="tile" to={to.line(line.id, "now")} data-line={line.id} data-state={line.state} aria-label={`${line.name}: ${count(line.on_the_line, "item")} on the line, ${line.out_today} out today`}>
      <MarkSvg kind={line.source.kind} s={24} />
      <div className="tn">
        <b>{line.name}</b>
        <em>{line.repo ?? line.source.text}</em>
      </div>
      <div className="to">
        <b>{line.out_today}</b>
        <em>out today</em>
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
        <span className="ton">{line.on_the_line} on the line</span>
      )}
    </Link>
  );
}

const SECTIONS: { id: string; title: string; tone: "ask" | "work" | "idle"; states: LineState[] }[] = [
  { id: "attention", title: "Waiting for someone", tone: "ask", states: ["needs_person", "stopped"] },
  { id: "flowing", title: "Flowing", tone: "work", states: ["flowing"] },
  { id: "quiet", title: "Quiet", tone: "idle", states: ["quiet"] },
  { id: "off", title: "Not running", tone: "idle", states: ["off", "not_pushed"] },
];

function ManyLines({ floor, route }: { floor: FloorResponse; route: FloorRoute }) {
  const { go } = useApp();
  const may = useMay();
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
    { state: "flowing", name: "Flowing", n: floor.counts.flowing },
    { state: "quiet", name: "Quiet", n: floor.counts.quiet },
    { state: "off", name: "Off", n: floor.counts.off },
    { state: "not_pushed", name: "Not on Sensei yet", n: floor.counts.not_pushed },
  ].filter((chip) => chip.state === null || chip.n > 0 || chip.state === route.state);

  return (
    <>
      <Head title="The floor">
        <div className="pick" role="group" aria-label="Which lines to show">
          {chips.map((chip) => (
            <Link key={chip.name} className={`chipp${route.state === chip.state ? " on" : ""}`} aria-current={route.state === chip.state ? "true" : undefined} to={href({ ...route, state: chip.state })}>
              {chip.name} {chip.n}
            </Link>
          ))}
        </div>
        <input className="find" type="search" placeholder="Find a line" aria-label="Find a line" value={typed} onChange={(event) => setTyped(event.target.value)} />
        {may.writes && (
          <div className="end">
            <Link className="btn primary" to={to.start()}>
              <Glyph name="plus" s={14} c="#fff" w={2.2} /> New line
            </Link>
          </div>
        )}
      </Head>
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
                  <CrateSvg c={C.work} /> one item on the line now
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

export function FloorPage({ route }: { route: FloorRoute }) {
  const { go, abilities } = useApp();
  const may = useMay();
  // The cursor of the page shown: kept here, and dropped when the search changes.
  const [cursor, setCursor] = useState<string[]>([]);
  useEffect(() => setCursor([]), [route.state, route.q]);
  const floor = useRead<FloorResponse>(withQuery("/api/floor", { limit: PAGE, state: route.state, q: route.q, cursor: cursor[cursor.length - 1] }), ["floor"]);
  const data = floor.data;
  const none = data !== undefined && data.counts.all === 0;
  useEffect(() => {
    // No lines yet: the first thing to do is start one.
    if (none && may.writes) go(to.start(), { replace: true });
  }, [none, go, may.writes]);

  if (!data) return floor.problem ? <PageProblem problem={floor.problem} retry={floor.reload} /> : <Loading what="Reading the floor" />;
  if (none && may.writes) return null;
  if (none) {
    // Someone who does not make lines here is told there is none, and who can make one.
    return (
      <>
        <Head title="The floor" />
        <div className="card empty" data-empty>
          <p className="qq">There is no line yet.</p>
          <Unable needs="change" text />
        </div>
      </>
    );
  }

  const rules = abilities.find((one) => one.id === "rules");
  const few = drawnInFull(data.counts.all) && !route.state && !route.q;
  if (!few) {
    return (
      <>
        <ManyLines floor={data} route={route} />
        <CursorKeeper next={data.next} cursor={cursor} setCursor={setCursor} total={data.total} shown={data.items.length} />
      </>
    );
  }
  return (
    <>
      <Head title="The floor">
        <div className="legend" aria-label="What the colours mean">
          <span>
            <b style={{ background: C.work }} />
            working
          </span>
          <span>
            <b style={{ background: C.ask }} />
            needs you
          </span>
          <span>
            <b style={{ background: C.bad }} />
            stopped
          </span>
          <span>
            <b style={{ background: C.done }} />
            done
          </span>
          <span>
            <b style={{ background: C.idle }} />
            waiting
          </span>
        </div>
        {may.writes && (
          <Link className="btn primary" to={to.start()}>
            <Glyph name="plus" s={14} c="#fff" w={2.2} /> New line
          </Link>
        )}
      </Head>
      {rules?.have === false && <Lacks sentence={rules.sentence} />}
      <div className="floor">
        {data.items.map((line) => (
          <Lane key={line.id} line={line} />
        ))}
        {may.writes && <section className="lane ghost" aria-label="Start another line">
          <div className="who" />
          <div>
            <Link className="new" to={to.start()}>
              <Glyph name="plus" s={22} c={C.work} />
              <span>Start a line from</span>
              <MarkSvg kind="github" s={28} />
              <span className="later" title="Linear and Jira come later.">
                <MarkSvg kind="linear" s={22} />
                <MarkSvg kind="jira" s={22} />
                later
              </span>
            </Link>
          </div>
        </section>}
      </div>
    </>
  );
}

/** The pager of the many-lines view. It is its own part so the list above stays a plain function of the page read. */
function CursorKeeper({ next, cursor, setCursor, total, shown }: { next: string | null; cursor: string[]; setCursor(next: string[]): void; total: number; shown: number }) {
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
