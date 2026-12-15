#!/usr/bin/env python3
"""
The daily Six Degrees puzzles (src/game/puzzles.json), from the graph. See src/game/PUZZLES.md.

    python3 scripts/generate_puzzles.py --fetch     # after a graph rebuild: keep the schedule, refresh it
    python3 scripts/generate_puzzles.py --new       # a whole new schedule (DAYS days)

A puzzle joins two of the curated artists (src/game/artists.ts) of the same type. Its par path is the closest
connection through known artists only (KNOWN Wikipedia editions or more, by Wikidata sitelinks), the most
recognisable one when there are several; par is that path's hops and must be 3 to 5.

Refreshing (the default) keeps every day's pair, so days already played keep their puzzle, and works out each
par path again on the current graph. A pair that no longer has a known path of 3 to 5 hops is replaced, in the
same place, by the best unused candidate that keeps the schedule's spacing. It prints what changed.

Fame (Wikidata sitelinks per MusicBrainz ID) is cached in scripts/data/fame.json; --fetch asks Wikidata about
artists in the graph that aren't in it yet (a few minutes after a rebuild; the first run, about 20).
"""
import argparse
import gzip
import json
import random
import re
import shutil
import sqlite3
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict, deque
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GRAPH = ROOT / "public" / "graph.db.gz"
PUZZLES = ROOT / "src" / "game" / "puzzles.json"
ARTISTS = ROOT / "src" / "game" / "artists.ts"
FAME = ROOT / "scripts" / "data" / "fame.json"

KNOWN = 10            # Wikipedia editions for a step in between to count as known
HOPS = (3, 5)         # par range
DAYS = 1095           # --new: three years
YEAR = 365            # usage caps below apply to any 365-day window
ENDPOINT_GAP = 14     # days before an endpoint artist can come back
STEP_GAP = 2          # days before an artist in between can come back
HARD_EVERY = 4        # every 4th day prefers a 4-5 hop puzzle
FAME_CAP = 60         # past this many editions everyone counts as equally known (so superstars aren't always the path)
MAX_ENDPOINT_USES = 7 # per year
MAX_STEP_USES = 14    # per year, for an artist in between (on the par path)
SEED = 2026


def open_graph(path: Path):
    """The graph (graph.db or graph.db.gz): names, types and adjacency by MBID, in either format (graph_schema.py).
    The default graph is downloaded from the CDN first when there's no local build (graph_schema.local_graph)."""
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import graph_schema
    path = graph_schema.local_graph(path)
    tmp = None
    with open(path, "rb") as f:
        if f.read(2) == b"\x1f\x8b":
            tmp = Path(tempfile.mkstemp(suffix=".db")[1])
            with gzip.open(path, "rb") as src, open(tmp, "wb") as dst:
                shutil.copyfileobj(src, dst, 1 << 20)
    db = sqlite3.connect(str(tmp or path))
    try:
        meta = dict(db.execute("SELECT key, value FROM graph_meta"))
        slim = db.execute("SELECT 1 FROM sqlite_master WHERE name = 'rel_types'").fetchone() is not None
        if slim:
            ids = dict(db.execute("SELECT n, id FROM nodes"))
            node = {i: (name, t) for i, name, t in db.execute("SELECT id, name, type FROM nodes")}
            pairs = ((ids[s], ids[t]) for s, t in db.execute("SELECT source, target FROM edges"))
        else:
            node = {i: (name, t) for i, name, t in db.execute("SELECT id, name, type FROM nodes")}
            pairs = db.execute("SELECT source, target FROM edges")
        adj = defaultdict(set)
        for s, t in pairs:
            adj[s].add(t)
            adj[t].add(s)
    finally:
        db.close()
        if tmp:
            tmp.unlink()
    # Fixed order, so runs are reproducible
    return meta, node, defaultdict(list, {k: sorted(v) for k, v in adj.items()})


def curated():
    return [dict(name=m[0], type=m[1], mbid=m[2]) for m in re.findall(
        r'name: "([^"]+)", type: "(person|group)", mbid: "([0-9a-f-]{36})"', ARTISTS.read_text())]


