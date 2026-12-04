/**
 * A try: the line run on a few real issues without opening anything. Each
 * item's journey fills in as it goes, then says what it would have opened
 * and what it cost.
 */
import { useMemo, useState } from "react";
import type { TryItem, TryView } from "../../shared/api.js";
import { Link, useApp, useOpen, useRead, useWidth } from "../ctx.js";
import { C, Crate, FileBars, Glyph, LinePicture } from "../draw.js";
import { count, duration, money, type Tone } from "../lib/format.js";
import { laneLayout } from "../lib/layout.js";
import { to } from "../lib/route.js";
import { Loading, PageProblem } from "../ui.js";
import { Head, PlanDialog } from "./parts.js";

const RESULT: Record<TryItem["result"], { tone: Tone; word: string; card: string }> = {
  working: { tone: "work", word: "working", card: "" },
  would_open: { tone: "done", word: "would open a pull request", card: "" },
  stopped: { tone: "ask", word: "stopped", card: " q" },
  failed: { tone: "bad", word: "failed", card: " f" },
};

function Result({ item, stationName }: { item: TryItem; stationName: string | null }) {
  const look = RESULT[item.result];
  const body = (
    <>
      <div className="rh">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <Crate x={1} y={1} c={C[look.tone]} />
        </svg>
        <b>{item.ref}</b>
        <span>{item.title}</span>
      </div>
      <span className={`pill ${look.tone}`}>{item.result === "working" && stationName ? `at ${stationName}` : look.word}</span>
      <p className="why" style={{ margin: "8px 0" }}>
        {item.sentence}
      </p>
      {item.change && <FileBars files={item.change.files.slice(0, 3)} more={Math.max(0, item.change.total_files - Math.min(3, item.change.files.length))} />}
      {item.checked && (
        <div className="ev">
          <Glyph name="check" c={C.done} w={2.2} />
          <span>{item.checked}</span>
        </div>
      )}
    </>
  );
  return item.item_id ? (
    <Link className={`card res${look.card}`} to={to.item(item.item_id)} data-result={item.result} aria-label={`${item.ref}: ${look.word}. Open its journey.`}>
      {body}
    </Link>
  ) : (
    <div className={`card res${look.card}`} data-result={item.result}>
      {body}
    </div>
  );
}

export function TryPage({ id }: { id: string }) {
  const { go } = useApp();
  const open = useOpen();
  const attempt = useRead<TryView>(`/api/tries/${encodeURIComponent(id)}`, [`try:${id}`]);
  const [ref, width] = useWidth<HTMLDivElement>();
  const [plan, setPlan] = useState(false);
  const found = attempt.data;
  const layout = useMemo(() => (width > 0 && found ? laneLayout(width, found.stations.length, 34) : null), [width, found]);
  if (!found) return attempt.problem ? <PageProblem problem={attempt.problem} retry={attempt.reload} /> : <Loading what="Reading the try" />;
  const names = new Map(found.stations.map((station) => [station.id, station.name]));
  const would = found.items.filter((item) => item.result === "would_open").length;

  return (
    <>
      <Head title={`A try of ${found.line_name}`} sub={found.done ? "Nothing was opened." : "Nothing is opened in a try."}>
        <span className={`pill ${found.done ? "done" : "work"}`} data-try={found.done ? "done" : "running"}>
          {found.done ? "finished" : "running"}
        </span>
        <div className="end">
          <Link className="btn" to={to.line(found.line)}>
            Change the line
          </Link>
          <button type="button" className="btn primary" data-do="turn-on" onClick={() => setPlan(true)}>
            Turn the line on
          </button>
        </div>
      </Head>
      <div className="card tryp" ref={ref}>
        {layout && (
          <LinePicture
            layout={layout}
            source={found.source}
            stations={found.stations}
            atOnce={Math.max(3, found.items.length)}
            out={would}
            outWord="would open"
            doneWhenEmpty={found.done}
            link={(station, drawn) => (
              <a href={to.station(found.line, station.id)} onClick={open(to.station(found.line, station.id))} aria-label={`Open the station ${station.name}`}>
                {drawn}
              </a>
            )}
            label={`${found.line_name}: ${found.summary}`}
          />
        )}
      </div>
      <div className="tries">
        {found.items.map((item) => (
          <Result key={item.number} item={item} stationName={item.station ? (names.get(item.station) ?? null) : null} />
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
            <Glyph name="clock" s={14} c={C.mute} /> {duration(found.seconds)} on {count(found.items.length, "issue")}
          </span>
        </div>
      </div>
      {plan && <PlanDialog line={found.line} name={found.line_name} onClose={() => setPlan(false)} onDone={() => go(to.floor())} />}
    </>
  );
}
