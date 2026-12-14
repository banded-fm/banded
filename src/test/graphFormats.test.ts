import { describe, expect, it, beforeAll } from "vitest";
import initSqlJs from "sql.js";
import { bfsShortestPath, findNodeById, getNeighbors, getRelDegree, useGraphDb } from "../db/graphDb";
import { sourcePage } from "../db/artistIds";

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

/**
 * Discogs people (scripts/discogs_members.py): a discogs: id, memberships of their own type (member_discogs) that
 * the app reads as member_of, and redirects from an old id to the artist's current one.
 */
describe("Discogs people", () => {
  let graph: Db;

  beforeAll(async () => {
    const SQL = await initSqlJs();
    const g = new SQL.Database();
    g.run(`CREATE TABLE nodes (n INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, type TEXT NOT NULL,
             disambiguation TEXT, area TEXT, genres TEXT);
           CREATE TABLE rel_types (code INTEGER PRIMARY KEY, name TEXT NOT NULL);
           CREATE TABLE edges (source INTEGER NOT NULL, target INTEGER NOT NULL, rel_type INTEGER NOT NULL, count INTEGER);
           CREATE TABLE redirects (old TEXT PRIMARY KEY, new TEXT NOT NULL);`);
    [...TYPES, "member_discogs"].forEach((t, i) => g.run("INSERT INTO rel_types VALUES (?, ?)", [i, t]));
    for (const [id, name, type] of [...NODES, ["discogs:5", "Roland Cosio", "person"]]) {
      g.run("INSERT INTO nodes (id, name, type) VALUES (?, ?, ?)", [id, name, type]);
    }
    for (const [s, t, rel, count] of [...EDGES, ["discogs:5", "fuzz", "member_discogs", null] as const]) {
      g.run("INSERT INTO edges SELECT s.n, t.n, r.code, ? FROM nodes s, nodes t, rel_types r WHERE s.id = ? AND t.id = ? AND r.name = ?",
        [count, s, t, rel]);
    }
    g.run("INSERT INTO redirects VALUES ('discogs:9', 'charlie')");
    graph = g as unknown as Db;
  });

  it("reads a Discogs membership as a member", () => {
    useGraphDb(graph);
    expect(getNeighbors("discogs:5")).toEqual([
      { node: { id: "fuzz", name: "Fuzz", type: "group" }, relType: "member_of", outgoing: true },
    ]);
    expect(getRelDegree("fuzz", "member_of", ["member_of"])).toBe(3);
    expect(bfsShortestPath("discogs:5", "ty", 10, new Set(["member_of"]))).toEqual(["discogs:5", "fuzz", "ty"]);
  });

  it("finds an artist by an id it has redirected", () => {
    useGraphDb(graph);
    expect(findNodeById("discogs:9")).toEqual({ id: "charlie", name: "Charles Moothart", type: "person" });
    expect(findNodeById("discogs:5")).toEqual({ id: "discogs:5", name: "Roland Cosio", type: "person" });
    expect(findNodeById("discogs:404")).toBeNull();
  });

  it("links an artist to its source", () => {
    expect(sourcePage("discogs:5")).toEqual({ site: "Discogs", url: "https://www.discogs.com/artist/5" });
    expect(sourcePage("abc")).toEqual({ site: "MusicBrainz", url: "https://musicbrainz.org/artist/abc" });
  });
});
