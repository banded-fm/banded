"""
Discogs people for the graph. The rule: Discogs adds people, never groups.

Which Discogs group a MusicBrainz group is: the one its MusicBrainz entry links to; else, for a group not linked to
Discogs, the Discogs group of the same name that shares a link with it (the same Instagram, Bandcamp, website...),
when exactly one does (links used by more than SHARED_LINK_MAX groups on either side, a label's page say, don't count).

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

Data: Discogs' monthly artists dump (CC0: data.discogs.com), parsed once into DISCOGS_DIR/<dump>_members2.json.gz;
MusicBrainz's url and l_artist_url tables (which MusicBrainz artist is which Discogs artist, and MusicBrainz groups'
other links), filtered once into DISCOGS_DIR/mb_discogs_<size of url>.tsv and mb_group_urls_<size of url>.tsv.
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
SHARED_LINK_MAX = 3          # a link more groups than this have (a label's, a collective's) says nothing about which
SOCIAL_HOSTS = {"instagram.com", "twitter.com", "x.com", "facebook.com", "tiktok.com", "soundcloud.com",
                "youtube.com", "threads.net", "myspace.com", "linktr.ee", "vk.com"}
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


def link_key(url: str) -> str | None:
    """A link, for comparing: no scheme, www., query or trailing slash; on social sites just the profile
    (instagram.com/officialprimitivering). None for Discogs' own pages."""
    u = url.strip().lower()
    u = re.sub(r"^[a-z][a-z0-9+.-]*://", "", u)
    u = re.sub(r"^(www\d?|m|mobile)\.", "", u)
    u = u.split("#")[0].split("?")[0].rstrip("/")
    host, _, path = u.partition("/")
    if not host or host.endswith("discogs.com"):
        return None
    if host in SOCIAL_HOSTS and path:
        parts = path.split("/")
        keep = 2 if parts[0] in ("pages", "people", "channel", "c", "user", "pg") and len(parts) > 1 else 1
        path = "/".join(parts[:keep])
    return f"{host}/{path}" if path else host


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


def read_members(dump: Path) -> tuple[dict[int, str], dict[int, set[int]], dict[int, tuple[str, list[str]]]]:
    """(member names, group -> its members, group -> (its name, its links)) from the dump: both sides of Discogs'
    memberships (a group's <members>, a person's <groups>). Names are kept for members and for groups that list
    their members. Cached next to the dump."""
    cache = dump.with_name(dump.name.replace("_artists.xml.gz", "_members2.json.gz"))
    if cache.exists():
        with gzip.open(cache, "rt", encoding="utf-8") as f:
            data = json.load(f)
        return ({int(k): v for k, v in data["names"].items()},
                {int(k): set(v) for k, v in data["members"].items()},
                {int(k): (v[0], v[1]) for k, v in data["groups"].items()})
    print(f"  Reading {dump.name} (a few minutes, once)...", flush=True)
    names: dict[int, str] = {}
    members: dict[int, set[int]] = defaultdict(set)
    groups_info: dict[int, tuple[str, list[str]]] = {}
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
            listed = [m for m in el.findall("members/name") if m.get("id")]
            for m in listed:
                members[a].add(int(m.get("id")))
                names.setdefault(int(m.get("id")), m.text or "")   # a member with no entry of their own
            if listed:
                groups_info[a] = (el.findtext("name") or "", [u.text for u in el.findall("urls/url") if u.text])
            el.clear()
    tmp = cache.with_name(cache.name + ".part")
    with gzip.open(tmp, "wt", encoding="utf-8") as f:
        json.dump({"names": names, "members": {g: sorted(ms) for g, ms in members.items()},
                   "groups": groups_info}, f)
    tmp.rename(cache)
    return names, dict(members), groups_info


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


