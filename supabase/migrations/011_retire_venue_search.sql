-- 011: retire venue-search and the setlist.fm crawler.
--
-- Nothing in the app called the venue-search edge function, and scripts/crawl_setlistfm.py was never
-- scheduled; both are removed. Concert data comes from banded-data (its own setlist.fm crawl, Pollstar,
-- the ledger), which never read these tables (its login can only read search_misses and
-- user_requested_data). This drops what only they used:
--   - relationships' venue rows (played_at: artist -> venue, toured_with: artists on the same bill),
--   - venues (the setlist.fm venues they found),
--   - crawl_log (venue-search's 14-day freshness check).
-- user_requested_data keeps the setlist.fm rows venue-search stored (banded-data already imported them);
-- search_misses keeps its venue-search-* rows. Back the dropped data up first if you want it:
--   \copy (SELECT * FROM relationships WHERE rel_type IN ('played_at','toured_with')) TO 'venue_relationships.csv' CSV HEADER
--   \copy venues TO 'venues.csv' CSV HEADER
--   \copy crawl_log TO 'crawl_log.csv' CSV HEADER
-- Remove the deployed function too: supabase functions delete venue-search --project-ref lwqkjtzqjgacgvfjiyxg
-- (and its secret: supabase secrets unset SETLISTFM_API_KEY --project-ref lwqkjtzqjgacgvfjiyxg).
-- Safe to run more than once.

DELETE FROM relationships WHERE rel_type IN ('played_at', 'toured_with');
DROP TABLE IF EXISTS crawl_log;
DROP TABLE IF EXISTS venues;
