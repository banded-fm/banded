/**
 * The connection-score benchmark (npm run bench): every pair in pairs.ts scored on the real graph
 * (public/graph.db.gz: a local build, or `npm run fetch-graph`) with the default settings, printed next to the
 * saved baseline (baseline.json) with each pair's strongest path. `npm run bench:save` makes
 * this run the new baseline. Run it before and after a scoring change and paste the table in the PR.
 */
import { it } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import initSqlJs from "sql.js";
import { useGraphDb } from "../db/graphDb";
import { buildGraphAccess } from "../pages/graphAccess";
import { aggregateScore, connect, pathStrength, strengthScore, PATH_MIN_STRENGTH, type PairScore, type SimNode } from "../pages/similarity";
import { COMPARED, LIKED, PAIRS } from "./pairs";

const GRAPH = "public/graph.db.gz";
const BASELINE = "src/bench/baseline.json";

interface Row { pair: string; score: number; path: string }

it("connection-score benchmark", async () => {
  if (!existsSync(GRAPH)) throw new Error(`No ${GRAPH}: build one, or npm run fetch-graph`);
  const SQL = await initSqlJs({ locateFile: () => "public/sql-wasm.wasm" });
  const db = new SQL.Database(gunzipSync(readFileSync(GRAPH)));
  useGraphDb(db as never);
  const numbered = (db.exec("PRAGMA table_info(nodes)")[0]!.values as unknown[][]).some((c) => c[1] === "n");
  const key = numbered ? "n.n" : "n.id";
  // A name several artists share: the most connected (what the dropdown offers first, near enough)
  const artist = (name: string): SimNode => {
    const r = db.exec(`SELECT n.id, n.name, n.type FROM nodes n WHERE n.name = ? COLLATE NOCASE
      ORDER BY (SELECT count(*) FROM edges e WHERE e.source = ${key} OR e.target = ${key}) DESC LIMIT 1`, [name]);
    const row = r[0]?.values[0];
    if (!row) throw new Error(`Not in the graph: ${name}`);
    return { id: row[0] as string, name: row[1] as string, type: row[2] as string };
  };
  const graph = buildGraphAccess();
  const score = (liked: string, compared: string): PairScore & { route: string } => {
    const path = connect(graph, artist(liked), artist(compared), PATH_MIN_STRENGTH);
    const strength = path ? pathStrength(path) : 0;
    const route = path
      ? path.map((s) => `${s.relType.replace(/_/g, " ")} ${s.weight.toFixed(2)} → ${s.to.name}`).join(", ")
      : "no path";
    return { name: liked, found: true, distance: path?.length ?? null, path, strength, score: strengthScore(strength), route };
  };

  const rows: Row[] = PAIRS.map(([a, b]) => { const s = score(a, b); return { pair: `${a} → ${b}`, score: s.score, path: s.route }; });
  for (const c of COMPARED) {
    const pairs = LIKED.map((l) => score(l, c));
    rows.push({ pair: `[${LIKED.join(", ")}] → ${c}`, score: aggregateScore(pairs), path: pairs.map((p) => `${p.name} ${p.score}`).join(", ") });
  }

  const base: Record<string, number> = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : {};
  const lines = ["| Pair | Baseline | Now | Strongest path (or each liked artist's score) |", "|---|---|---|---|"];
  for (const r of rows) {
    const was = base[r.pair];
    const now = was === undefined || was === r.score ? `${r.score}` : `**${r.score}**`;
    lines.push(`| ${r.pair} | ${was ?? "–"} | ${now} | ${r.path} |`);
  }
  console.log(`\n${lines.join("\n")}\n`);
  if (process.env.BENCH_SAVE) {
    writeFileSync(BASELINE, `${JSON.stringify(Object.fromEntries(rows.map((r) => [r.pair, r.score])), null, 2)}\n`);
    console.log(`Saved ${BASELINE}`);
  }
});
