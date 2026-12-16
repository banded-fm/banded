import { beforeEach, describe, expect, it } from "vitest";
import { clearGame, loadDailyGame, loadGame, saveGame, type StoredGame } from "../game/savedGame";

const artist = (name: string) => ({ name, type: "person" as const, mbid: name });
const game = (start: string, end: string, extra: Partial<StoredGame> = {}): StoredGame => ({
  startArtist: artist(start), endArtist: artist(end), startId: start, endId: end, shortestPath: [start, end],
  par: 3, guesses: [], revealed: false, timestamp: Date.now(), ...extra,
});

describe("savedGame", () => {
  beforeEach(() => localStorage.clear());

  it("keeps today's puzzle as it was left after another puzzle is played", () => {
    saveGame(game("a", "b", { daily: "2026-12-16", guesses: ["x", "b"] }));
    saveGame(game("c", "d"));   // a random puzzle
    expect(loadGame()?.startId).toBe("c");
    expect(loadDailyGame("2026-12-16")?.guesses).toEqual(["x", "b"]);
  });

  it("keeps it when the game being played is cleared (a custom game)", () => {
    saveGame(game("a", "b", { daily: "2026-12-16", revealed: true }));
    clearGame();
    expect(loadGame()).toBeNull();
    expect(loadDailyGame("2026-12-16")?.revealed).toBe(true);
  });

  it("only returns that day's puzzle", () => {
    saveGame(game("a", "b", { daily: "2026-12-15", guesses: ["b"] }));
    expect(loadDailyGame("2026-12-16")).toBeNull();
    saveGame(game("e", "f", { daily: "2026-12-16" }));
    expect(loadDailyGame("2026-12-16")?.startId).toBe("e");
  });

  it("reads a daily game saved before it had its own key", () => {
    localStorage.setItem("banded_current_game", JSON.stringify(game("a", "b", { daily: "2026-12-16", guesses: ["b"] })));
    expect(loadDailyGame("2026-12-16")?.guesses).toEqual(["b"]);
  });

  it("ignores unreadable saved data", () => {
    localStorage.setItem("banded_daily_game", "{oops");
    expect(loadDailyGame("2026-12-16")).toBeNull();
  });
});
