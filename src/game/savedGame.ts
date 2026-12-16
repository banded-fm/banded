/**
 * Play's games kept in this browser's localStorage: the game being played (any puzzle, for 24 hours), and today's
 * puzzle on its own, so it comes back as it was left (under way, won or given up) after playing other puzzles.
 */
import type { GameArtist } from "./artists";

export interface StoredGame {
  startArtist: GameArtist;
  endArtist: GameArtist;
  startId: string;
  endId: string;
  shortestPath: string[];
  par: number;
  listed?: boolean;
  /** The daily puzzle's date (YYYY-MM-DD), when this is one. */
  daily?: string;
  guesses: string[];
  revealed: boolean;
  hints?: number[];
  timestamp: number;
}

const GAME_STORAGE_KEY = "banded_current_game";
/** The latest daily puzzle played: kept until another day's replaces it (a game of it is only today's on its day). */
const DAILY_STORAGE_KEY = "banded_daily_game";
const GAME_TTL_MS = 24 * 60 * 60 * 1000;

function read(key: string): StoredGame | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as StoredGame) : null;
  } catch {
    try { localStorage.removeItem(key); } catch { /* unavailable */ }
    return null;
  }
}

/** Saves the game being played; a daily puzzle's game is kept as that day's too. */
export function saveGame(game: StoredGame): void {
  try {
    const json = JSON.stringify(game);
    localStorage.setItem(GAME_STORAGE_KEY, json);
    if (game.daily) localStorage.setItem(DAILY_STORAGE_KEY, json);
  } catch { /* full or unavailable */ }
}

/** The game being played, if saved in the last 24 hours. */
export function loadGame(): StoredGame | null {
  const stored = read(GAME_STORAGE_KEY);
  if (stored && Date.now() - stored.timestamp > GAME_TTL_MS) {
    clearGame();
    return null;
  }
  return stored;
}

/** Forgets the game being played (not the daily puzzle's). */
export function clearGame(): void {
  try { localStorage.removeItem(GAME_STORAGE_KEY); } catch { /* unavailable */ }
}

/** The daily puzzle of `date` as it was left, if it was played on this browser. */
export function loadDailyGame(date: string): StoredGame | null {
  const daily = read(DAILY_STORAGE_KEY);
  if (daily?.daily === date) return daily;
  // Saved before the daily puzzle had a key of its own, and not replaced since
  const current = loadGame();
  return current?.daily === date ? current : null;
}
