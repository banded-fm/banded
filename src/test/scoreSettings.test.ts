import { beforeEach, describe, expect, it } from "vitest";
import { placeEndLabels } from "../components/ScoreSettingsDialog";
import { connect, pathStrength, rangeWeight, scorePair, type GraphAccess, type SimNeighbor, type SimNode } from "../pages/similarity";
import {
  defaultSettings, isDefault, loadScoreSettings, saveScoreSettings, settingsDamping, settingsKey, settingsRangeTop, settingsWeights, SCORE_TYPES,
} from "../pages/scoreSettings";

/** a -member_of-> band <-member_of- b; a -opened_for-> c -opened_for-> b */
function graph(weights?: GraphAccess["weights"]): GraphAccess {
  const nodes: Record<string, SimNode> = Object.fromEntries(
    ["a", "b", "c", "band"].map((id) => [id, { id, name: id, type: id === "band" ? "group" : "person" }]),
  );
  const edges: [string, string, string][] = [["a", "band", "member_of"], ["b", "band", "member_of"], ["a", "c", "opened_for"], ["c", "b", "opened_for"]];
  return {
    weights,
    findNodeByName: (n) => nodes[n] ?? null,
    neighbors: (id) => edges.flatMap(([s, t, rel]): SimNeighbor[] =>
      s === id ? [{ node: nodes[t]!, relType: rel, outgoing: true }] : t === id ? [{ node: nodes[s]!, relType: rel, outgoing: false }] : []),
  };
}

describe("scoring settings", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to every type on at its usual weight", () => {
    const s = loadScoreSettings();
    expect(isDefault(s)).toBe(true);
    expect(s.types.member_of).toEqual({ on: true, weight: 1 });
    expect(Object.keys(s.types)).toEqual(SCORE_TYPES.map((t) => t.type));
    expect(s.damping).toEqual({ free: 2, factor: 0.9, on: true, freeOn: true });
  });

  it("remembers changes, and forgets them when back to the defaults", () => {
    const s = defaultSettings();
    s.types.opened_for = { on: false, weight: 0.8, max: 0.95 };
    s.types.produced_for = { on: true, weight: 0.6, max: 0.7 };
    s.damping = { free: 1, factor: 0.75, on: true, freeOn: false };
    saveScoreSettings(s);
    expect(loadScoreSettings()).toEqual(s);
    saveScoreSettings(defaultSettings());
    expect(localStorage.getItem("scoreSettings.v2")).toBeNull();
  });

  it("ignores unreadable or out-of-range saved values", () => {
    localStorage.setItem("scoreSettings.v2", JSON.stringify({ types: { member_of: { on: "yes", weight: 7 }, opened_for: 3 }, damping: { free: 40, factor: 0.1 } }));
    const s = loadScoreSettings();
    expect(s.types.member_of).toEqual({ on: true, weight: 1 });
    expect(s.types.opened_for).toEqual(defaultSettings().types.opened_for);
    expect(s.damping).toEqual({ free: 6, factor: 0.5, on: true, freeOn: true });
    localStorage.setItem("scoreSettings.v2", "{oops");
    expect(isDefault(loadScoreSettings())).toBe(true);
  });

  it("turns off types as weight 0, and keys the settings", () => {
    const s = defaultSettings();
    s.types.member_of = { on: false, weight: 1 };
    expect(settingsWeights(s).member_of).toBe(0);
    expect(settingsWeights(s).collaborator).toBe(settingsWeights(s).collaborated_with);
    expect(settingsKey(s)).not.toBe(settingsKey(defaultSettings()));
  });
});

