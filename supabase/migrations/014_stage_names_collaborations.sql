-- 014: two more MusicBrainz artist-artist relationships (scripts/process_mb_dump.py).
--
-- performs_as: a person -> the stage name they perform as (MusicBrainz "is person": Maryam Qudus -> Space Moth).
-- in_collaboration: an artist -> a named collaboration they're part of (MusicBrainz "collaboration":
-- Lou Reed -> Lou Reed & Metallica). Same codes as scripts/graph_schema.py REL_TYPES. Run before re-seeding
-- (seed_supabase.py). Safe to run more than once.

INSERT INTO rel_types (code, name) VALUES (7, 'performs_as'), (8, 'in_collaboration') ON CONFLICT (code) DO NOTHING;
