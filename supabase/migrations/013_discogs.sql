-- 013: room for Discogs people (scripts/discogs_members.py).
--
-- A person only Discogs knows, a member of a group in the graph, is an artist with mbid 'discogs:<Discogs id>'
-- (the column keeps its name; every other row is a MusicBrainz ID). Their memberships have their own type,
-- member_discogs (Discogs doesn't say who has left); graph-neighbors answers it as member_of. Once MusicBrainz
-- has the person, artist_redirects maps the old id to their MBID, and graph-neighbors follows it.
-- Safe to run more than once.

INSERT INTO rel_types (code, name) VALUES (6, 'member_discogs') ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS artist_redirects (
    old_id TEXT PRIMARY KEY,
    new_id TEXT NOT NULL
);
ALTER TABLE artist_redirects ENABLE ROW LEVEL SECURITY;
