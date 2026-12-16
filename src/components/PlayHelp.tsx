import { SheetDialog } from "./SheetDialog";
import { AWAY_COLOURS } from "../game/distance";

/** The distance colours, as on the path and the hinted list, with their squares in a shared result. */
const COLOURS: [string, string, string][] = [
  [AWAY_COLOURS[0]!, "The end", "✅"],
  [AWAY_COLOURS[1]!, "1 away", "🟨"],
  [AWAY_COLOURS[2]!, "2 away", "🟧"],
  [AWAY_COLOURS[3]!, "3 or more away", "🟥"],
];

/** Play's "How to play": picking a step and the list's order, the distance colours, the hint, custom games. */
export function PlayHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <SheetDialog open={open} onClose={onClose} title="How to play" id="play-help-title">
      <p style={styles.lead}>
        Get from the start artist to the end in as few steps as you can.
      </p>

      <section style={styles.section}>
        <h3 className="eyebrow" style={styles.heading}>Picking an artist</h3>
        <p style={styles.text}>
          The list shows everyone connected to the starting artist. Select one to see their connections.
          Tap <span style={styles.undoBtn}>Undo</span> to go back to the previous artist.
        </p>
        <p style={styles.text}>Connections are ordered by their type of connection, alphabetically.</p>
      </section>

      <section style={styles.section}>
        <h3 className="eyebrow" style={styles.heading}>Colours</h3>
        <p style={styles.text}>Each connection shows you how far you are from the end artist.</p>
        <ul style={styles.colours}>
          {COLOURS.map(([colour, label, square]) => (
            <li key={label} style={styles.colourItem}>
              <span style={{ ...styles.chip, borderColor: colour, color: colour }}>{label}</span>
              <span aria-hidden="true">{square}</span>
            </li>
          ))}
        </ul>
        <p style={styles.text}>In a shared result, ❓ marks a step picked after a hint and ❌ a game given up.</p>
      </section>

      <section style={styles.section}>
        <h3 className="eyebrow" style={styles.heading}>Hint</h3>
        <p style={styles.text}>
          <span style={styles.hintBtn}>Hint</span> shows you how far every connection is from the end artist,
          so you can see which steps get you closer.
        </p>
        <p style={styles.text}>Stuck? Give up and reveal shows Banded's path.</p>
      </section>

      <section style={styles.section}>
        <h3 className="eyebrow" style={styles.heading}>Custom Game</h3>
        <p style={styles.text}>
          Attempt and share your own puzzles by creating a Custom Game with start and end artists of your
          choice. Banded will stop you if there is no connection between the artists.
        </p>
      </section>
    </SheetDialog>
  );
}

const styles: Record<string, React.CSSProperties> = {
  lead: { fontSize: "18px", fontWeight: 400, lineHeight: 1.4 },
  section: { display: "flex", flexDirection: "column", gap: "8px", paddingTop: "14px", borderTop: "2px solid #2E0A14" },
  heading: { margin: 0, color: "#7A1631" },
  text: { fontSize: "16px", fontWeight: 400, lineHeight: 1.45 },
  colours: { listStyle: "none", padding: 0, margin: "2px 0", display: "flex", flexWrap: "wrap", gap: "10px 16px" },
  colourItem: { display: "flex", alignItems: "center", gap: "8px" },
  // Undo and Hint as they look on the page (PlayPage's undoBtn and hintBtn), smaller, in the line of text
  undoBtn: { display: "inline-flex", alignItems: "center", height: "28px", padding: "0 10px", margin: "0 2px", border: "2px solid #2E0A14", color: "#2E0A14", fontSize: "14px", fontWeight: 500, verticalAlign: "middle" },
  hintBtn: { display: "inline-flex", alignItems: "center", height: "28px", padding: "0 10px", marginRight: "2px", border: "2px solid #1F7A74", color: "#1F7A74", fontSize: "14px", fontWeight: 500, verticalAlign: "middle" },
  chip: { display: "inline-flex", alignItems: "center", height: "32px", padding: "0 12px", border: "2px solid", fontSize: "14px", whiteSpace: "nowrap" },
};
