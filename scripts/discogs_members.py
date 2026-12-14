"""
Discogs people for the graph. The rule: Discogs adds people, never groups.

For each group already in the graph (every group comes from MusicBrainz), its members on Discogs:
  - a member MusicBrainz has (their MusicBrainz entry links to their Discogs page) and the graph has: a
    member_discogs link to the group, unless MusicBrainz already ties the two (member, former member, support);
  - a member MusicBrainz doesn't have: a MusicBrainz artist of the same name, not linked to Discogs, already next to
    the group or its members is taken to be them (a link as above); else a new person, id "discogs:<Discogs id>",
    with a member_discogs link to each of their groups in the graph;
  - skipped: members MusicBrainz has outside the graph (the graph's reach stays MusicBrainz's), a member that is
    itself a group on Discogs, a Discogs id linked from several MusicBrainz artists in the graph, and groups with more
    than MAX_MEMBERS members on Discogs (orchestras, choirs, collectives).
Discogs doesn't say who has left, so member_discogs is its own type; the app and graph-neighbors show it as a
member (src/db/graphDb.ts REL_ALIASES).

Once MusicBrainz has a person (linked to their Discogs page), the next build uses their MBID, and redirects() maps
their old discogs: id to it, so links, puzzles and saved games still find them.

Data: Discogs' monthly artists dump (CC0: data.discogs.com), parsed once into DISCOGS_DIR/<dump>_members.json.gz;
MusicBrainz's url and l_artist_url tables (which MusicBrainz artist is which Discogs artist), filtered once into
DISCOGS_DIR/mb_discogs_<size of url>.tsv.
"""
import datetime
import gzip
import json
import re
import shutil
import sqlite3
import tempfile
import unicodedata
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path
from typing import Iterable

DATA_DIR = Path(__file__).parent / "data"
DISCOGS_DIR = DATA_DIR / "discogs"
DUMP_URL = "https://data.discogs.com/?download=data%2F{year}%2Fdiscogs_{date}_artists.xml.gz"
REL_TYPE = "member_discogs"
PREFIX = "discogs:"
MAX_MEMBERS = 40
BAND_RELS = frozenset({"member_of", "former_member_of", "support_musician", REL_TYPE})
DISCOGS_ARTIST_URL = re.compile(r"discogs\.com/(?:[a-z]{2}/)?artist/(\d+)")
USER_AGENT = "Banded/0.1 ( https://banded.fm )"


def norm(s: str | None) -> str:
    """A name for comparing: no accents, case or punctuation."""
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def clean(s: str | None) -> str:
    """A Discogs name without its "(2)" disambiguation suffix."""
    return re.sub(r"\s+\(\d+\)$", "", s or "")


# --- Discogs' dump ---------------------------------------------------------------------------------------------

def latest_dump(today: datetime.date | None = None, months: int = 4) -> Path:
    """The artists dump for the newest month there is: on disk, else downloaded (Discogs publishes one a month,
    dated the 1st; this month's may not be out yet)."""
    DISCOGS_DIR.mkdir(parents=True, exist_ok=True)
    today = today or datetime.date.today()
    for back in range(months):
        y, m = today.year, today.month - back
        if m < 1:
            y, m = y - 1, m + 12
        date = f"{y}{m:02d}01"
        path = DISCOGS_DIR / f"discogs_{date}_artists.xml.gz"
        if path.exists():
            return path
        part = path.with_name(path.name + ".part")
        try:
            req = urllib.request.Request(DUMP_URL.format(year=y, date=date), headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=60) as r, open(part, "wb") as f:
                print(f"  Downloading Discogs artists dump {date}...", flush=True)
                shutil.copyfileobj(r, f, 1 << 20)
            with open(part, "rb") as f:
                if f.read(2) != b"\x1f\x8b":      # an error page, not the dump
                    raise ValueError("not gzip")
            part.rename(path)
            return path
        except (urllib.error.URLError, ValueError, TimeoutError):
            part.unlink(missing_ok=True)
    raise RuntimeError(f"No Discogs artists dump in the last {months} months (see {DUMP_URL})")


