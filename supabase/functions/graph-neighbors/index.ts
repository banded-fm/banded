import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/**
 * graph-neighbors: resolve an artist (by name or mbid) and return the artist
 * plus its 1-hop neighbors from the `relationships` table.
 *
 * This backs the Tier-2 fallback in the client's tiered GraphAccess: when an
 * artist isn't in the browser's core SQLite graph, we ask Postgres. Misses
 * (artist not found here) are logged to `search_misses` like report-miss, so we
 * can see what coverage the graph is missing.
 *
 * Query params:
 *   - mbid:  artist MBID (preferred, unambiguous), OR
 *   - name:  artist name (case-insensitive; exact match preferred)
 *   - log:   "0" to skip logging a miss (used while the browser graph is still
 *            downloading, when a miss says nothing about SQLite coverage)
 *
 * Response:
 *   { found: boolean,
 *     artist: { id, name, type } | null,
 *     neighbors: [{ node: { id, name, type }, relType: string, outgoing: boolean, count: number }] }
 *   (outgoing: the artist is the edge's source, e.g. the producer in produced_for;
 *    count: song credits for collaborated_with / produced_for, else 1)
 *   One entry per neighbor: linked more than one way, the closest tie is given (REL_PRIORITY).
 *
 * Search mode, for the app's artist dropdowns (no neighbors, never logs: a
 * partial name typed into a dropdown isn't a lookup that missed):
 *   - q:     typed text (at least 2 characters)
 *   - limit: max results (default 8, max 25)
 *
 * Response:
 *   { artists: [{ id, name, type, disambiguation, area }] }
 *
 * Ranked: exact name, then names starting with q, then names with a word
 * starting with q, then other matches; shorter names first. `area` (usually
 * a city) is null until migration 004 has run and the table is re-seeded.
 */

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

// Relationship types we expose as artist-to-artist edges. Collaborations point
// from the credited artist to the record's artist (seed_supabase.py); the
// response says which way each edge points (`outgoing`).
const ARTIST_REL_TYPES = new Set([
  "member_of",
  "former_member_of",
  "support_musician",
  "performs_as",
  "in_collaboration",
  "collaborated_with",
  "produced_for",
  "opened_for",
]);

// Search candidates fetched per pattern before ranking.
const SEARCH_CANDIDATES = 100;

interface ArtistRow {
  mbid: string;
  name: string;
  type: string;
  disambiguation?: string | null;
  area?: string | null;
}

function searchRank(name: string, q: string): number {
  const n = name.toLowerCase();
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  if (n.includes(` ${q}`)) return 2;
  return 3;
}

