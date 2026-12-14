# Space-Saving Ideas for Database

If the Supabase free tier (500MB) is exceeded, these options can reduce storage without losing functionality.
December 2026: 219 MB, after 1 and 5 were done and with the Discogs people added.

## 1. Flatten album credits to artist→artist (saves ~200-250MB) — done

Done in migration 005 / `seed_supabase.py`: `produced_for` and `collaborated_with`
artist → artist rows with the song-credit count (314 MB → 248 MB with 3× the artists).

Remove the `albums` table entirely. Instead of:
```
Josh Homme → Humbug (instrument, 5)
Josh Homme → Tranquility Base (instrument, 2)
Humbug → Arctic Monkeys (primary_artist)
```

Store:
```
Josh Homme → Arctic Monkeys (instrument, count: 7)
```

Loses album-level detail but preserves the connection and total frequency. Album specifics can be looked up from MusicBrainz at runtime if needed.

## 2. Trim unconnected artists

Remove artists who:
- Have zero relationships
- Are only connected to one other entity
- Have never been queried by any user

Could be done periodically as a cleanup job.

## 3. Cap album credits per artist

Instead of storing all 736 album credits for a session musician like Ron Carter, keep only the top 20 (by track count). Preserves the strongest connections, drops the noise.

## 4. Drop technical credits (mix, engineer, recording)

Only keep `producer`, `vocal`, `instrument`. The technical roles (mix, engineer, recording) are weak signals for scene connection and account for ~30% of album credit rows.

## 5. Integer IDs for relationships — done

Done in migration 012: `relationships` holds artist numbers (`artists.id`) and a type code (`rel_types`), ~40 bytes a
row, keyed on (source_id, target_id, rel_type). 299 MB → 74 MB; the database went from 410 MB to 173 MB.

## 6. Deduplicate similar relationships

If an artist has both `vocal` and `instrument` credits on the same album, collapse to a single `contributor` type. Fewer rows, less granularity.

## 7. Partition by popularity

Store top 100K most-connected artists in Supabase (hot data). Keep the full dataset in a cold store (S3 + SQLite file) for rare queries.

## 8. Drop idx_rels_unique after seeding — no longer applies

That index (on the MBID text columns, 143 MB) is gone with migration 012; the table's key on the artist numbers is
what keeps rows unique now, and the seed needs it.
