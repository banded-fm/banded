import { useRef, useEffect, useMemo, useState } from "react";
import { loadPositions, savePositions } from "../graph/positions";
import { pinchCentre, pinchZoom, touchCentre, type PinchAnchor } from "../graph/pinch";
import ForceGraph2D, { type ForceGraphMethods, type LinkObject, type NodeObject } from "react-force-graph-2d";
import type { ForceGraphData } from "../graph/types";
import { LABEL_FONT, LINE_HEIGHT, boxCollide, layoutBubble, type BubbleLabel } from "../graph/bubbles";
import { DEEP, NODE_INK, PAPER, edgeMark } from "../graph/marks";
import { SwissLine } from "./SwissLine";
import { circleSpot, clearSpot, orderHubs, packCircles, ringAround, type Box, type Point } from "../graph/seedLayout";

interface Props {
  data: ForceGraphData;
  onNodeClick: (node: { id?: string | number }) => void;
  /** A click or tap on empty space or a link (not a drag to pan). */
  onBackgroundClick?: () => void;
  /**
   * The artist the view should move to: the one a search found, whether it was just added or already on show. A new
   * object for each search (even for the same artist again), so each one moves the view.
   */
  focusRequest?: { id: string | number };
}

type GraphNode = NodeObject & { name?: string; type?: string; color?: string; expanded?: boolean };
type GraphLink = LinkObject & { color?: string; type?: string };

// Hover tooltips duplicate the canvas label after a tap on touch screens
const isTouch = typeof window !== "undefined" && window.matchMedia("(hover: none)").matches;

