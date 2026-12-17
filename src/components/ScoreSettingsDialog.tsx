import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { SheetDialog } from "./SheetDialog";
import {
  defaultSettings, isDefault, isRanged, MAX_FREE, MIN_FACTOR, MIN_WEIGHT, SCORE_TYPES,
  type DampingSetting, type ScoreSettings, type TypeSetting,
} from "../pages/scoreSettings";

interface Props {
  open: boolean;
  onClose: () => void;
  settings: ScoreSettings;
  onChange: (settings: ScoreSettings) => void;
  /** What happens when it closes, e.g. "Closing this rescores the artist with your changes." */
  note: string;
}

/**
 * The scoring settings (Connection score and Upcoming): per relationship type a checkbox to use it or not and its
 * weight (a range for the types that repeat); then the damping of longer paths (the factor, and how many steps are
 * free of it), each with a checkbox too. A card on wide screens, a bottom sheet on phones.
 *
 * Each row is a grid (index.css .score-setting): the label, the slider and the number box(es) in a line on wide
 * screens; on phones the label and the box(es) on top, the slider across the whole width under them.
 */
export function ScoreSettingsDialog({ open, onClose, settings, onChange, note }: Props) {
  const defaults = defaultSettings();
  const onCount = SCORE_TYPES.filter((t) => settings.types[t.type]!.on).length;
  const setType = (type: string, change: Partial<TypeSetting>) =>
    onChange({ ...settings, types: { ...settings.types, [type]: { ...settings.types[type]!, ...change } } });
  const setDamping = (change: Partial<DampingSetting>) => onChange({ ...settings, damping: { ...settings.damping, ...change } });
  const d = settings.damping;
  const freeOn = d.on && d.freeOn;

  return (
    <SheetDialog open={open} onClose={onClose} title="Scoring" id="score-settings-title" width={680}>
      <p style={styles.lead}>
        Each type of connection is weighted differently. The connection score multiplies the weights of the strongest
        path of connections.
      </p>
      <ul style={styles.list}>
        {SCORE_TYPES.map((t) => {
          const s = settings.types[t.type]!;
          // The last type on can't be turned off: with none, nothing would score
          const last = s.on && onCount === 1;
          const preset = defaults.types[t.type]!;
          return (
            <Row key={t.type} label={t.label} what={t.what} on={s.on} locked={last}
              lockedTitle="At least one kind of connection is needed" onToggle={(on) => setType(t.type, { on })}>
              {isRanged(t.type)
                ? <RangeSlider label={t.label} lo={s.on ? s.weight : 0} hi={s.on ? s.max! : 0} presetLo={preset.weight}
                    presetHi={preset.max!} ends={t.ends!} disabled={!s.on} onChange={(weight, max) => setType(t.type, { weight, max })} />
                : <NumberSlider label={`${t.label} weight`} value={s.on ? s.weight : 0} preset={preset.weight}
                    min={0} lowest={MIN_WEIGHT} max={1} step={0.01} decimals={2} disabled={!s.on}
                    onChange={(weight) => setType(t.type, { weight })} />}
            </Row>
          );
        })}
      </ul>

      <h3 className="eyebrow" style={styles.heading}>Damping</h3>
      <p style={styles.text2}>Longer connection paths count for less: each step multiplies the path's score by the damping factor.</p>
      <ul style={styles.list}>
        <Row label="Damping factor" what={d.on ? "each step, × this" : "off: longer paths count in full"} on={d.on}
          onToggle={(on) => setDamping(on ? { on } : { on, freeOn: false })}>
          <NumberSlider label="Damping factor" value={d.on ? d.factor : 1} preset={defaults.damping.factor}
            min={MIN_FACTOR} max={1} step={0.01} decimals={2} disabled={!d.on} onChange={(factor) => setDamping({ factor })} />
        </Row>
        <Row label="Free steps" on={freeOn} locked={!d.on} lockedTitle="Turn damping on first"
          what={!freeOn || d.free === 0 ? "every step is damped" : d.free === 1 ? "the first step isn't damped" : `the first ${d.free} steps aren't damped`}
          onToggle={(on) => setDamping({ freeOn: on })}>
          <NumberSlider label="Free steps" value={freeOn ? d.free : 0} preset={defaults.damping.free}
            min={0} max={MAX_FREE} step={1} decimals={0} disabled={!freeOn} onChange={(free) => setDamping({ free })} />
        </Row>
      </ul>

      <div style={styles.foot}>
        <p style={styles.note}>{note}</p>
        <button type="button" onClick={() => onChange(defaultSettings())} disabled={isDefault(settings)}
          style={{ ...styles.reset, ...(isDefault(settings) ? styles.resetOff : {}) }}>
          Reset to defaults
        </button>
      </div>
    </SheetDialog>
  );
}

