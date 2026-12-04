/**
 * Where the parts of a drawn line go. A lane is as wide as the window lets
 * it be, so the places are worked out from the width: the text keeps its
 * size and only the gaps give way.
 */

export interface LaneLayout {
  width: number;
  height: number;
  /** The top of the stations and the docks. */
  top: number;
  belt: { from: number; to: number; y: number };
  dockIn: { cx: number };
  dockOut: { cx: number };
  /** How many boxes of the waiting pile fit in a row beside the dock. */
  pileColumns: number;
  stations: { cx: number; w: number }[];
  /** True when the stations are too narrow for their picture, and show their name only. */
  compact: boolean;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const mix = (from: number, to: number, share: number): number => from + (to - from) * share;

/** The widest a station is drawn, as in the design. */
export const STATION_W = 138;
export const STATION_H = 76;
export const DOCK_W = 88;

/** The places of a lane `width` wide with `stations` stations. At 1040 wide the docks and the belt are where the design has them. */
export function laneLayout(width: number, stations: number, top = 38): LaneLayout {
  const wide = clamp((width - 760) / 280, 0, 1);
  const dockIn = { cx: 56 };
  const dockOut = { cx: Math.round(width - mix(56, 72, wide)) };
  const pileColumns = wide > 0.5 ? 3 : 2;
  // The stations stand between the waiting pile and a stretch of free belt before the dock.
  const from = dockIn.cx + 54 + pileColumns * 16 + mix(4, 23, wide);
  const to = dockOut.cx - DOCK_W / 2 - mix(34, 99, wide);
  const many = Math.max(1, stations);
  const slot = (to - from) / many;
  const w = Math.round(clamp(slot - 18, 56, STATION_W));
  return {
    width,
    height: top + STATION_H + 10,
    top,
    belt: { from: dockIn.cx + DOCK_W / 2 + 4, to: dockOut.cx - DOCK_W / 2, y: top + 46 },
    dockIn,
    dockOut,
    pileColumns,
    stations: Array.from({ length: stations }, (_, at) => ({ cx: Math.round(from + slot * (at + 0.5)), w })),
    compact: w < 120,
  };
}

/** How many letters of a name fit in a box `width` wide at about `letter` pixels a letter. */
export function lettersIn(width: number, letter = 7.2): number {
  return Math.max(3, Math.floor(width / letter));
}

/** The boxes that wait on the belt before a station: as many as fit in the gap, one at least. */
export function queueSpots(layout: LaneLayout, station: number, waiting: number): number[] {
  const here = layout.stations[station];
  if (!here || waiting <= 0) return [];
  const left = here.cx - here.w / 2;
  const before = station === 0 ? layout.dockIn.cx + 54 + layout.pileColumns * 16 : layout.stations[station - 1].cx + layout.stations[station - 1].w / 2;
  const fit = Math.max(1, Math.floor((left - before - 6) / 17));
  return Array.from({ length: Math.min(waiting, fit) }, (_, at) => Math.round(left - 20 - at * 17));
}

/** Where an item is on a line: the index of its station. */
export type Places = ReadonlyMap<string, number>;

/** A box that travels: from a station (or the dock where work comes in) to a station (or the dock where it goes out). */
export interface Move {
  id: string;
  from: number | "in";
  to: number | "out";
}

/**
 * What moved between two looks at a line. An item that is on another
 * station travels there. One that is new comes from the dock. One that is
 * gone travels to the far dock, but only when the line says something came
 * out: an item that was cancelled or sent back just goes.
 */
export function moves(before: Places, after: Places, cameOut: boolean): Move[] {
  const out: Move[] = [];
  for (const [id, was] of before) {
    const is = after.get(id);
    if (is === undefined) {
      if (cameOut) out.push({ id, from: was, to: "out" });
    } else if (is !== was) {
      out.push({ id, from: was, to: is });
    }
  }
  for (const [id, is] of after) {
    if (!before.has(id)) out.push({ id, from: "in", to: is });
  }
  // Many at once would be a blur: the first few say it.
  return out.slice(0, 6);
}

/** The x a travelling box starts or ends at. */
export function moveX(layout: LaneLayout, where: number | "in" | "out"): number {
  if (where === "in") return layout.dockIn.cx + 50;
  if (where === "out") return layout.dockOut.cx - 20;
  const station = layout.stations[where];
  return station ? station.cx - 7 : layout.dockIn.cx;
}

/** A small line in a card or a tile: stations as evenly spaced boxes between two ends. */
export function miniLayout(width: number, stations: number, pad = 14): { cx: number; w: number }[] {
  const many = Math.max(1, stations);
  const slot = (width - pad * 2) / many;
  const w = Math.round(clamp(slot - 12, 30, 112));
  return Array.from({ length: stations }, (_, at) => ({ cx: Math.round(pad + slot * (at + 0.5)), w }));
}

/**
 * The same small line with each box as wide as its name asks, so a long name
 * is not cut while a short one has room to spare.
 */
export function namedLayout(width: number, names: readonly string[], pad = 14): { cx: number; w: number }[] {
  const many = names.length;
  if (many === 0) return [];
  const room = Math.max(0, width - pad * 2 - 12 * many);
  const asks = names.map((name) => clamp(name.length, 3, 16) + 2);
  const all = asks.reduce((sum, one) => sum + one, 0);
  const widths = asks.map((one) => Math.round(clamp((room * one) / all, 30, 112)));
  const used = widths.reduce((sum, one) => sum + one, 0);
  const gap = Math.max(0, (width - pad * 2 - used) / many);
  let x = pad + gap / 2;
  return widths.map((w) => {
    const cx = Math.round(x + w / 2);
    x += w + gap;
    return { cx, w };
  });
}

/** The floor draws every line in full while they are few. */
export const FEW_LINES = 4;

export function drawnInFull(lines: number): boolean {
  return lines <= FEW_LINES;
}