const FONT = `500 ${LABEL_FONT}px "Space Grotesk", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
/** A node is a dot (graph units): bigger once expanded. Its name sits under it. */
const DOT_R = 3.2;
const DOT_R_EXPANDED = 4.2;
/** A group's cluster of three dots is this much wider than a person's dot, as in the design (bigger than in the legend). */
const GROUP_SCALE = 1.8;
/**
 * Paper left between a person's dot and the links touching it, as a share of the dot's radius (the design: about
 * half the radius round an expanded dot, a third round a dashed one). Groups need none: their dots are edged in paper.
 */
const PERSON_PAD = 0.55, PERSON_PAD_UNEXPANDED = 0.33;
/**
 * The design's group mark: three circles in a 20-unit box centred on (10, 10.5), half as wide as GROUP_HALF.
 * Expanded, filled with paper edges; not yet expanded, dashed outlines (smaller radii, so both span the same box).
 */
const GROUP_HALF = 10.7;
const GROUP_DOTS: { x: number; y: number; filled: number; open: number }[] = [
  { x: 4.55, y: 6.96, filled: 5.09, open: 4.29 },
  { x: 15.45, y: 6.96, filled: 5.09, open: 4.29 },
  { x: 10, y: 13.56, filled: 6.25, open: 5.45 },
];
const NAME_GAP = 1.4;
/** Below this many screen pixels the names are unreadable: draw just the bubbles. */
const MIN_READABLE_PX = 3.5;
/** Room between bubbles, and extra length on each link beyond the two bubbles. */
const COLLIDE_GAP = 3;
const LINK_GAP = 16;
/**
 * Parts of the graph with no link between them sit this far apart (graph units, between the circles round each), so
 * it's plain they aren't connected without them drifting off to the edges: each is pulled towards the nearest other
 * part while further than this, and pushed off any part closer than this. Strength per tick, scaled by the layout's
 * heat like d3's own forces.
 */
const GROUP_GAP = 50;
const GROUP_PULL = 0.1;
/** Artists further apart than this (graph units) don't repel each other, so separate parts don't push each other away. */
const CHARGE_RANGE = 250;
/** How long the view takes to move to the artist last added or clicked (ms). */
const FOCUS_MS = 600;
/** opened_for's chevrons (>>>>), in graph units: spacing, depth, half height. */
const CHEVRON_STEP = 2.6, CHEVRON_LEN = 1.3, CHEVRON_HALF = 1.3;
/** Link arrowheads, in graph units. */
const ARROW_LENGTH = 3.5;
const ARROW_WIDTH = 2.4;
/** Screen pixels kept clear around the fitted graph, and the closest a fit zooms in. */
const FIT_PADDING = 16;
const MAX_FIT_ZOOM = 4;
/** The longest artists already on the graph stay put while it changes around them (normally until the layout stops). */
const HOLD_MS = 15000;
/** How hard a held artist is pulled back to its place each tick (0..1). */
const HOLD_STRENGTH = 0.15;
/**
 * A node's mark: its dot and the name under it. `width` × `height` is the box the layout keeps clear (the dot and
 * the name); the dot is `dy` above the box's centre (where the simulation puts the node).
 */
type Mark = BubbleLabel & { r: number; dy: number };
const FALLBACK: Mark = { lines: [], width: 12, height: 8, corner: 0, r: DOT_R, dy: 0 };
/** The box for a dot of radius r with these lines of name under it. */
function markFor(b: BubbleLabel, expanded: boolean | undefined, group: boolean): Mark {
  const r = (expanded ? DOT_R_EXPANDED : DOT_R) * (group ? GROUP_SCALE : 1);
  const textW = b.lines.length ? Math.max(...b.lines.map(measure)) : 0;
  const height = 2 * r + NAME_GAP + b.lines.length * LINE_HEIGHT;
  return { ...b, width: Math.max(textW + 2, 2 * r + 2), height, r, dy: -height / 2 + r };
}

/**
 * Starting spots for a graph with nothing placed: the expanded artists (else the best connected one) packed close
 * together, those sharing connections side by side, each far enough from the others for both rings; each one's own
 * connections (linked to no other expanded artist) in a ring around it. Sets x and y on those and returns them;
 * the rest are placed from them as usual, then moved clear (clearSpot).
 */
function seedFresh(nodes: GraphNode[], neighbours: Map<string | number, (string | number)[]>, boxOf: (n: GraphNode) => Box): Set<GraphNode> {
  const byId = new Map(nodes.filter((n) => n.id !== undefined).map((n) => [n.id!, n]));
  const links = (n: GraphNode) => new Set(neighbours.get(n.id!) ?? []);
  let hubs = nodes.filter((n) => n.expanded && n.id !== undefined);
  if (hubs.length === 0) {
    const best = nodes.filter((n) => n.id !== undefined).sort((a, b) => links(b).size - links(a).size)[0];
    if (!best) return new Set();
    hubs = [best];
  }
  const hubSet = new Set(hubs);
  const own = new Map<GraphNode, GraphNode[]>(hubs.map((h) => [h, []]));
  for (const n of nodes) {
    if (hubSet.has(n) || n.id === undefined) continue;
    const mine = [...links(n)].map((id) => byId.get(id)).filter((m): m is GraphNode => m !== undefined && hubSet.has(m));
    if (mine.length === 1) own.get(mine[0]!)!.push(n);
  }
  const shared = (a: GraphNode, b: GraphNode) => {
    const la = links(a), lb = links(b);
    return (la.has(b.id!) ? 5 : 0) + [...la].filter((id) => lb.has(id)).length;
  };
  const order = orderHubs(hubs, shared);
  const rings = order.map((h) => ringAround([0, 0], boxOf(h), own.get(h)!.map(boxOf), LINK_GAP + 10, COLLIDE_GAP + 2));
  // Room between neighbouring rings for the artists they share, side by side
  const widest = Math.max(0, ...nodes.filter((n) => !hubSet.has(n)).map((n) => boxOf(n).width));
  // Each next to the one before it that it shares most with (orderHubs puts those close in the order), else in
  // the middle of the rest
  const near = (i: number, placed: Point[]): Point => {
    let best = -1, most = 0;
    for (let j = 0; j < i; j++) { const k = shared(order[i]!, order[j]!); if (k > most) { most = k; best = j; } }
    if (best >= 0) return placed[best]!;
    return [placed.reduce((t, p) => t + p[0], 0) / placed.length, placed.reduce((t, p) => t + p[1], 0) / placed.length];
  };
  const centres = packCircles(rings.map((r) => r.reach), widest + 2 * (COLLIDE_GAP + 2), near);
  const out = new Set<GraphNode>();
  order.forEach((h, i) => {
    const [cx, cy] = centres[i]!;
    h.x = cx; h.y = cy;
    out.add(h);
    own.get(h)!.forEach((n, j) => {
      const p = rings[i]!.points[j]!;
      n.x = p[0] + cx; n.y = p[1] + cy;
      out.add(n);
    });
  });
  return out;
}

// One canvas to measure names with (the graph's own isn't there before the first draw)
let measureCtx: CanvasRenderingContext2D | null = null;
function measure(text: string): number {
  if (!measureCtx) {
    measureCtx = document.createElement("canvas").getContext("2d");
    if (measureCtx) measureCtx.font = FONT;
  }
  return measureCtx ? measureCtx.measureText(text).width : text.length * LABEL_FONT * 0.55;
}

export function GraphView({ data: incoming, onNodeClick, onBackgroundClick, focusRequest }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<ForceGraphMethods | undefined>(undefined);

  // Adding or removing artists shouldn't shake up the rest of the graph. The page hands over fresh node objects
  // on every change, and the layout keeps each node's position on its object: reuse the objects the layout
  // already has (updating their name, colour and expanded state), and start each new node next to a neighbour
  // that's already placed, so new connections grow out of the artist rather than flying in from anywhere.
  const placed = useRef(new Map<string | number, GraphNode>());
  // Where the artists were when the page was last left: used once, for the graph the page opens with (a graph built
  // afterwards, from Reset or the Map, lays itself out afresh)
  const savedAt = useRef<Map<string, [number, number]> | null>(null);
  if (savedAt.current === null) savedAt.current = loadPositions();
  const boxOf = (n: GraphNode) => markFor(layoutBubble(n.name ?? "", n.type, measure), n.expanded, n.type === "group");
  const reachOf = (n: GraphNode) => { const b = boxOf(n); return (b.width + b.height) / 4; };
  // Nodes held in place while the graph changes around them: the layout restarts at full strength on every change,
  // and without this newcomers (or gaps left by removals) push everything around. Held, not pinned: a strong pull
  // back to where each was (the "hold" force), so a newcomer can still nudge its neighbours aside instead of
  // landing on top of them. Released when the layout stops (so nothing is left to drift), or after HOLD_MS.
  // They're held in shape, not to fixed spots: the layout's centring force keeps moving the whole graph so its
  // middle stays put, and holding fixed spots against that made only the newcomers slide away from where they were
  // added. Instead the held artists move along with it (`shift`, how far their middle has moved) and the camera
  // follows them, so on screen they stay where they were.
  const held = useRef<{
    nodes: GraphNode[]; at: Map<GraphNode, [number, number]>; timer?: ReturnType<typeof setTimeout>;
    shift: [number, number]; followed: [number, number]; count: number;
  }>({ nodes: [], at: new Map(), shift: [0, 0], followed: [0, 0], count: 0 });
  const release = () => {
    const hold = held.current;
    clearTimeout(hold.timer);
    hold.nodes = [];
    hold.at.clear();
    hold.shift = [0, 0]; hold.followed = [0, 0]; hold.count = 0;
  };
  // The graph's separate parts (artists linked to each other, however distantly), for the "groups" force
  const groups = useRef<GraphNode[][]>([]);
  const data = useMemo(() => {
    const before = placed.current;
    release();
    const hold = held.current;
    const next = new Map<string | number, GraphNode>();
    const saved = savedAt.current!;
    const restored = new Set<GraphNode>();
    const nodes = (incoming.nodes as GraphNode[]).map((n) => {
      const old = n.id !== undefined ? before.get(n.id) : undefined;
      const at = !old && n.id !== undefined ? saved.get(String(n.id)) : undefined;
      const node = old
        ? Object.assign(old, { name: n.name, type: n.type, color: n.color, expanded: n.expanded, val: n.val })
        : at ? { ...n, x: at[0], y: at[1] } : { ...n };
      if (at) restored.add(node);
      if (node.id !== undefined) next.set(node.id, node);
      return node;
    });
    const endId = (e: unknown) => (typeof e === "object" && e !== null ? (e as GraphNode).id : e) as string | number;
    const neighbours = new Map<string | number, (string | number)[]>();
    for (const l of incoming.links) {
      const a = endId(l.source), b = endId(l.target);
      neighbours.set(a, [...(neighbours.get(a) ?? []), b]);
      neighbours.set(b, [...(neighbours.get(b) ?? []), a]);
    }
    // Start each new node where its links will want it, so it doesn't travel across the graph:
    // - next to two or more placed neighbours: between them (their average), nudged apart from the others there;
    // - next to one: on its outer side (away from the middle of the graph, where the other artists are), fanned
    //   out with that neighbour's other newcomers.
    // A few passes, so a new node next to another new one is placed once that one is.
    const placedNow = nodes.filter((n) => n.x !== undefined && n.y !== undefined);
    const cx = placedNow.reduce((t, n) => t + n.x!, 0) / Math.max(1, placedNow.length);
    const cy = placedNow.reduce((t, n) => t + n.y!, 0) / Math.max(1, placedNow.length);
    const newcomers = new Set(nodes.filter((n) => n.x === undefined || n.y === undefined));
    const single = new Map<GraphNode, GraphNode[]>();   // anchor -> new nodes with only it placed, in order
    const between: [GraphNode, GraphNode[]][] = [];
    const anchorPasses = () => {
      for (let pass = 0; pass < 3; pass++) {
        for (const n of nodes) {
          if (n.x !== undefined || n.id === undefined) continue;
          const placedAnchors = [...new Set((neighbours.get(n.id) ?? []).map((id) => next.get(id)))]
            .filter((m): m is GraphNode => m !== undefined && m.x !== undefined && m.y !== undefined);
          if (placedAnchors.length === 0) continue;
          if (placedAnchors.length === 1) single.set(placedAnchors[0]!, [...(single.get(placedAnchors[0]!) ?? []), n]);
          else between.push([n, placedAnchors]);
          n.x = placedAnchors[0]!.x; n.y = placedAnchors[0]!.y;   // for now, so the next pass can anchor to it
        }
      }
    };
    anchorPasses();
    // Newcomers linked to nothing placed are a new part of the graph (a whole new graph: opened for the first time,
    // after Reset or the Map's View in Graph; or an artist not connected to what's on show). They're seeded, so they
    // start untangled: each expanded artist in its own spot, its connections in a ring around it; then, if there's
    // a graph already, moved beside it rather than on top of it.
    const loose = nodes.filter((n) => n.x === undefined && n.id !== undefined);
    const seeded = loose.length > 0 ? seedFresh(loose, neighbours, boxOf) : new Set<GraphNode>();
    if (seeded.size > 0 && placedNow.length > 0) {
      const group = [...seeded];
      const gx = group.reduce((t, n) => t + n.x!, 0) / group.length, gy = group.reduce((t, n) => t + n.y!, 0) / group.length;
      const r = Math.max(...group.map((n) => { const b = boxOf(n); return Math.hypot(n.x! - gx, n.y! - gy) + Math.hypot(b.width, b.height) / 2; }));
      const [tx, ty] = circleSpot([cx, cy], r, placedNow.map((m): [Point, Box] => [[m.x!, m.y!], boxOf(m)]), GROUP_GAP);
      for (const n of group) { n.x = n.x! + tx - gx; n.y = n.y! + ty - gy; }
    }
    if (seeded.size > 0) anchorPasses();   // their shared connections, between them
    for (const [anchor, news] of single) {
      const out = Math.hypot(anchor.x! - cx, anchor.y! - cy) > 1
        ? Math.atan2(anchor.y! - cy, anchor.x! - cx) : Math.random() * 2 * Math.PI;
      const fan = Math.min(Math.PI * 0.8, 0.45 * news.length);   // wider for more newcomers, up to ±72°
      news.forEach((n, i) => {
        const angle = out + (news.length === 1 ? 0 : -fan + (2 * fan * i) / (news.length - 1));
        const r = reachOf(anchor) + reachOf(n) + LINK_GAP + 10 + (i % 2) * 18;
        n.x = anchor.x! + r * Math.cos(angle);
        n.y = anchor.y! + r * Math.sin(angle);
      });
    }
    between.forEach(([n, anchors], i) => {
      const mx = anchors.reduce((t, a) => t + a.x!, 0) / anchors.length;
      const my = anchors.reduce((t, a) => t + a.y!, 0) / anchors.length;
      const angle = (i * 2.4) % (2 * Math.PI);   // spread several around the same spot (golden-angle steps)
      n.x = mx + 12 * Math.cos(angle);
      n.y = my + 12 * Math.sin(angle);
    });
    // Every other newcomer (shared connections, ones placed next to an artist already there) moves to the nearest
    // spot where it clears what's already there
    const settled: [Point, Box][] = nodes.filter((n) => !newcomers.has(n) || seeded.has(n)).map((m) => [[m.x!, m.y!], boxOf(m)]);
    for (const n of nodes) {
      if (!newcomers.has(n) || seeded.has(n)) continue;
      const box = boxOf(n);
      const [x, y] = clearSpot([n.x ?? cx, n.y ?? cy], box, settled, COLLIDE_GAP + 2);
      n.x = x; n.y = y;
      settled.push([[x, y], box]);
    }
    placed.current = next;
    // The separate parts: each artist's links followed as far as they go
    const seen = new Set<GraphNode>();
    groups.current = [];
    for (const start of nodes) {
      if (seen.has(start)) continue;
      const part = [start];
      seen.add(start);
      for (let i = 0; i < part.length; i++) {
        for (const id of neighbours.get(part[i]!.id ?? "") ?? []) {
          const m = next.get(id);
          if (m && !seen.has(m)) { seen.add(m); part.push(m); }
        }
      }
      groups.current.push(part);
    }
    // The saved positions are for the graph the page opened with; once it's on show they're not used again
    if (nodes.length > 0) savedAt.current = new Map();
    // Hold the artists that were already placed when artists were added or removed (a change in names or colours
    // alone doesn't move anything).
    // A graph coming back with its saved positions is held the same way, so it reappears as it was left.
    const changed = nodes.some((n) => n.id !== undefined && !before.has(n.id)) || [...before.keys()].some((id) => !next.has(id));
    if (changed) {
      for (const n of nodes) {
        if (n.id !== undefined && (before.has(n.id) || restored.has(n)) && n.x !== undefined && n.y !== undefined && n.fx === undefined) {
          hold.at.set(n, [n.x, n.y]);
          hold.nodes.push(n);
        }
      }
      hold.count = hold.at.size;   // so the camera follows from the very first tick
      hold.timer = setTimeout(release, HOLD_MS);
    }
    return { nodes, links: incoming.links.map((l) => ({ ...l, source: endId(l.source), target: endId(l.target) })) } as ForceGraphData;
  }, [incoming]);

  // Positions are saved when the layout settles, after an artist is dragged, and when the page is left (or the tab
  // closed), so leaving mid-layout keeps what's on show
  const dataRef = useRef(data);
  dataRef.current = data;
  useEffect(() => {
    const save = () => savePositions(dataRef.current.nodes as GraphNode[]);
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      save();
    };
  }, []);

  // Each node's lines and box, worked out once per graph
  const bubbles = useMemo(() => {
    const map = new Map<string | number, Mark>();
    for (const n of data.nodes as GraphNode[]) {
      if (n.id !== undefined) map.set(n.id, markFor(layoutBubble(n.name ?? "", n.type, measure), n.expanded, n.type === "artist"));
    }
    return map;
  }, [data]);
  // The forces read the current bubbles through a ref: they're set up once, and
  // the simulation re-reads sizes whenever it's given new nodes
  const bubblesRef = useRef(bubbles);
  bubblesRef.current = bubbles;
  const bubble = (n: GraphNode) => (n.id !== undefined ? bubblesRef.current.get(n.id) : undefined) ?? FALLBACK;
  const reach = (n: GraphNode) => (bubble(n).width + bubble(n).height) / 4;

  // Bubbles don't overlap, and links are long enough to leave a gap between the two.
  // Set on the first tick: the graph's engine isn't there when this component's
  // effects first run.
  const forcesSet = useRef(false);
  const setForces = () => {
    const g = graphRef.current;
    if (!g || forcesSet.current) return;
    forcesSet.current = true;
    g.d3Force("collide", boxCollide<GraphNode>(bubble, COLLIDE_GAP) as Parameters<ForceGraphMethods["d3Force"]>[1]);
    // Held nodes are pulled back towards where they were, every tick (not scaled down as the layout cools).
    const hold = () => {
      const [sx, sy] = held.current.shift;
      for (const [n, [x, y]] of held.current.at) {
        n.vx = (n.vx ?? 0) + (x + sx - (n.x ?? x)) * HOLD_STRENGTH;
        n.vy = (n.vy ?? 0) + (y + sy - (n.y ?? y)) * HOLD_STRENGTH;
      }
    };
    g.d3Force("hold", hold as unknown as Parameters<ForceGraphMethods["d3Force"]>[1]);
    // Separate parts of the graph keep GROUP_GAP apart (see GROUP_GAP); each part moves as one
    const keepGroupsNear = (alpha: number) => {
      const parts = groups.current;
      if (parts.length < 2) return;
      const circles = parts.map((part) => {
        const cx = part.reduce((t, n) => t + (n.x ?? 0), 0) / part.length;
        const cy = part.reduce((t, n) => t + (n.y ?? 0), 0) / part.length;
        const r = Math.max(...part.map((n) => Math.hypot((n.x ?? 0) - cx, (n.y ?? 0) - cy) + Math.hypot(bubble(n).width, bubble(n).height) / 2));
        return { cx, cy, r };
      });
      const move = parts.map((): [number, number] => [0, 0]);
      circles.forEach((a, i) => {
        let nearest = -1, nearestGap = Infinity;
        circles.forEach((b, j) => {
          if (i === j) return;
          const d = Math.hypot(b.cx - a.cx, b.cy - a.cy) || 1;
          const gap = d - a.r - b.r;
          if (gap < nearestGap) { nearestGap = gap; nearest = j; }
          if (gap < GROUP_GAP) {   // too close: apart (half each; the other part does its half in its turn)
            const k = ((GROUP_GAP - gap) / 2) * GROUP_PULL * alpha / d;
            move[i]![0] -= (b.cx - a.cx) * k; move[i]![1] -= (b.cy - a.cy) * k;
          }
        });
        if (nearest >= 0 && nearestGap > GROUP_GAP) {   // too far: towards the nearest
          const b = circles[nearest]!;
          const d = Math.hypot(b.cx - a.cx, b.cy - a.cy) || 1;
          const k = (nearestGap - GROUP_GAP) * GROUP_PULL * alpha / d;
          move[i]![0] += (b.cx - a.cx) * k; move[i]![1] += (b.cy - a.cy) * k;
        }
      });
      parts.forEach((part, i) => {
        for (const n of part) { n.vx = (n.vx ?? 0) + move[i]![0]!; n.vy = (n.vy ?? 0) + move[i]![1]!; }
      });
    };
    g.d3Force("groups", keepGroupsNear as unknown as Parameters<ForceGraphMethods["d3Force"]>[1]);
    const charge = g.d3Force("charge") as { distanceMax?: (d: number) => void } | undefined;
    charge?.distanceMax?.(CHARGE_RANGE);
    const link = g.d3Force("link") as { distance?: (d: (l: { source: GraphNode; target: GraphNode }) => number) => void } | undefined;
    link?.distance?.((l) => reach(l.source) + reach(l.target) + LINK_GAP);
    g.d3ReheatSimulation();
  };

  // Each tick: how far the held artists' middle has moved from where it was, and the camera moves by as much, so
  // they stay put on screen. When the held set changes (an artist dragged away) only the new baseline is taken.
  const follow = () => {
    const g = graphRef.current, hold = held.current;
    if (!g || hold.at.size === 0) return;
    let dx = 0, dy = 0;
    for (const [n, [x, y]] of hold.at) { dx += (n.x ?? x) - x; dy += (n.y ?? y) - y; }
    const shift: [number, number] = [dx / hold.at.size, dy / hold.at.size];
    hold.shift = shift;
    if (hold.count === hold.at.size) {
      const mx = shift[0] - hold.followed[0], my = shift[1] - hold.followed[1];
      if ((Math.abs(mx) > 0.01 || Math.abs(my) > 0.01) && !focusing.current) {
        const c = g.centerAt() as unknown as { x: number; y: number } | undefined;
        if (c) g.centerAt(c.x + mx, c.y + my);
      }
    }
    hold.followed = shift;
    hold.count = hold.at.size;
  };

  // Move the view, smoothly, so this artist is in the middle of what's on show: beside the artist panel on wide
  // screens (a box over the graph's right side) and above the bottom sheet on phones. Animated here, a frame at a
  // time, rather than by the graph's own centerAt(x, y, ms): the layout may still be moving the artist, so each
  // frame aims at where it is now, and the camera's following of held artists (follow) waits until it's there
  // (its moves would cut the graph's own animation short).
  const focusing = useRef<number | null>(null);
  const focusOn = (n: GraphNode) => {
    const g = graphRef.current, el = containerRef.current;
    if (!g || !el || n.x === undefined || n.y === undefined) return;
    const box = el.getBoundingClientRect();
    let dx = 0, dy = 0;   // where the middle of what's on show is, from the canvas's middle (screen pixels)
    const panel = document.querySelector<HTMLElement>(".info-panel");
    if (panel) {
      if (panel.offsetWidth < box.width * 0.7) dx = -(panel.offsetWidth + 20) / 2;   // the side panel and its margin
      else dy = -Math.max(0, box.bottom - (window.innerHeight - panel.offsetHeight)) / 2;   // the bottom sheet
    }
    const from = g.centerAt() as unknown as { x: number; y: number } | undefined;
    if (focusing.current !== null) cancelAnimationFrame(focusing.current);
    const instant = !from || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const start = performance.now();
    const step = () => {
      const k = g.zoom();
      const tx = (n.x ?? 0) - dx / k, ty = (n.y ?? 0) - dy / k;
      const t = instant ? 1 : Math.min(1, (performance.now() - start) / FOCUS_MS);
      const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;   // ease in and out
      g.centerAt(instant ? tx : from!.x + (tx - from!.x) * e, instant ? ty : from!.y + (ty - from!.y) * e);
      if (t < 1) { focusing.current = requestAnimationFrame(step); return; }
      focusing.current = null;
      // follow starts afresh from here
      held.current.followed = held.current.shift;
    };
    step();
  };

  // Fit every bubble (not just node centres, as zoomToFit does) into the view
  const fit = (ms: number) => {
    const g = graphRef.current, el = containerRef.current;
    const nodes = data.nodes as GraphNode[];
    if (!g || !el || nodes.length === 0) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const n of nodes) {
      if (n.x === undefined || n.y === undefined) continue;
      const b = bubble(n);
      x0 = Math.min(x0, n.x - b.width / 2); x1 = Math.max(x1, n.x + b.width / 2);
      y0 = Math.min(y0, n.y - b.height / 2); y1 = Math.max(y1, n.y + b.height / 2);
    }
    if (!Number.isFinite(x0)) return;
    const k = Math.min((el.clientWidth - 2 * FIT_PADDING) / (x1 - x0), (el.clientHeight - 2 * FIT_PADDING) / (y1 - y0), MAX_FIT_ZOOM);
    g.centerAt((x0 + x1) / 2, (y0 + y1) / 2, ms);
    g.zoom(Math.max(k, 0.05), ms);
  };

  // Fit the graph to the view when it first appears (the first search, or the first after Reset): once soon, and
  // again when the layout has settled. After that the view moves (smoothly) to each artist added.
  const fitPending = useRef(false);
  const wasEmpty = useRef(true);
  const focusHandled = useRef<Props["focusRequest"]>(undefined);
  useEffect(() => {
    const empty = data.nodes.length === 0;
    const appeared = !empty && wasEmpty.current;
    if (appeared) {
      fitPending.current = true;
      setTimeout(() => fit(400), 500);
    }
    wasEmpty.current = empty;
    // The artist a search found (unless the graph has only just appeared, when the whole of it is fitted instead)
    if (focusRequest && focusRequest !== focusHandled.current) {
      focusHandled.current = focusRequest;
      const n = placed.current.get(focusRequest.id);
      if (n && !appeared) {
        fitPending.current = false;   // the view is on the artist now; a fit when the layout settles would undo it
        setTimeout(() => focusOn(n), 50);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, focusRequest]);

  // Touch screens: two fingers always pan and zoom, wherever they land. The graph's own pinch only works when both
  // fingers start on the background: a finger on an artist goes to dragging that artist (and lifting it selects it),
  // which on a graph filling the screen left no way to zoom or move. So from the second finger on, until every
  // finger is up, this takes the gesture: the touches don't reach the graph's drag and zoom handlers (touchend
  // still does, so a drag or pan the first finger started ends), the camera follows the fingers (graph/pinch.ts),
  // and the taps the gesture leaves behind don't select anything. One finger works as before.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let active = false;
    let anchor: PinchAnchor | null = null;
    // Taps arriving just after the last finger lifts still belong to the gesture
    let quietUntil = 0;
    // Measured on the graph's canvas, not this container: the canvas can be bigger than the part of it on show
    // (it's sized to the window), and the graph's camera centres on the canvas
    const canvas = () => el.querySelector("canvas");
    const points = (list: TouchList) => {
      const r = (canvas() ?? el).getBoundingClientRect();
      return Array.from({ length: list.length }, (_, i) => ({ x: list[i]!.clientX - r.left, y: list[i]!.clientY - r.top }));
    };
    const anchorAt = (list: TouchList) => {
      const g = graphRef.current;
      if (!g || list.length === 0) return;
      const { mid, spread } = touchCentre(points(list));
      anchor = { at: g.screen2GraphCoords(mid.x, mid.y), k: g.zoom(), spread };
    };
    const onStart = (e: TouchEvent) => {
      if (!active && e.touches.length < 2) return;
      active = true;
      e.stopPropagation();
      anchorAt(e.touches);
    };
    const onMove = (e: TouchEvent) => {
      if (!active) return;
      e.stopPropagation();
      e.preventDefault();
      const g = graphRef.current;
      if (!g || !anchor || e.touches.length === 0) return;
      const { mid, spread } = touchCentre(points(e.touches));
      g.zoom(pinchZoom(anchor, spread), 0);
      // The zoom as the graph allows it (it keeps within its limits)
      const view = canvas() ?? el;
      const c = pinchCentre(anchor, mid, g.zoom(), { width: view.clientWidth, height: view.clientHeight });
      g.centerAt(c.x, c.y, 0);
    };
    const onEnd = (e: TouchEvent) => {
      if (!active) return;
      if (e.touches.length > 0) return anchorAt(e.touches);
      active = false;
      anchor = null;
      quietUntil = performance.now() + 400;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && (active || performance.now() < quietUntil)) e.stopPropagation();
    };
    const capture = { capture: true, passive: false } as const;
    el.addEventListener("touchstart", onStart, capture);
    el.addEventListener("touchmove", onMove, capture);
    el.addEventListener("touchend", onEnd, capture);
    el.addEventListener("touchcancel", onEnd, capture);
    el.addEventListener("pointerup", onPointerUp, true);
    return () => {
      el.removeEventListener("touchstart", onStart, capture);
      el.removeEventListener("touchmove", onMove, capture);
      el.removeEventListener("touchend", onEnd, capture);
      el.removeEventListener("touchcancel", onEnd, capture);
      el.removeEventListener("pointerup", onPointerUp, true);
    };
  }, []);

  // The canvas is the size of the part of the page it's shown in. Left to itself the graph sizes it to the window,
  // taller than the space under the search bar, so the view centred (and fitted) below the middle of what's on
  // show, with the bottom of the graph cut off. Resizing keeps what's in the middle in the middle.
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth, height = el.clientHeight;
      setSize((prev) => (prev && prev.width === width && prev.height === height ? prev : width > 0 && height > 0 ? { width, height } : prev));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={containerRef} style={{ flex: 1, position: "relative", overflow: "hidden", minWidth: 0 }}>
      <ForceGraph2D
        ref={graphRef as React.MutableRefObject<ForceGraphMethods | undefined>}
        {...(size ?? {})}
        graphData={data}
        nodeLabel={isTouch ? "" : "name"}
        nodeColor="color"
        onNodeClick={(node) => {
          onNodeClick(node);
          // Once the artist panel is on show, so the artist lands beside it
          requestAnimationFrame(() => requestAnimationFrame(() => focusOn(node as GraphNode)));
        }}
        onNodeDrag={(node) => { held.current.at.delete(node as GraphNode); }}
        onNodeDragEnd={() => savePositions(data.nodes as GraphNode[])}
        onBackgroundClick={onBackgroundClick}
        onLinkClick={onBackgroundClick}
        onEngineTick={() => { setForces(); follow(); }}
        onEngineStop={() => {
          release();
          savePositions(data.nodes as GraphNode[]);
          if (!fitPending.current) return;
          fitPending.current = false;
          fit(400);
        }}
        backgroundColor="#F3ECE1"
        // Links run from dot to dot, drawn as their relationship's mark (colour and stroke pattern)
        linkCanvasObjectMode={() => "replace"}
        linkCanvasObject={(link, ctx, globalScale) => {
          const l = link as GraphLink;
          const s = l.source as GraphNode, t = l.target as GraphNode;
          if (typeof s !== "object" || typeof t !== "object" || s.x === undefined || t.x === undefined) return;
          const dx = (t.x ?? 0) - (s.x ?? 0), dy = (t.y ?? 0) - (s.y ?? 0);
          const len = Math.hypot(dx, dy);
          if (len === 0) return;
          // From dot to dot: start and end at their edges, the arrowhead touching the target's dot
          const ms = bubble(s), mt = bubble(t);
          const reach = (n: GraphNode, m: Mark) =>
            n.type === "artist" ? m.r : m.r * (1 + (n.expanded ? PERSON_PAD : PERSON_PAD_UNEXPANDED));
          const rs = reach(s, ms), rt = reach(t, mt);
          const sxc = s.x ?? 0, syc = (s.y ?? 0) + ms.dy, txc = t.x ?? 0, tyc = (t.y ?? 0) + mt.dy;
          const ddx = txc - sxc, ddy = tyc - syc, dlen = Math.hypot(ddx, ddy);
          if (dlen <= rs + rt) return; // the dots touch: no room for a line
          const ux = ddx / dlen, uy = ddy / dlen;
          const x0 = sxc + ux * rs, y0 = syc + uy * rs;
          const tGap = t.type === "artist" ? rt + 0.6 : rt;
          const x1 = txc - ux * tGap, y1 = tyc - uy * tGap;
          const mark = edgeMark(l.type);
          const arrowL = ARROW_LENGTH * Math.max(1, mark.width), arrowW = ARROW_WIDTH * Math.max(1, mark.width);
          ctx.strokeStyle = ctx.fillStyle = mark.color;
          ctx.lineWidth = Math.max(mark.width, 1 / globalScale);
          ctx.lineCap = mark.round ? "round" : "butt";
          ctx.setLineDash(mark.dash);
          ctx.beginPath();
          if (mark.chevrons) {
            // A run of >'s pointing at the target, every CHEVRON_STEP, up to its dot (they show the direction: no arrowhead)
            const run = Math.hypot(x1 - x0, y1 - y0);
            for (let d = CHEVRON_STEP; d <= run; d += CHEVRON_STEP) {
              const px = x0 + ux * d, py = y0 + uy * d;
              ctx.moveTo(px - ux * CHEVRON_LEN - uy * CHEVRON_HALF, py - uy * CHEVRON_LEN + ux * CHEVRON_HALF);
              ctx.lineTo(px, py);
              ctx.lineTo(px - ux * CHEVRON_LEN + uy * CHEVRON_HALF, py - uy * CHEVRON_LEN - ux * CHEVRON_HALF);
            }
          } else {
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1 - ux * arrowL, y1 - uy * arrowL);
          }
          ctx.stroke();
          ctx.setLineDash([]);
          if (mark.chevrons) return;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x1 - ux * arrowL - uy * arrowW / 2, y1 - uy * arrowL + ux * arrowW / 2);
          ctx.lineTo(x1 - ux * arrowL + uy * arrowW / 2, y1 - uy * arrowL - ux * arrowW / 2);
          ctx.closePath();
          ctx.fill();
        }}
        nodeCanvasObject={(node, ctx, globalScale) => {
          const n = node as GraphNode;
          const m = bubble(n);
          const x = n.x ?? 0, cy = (n.y ?? 0) + m.dy;
          const group = n.type === "artist";

          // As in the design: a person is a filled dot, a group a cluster of three filled dots edged in paper.
          // Not expanded: dashed outlines filled with paper (so links never show through), deep for a person and
          // maroon for a group.
          if (group) {
            const s = m.r / GROUP_HALF;
            for (const [i, d] of GROUP_DOTS.entries()) {
              ctx.beginPath();
              ctx.arc(x + (d.x - 10) * s, cy + (d.y - 10.5) * s, (n.expanded ? d.filled : d.open) * s, 0, 2 * Math.PI);
              ctx.fillStyle = n.expanded ? NODE_INK : PAPER;
              ctx.fill();
              // Not expanded: the same thin, deep, dashed outline as a person not yet expanded
              ctx.strokeStyle = n.expanded ? PAPER : DEEP;
              ctx.lineWidth = n.expanded ? (i === 2 ? 1.7 : 1) * s : 0.7;
              ctx.setLineDash(n.expanded ? [] : [1, 1]);
              ctx.stroke();
            }
          } else if (n.expanded) {
            ctx.beginPath();
            ctx.arc(x, cy, m.r, 0, 2 * Math.PI);
            ctx.fillStyle = NODE_INK;
            ctx.fill();
          } else {
            ctx.beginPath();
            ctx.arc(x, cy, m.r - 0.35, 0, 2 * Math.PI);
            ctx.fillStyle = PAPER;
            ctx.fill();
            ctx.strokeStyle = DEEP;
            ctx.lineWidth = 0.7;
            ctx.setLineDash([1, 1]);
            ctx.stroke();
          }
          ctx.setLineDash([]);

          if (m.lines.length === 0 || LABEL_FONT * globalScale < MIN_READABLE_PX) return;
          // The name under the dot, on a paper halo so links passing behind don't cut through it
          ctx.font = FONT;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.lineJoin = "round";
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = PAPER;
          ctx.fillStyle = DEEP;
          const top = cy + m.r + NAME_GAP + LINE_HEIGHT / 2;
          m.lines.forEach((line, i) => {
            ctx.strokeText(line, x, top + i * LINE_HEIGHT);
            ctx.fillText(line, x, top + i * LINE_HEIGHT);
          });
        }}
        nodePointerAreaPaint={(node, color, ctx) => {
          const n = node as GraphNode, m = bubble(n);
          ctx.fillStyle = color;
          ctx.fillRect((n.x ?? 0) - m.width / 2, (n.y ?? 0) - m.height / 2, m.width, m.height);
        }}
      />
      {data.nodes.length === 0 && (
        <div className="graph-empty" style={styles.placeholder}>
          <p className="graph-empty-text" style={styles.placeholderText}>Search an artist to start</p>
          {/* Phones: the design's tighter, taller zigzag (65px segments, 118px high: index.css) */}
          <SwissLine layered bleed height={150} phoneSegmentWidth={65} style={styles.placeholderLine} />
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  // Empty: the invitation, large, flush left; the line runs across the foot of the page
  placeholder: {
    position: "absolute",
    inset: 0,
    pointerEvents: "none",
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    padding: "40px 48px 28px",
  },
  placeholderText: {
    maxWidth: "700px",
    color: "#2E0A14",
    fontSize: "clamp(36px, 5.6vw, 76px)",
    lineHeight: 0.95,
    letterSpacing: "-0.055em",
  },
  placeholderLine: { marginLeft: "-48px", width: "calc(100% + 96px)" },
};