interface RowProps {
  label: string;
  what: string;
  on: boolean;
  /** The checkbox can't be changed (the last type on; free steps while damping is off). */
  locked?: boolean;
  lockedTitle?: string;
  onToggle: (on: boolean) => void;
  /** The slider and its box(es): a NumberSlider or RangeSlider, whose parts go in the row's grid cells. */
  children: React.ReactNode;
}

/** A setting: a checkbox, its name and what it is; then (from `children`) its slider and number box(es). Off: greyed, all but the checkbox. */
function Row({ label, what, on, locked, lockedTitle, onToggle, children }: RowProps) {
  return (
    // Off: the row greyed but its checkbox (index.css), unless that can't be ticked either (free steps, damping off)
    <li className={`score-setting${on ? "" : " score-setting-off"}${!on && locked ? " score-setting-locked" : ""}`} style={styles.row}>
      <label className="score-setting-label" style={styles.check}>
        <input type="checkbox" checked={on} disabled={locked} onChange={(e) => onToggle(e.target.checked)}
          style={styles.box} title={locked ? lockedTitle : undefined} />
        <span style={styles.text}>
          <span style={styles.label}>{label}</span>
          <span style={styles.what}>{what}</span>
        </span>
      </label>
      {children}
    </li>
  );
}

/** Where a value sits along a track: the thumb's centre (18px thumb). */
const along = (n: number, min: number, max: number) => `calc(9px + ${(n - min) / (max - min)} * (100% - 18px))`;

interface BoxProps {
  label: string;
  value: number;
  /** Lowest and highest it can be set to; typed values are rounded to `step`. */
  lowest: number;
  highest: number;
  step: number;
  decimals: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

/** A number typed in: rounded to `step` and kept in range when the box is left or Enter is pressed. */
function NumberBox({ label, value, lowest, highest, step, decimals, disabled, onChange }: BoxProps) {
  const fmt = (n: number) => n.toFixed(decimals);
  const [text, setText] = useState(fmt(value));
  useEffect(() => setText(fmt(value)), [value, decimals]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => {
    const n = Number(text.replace(",", "."));
    if (text.trim() === "" || !Number.isFinite(n)) { setText(fmt(value)); return; }
    const v = Number(Math.min(highest, Math.max(lowest, Math.round(n / step) * step)).toFixed(decimals));
    setText(fmt(v));
    if (v !== value) onChange(v);
  };
  return (
    <input
      type="text"
      inputMode={decimals ? "decimal" : "numeric"}
      value={text}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }}
      aria-label={`${label} (${fmt(lowest)} to ${fmt(highest)})`}
      className="score-value"
      style={styles.value}
    />
  );
}

