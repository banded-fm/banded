import { describe, expect, it } from "vitest";
import { boxesClash, circleSpot, clearSpot, packCircles, orderHubs, ringAround, ringPoints, ringRadius } from "../graph/seedLayout";

const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

describe("a fresh graph's starting layout", () => {
  it("puts one hub in the middle, packs the rest close and keeps every pair of hubs' neighbourhoods apart", () => {
    expect(packCircles([50], 10)).toEqual([[0, 0]]);
    const two = packCircles([40, 90], 20);
    expect(dist(two[0]!, two[1]!)).toBeCloseTo(150);   // touching, with the gap
    for (const radii of [[40, 90], [60, 60, 60], [120, 30, 80, 45, 200], Array.from({ length: 12 }, (_, i) => 30 + i * 7)]) {
      const c = packCircles(radii, 20);
      for (let i = 0; i < c.length; i++) {
        for (let j = i + 1; j < c.length; j++) expect(dist(c[i]!, c[j]!)).toBeGreaterThanOrEqual(radii[i]! + radii[j]! + 20 - 1e-6);
      }
    }
  });

  it("places hubs that share connections next to each other", () => {
    const shared: Record<string, number> = { "a|b": 0, "a|c": 3, "a|d": 0, "b|c": 0, "b|d": 2, "c|d": 1 };
    const s = (x: string, y: string) => shared[[x, y].sort().join("|")] ?? 0;
    const order = orderHubs(["a", "b", "c", "d"], s);
    const at = (x: string) => order.indexOf(x);
    expect(Math.abs(at("a") - at("c"))).toBe(1);   // a and c share the most
    expect(Math.abs(at("b") - at("d"))).toBe(1);
  });

  it("sizes a ring to fit its connections side by side, and spaces them evenly", () => {
    expect(ringRadius(2, 30, 50)).toBe(50);
    expect(ringRadius(20, 30, 50)).toBeCloseTo((20 * 30) / (2 * Math.PI));
    const pts = ringPoints([10, 10], 40, 6, 0);
    expect(pts).toHaveLength(6);
    for (const p of pts) expect(dist(p, [10, 10])).toBeCloseTo(40);
    for (let i = 0; i < 6; i++) expect(dist(pts[i]!, pts[(i + 1) % 6]!)).toBeCloseTo(40);   // a hexagon's side = its radius
  });
});

describe("ringAround", () => {
  it("leaves no two boxes overlapping, the hub's included, however many and however wide", () => {
    const hub = { width: 40, height: 14 };
    for (const count of [1, 3, 8, 25, 60]) {
      const boxes = Array.from({ length: count }, (_, i) => ({ width: 20 + ((i * 37) % 50), height: i % 3 === 0 ? 19 : 14 }));
      const { points, reach } = ringAround([5, -5], hub, boxes, 30, 3);
      expect(points).toHaveLength(count);
      for (let i = 0; i < count; i++) {
        expect(boxesClash(points[i]!, boxes[i]!, [5, -5], hub, 3)).toBe(false);
        expect(dist(points[i]!, [5, -5])).toBeLessThanOrEqual(reach);
        for (let j = i + 1; j < count; j++) expect(boxesClash(points[i]!, boxes[i]!, points[j]!, boxes[j]!, 3)).toBe(false);
      }
    }
  });
});

describe("clearSpot", () => {
  it("keeps a free spot and finds the nearest free one otherwise", () => {
    const box = { width: 20, height: 10 };
    expect(clearSpot([100, 100], box, [[[0, 0], box]], 3)).toEqual([100, 100]);
    const taken: [[number, number], typeof box][] = [[[0, 0], box], [[24, 0], box], [[-24, 0], box], [[0, 14], box]];
    const p = clearSpot([0, 0], box, taken, 3);
    for (const [q, b] of taken) expect(boxesClash(p, box, q, b, 3)).toBe(false);
    expect(dist(p, [0, 0])).toBeLessThan(40);
  });
});

describe("circleSpot", () => {
  it("puts a new part of the graph next to what's there, not on it", () => {
    const box = { width: 30, height: 12 };
    const taken: [[number, number], typeof box][] = [];
    for (let x = -100; x <= 100; x += 25) for (let y = -60; y <= 60; y += 20) taken.push([[x, y], box]);
    const c = circleSpot([0, 0], 80, taken, 5);
    for (const [q, b] of taken) expect(dist(c, q)).toBeGreaterThanOrEqual(80 + Math.hypot(b.width, b.height) / 2 + 5 - 1e-6);
    expect(dist(c, [0, 0])).toBeLessThan(300);
    expect(circleSpot([500, 0], 80, taken, 5)).toEqual([500, 0]);
  });
});
