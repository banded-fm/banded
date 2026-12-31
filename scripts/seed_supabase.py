#!/usr/bin/env python3
"""
Seed Supabase PostgreSQL with the music graph.

Same inputs as process_mb_dump.py (load_graph_inputs): the curated seed artists
at 6 hops plus every artist with a concert in banded-data at CONCERTDB_HOPS
(default 6), over band relationships. Unlike the browser graph it is never cut
down to fit a download size: Postgres answers for the artists graph.db.gz leaves out.

Writes:
  artists        — every reachable artist (mbid, name, type, disambiguation, area,
                   genre_ids: ids into `genres`, most voted first; see pick_genres)
  genres         — every genre an artist uses (id, name), replaced on each run
  relationships  — (artist numbers from artists.id and a type code from rel_types: migration 012)
                   band relationships between them (member_of, former_member_of,
                   support_musician, performs_as, in_collaboration), and collaborations from each reachable
                   artist to the artists whose records they produced or performed
                   on (produced_for, collaborated_with; `count` = song credits), and
                   opener -> headliner from the banded-data ledger (opened_for; `count` =
                   shows; the pairs add_concertdb_edges.py adds to the browser graph).
                   Opener links the ledger no longer has are deleted. And members of seeded
                   groups from Discogs (member_discogs; discogs_members.py).
  artist_redirects — an old discogs: artist id -> the MBID MusicBrainz has since given them
                   (migration 013). Discogs people and links no longer found are deleted.

No album table and no per-album credit rows (migration 005 removes the old ones).

Usage:
    pip install psycopg2-binary
    export SUPABASE_DB_URL='postgresql://...'
    python3 scripts/seed_supabase.py            # after process_mb_dump.py has extracted the dump
    python3 scripts/seed_supabase.py --dry-run  # count the rows, write nothing (no SUPABASE_DB_URL needed)
"""

import os
import sys
from pathlib import Path

try:
    import psycopg2
    from psycopg2.extras import execute_values
except ImportError:
    psycopg2 = None              # only needed to write; --dry-run works without it

sys.path.insert(0, str(Path(__file__).parent))
import process_mb_dump as mb  # noqa: E402
import add_concertdb_edges as cdb  # noqa: E402
import discogs_members as dm  # noqa: E402

BATCH_SIZE = 5000
OPENER_MIN_CONF = 0.4   # as add_concertdb_edges.py's default

# Needs migrations 004 (artists.area) and 006 (genres, artists.genre_ids).
# A row is only rewritten when something in it changed: Postgres keeps the old copy of every updated row until it's
# vacuumed, so rewriting all ~1M unchanged rows on a re-seed could briefly double the tables (the plan has 500 MB).
ARTIST_UPSERT = (
    "INSERT INTO artists (mbid, name, type, disambiguation, country, area, genre_ids) VALUES %s "
    "ON CONFLICT (mbid) DO UPDATE SET name=EXCLUDED.name, type=EXCLUDED.type, "
    "disambiguation=EXCLUDED.disambiguation, country=EXCLUDED.country, area=EXCLUDED.area, "
    "genre_ids=EXCLUDED.genre_ids "
    "WHERE (artists.name, artists.type, artists.disambiguation, artists.country, artists.area, artists.genre_ids) "
    "IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.type, EXCLUDED.disambiguation, EXCLUDED.country, EXCLUDED.area, "
    "EXCLUDED.genre_ids)"
)
GENRE_INSERT = "INSERT INTO genres (id, name) VALUES %s"


def artist_row(d: dict) -> tuple:
    return (d["gid"], d["name"], mb.node_type(d["type"]), d["disambiguation"], None, d["area"],
            d.get("genres") or None)     # NULL, not an empty array, for no genres
REL_UPSERT = (   # (source MBID, target MBID, type name, count) rows, stored by artist number and type code
    "INSERT INTO relationships (source_id, target_id, rel_type, count) "
    "SELECT s.id, t.id, r.code, v.count FROM (VALUES %s) AS v (source, target, rel, count) "
    "JOIN artists s ON s.mbid = v.source JOIN artists t ON t.mbid = v.target JOIN rel_types r ON r.name = v.rel "
    "ON CONFLICT (source_id, target_id, rel_type) DO UPDATE SET count=EXCLUDED.count "
    "WHERE relationships.count IS DISTINCT FROM EXCLUDED.count"   # only changed rows (see ARTIST_UPSERT)
)


def get_db_url():
    url = os.environ.get("SUPABASE_DB_URL")
    if not url:
        print("ERROR: Set SUPABASE_DB_URL environment variable.")
        sys.exit(1)
    return url


