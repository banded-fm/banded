/**
 * Pure logic for deciding how the Explore search should resolve an artist:
 * by exact MBID (when the query matches a node the user just clicked) or by
 * name (a fresh typed query).
 *
 * Extracted from ExplorePage so it can be unit-tested without React/graph state.
 */

export interface PendingNode {
  name: string;
  id: string;
}

export type SearchResolution =
  | { by: "id"; id: string }
  | { by: "name"; name: string };

/**
 * Decide whether to search by the pending node's MBID or by the raw name.
 *
 * If the query exactly matches the name of the last clicked node, resolve by
 * that node's MBID (avoids ambiguity when multiple artists share a name, e.g.
 * two bands named "Fuzz"). Otherwise, resolve by name.
 */
export function resolveSearchTarget(
  query: string,
  pending: PendingNode | null
): SearchResolution {
  if (pending && pending.name === query) {
    return { by: "id", id: pending.id };
  }
  return { by: "name", name: query };
}

/** At most this many artists from a link (`/graph?expand=`): a scene lists up to 12. */
export const MAX_EXPAND = 20;

/**
 * The artists a Graph link asks to start with (`?expand=<mbid>,<mbid>,…`, the Map's "View in Graph"): their IDs in
 * order, blanks and repeats dropped, at most MAX_EXPAND. [] without the parameter.
 */
export function expandIdsFromParam(param: string | null): string[] {
  return [...new Set((param ?? "").split(",").map((s) => s.trim()).filter(Boolean))].slice(0, MAX_EXPAND);
}
