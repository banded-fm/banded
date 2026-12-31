# Banded — Project Summary

## What this is

A React app that visualizes music scene connections and includes a "Six Degrees of Music" game. Uses a precomputed SQLite database (from MusicBrainz data dumps) queried in the browser via WebAssembly. Deployed as a static site on Cloudflare (Workers Builds); see `docs/CDN_HOSTING.md`.

The site is **Banded** (https://banded.fm); this repo is `banded-fm/banded` (moved from `rahuljaisimha/banded` in November 2026; the old URLs redirect). Its data pipeline is `banded-fm/banded-data`.

The app opens on a **Home** page (no nav bar: a numbered row per page, the wordmark and a one-line summary). Features (nav order): **Graph** (graph visualization), **Map** (music scenes on a world map), **Connection** (a connection score for how closely an artist fits a set of artists you like, using weighted graph relationships), **Upcoming** (upcoming concert recommendations) and **Play** (Six Degrees game). Upcoming lists upcoming Pollstar concerts at the city's top venues, streamed in as they're found and ranked by the headliner's connection score. Every artist input (Explore search, Discover/Connection lists, Play's custom game) has a search-as-you-type dropdown that labels same-name artists with their MusicBrainz disambiguation: "Fuzz (US garage rock band)"; artists MusicBrainz doesn't disambiguate get no label.

## Tech stack