def mb_group_urls(artists: dict[int, dict], data_dir: Path = DATA_DIR) -> list[tuple[int, str]]:
    """(MusicBrainz artist row id, url) for every link of every MusicBrainz group (types 2-4: group, orchestra,
    choir). Filtered out of the url table once per dump."""
    url_file = data_dir / "mbdump" / "url"
    cache = DISCOGS_DIR / f"mb_group_urls_{url_file.stat().st_size}.tsv"
    if not cache.exists():
        print("  Finding MusicBrainz groups' links (once per dump)...", flush=True)
        groups = {i for i, d in artists.items() if d.get("type") in ("2", "3", "4")}
        wanted: dict[int, list[int]] = defaultdict(list)       # url id -> group rows
        with open(data_dir / "mbdump" / "l_artist_url", encoding="utf-8") as f:
            for line in f:
                p = line.split("\t", 4)
                if int(p[2]) in groups:
                    wanted[int(p[3])].append(int(p[2]))
        DISCOGS_DIR.mkdir(parents=True, exist_ok=True)
        tmp = cache.with_name(cache.name + ".part")
        with open(url_file, encoding="utf-8") as f, open(tmp, "w", encoding="utf-8") as out:
            for line in f:
                p = line.split("\t", 3)
                rows = wanted.get(int(p[0]))
                if rows:
                    for r in rows:
                        out.write(f"{r}\t{p[2]}\n")
        tmp.rename(cache)
    with open(cache, encoding="utf-8") as f:
        return [(int(a), u) for a, u in (line.rstrip("\n").split("\t", 1) for line in f)]


# --- Matching ----------------------------------------------------------------------------------------------------

class Discogs:
    """Everything a build matches against: loaded once, matched per graph (match())."""

    def __init__(self, names: dict[int, str], members: dict[int, set[int]], links: Iterable[tuple[int, int]],
                 artists: dict[int, dict], dump: str = "", groups: dict[int, tuple[str, list[str]]] | None = None,
                 mb_urls: Iterable[tuple[int, str]] = ()):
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
        self.url_groups = self._match_groups_by_link(groups or {}, mb_urls, artists, linked)

    def _match_groups_by_link(self, groups, mb_urls, artists, linked) -> dict[int, str]:
        """Discogs group id -> MBID, for MusicBrainz groups not linked to Discogs: the one Discogs group (not linked
        from MusicBrainz either) with the same name that shares a link with it."""
        dg_keys: dict[int, set[str]] = {}
        by_name: dict[str, list[int]] = defaultdict(list)
        for d, (name, urls) in groups.items():
            if d in self.d2m:
                continue
            keys = {k for k in map(link_key, urls) if k}
            if keys:
                dg_keys[d] = keys
                by_name[norm(clean(name))].append(d)
        mb_keys: dict[int, set[str]] = defaultdict(set)
        for a, url in mb_urls:
            if a in artists and a not in linked:
                k = link_key(url)
                if k:
                    mb_keys[a].add(k)
        # a link many groups have on either side (a label's, a collective's) doesn't tell them apart
        common = set()
        for side in (dg_keys, mb_keys):
            n = Counter(k for ks in side.values() for k in ks)
            common |= {k for k, c in n.items() if c > SHARED_LINK_MAX}
        found: dict[int, set[str]] = defaultdict(set)
        for a, keys in mb_keys.items():
            keys = keys - common
            cands = [d for d in by_name.get(norm(artists[a]["name"]), ()) if keys & dg_keys[d]]
            if len(cands) == 1:
                found[cands[0]].add(artists[a]["gid"])
        return {d: next(iter(gs)) for d, gs in found.items() if len(gs) == 1}   # two MusicBrainz groups: neither

    @classmethod
    def load(cls, artists: dict[int, dict], data_dir: Path = DATA_DIR) -> "Discogs":
        dump = latest_dump()
        names, members, groups = read_members(dump)
        return cls(names, members, mb_links(data_dir), artists, dump.name.split("_")[1], groups,
                   mb_group_urls(artists, data_dir))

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
            if gm is None and self.url_groups.get(g) in graph:
                gm = self.url_groups[g]                  # matched by name and a shared link
                stats["groups matched by name and a shared link"] += 1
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
