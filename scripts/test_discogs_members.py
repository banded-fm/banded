"""discogs_members.py: who Discogs adds to a graph (people, never groups), and redirects."""
import discogs_members as dm

# MusicBrainz artists (row id -> artist), and which are linked to which Discogs artist page
ARTISTS = {
    1: {"gid": "fuzz", "name": "Fuzz", "type": "2"},
    2: {"gid": "ty", "name": "Ty Segall", "type": "1"},
    3: {"gid": "charlie", "name": "Charles Moothart", "type": "1"},
    4: {"gid": "roland", "name": "Roland Cosio", "type": "1"},          # not linked to Discogs
    5: {"gid": "osees", "name": "Osees", "type": "2"},
    6: {"gid": "far", "name": "Someone Far Away", "type": "1"},         # linked, but outside the graph
    7: {"gid": "orch", "name": "Big Orchestra", "type": "2"},
}
LINKS = [(1, 100), (2, 200), (3, 300), (5, 500), (6, 600), (7, 700)]
NAMES = {200: "Ty Segall", 300: "Charles Moothart", 400: "Roland Cosio (2)", 600: "Someone Far Away",
         800: "Paul Quattrone", 900: "Brigid Dawson", 50: "A Side Project"}
MEMBERS = {
    100: {200, 300, 400, 600, 800},          # Fuzz on Discogs
    500: {200, 800, 900, 50},                # Osees: 50 is a group on Discogs
    50: {900},
    700: set(range(1000, 1050)),             # an ensemble: skipped
}
TYPES = {"fuzz": "group", "ty": "person", "charlie": "person", "roland": "person", "osees": "group", "orch": "group"}
EDGES = [("ty", "fuzz", "member_of"), ("roland", "ty", "collaborated_with"), ("ty", "osees", "member_of")]


def discogs():
    return dm.Discogs(NAMES, MEMBERS, LINKS, ARTISTS, "20261201")


def test_people_and_links():
    people, links, stats = discogs().match(TYPES, EDGES)
    # Paul Quattrone, in two groups in the graph; Brigid Dawson in Osees
    assert people == {800: ("Paul Quattrone", ["fuzz", "osees"]), 900: ("Brigid Dawson", ["osees"])}
    # Charles Moothart: MusicBrainz has him but not this membership; Roland Cosio: the unlinked namesake next to Fuzz
    assert links == {("charlie", "fuzz"), ("roland", "fuzz")}
    assert stats["MusicBrainz already has it"] == 2            # Ty in Fuzz, Ty in Osees
    assert stats["skipped: MusicBrainz has them outside the graph, or twice"] == 1
    assert stats["skipped: a group on Discogs"] == 1
    assert stats["skipped: ensemble of more than 40"] == 50


def test_namesake_must_be_next_to_the_group():
    people, links, _ = discogs().match(TYPES, [("ty", "fuzz", "member_of")])   # Roland not tied to anyone
    assert 400 in people and ("roland", "fuzz") not in links
    assert people[400][0] == "Roland Cosio"                                    # Discogs' "(2)" dropped


def test_a_link_musicbrainz_has_is_not_repeated():
    _, links, _ = discogs().match(TYPES, EDGES + [("charlie", "fuzz", "former_member_of")])
    assert ("charlie", "fuzz") not in links


def test_redirects():
    d = discogs()
    graph = set(TYPES)
    # discogs:300 was a person last time; MusicBrainz now has them (Charles Moothart). discogs:7 -> discogs:300 was an
    # older redirect: it follows on. discogs:800 is still a Discogs person: no redirect.
    out = d.redirects({"discogs:300", "discogs:800"}, {"discogs:7": "discogs:300"}, [800, 900], graph)
    assert out == {"discogs:300": "charlie", "discogs:7": "charlie"}
