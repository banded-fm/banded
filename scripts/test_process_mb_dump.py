"""Tests for process_mb_dump.py's band edges (pytest, offline)."""
import process_mb_dump as mb

ARTISTS = {1: {"gid": "maryam"}, 2: {"gid": "space-moth"}, 3: {"gid": "lou"}, 4: {"gid": "lulu"},
           5: {"gid": "metallica"}, 6: {"gid": "james"}}


def test_stage_names_and_collaborations_become_edges():
    rels = [(1, 2, "is person", False), (3, 4, "collaboration", False), (5, 4, "collaboration", True),
            (6, 5, "member of band", False), (6, 5, "member of band", True)]
    edges = set(mb.band_edges(rels, ARTISTS, {d["gid"] for d in ARTISTS.values()}))
    assert edges == {("maryam", "space-moth", "performs_as"), ("lou", "lulu", "in_collaboration"),
                     ("metallica", "lulu", "in_collaboration"), ("james", "metallica", "member_of")}


def test_every_band_rel_name_is_a_graph_type():
    import graph_schema
    assert set(mb.BAND_REL_NAMES.values()) <= set(graph_schema.REL_TYPES)
    assert set(mb.BAND_REL_NAMES) | {"member of band"} == mb.RELEVANT_ARTIST_ARTIST_TYPES


def test_the_bfs_follows_stage_names():
    rels = [(1, 2, "is person", False)]
    assert mb.bfs_reachable({"space-moth": 1}, rels, ARTISTS) == {"space-moth", "maryam"}