async function searchArtists(q: string, limit: number): Promise<Response> {
  if (q.length < 2) return json({ artists: [] });
  // Match the typed text literally (no LIKE wildcards from the user).
  const pattern = q.replace(/[\\%_]/g, "\\$&");
  // select("*") so the optional area column is returned once migration 004 has run.
  const [prefix, contains] = await Promise.all([
    supabase.from("artists").select("*").ilike("name", `${pattern}%`).limit(SEARCH_CANDIDATES),
    supabase.from("artists").select("*").ilike("name", `%${pattern}%`).limit(SEARCH_CANDIDATES),
  ]);
  const error = prefix.error ?? contains.error;
  if (error) return json({ error: error.message }, 500);

  const byId = new Map<string, ArtistRow>();
  for (const row of [...(prefix.data ?? []), ...(contains.data ?? [])] as ArtistRow[]) {
    byId.set(row.mbid, row);
  }
  const lower = q.toLowerCase();
  const artists = [...byId.values()]
    .sort((a, b) =>
      searchRank(a.name, lower) - searchRank(b.name, lower) ||
      a.name.length - b.name.length ||
      a.name.localeCompare(b.name))
    .slice(0, limit)
    .map((a) => ({
      id: a.mbid,
      name: a.name,
      type: a.type,
      disambiguation: a.disambiguation || null,
      area: a.area || null,
    }));
  return json({ artists });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

// rel_types: code -> name (the same codes as the browser graph's scripts/graph_schema.py). Fixed, so kept.
// A Discogs membership (member_discogs: Discogs doesn't say who has left) is answered as member_of, as the app
// shows it (src/db/graphDb.ts REL_ALIASES).
const REL_ALIASES: Record<string, string> = { member_discogs: "member_of" };
let relNames: Map<number, string> | null = null;

async function relTypeNames(): Promise<Map<number, string>> {
  if (relNames) return relNames;
  const { data, error } = await supabase.from("rel_types").select("code, name");
  if (error) throw new Error(error.message);
  relNames = new Map((data ?? []).map((r: { code: number; name: string }) => [r.code, REL_ALIASES[r.name] ?? r.name]));
  return relNames;
}

interface ResolvedArtist {
  id: number;
  mbid: string;
  name: string;
  type: string;
}

interface Neighbor {
  node: { id: string; name: string; type: string };
  relType: string;
  outgoing: boolean;
  count: number;
}

/** A relationships row: artist numbers (artists.id) and a type code (rel_types, migration 012). */
interface EdgeRow {
  source_id: number;
  target_id: number;
  rel_type: number;
  count: number | null;
}

interface Link {
  relType: string;
  outgoing: boolean;
  count: number;
}

// When two artists are linked more than one way, the neighbor is answered with one of them: the closest tie
// (band ties first, as the app lists moves), then the larger count, then the looked-up artist as the source.
const REL_PRIORITY = ["performs_as", "member_of", "in_collaboration", "former_member_of", "support_musician",
  "collaborated_with", "produced_for", "opened_for"];

function better(a: Link, b: Link): boolean {
  const pa = REL_PRIORITY.indexOf(a.relType), pb = REL_PRIORITY.indexOf(b.relType);
  if (pa !== pb) return pa < pb;
  if (a.count !== b.count) return a.count > b.count;
  return a.outgoing && !b.outgoing;
}

const CHUNK = 200;   // neighbor rows fetched per IN list

/** The artist an old id now points to (a Discogs person MusicBrainz has since added: migration 013), if any. */
async function redirected(id: string): Promise<ResolvedArtist | null> {
  const { data: r, error } = await supabase.from("artist_redirects").select("new_id").eq("old_id", id).maybeSingle();
  if (error || !r) return null;   // error: migration 013 not run yet
  const { data } = await supabase.from("artists").select("id, mbid, name, type").eq("mbid", r.new_id).limit(1).maybeSingle();
  return data ?? null;
}

/** The artist's 1-hop neighbors, both directions: one entry per neighbor (see REL_PRIORITY). */
async function fetchNeighbors(artist: ResolvedArtist): Promise<Neighbor[]> {
  const self = artist.id;
  const names = await relTypeNames();
  const { data: edges, error } = await supabase
    .from("relationships")
    .select("source_id, target_id, rel_type, count")
    .or(`source_id.eq.${self},target_id.eq.${self}`);
  if (error) throw new Error(error.message);

  const links = new Map<number, Link>();
  for (const e of (edges ?? []) as EdgeRow[]) {
    const relType = names.get(e.rel_type);
    if (!relType || !ARTIST_REL_TYPES.has(relType)) continue;
    const outgoing = e.source_id === self;
    const key = outgoing ? e.target_id : e.source_id;
    if (key === self) continue;
    const link = { relType, outgoing, count: e.count ?? 1 };
    const seen = links.get(key);
    if (!seen || better(link, seen)) links.set(key, link);
  }

  const keys = [...links.keys()];
  const nodes = new Map<number, { mbid: string; name: string; type: string }>();
  for (let i = 0; i < keys.length; i += CHUNK) {
    const { data, error } = await supabase.from("artists").select("id, mbid, name, type").in("id", keys.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    for (const row of data ?? []) nodes.set(row.id, row);
  }
  return [...links.entries()].filter(([key]) => nodes.has(key)).map(([key, link]) => {
    const n = nodes.get(key)!;
    return { node: { id: n.mbid, name: n.name, type: n.type }, ...link };
  });
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }

  try {
    const url = new URL(req.url);
    const mbid = url.searchParams.get("mbid");
    const name = url.searchParams.get("name");
    const logMiss = url.searchParams.get("log") !== "0";

    const q = url.searchParams.get("q");
    if (q !== null) {
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 8, 1), 25);
      return await searchArtists(q.trim(), limit);
    }

    if (!mbid && !name) {
      return json({ error: "Missing 'mbid', 'name' or 'q' parameter" }, 400);
    }

    // 1. Resolve the artist row.
    let artist: ResolvedArtist | null = null;
    if (mbid) {
      const { data } = await supabase.from("artists").select("id, mbid, name, type").eq("mbid", mbid).limit(1).maybeSingle();
      artist = data ?? (await redirected(mbid));
    } else if (name) {
      const { data } = await supabase.from("artists").select("id, mbid, name, type").ilike("name", name).limit(1).maybeSingle();
      artist = data ?? null;
    }

    if (!artist) {
      // Log the miss so we can track missing coverage.
      if (logMiss) {
        await supabase.from("search_misses").insert({
          query: mbid ?? name ?? "",
          source: "graph-neighbors-not-found",
        });
      }
      return json({ found: false, artist: null, neighbors: [] });
    }

    // 2. Its 1-hop neighbors, both directions.
    const neighbors = await fetchNeighbors(artist);

    return json({
      found: true,
      artist: { id: artist.mbid, name: artist.name, type: artist.type },
      neighbors,
    });
  } catch (err) {
    return json({ error: (err as Error).message }, 500);
  }
});
