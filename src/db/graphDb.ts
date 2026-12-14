import initSqlJs, { type SqlJsConfig } from "sql.js";
import { bfsDistances, bfsDistancesAsync } from "../game/distance";
import { foldName } from "./fold";
import { NotTheFile, downloadWithResume } from "./download";

// Use the proper type from our declaration
interface DB {
  run(sql: string, params?: unknown[]): unknown;
  exec(sql: string, params?: unknown[]): Array<{ columns: string[]; values: unknown[][] }>;
  prepare(sql: string): {
    bind(params?: unknown[]): boolean;
    step(): boolean;
    get(): unknown[];
    getAsObject(): Record<string, unknown>;
    free(): void;
    reset(): void;
  };
  close(): void;
}

let db: DB | null = null;
let loadingPromise: Promise<DB> | null = null;

/**
 * Which format the loaded graph is in. Since December 2026 edges hold artist numbers and type codes
 * (scripts/graph_schema.py: `slim`); before, they held MBIDs and type names. Both are read, so an older file (a
 * cached copy, or a rollback on the CDN) still works. `count`: whether edges have their count column (very old
 * graphs don't). `redirects`: whether it has the redirects table (old artist id -> current one, e.g. a Discogs
 * person MusicBrainz has since added: src/db/artistIds.ts).
 */
let format = { slim: true, count: true, redirects: false };

function formatOf(instance: DB): typeof format {
  const has = (sql: string) => instance.exec(sql).length > 0;
  return {
    slim: has("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'rel_types'"),
    count: instance.exec("PRAGMA table_info(edges)")[0]?.values.some((r) => r[1] === "count") ?? false,
    redirects: has("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'redirects'"),
  };
}

/**
 * Relationship types the app shows as another: a Discogs membership (member_discogs: Discogs doesn't say who has
 * left) reads as member_of everywhere, game included. Renamed in the loaded copy's rel_types, so every query sees
 * it; the file keeps its own type (scripts/graph_schema.py).
 */
const REL_ALIASES: Record<string, string> = { member_discogs: "member_of" };

function aliasRelTypes(instance: DB): void {
  for (const [from, to] of Object.entries(REL_ALIASES)) {
    try {
      instance.run("UPDATE rel_types SET name = ? WHERE name = ?", [to, from]);
    } catch {
      /* a file whose rel_types names are unique, so without these types anyway */
    }
  }
}

/** Use this graph (tests: a database built in memory, in either format). */
export function useGraphDb(instance: DB): void {
  format = formatOf(instance);
  if (format.slim) aliasRelTypes(instance);
  db = instance;
  nameIndex = null;
}

/**
 * Load the SQLite database from the public directory.
 * Returns the same instance if already loaded.
 */
export async function getDb(): Promise<DB> {
  if (db) return db;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    // Load sql.js WASM
    const wasmUrl = `${window.location.origin}${import.meta.env.BASE_URL}sql-wasm.wasm`;
    const config: SqlJsConfig = {
      locateFile: () => wasmUrl,
    };

    const SQL = await initSqlJs(config);

    // Fetch the database file (gzipped).
    //
    // Order of preference:
    //   1. Same-origin committed file (`<base>/graph.db.gz`) — fast, no CORS.
    //   2. CDN URL (Cloudflare R2) — fallback when the local file isn't
    //      available (fresh clone without a regen, or a host that can't serve
    //      the file such as Cloudflare's 25 MiB asset cap). The CDN URL comes
    //      from VITE_GRAPH_DB_URL if set, else a build-time default that is the
    //      R2 URL on Cloudflare builds (see vite.config.ts __GRAPH_DB_CDN_URL__).
    //
    // Locally this means dev uses your generated public/graph.db.gz when present
    // and transparently falls back to the CDN when it isn't.
    const localUrl = `${import.meta.env.BASE_URL}graph.db.gz`;
    const cdnUrl = import.meta.env.VITE_GRAPH_DB_URL || __GRAPH_DB_CDN_URL__;
    // On Cloudflare the file is never deployed next to the app, so go straight to the CDN (no 404 first)
    const candidates = (__ASSETS_ON_CDN__ && cdnUrl ? [cdnUrl] : [localUrl, cdnUrl]).filter((u): u is string => Boolean(u));

    // A dropped connection is resumed rather than failing the whole download (see download.ts).
    let bytes: Uint8Array | null = null;
    const errors: string[] = [];
    for (const url of candidates) {
      try {
        bytes = await downloadWithResume(url);
        break;
      } catch (e) {
        // Not served here, or a network/CORS failure that retrying didn't fix — try the next candidate.
        errors.push(e instanceof NotTheFile ? e.message : `${url} → ${e instanceof Error ? e.message : "fetch failed"}`);
      }
    }

    if (!bytes) {
      throw new Error(
        "Graph database could not be loaded. Run 'python3 scripts/process_mb_dump.py' to generate " +
        "public/graph.db.gz, or set VITE_GRAPH_DB_URL to a reachable CDN URL. Tried: " +
        errors.join("; ")
      );
    }

    // Check if we need to manually decompress:
    // If Content-Encoding: gzip was set, browser already decompressed it.
    // If not (e.g., GitHub Pages / R2 raw bytes), detect gzip via magic number.
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      // Gzip magic number detected — need manual decompression. Only the
      // decompressed copy is kept, so a phone doesn't hold both at once.
      bytes = new Uint8Array(await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
    }

    useGraphDb(new SQL.Database(bytes) as unknown as DB);
    return db!;
  })();

  // Let a later call retry after a failed download instead of reusing the rejection.
  loadingPromise.catch(() => {
    loadingPromise = null;
  });

  return loadingPromise;
}

