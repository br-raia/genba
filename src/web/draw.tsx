/**
 * The drawings: the pieces of a line (the dock where work comes in, the belt,
 * the stations with their lamps, the boxes, the dock where work goes out)
 * and the small charts. Every colour has one meaning, and every shape has a
 * word beside it.
 */
import type { ReactNode } from "react";
import type { ChangedFile, Dot, FloorStation, Lamp as LampState, LineSource, SourceKind, StationKind } from "../shared/api.js";
import { levelRank, type PersonLevel } from "../shared/team.js";
import { areaText, linePoints, pointsText } from "./lib/charts.js";
import { cut, shortPath, type Tone } from "./lib/format.js";
import { DOCK_W, lettersIn, namedLayout, STATION_H, type LaneLayout } from "./lib/layout.js";

/** The colours, by what they mean. They are set once, in the stylesheet. */
export const C = {
  work: "var(--work)",
  ask: "var(--ask)",
  bad: "var(--bad)",
  done: "var(--done)",
  idle: "var(--idle)",
  ink: "var(--ink)",
  mute: "var(--mute)",
  line: "var(--line)",
} as const;

export const toneColor = (tone: Tone): string => C[tone];

// ------------------------------------------------------------------ icons (20x20, stroke)

const ICONS = {
  triage: <><circle cx="9" cy="9" r="5.5" /><path d="M13.2 13.2 17 17" /></>,
  build: <path d="M7 6 3 10l4 4M13 6l4 4-4 4M11.5 4l-3 12" />,
  review: <><circle cx="10" cy="7" r="3.2" /><path d="M3.5 17c.8-3.4 3.4-5 6.5-5s5.700 1.600 6.500 5" /></>,
  run: <path d="M6 4.500v11l9-5.500z" />,
  read: <path d="M5 3h7l3 3v11H5zM12 3v3h3M7.500 10h5M7.500 13h5" />,
  check: <path d="m4 10.500 4 4 8-9" />,
  pr: <><circle cx="6" cy="5" r="2" /><circle cx="6" cy="15" r="2" /><circle cx="14" cy="15" r="2" /><path d="M6 7v6M14 13V9c0-2-1-3-3-3H9.500M11 4 9 6l2 2" /></>,
  clock: <><circle cx="10" cy="10" r="7" /><path d="M10 6v4l2.500 2" /></>,
  coin: <><circle cx="10" cy="10" r="7" /><path d="M12.300 7.600c-.5-.7-1.300-1-2.300-1-1.300 0-2.200.7-2.200 1.700 0 2.300 4.700 1 4.700 3.500 0 1-1 1.700-2.400 1.700-1.100 0-2-.4-2.500-1.200M10 5v10" /></>,
  loop: <path d="M15.500 8A6 6 0 0 0 4.600 7M4.500 12a6 6 0 0 0 10.900 1M15.500 4v4h-4M4.500 16v-4h4" />,
  lock: <><rect x="4.500" y="9" width="11" height="8" rx="2" /><path d="M7 9V6.500a3 3 0 0 1 6 0V9" /></>,
  hand: <path d="M6 10V5.500a1.500 1.500 0 0 1 3 0V9M9 9V4a1.500 1.500 0 0 1 3 0v5M12 9V5.500a1.500 1.500 0 0 1 3 0V12c0 3-2 5-5 5-2.500 0-3.800-1-5-3l-1.500-2.800c-.5-1 .8-2 1.700-1L6 11.500" />,
  plus: <path d="M10 4v12M4 10h12" />,
  q: <path d="M7.500 7.500a2.500 2.500 0 1 1 3.700 2.200c-.8.500-1.200 1-1.200 1.800M10 14.500v.5" />,
  x: <path d="m5 5 10 10M15 5 5 15" />,
  out: <path d="M8 4H4v12h12v-4M11 4h5v5M16 4l-7 7" />,
  search: <><circle cx="9" cy="9" r="5.500" /><path d="M13.200 13.200 17 17" /></>,
  stop: <rect x="5" y="5" width="10" height="10" rx="2" />,
  pause: <path d="M7 5v10M13 5v10" />,
  play: <path d="M7 5v10l8-5z" />,
  back: <path d="M12 5 7 10l5 5" />,
  next: <path d="m8 5 5 5-5 5" />,
  say: <path d="M4 5h12v8H9l-4 3v-3H4z" />,
  warn: <path d="M10 3 2.500 16h15zM10 8v4M10 14v.500" />,
} as const;

