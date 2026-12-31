"""
The browser graph's SQLite schema (public/graph.db.gz), for the scripts that write and read it.

    nodes(n INTEGER PRIMARY KEY, id TEXT UNIQUE, name TEXT, type TEXT, disambiguation TEXT, area TEXT, genres TEXT)
        n: the artist's number in this file; id: its MusicBrainz ID, or "discogs:<id>" for a person only Discogs
        knows (scripts/discogs_members.py)
        type: "person", "group"; disambiguation/area NULL when MusicBrainz has none
        genres: genre ids, most voted first ("12,45,301"); NULL when none
    rel_types(code INTEGER PRIMARY KEY, name TEXT): REL_TYPES, numbered. Not UNIQUE: the app renames
        member_discogs (a Discogs membership; Discogs doesn't say who has left) to member_of in its loaded copy
    edges(source INTEGER, target INTEGER, rel_type INTEGER, count INTEGER)
        source/target: nodes.n; rel_type: rel_types.code
        count: song credits for collaborated_with / produced_for, shows for opened_for; NULL for band edges
        performs_as: a person -> their stage name (Maryam Qudus -> Space Moth); in_collaboration: an artist -> a
        named collaboration they're part of (Lou Reed -> Lou Reed & Metallica). Both from MusicBrainz
    genres(id INTEGER PRIMARY KEY, name TEXT): the genres the nodes use
    graph_meta(key TEXT PRIMARY KEY, value TEXT)
    redirects(old TEXT PRIMARY KEY, new TEXT): an artist id the graph used to have -> the id it has now (a
        discogs: person MusicBrainz has since added), so links, puzzles and saved games still find them

Edges hold the artists' numbers and a type code, not their MusicBrainz IDs and the type's name: that makes the
download less than half the size. An MBID is 36 characters, stored three times per edge (the table and its two
indexes), and gzip can't shrink random IDs much.
"""
import shutil
import sqlite3
import urllib.request
from pathlib import Path
from typing import Iterable

# The graph isn't in git: the site loads it from Cloudflare R2 (npm run upload-graph publishes it). A local build
# (public/graph.db.gz, process_mb_dump.py) takes precedence for local dev and the scripts.
CDN_URL = "https://cdn.banded.fm/graph.db.gz"
LOCAL = Path(__file__).resolve().parent.parent / "public" / "graph.db.gz"

# Codes are positions: append new types, never reorder (Supabase's rel_types uses the same codes).
REL_TYPES = ("member_of", "former_member_of", "support_musician", "collaborated_with", "produced_for", "opened_for",
             "member_discogs", "performs_as", "in_collaboration")

TABLES = """
CREATE TABLE nodes (n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, type TEXT NOT NULL,
                    disambiguation TEXT, area TEXT, genres TEXT);
CREATE TABLE rel_types (code INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE edges (source INTEGER NOT NULL, target INTEGER NOT NULL, rel_type INTEGER NOT NULL, count INTEGER);
CREATE TABLE genres (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE graph_meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE redirects (old TEXT PRIMARY KEY, new TEXT NOT NULL);
"""

INDEXES = """
CREATE INDEX IF NOT EXISTS idx_edges_source ON edges(source);
CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(target);
CREATE INDEX IF NOT EXISTS idx_edges_rel_type ON edges(rel_type);
CREATE INDEX IF NOT EXISTS idx_nodes_name ON nodes(name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_nodes_type ON nodes(type);
"""


def create(conn: sqlite3.Connection) -> None:
    """The tables, with rel_types filled in (indexes: index(), once the rows are in)."""
    conn.executescript(TABLES)
    conn.executemany("INSERT INTO rel_types (code, name) VALUES (?, ?)", enumerate(REL_TYPES))


def index(conn: sqlite3.Connection) -> None:
    conn.executescript(INDEXES)


def add_nodes(conn: sqlite3.Connection, rows: Iterable[tuple]) -> None:
    """(MBID, name, type, disambiguation, area, genres) rows; an MBID already in the graph is skipped."""
    conn.executemany("INSERT OR IGNORE INTO nodes (id, name, type, disambiguation, area, genres)"
                     " VALUES (?, ?, ?, ?, ?, ?)", rows)


def add_edges(conn: sqlite3.Connection, rows: Iterable[tuple]) -> int:
    """(source MBID, target MBID, rel type name, count) rows, both artists already in nodes. Returns how many went
    in; raises on an unknown type or artist (a row the graph would silently lose otherwise)."""
    before = conn.execute("SELECT COUNT(*) FROM edges").fetchone()[0]
    wanted = 0

    def params():
        nonlocal wanted
        for source, target, rel, count in rows:
            if rel not in REL_TYPES:
                raise ValueError(f"unknown rel_type {rel!r}")
            wanted += 1
            yield count, source, target, rel
    conn.executemany(
        "INSERT INTO edges (source, target, rel_type, count)"
        " SELECT s.n, t.n, r.code, ? FROM nodes s, nodes t, rel_types r WHERE s.id = ? AND t.id = ? AND r.name = ?",
        params())
    added = conn.execute("SELECT COUNT(*) FROM edges").fetchone()[0] - before
    if added != wanted:
        raise ValueError(f"{wanted - added} of {wanted} edges name an artist that isn't in nodes")
    return added


def add_redirects(conn: sqlite3.Connection, rows: Iterable[tuple[str, str]]) -> int:
    """(old id, current id) rows whose current id is in nodes (others are dropped). Returns how many went in."""
    before = conn.execute("SELECT COUNT(*) FROM redirects").fetchone()[0]
    conn.executemany("INSERT OR REPLACE INTO redirects (old, new) SELECT ?, id FROM nodes WHERE id = ?", rows)
    return conn.execute("SELECT COUNT(*) FROM redirects").fetchone()[0] - before


def fetch(dest: Path = LOCAL, url: str = CDN_URL) -> Path:
    """Download the published graph (the one the site serves) to dest (npm run fetch-graph)."""
    print(f"Downloading the published graph from {url}...", flush=True)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".part")
    req = urllib.request.Request(url, headers={"User-Agent": "Banded scripts (https://banded.fm)"})
    with urllib.request.urlopen(req, timeout=120) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f, 1 << 20)
    tmp.replace(dest)
    return dest


def local_graph(path) -> Path:
    """path, as a Path. The default graph (public/graph.db.gz, not in git) is downloaded first when it's missing:
    a fresh clone gets the published one."""
    path = Path(path)
    if not path.exists() and path.resolve() == LOCAL:
        fetch(path)
    return path


if __name__ == "__main__":
    fetch()