- Vite + React 18 + TypeScript
- react-router-dom (paths via createBrowserRouter, so search engines see each page; a data router so links can use view transitions). Old hash links (banded.fm/#/play?…) are moved to their path before it starts (src/legacyHash.ts)
- react-force-graph-2d for graph visualization
- sql.js (SQLite compiled to WASM) for in-browser graph queries
- In-memory SceneGraph with localStorage persistence (Explore view)
- Python script for processing MusicBrainz data dumps into SQLite
- Vitest for testing (offline, fixture-based)

## Architecture

```
Data pipeline (offline, run manually):
    MusicBrainz full dump (~4GB)
        → Python script extracts artists, band relationships (member of, supporting musician, stage names
          "is person" → performs_as, named collaborations → in_collaboration), producer/vocal/instrument credits
        → Seeds: ~145 curated artists (6 hops) + every artist with a concert in the
          banded-data ledger (CONCERTDB_HOPS, default 6), BFS over those band relationships
        → Deduplicates memberships (any active = current, not former)
        → Credits on another artist's record → one edge per role from the credited artist
          to the record's artist: produced_for, collaborated_with (no album nodes)
        → Songs credited to several artists ("A & B", "A feat. B") → collaborated_with
          from each of the others to the first-credited artist, one count per song
        → SQLite database: nodes (persons, groups) + edges + graph_meta
        → If graph.db.gz > 74 MB: rebuilt with one hop fewer around banded-data's
          artists until it fits (Supabase keeps the full set)
        → Output: public/graph.db.gz (~55MB, not in git: npm run upload-graph publishes it to R2, which the site loads)
        → seed_supabase.py writes the same artists and edges (uncut) to Postgres
    banded-data ledger (~/banded-data/data/ledger.sqlite, read-only)
        → scripts/add_concertdb_edges.py adds opener → headliner "opened_for" edges
          (same pairs as `concertdb export --musicbrainz-only`), adding acts that
          aren't in the graph as nodes; re-runnable, replaces its previous edges
    banded-data shows export (`concertdb export shows --musicbrainz-only`) + graph.db.gz
        → scripts/find_scenes.py (on demand): music scenes in every city with 1,000+ shows
          (or one --city), each with a suggested name, a location, genres and optional
          Last.fm tags; artists placed by MusicBrainz's area tree, nearby towns, their
          bands and their ties; an era from when its artists started
          → scripts/data/scenes/scenes.json; --app writes public/scenes.json for the Scenes map
          (gitignored; npm run upload-scenes → cdn.banded.fm/scenes.json)

App loading (lazy, non-blocking):
    UI renders immediately; main.tsx calls preloadDb() once the browser is idle
        → Browser fetches graph.db.gz in the background
        → Auto-detects gzip (magic number 1f8b) and decompresses if needed
        → sql.js opens the SQLite database in WASM
        → From then on queries are local, instant (<50ms)
    Until it has loaded, lookups go to Postgres instead (the same artists, plus any the
    browser graph had to leave out to fit its size budget):
        → src/db/graphSource.ts: findArtist / findArtistById / getArtistNeighbors
          call the graph-neighbors edge function with log=0 (no search_misses rows)
        → Explore search, Connection and Discover
          (via tieredGraphAccess) all work while the download is in progress
        → Play renders at once: a saved game shows in full (only its moves list
          waits), a shared link shows curated start/end names, and a new random
          game shows placeholders until BFS over the whole graph can pick one

Artist dropdown (ArtistAutocomplete, all artist inputs):
    User types ≥2 chars (artistSuggest.findSuggestions; database first)
        → Graph loaded: graphDb.searchArtists ranks graph artists instantly
          (exact > prefix > word-prefix > substring); only graph artists are offered.
          Labels from the graph's disambiguation/area columns (no request); older
          graphs without them get labels from one debounced Postgres search, by MBID
        → Graph not loaded yet, or no graph match: Postgres search (graph-neighbors
          ?q= mode; same ranking; never logs to search_misses)
        → MusicBrainz ONLY when the database has no match or can't be reached
          (prefix query)
        → Label: "Name (disambiguation)" from MusicBrainz's disambiguation comment
          only; no label when MusicBrainz has none (no city/genre stand-ins)
        → Shows "Searching…" / "No matching artists" / "Couldn't load suggestions";
          re-runs when the graph finishes loading. Browser MusicBrainz calls send no
          custom headers (a User-Agent header would force a CORS preflight)
        → A pick carries the MBID, and every page resolves a pick by ID, never by name
          (several artists share a name: "Fuzz" the USA rock band vs. Disturbed's bassist).
          Discover/Connection keep picks as PickedArtist (pickedArtists.ts); the scorer
          takes ArtistRef (name or {name, id}) and GraphAccess.findNodeById; the tiered
          access fetches a pick from Postgres/MusicBrainz by MBID; Discover's venue search
          starts from the MBID. Typed-and-added names still go by name

Explore mode:
    User searches artist (or picks from the dropdown)
        → sql.js queries SQLite for node + neighbors
        → Only person/group nodes shown (albums filtered out)
        → Relationships: member_of, former_member_of, support_musician, performs_as (a person → their stage
          name: Maryam Qudus → Space Moth), in_collaboration (an artist → a named collaboration: Lou Reed →
          Lou Reed & Metallica) shown by default (a legend saved before a type existed gets its default:
          relationships.ts saves { on, known });
          collaborated_with, produced_for, opened_for ticked on in the legend
          (GraphLegend: checkbox, colour and arrow direction per type; node
          colours; remembered in localStorage). Hidden types also hide the artists
          only they connect. Edges keep their stored direction (member → group, ...). Two acts that each
          opened for the other get one arrow (SceneGraph keptOpenedFor): the way they shared more bills (edge
          count), on a tie towards the act more acts have opened for (node metadata.headlined), then by id
        → In-memory SceneGraph renders as force-directed graph
        → Graph persists in localStorage across sessions, with each artist's position (graph/positions.ts),
          so it reopens laid out as it was left, including artists moved by hand. A graph with no positions yet
          (new, Reset, View in Graph) starts untangled (graph/seedLayout.ts): expanded artists packed apart, each
          with its connections in a ring around it, shared connections between them, no names overlapping. An
          artist added with no link to what's on show is seeded the same way beside the graph; every other
          newcomer starts at the nearest spot clear of the artists already there.
          Parts of the graph with no link between them settle GROUP_GAP apart (a "groups" force pulls each towards
          the nearest other part, and charge stops at CHARGE_RANGE), so they don't drift to the edges. The view
          glides (FOCUS_MS) to the artist last searched (focusRequest: added, or already on show) or clicked,
          beside the artist panel / above the bottom sheet

Game mode (Six Degrees of Music):
    Start screen → Play opens on the puzzle's start and end (large), its par, and Start game, Random puzzle and
                  Custom game; the connections stay hidden until Start game, while the moves and distances load behind it
                  (a game already under way skips it). Start game glides the names and par into the game (a view
                  transition, .vt-play-*). Today's puzzle shows its date and number (#1 on DAILY_START:
                  puzzleNumber in puzzles.ts)
    On load → today's puzzle from src/game/puzzles.json (puzzles.ts: day 0 = DAILY_START,
              local date; the list repeats). Shown at once: endpoints and par need no graph,
              and the moves come from the server until it loads (game/walk.ts).
        → Puzzles: curated artists (artists.ts) of the same type whose closest connection
          through known artists (10+ Wikipedia editions) is 3-5 hops; par = those hops
          (no +1), path = that connection. How they were chosen: src/game/PUZZLES.md
        → Every link type counts as a move (as in Explore); moves are listed one per
          artist with their closest kind of connection, band ties first
        → User navigates by selecting from valid connections list
        → Undo support, no revisiting, game persists 24h in localStorage (game/savedGame.ts). Today's puzzle is
          also kept on its own (banded_daily_game) until another day's replaces it, so after a random or custom
          game Today's puzzle (or /play) comes back as it was left: under way, or its result once won or given up
    Random Puzzle → another puzzle from the list; Today's Puzzle → back to the daily one
    Custom game → in a bottom sheet on phones (over the start screen or the game); on wide screens it opens in place below the Custom game button, which closes it again; moving between the start screen and the game closes it. Then that puzzle's start
                  screen; user picks any two connected artists/bands (no same-type requirement);
                  par = shortest path hops over all links (a listed pair keeps its listed par)
    Shared game → URL params (?start=<mbid>&end=<mbid>) load the exact same puzzle;
                  today's puzzle shares plain banded.fm/play instead (it opens on the day's puzzle);
                  the share icon (a square button after Undo and Hint, under the path; Apple's symbol on Apple devices,
                  Material's three dots elsewhere) opens a share dialog: the puzzle's MBID-based
                  link (avoids name ambiguity), or once won (the dialog opens by itself then) a
                  Wordle-style result (headed with the daily puzzle's number and date): a square per step by how far it was from the end (✅ the end,
                  🟨 1 away, 🟧 2, 🟥 3+, ❓ hinted, ❌ gave up), steps vs par, the link
                  (game/shareText.ts)
    Distance     → after each step, "N away from <end>" (BFS out from the end to 3 steps, once
                  per puzzle, in the background a few ms at a time so the page shows at once:
                  game/distance.ts bfsDistancesAsync, graphDb.distancesFromAsync; kept for the next visit); the guesses' pills
                  take the same colours as the shared squares
    Hint         → colours the connections at this position by distance (once per position,
                  saved with the game); a step picked from a hinted list shares as ❓ then its square
    Give up      → "Give up and reveal": "You gave up!" where a win's result goes, a Share button
    Win          → the last step is the end artist (by ID): the list gives way to the result
    How to play  → the ? button (start screen: just above Start game, at the end of Par's line on phones; in the game: beside the title, centred on it) opens
                  components/PlayHelp.tsx: picking an artist and the list's order, the distance colours and squares,
                  the hint, custom games. A card on wide screens, a bottom sheet on phones (SheetDialog, as Share)
    Game over    → after a win or giving up, "Banded's path" (the par path, or the shortest for a custom
                  game) shows below Share result. The share dialog is a bottom sheet on phones; Copy has a copy icon

Connection mode (the connection score: artist-to-scene fit, SimilarityPage.tsx / similarity.ts):
    User enters a list of artists + one target artist to compare
        → Loads browser SQLite (same DB as Explore/Play)
        → Weighted graph: each relationship has a weight (REL_WEIGHTS: member_of 1.0,
          performs_as 1.0, in_collaboration 0.9, former_member_of 0.85,
          support_musician / collaborated_with / opened_for 0.8,
          produced_for 0.3), stored as an edge length -ln(weight) (REL_DISTANCES,
          computed once), so strong ties are short; the first FREE_HOPS (2) hops are
          free (bandmates through their band score 100), each hop after that adds
          HOP_DISTANCE (-ln 0.9)
        → Ranges (REL_RANGES, rangeWeight): collaborated_with [0.3, 0.9], produced_for [0.1, 0.4],
          opened_for [0.8, 0.9]. A one-off collaboration or production starts ONE_OFF (0.8) of the way up
          (0.78 / 0.34), lower when the busier of the two artists has more such links than typical (~90th
          percentile: 14 / 6): bottom + (top − bottom) × ONE_OFF × typical / links, never under the bottom
          and not compounded over both ends (Jello Biafra's 50 collaborators: 0.43). Each song after the
          first closes 20% (producing 10%) of the gap to the top, so only a long partnership gets near it
          (Ambrose Kenny-Smith's 57 songs with GUM: 0.90; REPEATS closeGap, from edges.count). A busy artist's
          regulars climb only typical / links of that way (Ben Lanz's 18 songs with Taylor Swift, 185
          collaborators: 0.34 → 0.38). Opening: the bottom once, the
          top for two shows or more, however many. Memberships and supporting musicians are single weights,
          never damped. Counts come from graphDb.getRelDegree (one GROUP BY over those edge types the first
          time it's asked); an artist fetched from Postgres or MusicBrainz is counted from the links that
          came with it; graph-neighbors returns the song counts too (Postgres relationships.count). The path
          panel shows each ranged hop's range, the busy artist and its count, and the songs (stepNotes)
        → Pair score = 100 x e^(-path length) = the shortest path's (damped) weights
          multiplied x 0.9 per hop after the second. Each (liked, compared) pair is a
          bidirectional Dijkstra (connect): it grows whichever end has the smaller
          frontier, so a hub's neighbourhood (will.i.am, Taylor Swift) is never searched
          whole, and costs a meeting exactly (each side counts one free hop; joined paths
          over MAX_HOPS are rejected). Paths read liked -> compared. At most MAX_HOPS (6)
          hops and MAX_EXPANDED (10,000) expansions shared by both ends; a pair under
          MIN_STRENGTH (a score of 2) scores 0. The Connection page scores one liked artist
          at a time (scoreLikedArtists) and shows each row as soon as it's scored: the
          compared artist is looked up first, then every liked artist's lookup starts at once
          (prepareArtists, Postgres / MusicBrainz for the ones the browser graph lacks) and
          each is scored as soon as its lookup is done, in that order; the rest are listed
          below as "scoring…". Two passes: a quick one (scorePair down to QUICK_MIN_STRENGTH
          0.05) gives every pair scoring 5+ and leaves the rest at 0 ("Looking for a
          connection…"); once every artist has had it, a closest pass (down to
          PATH_MIN_STRENGTH 0.001) fills in their closest connections and any 2-4 scores.
          Each pair is merged in (mergePairs: swapped in or added, re-sorted, overall
          re-scored, so the overall only rises) after the browser has painted the last.
          graphDb.getNeighbors keeps its two prepared statements for the search's
          thousands of calls
        → Overall = best pair + a diminishing bonus for every other pair scoring >= 60
          (2nd adds 25% of its score, 3rd 12.5%, ...), capped at 100: more good matches
          lift it, weak ones never lower it (BONUS_THRESHOLD / BONUS_SHARE)
        → Scoring settings (components/ScoreSettingsDialog.tsx, pages/scoreSettings.ts; the "Scoring settings" link
          under See score / Find concerts): per type (SCORE_TYPES) on/off, a weight slider (0.05-1; a short line marks the default) and a text box
          for typing it (clamped when left); a type off is greyed (all but its checkbox), both showing 0. Types that repeat (REPEATS:
          collaborated_with, produced_for, opened_for) get a range instead, two thumbs and two boxes (REL_RANGES;
          GraphAccess.weights holds the bottoms, rangeTop the tops; localStorage `scoreSettings.v2`, the v1 ranges
          meant once / often). Under each thumb: "Once" / "Often", "1" / "2+" (placeEndLabels: centred on it, inside the track, pushed apart
          rather than overlapping). Thumbs closer than a thumb's width get an overlay that takes the drag and gives
          it to the thumb the first move points to (right: the top, left: the bottom). Damping factor and free steps each have a checkbox too
          (DampingSetting on / freeOn, settingsDamping): damping off is a factor of 1.00 and turns free steps off;
          free steps off is 0. Rows are a grid (.score-setting): label | slider | boxes; phones: label and boxes on
          top, the slider across the whole width under them. A Damping section sets the
          hop damping (GraphAccess.damping: free steps 0-MAX_HOPS, default FREE_HOPS 2; factor 0.5-1, default
          HOP_DAMPING 0.9; connect gives each side half the free hops, rounded up, with matching slack). Defaults
          REL_WEIGHTS, in localStorage `scoreSettings` (shared by Connection and Upcoming; removed when back to the
          defaults). Passed to the scorer as GraphAccess.weights (settingsWeights: 0 = off, never taken); repeats
          raise the viewer's weight (REPEATS). Closing with a change rescores what's shown; Upcoming caches scores
          per liked list and settingsKey
        → Fully client-side; no backend. Default weights are placeholders, tunable in similarity.ts
        → Tapping a breakdown card opens a panel for that pair, styled like Explore's node
          panel (on wide screens the row opens in place, growing open beneath it; a bottom sheet on phones): the pair's
          score, the strongest path as sentences read along each edge's direction
          ("Ty Segall is a member of Fuzz"; relationSentence in graph/relationships.ts)
          with each hop's weight, and the product that makes the score
          ("1.00 × 0.45 × 0.9 = 0.41 → 41")

Discover (upcoming concert recommendations, streamed: concertSearch.ts streamConcerts):
    User enters city + dates (From / To date inputs, a calendar in the browser; default
    today → +7 days, dateRange.ts: clampRange keeps from ≥ today, to ≥ from, ≤ 4 years
    out) + artists, presses Find Concerts
        → The city input suggests Pollstar cities as you type (CityAutocomplete:
          searchCities through pollstar-city, 350 ms debounce, 2+ characters); a
          picked city is used as it is. Typed text: Pollstar autocomplete for the
          city name (one request): pickCity takes an exact
          "City, State" match, else the most prominent city of that name ("Berlin" →
          Berlin, Germany over Berlin, MD)
        → The city's events between those dates, CITY_PAGE_SIZE (100) a page, soonest
          first, at most MAX_CITY_PAGES (10) pages; each page's concerts are
          listed at once, unscored ("scoring")
        → Each page's new headliners are scored together alongside the requests:
          prepareArtists(…, { musicBrainz: false }) for the ones missing from the
          browser graph (Postgres only), then
          scoreArtistsAgainstList (one search from each liked artist to all of them,
          run SCORE_STEP (400) artists at a time in turn as PathSearch steps, yielding
          to the browser between; a headliner is scored, aggregateScore, and its
          concerts move into place as soon as every search has reached it or given
          up, so the closest matches appear first and the weakest last),
          each headliner once, cached on the page per liked-artist list. The list
          re-sorts after each page (sortConcerts: scored by score then date, then
          unscored by date)
        → Headliners neither the browser graph nor Postgres has are put off
          (scoreLater): once every page is in and scored, they're looked up on
          MusicBrainz one at a time (its ~1 request/second limit; tieredGraphAccess
          doesn't remember a Postgres-only miss, so it asks MusicBrainz then) and scored;
          the status line says "looking up N more artists on MusicBrainz"
        → While it runs the Find Concerts button becomes Stop with a progress bar inside
          (searchProgress: pages loaded × concerts scored) and a spinner + status line ("Berlin,
          Germany: 300 of 592 concerts · scoring 64 artists…"); Stop (or a new search,
          or leaving the page) ends the run
        → Cards: headliner + score, "Support from: ..." (the rest of the bill), date ·
          venue. Tapping one opens ConcertPanel (the row opens in place on wide
          screens; a bottom sheet on phones): the strongest path from each liked artist
          (the pairs kept with each HeadlinerScore), best first, with the same hop
          sentences, weights and formula as Connection's panel (components/ConnectionPath.tsx)
        → Artists not in the graph score 0, shown but ranked last (flagged)
        → Pollstar calls go to the pollstar-city function only: fetched server-side,
          24h cache in Postgres shared by every visitor (plus the browser's own 24h
          localStorage cache). The browser never calls Pollstar; when the function
          can't get the data (Pollstar refusing, nothing cached) the search fails
          ("Pollstar is unavailable right now")
    Spotify      → the concert panel's header has Spotify's black icon (src/assets) next to
                  the score: the headliner's Spotify page when MusicBrainz links it (the graph's
                  match, from the panel's paths; getArtistLinks, inc=url-rels, cached a
                  day), else Spotify's search for the name. The Graph's artist panel has the same icon,
                  beside the group/person label (components/ListenLinks.tsx)
    YouTube      → YouTube's almost-black icon beside Spotify's in both panels: the artist's channel from the same MusicBrainz
                  request (its "youtube" link, else a channel among its streaming links: getArtistLinks,
                  pickYouTubeArtistUrl), else YouTube's search for the name

```

## File structure

```
src/
├── db/
│   ├── graphDb.ts        — sql.js wrapper: load DB, BFS (with rel_type filter), neighbor queries, search.
│   │                       Edges hold artist numbers and type codes (scripts/graph_schema.py); queries join
│   │                       back to MBIDs and type names. Reads the older format (MBIDs in edges) too,
│   │                       so a cached older file still works (useGraphDb; tested in graphFormats.test.ts).
│   │                       Auto-detects gzip and decompresses if browser didn't.
│   │                       preloadDb() starts the background download; a failed load can be retried.
│   │                       searchArtists() ranks name matches, ignoring case and accents (an
│   │                       in-memory index of folded names), for the dropdown (uses the optional
│   │                       disambiguation/area columns when the graph has them).
│   ├── download.ts       — downloadWithResume: streams a large file, resuming with Range requests
│   │                       when the connection drops (mobile data); used for graph.db.gz.
│   ├── artistSuggest.ts  — Artist-dropdown suggestions: graph → Postgres search → MusicBrainz
│   │                       (MusicBrainz too when nothing has exactly that name, accents aside: its
│   │                       same-name artists first, so "Nane" finds Nané)
│   ├── fold.ts           — foldName: lower case without accents/marks (ø→o, ß→ss…), for name matching
│   │                       fallback (findSuggestions, sources injectable for tests); builds the
│   │                       "(disambiguation)" label (MusicBrainz's comment only).
│   └── graphSource.ts    — Async artist lookups: local graph once loaded, else Postgres graph-neighbors
│                           (log=0, memoized). Used by Explore and Discover.
├── game/
│   ├── artists.ts        — Curated list of 148 recognizable artists (name, type, MusicBrainz ID): the game's
│   │                       start/end points and the graph build's curated seeds (process_mb_dump.py reads it).
│   ├── puzzles.json      — The daily Six Degrees puzzles (1,095, schedule order; day n plays n % length): start, end, the artists in between (par = those + 1).
│   ├── puzzles.ts        — Reads puzzles.json: dailyPuzzle(date) (day 0 = DAILY_START), findPuzzle, randomPuzzle.
│   ├── savedGame.ts     — The games kept in localStorage: the one being played (24h) and today's puzzle on its own.
│   ├── walk.ts           — walkGame: follows the guesses from the start and lists the moves, from the server until the graph loads.
│   └── PUZZLES.md        — How the puzzles were chosen: difficulty baseline, fame measure, tests, rules, schedule.
├── graph/
│   ├── types.ts          — Node types, edge types, color maps.
│   ├── seedLayout.ts     — Where a new part of the graph starts (GraphView): expanded artists packed so their rings
│   │                       don't meet, rings sized so no names overlap, the group beside what's already on show
│   │                       (circleSpot), the rest moved to the nearest clear spot (clearSpot).
│   ├── positions.ts      — Where each artist sat on the Graph page (localStorage `banded_graph_positions`, id -> [x, y]),
│   │                       so a saved graph comes back laid out as it was left (GraphView).
│   ├── pinch.ts          — Two-finger pan and zoom on touch screens: the camera from the fingers' midpoint and spread (GraphView).
│   ├── marks.ts          — How each relationship is drawn (colour, width, dash) and the node inks; shared by GraphView and GraphLegend.
│   └── SceneGraph.ts     — In-memory graph with dedup/merge, persistence, expanded tracking.
├── pages/
│   ├── HomePage.tsx      — Default page (/), no nav bar: a numbered row per page (HOME_LINKS; phones: a chevron at the end of each; wide screens: centred between the top and the wordmark), then the wordmark at the bottom with the summary beside it (phones: wordmark and summary first). Going to or from it, the nav bar slides down (or up) in 0.4 s on a springy linear() curve; the rest of the page, the title included, switches at once (view transitions: `viewTransition` links, `view-transition-name` in index.css; off with reduced motion).
│   ├── ExplorePage.tsx   — Graph (/graph): graph exploration via SQLite. Only person/group nodes. Albums filtered out.
│   │                       ?expand=<mbid>,… (the Map's View in Graph; expandIdsFromParam, at most MAX_EXPAND 20): clears the
│   │                       graph and expands those artists, all added at once so the view fits them; the IDs then leave the URL.
│   ├── PlayPage.tsx      — Six Degrees game: BFS pathfinding, valid moves list with relationship labels,
│   │                       undo, sorted by rel_type priority, par scoring, reveal shortest path.
│   │                       Supports daily, random (from the list), custom (any two connected nodes), and shared (MBID URL) games.
│   │                       Renders before the graph downloads (skeleton start/end/par/moves until known).
│   ├── DiscoverPage.tsx  — Upcoming concerts: city + artists → the Pollstar city's upcoming events,
│   │                       streamed in a page at a time and ranked by the headline artist's connection score;
│   │                       spinner, status, Stop. Starts with the last city searched (savedCity.ts)
│   │                       and the liked artists shared with Connection.
│   ├── savedCity.ts      — The last city Discover searched, as a PollstarCity in localStorage
│   │                       (`discover.city`): prefilled and already picked, so no lookup.
│   ├── concertSearch.ts  — streamConcerts: the Discover search as a stream of updates (deps injected).
│   ├── SimilarityPage.tsx — Connection (/connection), the connection score: list of artists + target artist → 0–100 fit score.
│   │                       The liked-artist list is shared with Discover (loadLikedArtists/saveLikedArtists).
│   │                       Wires graphDb into the similarity.ts GraphAccess; renders weighted breakdown.
│   ├── similarity.ts     — Pure scoring logic (GraphAccess interface, testable without sql.js).
│   │                       REL_WEIGHTS per relationship type (placeholders), album-credit weighting,
│   │                       per-pair + aggregate scoring, scoreArtistAgainstList helper. Uses ALL relationships.
│   ├── scoreSettings.ts  — The scoring settings: which relationship types count and their weights (localStorage `scoreSettings`).
│   ├── concerts.ts       — Pure concert-ranking logic: flatten Pollstar events, score headline artist
│   │                       via similarity.ts, sort by score then date. Memoizes per-artist scores.
│   ├── graphAccess.ts    — Shared builder for a graphDb-backed GraphAccess (core/Tier-1).
│   │                       Doesn't wait for the download; returns nothing until the DB has loaded.
│   ├── tieredGraphAccess.ts — Tiered GraphAccess: core sql.js → Postgres → MusicBrainz.
│   │                       Async prepareArtists() prefetch + sync build() facade. Used by Connection + Concerts.
│   ├── searchResolution.ts — Pure logic: resolve an Explore search by MBID (the artist last searched or picked) or by name;
│   │                       expandIdsFromParam reads a /graph?expand= link.
│   └── AboutPage.tsx     — Project info, data source credits, GitHub link.
│   └── ScenesPage.tsx     — Map (/map): the scenes from scripts/find_scenes.py on a
│                            world map (scenes/world-low.svg, -high.svg zoomed in), a dot per city; an open city amid its scattered scenes,
│                            named and joined to it by lines; era colours rose to maroon; land drawn as dots; pan/zoom/pinch; filters (text, city, decades) behind a filter button; ?scene=<id>.
│                            A scene's panel ends in "View in Graph": /graph?expand=<its artists' MBIDs>.
├── components/
│   ├── Chevron.tsx       — The design's row arrow (a 9x16 maroon chevron): on Connection's breakdown rows (22px after the score,
│   │                       18px on phones; turns to point down while a row is open in place) and the phone home page's rows.
│   ├── ArtistAutocomplete.tsx — Artist input + dropdown (keyboard, ARIA combobox, 44px rows on phones).
│   │                       Used by SearchBar, Discover, Connection and Play's custom game.
│   ├── Layout.tsx        — Shared nav bar: Graph (/graph), Map (/map), Connection (/connection), Upcoming (/upcoming), Play, About; the brand (the "banded" wordmark, src/assets/banded-logo.svg) links home; hidden on the home page. Pins SiteFooter under every page but Home (which puts it after its content) and About (which has the full credits).
│   ├── SiteFooter.tsx    — One-line footer: the data sources (MusicBrainz, setlist.fm, Pollstar) and that connections and shows may be missing.
│   │                       Inline tabs on desktop; hamburger menu below 640px.
│   ├── SearchBar.tsx     — Search input, expand, reset. Responsive layout.
│   ├── SelectMenu.tsx    — A styled pick-one menu (the Map's "Go to a city"): keyboard and type-ahead; a native select on touch screens.
│   ├── SheetDialog.tsx   — A modal card with a × (Play's share and help dialogs): a bottom sheet on phones (.sheet-dialog), rising in and sliding away.
│   ├── ScoreSettingsDialog.tsx — Connection's and Upcoming's scoring settings: a checkbox and weight slider per type, Reset to defaults.
│   ├── PlayHelp.tsx      — Play's How to play: picking a step and the list's order, distance colours, the hint, custom games.
│   ├── SheetClose.tsx    — Phones: a bottom sheet's close button, a square above the sheet's top right, outside its scrolling content
│   │                       (.has-sheet-x > .sheet-scroll), so it's reachable however far the sheet is scrolled; the sheet's own × (.sheet-x-inline) is for wide screens.
│   ├── SheetScrim.tsx    — Phones: the dim layer behind every bottom sheet (artist, connection, concert, scene panels and the legend); a tap closes the sheet. Sheets rise in and the scrim fades in (index.css), and slide away when closed.
│   ├── useMediaQuery.ts  — useMediaQuery / PHONE: whether the phone layout applies, kept up to date.
│   ├── useLingering.ts   — Keeps a closed bottom sheet on screen for its slide-away (SHEET_CLOSE_MS); phones only unless asked (Play's custom game sheet and its in-place form).
│   ├── SwissLine.tsx     — The design's zigzag line, drawing itself in on a loop (still with reduced motion); About, Connection, Upcoming, and three crossing lines (`layered`) on the empty graph.
│   ├── GraphView.tsx     — Force-directed 2D graph canvas. A person is a filled dot, a group a cluster of three (1.8x a person's width); not yet expanded = dashed outlines.
│   │                       The name sits under the dot (graph/bubbles.ts wraps it; the box is the collision and pointer area); links run dot to dot, styled by graph/marks.ts.
│   │                       Touch screens: two fingers always pan and zoom, even starting on artists (they'd otherwise drag or select
│   │                       them): from the second finger until all are up, GraphView takes the touches (graph/pinch.ts) and drops the taps.
│   │                       The canvas is sized to its container (ResizeObserver; the library's default is the window, which put the
│   │                       view's centre and the first fit below the middle of what's on show).
│   │                       Positions are saved (graph/positions.ts) when the layout settles, after a drag and when the page is
│   │                       left; the graph the page opens with starts from them, held there like artists already placed, so it
│   │                       comes back as it was left instead of re-laid from a pile (which tangled busy graphs).
│   ├── GraphLegend.tsx   — Explore legend (a +/− toggle top right, level with the search; bottom left on phones; starts closed): per relationship type a checkbox, line mark, arrow direction;
│   │                       node marks (group, person, not expanded). Types and defaults in src/graph/relationships.ts.
│   ├── InfoPanel.tsx     — Side panel (desktop) / bottom sheet (mobile) for node details: group/person,
│   │                       name, MusicBrainz disambiguation, genres (graphDb.getArtistDetails, filled in
│   │                       once the graph has loaded), Spotify's and YouTube's icons beside the type (ListenLinks) and a link to
│   │                       the artist's MusicBrainz page.
│   ├── ListenLinks.tsx   — Spotify's and YouTube's icons linking to the artist (their Spotify page and YouTube channel
│   │                       from MusicBrainz by MBID, else each site's search); in the Graph's artist panel and
│   │                       Upcoming's concert panel.
│   ├── RouteError.tsx    — The router's errorElement: "Something went wrong" with Reload and Go home, inside the nav and footer.
│   └── DebugConsole.tsx  — Collapsible log console, shown when the URL has ?debug=1 or ?debug=true.
├── api/
│   ├── supabase.ts       — Client for Supabase edge functions (Pollstar via our server, graph lookups, misses).
│   ├── pollstar.ts       — Pollstar client: city autocomplete + a city's upcoming events,
│   │                       via the pollstar-city function only (no browser fallback), 24h cache.
│   ├── musicbrainz.ts    — Live MusicBrainz API client (1 req/sec). Fallback only: Tier-3 lookups and
│   ├── musicbrainzSubgraph.ts — An artist + its member/band/support relationships from MusicBrainz (Explore's and the tiered access's last resort).
│   │                       dropdown suggestions the database has no match for (searchArtistsPrefix).
│   └── cache.ts          — localStorage request cache with TTL (used by pollstar.ts, 24h).
├── debug/
│   └── DebugLog.ts       — Singleton log store. Enabled by debug=1/true in the query string or the
│                           query (/graph?debug=1); stays on until a reload without it.
├── test/
│   ├── setup.ts          — Vitest setup (localStorage shim for Node env).
│   ├── musicbrainz.integration.test.ts — Regression tests for recurring MB bugs (stubbed fetch).
│   ├── similarity.test.ts / concerts.test.ts — Scoring and concert-ranking logic.
│   ├── tieredGraphAccess.test.ts — Tier fallback order, caching, miss recording.
│   ├── searchResolution.test.ts  — MBID-vs-name search resolution.
│   ├── artistSuggest.test.ts     — Dropdown suggestion merging and labels.
│   └── fixtures/         — Captured MusicBrainz API responses (search-fuzz, artist-arctic-monkeys, etc.).
├── bench/                — The connection-score benchmark (npm run bench): pairs.ts, scores.run.ts, baseline.json.
├── staleVersion.ts      — After a deploy an open tab's lazily loaded files are gone: reloadForNewVersion (once per 10 s),
│                           isStaleFileError. Used by main.tsx (vite:preloadError) and the Map route's lazy import.
├── App.tsx               — Router (createBrowserRouter with the deploy's base, 7 routes: Home at /, Graph at /graph, Map at /map, Connection at /connection (/proximity redirects there), Upcoming at /upcoming, Play, About; unknown paths go home).
├── main.tsx              — Entry point.
├── vite-env.d.ts         — Vite type declarations.
├── sql.js.d.ts           — sql.js type declarations.
└── index.css             — Swiss theme (paper #F3ECE1, maroon #7A1631, deep #2E0A14; Space Grotesk from Google Fonts in index.html;
                            square corners, 2px rules, hard shadows), mobile styles (max-width: 640px block), the animated line.

scripts/
├── process_mb_dump.py    — Downloads MusicBrainz dump, builds browser SQLite graph: curated + banded-data
│                           seeds, person/group nodes, band edges, produced_for / collaborated_with edges
│                           (build_collaborations). Fits the download to MAX_GZIP_MB. load_graph_inputs() is
│                           shared with seed_supabase.py.
├── add_concertdb_edges.py — Adds "opened_for" edges (opener → headliner) to graph.db.gz from the
│                           banded-data ledger. Run after process_mb_dump.py.
├── find_scenes.py        — On demand: music scenes in every major city (--all) or one (--city): Louvain
│                           groups of its artists by band ties, credits and shared bills; genres and
│                           Last.fm tags for naming; artists best known first (Last.fm listeners, else
│                           Wikipedia languages from Wikidata: --fetch-wikipedias);
│                           placed at their central venue → scripts/data/scenes/.
│                           Tests: test_find_scenes.py (pytest).
├── seed_supabase.py      — Seeds Supabase Postgres with the same artists and edges, uncut (--dry-run counts rows).
├── discogs_members.py    — Discogs people for both: members of groups in the graph whom MusicBrainz lacks
│                           ("discogs:<id>", member_discogs), and redirects once MusicBrainz has them.
│                           Tests: test_discogs_members.py. test_process_mb_dump.py: band edges and the BFS.
└── README.md             — Script documentation.

supabase/
├── functions/
│   ├── pollstar-city/    — Edge function: Pollstar autocomplete + a city's upcoming events by page, fetched
│   │                       server-side, 24h cache shared by all visitors. Discover uses it.
│   ├── pollstar-events/  — Edge function (old, unused since pollstar-city; to delete): Pollstar venue
│   │                       search + a venue's upcoming events.
│   ├── report-miss/      — Edge function: logs artists missing from browser SQLite.
│   └── graph-neighbors/  — Edge function (Tier 2): artist + 1-hop neighbors from Postgres.
│                           Logs misses to search_misses (graph-neighbors-not-found) unless log=0.
│                           ?q= search mode for the artist dropdowns (never logs).
├── migrations/
│   ├── 001_schema.sql    — PostgreSQL schema (artists, albums, venues, relationships).
│   ├── 002_crawl_log.sql — Data freshness tracking.
│   ├── 003_search_misses.sql — Unknown artist query logging.
│   ├── 004_artist_search.sql — pg_trgm index on artists.name, artists.area column.
│   ├── 005_collaborations.sql — Drops albums + per-album credit rows and two redundant indexes
│                           (then VACUUM FULL relationships; re-seed; redeploy graph-neighbors).
│   ├── 006_genres.sql      — genres table (id, name) and artists.genre_ids (ids, most voted first).
│   ├── 007_search_misses_reader.sql — read-only role concertdb_misses (SELECT on search_misses only).
│   ├── 008_row_level_security.sql — RLS on every table: anon/authenticated see nothing; service role,
│                           owner and concertdb_misses (policy) unaffected.
│   ├── 009_user_requested_data.sql — user_requested_data (setlist.fm/Pollstar data kept for banded-data).
│   ├── 010_drop_special_purpose_artists.sql — removes [unknown], [anonymous]... and their relationships.
│   ├── 011_retire_venue_search.sql — drops relationships' venue rows, venues and crawl_log (venue-search retired).
│   ├── 012_slim_relationships.sql — relationships by artist number and type code (rel_types), ~⅓ the size.
│   ├── 013_discogs.sql — rel_types 6 member_discogs; artist_redirects (old discogs: id -> MBID).
│   └── 014_stage_names_collaborations.sql — rel_types 7 performs_as, 8 in_collaboration (run before re-seeding).
├── config.toml           — Supabase project config.
└── README.md             — Deployment instructions.

docs/
├── CDN_HOSTING.md        — Hosting graph.db.gz on Cloudflare R2; Cloudflare deploy setup.
└── SPACE_SAVING.md       — Ideas for reducing database storage if needed.

public/
├── graph.db.gz           — Precomputed SQLite graph, a local build (~55MB; not in git: R2 serves the published one).
├── favicon.ico / favicon.svg / apple-touch-icon.png — the "dd" mark: ICO (16, 32, 48 px), square SVG, 180 px PNG on paper for iOS.
├── .assetsignore         — Keeps graph.db.gz out of the Cloudflare upload (25 MiB asset cap).
├── _redirects            — Cloudflare redirects: /proximity → /connection (301; the page was called Proximity).
├── robots.txt / sitemap.xml — Crawling allowed; a URL per page (src/seo.ts).
├── llms.txt              — Plain-text description of the site and its pages for LLM agents (llmstxt.org).
└── sql-wasm.wasm         — sql.js WASM binary (committed, ~660KB).

wrangler.jsonc            — Cloudflare Workers config (static assets; `previews` block for PR builds).
CLAUDE.md                 — Instructions for Claude Code sessions (imports this file).
LICENSE.md                — Functional Source License 1.1, MIT Future License (FSL-1.1-MIT); MIT up to commit 6603378.
CLA.md                    — Individual Contributor License Agreement for banded and banded-data, signed once through CLA Assistant on a first PR.
CONTRIBUTING.md           — Setup, checks, PR workflow, the CLA and license for contributors.
```

## SQLite schema

```sql
CREATE TABLE nodes (
    n INTEGER PRIMARY KEY,  -- the artist's number in this file (edges use it)
    id TEXT NOT NULL UNIQUE, -- MusicBrainz ID
    name TEXT NOT NULL,
    type TEXT NOT NULL,     -- "person", "group"
    disambiguation TEXT,    -- MusicBrainz comment, e.g. "US garage rock band" (~36% of artists)
    area TEXT,              -- begin area (usually a city), else area (~72% of artists)
    genres TEXT             -- genre ids, most voted first, e.g. "412,25,301" (NULL when none)
);

-- The genres the nodes use. An artist's genres: MusicBrainz genre tags with 2+ votes,
-- the top 3 plus any tied with the third (process_mb_dump.py pick_genres).
CREATE TABLE genres (id INTEGER PRIMARY KEY, name TEXT NOT NULL);

-- The relationship types, numbered (scripts/graph_schema.py REL_TYPES): 0 "member_of",
-- 1 "former_member_of", 2 "support_musician", 3 "collaborated_with" / 4 "produced_for" (source sang/played
-- on, or produced, target's records), 5 "opened_for" (source opened for target; banded-data), 6 "member_discogs"
-- (source is a member of target per Discogs, which doesn't say who has left; the app renames it member_of in its
-- loaded copy, so it shows and plays as a member: graphDb.ts REL_ALIASES), 7 "performs_as" (source
-- performs as target, a stage name; MusicBrainz "is person"), 8 "in_collaboration" (source is part of the named
-- collaboration target; MusicBrainz "collaboration"). Names aren't UNIQUE for that rename.
CREATE TABLE rel_types (code INTEGER PRIMARY KEY, name TEXT NOT NULL);

-- Edges between artists' numbers (nodes.n), not their MBIDs: an MBID is 36 characters, stored three times per
-- edge (the table and its two indexes), and gzip can't shrink random IDs much. This took the download from
-- 71.7 MB to 40.3 MB (December 2026).
CREATE TABLE edges (
    source INTEGER NOT NULL,   -- nodes.n
    target INTEGER NOT NULL,   -- nodes.n
    rel_type INTEGER NOT NULL, -- rel_types.code
    count INTEGER              -- how often: song credits (collaborated_with / produced_for), shows
                               --   (opened_for); NULL for band edges
);

CREATE TABLE graph_meta (key TEXT PRIMARY KEY, value TEXT);   -- build info: dump, seeds, hops; opened_for counts
CREATE TABLE graph_meta_added_nodes (value TEXT PRIMARY KEY); -- acts it added (so a re-run can drop stale ones)

-- Artist ids the graph used to have -> the id it has now. A person only Discogs knows has the id
-- "discogs:<Discogs artist id>" (src/db/artistIds.ts); once MusicBrainz has them, their old id redirects to their
-- MBID, so links, puzzles and saved games still find them (findNodeById follows it). Optional: older graphs lack it.
CREATE TABLE redirects (old TEXT PRIMARY KEY, new TEXT NOT NULL);

-- Indexes: edges(source), edges(target), edges(rel_type), nodes(name COLLATE NOCASE), nodes(type)
--
-- The pipeline (process_mb_dump.py) emits person/group nodes only (no album
-- nodes); credits become artist -> record-artist collaborated_with / produced_for
-- edges (older graphs had person<->person "collaborator" edges; similarity.ts
-- still weighs them). Graphs older than the disambiguation/area columns still
-- load: searchArtists checks PRAGMA table_info and the dropdown then gets
-- labels from Postgres.
```

## Key design decisions

- **Discogs adds people, never groups**: every group comes from MusicBrainz. Discogs' members of a group in the graph (monthly CC0 dump) add the people MusicBrainz doesn't have, as `discogs:<id>` persons, and memberships MusicBrainz lacks between artists it has (`member_discogs`, shown and played as `member_of`: Discogs doesn't say who has left). Which Discogs group a MusicBrainz group is: the one its MusicBrainz entry links to, else the one Discogs group of the same name sharing a link with it (Instagram, Bandcamp, Facebook...; a link more than 3 groups share doesn't count). A same-name MusicBrainz artist already next to the group is taken to be the member; members MusicBrainz has outside the graph, groups of 40+ members and members that are groups on Discogs are skipped (`scripts/discogs_members.py`). December 2026: +90,694 people, +150,318 links, 47.5 → 54.6 MB.
- **SQLite in browser**: Precomputed graph loaded via sql.js WASM. ~55MB download (gzipped, kept under 74MB; loaded in the background, and resumed with Range requests when a mobile connection drops: `db/download.ts`), instant queries.
- **Lazy graph loading**: Pages never wait for the graph download. It starts in the background after the first render (`preloadDb()` in `main.tsx`), and until it finishes `graphSource.ts` and the tiered access answer from Postgres `graph-neighbors`, which holds every artist. After it finishes they still ask Postgres for an artist the browser graph doesn't have (it's cut to fit the download), so Explore and Discover find e.g. Zach Bryan whether or not the download has finished. An artist Postgres doesn't have either comes live from MusicBrainz (`api/musicbrainzSubgraph.ts`, shared with the tiered access), so anything the search dropdown offers can be explored. Those requests pass `log=0`, so nothing is added to `search_misses` while the graph is downloading. Postgres only returns 1-hop neighborhoods, so Connection scores computed before the download finishes can be less precise. Play renders immediately too: today's puzzle, a random puzzle and any listed puzzle (including a shared one) show their start, end and par at once from puzzles.json, a saved game comes back in full, and a shared custom game shows its start and end when they are curated artists; the moves come from Postgres until it arrives (`game/walk.ts`), so only a new custom game's path waits for the graph.
- **Gzip auto-detection**: Checks first 2 bytes for gzip magic number (1f 8b). Decompresses manually if the browser didn't (R2 serves the raw gzip bytes). Skips if Vite already decompressed (Content-Encoding: gzip).
- **Game restricted to band relationships**: BFS and valid moves only use member_of, former_member_of, support_musician. Collaborations and opened_for are not used in gameplay (too loose a tie for the puzzle).
- **Compilation filter (runtime)**: Album nodes with >25 connections skipped during BFS. A no-op now that graphs have no album nodes; kept for older graph files.
- **Membership deduplication**: For same (person, band) pair, if ANY relationship is not ended → stored as member_of (not former). Prevents Dave Grohl showing as "former member" of Foo Fighters.
- **Explore only shows artists**: Album nodes (only in old graph files) filtered from search results and neighbor expansion. Directed edges (opened_for, collaborated_with, produced_for) are drawn source → target whichever end was expanded.
- **Artist dropdown: database first, MusicBrainz as fallback only**: ~1,500 names in the graph belong to more than one artist (four "Fuzz"es), so suggestions carry a MusicBrainz-style parenthetical from the database's `disambiguation` and `area` (both pipelines now write them; Postgres already has `disambiguation`). Suggestions come from the local graph, else Postgres via `graph-neighbors`' `?q=` search mode (which never logs misses; it shares the function with the `log=0` lookups rather than adding a second one); MusicBrainz is asked only when the database has no match or is unreachable. Only graph artists are suggested once the graph has loaded and matches, so every pick can be expanded. Genre is only shown for MusicBrainz fallback results (tags aren't in the main dump).
- **Concert recommendations (Pollstar, on demand)**: Discover fetches upcoming events when asked, through the `pollstar-city` function: our server asks Pollstar and keeps the answer 24 hours in Postgres, shared by every visitor, so a page of a city's concerts costs at most one Pollstar request a day and there's no scrape job to maintain. (Before, every browser asked Pollstar through corsproxy.io, whose shared servers Pollstar saw anyway. That fallback is gone: corsproxy.io now wants an API key, so when the function can't get the data the search fails.) Concerts are ranked by the headline artist's connection score, reusing `similarity.ts` via a shared `graphAccess.ts` adapter. Artists absent from the graph score 0 and rank last (shown, flagged) — hit rate is a known future improvement (more graph artists / backend fallback). Ranking logic (`concerts.ts`) is pure and unit-tested; only the fetch layer touches the network.
- **Tiered graph coverage (Option 4)**: `src/pages/tieredGraphAccess.ts` wraps the core sql.js `GraphAccess` and, for artists NOT in the core graph, falls back through Tier 2 (Postgres `graph-neighbors` edge function) → Tier 3 (MusicBrainz live). (Discogs is a planned Tier 4, deferred.) Because the scorer's `GraphAccess` is synchronous but Tier 2/3 are async, it works in two phases: `prepareArtists(names)` (async prefetch of out-of-core artists → node + 1-hop neighbors, cached 24h, concurrent dupes deduped/shared) then `build()` returns a sync facade (core first, then overlay). Connection and Concerts call `prepareArtists` before scoring, so out-of-core artists (esp. small concert headliners) now resolve instead of scoring 0. Tier 2 returns 1 hop only — reduced multi-hop accuracy for out-of-core artists is an accepted tradeoff. Postgres holds every artist the build reaches, never cut for size (plus the artists of records they worked on), so it covers what the browser graph leaves out when the size budget trims it; MusicBrainz (Tier 3) covers the rest.
- **Collaborations instead of albums**: a producer, vocal, instrument or performer credit on another artist's record becomes one directed edge from the credited artist to the record's (release group's) first credited artist: `produced_for` for producing, `collaborated_with` for singing/playing/performing (Josh Homme → Arctic Monkeys for Humbug). Engineering credits (mix, engineer, recording), credits on an artist's own records, credits between a band and its current or former members (the membership edge already covers them) and "Various Artists" compilations are left out. MusicBrainz's special purpose artists ([unknown], [anonymous], [traditional], [theatre]...; `SPECIAL_PURPOSE_ARTISTS`) are dropped entirely, with all their relationships and credits: they are credited on thousands of records and linked unrelated artists (Mick Jagger → [unknown] → Jack White). Postgres keeps the number of song credits in `relationships.count`; the browser graph has no count column. No album nodes or album table anywhere (it replaced person↔person `collaborator` co-credit pairs, about half as many edges). A song credited to several artists ("Evan Honer & Wyatt Flores") also counts as a `collaborated_with` credit from each of the other artists to the first-credited one, even without a vocal or instrument credit; a song the same artist already has a performing credit on isn't counted twice (parse_shared_credits / parse_shared_songs read `artist_credit_name` and `recording`). A pair known only from a shared song doesn't bring a new artist into the graph (record_artists skips it): those pairs outnumber all other collaborations about two to one, and letting them add artists pushed graph.db.gz to ~103 MB; their edges are kept when both artists are in the graph anyway. Weights (placeholders): `collaborated_with` 0.5, `produced_for` 0.45.
- **Seeds and size budget**: the graph is every artist within 6 hops of the curated seeds and within `CONCERTDB_HOPS` (default 6) of each artist with a concert in banded-data, over band relationships, plus the artists whose records those artists played on or produced (`record_artists`, ~28k: e.g. Zach Bryan, reached only through the musicians on his records; Postgres always had them). The browser download is held under 74 MB (60.5 MB with the record artists, 48 MB without): if `graph.db.gz` comes out over `MAX_GZIP_MB` (74), `process_mb_dump.py` rebuilds it with one hop fewer around banded-data's artists. The limit can be generous because the download never blocks a page (lazy loading, Postgres answers meanwhile). Postgres is never cut, so Tier 2 covers what the browser graph leaves out. `graph_meta` records the hops used and the number of record artists.
- **Game valid moves**: Scrollable list of all valid connections from current node. Sorted by relationship priority (members → former → support). Filter by typing. No revisiting. Undo support.
- **Par scoring**: Par = shortest path node count. Re-rolls if < 3 hops.
- **Seed artists**: 148 recognizable artists (persons + iconic bands) at 6 hops, the game's puzzle endpoints; plus banded-data's artists (see "Seeds and size budget"). Listed once, in `src/game/artists.ts`, by MusicBrainz ID with the name for readability: names are ambiguous (several "Lemmy"s, five "Nirvana"s) or change ("Kanye West" is "Ye" on MusicBrainz), and the build used to pick an arbitrary namesake. The game resolves them by ID too; a seed missing from the dump is reported by the build.
- **Concert ties from banded-data**: `scripts/add_concertdb_edges.py` reads the banded-data ledger (read-only; data flows one way, banded-data never reads the graph) and adds one `opened_for` edge per (opener, headliner) pair: both matched to MusicBrainz, not a festival, not cancelled, billing confidence ≥ 0.4. Every act in these pairs has a concert, so the build's banded-data seeds already put it in the graph; an act missing from an older or trimmed graph is added as a node (name, type, disambiguation; no area). `graphDb.getNeighbors` reports each edge's direction (`outgoing`) so Explore draws opener → headliner; Connection weighs `opened_for` at 0.45 (placeholder, below band ties, above a single album credit) and labels "opened for / headlined". The game counts it as a move like every other link. Postgres (`graph-neighbors`) doesn't have these edges yet.
- **Same-type pairs**: Game always pairs person↔person or group↔group.
- **Vite base (host-aware)**: `vite.config.ts` sets `base` by precedence: explicit `DEPLOY_BASE` env var → Cloudflare build (`WORKERS_CI` from Workers Builds, or `CF_PAGES` from Pages) → `/` → other production builds (the local preview) `/banded/` → dev `/`. Cloudflare serves at the domain root, so the `/banded/` base there causes a blank page (404'd assets) — hence the auto-detection. It also inlines the R2 graph URL on Cloudflare builds (see `__GRAPH_DB_CDN_URL__`), since static-assets-only Workers can't hold env vars.
- **graph.db.gz loader (local-first, CDN fallback)**: `graphDb.ts` tries a same-origin local build first, then falls back to the CDN URL (`VITE_GRAPH_DB_URL` or the build-time `__GRAPH_DB_CDN_URL__`) if the local file is missing/HTML-fallback. Cloudflare never deploys the file, so there the same-origin try gets the app's index.html (one ~0.1 s request; `download.ts` sees `text/html`) and moves on to R2; scenes.json the same way. On Cloudflare the local file is excluded from upload via `public/.assetsignore` (25 MiB asset cap), so it loads from R2.
- **graph.db.gz on R2, not in git** (December 2026): it was committed until then (16 versions, which stay in git's history). **Cloudflare caps static assets at 25 MiB**, below the file size, so the site always loaded it from R2 (`https://cdn.banded.fm/graph.db.gz`, see `docs/CDN_HOSTING.md`); a local build in `public/graph.db.gz` takes precedence in local dev and for the scripts, which download the published one when it's missing (`graph_schema.local_graph`, `npm run fetch-graph`). **GitHub Releases was tried and rejected**: release-asset URLs 302-redirect to `objects.githubusercontent.com` without reliable `Access-Control-Allow-Origin`, so cross-origin `fetch` fails CORS. Use Cloudflare R2 (free egress, controllable CORS policy, serves raw gzip bytes so the magic-number decompression path still works) or jsDelivr.
- **License and ownership**: Rahul Jaisimha owns Banded. The code is under the Functional Source License (FSL-1.1-MIT, `LICENSE.md`): any use but a competing commercial product or service, each version MIT two years after release (versions up to `6603378` were MIT and stay so). Contributors sign `CLA.md` (CLA Assistant, on their first PR): they keep their copyright and give the owner a broad license, including relicensing and commercial use. Third-party data keeps its own terms (MusicBrainz: core CC0, tags and genres CC BY-NC-SA; setlist.fm; Pollstar). The site and `llms.txt` say "source code is public", not "open source" (FSL isn't an OSI license).
- **Mostly client-side**: The site is static (Cloudflare) and graph queries run in the browser. Network calls are limited to Supabase edge functions (venue search, Tier-2 graph lookups, miss reporting), MusicBrainz (Tier-3 fallback) and Pollstar (concerts).
- **No Spotify import**: removed. Since February 2026 Spotify's Development Mode allows at most 5 allow-listed users, and Extended Quota Mode is only for established businesses, so a public Spotify top-artists import isn't possible (the About page's FAQ explains this to users).
- **Game persistence**: the game being played, 24h in localStorage (`banded_current_game`); today's puzzle also in `banded_daily_game`, so other puzzles don't reset it (`src/game/savedGame.ts`).
- **Remembered choices**: the liked artists (`likedArtists`: one list for Connection and Discover, saved on every change, MBIDs kept) and Discover's last searched city (`discover.city`, saved when a search finds it) stay in localStorage in this browser. Unreadable saved data is ignored.
- **Readable without JavaScript**: the app is a client-rendered SPA, so `index.html` carries what a crawler or an agent that fetches the page without running it needs: a description, Open Graph / Twitter tags, a canonical URL, schema.org `WebApplication` JSON-LD, and a plain HTML summary of the site inside `#root` (shown until React replaces it; keep it in step with Home and About). `public/llms.txt` describes each page. Hash routes (`#/graph`) mean search engines see a single URL; per-page indexing would need path routes plus prerendering.
- **Landmarks**: `Layout` wraps every page in the one `<main>` (display: contents), for screen readers and audits.
- **Responsive**: Phone layouts come from one `@media (max-width: 640px)` block in `index.css` that targets class hooks on components (inline styles stay the desktop default). Below 640px: hamburger nav, one-row Explore toolbar, bottom-sheet InfoPanel, 44px tap targets, safe-area insets. Tested at 320px and 390px with no horizontal scroll.

## Running

```bash
npm install
npm run dev
# Access at http://localhost:5173/
```

Loads the published graph from R2 unless there's a local build in `public/graph.db.gz` (`npm run fetch-graph`, or regenerate):

```bash
brew install zstd
python3 scripts/process_mb_dump.py
```

Publish a regenerated graph to R2 (what the site loads):

```bash
npm run add-concerts   # refresh the "opened_for" edges from the banded-data ledger
npm run upload-graph   # upload public/graph.db.gz to R2 (wrangler, --remote)
npm run regen-graph    # rebuild: MusicBrainz + Discogs, banded-data's openers, then refresh the puzzles (no upload)
```

## Testing

```bash
npm test          # run once
npm run test:watch  # watch mode
```

Vitest tests in `src/test/musicbrainz.integration.test.ts` are regression guards for bugs that recurred during development. They use real MusicBrainz API responses captured as fixtures (`src/test/fixtures/`) with `fetch` stubbed — offline, deterministic, fast (~140ms). Covered cases:
- Exact name match vs relevance ranking (Fuzz vs Buzz Fuzz)
- Same-name disambiguation (multiple "Jack White")
- Current vs former member dedup (member current if any relationship not ended)
- Bands dedup (Nirvana appears twice in Dave Grohl's raw relations)
- Supporting musician extraction (Arctic Monkeys → Tom Rowley, Tyler Parkford)

The rate limiter in `mbFetch` is skipped when `process.env.VITEST` is set. To refresh a fixture, re-capture the MusicBrainz API response for the relevant MBID.

`npm run bench` (src/bench, vitest.bench.config.ts; not part of `npm test`: it needs `public/graph.db.gz`) scores the
pairs in `src/bench/pairs.ts` on the real graph and prints a table against `src/bench/baseline.json`, with each
pair's strongest path; `npm run bench:save` makes the run the new baseline. Run it before and after a scoring
change and put the table in the PR; add a pair whenever a score looks wrong.

`src/test/similarity.test.ts` unit-tests the connection score's logic (`src/pages/similarity.ts`) against an in-memory fake graph (no sql.js needed). Covers: relationship-weight ordering (member_of > former_member_of > support_musician > album credits), strongest-path scoring (weights multiplied, 0.9 per extra hop; a long strong path beats a short weak one; the hop limit), band-tied vs album-only ranking, unreachable artists scoring zero, unknown/not-found artists, breakdown sort order, and the overall score (best match plus a diminishing bonus for other good matches; never lowered by adding an artist).

`src/test/artistSuggest.test.ts` covers the artist dropdown: source order (graph labels with no request; Postgres labels by MBID; Postgres while the graph downloads; MusicBrainz only when the database has no match or is down), MusicBrainz field mapping (type, and the disambiguation only), and the label (the disambiguation, or none).

`src/test/tieredGraphAccess.test.ts` covers the tiered fallback (core → Postgres → MusicBrainz), Tier-2 caching, per-session dedupe, and miss recording. `src/test/searchResolution.test.ts` covers Explore's MBID-vs-name search resolution.

`src/test/concerts.test.ts` unit-tests the concert-ranking logic (`src/pages/concerts.ts`) and Pollstar response parsing (`src/api/pollstar.ts`). Covers: headline-artist selection, ranking graph-known artists above unknowns (score 0), tie-break by soonest date, per-artist score memoization, supporting-artist listing, event dedupe, and `parseVenues`/`parseEvents`/`formatPollstarDate` field mapping. All offline (no network).

## Backend (Supabase)

PostgreSQL database on Supabase (free tier, 500MB). Stores the full graph: artists and the links between them.

**Schema** (`supabase/migrations/`):
- `artists` — mbid, name, type, disambiguation, country, area (migration 004), genre_ids (migration 006: ids into `genres`, most voted first), id (migration 012: the artist's number, numbered automatically; `relationships` uses it)
- `genres` — id, name: the MusicBrainz genres artists use (replaced on each seed; ids follow MusicBrainz's sorted genre list)
- `rel_types` — code, name: the relationship types (migration 012; the same codes as the browser graph's `scripts/graph_schema.py`; 6 member_discogs from migration 013, answered as member_of; 7 performs_as and 8 in_collaboration from migration 014)
- `artist_redirects` — old_id, new_id (migration 013): a discogs: artist id -> the MBID MusicBrainz has since given the person; graph-neighbors follows it. Discogs people are `artists` rows with mbid `discogs:<id>`.
- **Access**: row-level security is on for every table (migration 008) with no policy for `anon` / `authenticated`, so the public API key reads and writes nothing. The edge functions use the service role (bypasses RLS); the seed scripts connect as the owner; `concertdb_misses` reads `search_misses` through its own policy.
- `relationships` — source_id, target_id (artist numbers, `artists.id`), rel_type (a `rel_types` code), count; keyed on (source_id, target_id, rel_type), indexed on target_id. Migration 012 changed them from MBIDs and type names as text (about a third of the size). Seeded: band relationships and `collaborated_with` / `produced_for` (count = song credits). Album table and per-album credit rows removed in migration 005; venue rows (`played_at`, `toured_with`), `venues` and `crawl_log` removed in migration 011 with venue-search.
- `search_misses` — query, source, created_at (tracks unknown artist lookups)

**Edge Functions** (`supabase/functions/`):
- `report-miss` — Lightweight POST endpoint for frontend to report artists missing from browser SQLite.
- `graph-neighbors` — Tier-2 graph lookup: artist + 1-hop neighbors from Postgres for artists missing from the browser SQLite, and for every lookup while that graph is still downloading. `log=0` skips the miss log. `?q=` is a search mode for the artist dropdowns (ranked matches with disambiguation and area, no neighbors, never logs).

**User-requested data for banded-data** (`user_requested_data`, migration 009: source, key, data JSONB, version, fetched_at, seq; one row per (source, key)). Data the app fetches from outside sources because a user asked for something, kept so banded-data can store it like its own crawls without spending its own requests; nothing kept is about the user:
- `setlistfm` (key = setlist id): setlists the retired venue-search fetched (removed with migration 011). The rows already kept stay; no new ones come.
- `pollstar` (key = Pollstar venue id; data = { venue, ...Pollstar's events response }) and `pollstar_search` (key = the lowercased venue search; Pollstar's autocomplete response): written by the `pollstar-events` function (Discover's old venue-by-venue search; `pollstar_search` rows are now written by `pollstar-city` too), which fetched Pollstar server-side for Discover's Concerts and serves every visitor from these rows while they're under 24 hours old (a venue is fetched from Pollstar at most once a day, whoever asks). When Pollstar refuses, an older row is served as stale; with nothing cached the function answers 503. The venue's name and city come from the cached search that found it, so nothing a browser sends is stored. (Migration 009's comments still describe the earlier browser-post design, replaced before it shipped.)
- `pollstar_city` (key = "<Pollstar city id>:<page>", or "<city id>:<from>:<to>:<page>" for a date range; Pollstar's response for that page of the city's upcoming events, 100 a page, each event with its full venue): written by the `pollstar-city` function, same 24-hour cache and stale/503 rules. banded-data stores it like its own Pollstar crawl.
`seq` moves forward only when a row is added or its version changes (trigger). banded-data's `user-requested` step (a step of every run, same read-only login as the misses) reads the rows past its last `seq` and hands each to its source's ingest. A new source: an upsert in the edge function that fetches it, plus an ingest in banded-data (rows from sources it has no ingest for are skipped).


**Search miss tracking** (`search_misses`: query, source). banded-data reads new rows every night
(`concertdb misses`, read-only role from migration 007), resolves them to MusicBrainz IDs and crawls those
artists' concerts first, so they join the graph at the next rebuild:
- `dropdown-musicbrainz-pick` — the user picked an artist only MusicBrainz knows (query = its MBID)
- `explore-not-found` — an Explore search found the artist nowhere: not in the loaded graph nor on the server (query = MBID or typed name)
- `explore-not-in-graph` — an Explore search found the artist on the server but not in the loaded browser graph (query = MBID)
- `sqlite-missing` — in Supabase DB but not browser SQLite (reported by the old Discover venue search; no longer sent)
- `venue-search-missing-artist` — resolved via MusicBrainz, added to Supabase (old rows only: venue-search was retired in migration 011)
- `venue-search-not-found` — not found anywhere, likely mistype (old rows only)

**Size**: was ~320MB with albums and per-album credits. 410MB of the plan's 500 in December 2026; migration 012 (artist numbers and type codes in `relationships`, 299MB -> 74MB) took it to 173MB, 175MB after re-seeding (Supabase dashboard → Settings → Usage).

## Deploying

**GitHub Pages**: no longer used. Its deploy workflow was removed and Pages is off for the repo (November 2026); banded.fm on Cloudflare is the only site.

**Frontend (Cloudflare, Workers Builds)**: Build command `npm run build`, deploy `npx wrangler deploy`, output `dist`. No env vars needed — the build auto-detects Cloudflare (`WORKERS_CI`) to set base `/` and inline the R2 graph URL. `public/.assetsignore` keeps the oversized `graph.db.gz` out of the upload (25 MiB cap); the app loads it from R2. R2 bucket needs public access + a CORS policy allowing the site origins. Full setup in `docs/CDN_HOSTING.md`.

**PR previews**: Cloudflare builds every PR branch with `npx wrangler preview` (needs the `previews` block in `wrangler.jsonc`). The `cloudflare-workers-and-pages` bot comments on the PR with the preview URL and build status.

**Edge Functions** (full list in `supabase/README.md`):
```bash
supabase functions deploy report-miss --no-verify-jwt --project-ref lwqkjtzqjgacgvfjiyxg
supabase functions deploy graph-neighbors --no-verify-jwt --project-ref lwqkjtzqjgacgvfjiyxg
supabase functions deploy pollstar-city --no-verify-jwt --project-ref lwqkjtzqjgacgvfjiyxg
```
Run `migrations/004_artist_search.sql` for fast dropdown search (`graph-neighbors` `?q=` works without it, just slower and with no `area`), and re-run `seed_supabase.py` to fill `area`. Run `migrations/005_collaborations.sql`, then `VACUUM FULL relationships;` on its own, before re-seeding with the collaborations model.

## What's missing / next steps

- **On-demand MusicBrainz refresh**: Edge function that checks if an artist's relationships are stale (e.g. >30 days) when queried, and fetches latest data from MusicBrainz API to update Supabase. For band memberships and collaborations. Handles new records/collaborations appearing over time.
- **Weight collaborations by count**: Postgres has the song-credit count per collaboration; the browser graph doesn't yet (it would cost download size).
- **Genre/decade graph splits**: Separate smaller files per genre for faster downloads and focused game experiences.
- **FTS5 search**: Full-text search for fuzzy name matching ("The Arctic Monkeys" → "Arctic Monkeys"). Include artist aliases.
- **Daily puzzle mode**: Same game for all users each day (date-seeded), shareable results, leaderboard.
- **Game difficulty levels**: Easy (short paths, famous artists only), Hard (longer paths, obscure connections).
- **Expand node on click**: Direct expansion from graph without search bar.
- **Scene detection**: Graph algorithms to identify communities/scenes automatically.
- **Travel mode**: Input a city, show relevant venues/scenes filtered by taste (requires venue data).
- **Upcoming shows / Concert Finder (IMPLEMENTED via Pollstar)**: Discover → Concerts toggle recommends upcoming concerts at a city's top venues, ranked by the artists' connection scores. Data-source investigation history:
  - **Setlist.fm API** — only has *past* setlists, no upcoming shows. Website has upcoming shows on venue pages (`upcomingSetlistsList`) and they scrape cleanly, but listings are sparse.
  - **Songkick** — has more complete upcoming show data, but the website blocks scraping (HTTP 406, aggressive bot protection) and the official API requires a paid commercial partnership (no free/hobbyist tier).
  - **JamBase** — excellent fit (MBID-keyed via `/v3/artists/id/musicbrainz:{mbid}`, aggregates 25+ ticketing sources, structured data), but only a 14-day free trial then paid.
  - **Ticketmaster Discovery API** — free, but only lists LiveNation/Ticketmaster events (limited coverage).
  - **Songkick API** with MBID support (`/artists/mbid:{mbid}/calendar`) would be ideal but is paid-only.
  - **Pollstar (IMPLEMENTED)** — Pollstar's website backs onto public JSON endpoints that return genuine *upcoming* events with artist names, dates, and ticket links (the app doesn't show ticket links: lots of duplicates and VIP packages, and possibly against Pollstar's terms): autocomplete (`autocomplete.pollstar.com/global/All/100/{q}`, filter EntityType=Venue) and events (`www.pollstar.com/api/companies/{venueId}/events?fromDate=...`). `fromDate` must be today-or-later (past dates are subscription-gated). This powers the Discover → Concerts toggle: top venues → Pollstar events → ranked by the headline artist's connection score. Fetched server-side by the pollstar-city function, 24h shared cache (the browser never calls Pollstar). Artists not in the graph score 0 and rank last. See `src/api/pollstar.ts` + `src/pages/concerts.ts`.
  - **Original decision (superseded)**: Parked pending a free MBID-compatible source; Pollstar's public endpoints filled that gap.
  - **Future hit-rate improvements**: more artists in the SQLite graph, a backend fallback lookup when an artist isn't in the graph, or MBID resolution via MusicBrainz to enrich matching.
- **Setlist.fm integration**: Venue data, touring-together inference via shared date+venue.
- **PostgreSQL backend (future)**: For complex graph queries, venue recommendations, multi-user leaderboards.
