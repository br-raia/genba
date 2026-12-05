/**
 * Numbers, as pictures: what came out each day, what was spent, where items
 * go and where they fall out, what a pull request costs, where the time goes.
 */
import type { ReactNode } from "react";
import type { NumbersResponse } from "../../shared/api.js";
import { withQuery } from "../api.js";
import { Link, useApp, useLacks, useRead, useWidth } from "../ctx.js";
import { C } from "../draw.js";
import { areaText, ceiling, funnel, labelled, linePoints, pointsText, ringParts, stackedBars } from "../lib/charts.js";
import { count, cut, dayLabel, duration, money, percent } from "../lib/format.js";
import { lettersIn } from "../lib/layout.js";
import { to, type Days, type Route } from "../lib/route.js";
import { Help, Lacks, Loading, PageProblem, Seg } from "../ui.js";
import { Head } from "./parts.js";

type NumbersRoute = Extract<Route, { page: "numbers" }>;

const H = 150;

/** A card that holds one chart, drawn at the width the card has. */
function ChartCard({ title, right, small = false, name, children, foot }: { title: string; right?: ReactNode; small?: boolean; name: string; children(width: number): ReactNode; foot?: ReactNode }) {
  const [ref, width] = useWidth<HTMLDivElement>();
  return (
    <div className={`card${small ? " small" : ""}`} data-chart={name}>
      <h4>
        {title}
        {right}
      </h4>
      <div className="chart" ref={ref}>
        {width > 0 && children(width)}
      </div>
      {foot}
    </div>
  );
}

/** The names of some days under a chart. */
function DayNames({ days, width, y }: { days: readonly string[]; width: number; y: number }) {
  const slot = width / Math.max(1, days.length);
  return (
    <>
      {labelled(days.length, width < 300 ? 3 : 6).map((at) => (
        <text key={at} x={Math.min(width - 18, Math.max(18, at * slot + slot / 2))} y={y} textAnchor="middle" className="t11">
          {dayLabel(days[at])}
        </text>
      ))}
    </>
  );
}

function Legend({ parts }: { parts: { c: string; word: string }[] }) {
  return (
    <span className="lg">
      {parts.map((part) => (
        <span key={part.word} style={{ display: "inline-flex", alignItems: "center" }}>
          <b style={{ background: part.c, width: 9, height: 9, borderRadius: 3, display: "inline-block", marginRight: 5 }} />
          {part.word}
        </span>
      ))}
    </span>
  );
}

function OutEachDay({ numbers }: { numbers: NumbersResponse }) {
  const days = numbers.out_each_day;
  const total = days.reduce((sum, day) => sum + day.out, 0);
  const knowsMerged = days.some((day) => day.merged !== null);
  const colors = [C.done, C.ask, C.bad];
  return (
    <ChartCard
      name="out"
      title="Out each day"
      right={
        <Legend
          parts={[
            { c: C.done, word: "came out" },
            { c: C.ask, word: "sent back" },
            { c: C.bad, word: "stopped" },
          ]}
        />
      }
    >
      {(width) => {
        const drawn = stackedBars(
          days.map((day) => [day.out, day.sent_back, day.stopped]),
          width,
          H,
        );
        return (
          <svg width={width} height={H + 24} viewBox={`0 0 ${width} ${H + 24}`} role="img" aria-label={`${count(total, "item")} came out in ${numbers.days} days${knowsMerged ? `, ${days.reduce((sum, day) => sum + (day.merged ?? 0), 0)} of them merged` : ""}`}>
            <path d={`M0 ${H + 1}H${width}`} stroke="#e6e6ee" strokeWidth="1.5" />
            {total === 0 && (
              <text x={width / 2} y={H / 2} textAnchor="middle" className="t12m">
                Nothing came out in these days.
              </text>
            )}
            {drawn.map((bar, day) => (
              <g key={day}>
                <title>{`${dayLabel(days[day].day)}: ${days[day].out} out, ${days[day].sent_back} sent back, ${days[day].stopped} stopped`}</title>
                {bar.parts.map((part) => (
                  <rect key={part.at} x={bar.x} y={part.y} width={bar.w} height={part.h} rx={Math.min(4, bar.w / 3)} fill={colors[part.at]} />
                ))}
              </g>
            ))}
            <DayNames days={days.map((day) => day.day)} width={width} y={H + 18} />
          </svg>
        );
      }}
    </ChartCard>
  );
}