def fetch_fame(ids, path: Path = FAME, batch: int = 800, log=print) -> int:
    """Ask Wikidata for the sitelinks of every artist not in the cache yet (0 when it has no item). Resumable.
    Wikidata is asked by MBID: a person only Discogs knows ("discogs:<id>", discogs_members.py) is left out."""
    fame = json.loads(path.read_text()) if path.exists() else {}
    todo = sorted(i for i in set(ids) - set(fame) if not i.startswith("discogs:"))
    ua = {"User-Agent": "banded puzzle generator (https://banded.fm)", "Accept": "application/sparql-results+json"}
    for k in range(0, len(todo), batch):
        chunk = todo[k:k + batch]
        q = "SELECT ?mbid ?sl WHERE { VALUES ?mbid { %s } ?item wdt:P434 ?mbid ; wikibase:sitelinks ?sl . }" % \
            " ".join(f'"{m}"' for m in chunk)
        for attempt in range(6):
            try:
                req = urllib.request.Request("https://query.wikidata.org/sparql",
                                             data=urllib.parse.urlencode({"query": q}).encode(), headers=ua)
                res = json.load(urllib.request.urlopen(req, timeout=120))
                break
            except Exception as e:  # noqa: BLE001 - Wikidata times out now and then: wait and retry
                log(f"  retry {k}: {str(e)[:80]}")
                time.sleep(10 * (attempt + 1))
        else:
            raise RuntimeError("Wikidata didn't answer")
        got = {}
        for b in res["results"]["bindings"]:
            got[b["mbid"]["value"]] = max(got.get(b["mbid"]["value"], 0), int(b["sl"]["value"]))
        fame.update({m: got.get(m, 0) for m in chunk})
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(fame))
        log(f"  fame: {min(k + batch, len(todo)):,} of {len(todo):,}")
        time.sleep(1)
    return len(todo)


class Puzzles:
    def __init__(self, node, adj, fame):
        self.node, self.adj, self.fame = node, adj, fame

    def F(self, x):
        return self.fame.get(x, 0)

    def C(self, x):
        return min(self.F(x), FAME_CAP)

    def known_dag(self, src):
        """BFS that only passes through known artists: distance and all shortest predecessors."""
        dist = {src: 0}
        preds = defaultdict(list)
        q = deque([src])
        while q:
            u = q.popleft()
            if u != src and self.F(u) < KNOWN:
                continue
            for v in self.adj[u]:
                if v not in dist:
                    dist[v] = dist[u] + 1
                    preds[v].append(u)
                    q.append(v)
                elif dist[v] == dist[u] + 1:
                    preds[v].append(u)
        return dist, preds

    def plain_dist(self, src):
        dist = {src: 0}
        q = deque([src])
        while q:
            u = q.popleft()
            for v in self.adj[u]:
                if v not in dist:
                    dist[v] = dist[u] + 1
                    q.append(v)
        return dist

    def best_path(self, s, t, dist, preds):
        """The most recognisable of the known shortest paths: maximise the least-known step, then the total."""
        h = dist[t]
        best = {s: (float("inf"), 0)}
        prev = {}
        dag = set()
        stack = [t]
        while stack:
            v = stack.pop()
            if v in dag:
                continue
            dag.add(v)
            stack.extend(preds[v] if v != s else [])
        for v in sorted(dag, key=lambda x: (dist[x], x)):
            if v == s:
                continue
            u = max(sorted(preds[v]), key=lambda p: best[p])
            own = self.C(v) if v != t else float("inf")
            best[v] = (min(best[u][0], own), best[u][1] + (self.C(v) if v != t else 0))
            prev[v] = u
        path = [t]
        while path[0] != s:
            path.insert(0, prev[path[0]])
        return path, (best[t][0], None, best[t][1] / (h - 1))

    def candidates(self, artists):
        """Every pair of same-type curated artists with a known path of HOPS hops, best first (ties: seeded random)."""
        cands, stats, pairs = [], Counter(), 0
        by = defaultdict(list)
        for a in artists:
            by[a["type"]].append(a)
        for pool in by.values():
            for i, a in enumerate(pool):
                s = a["mbid"]
                dist, preds = self.known_dag(s)
                pd = self.plain_dist(s)
                for b in pool[i + 1:]:
                    pairs += 1
                    t = b["mbid"]
                    h = dist.get(t)
                    stats[h] += 1
                    if h is None or not (HOPS[0] <= h <= HOPS[1]):
                        continue
                    path, score = self.best_path(s, t, dist, preds)
                    cands.append(dict(a=a, b=b, par=h, shortest=pd[t], path=path,
                                      bottleneck=min(self.F(x) for x in path[1:-1]),
                                      score=(score[0], min(self.C(s), self.C(t)), score[2])))
        random.seed(SEED)
        random.shuffle(cands)
        cands.sort(key=lambda c: tuple(-x for x in c["score"]))
        return cands, stats, pairs