interface SliderProps {
  label: string;
  value: number;
  /** The default, marked on the track with a short line. */
  preset: number;
  /** The track's range */
  min: number;
  max: number;
  /** The lowest value that can be set (min unless higher). */
  lowest?: number;
  step: number;
  decimals: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

/** A number: a slider with a short line where the default is, and a text box for typing it. */
function NumberSlider({ label, value, preset, min, max, lowest = min, step, decimals, disabled, onChange }: SliderProps) {
  const fit = (n: number) => Number(Math.min(max, Math.max(lowest, Math.round(n / step) * step)).toFixed(decimals));
  return (
    <>
      <div className="score-setting-slider" style={styles.track}>
        <span style={{ ...styles.bar, ["--lo" as string]: "0px", ["--hi" as string]: along(value, min, max) }}
          className="score-bar" aria-hidden="true" />
        <span className="score-default" style={{ ...styles.mark, left: `calc(${along(preset, min, max)} - 1px)` }} aria-hidden="true" />
        <input type="range" min={min} max={max} step={step} value={value} disabled={disabled}
          onChange={(e) => onChange(fit(Number(e.target.value)))}
          aria-label={label} aria-valuetext={`${value.toFixed(decimals)}, default ${preset.toFixed(decimals)}`}
          className="score-slider" style={styles.input} />
      </div>
      <div className="score-setting-boxes" style={styles.boxes}>
        <NumberBox label={label} value={value} lowest={lowest} highest={max} step={step} decimals={decimals} disabled={disabled} onChange={onChange} />
      </div>
    </>
  );
}

interface RangeProps {
  label: string;
  /** The bottom (once) and top (repeated) of the range, 0..1. */
  lo: number;
  hi: number;
  presetLo: number;
  presetHi: number;
  /** What the two ends mean, each under its thumb ("Once", "Often"). */
  ends: [string, string];
  disabled?: boolean;
  onChange: (lo: number, hi: number) => void;
}

/**
 * A weight range: one track with two thumbs (the bottom can't pass the top), a short line at each default, what
 * each end means under its thumb (pushed apart rather than overlapping), and a text box for each end.
 */
function RangeSlider({ label, lo, hi, presetLo, presetHi, ends, disabled, onChange }: RangeProps) {
  const fit = (n: number) => Number(Math.min(1, Math.max(MIN_WEIGHT, Math.round(n * 100) / 100)).toFixed(2));
  // Two thumbs on one spot: the bottom one on top when they're at the top end, so it can still be moved down
  const loOnTop = lo > 0.5;
  // Thumbs overlapping (closer than a thumb's width): an overlay over both takes the drag, and the first move
  // decides which thumb it is: right the top, left the bottom (else only the thumb on top could move)
  const track = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const overlap = width > 0 && (hi - lo) * (width - 18) < 18;
  const drag = useRef<{ x: number; side: "lo" | "hi" | null } | null>(null);
  // While a drag it started is on, the overlay stays (across the whole track), even once the thumbs have parted:
  // unmounting it would drop the drag half way
  const [dragging, setDragging] = useState(false);
  const valueAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return fit((clientX - r.left - 9) / (r.width - 18));
  };
  const onDown = (e: React.PointerEvent) => {
    if (disabled) return;
    e.preventDefault();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not a live pointer */ }
    drag.current = { x: e.clientX, side: null };
    setDragging(true);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (!d.side) {
      if (Math.abs(e.clientX - d.x) < 3) return;
      d.side = e.clientX > d.x ? "hi" : "lo";
    }
    const v = valueAt(e.clientX);
    if (d.side === "hi") onChange(lo, Math.max(v, lo));
    else onChange(Math.min(v, hi), hi);
  };
  const onUp = () => { drag.current = null; setDragging(false); };
  return (
    <>
      <div className="score-setting-slider">
        <div ref={track} className="score-range" style={styles.track}>
          {/* The track itself, filled between the thumbs: under both inputs (theirs are transparent) */}
          <span className="score-bar" style={{ ...styles.bar, ["--lo" as string]: along(lo, 0, 1), ["--hi" as string]: along(hi, 0, 1) }} aria-hidden="true" />
          {[presetLo, presetHi].map((p, i) => (
            <span key={i} className="score-default" style={{ ...styles.mark, left: `calc(${along(p, 0, 1)} - 1px)` }} aria-hidden="true" />
          ))}
          <input type="range" min={0} max={1} step={0.01} value={lo} disabled={disabled}
            onChange={(e) => onChange(Math.min(fit(Number(e.target.value)), hi), hi)}
            aria-label={`${label}: ${ends[0].toLowerCase()}`} aria-valuetext={`${lo.toFixed(2)}, default ${presetLo.toFixed(2)}`}
            className="score-slider" style={{ ...styles.rangeInput, zIndex: loOnTop ? 2 : 1 }} />
          <input type="range" min={0} max={1} step={0.01} value={hi} disabled={disabled}
            onChange={(e) => onChange(lo, Math.max(fit(Number(e.target.value)), lo))}
            aria-label={`${label}: ${ends[1].toLowerCase()}`} aria-valuetext={`${hi.toFixed(2)}, default ${presetHi.toFixed(2)}`}
            className="score-slider" style={{ ...styles.rangeInput, zIndex: loOnTop ? 1 : 2 }} />
          {(overlap || dragging) && !disabled && (
            <span className="score-range-grab" aria-hidden="true"
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
              onLostPointerCapture={onUp}
              style={{ ...styles.grab, ...(dragging
                ? { left: 0, width: "100%" }
                : { left: `calc(${along(lo, 0, 1)} - 9px)`, width: `${(hi - lo) * (width - 18) + 18}px` }) }} />
          )}
        </div>
        <EndLabels ends={ends} lo={lo} hi={hi} />
      </div>
      <div className="score-setting-boxes" style={styles.boxes}>
        <NumberBox label={`${label}: ${ends[0].toLowerCase()}`} value={lo} lowest={MIN_WEIGHT} highest={hi || 1} step={0.01} decimals={2}
          disabled={disabled} onChange={(v) => onChange(v, hi)} />
        <span aria-hidden="true" style={styles.dash}>–</span>
        <NumberBox label={`${label}: ${ends[1].toLowerCase()}`} value={hi} lowest={lo || MIN_WEIGHT} highest={1} step={0.01} decimals={2}
          disabled={disabled} onChange={(v) => onChange(lo, v)} />
      </div>
    </>
  );
}

/** Space kept between the two end labels. */
const LABEL_GAP = 8;