def insert(conn, sql, rows, label):
    if conn is None:                     # --dry-run
        count = sum(1 for _ in rows)
        print(f"  Would write: {count} {label}")
        return count
    cur = conn.cursor()
    batch, count = [], 0
    for row in rows:
        batch.append(row)
        if len(batch) >= BATCH_SIZE:
            execute_values(cur, sql, batch)
            count += len(batch)
            batch = []
            if count % 50000 == 0:
                print(f"  {count}...")
                conn.commit()
    if batch:
        execute_values(cur, sql, batch)
        count += len(batch)
    conn.commit()
    print(f"  Done: {count} {label}")
    return count


def seed_discogs(conn, artists, relationships, reachable, owners, kept, by_gid):
    """Members of seeded groups from Discogs (discogs_members.py): people MusicBrainz doesn't have, as artists
    "discogs:<id>", and member_discogs links; redirects for people MusicBrainz has since added; and the Discogs
    people and links no longer found, deleted. Needs migration 013."""
    print("\nSeeding Discogs members...")
    cur = conn.cursor() if conn is not None else None
    if cur is not None:
        cur.execute("SELECT 1 FROM rel_types WHERE name = %s", (dm.REL_TYPE,))
        if cur.fetchone() is None:
            sys.exit("ERROR: run supabase/migrations/013_discogs.sql first (rel_types has no member_discogs)")
    seeded = reachable | owners
    types = {g: mb.node_type(by_gid[g]["type"]) for g in seeded if g in by_gid}
    edges = [*mb.band_edges(relationships, artists, reachable), *kept]
    discogs = dm.Discogs.load(artists)
    people, links, stats = discogs.match(types, edges)
    dm.report(people, links, stats)
    ids = {d: f"{dm.PREFIX}{d}" for d in people}
    insert(conn, ARTIST_UPSERT, ((ids[d], name, "person", None, None, None, None) for d, (name, _) in people.items()),
           "Discogs people")
    pairs = [(ids[d], g) for d, (_, groups) in people.items() for g in groups] + sorted(links)
    insert(conn, REL_UPSERT, ((m, g, dm.REL_TYPE, 1) for m, g in pairs), "Discogs member links")
    if cur is None:
        return
    cur.execute("SELECT mbid FROM artists WHERE mbid LIKE %s", (dm.PREFIX + "%",))
    before = {r[0] for r in cur.fetchall()}
    cur.execute("SELECT old_id, new_id FROM artist_redirects")
    redirects = discogs.redirects(before, dict(cur.fetchall()), people, seeded)
    if redirects:
        execute_values(cur, "INSERT INTO artist_redirects (old_id, new_id) VALUES %s ON CONFLICT (old_id) DO UPDATE "
                       "SET new_id = EXCLUDED.new_id WHERE artist_redirects.new_id IS DISTINCT FROM EXCLUDED.new_id",
                       sorted(redirects.items()))
    gone = sorted(before - set(ids.values()))
    if gone:
        cur.execute("DELETE FROM relationships WHERE source_id IN (SELECT id FROM artists WHERE mbid = ANY(%s))"
                    " OR target_id IN (SELECT id FROM artists WHERE mbid = ANY(%s))", (gone, gone))
        cur.execute("DELETE FROM artists WHERE mbid = ANY(%s)", (gone,))
    cur.execute("CREATE TEMP TABLE current_discogs (source_id TEXT, target_id TEXT)")
    execute_values(cur, "INSERT INTO current_discogs VALUES %s", pairs or [("", "")])
    cur.execute("DELETE FROM relationships l USING rel_types r WHERE l.rel_type = r.code AND r.name = %s"
                " AND NOT EXISTS (SELECT 1 FROM current_discogs c JOIN artists s ON s.mbid = c.source_id"
                " JOIN artists t ON t.mbid = c.target_id WHERE s.id = l.source_id AND t.id = l.target_id)",
                (dm.REL_TYPE,))
    stale_links = cur.rowcount
    cur.execute("DROP TABLE current_discogs")
    conn.commit()
    print(f"  {len(redirects)} redirects; removed {len(gone)} Discogs people and {stale_links} Discogs links"
          " no longer found")


