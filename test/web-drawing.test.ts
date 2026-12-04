/**
 * Where things are drawn: the places of a line's stations at any width, the
 * boxes that travel, and the points of the charts. The drawing itself is
 * looked at in a browser; this is the arithmetic under it.
 */
import { describe, expect, it } from "vitest";
import { areaText, bars, ceiling, funnel, labelled, linePoints, pointsText, ringParts, stackedBars, typical } from "../src/web/lib/charts.js";
import { DOCK_W, drawnInFull, FEW_LINES, laneLayout, lettersIn, miniLayout, moves, moveX, namedLayout, queueSpots, STATION_W } from "../src/web/lib/layout.js";

/** The lane's width in a window 1280 wide and in one 1024 wide, and a few around them. */
const WIDTHS = [640, 760, 812, 900, 1040, 1068, 1400];

describe("a line drawn in full", () => {
  it("keeps every station on the belt, in order, without one on another", () => {
    for (const width of WIDTHS) {
      for (const stations of [1, 2, 3, 4, 5, 6]) {
        const layout = laneLayout(width, stations);
        const where = `${stations} stations in ${width}`;
        expect(layout.stations, where).toHaveLength(stations);
        let edge = layout.belt.from;
        for (const station of layout.stations) {
          expect(station.cx - station.w / 2, where).toBeGreaterThanOrEqual(edge);
          edge = station.cx + station.w / 2;
        }
        expect(edge, where).toBeLessThanOrEqual(layout.belt.to);
        // Both docks are inside the picture.
        expect(layout.dockIn.cx - DOCK_W / 2, where).toBeGreaterThanOrEqual(0);
        expect(layout.dockOut.cx + DOCK_W / 2, where).toBeLessThanOrEqual(width);
        expect(layout.belt.to, where).toBeGreaterThan(layout.belt.from);
      }
    }
  });

  it("draws a station as wide as the design has it when there is room, and by its name alone when there is not", () => {
    expect(laneLayout(1040, 3).stations.map((station) => station.w)).toEqual([STATION_W, STATION_W, STATION_W]);
    expect(laneLayout(1040, 3).compact).toBe(false);
    expect(laneLayout(812, 3).compact).toBe(false);
    const tight = laneLayout(812, 6);
    expect(tight.compact).toBe(true);
    expect(tight.stations.every((station) => station.w >= 56)).toBe(true);
    expect(laneLayout(1040, 3, 34).top).toBe(34);
    expect(laneLayout(1040, 3).height).toBe(124);
  });

  it("draws no station for a line that has none", () => {
    expect(laneLayout(1040, 0).stations).toEqual([]);
  });

  it("puts the boxes that wait before their station, as many as fit", () => {
    const layout = laneLayout(1040, 3);
    const spots = queueSpots(layout, 1, 2);
    expect(spots).toHaveLength(2);
    const left = layout.stations[1].cx - layout.stations[1].w / 2;
    const before = layout.stations[0].cx + layout.stations[0].w / 2;
    for (const x of spots) {
      expect(x).toBeGreaterThanOrEqual(before);
      expect(x + 14).toBeLessThanOrEqual(left);
    }
    // Fifty wait: the gap holds a few, and the count beside it says the rest.
    expect(queueSpots(layout, 1, 50).length).toBeLessThan(10);
    expect(queueSpots(layout, 1, 50).length).toBeGreaterThanOrEqual(1);
    expect(queueSpots(layout, 0, 1)).toHaveLength(1);
    expect(queueSpots(layout, 1, 0)).toEqual([]);
    expect(queueSpots(layout, 7, 2)).toEqual([]);
  });

  it("says how many letters fit, and never fewer than three", () => {
    expect(lettersIn(72)).toBe(10);
    expect(lettersIn(66, 6.6)).toBe(10);
    expect(lettersIn(4)).toBe(3);
  });

  it("draws every line in full while they are few", () => {
    expect([drawnInFull(0), drawnInFull(FEW_LINES), drawnInFull(FEW_LINES + 1), drawnInFull(17)]).toEqual([true, true, false, false]);
  });
});