/**
 * Where two labels go under a range's thumbs: each centred on its thumb (`at`, px along the track of width `width`),
 * kept inside the track, and pushed apart about their midpoint when they'd be closer than LABEL_GAP.
 */
export function placeEndLabels(at: [number, number], sizes: [number, number], width: number): [number, number] {
  const fit = (x: number, w: number) => Math.min(Math.max(0, x), Math.max(0, width - w));
  let a = fit(at[0] - sizes[0] / 2, sizes[0]);
  let b = fit(at[1] - sizes[1] / 2, sizes[1]);
  const overlap = a + sizes[0] + LABEL_GAP - b;
  if (overlap > 0) {
    a = fit(a - overlap / 2, sizes[0]);
    b = Math.max(b, a + sizes[0] + LABEL_GAP);
    // Pushed off the right end: the right label stays in, the left one moves over
    if (b + sizes[1] > width) {
      b = Math.max(0, width - sizes[1]);
      a = Math.max(0, b - LABEL_GAP - sizes[0]);
    }
  }
  return [a, b];
}

/** The two end labels, each under its thumb (placeEndLabels), measured after each render. */
function EndLabels({ ends, lo, hi }: { ends: [string, string]; lo: number; hi: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState<[number, number] | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !width) return;
    const [a, b] = [...el.children].map((c) => (c as HTMLElement).offsetWidth) as [number, number];
    // A thumb's centre: 9px in, across the track less the thumb's 18px
    const at = (v: number) => 9 + v * (width - 18);
    setLeft(placeEndLabels([at(lo), at(hi)], [a, b], width));
  }, [lo, hi, width, ends]);
  return (
    <div ref={box} style={styles.ends} aria-hidden="true">
      {ends.map((e, i) => (
        <span key={i} style={{ ...styles.end, left: left ? `${left[i]}px` : i === 0 ? 0 : undefined, right: !left && i === 1 ? 0 : undefined }}>{e}</span>
      ))}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  lead: { fontSize: "16px", fontWeight: 400, lineHeight: 1.45 },
  heading: { margin: "10px 0 0", color: "#7A1631" },
  text2: { fontSize: "15px", fontWeight: 400, lineHeight: 1.45 },
  list: { listStyle: "none", padding: 0, margin: 0, borderTop: "2px solid #2E0A14" },
  row: { padding: "12px 0", borderBottom: "1px solid #D8CBBB" },
  check: { display: "flex", alignItems: "center", gap: "12px", minHeight: "44px", minWidth: 0, cursor: "pointer" },
  box: { flex: "none", width: "20px", height: "20px", margin: 0 },
  text: { display: "flex", flexDirection: "column", gap: "2px", minWidth: 0 },
  label: { fontSize: "17px", fontWeight: 500 },
  what: { fontSize: "13px", fontWeight: 400, color: "#6B4A50" },
  track: { position: "relative", height: "44px", minWidth: 0 },
  // The track: 4px, filled from --lo to --hi (index.css .score-bar)
  bar: { position: "absolute", left: 0, right: 0, top: "50%", height: "4px", marginTop: "-2px" },
  // The default: a short deep line across the track, under the thumb
  mark: { position: "absolute", top: "50%", width: "2px", height: "16px", marginTop: "-8px", background: "#2E0A14", pointerEvents: "none" },
  input: { position: "absolute", left: 0, top: 0, width: "100%", height: "44px", margin: 0 },
  // The two thumbs' inputs, one over the other (index.css: only their thumbs take the pointer)
  // Over two overlapping thumbs: takes the drag, then hands it to the thumb the first move points to
  grab: { position: "absolute", top: 0, height: "44px", zIndex: 3, cursor: "ew-resize", touchAction: "none" },
  rangeInput: { position: "absolute", left: 0, top: 0, width: "100%", height: "44px", margin: 0 },
  ends: { position: "relative", height: "16px", marginTop: "-8px", fontSize: "12px", fontWeight: 400, color: "#6B4A50" },
  end: { position: "absolute", top: 0, whiteSpace: "nowrap", lineHeight: "16px" },
  boxes: { display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "6px" },
  dash: { color: "#6B4A50" },
  value: { width: "48px", height: "40px", padding: 0, textAlign: "right", fontSize: "16px", fontVariantNumeric: "tabular-nums" },
  foot: { display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" },
  note: { flex: "1 1 200px", fontSize: "14px", fontWeight: 400, color: "#6B4A50" },
  resetOff: { opacity: 0.4, cursor: "default" },
  reset: { height: "44px", padding: "0 18px", border: "2px solid #2E0A14", background: "transparent", color: "#2E0A14", fontSize: "15px", fontWeight: 500, cursor: "pointer" },
};