def read_members(dump: Path) -> tuple[dict[int, str], dict[int, set[int]]]:
    """(member names, group -> its members) from the dump: both sides of Discogs' memberships (a group's
    <members>, a person's <groups>). Names are kept only for members. Cached next to the dump."""
    cache = dump.with_name(dump.name.replace("_artists.xml.gz", "_members.json.gz"))
    if cache.exists():
        with gzip.open(cache, "rt", encoding="utf-8") as f:
            data = json.load(f)
        return ({int(k): v for k, v in data["names"].items()},
                {int(k): set(v) for k, v in data["members"].items()})
    print(f"  Reading {dump.name} (a few minutes, once)...", flush=True)
    names: dict[int, str] = {}
    members: dict[int, set[int]] = defaultdict(set)
    with gzip.open(dump) as f:
        for _, el in ET.iterparse(f, events=("end",)):
            if el.tag != "artist":
                continue
            a = int(el.findtext("id") or 0)
            groups = [int(g.get("id")) for g in el.findall("groups/name") if g.get("id")]
            if groups:
                names[a] = el.findtext("name") or ""
                for g in groups:
                    members[g].add(a)
            for m in el.findall("members/name"):
                if m.get("id"):
                    members[a].add(int(m.get("id")))
                    names.setdefault(int(m.get("id")), m.text or "")   # a member with no entry of their own
            el.clear()
    tmp = cache.with_name(cache.name + ".part")
    with gzip.open(tmp, "wt", encoding="utf-8") as f:
        json.dump({"names": names, "members": {g: sorted(ms) for g, ms in members.items()}}, f)
    tmp.rename(cache)
    return names, dict(members)


# --- MusicBrainz's links to Discogs ------------------------------------------------------------------------------

def mb_links(data_dir: Path = DATA_DIR) -> list[tuple[int, int]]:
    """(MusicBrainz artist row id, Discogs artist id) for every MusicBrainz artist linked to a Discogs artist page.
    The url table is ~3 GB, so the links are filtered out once per dump."""
    url_file = data_dir / "mbdump" / "url"
    cache = DISCOGS_DIR / f"mb_discogs_{url_file.stat().st_size}.tsv"
    if not cache.exists():
        print("  Finding MusicBrainz's links to Discogs (once per dump)...", flush=True)
        discogs_url: dict[int, int] = {}
        with open(url_file, encoding="utf-8") as f:
            for line in f:
                if "discogs.com" in line:
                    p = line.split("\t", 3)
                    m = DISCOGS_ARTIST_URL.search(p[2])
                    if m:
                        discogs_url[int(p[0])] = int(m.group(1))
        DISCOGS_DIR.mkdir(parents=True, exist_ok=True)
        tmp = cache.with_name(cache.name + ".part")
        with open(data_dir / "mbdump" / "l_artist_url", encoding="utf-8") as f, open(tmp, "w") as out:
            for line in f:
                p = line.split("\t", 4)       # id, link, entity0 (artist), entity1 (url), ...
                d = discogs_url.get(int(p[3]))
                if d is not None:
                    out.write(f"{p[2]}\t{d}\n")
        tmp.rename(cache)
    with open(cache) as f:
        return [(int(a), int(d)) for a, d in (line.split("\t") for line in f)]


# --- Matching ----------------------------------------------------------------------------------------------------

