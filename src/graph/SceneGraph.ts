import type {
  EdgeType,
  GraphNode,
  GraphEdge,
  ForceGraphData,
  ForceGraphNodeData,
  ForceGraphLinkData,
} from "./types";
import { NODE_COLORS, EDGE_COLORS } from "./types";

/**
 * In-memory graph that accumulates nodes and edges as data is fetched.
 * Provides deduplication and serialization to force-graph format.
 */
export class SceneGraph {
  private nodes = new Map<string, GraphNode>();
  private edges = new Map<string, GraphEdge>();
  private expandedNodes = new Set<string>();

  addNode(node: GraphNode): void {
    if (this.nodes.has(node.id)) {
      // Merge metadata
      const existing = this.nodes.get(node.id)!;
      this.nodes.set(node.id, {
        ...existing,
        ...node,
        metadata: { ...existing.metadata, ...node.metadata },
      });
    } else {
      this.nodes.set(node.id, node);
    }
  }

  addEdge(edge: GraphEdge): void {
    // Deduplicate by composite key
    if (!this.edges.has(edge.id)) {
      this.edges.set(edge.id, edge);
    }
  }

  getEdge(id: string): GraphEdge | undefined {
    return this.edges.get(id);
  }

  getNode(id: string): GraphNode | undefined {
    return this.nodes.get(id);
  }

  hasNode(id: string): boolean {
    return this.nodes.has(id);
  }

  getNeighbors(nodeId: string): GraphNode[] {
    const neighborIds = new Set<string>();
    for (const edge of this.edges.values()) {
      if (edge.source === nodeId) neighborIds.add(edge.target);
      if (edge.target === nodeId) neighborIds.add(edge.source);
    }
    return [...neighborIds]
      .map((id) => this.nodes.get(id))
      .filter((n): n is GraphNode => n !== undefined);
  }

  markExpanded(nodeId: string): void {
    this.expandedNodes.add(nodeId);
  }

  isExpanded(nodeId: string): boolean {
    return this.expandedNodes.has(nodeId);
  }

  /**
   * Undo an expansion, leaving the graph as if the node had never been expanded: the node is no longer expanded,
   * its edges to artists that aren't expanded go, and then it and each of its neighbours stays only if it's
   * expanded or still connected to an expanded artist (by any relationship, drawn or not). Returns the ids removed.
   */
  collapse(nodeId: string): string[] {
    this.expandedNodes.delete(nodeId);
    const touches = (e: GraphEdge, id: string) => e.source === id || e.target === id;
    const other = (e: GraphEdge, id: string) => (e.source === id ? e.target : e.source);
    const candidates = new Set<string>([nodeId]);
    for (const [key, e] of this.edges) {
      if (!touches(e, nodeId)) continue;
      candidates.add(other(e, nodeId));
      if (!this.expandedNodes.has(other(e, nodeId))) this.edges.delete(key);
    }
    const nearExpanded = (id: string) =>
      [...this.edges.values()].some((e) => touches(e, id) && this.expandedNodes.has(other(e, id)));
    const removed = [...candidates].filter((id) => !this.expandedNodes.has(id) && !nearExpanded(id));
    const gone = new Set(removed);
    for (const id of removed) this.nodes.delete(id);
    for (const [key, e] of this.edges) {
      if (gone.has(e.source) || gone.has(e.target)) this.edges.delete(key);
    }
    return removed;
  }

  /**
   * Force-graph data. With `visibleTypes`, only edges of those types are drawn,
   * and a node is shown only if it was expanded or one of those edges reaches it.
   */
  toForceGraphData(visibleTypes?: ReadonlySet<EdgeType>): ForceGraphData {
    const nodes: ForceGraphNodeData[] = [];
    const links: ForceGraphLinkData[] = [];
    const reached = new Set<string>();

    const hidden = this.mutualOpenersHidden();
    for (const edge of this.edges.values()) {
      if (visibleTypes && !visibleTypes.has(edge.type)) continue;
      if (hidden.has(edge.id)) continue;
      // Only include edges where both nodes exist
      if (this.nodes.has(edge.source) && this.nodes.has(edge.target)) {
        links.push({
          source: edge.source,
          target: edge.target,
          type: edge.type,
          color: EDGE_COLORS[edge.type],
        });
        reached.add(edge.source);
        reached.add(edge.target);
      }
    }

    for (const node of this.nodes.values()) {
      if (visibleTypes && !reached.has(node.id) && !this.expandedNodes.has(node.id)) continue;
      nodes.push({
        id: node.id,
        name: node.name,
        type: node.type,
        color: NODE_COLORS[node.type],
        val: node.type === "artist" ? 3 : node.type === "venue" ? 2 : 1,
        expanded: this.expandedNodes.has(node.id),
      });
    }

    return { nodes, links };
  }

  /**
   * Two acts that each opened for the other (La Luz and Warmduscher) would get two opposite arrows: one is kept
   * (keptOpenedFor), the other's id is returned here to leave out of the drawing.
   */
  private mutualOpenersHidden(): Set<string> {
    const hidden = new Set<string>();
    for (const edge of this.edges.values()) {
      if (edge.type !== "opened_for") continue;
      const reverse = this.edges.get(`${edge.target}-opened_for-${edge.source}`);
      if (!reverse || hidden.has(edge.id) || hidden.has(reverse.id)) continue;
      const kept = keptOpenedFor(edge, reverse, (id) => this.nodes.get(id)?.metadata?.headlined as number | undefined);
      hidden.add(kept === edge ? reverse.id : edge.id);
    }
    return hidden;
  }

  get nodeCount(): number {
    return this.nodes.size;
  }

  get edgeCount(): number {
    return this.edges.size;
  }

  // --- Persistence ---

  private static STORAGE_KEY = "banded_graph";

  save(): void {
    const data = {
      nodes: [...this.nodes.values()],
      edges: [...this.edges.values()],
      expanded: [...this.expandedNodes],
    };
    localStorage.setItem(SceneGraph.STORAGE_KEY, JSON.stringify(data));
  }

  load(): boolean {
    const raw = localStorage.getItem(SceneGraph.STORAGE_KEY);
    if (!raw) return false;
    try {
      const data = JSON.parse(raw) as { nodes: GraphNode[]; edges: GraphEdge[]; expanded?: string[] };
      for (const node of data.nodes) this.nodes.set(node.id, node);
      for (const edge of data.edges) this.edges.set(edge.id, edge);
      if (data.expanded) {
        for (const id of data.expanded) this.expandedNodes.add(id);
      }
      return true;
    } catch {
      return false;
    }
  }

  clear(): void {
    this.nodes.clear();
    this.edges.clear();
    this.expandedNodes.clear();
    localStorage.removeItem(SceneGraph.STORAGE_KEY);
  }
}

/**
 * Of two acts that each opened for the other, which way the one arrow points: the way they shared more bills
 * (edge metadata.count, shows); on a tie, to the act more acts have opened for in all (node metadata.headlined,
 * when known), the bigger headliner; then by id, so it's always the same one.
 */
export function keptOpenedFor(a: GraphEdge, b: GraphEdge, headlined: (id: string) => number | undefined): GraphEdge {
  const shows = (e: GraphEdge) => (typeof e.metadata?.count === "number" ? e.metadata.count : 1);
  if (shows(a) !== shows(b)) return shows(a) > shows(b) ? a : b;
  const ha = headlined(a.target), hb = headlined(b.target);
  if (ha !== undefined && hb !== undefined && ha !== hb) return ha > hb ? a : b;
  return a.id < b.id ? a : b;
}