describe("the scorer with settings", () => {
  it("scores with the viewer's weights", () => {
    const g = graph();
    const a = g.findNodeByName("a")!, b = g.findNodeByName("b")!;
    expect(connect(g, a, b)!.map((s) => s.relType)).toEqual(["member_of", "member_of"]);
    const weaker = graph({ member_of: 0.5 });
    expect(scorePair(weaker, "a", b).score).toBeLessThan(scorePair(g, "a", b).score);
  });

  it("leaves a type turned off out of every path", () => {
    const g = graph({ member_of: 0 });
    const path = connect(g, g.findNodeByName("a")!, g.findNodeByName("b")!);
    expect(path!.map((s) => s.relType)).toEqual(["opened_for", "opened_for"]);
    const none = graph({ member_of: 0, opened_for: 0 });
    expect(connect(none, none.findNodeByName("a")!, none.findNodeByName("b")!)).toBeNull();
  });

  it("uses the viewer's ranges", () => {
    const w = (t: string, count: number | undefined, busiest: number | undefined, lo: number, hi?: number) =>
      rangeWeight(t, { count, busiest, weights: { [t]: lo }, rangeTop: hi === undefined ? undefined : { [t]: hi } }).weight;
    // Opening: the bottom once, the top twice or more
    expect(w("opened_for", 1, undefined, 0.5, 0.7)).toBe(0.5);
    expect(w("opened_for", 3, undefined, 0.5, 0.7)).toBe(0.7);
    expect(w("opened_for", 2, undefined, 0.5)).toBe(0.9);   // the default top
    expect(w("opened_for", 2, undefined, 0)).toBe(0);        // off
    // Collaborating: the top, down towards the bottom for a busy artist, back up with songs
    expect(w("collaborated_with", 1, undefined, 0.5, 0.7)).toBeCloseTo(0.66);   // ONE_OFF (0.8) of the way up
    expect(w("collaborated_with", 1, 28, 0.5, 0.7)).toBeCloseTo(0.58);   // 14/28: half that
    expect(w("collaborated_with", 2, 28, 0.5, 0.7)).toBeCloseTo(0.58 + 0.12 * 0.2 * 0.5);   // half the climb
    expect(w("collaborated_with", 50, 28, 0.5, 0.7)).toBeCloseTo(0.64);
    // A top under the bottom counts as the bottom
    expect(w("produced_for", 12, 60, 0.9, 0.5)).toBe(0.9);
  });

  it("damps with the viewer's factor after their free steps", () => {
    const g = graph({ member_of: 0 });   // a -opened_for-> c -opened_for-> b: two steps of 0.8
    const a = g.findNodeByName("a")!, b = g.findNodeByName("b")!;
    const path = connect(g, a, b)!;
    expect(pathStrength(path)).toBeCloseTo(0.64);
    expect(pathStrength(path, { free: 1, factor: 0.5 })).toBeCloseTo(0.32);
    expect(pathStrength(path, { free: 0, factor: 0.5 })).toBeCloseTo(0.16);
    const strict = graph({ member_of: 0 });
    strict.damping = { free: 0, factor: 0.5 };
    expect(scorePair(strict, "a", b).score).toBe(16);
    expect(scorePair(strict, "a", b).damping).toEqual({ free: 0, factor: 0.5 });
  });

  it("finds the strongest path whatever the free steps", () => {
    // A long strong path against a short weak one: with every step free the long one wins
    const nodes: Record<string, SimNode> = Object.fromEntries(["s", "t", "x1", "x2", "x3", "x4"].map((id) => [id, { id, name: id, type: "person" }]));
    const edges: [string, string, string][] = [["s", "t", "produced_for"], ["s", "x1", "member_of"], ["x1", "x2", "member_of"], ["x2", "x3", "member_of"], ["x3", "x4", "member_of"], ["x4", "t", "member_of"]];
    const g = (damping?: GraphAccess["damping"]): GraphAccess => ({
      damping,
      findNodeByName: (n) => nodes[n] ?? null,
      neighbors: (id) => edges.flatMap(([s, t, rel]): SimNeighbor[] =>
        s === id ? [{ node: nodes[t]!, relType: rel, outgoing: true }] : t === id ? [{ node: nodes[s]!, relType: rel, outgoing: false }] : []),
    });
    const len = (d?: GraphAccess["damping"]) => connect(g(d), nodes.s!, nodes.t!)!.length;
    expect(len({ free: 6, factor: 0.5 })).toBe(5);
    expect(len({ free: 0, factor: 0.5 })).toBe(1);
    expect(len()).toBe(5);   // 0.9^3 = 0.73 beats producing's 0.3
  });
});

