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

// `relationships` holds artist numbers (artists.id) and a type code (rel_types) since migration 012; before
// it, MBIDs and type names as text. Read whichever it is, so this can be deployed before the migration runs.
// The check is one tiny query, cached for a minute; a failed lookup checks again (fetchNeighbors).
type Format = "numbers" | "text";
const FORMAT_TTL_MS = 60_000;
let format: { value: Format; at: number } | null = null;

async function relationshipsFormat(): Promise<Format> {
  if (format && Date.now() - format.at < FORMAT_TTL_MS) return format.value;
  const { data, error } = await supabase.from("relationships").select("source_id").limit(1);
  if (error) throw new Error(error.message);
  const value: Format = data?.length && typeof data[0].source_id === "string" ? "text" : "numbers";
  format = { value, at: Date.now() };
  return value;
}

// rel_types: code -> name (the same codes as the browser graph's scripts/graph_schema.py). Fixed, so kept.
let relNames: Map<number, string> | null = null;

async function relTypeNames(): Promise<Map<number, string>> {
  if (relNames) return relNames;
  const { data, error } = await supabase.from("rel_types").select("code, name");
  if (error) throw new Error(error.message);
  relNames = new Map((data ?? []).map((r: { code: number; name: string }) => [r.code, r.name]));
  return relNames;
}

interface ResolvedArtist {
  id?: number;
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

interface Link<K> {
  relType: string;
  outgoing: boolean;
  count: number;
  key: K;
}

const CHUNK = 200;   // neighbor rows fetched per IN list

/** A relationships row: artist numbers and a type code, or (before migration 012) MBIDs and a type name. */
interface EdgeRow<K, T> {
  source_id: K;
  target_id: K;
  rel_type: T;
  count: number | null;
}

/** The neighbors of `self` from edges (source, target, type name, count), keyed by `key` (MBID or artist number). */
function collectLinks<K>(self: K, edges: { source: K; target: K; relType: string | undefined; count: number | null }[]) {
  // The other end of each edge, its type and count (song credits for collaborations; 1 for band edges).
  const links = new Map<K, Link<K>>();
  for (const e of edges) {
    if (!e.relType || !ARTIST_REL_TYPES.has(e.relType)) continue;
    const outgoing = e.source === self;
    const key = outgoing ? e.target : e.source;
    if (key === self || links.has(key)) continue;
    links.set(key, { relType: e.relType, outgoing, count: e.count ?? 1, key });
  }
  return links;
}

async function neighborsByNumber(artist: ResolvedArtist): Promise<Neighbor[]> {
  const self = artist.id;
  if (self === undefined) throw new Error("artists.id is missing: run migration 012");
  const names = await relTypeNames();
  const { data: edges, error } = await supabase
    .from("relationships")
    .select("source_id, target_id, rel_type, count")
    .or(`source_id.eq.${self},target_id.eq.${self}`);
  if (error) throw new Error(error.message);
  const links = collectLinks<number>(self, ((edges ?? []) as EdgeRow<number, number>[]).map((e) => (
    { source: e.source_id, target: e.target_id, relType: names.get(e.rel_type), count: e.count })));

  const keys = [...links.keys()];
  const nodes = new Map<number, { mbid: string; name: string; type: string }>();
  for (let i = 0; i < keys.length; i += CHUNK) {
    const { data, error } = await supabase.from("artists").select("id, mbid, name, type").in("id", keys.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    for (const row of data ?? []) nodes.set(row.id, row);
  }
  return [...links.values()].filter((l) => nodes.has(l.key)).map(({ key, relType, outgoing, count }) => {
    const n = nodes.get(key)!;
    return { node: { id: n.mbid, name: n.name, type: n.type }, relType, outgoing, count };
  });
}

/** Before migration 012: relationships by MBID and type name. Remove once 012 has run everywhere. */
async function neighborsByMbid(artist: ResolvedArtist): Promise<Neighbor[]> {
  const { data: edges, error } = await supabase
    .from("relationships")
    .select("source_id, target_id, rel_type, count")
    .or(`source_id.eq.${artist.mbid},target_id.eq.${artist.mbid}`);
  if (error) throw new Error(error.message);
  const links = collectLinks<string>(artist.mbid, ((edges ?? []) as EdgeRow<string, string>[]).map((e) => (
    { source: e.source_id, target: e.target_id, relType: e.rel_type, count: e.count })));

  const keys = [...links.keys()];
  const nodes = new Map<string, { mbid: string; name: string; type: string }>();
  for (let i = 0; i < keys.length; i += CHUNK) {
    const { data, error } = await supabase.from("artists").select("mbid, name, type").in("mbid", keys.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    for (const row of data ?? []) nodes.set(row.mbid, row);
  }
  return [...links.values()].filter((l) => nodes.has(l.key)).map(({ key, relType, outgoing, count }) => {
    const n = nodes.get(key)!;
    return { node: { id: n.mbid, name: n.name, type: n.type }, relType, outgoing, count };
  });
}

async function fetchNeighbors(artist: ResolvedArtist): Promise<Neighbor[]> {
  const read = async () =>
    (await relationshipsFormat()) === "numbers" ? neighborsByNumber(artist) : neighborsByMbid(artist);
  try {
    return await read();
  } catch {
    format = null;   // the table may have just changed format (migration 012): check again, once
    return await read();
  }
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

    // 1. Resolve the artist row (select("*"): includes the artist number once migration 012 has run).
    let artist: ResolvedArtist | null = null;
    if (mbid) {
      const { data } = await supabase.from("artists").select("*").eq("mbid", mbid).limit(1).maybeSingle();
      artist = data ?? null;
    } else if (name) {
      const { data } = await supabase.from("artists").select("*").ilike("name", name).limit(1).maybeSingle();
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
