import { beforeEach, describe, expect, it } from "vitest";
import { POSITIONS_KEY, loadPositions, savePositions } from "../graph/positions";

describe("saved graph positions", () => {
  beforeEach(() => localStorage.clear());

  it("comes back as it was saved, rounded to a tenth", () => {
    savePositions([{ id: "a", x: 10.04, y: -3.26 }, { id: "b", x: 0, y: 0 }]);
    expect([...loadPositions()]).toEqual([["a", [10, -3.3]], ["b", [0, 0]]]);
  });

  it("keeps only the artists on show, and only those placed", () => {
    savePositions([{ id: "a", x: 1, y: 2 }]);
    savePositions([{ id: "b", x: 3, y: 4 }, { id: "c" }, { id: "d", x: NaN, y: 1 }]);
    expect([...loadPositions().keys()]).toEqual(["b"]);
  });

  it("is empty when nothing was saved or what was saved can't be read", () => {
    expect(loadPositions().size).toBe(0);
    localStorage.setItem(POSITIONS_KEY, "not json");
    expect(loadPositions().size).toBe(0);
    localStorage.setItem(POSITIONS_KEY, JSON.stringify({ a: [1], b: ["x", 2], c: [5, 6] }));
    expect([...loadPositions()]).toEqual([["c", [5, 6]]]);
  });
});
