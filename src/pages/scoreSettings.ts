/**
 * The scoring settings (Connection score and Upcoming): which relationship types the connection score uses, each
 * one's weight, and how longer paths are damped. Kept in this browser (localStorage `scoreSettings`); both pages
 * share them.
 */
import { DEFAULT_DAMPING, MAX_HOPS, REL_RANGES, REL_WEIGHTS, type Damping, type Weights } from "./similarity";

export interface ScoreType {
  type: string;
  label: string;
  /** What counts as this tie. */
  what: string;
  /** A ranged type (isRanged): its two ends, each under its thumb. */
  ends?: [string, string];
}

/** The relationship types the score can use, strongest by default first. */
export const SCORE_TYPES: ScoreType[] = [
  { type: "member_of", label: "Member", what: "in the band now" },
  { type: "former_member_of", label: "Former member", what: "used to be in the band" },
  { type: "performs_as", label: "Stage name", what: "a person and the name they perform as" },
  { type: "in_collaboration", label: "Collaboration project", what: "part of a named collaboration" },
  { type: "support_musician", label: "Supporting musician", what: "played live or on records with the band" },
  { type: "collaborated_with", label: "Collaborator", what: "sang or played on their records", ends: ["Once", "Often"] },
  { type: "opened_for", label: "Opened for", what: "shared a bill", ends: ["1", "2+"] },
  { type: "produced_for", label: "Producer", what: "produced their records", ends: ["Once", "Often"] },
];

export interface TypeSetting {
  on: boolean;
  /** MIN_WEIGHT..1: the weight of a one-time tie (the bottom of a range). */
  weight: number;
  /**
   * A ranged type (REL_RANGES: collaborating, producing, opening): the top of its range, weight..1. Opening twice or
   * more is this. A collaborator or producer starts here, lower when the busier artist has more such links than
   * typical (down to `weight`), and climbs back with each song.
   */
  max?: number;
}

/** Whether a type has a range (REL_RANGES). */
export const isRanged = (type: string) => type in REL_RANGES;

export interface ScoreSettings {
  types: Record<string, TypeSetting>;
  damping: DampingSetting;
}

/** The damping as set: each part can be turned off (no damping: factor 1; no free steps: 0). */
export interface DampingSetting extends Damping {
  /** Damping on: off is a factor of 1 (and then free steps don't matter, so they're off too). */
  on: boolean;
  /** Free steps on: off is 0 (every step damped). */
  freeOn: boolean;
}

export const MIN_WEIGHT = 0.05;
/** The damping factor's range: 1 is no damping. */
export const MIN_FACTOR = 0.5;
/** Free hops: 0 (every hop damped) to MAX_HOPS (none). */
export const MAX_FREE = MAX_HOPS;

export function defaultSettings(): ScoreSettings {
  return {
    types: Object.fromEntries(SCORE_TYPES.map((t) => [
      t.type,
      isRanged(t.type)
        ? { on: true, weight: REL_RANGES[t.type]![0], max: REL_RANGES[t.type]![1] }
        : { on: true, weight: REL_WEIGHTS[t.type]! },
    ])),
    damping: { ...DEFAULT_DAMPING, on: true, freeOn: true },
  };
}

// v2: collaborating and producing ranges went from "once – often" to "prolific artist – typical" (the old values
// meant something else, so they're left behind)
const STORAGE_KEY = "scoreSettings.v2";

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const isNum = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/** The saved settings; anything missing or unreadable is the default. */
export function loadScoreSettings(): ScoreSettings {
  const settings = defaultSettings();
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<ScoreSettings> | null;
    if (saved && typeof saved === "object") {
      const types = (saved.types ?? {}) as Record<string, Partial<TypeSetting> | undefined>;
      for (const t of SCORE_TYPES) {
        const s = types[t.type];
        if (!s || typeof s !== "object") continue;
        if (typeof s.on === "boolean") settings.types[t.type]!.on = s.on;
        const set = settings.types[t.type]!;
        if (isNum(s.weight)) set.weight = clamp(s.weight, MIN_WEIGHT, 1);
        if (set.max !== undefined) set.max = clamp(isNum(s.max) ? s.max : set.max, set.weight, 1);
      }
      const d = saved.damping as Partial<DampingSetting> | undefined;
      if (d && typeof d === "object") {
        if (typeof d.on === "boolean") settings.damping.on = d.on;
        if (typeof d.freeOn === "boolean") settings.damping.freeOn = d.freeOn && settings.damping.on;
        if (isNum(d.free)) settings.damping.free = clamp(Math.round(d.free), 0, MAX_FREE);
        if (isNum(d.factor)) settings.damping.factor = clamp(d.factor, MIN_FACTOR, 1);
      }
    }
  } catch {
    /* defaults */
  }
  return settings;
}

export function saveScoreSettings(settings: ScoreSettings): void {
  try {
    if (isDefault(settings)) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* not remembered */
  }
}

export function isDefault(settings: ScoreSettings): boolean {
  return settingsKey(settings) === settingsKey(defaultSettings());
}

/** The settings as the scorer's weights: each type's weight, 0 when it's off. */
export function settingsWeights(settings: ScoreSettings): Weights {
  const weights: Weights = Object.fromEntries(
    SCORE_TYPES.map((t) => [t.type, settings.types[t.type]!.on ? settings.types[t.type]!.weight : 0]),
  );
  // Graphs built before collaborated_with had person-to-person "collaborator" credits instead
  weights.collaborator = weights.collaborated_with;
  return weights;
}

/** The damping the scorer uses: a part turned off is no damping (factor 1) or no free steps (0). */
export function settingsDamping(settings: ScoreSettings): Damping {
  const d = settings.damping;
  return { factor: d.on ? d.factor : 1, free: d.on && d.freeOn ? d.free : 0 };
}

/** The tops of the ranges, for the scorer (GraphAccess.rangeTop). */
export function settingsRangeTop(settings: ScoreSettings): Weights {
  return Object.fromEntries(SCORE_TYPES.filter((t) => isRanged(t.type)).map((t) => [t.type, settings.types[t.type]!.max!]));
}

/** A short key for the settings, for caching scores made with them. */
export function settingsKey(settings: ScoreSettings): string {
  const types = SCORE_TYPES.map((t) => {
    const s = settings.types[t.type]!;
    return s.on ? `${s.weight.toFixed(2)}${s.max !== undefined ? `-${s.max.toFixed(2)}` : ""}` : "off";
  });
  const d = settingsDamping(settings);
  return `${types.join(",")}|${d.free},${d.factor.toFixed(2)}|${settings.damping.on ? "" : "x"}${settings.damping.freeOn ? "" : "y"}${settings.damping.free},${settings.damping.factor.toFixed(2)}`;
}