function LineChart({ values, days, width, c, word }: { values: (number | null)[]; days: string[]; width: number; c: string; word: string }) {
  const top = ceiling(values);
  const points = linePoints(values, width, H, 6, top);
  const last = points[points.length - 1];
  const known = values.some((value) => value !== null && value > 0);
  return (
    <svg width={width} height={H + 24} viewBox={`0 0 ${width} ${H + 24}`} role="img" aria-label={word}>
      <path d={`M0 ${H + 1}H${width}`} stroke="#e6e6ee" strokeWidth="1.5" />
      {!known && (
        <text x={width / 2} y={H / 2} textAnchor="middle" className="t12m">
          Nothing to draw in these days.
        </text>
      )}
      {known && points.length > 1 && (
        <>
          <polygon points={areaText(points, H)} fill={c} opacity=".12" />
          <polyline points={pointsText(points)} fill="none" stroke={c} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          {last && <circle cx={last.x} cy={last.y} r="4" fill={c} stroke="#fff" strokeWidth="1.5" />}
          <text x="2" y="12" className="t11">
            {money(top)}
          </text>
        </>
      )}
      <DayNames days={days} width={width} y={H + 18} />
    </svg>
  );
}

function WhereItemsGo({ numbers }: { numbers: NumbersResponse }) {
  const go = numbers.where_items_go;
  // Stations are counted by name. Across several lines the same name is not the same station, so they are shown for one line only.
  const oneLine = numbers.line !== null || numbers.lines.length <= 1;
  const stations = oneLine ? go.stations : [];
  const stopped = go.stations.reduce((sum, station) => sum + station.stopped_here, 0);
  const stages = [
    { name: "Came in", reached: go.came_in, lost: 0 },
    ...stations.map((station) => ({ name: station.name, reached: station.reached, lost: station.stopped_here })),
    { name: "Came out", reached: go.came_out, lost: 0 },
    ...(go.merged !== null ? [{ name: "Merged", reached: go.merged, lost: 0 }] : []),
  ];
  return (
    <ChartCard
      name="where"
      title="Where items go"
      right={
        <Legend
          parts={[
            { c: C.work, word: "reached" },
            { c: C.ask, word: "stopped there" },
          ]}
        />
      }
      foot={!oneLine && go.came_in > 0 ? <p className="built">{count(stopped, "item")} stopped at a station. Pick a line to see at which.</p> : undefined}
    >
      {(width) => {
        const column = Math.max(18, Math.min(34, width / stages.length - 26));
        const drawn = funnel(stages, width - 8, H - 34, column);
        const base = H - 4;
        const letters = lettersIn((width - column) / Math.max(1, stages.length - 1) - 4, 6.6);
        return (
          <svg width={width} height={H + 24} viewBox={`0 0 ${width} ${H + 24}`} role="img" aria-label={`Where items go: ${stages.map((stage) => `${stage.name} ${stage.reached}${stage.lost ? `, ${stage.lost} stopped there` : ""}`).join("; ")}`}>
            {go.came_in === 0 && (
              <text x={width / 2} y={H / 2} textAnchor="middle" className="t12m">
                No item finished in these days.
              </text>
            )}
            {go.came_in > 0 &&
              drawn.map((stage, at) => {
                const x = 4 + stage.x;
                const end = at >= drawn.length - (go.merged !== null ? 2 : 1);
                const c = end ? C.done : C.work;
                const next = drawn[at + 1];
                const lostH = stage.reached > 0 ? Math.min(stage.h, Math.max(stage.lost > 0 ? 3 : 0, (stage.lost / stage.reached) * stage.h)) : 0;
                return (
                  <g key={at}>
                    <title>{`${stage.name}: ${stage.reached} reached it${stage.lost ? `, ${stage.lost} stopped there` : ""}`}</title>
                    {next && <polygon points={`${x + column},${base - stage.h} ${4 + next.x},${base - next.h} ${4 + next.x},${base} ${x + column},${base}`} fill={at >= drawn.length - 2 && go.merged !== null ? C.done : C.work} opacity=".12" />}
                    <rect x={x} y={base - stage.h} width={column} height={stage.h} rx="6" fill={c} />
                    {lostH > 0 && <rect x={x} y={base - lostH} width={column} height={lostH} rx="5" fill={C.ask} />}
                    <text x={x + column / 2} y={base - stage.h - 20} textAnchor="middle" className="t11k">
                      {cut(stage.name, Math.max(4, letters))}
                    </text>
                    <text x={x + column / 2} y={base - stage.h - 7} textAnchor="middle" className="t11">
                      {stage.reached}
                    </text>
                    {stage.lost > 0 && (
                      <text x={x + column / 2} y={base + 18} textAnchor="middle" className="t11a">
                        {stage.lost} stopped
                      </text>
                    )}
                  </g>
                );
              })}
          </svg>
        );
      }}
    </ChartCard>
  );
}