describe("ranges", () => {
  beforeEach(() => localStorage.clear());

  it("gives collaborating, producing and opening a range, the others a single weight", () => {
    const s = defaultSettings();
    expect(s.types.collaborated_with).toEqual({ on: true, weight: 0.3, max: 0.9 });
    expect(s.types.opened_for).toEqual({ on: true, weight: 0.8, max: 0.9 });
    expect(s.types.produced_for).toEqual({ on: true, weight: 0.1, max: 0.4 });
    expect(s.types.support_musician).toEqual({ on: true, weight: 0.8 });
    expect(s.types.member_of!.max).toBeUndefined();
  });

  it("keeps the top of a saved range at or above its bottom", () => {
    localStorage.setItem("scoreSettings.v2", JSON.stringify({ types: { opened_for: { on: true, weight: 0.7, max: 0.2 } } }));
    expect(loadScoreSettings().types.opened_for).toEqual({ on: true, weight: 0.7, max: 0.7 });
  });

  it("passes the tops to the scorer and keys them", () => {
    const s = defaultSettings();
    s.types.opened_for!.max = 0.95;
    expect(settingsRangeTop(s)).toEqual({ collaborated_with: 0.9, produced_for: 0.4, opened_for: 0.95 });
    expect(settingsKey(s)).not.toBe(settingsKey(defaultSettings()));
  });
});

describe("damping settings", () => {
  it("turns damping off as a factor of 1 with no free steps, and free steps off as 0", () => {
    const s = defaultSettings();
    expect(settingsDamping(s)).toEqual({ free: 2, factor: 0.9 });
    s.damping = { ...s.damping, freeOn: false };
    expect(settingsDamping(s)).toEqual({ free: 0, factor: 0.9 });
    s.damping = { ...s.damping, on: false, freeOn: true };
    expect(settingsDamping(s)).toEqual({ free: 0, factor: 1 });
    expect(isDefault(s)).toBe(false);
  });

  it("keeps free steps off while damping is off when loading", () => {
    localStorage.setItem("scoreSettings.v2", JSON.stringify({ damping: { on: false, freeOn: true, free: 3, factor: 0.8 } }));
    const s = loadScoreSettings();
    expect(s.damping).toEqual({ on: false, freeOn: false, free: 3, factor: 0.8 });
  });
});

describe("range end labels", () => {
  const W = 300, sizes: [number, number] = [40, 40];
  const gapOk = ([a, b]: [number, number]) => b - (a + sizes[0]) >= 8 - 1e-9;

  it("centres each label under its thumb when there's room", () => {
    expect(placeEndLabels([100, 200], sizes, W)).toEqual([80, 180]);
  });

  it("keeps them inside the track", () => {
    expect(placeEndLabels([0, 300], sizes, W)).toEqual([0, 260]);
  });

  it("pushes them apart instead of overlapping, inside the track", () => {
    for (const at of [[150, 160], [150, 150], [5, 10], [295, 300], [280, 300]] as [number, number][]) {
      const p = placeEndLabels(at, sizes, W);
      expect(gapOk(p)).toBe(true);
      expect(p[0]).toBeGreaterThanOrEqual(0);
      expect(p[1] + sizes[1]).toBeLessThanOrEqual(W);
    }
  });
});

describe("saved settings from before the ranges changed meaning", () => {
  beforeEach(() => localStorage.clear());
  it("are left behind", () => {
    localStorage.setItem("scoreSettings", JSON.stringify({ types: { collaborated_with: { on: true, weight: 0.8, max: 1 } } }));
    expect(isDefault(loadScoreSettings())).toBe(true);
  });
});