export type IconName = keyof typeof ICONS;

/** An icon inside a picture. */
export function Icon({ name, x = 0, y = 0, s = 20, c = C.ink, w = 1.6 }: { name: IconName; x?: number; y?: number; s?: number; c?: string; w?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s / 20})`} fill="none" stroke={c} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name]}
    </g>
  );
}

/** An icon on its own, beside a word. It says nothing to a screen reader: the word does. */
export function Glyph({ name, s = 16, c = "currentColor", w = 1.8 }: { name: IconName; s?: number; c?: string; w?: number }) {
  return (
    <svg className="glyph" width={s} height={s} viewBox="0 0 20 20" aria-hidden="true">
      <Icon name={name} c={c} w={w} />
    </svg>
  );
}

/** The icon of a station: a person reviews, a station that changes the repository builds, the others read or sort. */
export function stationIcon(kind: StationKind, name: string): IconName {
  if (kind === "person") return "review";
  if (kind === "repo") return "build";
  if (/reproduc|run|test/i.test(name)) return "run";
  if (/read|advise|comment|write/i.test(name)) return "read";
  return "triage";
}

// ------------------------------------------------------------------ what a person may do

const PIP_WORDS: Record<PersonLevel, string> = { see: "sees", answer: "answers", change: "changes" };

/**
 * What a person may do, as three marks: one filled sees, two answer, three
 * change lines and limits. With `label` the word stands beside them.
 */
export function Pips({ level, label = false, lowered = false }: { level: PersonLevel; label?: boolean; lowered?: boolean }) {
  const filled = levelRank(level);
  return (
    <span className={`pips${lowered ? " lowered" : ""}`} data-level={level} role="img" aria-label={`${PIP_WORDS[level]}${lowered ? ", set by an admin here" : ""}`}>
      {[1, 2, 3].map((at) => (
        <i key={at} className={at <= filled ? "on" : undefined} />
      ))}
      {label && <em>{PIP_WORDS[level]}</em>}
    </span>
  );
}

// ------------------------------------------------------------------ source marks

export type MarkKind = SourceKind | "linear" | "jira";

/** The mark of where work comes from. */
export function Mark({ kind, x = 0, y = 0, s = 28 }: { kind: MarkKind; x?: number; y?: number; s?: number }) {
  const r = s * 0.26;
  if (kind === "linear") {
    return (
      <g transform={`translate(${x} ${y})`}>
        <rect width={s} height={s} rx={r} fill="#5e6ad2" />
        <g stroke="#fff" strokeWidth={s * 0.075} strokeLinecap="round">
          <path d={`M${s * 0.26} ${s * 0.5} ${s * 0.5} ${s * 0.74}M${s * 0.28} ${s * 0.34} ${s * 0.66} ${s * 0.72}M${s * 0.4} ${s * 0.26} ${s * 0.74} ${s * 0.6}M${s * 0.58} ${s * 0.26} ${s * 0.74} ${s * 0.42}`} />
        </g>
      </g>
    );
  }
  if (kind === "jira") {
    return (
      <g transform={`translate(${x} ${y})`}>
        <rect width={s} height={s} rx={r} fill="#2684ff" />
        <g fill="#fff">
          <path d={`M${s * 0.5} ${s * 0.2} ${s * 0.72} ${s * 0.42} ${s * 0.5} ${s * 0.64} ${s * 0.28} ${s * 0.42}z`} opacity=".95" />
          <path d={`M${s * 0.5} ${s * 0.5} ${s * 0.66} ${s * 0.66} ${s * 0.5} ${s * 0.82} ${s * 0.34} ${s * 0.66}z`} opacity=".6" />
        </g>
      </g>
    );
  }
  const icon: IconName = kind === "github" ? "pr" : kind === "schedule" ? "clock" : "hand";
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect width={s} height={s} rx={r} fill="#24292f" />
      <Icon name={icon} x={s * 0.18} y={s * 0.18} s={s * 0.64} c="#fff" w={1.8} />
    </g>
  );
}

export function MarkSvg({ kind, s = 26 }: { kind: MarkKind; s?: number }) {
  return (
    <svg className="glyph" width={s} height={s} viewBox={`0 0 ${s} ${s}`} aria-hidden="true">
      <Mark kind={kind} s={s} />
    </svg>
  );
}

// ------------------------------------------------------------------ pieces of a line

/** One item, as a box. */
export function Crate({ x, y, c, s = 14, ghost = false }: { x: number; y: number; c: string; s?: number; ghost?: boolean }) {
  return (
    <>
      <rect x={x} y={y} width={s} height={s} rx={s * 0.24} fill={ghost ? "#fff" : c} stroke={ghost ? C.idle : "none"} strokeDasharray={ghost ? "2 2" : undefined} />
      {!ghost && <path d={`M${x + s * 0.25} ${y + s * 0.38}h${s * 0.5}`} stroke="#fff" strokeOpacity=".7" strokeWidth="1.4" strokeLinecap="round" />}
    </>
  );
}

export function CrateSvg({ c, s = 14 }: { c: string; s?: number }) {
  return (
    <svg className="glyph" width={s} height={s} viewBox={`0 0 ${s} ${s}`} aria-hidden="true">
      <Crate x={0} y={0} c={c} s={s} />
    </svg>
  );
}

/** The belt. It rolls while the line runs. */
export function Belt({ x1, x2, y, off = false }: { x1: number; x2: number; y: number; off?: boolean }) {
  const ticks: string[] = [];
  for (let x = x1 + 8; x < x2 - 4; x += 12) ticks.push(`M${x} ${y + 3}v6`);
  return (
    <g>
      <rect x={x1} y={y} width={Math.max(0, x2 - x1)} height="12" rx="6" fill={off ? "#f1f1f4" : "#e9e9f1"} stroke={off ? "#e4e4ea" : "#d6d6e2"} />
      <path d={ticks.join("")} stroke={off ? "#dedee6" : "#c4c4d4"} strokeWidth="1.5" strokeLinecap="round" className={off ? undefined : "roll"} />
    </g>
  );
}

export function Lamp({ x, y, c, pulse = false }: { x: number; y: number; c: string; pulse?: boolean }) {
  return (
    <>
      <path d={`M${x} ${y + 7}v9`} stroke="#c9c9d6" strokeWidth="2" />
      {pulse && <circle cx={x} cy={y} r="11" fill={c} opacity=".18" />}
      <circle cx={x} cy={y} r="6" fill={c} stroke="#fff" strokeWidth="2" />
    </>
  );
}

const LAMP_TONE: Record<LampState, Tone> = { working: "work", asks: "ask", stopped: "bad", idle: "idle" };
const LAMP_WORD: Record<LampState, string> = { working: "working", asks: "asks a person", stopped: "stopped", idle: "quiet" };

export interface StationBoxProps {
  cx: number;
  top: number;
  w: number;
  name: string;
  kind: StationKind;
  lamp: LampState;
  /** How many items are on it, and how many it may hold at once. */
  on: number;
  of: number;
  /** A dashed frame around it: the one that is open. */
  focus?: boolean;
  /** Too narrow for the picture: the name and the slots only. */
  compact?: boolean;
  /** Show it as done with its part, as a try does. */
  done?: boolean;
  /** Who it waits for, when it asks and that is not you. Said in words beside the lamp. */
  who?: string | null;
  /** How wide the words beside the lamp may be. */
  whoRoom?: number;
}

/** A station: a machine the belt runs through, with its lamp above. */
export function StationBox({ cx, top, w, name, kind, lamp, on, of, focus = false, compact = false, done = false, who = null, whoRoom = 0 }: StationBoxProps) {
  const tone: Tone = done ? "done" : LAMP_TONE[lamp];
  const c = C[tone];
  const x = cx - w / 2;
  const h = STATION_H;
  const slotsMany = Math.max(1, Math.min(compact ? 3 : 4, of));
  const filled = Math.min(on, slotsMany);
  const textX = compact ? x + 12 : x + 62;
  const slots = Array.from({ length: slotsMany }, (_, at) => (
    <rect key={at} x={textX + at * 15} y={top + 45} width="11" height="11" rx="3" fill={at < filled ? c : "#fff"} stroke={at < filled ? "none" : "#d0d0dc"} />
  ));
  const icon = stationIcon(kind, name);
  const border = tone === "bad" ? "#f1b5b7" : tone === "ask" ? "#f3d59a" : "#d9d9e4";
  return (
    <g className="st">
      <title>{`${name}: ${done ? "done" : lamp === "asks" && who ? `asks ${who}` : LAMP_WORD[lamp]}, ${on} on it`}</title>
      {focus && <rect x={x - 7} y={top - 7} width={w + 14} height={h + 14} rx="20" fill="none" stroke={C.work} strokeWidth="2" strokeDasharray="5 5" />}
      {/* A lamp that asks someone else is lit and still: it is not yours to do. */}
      <Lamp x={cx} y={top - 16} c={c} pulse={(tone === "ask" && !who) || tone === "bad"} />
      {lamp === "asks" && who && !done && (
        <text x={cx + 13} y={top - 12} className="t11a" data-waits-for={who}>
          {cut(`asks ${who}`, lettersIn(Math.max(60, whoRoom || w / 2 + 40), 6.2))}
        </text>
      )}
      <rect x={x} y={top} width={w} height={h} rx="14" fill="#fff" stroke={border} strokeWidth="1.5" />
      {!compact && <rect x={x + 10} y={top + 17} width="42" height="42" rx="11" fill={c} fillOpacity=".1" />}
      {!compact &&
        (tone === "work" ? (
          <g className="spin" style={{ transformOrigin: `${x + 31}px ${top + 38}px` }}>
            <Icon name={icon} x={x + 21} y={top + 28} c={c} />
          </g>
        ) : (
          <Icon name={done ? "check" : icon} x={x + 21} y={top + 28} c={tone === "idle" ? "#9a9cab" : c} w={done ? 2.2 : 1.6} />
        ))}
      <text x={textX} y={top + 34} className="t13b">
        {cut(name, lettersIn(w - (compact ? 20 : 68)))}
      </text>
      {slots}
      {on > slotsMany && (
        <text x={textX + slotsMany * 15 + 2} y={top + 55} className="t11">
          +{on - slotsMany}
        </text>
      )}
    </g>
  );
}

/** The dock where work comes in, with the pile of what waits beside it. */
export function DockIn({ cx, top, kind, text, waiting, columns = 3 }: { cx: number; top: number; kind: SourceKind; text: string; waiting: number | null; columns?: number }) {
  const shown = Math.min(waiting ?? 0, columns * 2);
  return (
    <g>
      <title>{waiting === null ? text : `${text}: ${waiting} wait to start`}</title>
      <rect x={cx - DOCK_W / 2} y={top} width={DOCK_W} height={STATION_H} rx="14" fill="#fff" stroke="#d9d9e4" strokeWidth="1.5" />
      <Mark kind={kind} x={cx - 15} y={top + 13} s={30} />
      <text x={cx} y={top + 62} className="t11" textAnchor="middle">
        {cut(text, 15)}
      </text>
      {Array.from({ length: shown }, (_, at) => (
        <Crate key={at} x={cx + 54 + (at % columns) * 16} y={top + 32 - Math.floor(at / columns) * 16} c={C.idle} />
      ))}
      {(waiting ?? 0) > shown && (
        <text x={cx + 54} y={top + 10 - (shown > columns ? 8 : 0)} className="t11">
          +{(waiting ?? 0) - shown}
        </text>
      )}
    </g>
  );
}

/** The dock where work goes out, with what came out today piled in it. */
export function DockOut({ cx, top, n, word, off = false }: { cx: number; top: number; n: number; word: string; off?: boolean }) {
  const shown = Math.min(n, 8);
  return (
    <g>
      <title>{`${n} ${word}`}</title>
      <rect x={cx - DOCK_W / 2} y={top} width={DOCK_W} height={STATION_H} rx="14" fill={off ? "#fafafb" : "#f1faf5"} stroke={off ? "#e1e1ea" : "#bfe5d0"} strokeWidth="1.5" />
      {Array.from({ length: shown }, (_, at) => (
        <Crate key={at} x={cx - 30 + (at % 4) * 16} y={top + 44 - Math.floor(at / 4) * 16} c={off ? C.idle : C.done} />
      ))}
      {n > shown && (
        <text x={cx + 38} y={top + 14} className="t11" textAnchor="end">
          +{n - shown}
        </text>
      )}
      <text x={cx} y={top + 71} className="t11" textAnchor="middle" style={{ fill: off || n === 0 ? C.mute : "#1c7a4d" }}>
        {n > 0 ? word : "nothing yet"}
      </text>
    </g>
  );
}

// ------------------------------------------------------------------ small charts

/** The last days as a small line. */
export function Spark({ values, tone = "done", w = 96, h = 26, label }: { values: readonly (number | null)[]; tone?: Tone; w?: number; h?: number; label: string }) {
  const points = linePoints(values, w, h);
  const c = C[tone];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      {points.length > 1 ? (
        <>
          <polygon points={areaText(points, h)} fill={c} opacity=".12" />
          <polyline points={pointsText(points)} fill="none" stroke={c} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
        </>
      ) : (
        <path d={`M0 ${h - 3}H${w}`} stroke={C.idle} strokeWidth="1.8" strokeLinecap="round" strokeDasharray="2 5" />
      )}
    </svg>
  );
}

/** A ring filled to a share. */
export function Ring({ cx, cy, r, share, c, w = 6, track = "#ececf2" }: { cx: number; cy: number; r: number; share: number; c: string; w?: number; track?: string }) {
  const around = 2 * Math.PI * r;
  return (
    <>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke={track} strokeWidth={w} />
      {share > 0 && (
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke={c}
          strokeWidth={w}
          strokeLinecap="round"
          strokeDasharray={`${(around * Math.min(1, share)).toFixed(1)} ${around.toFixed(1)}`}
          transform={`rotate(-90 ${cx} ${cy})`}
        />
      )}
    </>
  );
}

const DOT_TONE: Record<Dot, Tone> = { done: "done", working: "work", asks: "ask", stopped: "bad", idle: "idle" };
const DOT_WORD: Record<Dot, string> = { done: "done", working: "working", asks: "asks", stopped: "stopped", idle: "quiet" };

/** A line as small as it gets: one dot a station, the one that asks lit. */
export function Tiny({ dots, w = 96 }: { dots: readonly Dot[]; w?: number }) {
  const gap = dots.length > 1 ? (w - 16) / (dots.length - 1) : 0;
  return (
    <svg width={w} height="16" viewBox={`0 0 ${w} 16`} role="img" aria-label={`Stations: ${dots.map((dot) => DOT_WORD[dot]).join(", ")}`}>
      <path d={`M8 8H${w - 8}`} stroke="#d6d6e2" strokeWidth="3" strokeLinecap="round" />
      {dots.map((dot, at) => {
        const x = dots.length > 1 ? 8 + at * gap : w / 2;
        const c = C[DOT_TONE[dot]];
        return (
          <g key={at}>
            {(dot === "asks" || dot === "stopped") && <circle cx={x} cy="8" r="8" fill={c} opacity=".2" />}
            <circle cx={x} cy="8" r="5" fill={c} stroke="#fff" strokeWidth="1.5" />
          </g>
        );
      })}
    </svg>
  );
}

/** A change, file by file: a green square for about every three lines added, a red one for those removed. */
export function FileBars({ files, more = 0 }: { files: readonly ChangedFile[]; more?: number }) {
  const squares = (lines: number): number => (lines <= 0 ? 0 : Math.max(1, Math.round(lines / 3)));
  // A row holds twelve squares. A larger change keeps its share of green and red.
  const row = (file: ChangedFile): [number, number] => {
    const added = squares(file.added);
    const removed = squares(file.removed);
    if (added + removed <= 12) return [added, removed];
    const green = removed === 0 ? 12 : Math.min(11, Math.max(added === 0 ? 0 : 1, Math.round((12 * added) / (added + removed))));
    return [green, 12 - green];
  };
  return (
    <div className="fbs">
      {files.map((file) => (
        <div className="fb" key={file.path}>
          <code title={file.path}>{shortPath(file.path, 20)}</code>
          <span role="img" aria-label={`${file.added} added, ${file.removed} removed`}>
            {Array.from({ length: row(file)[0] }, (_, at) => (
              <i key={`a${at}`} />
            ))}
            {Array.from({ length: row(file)[1] }, (_, at) => (
              <i key={`d${at}`} className="d" />
            ))}
          </span>
        </div>
      ))}
      {more > 0 && <p className="mute small">and {more} more</p>}
    </div>
  );
}

// ------------------------------------------------------------------ a whole line

export interface LinePictureProps {
  layout: LaneLayout;
  source: LineSource;
  stations: readonly FloorStation[];
  /** How many items a station may hold at once. */
  atOnce: number;
  out: number;
  outWord: string;
  /** The belt stands still. */
  off?: boolean;
  /** The id of the station to frame. */
  focus?: string | null;
  /** Show stations with nothing on them as done, as a try that ended does. */
  doneWhenEmpty?: boolean;
  /** With `doneWhenEmpty`: which of them are done. A station nothing got through is not. Left out: all. */
  isDone?: (station: FloorStation) => boolean;
  /** Wraps a station so it can be opened. */
  link?: (station: FloorStation, drawn: ReactNode) => ReactNode;
  children?: ReactNode;
  label: string;
}

/** A line drawn in full: where work comes in, the belt, each station, where work goes out. */
export function LinePicture({ layout, source, stations, atOnce, out, outWord, off = false, focus = null, doneWhenEmpty = false, isDone, link, children, label }: LinePictureProps) {
  const { top } = layout;
  return (
    <svg className="pic" width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} role="group" aria-label={label}>
      <DockIn cx={layout.dockIn.cx} top={top} kind={source.kind} text={source.text} waiting={source.waiting} columns={layout.pileColumns} />
      <Belt x1={layout.belt.from} x2={layout.belt.to} y={layout.belt.y} off={off} />
      {children}
      {stations.map((station, at) => {
        const place = layout.stations[at];
        if (!place) return null;
        const drawn = (
          <StationBox
            cx={place.cx}
            top={top}
            w={place.w}
            name={station.name}
            kind={station.kind}
            lamp={station.lamp}
            on={station.on}
            of={atOnce}
            focus={focus === station.id}
            compact={layout.compact}
            done={doneWhenEmpty && station.on === 0 && station.lamp === "idle" && (isDone?.(station) ?? true)}
            who={station.waits_for}
            whoRoom={(layout.stations[at + 1]?.cx ?? layout.dockOut.cx) - place.cx - 30}
          />
        );
        return <g key={station.id}>{link ? link(station, drawn) : drawn}</g>;
      })}
      <DockOut cx={layout.dockOut.cx} top={top} n={out} word={outWord} off={off} />
    </svg>
  );
}

/** A line as a strip of named boxes on a belt, for a card or the top of a page. */
export function MiniLine({
  width,
  stations,
  kind,
  height = 44,
  selected = null,
  tones,
  link,
}: {
  width: number;
  stations: readonly { id?: string; name: string }[];
  kind: MarkKind;
  height?: number;
  selected?: string | null;
  tones?: readonly (Tone | null)[];
  /** Wraps a station in what opens it. Without it the line is a picture only. */
  link?: (at: number, drawn: ReactNode) => ReactNode;
}) {
  const inner = namedLayout(
    width - 76,
    stations.map((station) => station.name),
    8,
  );
  const boxH = height - 12;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden={link ? undefined : true} role={link ? "group" : undefined} aria-label={link ? "The stations of this line" : undefined}>
      <Belt x1={34} x2={width - 34} y={height / 2 - 6} />
      <Mark kind={kind} x={4} y={height / 2 - 14} s={28} />
      {stations.map((station, at) => {
        const place = inner[at];
        const on = selected !== null && station.id === selected;
        const tone = tones?.[at] ?? null;
        const x = 38 + place.cx - place.w / 2;
        const drawn = (
          <>
            <rect
              x={x}
              y="6"
              width={place.w}
              height={boxH}
              rx="10"
              fill={on ? C.work : tone === "ask" ? "#fff6e0" : tone === "bad" ? "#fdecec" : "#fff"}
              stroke={on ? C.work : tone ? C[tone] : "#d9d9e4"}
              strokeWidth={tone === "ask" || tone === "bad" ? 2 : 1.5}
            />
            <text x={x + place.w / 2} y={6 + boxH / 2 + 4} textAnchor="middle" className={on ? "t12w" : "t12"}>
              {cut(station.name, lettersIn(place.w - 10, 6.6))}
            </text>
          </>
        );
        return <g key={at}>{link ? link(at, drawn) : drawn}</g>;
      })}
      <rect x={width - 32} y={height / 2 - 14} width="28" height="28" rx="8" fill="#f1faf5" stroke="#bfe5d0" />
      <Icon name="check" x={width - 27} y={height / 2 - 9} s={18} c={C.done} w={2} />
    </svg>
  );
}
