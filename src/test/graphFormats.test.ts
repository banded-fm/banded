import { describe, expect, it, beforeAll } from "vitest";
import initSqlJs from "sql.js";
import { bfsShortestPath, findNodeById, getNeighbors, getRelDegree, useGraphDb } from "../db/graphDb";

/**
 * The app reads both graph formats: the current one (edges between artist numbers, with type codes:
 * scripts/graph_schema.py) and the older one (edges between MBIDs, with type names), so a cached older file
 * still works. The same small graph in each must answer the same.
 */
const NODES: Array<[string, string, string]> = [
  ["ty", "Ty Segall", "person"], ["fuzz", "Fuzz", "group"], ["charlie", "Charles Moothart", "person"],
  ["osees", "Osees", "group"], ["idc", "Iguana Death Cult", "group"],
];
const EDGES: Array<[string, string, string, number | null]> = [
  ["ty", "fuzz", "member_of", null], ["charlie", "fuzz", "member_of", null],
  ["fuzz", "osees", "opened_for", 3], ["idc", "osees", "opened_for", 1], ["charlie", "ty", "collaborated_with", 4],
];
const TYPES = ["member_of", "former_member_of", "support_musician", "collaborated_with", "produced_for", "opened_for"];

type Db = Parameters<typeof useGraphDb>[0];
let current: Db, older: Db;

beforeAll(async () => {
  const SQL = await initSqlJs();
  const a = new SQL.Database();
  a.run(`CREATE TABLE nodes (n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, type TEXT NOT NULL,
           disambiguation TEXT, area TEXT, genres TEXT);
         CREATE TABLE rel_types (code INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE);
         CREATE TABLE edges (source INTEGER NOT NULL, target INTEGER NOT NULL, rel_type INTEGER NOT NULL, count INTEGER);`);
  TYPES.forEach((t, i) => a.run("INSERT INTO rel_types VALUES (?, ?)", [i, t]));
  for (const [id, name, type] of NODES) a.run("INSERT INTO nodes (id, name, type) VALUES (?, ?, ?)", [id, name, type]);
  for (const [s, t, rel, count] of EDGES) {
    a.run("INSERT INTO edges SELECT s.n, t.n, r.code, ? FROM nodes s, nodes t, rel_types r WHERE s.id = ? AND t.id = ? AND r.name = ?",
      [count, s, t, rel]);
  }
  const b = new SQL.Database();
  b.run(`CREATE TABLE nodes (id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, disambiguation TEXT, area TEXT, genres TEXT);
         CREATE TABLE edges (source TEXT NOT NULL, target TEXT NOT NULL, rel_type TEXT NOT NULL, count INTEGER);`);
  for (const [id, name, type] of NODES) b.run("INSERT INTO nodes (id, name, type) VALUES (?, ?, ?)", [id, name, type]);
  for (const e of EDGES) b.run("INSERT INTO edges VALUES (?, ?, ?, ?)", e);
  current = a as unknown as Db;
  older = b as unknown as Db;
});

function answers(graph: Db) {
  useGraphDb(graph);
  return {
    fuzz: getNeighbors("fuzz"),
    charlie: getNeighbors("charlie"),
    degree: ["fuzz", "osees", "ty"].map((id) => getRelDegree(id, "opened_for", ["opened_for", "member_of"])),
    path: bfsShortestPath("ty", "idc"),
    bandOnly: bfsShortestPath("ty", "idc", 10, new Set(["member_of"])),
    node: findNodeById("osees"),
  };
}

describe("graph formats", () => {
  it("reads the current format", () => {
    const a = answers(current);
    expect(a.fuzz).toEqual([
      { node: { id: "osees", name: "Osees", type: "group" }, relType: "opened_for", outgoing: true, count: 3 },
      { node: { id: "ty", name: "Ty Segall", type: "person" }, relType: "member_of", outgoing: false },
      { node: { id: "charlie", name: "Charles Moothart", type: "person" }, relType: "member_of", outgoing: false },
    ]);
    expect(a.degree).toEqual([1, 2, 0]);
    expect(a.path).toEqual(["ty", "fuzz", "osees", "idc"]);
    expect(a.bandOnly).toBeNull();
    expect(a.node).toEqual({ id: "osees", name: "Osees", type: "group" });
  });

  it("answers the same from the older format", () => {
    expect(answers(older)).toEqual(answers(current));
  });
});