describe("a box that travels", () => {
  const places = (list: Record<string, number>): Map<string, number> => new Map(Object.entries(list));

  it("goes to the next station when its run moves", () => {
    expect(moves(places({ a: 0, b: 1 }), places({ a: 1, b: 1 }), false)).toEqual([{ id: "a", from: 0, to: 1 }]);
    // Sent back: it travels the other way.
    expect(moves(places({ a: 2 }), places({ a: 1 }), false)).toEqual([{ id: "a", from: 2, to: 1 }]);
    expect(moves(places({ a: 0 }), places({ a: 0 }), true)).toEqual([]);
  });

  it("comes from the dock when it is new, and goes to the far dock only when something came out", () => {
    expect(moves(places({}), places({ a: 0 }), false)).toEqual([{ id: "a", from: "in", to: 0 }]);
    expect(moves(places({ a: 2 }), places({}), true)).toEqual([{ id: "a", from: 2, to: "out" }]);
    // Cancelled or failed: it is gone, and nothing is drawn arriving at the dock.
    expect(moves(places({ a: 2 }), places({}), false)).toEqual([]);
  });

  it("shows the first few when many move at once", () => {
    const before = places(Object.fromEntries(Array.from({ length: 20 }, (_, at) => [`r${at}`, 0])));
    const after = places(Object.fromEntries(Array.from({ length: 20 }, (_, at) => [`r${at}`, 1])));
    expect(moves(before, after, false)).toHaveLength(6);
  });

  it("starts and ends inside the picture", () => {
    const layout = laneLayout(812, 3);
    const xs = [moveX(layout, "in"), moveX(layout, 0), moveX(layout, 1), moveX(layout, 2), moveX(layout, "out")];
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    expect(xs[0]).toBeGreaterThan(0);
    expect(xs[4]).toBeLessThan(812);
    // A station that is gone since the last look: the box starts at the dock, not at nowhere.
    expect(moveX(layout, 9)).toBe(layout.dockIn.cx);
  });
});

describe("a small line", () => {
  it("spaces its boxes evenly inside the width", () => {
    for (const [width, stations] of [
      [220, 3],
      [160, 2],
      [300, 5],
      [120, 1],
    ] as const) {
      const boxes = miniLayout(width, stations);
      expect(boxes).toHaveLength(stations);
      expect(new Set(boxes.map((box) => box.w)).size).toBe(1);
      let edge = 0;
      for (const box of boxes) {
        expect(box.cx - box.w / 2).toBeGreaterThanOrEqual(edge);
        edge = box.cx + box.w / 2;
      }
      expect(edge).toBeLessThanOrEqual(width);
    }
    expect(miniLayout(200, 0)).toEqual([]);
  });

  it("gives a long name more of the room than a short one, so neither is cut", () => {
    const names = ["Reproduce", "Fix", "Review"];
    // The width of a shape's picture on Start in a window 1024 wide.
    const boxes = namedLayout(212, names, 8);
    expect(boxes).toHaveLength(3);
    expect(boxes[0].w).toBeGreaterThan(boxes[2].w);
    expect(boxes[2].w).toBeGreaterThan(boxes[1].w);
    names.forEach((name, at) => expect(lettersIn(boxes[at].w - 10, 6.6), name).toBeGreaterThanOrEqual(name.length));
    let edge = 0;
    for (const box of boxes) {
      expect(box.cx - box.w / 2).toBeGreaterThanOrEqual(edge);
      edge = box.cx + box.w / 2;
    }
    expect(edge).toBeLessThanOrEqual(212);
  });

  it("gives names of one length the same width, and holds at one and at none", () => {
    const same = namedLayout(300, ["Triage", "Advise"], 8);
    expect(same[0].w).toBe(same[1].w);
    const one = namedLayout(300, ["Triage"], 8);
    expect(one).toHaveLength(1);
    // One box does not fill the belt: it stands in its middle.
    expect(one[0].w).toBeLessThanOrEqual(112);
    expect(one[0].cx).toBe(150);
    expect(namedLayout(300, [], 8)).toEqual([]);
    for (const box of namedLayout(120, ["A very long station name", "B", "C", "D", "E"], 8)) expect(box.w).toBeGreaterThanOrEqual(30);
  });
});