function WhereTheTimeGoes({ numbers }: { numbers: NumbersResponse }) {
  const time = numbers.where_the_time_goes;
  const parts = [
    { word: "Waiting for a person", s: time.waiting_for_a_person_s, c: C.ask },
    { word: "Sensei working", s: time.working_s, c: C.work },
    { word: "Waiting to start", s: time.waiting_to_start_s, c: C.idle },
  ];
  const whole = parts.reduce((sum, part) => sum + part.s, 0);
  const r = 46;
  const ring = ringParts(
    parts.map((part) => part.s),
    r,
  );
  const first = whole > 0 ? parts[0].s / whole : 0;
  return (
    <div className="card small" data-chart="time">
      <h4>Where the time goes</h4>
      <div className="dn">
        <svg width="120" height="120" viewBox="0 0 120 120" role="img" aria-label={time.sentence} style={{ flex: "none" }}>
          <circle cx="60" cy="60" r={r} fill="none" stroke="#ececf2" strokeWidth="16" />
          {ring.map((part, at) => part.share > 0 && <circle key={at} cx="60" cy="60" r={r} fill="none" stroke={parts[at].c} strokeWidth="16" strokeDasharray={part.dash} strokeDashoffset={part.offset} transform="rotate(-90 60 60)" />)}
          <text x="60" y="60" textAnchor="middle" className="t18b">
            {whole > 0 ? percent(first) : "0%"}
          </text>
          <text x="60" y="76" textAnchor="middle" className="t11">
            waiting
          </text>
        </svg>
        <div className="dl">
          {parts.map((part) => (
            <span key={part.word}>
              <b style={{ background: part.c, width: 9, height: 9, borderRadius: 3, display: "inline-block", marginRight: 7 }} />
              {part.word}
              <em>{duration(part.s)}</em>
            </span>
          ))}
        </div>
      </div>
      <p className="built">{time.sentence}</p>
    </div>
  );
}

type Fates = Pick<NumbersResponse["pull_requests"], "opened" | "merged" | "closed" | "open" | "not_known">;

/** One bar for what became of some pull requests: merged, closed without merging, still open, not known. */
function FateBar({ fates, thin = false }: { fates: Fates; thin?: boolean }) {
  const parts = [
    { n: fates.merged, c: C.done },
    { n: fates.closed, c: C.bad },
    { n: fates.open, c: C.work },
    { n: fates.not_known, c: C.idle },
  ].filter((part) => part.n > 0);
  return (
    <span
      className={`fbar${thin ? " thin" : ""}`}
      role="img"
      aria-label={`${fates.merged} merged, ${fates.closed} closed without merging, ${fates.open} still open${fates.not_known > 0 ? `, ${fates.not_known} not known` : ""}`}
    >
      {parts.map((part, at) => (
        <i key={at} style={{ background: part.c, flexGrow: part.n }} />
      ))}
    </span>
  );
}