/**
 * Start downloading the graph in the background without blocking anything.
 * Until it finishes, src/db/graphSource.ts answers lookups from Postgres.
 */
export function preloadDb(): void {
  getDb().catch(() => {
    /* lookups keep using the server; the next getDb() call retries */
  });
}

/**
 * Check if the database is loaded.
 */
export function isDbLoaded(): boolean {
  return db !== null;
}

// --- Query helpers ---

export interface NodeRecord {
  id: string;
  name: string;
  type: string;
}

/**
 * Look up a node by name (case-insensitive).
 */
export function findNodeByName(name: string): NodeRecord | null {
  if (!db) return null;
  const stmt = db.prepare("SELECT id, name, type FROM nodes WHERE name = ? COLLATE NOCASE");
  stmt.bind([name]);
  if (stmt.step()) {
    const row = stmt.getAsObject() as unknown as NodeRecord;
    stmt.free();
    return row;
  }
  stmt.free();
  // The same name but for accents ("Bjork" for "Björk")
  const folded = foldName(name.trim());
  const idx = getNameIndex();
  const i = idx ? idx.folded.indexOf(folded) : -1;
  return i >= 0 ? findNodeById(idx!.ids[i]!) : null;
}

/**
 * Every artist's name, folded (foldName), for searches that ignore case and accents: SQLite's LIKE only ignores
 * the case of A–Z. Built on the first search after the graph loads (one pass over its names).
 */
let nameIndex: { ids: string[]; names: string[]; folded: string[] } | null = null;
function getNameIndex(): typeof nameIndex {
  if (!db) return null;
  if (!nameIndex) {
    const ids: string[] = [], names: string[] = [], folded: string[] = [];
    const res = db.exec("SELECT id, name FROM nodes WHERE type != 'album'");
    for (const row of res[0]?.values ?? []) {
      ids.push(row[0] as string);
      names.push(row[1] as string);
      folded.push(foldName(row[1] as string));
    }
    nameIndex = { ids, names, folded };
  }
  return nameIndex;
}

/**
 * Artists whose name contains the query, ignoring case and accents, best first: the name itself, names starting
 * with it, names with a word starting with it, then the rest; shorter names first.
 */
function matchNames(query: string, limit: number): string[] {
  const q = foldName(query.trim());
  const idx = getNameIndex();
  if (!idx || !q) return [];
  const hits: Array<[number, number]> = [];   // [rank, index]
  for (let i = 0; i < idx.folded.length; i++) {
    const f = idx.folded[i]!;
    const at = f.indexOf(q);
    if (at < 0) continue;
    hits.push([f === q ? 0 : at === 0 ? 1 : f.includes(` ${q}`) ? 2 : 3, i]);
  }
  hits.sort((a, b) => a[0] - b[0]
    || idx.names[a[1]]!.length - idx.names[b[1]]!.length
    || (idx.names[a[1]]! < idx.names[b[1]]! ? -1 : idx.names[a[1]]! > idx.names[b[1]]! ? 1 : 0));
  return hits.slice(0, limit).map(([, i]) => idx.ids[i]!);
}

