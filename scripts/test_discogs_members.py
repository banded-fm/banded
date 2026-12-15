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


def test_link_key():
    assert dm.link_key("https://www.instagram.com/officialprimitivering/?hl=en") == "instagram.com/officialprimitivering"
    assert dm.link_key("http://instagram.com/officialprimitivering/reels/") == "instagram.com/officialprimitivering"
    assert dm.link_key("https://primitive-ring.bandcamp.com/") == "primitive-ring.bandcamp.com"
    assert dm.link_key("https://www.facebook.com/pages/Some-Band/12345") == "facebook.com/pages/some-band"
    assert dm.link_key("https://www.discogs.com/artist/15845162") is None


# Primitive Ring: in the graph, but its MusicBrainz entry doesn't link to Discogs. Same name and the same Instagram.
URL_ARTISTS = {**ARTISTS, 8: {"gid": "pring", "name": "Primitive Ring", "type": "2"},
               9: {"gid": "other", "name": "Twin Name", "type": "2"}, 10: {"gid": "other2", "name": "Twin Name", "type": "2"}}
URL_MEMBERS = {**MEMBERS, 1500: {300, 1501}, 1600: {1601}, 1700: {1701}}
URL_NAMES = {**NAMES, 1501: "Bert Hoover", 1601: "Someone", 1701: "Someone Else"}
URL_GROUPS = {
    1500: ("Primitive Ring", ["https://www.instagram.com/officialprimitivering/", "https://primitivering.bandcamp.com/"]),
    1600: ("Twin Name", ["https://twinname.example.com"]),           # two MusicBrainz groups share this: neither
    1700: ("Other Band", ["https://www.instagram.com/officialprimitivering/"]),   # a shared link, another name: no
}
MB_URLS = [(8, "https://instagram.com/officialprimitivering"), (8, "https://primitive-ring.bandcamp.com/"),
           (9, "https://twinname.example.com/"), (10, "https://twinname.example.com")]
URL_TYPES = {**TYPES, "pring": "group", "other": "group", "other2": "group"}


def test_group_matched_by_name_and_a_shared_link():
    d = dm.Discogs(URL_NAMES, URL_MEMBERS, LINKS, URL_ARTISTS, "20261201", URL_GROUPS, MB_URLS)
    assert d.url_groups == {1500: "pring"}
    people, links, stats = d.match(URL_TYPES, EDGES)
    assert people[1501] == ("Bert Hoover", ["pring"])          # a new person
    assert ("charlie", "pring") in links                        # MusicBrainz has him (linked to Discogs)
    assert stats["groups matched by name and a shared link"] == 1


def test_a_link_many_groups_share_does_not_count():
    # Primitive Ring shares only its label's page, which four other MusicBrainz groups (not linked to Discogs) have too
    label = "https://label.example.com"
    artists = {**URL_ARTISTS, **{i: {"gid": f"band{i}", "name": f"Band {i}", "type": "2"} for i in range(11, 15)}}
    groups = {**URL_GROUPS, 1500: ("Primitive Ring", [label])}
    mb_urls = [(8, label)] + [(i, label) for i in range(11, 15)]
    assert 1500 not in dm.Discogs(URL_NAMES, URL_MEMBERS, LINKS, artists, "20261201", groups, mb_urls).url_groups
    # with only two others it still counts
    assert dm.Discogs(URL_NAMES, URL_MEMBERS, LINKS, artists, "20261201", groups, mb_urls[:3]).url_groups == {1500: "pring"}
