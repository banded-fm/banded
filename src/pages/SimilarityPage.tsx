import { SwissLine } from "../components/SwissLine";
import { SheetClose } from "../components/SheetClose";
import { PHONE, useMediaQuery } from "../components/useMediaQuery";
import { useLingering } from "../components/useLingering";
import { SheetScrim } from "../components/SheetScrim";
import { Fragment, useEffect, useRef, useState } from "react";
import { ScoreSettingsDialog } from "../components/ScoreSettingsDialog";
import { isDefault, loadScoreSettings, saveScoreSettings, settingsDamping, settingsKey, settingsRepeatMax, settingsWeights, type ScoreSettings } from "./scoreSettings";
import { mergePairs, MIN_STRENGTH, resolveArtist, scoreLikedArtists, type PairScore, type SimilarityResult } from "./similarity";
import { panelStyles, PathSteps, scoreColor, scoreFormula } from "../components/ConnectionPath";
import { buildTieredGraphAccess } from "./tieredGraphAccess";
import { ArtistAutocomplete } from "../components/ArtistAutocomplete";
import { Chevron } from "../components/Chevron";
import { addPicked, chipLabel, fromSuggestion, inputArtist, loadLikedArtists, pickedKey, saveLikedArtists, type PickedArtist } from "./pickedArtists";

/**
 * Resolves after the browser has painted what was just rendered. A hidden tab
 * doesn't run animation frames, so it also goes ahead after 100 ms.
 */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      setTimeout(resolve, 0);
    };
    requestAnimationFrame(go);
    setTimeout(go, 100);
  });
}

function scoreLabel(score: number): string {
  if (score >= 70) return "Strong match — same musical world";
  if (score >= 40) return "Related — shares members or close connections";
  if (score >= 15) return "Loosely connected";
  return "Little to no connection found";
}

