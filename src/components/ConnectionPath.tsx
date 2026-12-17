/**
 * How a pair of artists connects, as the Connection and Discover panels show it:
 * the strongest path hop by hop (with each hop's weight and why), and the
 * product that makes its score. Both panels use Explore's .info-panel look.
 */
import { DEFAULT_DAMPING, type PairScore, type PathStep } from "../pages/similarity";
import { relationSentence } from "../graph/relationships";

export function scoreColor(score: number): string {
  if (score >= 70) return "#1F7A74";
  if (score >= 40) return "#B87A0A";
  if (score >= 15) return "#D4561A";
  return "#6B4A50";
}

/** "1.00 × 0.80 × 0.80 × 0.9 = 0.58 → 58": how the strongest path's weights make the score. */
export function scoreFormula(pair: PairScore, minStrength: number): string {
  const path = pair.path;
  if (path == null) return "0";
  if (path.length === 0) return "Same artist: 100.";
  const { free, factor } = pair.damping ?? DEFAULT_DAMPING;
  const extra = Math.max(0, path.length - free);
  const damping = extra === 0 || factor === 1 ? "" : ` × ${factor}${extra === 1 ? "" : superscript(extra)}`;
  const weights = path.map((s) => s.weight.toFixed(2)).join(" × ");
  const strength = pair.strength ?? 0;
  // Two decimals would read 0.00 for the weakest paths
  const shown = strength < 0.01 ? strength.toFixed(3) : strength.toFixed(2);
  const floor = pair.score === 0 ? ` (under ${minStrength} counts as 0)` : "";
  return `${weights}${damping} = ${shown} → ${pair.score}${floor}`;
}

/** What a busy artist has many of, per ranged type ("Jello Biafra has 50 collaborators"). */
const LINKS_OF: Record<string, string> = { collaborated_with: "collaborators", produced_for: "production credits" };

/**
 * Why a hop counts for what it does. A ranged type (REL_RANGES) shows its range and where the tie sits in it: brought
 * down by a busy artist ("Range 0.30–0.90. Jello Biafra has 50 collaborators, 14 is typical: 0.43"), then raised by
 * repeats ("5 songs: 0.43 → 0.51 (28% of the climb: Jello Biafra is busy)"; "2 shows: 0.90").
 */
export function stepNotes(step: PathStep): string[] {
  const notes: string[] = [];
  const f = (n: number) => n.toFixed(2);
  const unit = step.relType === "opened_for" ? "show" : "song";
  const times = step.count !== undefined ? `${step.count} ${unit}${step.count === 1 ? "" : "s"}` : undefined;
  if (step.range && step.start !== undefined) {
    const [lo, hi] = step.range;
    const range = `Range ${f(lo)}–${f(hi)}`;
    if (step.hub) {
      const links = LINKS_OF[step.relType] ?? "links of this kind";
      notes.push(`${range}. ${step.hub.node.name} has ${step.hub.count} ${links}, ${step.hub.typical} is typical: ${f(step.start)}`);
    } else if (step.relType in LINKS_OF) {
      notes.push(`${range}. Neither artist is unusually busy: ${f(step.start)}`);
    } else {
      notes.push(range);
    }
    if (times) {
      const climbed = step.weight > step.start + 0.005 ? `${times}: ${f(step.start)} → ${f(step.weight)}` : times;
      // A busy artist's regulars climb only typical / links of the way
      const share = step.hub && step.count! > 1 ? ` (${Math.round((100 * step.hub.typical) / step.hub.count)}% of the climb: ${step.hub.node.name} is busy)` : "";
      notes.push(climbed + share);
    }
  } else if (times) {
    notes.push(times);
  }
  return notes;
}

function superscript(n: number): string {
  return String(n).replace(/\d/g, (d) => "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(d)]!);
}

/** The path as a numbered list: one sentence per hop, its weight, and its notes. */
export function PathSteps({ path }: { path: PathStep[] }) {
  return (
    <ol style={pathStyles.list}>
      {path.map((step, i) => (
        <li key={i} style={pathStyles.step}>
          <span style={pathStyles.weightRow}>
            <span>{relationSentence(step.relType, step.from.name, step.to.name, step.fromIsSource)}</span>
            <span style={pathStyles.weightValue}>{step.weight.toFixed(2)}</span>
          </span>
          {stepNotes(step).map((note) => (
            <span key={note} style={pathStyles.note}>{note}</span>
          ))}
        </li>
      ))}
    </ol>
  );
}

const pathStyles: Record<string, React.CSSProperties> = {
  list: { margin: 0, paddingLeft: "1.25rem", display: "flex", flexDirection: "column", gap: "0.35rem", fontSize: "14px", fontWeight: 400, color: "#2E0A14" },
  step: { overflowWrap: "anywhere" },
  note: { display: "block", fontSize: "0.72rem", color: "#6B4A50", marginTop: "0.1rem" },
  weightRow: { display: "flex", justifyContent: "space-between", gap: "0.75rem", fontSize: "0.8rem", color: "#2E0A14" },
  weightValue: { color: "#2E0A14", fontVariantNumeric: "tabular-nums", flexShrink: 0 },
};

/** The side panel (desktop) / bottom sheet (phones): Explore's InfoPanel look. */
export const panelStyles: Record<string, React.CSSProperties> = {
  panel: { width: "320px", maxWidth: "100%", padding: "16px 24px 20px", background: "#F3ECE1", borderTop: "2px solid #2E0A14", overflowY: "auto", display: "flex", flexDirection: "column", gap: "1rem", flexShrink: 0 },
  // In a row on wide screens (Connection, Upcoming): the panel's content beneath the row, no box of its own
  inline: { display: "flex", flexDirection: "column", gap: "1rem", padding: "4px 0 18px" },
  header: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "-0.5rem" },
  badge: { padding: "3px 8px", fontSize: "13px", fontWeight: 500, color: "#F3ECE1" },
  close: { background: "none", border: "none", color: "#2E0A14", fontSize: "1.75rem", cursor: "pointer", lineHeight: 1 },
  title: { fontSize: "36px", fontWeight: 500, lineHeight: 0.95, letterSpacing: "-0.055em", color: "#7A1631", overflowWrap: "anywhere", margin: 0 },
  section: { display: "flex", flexDirection: "column", gap: "0.4rem", borderTop: "1px solid #D8CBBB", paddingTop: "10px" },
  heading: { fontSize: "12px", fontWeight: 500, color: "#2E0A14", textTransform: "uppercase", letterSpacing: "0.1em", margin: 0 },
  muted: { fontSize: "14px", fontWeight: 400, color: "#6B4A50", margin: 0 },
};
