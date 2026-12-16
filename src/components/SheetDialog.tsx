import { useEffect, useRef } from "react";
import { SHEET_CLOSE_MS } from "./useLingering";
import { SheetClose } from "./SheetClose";

interface Props {
  open: boolean;
  onClose: () => void;
  /** The heading, large in maroon; also the dialog's name. */
  title: string;
  /** For the heading's id (aria-labelledby). */
  id: string;
  /** Element the dialog's contents can reach (a text box for copying needs to be inside a modal dialog). */
  dialogRef?: React.RefObject<HTMLDialogElement>;
  /** The card's width on wide screens (default 600px). */
  width?: number;
  children: React.ReactNode;
}

/**
 * A modal card with a × in the corner (Play's share and help dialogs): a paper card with a hard shadow on wide
 * screens, a bottom sheet on phones (index.css .sheet-dialog) that rises in and slides away. Escape, × and a click
 * on the backdrop close it.
 */
export function SheetDialog({ open, onClose, title, id, dialogRef, width = 600, children }: Props) {
  const ownRef = useRef<HTMLDialogElement>(null);
  const ref = dialogRef ?? ownRef;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) { d.classList.remove("sheet-closing"); d.showModal?.(); }
    if (!open && d.open) {
      // Phones: it's a bottom sheet, which slides away before it closes
      const slide = window.matchMedia("(max-width: 640px)").matches && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!slide) { d.close(); return; }
      d.classList.add("sheet-closing");
      const t = setTimeout(() => { d.close(); d.classList.remove("sheet-closing"); }, SHEET_CLOSE_MS);
      return () => clearTimeout(t);
    }
  }, [open, ref]);

  return (
    <dialog
      ref={ref}
      className="sheet-dialog"
      aria-labelledby={id}
      onClose={onClose}
      // A click on the backdrop lands on the dialog element itself
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ ...styles.dialog, width: `min(${width}px, calc(100vw - 2rem))` }}
    >
      {/* The × outside the scrolling body, so it stays put: the card's top right on wide screens, above the sheet
          on phones (index.css .sheet-dialog) */}
      <button type="button" className="sheet-dialog-x sheet-x-inline" onClick={onClose} style={styles.close} aria-label="Close" title="Close">×</button>
      <SheetClose onClose={onClose} />
      <div className="sheet-dialog-body" style={styles.body}>
        <h2 id={id} style={styles.title}>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}

const styles: Record<string, React.CSSProperties> = {
  // A paper card on a 2px deep border with a hard shadow; the title large in maroon, flush left
  dialog: { margin: "auto", padding: 0, border: "2px solid #2E0A14", boxShadow: "8px 8px 0 #2E0A14", background: "#F3ECE1", color: "#2E0A14", width: "min(600px, calc(100vw - 2rem))", maxWidth: "none", overflow: "visible" },
  body: { position: "relative", display: "flex", flexDirection: "column", gap: "14px", padding: "28px 32px 32px", textAlign: "left", maxHeight: "calc(100dvh - 3rem)", overflowX: "hidden", overflowY: "auto" },
  close: { position: "absolute", top: "12px", right: "12px", zIndex: 1, width: "44px", height: "44px", border: "none", background: "transparent", color: "#2E0A14", fontSize: "30px", cursor: "pointer" },
  title: { fontSize: "clamp(36px, 7vw, 56px)", fontWeight: 500, lineHeight: 0.95, letterSpacing: "-0.06em", color: "#7A1631", margin: "0 48px 0 0" },
};