def schedule(cands, days, fixed=None):
    """Fill `days` days in order with the best remaining puzzle that keeps the schedule varied. `fixed`: day ->
    puzzle already set (refreshing): kept, and counted when spacing the days around it."""
    fixed = fixed or {}
    used = {(c["a"]["mbid"], c["b"]["mbid"]) for c in fixed.values()}
    end_days, step_days = defaultdict(list), defaultdict(list)
    for d, c in fixed.items():
        for e in (c["a"]["mbid"], c["b"]["mbid"]):
            end_days[e].append(d)
        for x in c["path"][1:-1]:
            step_days[x].append(d)
    near = lambda ds, d, gap: any(abs(d - x) < gap for x in ds if x != d)   # noqa: E731
    in_year = lambda ds, d: sum(1 for x in ds if abs(d - x) < YEAR)       # noqa: E731
    out = []
    for d in range(days):
        if d in fixed:
            out.append(fixed[d])
            continue
        want_hard = d % HARD_EVERY == HARD_EVERY - 1

        def ok(c, relax=0):
            ends = (c["a"]["mbid"], c["b"]["mbid"])
            if any(near(end_days[e], d, ENDPOINT_GAP - relax) for e in ends):
                return False
            if any(near(step_days[x], d, STEP_GAP) for x in c["path"][1:-1]):
                return False
            if any(in_year(end_days[e], d) >= MAX_ENDPOINT_USES for e in ends):
                return False
            if any(in_year(step_days[x], d) >= MAX_STEP_USES for x in c["path"][1:-1]):
                return False
            return True
        pick = None
        for relax in (0, 7, 14, None):
            # None: refreshing, a day has to be filled in place (the days after it are fixed), spaced or not
            if relax is None and not fixed:
                break
            pool = [c for c in cands if (c["a"]["mbid"], c["b"]["mbid"]) not in used and (relax is None or ok(c, relax))]
            hard = [c for c in pool if c["par"] >= 4]
            pick = hard[0] if want_hard and hard else (pool[0] if pool else None)
            if pick:
                break
        if not pick:
            if fixed:
                raise RuntimeError(f"no unused puzzle left for day {d}")
            break
        used.add((pick["a"]["mbid"], pick["b"]["mbid"]))
        out.append(pick)
        for e in (pick["a"]["mbid"], pick["b"]["mbid"]):
            end_days[e].append(d)
        for x in pick["path"][1:-1]:
            step_days[x].append(d)
    return out


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[1])
    ap.add_argument("--graph", type=Path, default=GRAPH)
    ap.add_argument("--fame", type=Path, default=FAME)
    ap.add_argument("--fetch", action="store_true", help="ask Wikidata about artists not in the fame cache")
    ap.add_argument("--new", action="store_true", help=f"a whole new schedule of --days days (default: refresh)")
    ap.add_argument("--days", type=int, default=DAYS)
    ap.add_argument("--out", type=Path, default=PUZZLES)
    args = ap.parse_args(argv)
    log = lambda *a: print(*a, file=sys.stderr)   # noqa: E731

    meta, node, adj = open_graph(args.graph)
    if args.fetch:
        log(f"fame: asking Wikidata about {fetch_fame(node, args.fame, log=log):,} artists")
    fame = json.loads(args.fame.read_text())
    missing = sum(1 for m in node if m not in fame and not m.startswith("discogs:"))   # Wikidata has no Discogs-only people
    if missing:
        log(f"warning: {missing:,} artists have no fame yet (counted as unknown); --fetch asks Wikidata")
    g = Puzzles(node, adj, fame)
    artists = curated()
    absent = [a["name"] for a in artists if a["mbid"] not in node]
    if absent:
        log(f"warning: curated artists not in the graph: {', '.join(absent)}")
    cands, stats, pairs = g.candidates([a for a in artists if a["mbid"] in node])
    log(f"{pairs} curated pairs; known-path hops: {dict(sorted(stats.items(), key=lambda x: (x[0] is None, x[0] or 0)))};"
        f" candidates {len(cands)}")

    report = Counter()
    if args.new:
        days = schedule(cands, args.days)
    else:
        old = json.loads(args.out.read_text())["puzzles"]
        by_pair = {(c["a"]["mbid"], c["b"]["mbid"]): c for c in cands}
        by_pair.update({(c["b"]["mbid"], c["a"]["mbid"]): c for c in cands})
        fixed, gone = {}, []
        for d, p in enumerate(old):
            s, t = p["start"]["id"], p["end"]["id"]
            c = by_pair.get((s, t))
            if not c:
                gone.append(d)
                continue
            if c["a"]["mbid"] != s:     # stored the other way round: keep the puzzle's direction
                c = dict(c, a=c["b"], b=c["a"], path=c["path"][::-1])
            before = [s] + [a["id"] for a in p["path"]] + [t]
            report["same path" if c["path"] == before else
                   "new path, same par" if len(c["path"]) == len(before) else "par changed"] += 1
            if c["path"] != before:
                log(f"  day {d}: {len(before) - 1} -> {c['par']}: "
                    f"{' → '.join(node.get(x, (x,))[0] for x in before)}  ==>  {' → '.join(node[x][0] for x in c['path'])}")
            fixed[d] = c
        days = schedule(cands, len(old), fixed)
        for d in gone:
            p = old[d]
            log(f"  day {d}: replaced {p['start']['name']} → {p['end']['name']} (no known path of {HOPS[0]}-{HOPS[1]} hops)"
                f" with {days[d]['a']['name']} → {days[d]['b']['name']} (par {days[d]['par']})" if d < len(days) else
                f"  day {d}: {p['start']['name']} → {p['end']['name']} has no known path and nothing could replace it")
        report["replaced"] = len(gone)
        log("refresh: " + ", ".join(f"{k} {v}" for k, v in report.items()))

    art = lambda x: {"id": x, "name": node[x][0], "type": node[x][1]}   # noqa: E731
    out = {
        "about": "Daily Six Degrees puzzles, in schedule order (day 0 = DAILY_START in src/game/puzzles.ts). "
                 "path = the artists in between on the closest connection through known artists; par = path.length + 1. "
                 "Day n plays puzzles[n % puzzles.length]. See PUZZLES.md.",
        "generated_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        "graph_built_at": meta.get("built_at"), "musicbrainz_dump": meta.get("musicbrainz_dump"),
        "known_editions": KNOWN,
        "puzzles": [{"start": art(c["a"]["mbid"]), "end": art(c["b"]["mbid"]),
                     "path": [art(x) for x in c["path"][1:-1]]} for c in days],
    }
    args.out.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n")
    pars = Counter(c["par"] for c in days)
    log(f"{len(days)} days; par mix {dict(sorted(pars.items()))}; least-known step: min {min(c['bottleneck'] for c in days)},"
        f" median {sorted(c['bottleneck'] for c in days)[len(days) // 2]};"
        f" a shortcut shorter than par on {sum(1 for c in days if c['shortest'] < c['par'])} days -> {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
