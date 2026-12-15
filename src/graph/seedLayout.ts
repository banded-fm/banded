/**
 * Where a graph starts when nothing in it has a position yet (GraphView): the expanded artists ("hubs") spread out,
 * each with room for a ring of its connections, so the layout starts untangled instead of from a pile in the middle
 * (which let busy neighbourhoods settle on top of each other). Pure geometry, in graph units.
 */

export type Point = [number, number];

/**
 * The hubs in the order to place them around the circle: each next to the one it shares most connections with, so
 * related groups start side by side. Starts from the hub with the most shared connections.
 */
export function orderHubs<T>(hubs: T[], shared: (a: T, b: T) => number): T[] {
  if (hubs.length <= 2) return [...hubs];
  const total = (h: T) => hubs.reduce((t, o) => (o === h ? t : t + shared(h, o)), 0);
  const left = [...hubs];
  left.sort((a, b) => total(b) - total(a));
  const order = [left.shift()!];
  while (left.length > 0) {
    const last = order[order.length - 1]!;
    let best = 0;
    for (let i = 1; i < left.length; i++) if (shared(last, left[i]!) > shared(last, left[best]!)) best = i;
    order.push(left.splice(best, 1)[0]!);
  }
  return order;
}

/**
 * Centres for circles of these radii (hubs and their rings), packed close around the first, none closer to another
 * than `gap`. Each in turn goes to the free spot nearest `near(i, placed)` (by default the middle of those placed),
 * so a hub can be put next to the one it shares most with. Tries spots touching each circle already placed.
 */
export function packCircles(radii: number[], gap: number, near?: (i: number, placed: Point[]) => Point): Point[] {
  const out: Point[] = [];
  radii.forEach((r, i) => {
    if (i === 0) { out.push([0, 0]); return; }
    const target = near?.(i, out) ?? [out.reduce((t, p) => t + p[0], 0) / out.length, out.reduce((t, p) => t + p[1], 0) / out.length];
    const free = (p: Point) => out.every((q, j) => Math.hypot(p[0] - q[0], p[1] - q[1]) >= r + radii[j]! + gap - 1e-6);
    let best: Point | null = null, bestD = Infinity;
    out.forEach((q, j) => {
      const d = r + radii[j]! + gap;
      for (let k = 0; k < 72; k++) {
        const a = (2 * Math.PI * k) / 72;
        const p: Point = [q[0] + d * Math.cos(a), q[1] + d * Math.sin(a)];
        const dist = Math.hypot(p[0] - target[0], p[1] - target[1]);
        if (dist < bestD && free(p)) { best = p; bestD = dist; }
      }
    });
    out.push(best ?? [0, 0]);
  });
  return out;
}

/** The radius of a ring around a hub that fits `count` connections of footprint `each` side by side, and at least `min`. */
export function ringRadius(count: number, each: number, min: number): number {
  return Math.max(min, (count * each) / (2 * Math.PI));
}

/** `count` points evenly around a ring of radius `r` about `centre`, the first at angle `start`. */
export function ringPoints(centre: Point, r: number, count: number, start: number): Point[] {
  return Array.from({ length: count }, (_, i) => {
    const a = start + (2 * Math.PI * i) / count;
    return [centre[0] + r * Math.cos(a), centre[1] + r * Math.sin(a)];
  });
}

export interface Box { width: number; height: number }

/** Whether boxes centred at `a` and `b` overlap, or come closer than `gap`. */
export function boxesClash(a: Point, sa: Box, b: Point, sb: Box, gap: number): boolean {
  return Math.abs(a[0] - b[0]) < (sa.width + sb.width) / 2 + gap && Math.abs(a[1] - b[1]) < (sa.height + sb.height) / 2 + gap;
}

/**
 * A hub's connections evenly around it, every other one a little further out (so long names sit staggered), on the
 * smallest ring, at least `min` out, where no two boxes (nor any and the hub's) overlap. Returns the points and the
 * ring's outer radius, the space the hub and its ring take up.
 */
export function ringAround(centre: Point, hub: Box, boxes: Box[], min: number, gap: number): { points: Point[]; reach: number } {
  const n = boxes.length;
  if (n === 0) return { points: [], reach: Math.hypot(hub.width, hub.height) / 2 };
  const stagger = n > 6 ? 18 : 0;
  const start = -Math.PI / 2;
  const place = (r: number) => boxes.map((_, i): Point => {
    const a = start + (2 * Math.PI * i) / n;
    const ri = r + (i % 2) * stagger;
    return [centre[0] + ri * Math.cos(a), centre[1] + ri * Math.sin(a)];
  });
  const each = boxes.reduce((t, b) => t + (b.width + b.height) / 2, 0) / n + gap;
  let r = ringRadius(n, each, min);
  for (let tries = 0; tries < 60; tries++) {
    const pts = place(r);
    let clash = pts.some((p, i) => boxesClash(p, boxes[i]!, centre, hub, gap));
    for (let i = 0; i < n && !clash; i++) {
      for (let j = i + 1; j < n && !clash; j++) clash = boxesClash(pts[i]!, boxes[i]!, pts[j]!, boxes[j]!, gap);
    }
    if (!clash) break;
    r *= 1.08;
  }
  const points = place(r);
  const reach = Math.max(...points.map((p, i) => Math.hypot(p[0] - centre[0], p[1] - centre[1]) + Math.hypot(boxes[i]!.width, boxes[i]!.height) / 2));
  return { points, reach };
}

/**
 * The nearest spot to `want` where a box clears every one in `taken` by `gap`: `want` itself if it does, else the
 * first free one on a spiral out from it.
 */
export function clearSpot(want: Point, box: Box, taken: [Point, Box][], gap: number): Point {
  const free = (p: Point) => taken.every(([q, b]) => !boxesClash(p, box, q, b, gap));
  if (free(want)) return want;
  const step = Math.max(4, Math.min(box.width, box.height) / 2);
  for (let i = 1; i < 4000; i++) {
    const r = step * Math.sqrt(i);
    const a = i * 2.39996;   // the golden angle: an even spread of tries
    const p: Point = [want[0] + r * Math.cos(a), want[1] + r * Math.sin(a)];
    if (free(p)) return p;
  }
  return want;
}

/**
 * Where to put a circle of radius `r` (a newly seeded part of the graph) so it clears every box in `taken` by `gap`:
 * the nearest such spot to `want`, on a spiral out from it.
 */
export function circleSpot(want: Point, r: number, taken: [Point, Box][], gap: number): Point {
  const free = (p: Point) => taken.every(([q, b]) => Math.hypot(p[0] - q[0], p[1] - q[1]) >= r + Math.hypot(b.width, b.height) / 2 + gap);
  if (free(want)) return want;
  const step = Math.max(8, r / 4);
  for (let i = 1; i < 20000; i++) {
    const d = step * Math.sqrt(i);
    const a = i * 2.39996;
    const p: Point = [want[0] + d * Math.cos(a), want[1] + d * Math.sin(a)];
    if (free(p)) return p;
  }
  return want;
}