/**
 * Look up a node by ID. An id the graph has redirected (a Discogs person MusicBrainz has since added, see
 * src/db/artistIds.ts) finds the artist under its current id.
 */
export function findNodeById(id: string): NodeRecord | null {
  if (!db) return null;
  const sql = format.redirects
    ? "SELECT id, name, type FROM nodes WHERE id = ?1 OR id = (SELECT new FROM redirects WHERE old = ?1) LIMIT 1"
    : "SELECT id, name, type FROM nodes WHERE id = ?";
  const stmt = db.prepare(sql);
  stmt.bind([id]);
  if (stmt.step()) {
    const row = stmt.getAsObject() as unknown as NodeRecord;
    stmt.free();
    return row;
  }
  stmt.free();
  return null;
}

type Statement = ReturnType<DB["prepare"]>;

/**
 * An artist's edges on one side (`from`: the artist is the source or the target): for each, these columns of the
 * artist at the other end, the edge's type name and its count. The artist is looked up by MBID, the one parameter.
 * In the current format edges hold artist numbers and type codes (scripts/graph_schema.py), joined back here.
 */
function edgeQuery(columns: Array<"id" | "name" | "type" | "rel" | "count">, other: "source" | "target", from: "source" | "target"): string {
  const col = { id: "n.id", name: "n.name", type: "n.type", rel: format.slim ? "r.name" : "e.rel_type",
                count: format.count ? "e.count" : "NULL" };
  const select = columns.map((c) => col[c]).join(", ");
  return format.slim
    ? `SELECT ${select} FROM edges e JOIN nodes n ON n.n = e.${other} JOIN rel_types r ON r.code = e.rel_type ` +
      `WHERE e.${from} = (SELECT n FROM nodes WHERE id = ?)`
    : `SELECT ${select} FROM edges e JOIN nodes n ON n.id = e.${other} WHERE e.${from} = ?`;
}

/** Per-type link counts ("<id>|<rel_type>" -> count), worked out once per loaded DB and set of types. */
let relDegrees: { db: DB; key: string; counts: Map<string, number> } | null = null;

/**
 * How many `relType` links (either direction) the node has. Counted for all
 * nodes at once, the first time it's asked, for the given types only (one
 * query over their edges). Null while the graph hasn't loaded.
 */
export function getRelDegree(nodeId: string, relType: string, types: string[]): number | null {
  if (!db) return null;
  const key = [...types].sort().join(",");
  if (relDegrees?.db !== db || relDegrees.key !== key) {
    const counts = new Map<string, number>();
    const marks = types.map(() => "?").join(",");
    // The current format's edges hold artist numbers and type codes (scripts/graph_schema.py): back to MBIDs and
    // type names. The older one holds those already.
    const codes = `SELECT code FROM rel_types WHERE name IN (${marks})`;
    const rows = db.exec(format.slim
      ? `SELECT nd.id, r.name, COUNT(*) FROM (` +
        `SELECT source AS n, rel_type FROM edges WHERE rel_type IN (${codes}) ` +
        `UNION ALL SELECT target AS n, rel_type FROM edges WHERE rel_type IN (${codes})` +
        `) x JOIN nodes nd ON nd.n = x.n JOIN rel_types r ON r.code = x.rel_type GROUP BY x.n, x.rel_type`
      : `SELECT id, rel_type, COUNT(*) FROM (` +
        `SELECT source AS id, rel_type FROM edges WHERE rel_type IN (${marks}) ` +
        `UNION ALL SELECT target AS id, rel_type FROM edges WHERE rel_type IN (${marks})` +
        `) GROUP BY id, rel_type`,
      [...types, ...types]
    )[0]?.values ?? [];
    for (const [id, t, n] of rows) {
      // Two codes can share a name (REL_ALIASES), so add up
      const k = `${id as string}|${t as string}`;
      counts.set(k, (counts.get(k) ?? 0) + (n as number));
    }
    relDegrees = { db, key, counts };
  }
  return relDegrees.counts.get(`${nodeId}|${relType}`) ?? 0;
}

