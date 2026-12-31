# Supabase Edge Functions

## pollstar-city

Discover's Pollstar data, fetched server-side and shared by every visitor through a 24-hour cache (`user_requested_data`, also read by banded-data). Replaces `pollstar-events` (venue by venue), which stays deployed, unused, until it's deleted.

```
GET https://lwqkjtzqjgacgvfjiyxg.supabase.co/functions/v1/pollstar-city?search=Berlin
GET https://lwqkjtzqjgacgvfjiyxg.supabase.co/functions/v1/pollstar-city?city=65443&page=0
```

| Query | Returns | Cached as |
|-------|---------|-----------|
| `search=<city name>` | Pollstar's autocomplete (cities, venues, artists...) | `pollstar_search`, key = lowercased search |
| `city=<id>&page=<n>` | page `n` (0–49) of the city's upcoming events, 100 a page, soonest first, today to 4 years out | `pollstar_city`, key = `<id>:<page>` |
| `city=<id>&page=<n>&from=YYYY-MM-DD&to=YYYY-MM-DD` | the same, between those dates (`from` no earlier than yesterday, `to` on or after it and no more than 4 years out) | `pollstar_city`, key = `<id>:<from>:<to>:<page>` |

Response: `{ source: "cache" | "pollstar" | "stale", fetchedAt, data }` (data is Pollstar's JSON; past events are dropped from a cached page). `503 { unavailable: true }` when Pollstar refuses and nothing is cached.

## report-miss

Lightweight endpoint for the frontend to report artists missing from the browser SQLite.

### Endpoint

```
POST https://lwqkjtzqjgacgvfjiyxg.supabase.co/functions/v1/report-miss
```

### Body

```json
{ "query": "Frankie and the Witch Fingers", "source": "sqlite-missing" }
```

### Sources

| source | Meaning | Action needed |
|---|---|---|
| `sqlite-missing` | Artist exists in Supabase but not in browser SQLite | Regenerate SQLite |
| `venue-search-missing-artist` | Old rows only (venue-search was retired in migration 011): not in DB, resolved via MusicBrainz, added to Supabase | Will be in SQLite on next regen |
| `venue-search-not-found` | Old rows only (venue-search was retired in migration 011): not found anywhere (mistype) | No action |

### Querying misses

```sql
SELECT query, source, COUNT(*) as times
FROM search_misses
WHERE source IN ('sqlite-missing', 'venue-search-missing-artist')
GROUP BY query, source
ORDER BY times DESC;
```

---

## graph-neighbors

Tier-2 graph lookup for the client's tiered `GraphAccess`: resolves an artist and its 1-hop neighbors from the `relationships` table. Used as a fallback when an artist isn't in the browser's core SQLite graph (Tier 1). If Postgres also misses, the client falls back to MusicBrainz (Tier 3).

### Endpoint

```
GET https://lwqkjtzqjgacgvfjiyxg.supabase.co/functions/v1/graph-neighbors
```

### Parameters

| Param | Required | Description |
|---|---|---|
| `mbid` | One of these | Artist MBID (preferred, unambiguous) |
| `name` | One of these | Artist name (case-insensitive, exact match preferred) |
| `log` | No | `0` skips logging a miss. The app sends it for lookups made while the browser graph is still downloading. |

### Response

```json
{
  "found": true,
  "artist": { "id": "<mbid>", "name": "The Sleeves", "type": "group" },
  "neighbors": [
    { "node": { "id": "<mbid>", "name": "Someone", "type": "person" }, "relType": "member_of", "outgoing": false }
  ]
}
```

Misses are logged to `search_misses` with source `graph-neighbors-not-found`, unless `log=0` is passed.

Besides the Tier-2 fallback, the app calls this for every artist lookup while the ~55MB browser graph is still downloading (see `src/db/graphSource.ts`), always with `log=0`.

### Search mode (artist dropdowns)

```
GET https://lwqkjtzqjgacgvfjiyxg.supabase.co/functions/v1/graph-neighbors?q=fuzz&limit=8
```

| Param | Required | Description |
|---|---|---|
| `q` | Yes | Typed text, at least 2 characters (shorter returns no artists) |
| `limit` | No | Max results, default 8, max 25 |

```json
{ "artists": [
  { "id": "<mbid>", "name": "Fuzz", "type": "group", "disambiguation": "US garage rock band", "area": "San Francisco" }
] }
```

Ranked: exact name, names starting with `q`, names with a word starting with `q`, other substring matches; shorter names first. No neighbors, and never writes to `search_misses`. `area` is null until migration 004 has run and `seed_supabase.py` has been re-run. The app asks MusicBrainz only when this returns nothing or fails (see `src/db/artistSuggest.ts`).

Relationship types returned: `member_of`, `former_member_of`, `support_musician`, `performs_as` (a person → their stage name), `in_collaboration` (an artist → a named collaboration they're part of; both migration 014), `collaborated_with` and `produced_for` (from the credited artist to the record's artist; `outgoing` says which end the looked-up artist is), and `opened_for` (opener → headliner, `count` = shows, from the banded-data ledger; `seed_supabase.py` writes them). A Discogs membership (`member_discogs`, migration 013) is answered as `member_of`, and a Discogs person's id is `discogs:<id>`; an old id that now redirects (`artist_redirects`) finds the artist under their MBID. One entry per neighbor: linked more than one way, the closest tie is given (band ties first, then collaborated, produced, opened for; then the larger count).

> Postgres is seeded (`seed_supabase.py`) with every artist within reach of the curated seeds and of banded-data's artists, never cut down for size; the browser graph is the same set, cut down to fit its 74 MB download limit when it has to be. So Postgres covers the artists the browser graph leaves out.

---

## Deployment

```bash
# Install Supabase CLI
brew install supabase/tap/supabase

# Login
supabase login

# Deploy all functions
supabase functions deploy report-miss --no-verify-jwt --project-ref lwqkjtzqjgacgvfjiyxg
supabase functions deploy graph-neighbors --no-verify-jwt --project-ref lwqkjtzqjgacgvfjiyxg
supabase functions deploy pollstar-city --no-verify-jwt --project-ref lwqkjtzqjgacgvfjiyxg
```

## Migrations

Run in the Supabase SQL Editor (Dashboard → SQL Editor):

1. `migrations/001_schema.sql` — artists, albums, venues, relationships tables
2. `migrations/002_crawl_log.sql` — crawl freshness tracking
3. `migrations/003_search_misses.sql` — logging unknown artist queries
4. `migrations/004_artist_search.sql` — trigram index for `graph-neighbors` search mode, `artists.area` (re-run `seed_supabase.py` after it to fill `area`)
5. `migrations/005_collaborations.sql` — removes the album table and the per-album credit rows (seed_supabase.py now writes `collaborated_with` / `produced_for` artist → artist rows with the song-credit count), and two redundant indexes. Then run `VACUUM FULL relationships;` on its own to give the space back, re-run `seed_supabase.py`, and redeploy `graph-neighbors`.
6. `migrations/006_genres.sql` — `genres` table and `artists.genre_ids` (MusicBrainz genres with 2+ votes, top 3 plus ties). Then re-run `seed_supabase.py` to fill them.
7. `migrations/007_search_misses_reader.sql` — read-only role `concertdb_misses` (can only read `search_misses`) for banded-data's nightly `misses` step. Then give it a login outside git: `ALTER ROLE concertdb_misses LOGIN PASSWORD '…'`, and set `BANDED_MISSES_DB_URL` in banded-data's `.env`.
8. `migrations/008_row_level_security.sql` — row-level security on every table, so the API's `anon` / `authenticated` roles (anyone with the anon key) can't read or change anything. Edge functions (service role), the seed scripts (table owner) and `concertdb_misses` (its own policy) are unaffected. A new table needs `ALTER TABLE … ENABLE ROW LEVEL SECURITY` too.
9. `migrations/009_user_requested_data.sql` — the `user_requested_data` table (see above) that banded-data's `user-requested` step reads.
10. `migrations/010_drop_special_purpose_artists.sql` — removes MusicBrainz's special purpose artists ([unknown], [anonymous], [traditional]...) and their relationships, which linked unrelated artists. `process_mb_dump.py` leaves them out from now on (`SPECIAL_PURPOSE_ARTISTS`); safe to run more than once.
11. `migrations/011_retire_venue_search.sql` — retires `venue-search` and `crawl_setlistfm.py` (nothing called them): deletes `relationships`' venue rows (`played_at`, `toured_with`) and drops `venues` and `crawl_log`. Back them up first if wanted (the migration's comments have the `\copy` lines). Then `supabase functions delete venue-search --project-ref lwqkjtzqjgacgvfjiyxg` and `supabase secrets unset SETLISTFM_API_KEY --project-ref lwqkjtzqjgacgvfjiyxg`.
12. `migrations/012_slim_relationships.sql` — `relationships` stores artist numbers (`artists.id`, new) and a type code (`rel_types`, the same codes as the browser graph) instead of MBIDs and type names as text: about a third of the size, same table and column names. Ran on production 13 December 2026 (410 → 173 MB), with the `graph-neighbors` of #107, which read both formats; the current one reads only the new format, so on a fresh database run 012 before deploying it. Run the migration's three parts in order, each on its own (they keep the database under 500 MB). Don't run `seed_supabase.py` until part 3 is done; it needs the new format.
13. `migrations/013_discogs.sql` — room for Discogs people: relationship type 6 `member_discogs` (a Discogs membership; Discogs doesn't say who has left, so `graph-neighbors` answers it as `member_of`) and `artist_redirects` (an old `discogs:<id>` artist id -> the MBID MusicBrainz has since given the person; `graph-neighbors` follows it). Discogs people are `artists` rows with mbid `discogs:<id>`. Run before seeding Discogs people; safe to run more than once.
14. `migrations/014_stage_names_collaborations.sql` — relationship types 7 `performs_as` (MusicBrainz "is person": a person → the stage name they perform as) and 8 `in_collaboration` (MusicBrainz "collaboration": an artist → a named collaboration). Run before re-seeding (`seed_supabase.py` stops without them); safe to run more than once. Then redeploy `graph-neighbors`.