class Discogs:
    """Everything a build matches against: loaded once, matched per graph (match())."""

    def __init__(self, names: dict[int, str], members: dict[int, set[int]], links: Iterable[tuple[int, int]],
                 artists: dict[int, dict], dump: str = ""):
        self.names, self.members, self.dump = names, members, dump
        self.d2m: dict[int, set[str]] = defaultdict(set)       # Discogs id -> MBIDs linked to it
        linked: set[int] = set()
        for a, d in links:
            if a in artists:
                self.d2m[d].add(artists[a]["gid"])
                linked.add(a)
        # MusicBrainz artists not linked to Discogs, by name: who a Discogs-only member might be
        self.unlinked: dict[str, list[str]] = defaultdict(list)
        for i, d in artists.items():
            if i not in linked:
                self.unlinked[norm(d["name"])].append(d["gid"])

    @classmethod
    def load(cls, artists: dict[int, dict], data_dir: Path = DATA_DIR) -> "Discogs":
        dump = latest_dump()
        names, members = read_members(dump)
        return cls(names, members, mb_links(data_dir), artists, dump.name.split("_")[1])

    def _in_graph(self, d: int, graph: set[str]) -> str | None | bool:
        """The graph's MBID for a Discogs id: None when MusicBrainz has no artist linked to it, False when it does
        but not exactly one in the graph."""
        ms = self.d2m.get(d)
        if not ms:
            return None
        inside = [m for m in ms if m in graph]
        return inside[0] if len(inside) == 1 else False

    def match(self, types: dict[str, str], edges: Iterable[tuple[str, str, str]]):
        """For a graph (MBID -> "person"/"group", and its edges (source, target, rel type)): the Discogs people to add
        ({Discogs id: (name, sorted group MBIDs)}), the member_discogs links between artists it has ({(member,
        group)}), and counts of what was found."""
        graph = set(types)
        adj: dict[str, set[str]] = defaultdict(set)
        band: set[frozenset] = set()
        for s, t, rel in edges:
            adj[s].add(t)
            adj[t].add(s)
            if rel in BAND_RELS:
                band.add(frozenset((s, t)))
        stats: Counter = Counter()
        people: dict[int, set[str]] = defaultdict(set)
        links: set[tuple[str, str]] = set()
        for g, ms in self.members.items():
            gm = self._in_graph(g, graph)
            if not gm or types[gm] != "group":
                continue
            if len(ms) > MAX_MEMBERS:
                stats["skipped: ensemble of more than %d" % MAX_MEMBERS] += len(ms)
                continue
            for m in ms:
                mm = self._in_graph(m, graph)
                if mm is False:
                    stats["skipped: MusicBrainz has them outside the graph, or twice"] += 1
                    continue
                if mm:
                    if mm == gm:
                        stats["skipped: the group itself"] += 1
                    elif frozenset((gm, mm)) in band:
                        stats["MusicBrainz already has it"] += 1
                    else:
                        stats["new link between artists in the graph"] += 1
                        links.add((mm, gm))
                    continue
                if m in self.members:
                    stats["skipped: a group on Discogs"] += 1
                    continue
                same = [x for x in self.unlinked.get(norm(clean(self.names.get(m))), ())
                        if x in graph and (gm in adj[x] or adj[x] & adj[gm])]
                if len(same) == 1:
                    stats["MusicBrainz namesake next to the group"] += 1
                    if frozenset((gm, same[0])) not in band:
                        links.add((same[0], gm))
                    continue
                stats["new person"] += 1
                people[m].add(gm)
        named = {d: (clean(self.names.get(d)) or f"Discogs artist {d}", sorted(gs)) for d, gs in people.items()}
        return named, links, stats

    def redirects(self, previous_people: Iterable[str], previous: dict[str, str], people: Iterable[int],
                  graph: set[str]) -> dict[str, str]:
        """Old artist id -> current one: a discogs: person from an earlier build that MusicBrainz now has (exactly
        one artist in the graph linked to their Discogs page), plus the earlier build's redirects, followed on."""
        now = {f"{PREFIX}{d}" for d in people}
        out: dict[str, str] = {}
        for old in set(previous_people) - now:
            m = self._in_graph(int(old[len(PREFIX):]), graph)
            if m:
                out[old] = m
        for old, new in previous.items():
            out.setdefault(old, out.get(new, new))
        return out


def previous_graph(path: Path) -> tuple[set[str], dict[str, str]]:
    """The discogs: people and redirects of the graph built last time (graph.db or .gz): the local build, else the
    published one (the graph isn't in git), so redirects carry on from a fresh clone; empty if neither is there."""
    import graph_schema
    try:
        path = graph_schema.local_graph(path)
    except OSError as e:
        print(f"  No previous graph ({e}): no redirects carried over")
    if not path.exists():
        return set(), {}
    tmp = None
    with open(path, "rb") as f:
        if f.read(2) == b"\x1f\x8b":
            tmp = Path(tempfile.mkstemp(suffix=".db")[1])
            with gzip.open(path, "rb") as src, open(tmp, "wb") as dst:
                shutil.copyfileobj(src, dst, 1 << 20)
    conn = sqlite3.connect(str(tmp or path))
    try:
        people = {r[0] for r in conn.execute("SELECT id FROM nodes WHERE id LIKE ?", (PREFIX + "%",))}
        has = conn.execute("SELECT 1 FROM sqlite_master WHERE name = 'redirects'").fetchone()
        redirects = dict(conn.execute("SELECT old, new FROM redirects")) if has else {}
    finally:
        conn.close()
        if tmp:
            tmp.unlink()
    return people, redirects


def report(people: dict, links: set, stats: Counter) -> None:
    for k, v in stats.most_common():
        print(f"    {v:>9,}  {k}")
    print(f"  Discogs: {len(people):,} new people, {len(links):,} links between artists already in the graph")
