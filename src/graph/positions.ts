/**
 * Where each artist sat on the Graph page, kept in the browser between visits (GraphView), so a saved graph comes
 * back laid out as it was left (and as the visitor arranged it) instead of starting again from a pile in the middle.
 */

/** Where each artist was, kept between visits (graph units), so a saved graph comes back laid out as it was left. */
export const POSITIONS_KEY = "banded_graph_positions";

/** The positions saved last time: artist id -> [x, y]. Empty when there are none or they can't be read. */
export function loadPositions(): Map<string, [number, number]> {
  try {
    const saved = JSON.parse(localStorage.getItem(POSITIONS_KEY) ?? "{}") as Record<string, unknown>;
    const out = new Map<string, [number, number]>();
    for (const [id, p] of Object.entries(saved)) {
      if (Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === "number" && Number.isFinite(v))) out.set(id, [p[0], p[1]]);
    }
    return out;
  } catch {
    return new Map();
  }
}

/** Saves where the artists on show are (and only them: artists that have left the graph are dropped). */
export function savePositions(nodes: { id?: string | number; x?: number; y?: number }[]): void {
  const out: Record<string, [number, number]> = {};
  for (const n of nodes) {
    if (n.id !== undefined && Number.isFinite(n.x) && Number.isFinite(n.y)) out[String(n.id)] = [Math.round(n.x! * 10) / 10, Math.round(n.y! * 10) / 10];
  }
  try {
    localStorage.setItem(POSITIONS_KEY, JSON.stringify(out));
  } catch {
    /* storage full: the layout is just worked out again next time */
  }
}
