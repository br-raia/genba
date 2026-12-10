/**
 * A try: the line run on a few real issues as a rehearsal. While it runs the
 * page is seen to be alive: a clock counts, and each issue says the step it
 * is at and what that step is doing. When it has ended the page says how it
 * went, what that means, what a try does not do, and the one thing to do
 * next.
 */
import { useMemo, type CSSProperties } from "react";
import type { TryItem, TryStep, TryView } from "../../shared/api.js";
import { Link, useApp, useOpen, useRead, useWidth } from "../ctx.js";
import { C, CrateSvg, FileBars, Glyph, LinePicture } from "../draw.js";
import { count, cut, duration, money, moment, type Tone } from "../lib/format.js";
import { laneLayout } from "../lib/layout.js";
import { to, trailOf } from "../lib/route.js";
import { tryPill } from "../lib/work.js";
import { Loading, PageProblem } from "../ui.js";
import { Clock, Crumbs, NextAction, useSeconds } from "./path.js";

const RESULT: Record<TryItem["result"], { tone: Tone; word: string; card: string }> = {
  working: { tone: "work", word: "working", card: "" },
  would_open: { tone: "done", word: "worked", card: " ok" },
  stopped: { tone: "ask", word: "stopped", card: " q" },
  failed: { tone: "bad", word: "failed", card: " f" },
  cancelled: { tone: "idle", word: "cancelled", card: "" },
};

const STEP_TONE: Record<TryStep["state"], Tone> = {
  passed: "done",
  working: "work",
  waiting_to_start: "idle",
  asks: "ask",
  sent_back: "ask",
  failed: "bad",
  cancelled: "idle",
  skipped: "idle",
  ahead: "idle",
};

/** The steps of the line for one issue: which are done, which one is working, and for how long. */
function Steps({ item, now }: { item: TryItem; now: number }) {
  if (item.steps.length === 0) return null;
  return (
    <ol className="tsteps" aria-label={`The steps of ${item.ref}`}>
      {item.steps.map((step) => (
        <li key={step.id} className={step.state} data-step-state={step.state}>
          <i style={{ background: C[STEP_TONE[step.state]] }} />
          <b>{step.name}</b>
          <em>
            {step.words}
            {step.seconds !== null && step.seconds > 0 ? `, ${duration(step.seconds)}` : ""}
          </em>
          {step.state === "working" && <Clock since={item.step_since} now={now} />}
        </li>
      ))}
    </ol>
  );
}

function Result({ item, stationName, now }: { item: TryItem; stationName: string | null; now: number }) {
  const look = RESULT[item.result];
  const where = stationName ? ` at ${stationName}` : "";
  const pill = item.result === "working" ? (stationName ? `at ${stationName}` : "waits to start") : item.result === "stopped" || item.result === "failed" ? `${look.word}${where}` : look.word;
  const body = (
    <>
      <div className="rh">
        <CrateSvg c={C[look.tone]} s={16} />
        <b>{item.ref}</b>
        <span title={item.title ?? undefined}>{item.title}</span>
      </div>
      <span className={`pill ${look.tone}`}>{pill}</span>
      <p className="rs">{item.sentence}</p>
      {item.result === "working" && item.doing && (
        <p className="rdoing" data-doing>
          <span className="spin">
            <Glyph name="loop" s={13} c={C.work} />
          </span>
          {cut(item.doing, 120)}
        </p>
      )}
      <Steps item={item} now={now} />
      {item.why && (item.result === "stopped" || item.result === "failed") && (
        <p className="rwhy" data-why>
          {item.why}
        </p>
      )}
      {item.did && item.result === "would_open" && <p className="rdid">{item.did}</p>}
      {item.change && <FileBars files={item.change.files.slice(0, 3)} more={Math.max(0, item.change.total_files - Math.min(3, item.change.files.length))} />}
      {item.checked && (
        <div className="ev" data-proof>
          <Glyph name="check" c={C.done} w={2.2} />
          <span>{cut(item.checked, 140)}</span>
        </div>
      )}
      {item.unproven && (
        <div className="ev" data-unproven>
          <Glyph name="q" c={C.ask} w={2} />
          <span>{cut(item.unproven, 200)}</span>
        </div>
      )}
      {item.item_id && (
        <span className="ropen">
          Open what each step did <Glyph name="next" s={13} />
        </span>
      )}
    </>
  );
  return item.item_id ? (
    <Link className={`card res${look.card}`} to={to.item(item.item_id)} data-result={item.result} aria-label={`${item.ref}: ${pill}. Open what each step did.`}>
      {body}
    </Link>
  ) : (
    <div className={`card res${look.card}`} data-result={item.result}>
      {body}
    </div>
  );
}

