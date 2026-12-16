/**
 * A bottom sheet's close button on phones: a square above the sheet's top right corner, outside its scrolling
 * content (.sheet-scroll), so it's there however far the sheet is scrolled. Hidden on wide screens, where the panel
 * keeps its own close button (.sheet-x-inline, hidden on phones). index.css: "Bottom sheets' close button".
 */
export function SheetClose({ onClose, label = "Close" }: { onClose: () => void; label?: string }) {
  return (
    <button type="button" className="sheet-x" onClick={onClose} aria-label={label} title={label}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M2 2l12 12M14 2L2 14" stroke="currentColor" strokeWidth="2.5" />
      </svg>
    </button>
  );
}