/** What became of the pull requests: all of them in one bar with its words, then a bar a line. */
function PullRequests({ numbers, days }: { numbers: NumbersResponse; days: Days }) {
  const fates = numbers.pull_requests;
  const rows = [
    { c: C.done, word: "Merged", n: fates.merged, id: "merged" },
    { c: C.bad, word: "Closed without merging", n: fates.closed, id: "closed" },
    { c: C.work, word: "Still open", n: fates.open, id: "open" },
    ...(fates.not_known > 0 ? [{ c: C.idle, word: "Not known yet", n: fates.not_known, id: "not_known" }] : []),
  ];
  const lines = numbers.line === null ? fates.lines : [];
  return (
    <div className="card small" data-chart="fates">
      <h4>
        Pull requests
        <Help label="How this is counted">{fates.sentence} A pull request is counted on the day its item finished.</Help>
        {fates.known && fates.opened > 0 && <em>{fates.opened}</em>}
      </h4>
      {!fates.known || fates.opened === 0 ? (
        <p className="nothing">{fates.sentence}</p>
      ) : (
        <>
          <FateBar fates={fates} />
          <div className="fw">
            {rows.map((row) => (
              <span key={row.id} data-fate={row.id}>
                <b style={{ background: row.c }} />
                {row.word}
                <em>{row.n}</em>
              </span>
            ))}
          </div>
          {fates.reverted !== null && fates.reverted > 0 && (
            <p className="mute small" data-reverted>
              {fates.reverted === 1 ? "1 merged change was taken back." : `${fates.reverted} merged changes were taken back.`}
            </p>
          )}
          {fates.checks_failing > 0 && <p className="mute small">{fates.checks_failing === 1 ? "1 open one has failing checks." : `${fates.checks_failing} open ones have failing checks.`}</p>}
          {lines.length > 1 && (
            <div className="fls">
              {lines.map((line) => (
                <Link key={line.id} className="fl" to={to.numbers(days, line.id)} data-line={line.id} title={`${line.name}: ${line.merged} merged, ${line.closed} closed without merging, ${line.open} still open`}>
                  <span>{line.name}</span>
                  <FateBar fates={line} thin />
                </Link>
              ))}
              {fates.more_lines > 0 && <p className="mute small">and {count(fates.more_lines, "more line")}</p>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function NumbersPage({ route }: { route: NumbersRoute }) {
  const { go } = useApp();
  const numbers = useRead<NumbersResponse>(withQuery("/api/numbers", { days: route.days, line: route.line }), ["numbers"]);
  const noFate = useLacks("pull_request_fate");
  const found = numbers.data;
  if (!found) return numbers.problem ? <PageProblem problem={numbers.problem} retry={numbers.reload} /> : <Loading what="Counting" />;
  const cost = found.cost_of_a_pull_request;
  const spent = found.spend_each_day.reduce((sum, day) => sum + day.usd, 0);
  const picks: { id: string | null; name: string }[] = [{ id: null, name: "All lines" }, ...found.lines];
  const day = (days: Days): string => to.numbers(days, route.line);

  return (
    <>
      <Head title="Numbers">
        <Seg
          label="How many days to count"
          on={String(route.days)}
          tabs={[
            { id: "7", name: "7 days", to: day(7) },
            { id: "30", name: "30 days", to: day(30) },
            { id: "90", name: "90 days", to: day(90) },
          ]}
        />
        <div className="pick end" role="group" aria-label="Which line to count">
          {picks.slice(0, 5).map((pick) => (
            <Link key={pick.id ?? "all"} className={`chipp${route.line === pick.id ? " on" : ""}`} aria-current={route.line === pick.id ? "true" : undefined} to={to.numbers(route.days, pick.id)}>
              {pick.name}
            </Link>
          ))}
          {picks.length > 5 && (
            <label className="more">
              <span className="sr">Another line</span>
              <select
                value={picks.slice(5).some((pick) => pick.id === route.line) ? (route.line ?? "") : ""}
                onChange={(event) => go(to.numbers(route.days, event.target.value || null))}
              >
                <option value="">{picks.length - 5} more lines</option>
                {picks.slice(5).map((pick) => (
                  <option key={pick.id} value={pick.id ?? ""}>
                    {pick.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </Head>
      <div className="grid nums-grid" data-days={found.days}>
        <OutEachDay numbers={found} />
        <WhereItemsGo numbers={found} />
        <ChartCard name="spend" small title="Spend each day" right={<em>{money(Math.round(spent * 100) / 100)}</em>}>
          {(width) => (
            <LineChart
              width={width}
              c={C.work}
              values={found.spend_each_day.map((one) => one.usd)}
              days={found.spend_each_day.map((one) => one.day)}
              word={`${money(Math.round(spent * 100) / 100)} spent in ${found.days} days`}
            />
          )}
        </ChartCard>
        <ChartCard
          name="cost"
          small
          title={cost.counts === "merged" ? "Cost of a merged pull request" : "Cost of a pull request"}
          right={
            <>
              <Help label="How this is counted">{cost.sentence}</Help>
              {cost.typical_usd !== null && <em>{money(Math.round(cost.typical_usd * 100) / 100)}</em>}
            </>
          }
          foot={<Lacks sentence={noFate} />}
        >
          {(width) => (
            <LineChart
              width={width}
              c={C.done}
              values={cost.each_day.map((one) => one.usd)}
              days={cost.each_day.map((one) => one.day)}
              word={cost.typical_usd !== null ? `A pull request costs about ${money(Math.round(cost.typical_usd * 100) / 100)}` : "No pull request to count in these days"}
            />
          )}
        </ChartCard>
        <PullRequests numbers={found} days={route.days} />
        <WhereTheTimeGoes numbers={found} />
      </div>
      <p className="built">{found.built_from.sentence}</p>
    </>
  );
}