describe("the charts", () => {
  it("leaves a gap for a day with nothing to count, and never draws it as zero", () => {
    const points = linePoints([1, null, 3, null, 2], 100, 50, 5);
    expect(points.map((point) => point.x)).toEqual([0, 50, 100]);
    // The largest value is at the top, inside the padding.
    expect(points[1].y).toBe(5);
    expect(points.every((point) => point.y >= 5 && point.y <= 45)).toBe(true);
    expect(linePoints([null, null], 100, 50)).toEqual([]);
    expect(linePoints([0, 0, 0], 100, 50, 5).map((point) => point.y)).toEqual([45, 45, 45]);
    // One value alone stands in the middle.
    expect(linePoints([4], 100, 50, 5)).toEqual([{ x: 50, y: 5 }]);
  });

  it("writes the points for a line and for the soft fill under it", () => {
    const points = [
      { x: 0, y: 10 },
      { x: 50, y: 5 },
    ];
    expect(pointsText(points)).toBe("0,10 50,5");
    expect(areaText(points, 40)).toBe("0,40 0,10 50,5 50,40");
    expect(areaText([], 40)).toBe("");
  });

  it("has a top that is never zero", () => {
    expect([ceiling([1, 4, null, 2]), ceiling([]), ceiling([0, 0]), ceiling([null]), ceiling([2], 1.5)]).toEqual([4, 1, 1, 1, 3]);
  });

  it("stands the parts of a day on one another, inside the chart", () => {
    const drawn = stackedBars(
      [
        [4, 1, 1],
        [0, 0, 0],
        [2, 0, 1],
      ],
      300,
      120,
    );
    expect(drawn.map((bar) => bar.total)).toEqual([6, 0, 3]);
    expect(drawn[1].parts).toEqual([]);
    // The tallest day fills the height. The parts that are nothing are not drawn.
    expect(drawn[0].parts.map((part) => part.at)).toEqual([0, 1, 2]);
    expect(drawn[0].parts[2].y).toBe(0);
    expect(drawn[2].parts.map((part) => part.at)).toEqual([0, 2]);
    for (const bar of drawn) {
      expect(bar.x).toBeGreaterThanOrEqual(0);
      expect(bar.x + bar.w).toBeLessThanOrEqual(300);
      let floor = 120;
      for (const part of bar.parts) {
        expect(part.y + part.h).toBeLessThanOrEqual(floor);
        expect(part.y).toBeGreaterThanOrEqual(0);
        floor = part.y;
      }
    }
    // Ninety days fit, each bar thin but there.
    const many = stackedBars(Array.from({ length: 90 }, () => [1]), 500, 100);
    expect(many.every((bar) => bar.w >= 2)).toBe(true);
    expect(many[89].x + many[89].w).toBeLessThanOrEqual(500);
  });

  it("gives a day with a value a bar, and a day without one none", () => {
    const drawn = bars([2, null, 0, 4], 100, 40);
    expect(drawn.map((bar) => bar.at)).toEqual([0, 3]);
    expect(drawn[1]).toMatchObject({ y: 0, h: 40 });
    expect(drawn[0]).toMatchObject({ y: 20, h: 20 });
    expect(drawn[1].x + drawn[1].w).toBeLessThanOrEqual(100);
  });

  it("cuts a ring into shares of the whole", () => {
    const ring = ringParts([70, 30, 0], 46);
    expect(ring.map((part) => Math.round(part.share * 100))).toEqual([70, 30, 0]);
    expect(ring[0].offset).toBe(-0);
    // Each part starts where the one before it ended.
    expect(ring[1].offset).toBeCloseTo(-2 * Math.PI * 46 * 0.7, 0);
    expect(ring[2].dash.startsWith("0 ")).toBe(true);
    expect(ringParts([0, 0], 46)).toEqual([]);
    expect(ringParts([], 46)).toEqual([]);
  });

  it("names the first day, the last, and a few between", () => {
    expect(labelled(7, 7)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(labelled(30)).toEqual([0, 6, 12, 17, 23, 29]);
    expect(labelled(90, 4)).toEqual([0, 30, 59, 89]);
    expect(labelled(1)).toEqual([0]);
    expect(labelled(0)).toEqual([]);
  });

  it("draws where items go as columns as tall as how many reached each", () => {
    const stages = funnel(
      [
        { name: "Came in", reached: 80, lost: 0 },
        { name: "Triage", reached: 80, lost: 10 },
        { name: "Build", reached: 40, lost: 0 },
        { name: "Merged", reached: 1, lost: 0 },
        { name: "Later", reached: 0, lost: 0 },
      ],
      434,
      100,
    );
    expect(stages.map((stage) => stage.h)).toEqual([100, 100, 50, 3, 0]);
    expect(stages.map((stage) => stage.x)).toEqual([0, 100, 200, 300, 400]);
    expect(stages[1]).toMatchObject({ name: "Triage", lost: 10 });
    expect(funnel([{ name: "Came in", reached: 0, lost: 0 }], 400, 100)).toMatchObject([{ x: 0, h: 0 }]);
  });

  it("takes the middle of what is known as the typical value", () => {
    expect([typical([3, null, 1, 2]), typical([4, 1, null, 3, 2]), typical([null, null]), typical([])]).toEqual([2, 2.5, null, null]);
  });
});
