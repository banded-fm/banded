/**
 * Two-finger pan and zoom on the graph (touch screens): where the camera goes as the fingers move.
 *
 * When the gesture starts (or a finger is added or lifted) it's anchored: the graph point under the fingers'
 * midpoint, the zoom then, and how far apart the fingers were. As they move, the zoom follows the change in
 * spread and the anchored point stays under the midpoint, so the graph moves with the fingers.
 */

export interface Point {
  x: number;
  y: number;
}

export interface PinchAnchor {
  /** The graph point under the fingers' midpoint. */
  at: Point;
  /** The zoom when anchored. */
  k: number;
  /** The fingers' spread when anchored (screen px); 0 with one finger, which only pans. */
  spread: number;
}

/** The midpoint of the touches and their spread (the first two fingers' distance; 0 with one), in screen px. */
export function touchCentre(touches: Point[]): { mid: Point; spread: number } {
  const n = touches.length;
  const mid = {
    x: touches.reduce((s, t) => s + t.x, 0) / n,
    y: touches.reduce((s, t) => s + t.y, 0) / n,
  };
  const spread = n >= 2 ? Math.hypot(touches[0]!.x - touches[1]!.x, touches[0]!.y - touches[1]!.y) : 0;
  return { mid, spread };
}

/** The zoom for the fingers' current spread: the anchored zoom scaled by how much they've spread or pinched. */
export function pinchZoom(anchor: PinchAnchor, spread: number): number {
  return anchor.spread > 0 && spread > 0 ? (anchor.k * spread) / anchor.spread : anchor.k;
}

/**
 * The graph point to centre the view on, at zoom `k`, so the anchored point sits under the midpoint `mid` in a
 * view `size` px wide and high (screen = (graph − centre) × k + half the view).
 */
export function pinchCentre(anchor: PinchAnchor, mid: Point, k: number, size: { width: number; height: number }): Point {
  return {
    x: anchor.at.x - (mid.x - size.width / 2) / k,
    y: anchor.at.y - (mid.y - size.height / 2) / k,
  };
}
