/**
 * The geometry of the charts. Each function takes numbers and a size and
 * gives the points to draw. A day with nothing to count is `null` and leaves
 * a gap: it is never drawn as zero.
 */

export interface Point {
  x: number;
  y: number;
}

const round = (value: number): number => Math.round(value * 10) / 10;

/** The top of a chart: a little above the largest value, and never zero. */
export function ceiling(values: readonly (number | null)[], room = 1): number {
  const most = Math.max(0, ...values.filter((value): value is number => value !== null && Number.isFinite(value)));
  return most > 0 ? most * room : 1;
}

/**
 * The points of a line chart, one for each value that is known, in a box
 * `w` by `h` with `pad` kept free above and below.
 */
export function linePoints(values: readonly (number | null)[], w: number, h: number, pad = 3, top = ceiling(values)): Point[] {
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  const points: Point[] = [];
  values.forEach((value, at) => {
    if (value === null || !Number.isFinite(value)) return;
    points.push({ x: round(values.length > 1 ? at * step : w / 2), y: round(h - pad - (Math.max(0, value) / top) * (h - pad * 2)) });
  });
  return points;
}

export const pointsText = (points: readonly Point[]): string => points.map((point) => `${point.x},${point.y}`).join(" ");

/** The same points closed down to the floor, for the soft fill under a line. */
export function areaText(points: readonly Point[], h: number): string {
  if (points.length === 0) return "";
  return `${points[0].x},${h} ${pointsText(points)} ${points[points.length - 1].x},${h}`;
}

export interface Bar {
  x: number;
  w: number;
  /** From the floor up, one for each part that is more than nothing. */
  parts: { at: number; y: number; h: number }[];
  total: number;
}

/** Bars that stand on one another: `days[n]` is the parts of day n, from the floor up. */
export function stackedBars(days: readonly (readonly number[])[], w: number, h: number, gapShare = 0.3): Bar[] {
  const many = Math.max(1, days.length);
  const slot = w / many;
  const bw = Math.max(2, Math.min(28, slot * (1 - gapShare)));
  const top = ceiling(days.map((parts) => parts.reduce((sum, part) => sum + part, 0)));
  return days.map((parts, day) => {
    let y = h;
    const drawn: Bar["parts"] = [];
    parts.forEach((value, at) => {
      if (value <= 0) return;
      const height = (value / top) * h;
      y -= height;
      drawn.push({ at, y: round(y), h: round(Math.max(1, height - 1)) });
    });
    return { x: round(day * slot + (slot - bw) / 2), w: round(bw), parts: drawn, total: parts.reduce((sum, part) => sum + part, 0) };
  });
}

/** Single bars, for a value a day. A day that is null gets no bar. */
export function bars(values: readonly (number | null)[], w: number, h: number, gap = 4): { x: number; y: number; w: number; h: number; at: number }[] {
  const many = Math.max(1, values.length);
  const bw = Math.max(2, w / many - gap);
  const top = ceiling(values);
  const out: { x: number; y: number; w: number; h: number; at: number }[] = [];
  values.forEach((value, at) => {
    if (value === null || value <= 0) return;
    const height = Math.max(2, (value / top) * h);
    out.push({ x: round(at * (bw + gap)), y: round(h - height), w: round(bw), h: round(height), at });
  });
  return out;
}

/** The dashes of a ring cut into shares. Shares are of the whole: they need not add to one. */
export function ringParts(shares: readonly number[], r: number, gap = 3): { dash: string; offset: number; share: number }[] {
  const around = 2 * Math.PI * r;
  const whole = shares.reduce((sum, share) => sum + Math.max(0, share), 0);
  if (whole <= 0) return [];
  let before = 0;
  return shares.map((share) => {
    const part = Math.max(0, share) / whole;
    const out = { dash: `${round(Math.max(0, around * part - gap))} ${round(around)}`, offset: round(-around * before), share: part };
    before += part;
    return out;
  });
}

/** Which days get their name written under a chart: the first, the last, and a few evenly between. */
export function labelled(days: number, most = 6): number[] {
  if (days <= 0) return [];
  if (days <= most) return Array.from({ length: days }, (_, at) => at);
  const out = new Set<number>([0, days - 1]);
  const steps = most - 1;
  for (let at = 1; at < steps; at++) out.add(Math.round((at * (days - 1)) / steps));
  return [...out].sort((a, b) => a - b);
}

export interface FunnelStage {
  name: string;
  /** How many reached it. */
  reached: number;
  /** How many stopped there and went no further. */
  lost: number;
  x: number;
  h: number;
}

/**
 * Where items go, as columns whose height is how many reached each stage:
 * came in, each station, came out, and merged when Sensei says.
 */
export function funnel(
  stages: readonly { name: string; reached: number; lost: number }[],
  w: number,
  h: number,
  column = 34,
): FunnelStage[] {
  const most = Math.max(1, ...stages.map((stage) => stage.reached));
  const gap = stages.length > 1 ? (w - column) / (stages.length - 1) : 0;
  return stages.map((stage, at) => ({ ...stage, x: round(at * gap), h: round(stage.reached > 0 ? Math.max(3, (stage.reached / most) * h) : 0) }));
}

/** The middle one of the values that are known, or null when none is. */
export function typical(values: readonly (number | null)[]): number | null {
  const known = values.filter((value): value is number => value !== null && Number.isFinite(value)).sort((a, b) => a - b);
  if (known.length === 0) return null;
  const mid = Math.floor(known.length / 2);
  return known.length % 2 === 1 ? known[mid] : (known[mid - 1] + known[mid]) / 2;
}
