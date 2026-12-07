/**
 * The design's row arrow: a thin maroon chevron pointing right (9 x 16, a 2px stroke with a mitred tip). On the
 * Connection page's breakdown rows (turning to point down while a row is open in place) and the phone home page.
 */
export function Chevron({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg className={className} width="9" height="16" viewBox="0 0 9 16" aria-hidden="true" style={{ flex: "none", ...style }}>
      <polyline points="1,1 8,8 1,15" fill="none" stroke="#7A1631" strokeWidth="2" strokeLinejoin="miter" />
    </svg>
  );
}