/** getNeighbors' two queries, prepared once per loaded DB: the connection score's search calls it thousands of times. */
let neighborStatements: { db: DB; out: Statement; in: Statement } | null = null;

/**
 * Get all neighbors of a node (both directions). `outgoing` says which way the
 * edge points: true when nodeId is its source. Most relationships read the same
 * either way; "opened_for" goes opener -> headliner. `count` is how often (song
 * credits for collaborations, shows for opened_for); absent for band edges and
 * in graphs built before edges had a count.
 */
export function getNeighbors(
  nodeId: string
): Array<{ node: NodeRecord; relType: string; outgoing: boolean; count?: number }> {
  if (!db) return [];
  if (neighborStatements?.db !== db) {
    neighborStatements = {
      db,
      // Edges where this node is the source / the target
      out: db.prepare(edgeQuery(["id", "name", "type", "rel", "count"], "target", "source")),
      in: db.prepare(edgeQuery(["id", "name", "type", "rel", "count"], "source", "target")),
    };
  }

  const results: Array<{ node: NodeRecord; relType: string; outgoing: boolean; count?: number }> = [];
  for (const [stmt, outgoing] of [[neighborStatements.out, true], [neighborStatements.in, false]] as const) {
    stmt.bind([nodeId]);
    while (stmt.step()) {
      const row = stmt.get();
      results.push({
        node: { id: row[0] as string, name: row[1] as string, type: row[2] as string },
        relType: row[3] as string,
        outgoing,
        ...(typeof row[4] === "number" ? { count: row[4] } : {}),
      });
    }
    stmt.reset();
  }
  return results;
}

/** Steps from this artist to every artist within `maxDepth` (null until the graph has loaded). */
export function distancesFrom(id: string, maxDepth: number): Map<string, number> | null {
  if (!db) return null;
  return bfsDistances(id, (n) => getNeighborIds(n), maxDepth);
}

/**
 * distancesFrom without holding up the page: worked out a slice at a time between frames
 * (a far-reaching end artist takes a second or more). Null if the graph hasn't loaded or
 * `signal` is aborted.
 */
export async function distancesFromAsync(id: string, maxDepth: number, signal?: AbortSignal): Promise<Map<string, number> | null> {
  if (!db) return null;
  return bfsDistancesAsync(id, (n) => getNeighborIds(n), maxDepth, { signal });
}

/**
 * BFS shortest path between two nodes.
 * Returns the path as an array of node IDs (including start and end), or null if no path.
 */
export function bfsShortestPath(startId: string, endId: string, maxDepth = 10, allowedRelTypes?: Set<string>): string[] | null {
  if (!db) return null;
  if (startId === endId) return [startId];

  const visited = new Set<string>([startId]);
  const parent = new Map<string, string>();
  let frontier = [startId];

  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const nextFrontier: string[] = [];

    for (const nodeId of frontier) {
      const neighbors = getNeighborIds(nodeId, allowedRelTypes);
      for (const neighborId of neighbors) {
        if (visited.has(neighborId)) continue;
        visited.add(neighborId);
        parent.set(neighborId, nodeId);

        if (neighborId === endId) {
          // Reconstruct path
          const path: string[] = [endId];
          let current = endId;
          while (current !== startId) {
            current = parent.get(current)!;
            path.unshift(current);
          }
          return path;
        }

        nextFrontier.push(neighborId);
      }
    }

    frontier = nextFrontier;
  }

  return null;
}

/** getNeighborIds' two queries, prepared once per loaded DB (a search calls it for thousands of artists). */
let neighborIdStatements: { db: DB; out: Statement; in: Statement } | null = null;

/** The artists linked to this one, either way (for BFS): optionally only through these relationship types. */
function getNeighborIds(nodeId: string, allowedRelTypes?: Set<string>): string[] {
  if (!db) return [];
  if (neighborIdStatements?.db !== db) {
    neighborIdStatements = {
      db,
      out: db.prepare(edgeQuery(["id", "rel"], "target", "source")),
      in: db.prepare(edgeQuery(["id", "rel"], "source", "target")),
    };
  }
  const ids: string[] = [];
  for (const stmt of [neighborIdStatements.out, neighborIdStatements.in]) {
    stmt.bind([nodeId]);
    while (stmt.step()) {
      const row = stmt.get();
      if (allowedRelTypes && !allowedRelTypes.has(row[1] as string)) continue;
      ids.push(row[0] as string);
    }
    stmt.reset();
  }
  return ids;
}