export function TryPage({ id }: { id: string }) {
  const { now: about } = useApp();
  const open = useOpen();
  const attempt = useRead<TryView>(`/api/tries/${encodeURIComponent(id)}`, [`try:${id}`, "floor"]);
  const [ref, width] = useWidth<HTMLDivElement>();
  const found = attempt.data;
  const now = useSeconds(found !== undefined && !found.done);
  const layout = useMemo(() => (width > 0 && found ? laneLayout(width, found.stations.length, 34) : null), [width, found]);
  if (!found) return attempt.problem ? <PageProblem problem={attempt.problem} retry={attempt.reload} back={{ label: "See the tries", to: to.work({ tries: true }) }} /> : <Loading what="Reading the try" />;
  const names = new Map(found.stations.map((station) => [station.id, station.name]));
  const would = found.items.filter((item) => item.result === "would_open").length;
  const tone = !found.done ? "" : would === 0 ? " badc" : would === found.items.length ? " donec" : " ask";
  const pill = tryPill(found.done, would, found.items.length, found.items.filter((item) => item.result === "cancelled").length);

  return (
    <div className="trypage" data-page="try">
      <Crumbs trail={trailOf({ line: found.line, line_name: found.line_name })} here={`A try, ${moment(found.started_at, about)}`} />
      <section className={`card verdict${tone}`} aria-label="How the try went">
        <div className="vw">
          <span className={`pill ${pill.tone}`} data-try={found.done ? "done" : "running"} data-tone={pill.tone}>
            {pill.words}
          </span>
          <h1 className="qq" data-headline>
            {found.headline}
          </h1>
          <p className="why">{found.means}</p>
          {found.did_not && (
            <p className="didnot" data-did-not>
              <Glyph name="lock" s={15} c={C.mute} />
              <span>{found.did_not}</span>
            </p>
          )}
          {!found.done && (
            <p className="alive" data-alive>
              <Clock since={found.started_at} now={now} />
              <span>{found.usual}</span>
            </p>
          )}
        </div>
        {found.next && (
          <div className="pdo">
            <NextAction action={found.next} line={found.line} name={found.line_name} />
            <p className="does">{found.next.does}</p>
            {!found.line_on && (
              <Link className="lnk" to={to.line(found.line, "rules")}>
                Change the line first
              </Link>
            )}
          </div>
        )}
      </section>

      <div className="card tryp" ref={ref}>
        {layout && (
          <>
            <LinePicture
              layout={layout}
              source={found.source}
              stations={found.stations}
              atOnce={Math.max(3, found.items.length)}
              out={would}
              outWord={found.done ? "worked" : "done so far"}
              doneWhenEmpty={found.done}
              // A step no issue got through is not ticked: the person who decides is never asked in a try.
              isDone={(station) => (found.stations.find((one) => one.id === station.id)?.got_through ?? 0) > 0}
              link={(station, drawn) => (
                <a href={to.station(found.line, station.id)} onClick={open(to.station(found.line, station.id))} aria-label={`Open the step ${station.name}`}>
                  {drawn}
                </a>
              )}
              label={`${found.line_name}: ${found.summary}`}
            />
            <div className="tsaid" aria-hidden="true">
              {found.stations.map((station, at) => (
                <span key={station.id} style={{ "--x": `${layout.stations[at]?.cx ?? 0}px` } as CSSProperties}>
                  {station.said}
                </span>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="tries" data-issues={found.items.length}>
        {found.items.map((item) => (
          <Result key={item.number} item={item} stationName={item.station ? (names.get(item.station) ?? null) : null} now={now} />
        ))}
      </div>

      <div className="trybar">
        <div className="tl">
          <b>{found.summary}</b>
          <span>{found.from_here}</span>
        </div>
        <div className="end">
          <span className="mute">
            <Glyph name="coin" s={14} c={C.mute} /> {money(found.cost_usd)} of at most {money(found.estimate.at_most_usd)}
          </span>
          <span className="mute">
            <Glyph name="clock" s={14} c={C.mute} /> {duration(found.seconds)} of work on {count(found.items.length, "issue")}
          </span>
        </div>
      </div>
    </div>
  );
}
