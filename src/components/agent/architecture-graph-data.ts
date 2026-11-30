import type { CodebaseGraphEdge, CodebaseGraphNode } from "../../../shared/types/codebase";

const OVERVIEW_FILES = 400;
const OVERVIEW_EDGES = 1_600;
const SPOTLIGHT_FILES = 150;

export function architectureGraphData(
  nodes: CodebaseGraphNode[],
  edges: CodebaseGraphEdge[],
  focusId: string | null,
) {
  if (!focusId && nodes.length <= OVERVIEW_FILES && edges.length <= OVERVIEW_EDGES) return { nodes, edges, eligibleFiles: nodes.length };
  const weights = new Map<string, number>();
  for (const edge of edges) {
    if (!focusId || edge.target === focusId) weights.set(edge.source, (weights.get(edge.source) ?? 0) + edge.weight);
    if (!focusId || edge.source === focusId) weights.set(edge.target, (weights.get(edge.target) ?? 0) + edge.weight);
  }
  const ranked = (focusId ? nodes.filter((node) => weights.has(node.id)) : [...nodes])
    .sort((a, b) => (weights.get(b.id) ?? 0) - (weights.get(a.id) ?? 0) || b.symbol_count - a.symbol_count || a.id.localeCompare(b.id));
  const rankedIds = new Set(ranked.slice(0, focusId ? SPOTLIGHT_FILES - 1 : OVERVIEW_FILES).map((node) => node.id));
  if (focusId) rankedIds.add(focusId);
  const visibleEdges = edges.filter((edge) => rankedIds.has(edge.source) && rankedIds.has(edge.target));
  if (visibleEdges.length > OVERVIEW_EDGES) {
    const touchesFocus = (edge: CodebaseGraphEdge) => Number(edge.source === focusId || edge.target === focusId);
    visibleEdges.sort((a, b) => touchesFocus(b) - touchesFocus(a) || b.weight - a.weight);
  }
  return {
    eligibleFiles: ranked.length + (focusId && !weights.has(focusId) ? 1 : 0),
    nodes: nodes.filter((node) => rankedIds.has(node.id)),
    edges: visibleEdges.slice(0, OVERVIEW_EDGES),
  };
}