def main():
    print("=" * 60)
    print("Banded: Seed Supabase")
    print("=" * 60)

    if not all((mb.DATA_DIR / t).exists() for t in ["mbdump/artist", *mb.DERIVED_TABLES]):
        print("ERROR: Run 'python3 scripts/process_mb_dump.py' first to download the dump.")
        sys.exit(1)

    dry_run = "--dry-run" in sys.argv[1:]
    if not dry_run and psycopg2 is None:
        print("Install psycopg2: pip install psycopg2-binary")
        sys.exit(1)
    db_url = None if dry_run else get_db_url()
    artists, relationships, collaborations, shared_only, curated, concert = mb.load_graph_inputs()
    reachable = mb.bfs_reachable(mb.seed_budgets(curated, concert, mb.CONCERTDB_HOPS), relationships, artists)

    conn = None
    if not dry_run:
        print("\nConnecting to Supabase...")
        conn = psycopg2.connect(db_url)

    # Every genre a seeded artist uses (graph artists and record artists outside it).
    owners = mb.record_artists(collaborations, reachable, shared_only)
    # A pair known only from a shared song credit is kept only when both artists are seeded.
    kept = {k: n for k, n in collaborations.items()
            if k[0] in reachable and (k not in shared_only or k[1] in reachable or k[1] in owners)}
    by_gid = {d["gid"]: d for d in artists.values()}

    # Opener -> headliner pairs from the banded-data ledger, as the browser graph has them; acts not seeded otherwise
    # are added as artists (from the dump when it has them).
    ledger = cdb.DEFAULT_LEDGER
    openers, acts = cdb.read_pairs(ledger, OPENER_MIN_CONF) if ledger.exists() else ([], {})
    opening_acts = sorted({a for p in openers for a in p[:2]} - reachable - owners)
    if not ledger.exists():
        print(f"\nNo banded-data ledger at {ledger}: no opener links")

    names = mb.genre_names()
    used = sorted({i for g in reachable | owners | set(opening_acts) if g in by_gid for i in by_gid[g].get("genres") or ()})
    print("\nSeeding genres...")
    if conn is not None:
        conn.cursor().execute("DELETE FROM genres")   # ids follow MusicBrainz's list: replace, same transaction
    insert(conn, GENRE_INSERT, ((i, names[i - 1]) for i in used), "genres")

    print("\nSeeding artists...")
    insert(conn, ARTIST_UPSERT, (artist_row(d) for d in artists.values() if d["gid"] in reachable), "artists")

    print("\nSeeding band relationships...")
    if conn is not None:
        cur = conn.cursor()
        cur.execute("SELECT 1 FROM rel_types WHERE name = 'in_collaboration'")
        if cur.fetchone() is None:   # REL_UPSERT joins on the name: the edges would be dropped silently
            sys.exit("ERROR: run supabase/migrations/014_stage_names_collaborations.sql first"
                     " (rel_types has no performs_as / in_collaboration)")
    insert(conn, REL_UPSERT,
           ((a, b, rel, 1) for (a, b, rel) in mb.band_edges(relationships, artists, reachable)),
           "band relationships")

    # From a reachable artist to whoever's record it is. The record's artist may be
    # outside the graph: add it as an artist row so the edge resolves.
    print("\nSeeding collaborations...")
    insert(conn, ARTIST_UPSERT, (artist_row(by_gid[g]) for g in owners), "record artists outside the graph")
    insert(conn, REL_UPSERT, ((a, b, rel, n) for (a, b, rel), n in kept.items()), "collaborations")

    if openers:
        print("\nSeeding opener links (banded-data)...")
        insert(conn, ARTIST_UPSERT,
               (artist_row(by_gid[g]) if g in by_gid else
                (g, acts[g][0], cdb.node_type(acts[g][1]), acts[g][2], None, None, None) for g in opening_acts),
               "opening acts outside the graph")
        insert(conn, REL_UPSERT, ((o, h, "opened_for", n) for o, h, n in openers), "opener links")
        if conn is not None:
            cur = conn.cursor()
            cur.execute("CREATE TEMP TABLE current_openers (source_id TEXT, target_id TEXT)")
            execute_values(cur, "INSERT INTO current_openers VALUES %s", [(o, h) for o, h, _ in openers])
            cur.execute("DELETE FROM relationships l USING rel_types r WHERE l.rel_type = r.code AND r.name = 'opened_for'"
                        " AND NOT EXISTS (SELECT 1 FROM current_openers c JOIN artists s ON s.mbid = c.source_id"
                        " JOIN artists t ON t.mbid = c.target_id WHERE s.id = l.source_id AND t.id = l.target_id)")
            print(f"  Removed {cur.rowcount} opener links the ledger no longer has")
            cur.execute("DROP TABLE current_openers")
            conn.commit()

    if "--no-discogs" not in sys.argv[1:]:
        seed_discogs(conn, artists, relationships, reachable, owners, kept, by_gid)

    if conn:
        conn.close()
    print()
    print("=" * 60)
    print("Done!")
    print("=" * 60)


if __name__ == "__main__":
    main()