export function SimilarityPage() {
  const [artistInput, setArtistInput] = useState("");
  // Shared with Discover and remembered in this browser
  const [artists, setArtists] = useState<PickedArtist[]>(loadLikedArtists);
  useEffect(() => saveLikedArtists(artists), [artists]);
  const [target, setTarget] = useState("");
  // The artist picked from the compare dropdown, while its name is still in the input.
  const [targetPick, setTargetPick] = useState<PickedArtist | null>(null);
  const [result, setResult] = useState<SimilarityResult | null>(null);
  // Looking up the compared artist, before any row can be scored
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [openPair, setOpenPair] = useState<PairScore | null>(null);
  // Liked artists not scored yet: listed under the rows that are, each row showing as soon as it's scored
  const [waiting, setWaiting] = useState<PickedArtist[]>([]);
  // Liked artists (node ids) still being searched for their closest connection
  const [searching, setSearching] = useState<Set<string>>(new Set());
  // Each Compute starts a new run; a slower earlier run's second pass is dropped
  const runRef = useRef(0);
  // Once a run's scores are in, the page scrolls down to them (the form is above, often filling a phone's screen)
  const resultsRef = useRef<HTMLDivElement>(null);
  const hasResult = result !== null;
  useEffect(() => {
    if (hasResult) resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [hasResult]);
  // Phones: the pair opens in a bottom sheet (kept a moment after closing, to slide away). Wide screens: its row
  // opens in place, its details growing open beneath it (and shrinking away).
  const isPhone = useMediaQuery(PHONE);
  const [sheetPair, sheetClosing] = useLingering(isPhone ? openPair : null);
  const [rowPair, rowClosing] = useLingering(isPhone ? null : openPair, { phoneOnly: false });
  const pairKey = (p: PairScore) => p.node?.id ?? p.name;
  const isSearching = (p: PairScore) => p.node !== undefined && searching.has(p.node.id);

  // Escape closes the connection panel.
  useEffect(() => {
    if (!openPair) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenPair(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [openPair]);

  const addArtist = (artist: PickedArtist) => {
    if (!artist.name.trim()) return;
    setArtists(addPicked(artists, artist));
    setArtistInput("");
  };

  const handleAddArtist = () => addArtist({ name: artistInput });

  const handleRemoveArtist = (artist: PickedArtist) => {
    setArtists(artists.filter((a) => pickedKey(a) !== pickedKey(artist)));
  };

  // Leaving the page stops a run that's still scoring
  useEffect(() => () => void ++runRef.current, []);

  // The scoring settings (shared with Upcoming). Closing them with a change rescores what's shown.
  const [settings, setSettings] = useState<ScoreSettings>(loadScoreSettings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsAtOpen = useRef("");
  const openSettings = () => { settingsAtOpen.current = settingsKey(settings); setSettingsOpen(true); };
  const changeSettings = (next: ScoreSettings) => { setSettings(next); saveScoreSettings(next); };
  const closeSettings = () => {
    setSettingsOpen(false);
    if (result && settingsKey(settings) !== settingsAtOpen.current) void handleCompare();
  };

  const handleCompare = async () => {
    if (!target.trim() || artists.length === 0) return;
    const run = ++runRef.current;
    const stopped = () => run !== runRef.current;
    const liked = artists;
    setLoading(true);
    setError(null);
    setResult(null);
    setOpenPair(null);
    setWaiting([]);
    setSearching(new Set());

    try {
      const tiered = await buildTieredGraphAccess();
      // The compared artist first (fetched from Postgres or MusicBrainz when the browser graph lacks it)
      const targetArtist = inputArtist(target, targetPick);
      await tiered.prepareArtists([targetArtist]);
      if (stopped()) return;
      const graph = { ...tiered.build(), weights: settingsWeights(settings), repeatMax: settingsRepeatMax(settings), damping: settingsDamping(settings) };
      const targetNode = resolveArtist(graph, targetArtist);
      if (!targetNode) {
        setResult({
          targetName: targetArtist.name,
          targetFound: false,
          overallScore: 0,
          pairs: liked.map((a) => ({ name: a.name, found: false, distance: null, score: 0, path: null })),
        });
        return;
      }
      setResult({ targetName: targetNode.name, target: targetNode, targetFound: true, overallScore: 0, pairs: [] });
      setWaiting(liked);
      setLoading(false);

      // Each liked artist is looked up in the background (the ones the browser graph lacks), scored as soon as
      // it's ready, and shown once the browser has painted the one before. A pair the first pass finds nothing
      // for shows 0 ("Looking for a connection…") until the second pass finds its closest connection.
      const lookups = liked.map((a) => tiered.prepareArtists([a]));
      await scoreLikedArtists(graph, targetNode, liked, {
        ready: (i) => lookups[i]!,
        isStopped: stopped,
        pause: nextPaint,
        onPair: (i, pair, pass) => {
          setResult((prev) => (prev ? mergePairs(prev, [pair]) : prev));
          if (pass === "quick") {
            setWaiting((prev) => prev.filter((a) => pickedKey(a) !== pickedKey(liked[i]!)));
            if (pair.found && pair.node && pair.path == null) setSearching((prev) => new Set(prev).add(pair.node!.id));
          } else {
            setSearching((prev) => {
              const next = new Set(prev);
              next.delete(pair.node!.id);
              return next;
            });
            // Keep an open panel on the same artist, now with its path
            setOpenPair((prev) => (prev?.node && prev.node.id === pair.node?.id ? pair : prev));
          }
        },
      });
    } catch (e) {
      if (!stopped()) setError(e instanceof Error ? e.message : "Unknown error");
    } finally {
      if (!stopped()) {
        setLoading(false);
        setWaiting([]);
      }
    }
  };

  return (
    <div style={styles.page}>
      <ScoreSettingsDialog open={settingsOpen} onClose={closeSettings} settings={settings} onChange={changeSettings}
        note={result ? "Closing this rescores the artist with your changes." : "Used the next time you see a score."} />
      <div className="page-container split" style={styles.container}>
        {/* The title on the left (the line under it); the fields and results in a ruled column on the right */}
        <div className="split-left" style={styles.header}>
          <h1 className="page-title split-title" style={styles.title}>Connection score</h1>
          <p className="split-sub" style={styles.subtitle}>
            See how closely an artist fits a group of artists you like, based on
            shared members and connections in the music graph.
          </p>
          <SwissLine className="split-line" height={150} phoneSegmentWidth={65} bleed="phone" style={{ marginTop: "72px", marginLeft: "-48px", width: "calc(100% + 48px)" }} />
        </div>

        <div className="split-right" style={styles.column}>
        <div style={styles.form}>
          <div style={styles.field}>
            <label className="eyebrow" style={styles.label}>Artists you like</label>
            <div style={styles.inputRow}>
              <ArtistAutocomplete
                value={artistInput}
                onChange={setArtistInput}
                onSelect={(a) => addArtist(fromSuggestion(a))}
                onEnter={handleAddArtist}
                placeholder="Add an artist"
                inputStyle={styles.input}
                wrapperStyle={styles.autocomplete}
                ariaLabel="Add an artist"
              />
              <button
                type="button"
                onClick={handleAddArtist}
                disabled={!artistInput.trim()}
                style={styles.addBtn}
              >
                + Add
              </button>
            </div>
            {artists.length > 0 && (
              <div style={styles.chipList}>
                {artists.map((a) => (
                  <span key={pickedKey(a)} style={styles.chip} title={a.disambiguation}>
                    {chipLabel(a, artists)}
                    <button
                      type="button"
                      onClick={() => handleRemoveArtist(a)}
                      className="chip-remove"
                      style={styles.chipRemove}
                      aria-label={`Remove ${chipLabel(a, artists)}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div style={styles.field}>
            <label className="eyebrow" style={styles.label}>Artist to compare</label>
            <ArtistAutocomplete
              value={target}
              onChange={setTarget}
              onSelect={(a) => {
                setTarget(a.name);
                setTargetPick(fromSuggestion(a));
              }}
              onEnter={handleCompare}
              placeholder="Add an artist"
              inputStyle={styles.input}
              ariaLabel="Artist to compare"
            />
          </div>

          <button
            onClick={handleCompare}
            disabled={loading || waiting.length > 0 || !target.trim() || artists.length === 0}
            style={styles.searchBtn}
          >
            {loading || waiting.length > 0 ? <><span>Scoring…</span><span className="spinner spinner-light" aria-hidden="true" /></> : "See score"}
          </button>
          <button type="button" className="score-settings-link" onClick={openSettings} aria-haspopup="dialog" style={settingsLinkStyle}>
            Scoring settings{isDefault(settings) ? "" : " (changed)"}
          </button>
        </div>

        {error && <p style={styles.error}>{error}</p>}

        {loading && (
          <p className="searching-line" style={styles.searchingLine} role="status">
            <span className="spinner" aria-hidden="true" /> Looking for connections…
          </p>
        )}

        {result && !result.targetFound && (
          <p style={styles.noResults}>
            "{result.targetName}" wasn't found in the graph. Try a different spelling
            or a more well-known project name.
          </p>
        )}

        {result && result.targetFound && (
          <div ref={resultsRef} className="scroll-target" style={styles.results}>
            {result.pairs.length > 0 && <div style={styles.scoreCard}>
              <div style={{ ...styles.scoreNumber, color: scoreColor(result.overallScore) }}>
                {result.overallScore}
                <span style={styles.scoreOutOf}>/100</span>
              </div>
              <div style={styles.scoreMeta}>
                <div style={styles.scoreTarget}>{result.targetName}</div>
                <div style={styles.scoreLabel}>{scoreLabel(result.overallScore)}</div>
              </div>
            </div>}

            <h2 style={styles.resultsTitle}>
              Breakdown
              {(searching.size > 0 || waiting.length > 0) && <span className="spinner" style={styles.titleSpinner} aria-label="Still looking for some connections" />}
            </h2>
            {result.pairs.map((p, i) => {
              // The name over its distance on the left; the score on the right, centred on both lines (as the chevron is)
              const card = (
                <div style={styles.pairHeader}>
                  <div style={styles.pairText}>
                    <span style={{ ...styles.pairName, display: "block" }}>{p.name}</span>
                    {p.found && (
                      <div style={{ ...styles.pairDetail, marginTop: "2px" }}>
                        <div style={styles.pairDistance}>
                          {p.distance === null
                            ? isSearching(p)
                              ? "Looking for a connection…"
                              : "No path found"
                            : p.distance === 0
                              ? "Same artist"
                              : `${p.distance} hop${p.distance === 1 ? "" : "s"} away`}
                        </div>
                      </div>
                    )}
                  </div>
                  {p.found ? (
                    <span style={{ ...styles.pairScore, color: scoreColor(p.score) }}>
                      {p.score}
                    </span>
                  ) : (
                    <span style={styles.pairMissing}>not found</span>
                  )}
                </div>
              );
              const isOpen = !!openPair && pairKey(openPair) === pairKey(p);
              return p.found ? (
                <Fragment key={`${p.name}-${i}`}>
                  <button
                    type="button"
                    className="pair-card"
                    style={{
                      ...styles.pairCard,
                      ...styles.pairButton,
                      ...(i === 0 ? styles.firstRow : {}),
                    }}
                    onClick={() => setOpenPair(isOpen ? null : p)}
                    aria-expanded={isOpen}
                    aria-controls="connection-panel"
                  >
                    {/* The name, distance and score, then the design's chevron: 22px after the score (18px on phones),
                        centred on the whole row */}
                    <span className="pair-body" style={styles.pairBody}>{card}</span>
                    <Chevron className="pair-chevron" style={styles.pairChevron} />
                  </button>
                  {rowPair && pairKey(rowPair) === pairKey(p) && (
                    <div className={`row-expand${rowClosing ? " row-collapsing" : ""}`}>
                      <div className="row-expand-inner">
                        <ConnectionPanel inline pair={rowPair} result={result} searching={isSearching(rowPair)} onClose={() => setOpenPair(null)} />
                      </div>
                    </div>
                  )}
                </Fragment>
              ) : (
                <div key={`${p.name}-${i}`} style={{ ...styles.pairCard, ...(i === 0 ? styles.firstRow : {}) }}>{card}</div>
              );
            })}
            {/* Liked artists still being looked up or scored, in list order: each moves up into place once scored */}
            {waiting.map((a, i) => (
              <div
                key={`waiting-${pickedKey(a)}`}
                className="pair-waiting"
                style={{ ...styles.pairCard, ...(result.pairs.length === 0 && i === 0 ? styles.firstRow : {}) }}
              >
                <div style={styles.pairHeader}>
                  <span style={{ ...styles.pairName, ...styles.waitingName }}>{chipLabel(a, artists)}</span>
                  <span style={styles.pairMissing}>scoring…</span>
                </div>
              </div>
            ))}
          </div>
        )}
        </div>

      </div>
      {result && sheetPair && <SheetScrim closing={sheetClosing} onClose={() => setOpenPair(null)} />}
      {result && sheetPair && (
        <ConnectionPanel pair={sheetPair} result={result} searching={isSearching(sheetPair)} closing={sheetClosing} onClose={() => setOpenPair(null)} />
      )}
    </div>
  );
}

/**
 * How one liked artist relates to the compared artist. Uses Explore's node
 * panel (.info-panel): a sidebar on desktop, a bottom sheet on phones.
 */
function ConnectionPanel({
  pair,
  result,
  searching,
  onClose,
  closing = false,
  inline = false,
}: {
  closing?: boolean;
  /** Wide screens: in its row, beneath it (no close button or title: the row is both) */
  inline?: boolean;
  pair: PairScore;
  result: SimilarityResult;
  searching: boolean;
  onClose: () => void;
}) {
  const path = pair.path;
  const Box = inline ? "div" : "aside";
  return (
    <Box id="connection-panel" className={inline ? undefined : `info-panel has-sheet-x${closing ? " sheet-closing" : ""}`} style={inline ? panelStyles.inline : panelStyles.panel} aria-label="How they connect">
      {!inline && <SheetClose onClose={onClose} label="Close panel" />}
      <div className="sheet-scroll">
      {!inline && <div style={panelStyles.header}>
        <span style={{ ...panelStyles.badge, background: scoreColor(pair.score) }}>{pair.score}/100</span>
        <button onClick={onClose} className="info-close sheet-x-inline" style={panelStyles.close} aria-label="Close panel">
          ×
        </button>
      </div>}
      {!inline && <h2 style={panelStyles.title}>{pair.name} → {result.targetName}</h2>}
      <section style={panelStyles.section}>
        {path == null ? (
          <p style={panelStyles.muted}>{searching ? "Looking for the closest connection…" : "No connection within 6 hops."}</p>
        ) : path.length === 0 ? (
          <p style={panelStyles.muted}>Same artist.</p>
        ) : (
          <PathSteps path={path} />
        )}
      </section>

      <section style={panelStyles.section}>
        <h3 style={panelStyles.heading}>Score</h3>
        <p style={panelStyles.muted}>{scoreFormula(pair, MIN_STRENGTH)}</p>
      </section>
    </div>
    </Box>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: { flex: 1, display: "flex", overflow: "hidden", position: "relative" },
  container: { flex: 1, display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "48px", padding: "38px 48px 48px", overflowY: "auto" },
  header: { flex: "0 1 640px", minWidth: 0 },
  title: { fontSize: "clamp(56px, 8.8vw, 120px)", lineHeight: 0.86, letterSpacing: "-0.065em", color: "#7A1631" },
  subtitle: { color: "#2E0A14", fontSize: "18px", fontWeight: 400, lineHeight: 1.45, marginTop: "28px", maxWidth: "440px" },
  column: { flex: "0 1 512px", minWidth: 0, display: "flex", flexDirection: "column", gap: "28px" },
  form: { display: "flex", flexDirection: "column", gap: "36px", width: "100%", borderTop: "2px solid #2E0A14", paddingTop: "14px" },
  field: { display: "flex", flexDirection: "column", gap: "6px" },
  label: {},
  input: { width: "100%", height: "56px", padding: 0, fontSize: "26px", letterSpacing: "-0.03em" },
  inputRow: { display: "flex", alignItems: "flex-end", gap: "12px" },
  autocomplete: { flex: 1, minWidth: 0 },
  addBtn: { flex: "none", height: "56px", padding: "0 28px", border: "none", background: "#7A1631", color: "#F3ECE1", fontWeight: 500, fontSize: "16px", cursor: "pointer", whiteSpace: "nowrap" },
  chipList: { display: "flex", flexWrap: "wrap", gap: "8px", marginTop: "10px" },
  chip: { display: "flex", alignItems: "center", gap: "6px", height: "36px", padding: "0 6px 0 14px", border: "2px solid #2E0A14", color: "#2E0A14", fontSize: "15px", letterSpacing: "-0.01em" },
  chipRemove: { background: "none", border: "none", color: "#2E0A14", cursor: "pointer", fontSize: "18px", lineHeight: 1, padding: "0 4px" },
  // Its label centred (with the spinner beside it while scoring)
  searchBtn: { height: "60px", display: "flex", alignItems: "center", justifyContent: "center", gap: "12px", padding: "0 24px", border: "none", background: "#7A1631", color: "#F3ECE1", fontWeight: 500, fontSize: "18px", letterSpacing: "-0.01em", cursor: "pointer", textAlign: "center" },
  error: { color: "#7A1631", fontSize: "15px" },
  noResults: { color: "#2E0A14", fontSize: "15px", fontWeight: 400 },
  results: { width: "100%" },
  // The score: large, in its colour, over a 2px rule
  scoreCard: { display: "flex", alignItems: "flex-end", gap: "20px", borderTop: "2px solid #2E0A14", paddingTop: "14px", marginBottom: "28px" },
  scoreNumber: { fontSize: "88px", fontWeight: 500, lineHeight: 0.85, letterSpacing: "-0.06em" },
  scoreOutOf: { fontSize: "20px", fontWeight: 500, color: "#6B4A50", marginLeft: "4px", letterSpacing: 0 },
  scoreMeta: { display: "flex", flexDirection: "column", gap: "4px", paddingBottom: "4px" },
  scoreTarget: { fontSize: "28px", lineHeight: 1, letterSpacing: "-0.04em", color: "#2E0A14" },
  scoreLabel: { fontSize: "14px", fontWeight: 400, color: "#6B4A50" },
  resultsTitle: { fontSize: "12px", fontWeight: 500, letterSpacing: "0.1em", textTransform: "uppercase", color: "#2E0A14", marginBottom: "8px" },
  // A row per liked artist: 1px tint rules, a maroon edge; the open one is marked deep
  // A plain ruled row: no edge colour, nothing marking a row already opened
  // (border: none first: a button's default border showed as a grey line down the left)
  pairCard: { border: "none", borderTop: "1px solid #D8CBBB", padding: "10px 0", background: "transparent" },
  // Rules only between rows: none above the first
  firstRow: { borderTop: "none" },
  searchingLine: { display: "flex", alignItems: "center", gap: "10px", color: "#2E0A14", fontSize: "15px", fontWeight: 400 },
  titleSpinner: { marginLeft: "10px", verticalAlign: "middle", width: "14px", height: "14px" },
  pairButton: { position: "relative", display: "block", width: "100%", textAlign: "left", font: "inherit", color: "inherit", cursor: "pointer", minHeight: "44px", borderRight: "none", borderBottom: "none" },
  pairBody: { display: "block", paddingRight: "31px" },
  pairChevron: { position: "absolute", right: 0, top: "50%", marginTop: "-8px" },
  pairHeader: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" },
  pairText: { minWidth: 0 },
  pairName: { fontWeight: 500, color: "#2E0A14", fontSize: "20px", letterSpacing: "-0.02em" },
  pairScore: { fontSize: "20px", fontWeight: 500 },
  waitingName: { color: "#6B4A50" },
  pairMissing: { fontSize: "12px", letterSpacing: "0.1em", textTransform: "uppercase", color: "#6B4A50" },
  pairDetail: { fontSize: "13px", fontWeight: 400, color: "#6B4A50", display: "flex", flexDirection: "column", gap: "4px" },
  pairDistance: { color: "#6B4A50" },
};

/** The "Scoring settings" link under the main button: close under it (the form's 36px gap taken back, all but 4px; its 44px tap
 * height keeps the text 12px further), and the space below its text taken back too. */
const settingsLinkStyle: React.CSSProperties = { alignSelf: "flex-start", margin: "-32px 0 -12px", minHeight: "44px", padding: 0, border: "none", background: "transparent", color: "#7A1631", fontSize: "15px", fontWeight: 500, textDecoration: "underline", textUnderlineOffset: "3px", cursor: "pointer" };