/**
 * Search nodes by name (partial match).
 */
export function searchNodes(query: string, limit = 10): NodeRecord[] {
  return searchArtists(query, limit).map(({ id, name, type }) => ({ id, name, type }));
}

export interface ArtistMatch extends NodeRecord {
  /** MusicBrainz disambiguation comment, if the graph has that column. */
  disambiguation?: string;
  /** Begin area (often a city) or area, if the graph has that column. */
  area?: string;
}

let detailColumns: { disambiguation: boolean; area: boolean; genres: boolean } | null = null;

/** Whether the loaded graph stores disambiguation/area (graphs from newer pipeline runs). */
export function hasDetailColumns(): boolean {
  if (!db) return false;
  const cols = getDetailColumns();
  return cols.disambiguation || cols.area;
}

/** Which optional detail columns this graph's nodes table has (added by newer pipeline runs). */
function getDetailColumns(): { disambiguation: boolean; area: boolean; genres: boolean } {
  if (detailColumns) return detailColumns;
  const cols = new Set<string>();
  const res = db!.exec("PRAGMA table_info(nodes)");
  for (const row of res[0]?.values ?? []) cols.add(row[1] as string);
  const genreTable = db!.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'genres'").length > 0;
  detailColumns = { disambiguation: cols.has("disambiguation"), area: cols.has("area"),
                    genres: cols.has("genres") && genreTable };
  return detailColumns;
}

export interface ArtistDetails {
  /** MusicBrainz disambiguation comment. */
  disambiguation?: string;
  /** MusicBrainz genres, most voted first (2+ votes; top 3 plus ties). Empty when none. */
  genres: string[];
}

let genreNames: Map<number, string> | null = null;

/**
 * What the info panel shows about an artist beyond its name, from the local
 * graph. Null when the graph hasn't loaded or doesn't have the artist; a graph
 * built before the genre columns existed gives no genres.
 */
export function getArtistDetails(id: string): ArtistDetails | null {
  if (!db) return null;
  const cols = getDetailColumns();
  const stmt = db.prepare(
    `SELECT ${cols.disambiguation ? "disambiguation" : "NULL"}, ${cols.genres ? "genres" : "NULL"} FROM nodes WHERE id = ?`
  );
  stmt.bind([id]);
  const row = stmt.step() ? stmt.get() : null;
  stmt.free();
  if (!row) return null;
  if (cols.genres && !genreNames) {
    genreNames = new Map((db.exec("SELECT id, name FROM genres")[0]?.values ?? []).map((r) => [r[0] as number, r[1] as string]));
  }
  const genres = typeof row[1] === "string" && row[1]
    ? row[1].split(",").map((g) => genreNames?.get(Number(g))).filter((g): g is string => Boolean(g))
    : [];
  return { ...(row[0] ? { disambiguation: row[0] as string } : {}), genres };
}

/**
 * Search-as-you-type artist lookup (persons and groups, no albums). Ranks an
 * exact name first, then names starting with the query, then names with a
 * word starting with it, then any substring match; shorter names first within
 * each rank.
 */
export function searchArtists(query: string, limit = 10): ArtistMatch[] {
  if (!db) return [];
  const ids = matchNames(query, limit);
  if (ids.length === 0) return [];
  const cols = getDetailColumns();
  const select = [
    "id", "name", "type",
    cols.disambiguation ? "disambiguation" : "NULL",
    cols.area ? "area" : "NULL",
  ].join(", ");
  const results = db.exec(`SELECT ${select} FROM nodes WHERE id IN (${ids.map(() => "?").join(", ")})`, ids);
  const byId = new Map((results[0]?.values ?? []).map((row) => [row[0] as string, row] as const));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [{
      id,
      name: row[1] as string,
      type: row[2] as string,
      ...(row[3] ? { disambiguation: row[3] as string } : {}),
      ...(row[4] ? { area: row[4] as string } : {}),
    }] : [];
  });
}
