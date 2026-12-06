import { describe, expect, it } from "vitest";
import { pinchCentre, pinchZoom, touchCentre, type PinchAnchor } from "../graph/pinch";

/** Where a graph point lands on screen, for a camera centred on `c` at zoom `k` in a 400 x 800 view. */
const toScreen = (p: { x: number; y: number }, c: { x: number; y: number }, k: number) => ({
  x: (p.x - c.x) * k + 200,
  y: (p.y - c.y) * k + 400,
});
const size = { width: 400, height: 800 };

describe("two-finger pan and zoom", () => {
  it("finds the fingers' midpoint and spread", () => {
    expect(touchCentre([{ x: 100, y: 100 }, { x: 300, y: 100 }])).toEqual({ mid: { x: 200, y: 100 }, spread: 200 });
    expect(touchCentre([{ x: 50, y: 60 }])).toEqual({ mid: { x: 50, y: 60 }, spread: 0 });
  });

  it("zooms with the fingers' spread, and only pans with one finger", () => {
    const anchor: PinchAnchor = { at: { x: 0, y: 0 }, k: 2, spread: 100 };
    expect(pinchZoom(anchor, 200)).toBe(4);
    expect(pinchZoom(anchor, 50)).toBe(1);
    expect(pinchZoom({ ...anchor, spread: 0 }, 0)).toBe(2);
  });

  it("keeps the graph point that was under the fingers under them", () => {
    const anchor: PinchAnchor = { at: { x: 10, y: -5 }, k: 1.5, spread: 120 };
    for (const [mid, k] of [[{ x: 200, y: 400 }, 1.5], [{ x: 120, y: 650 }, 3], [{ x: 380, y: 20 }, 0.4]] as const) {
      const c = pinchCentre(anchor, mid, k, size);
      const p = toScreen(anchor.at, c, k);
      expect(p.x).toBeCloseTo(mid.x);
      expect(p.y).toBeCloseTo(mid.y);
    }
  });
});
