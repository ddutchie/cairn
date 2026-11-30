import { expect, it } from "vitest";
import { architectureGraphData } from "./architecture-graph-data";

it("bounds large layouts and spotlights any file in the full graph", () => {
  const nodes = Array.from({ length: 14_357 }, (_, i) => ({
    id: String(i), file_path: `/repo/file-${i}.ts`, root_path: "/repo", symbol_count: 5,
  }));
  const edges = Array.from({ length: 89_576 }, (_, i) => ({
    source: String(i % 300), target: String((i + 1 + Math.floor(i / 300)) % 300), weight: 1,
  }));
  edges.push({ source: "14356", target: "14355", weight: 1 });
  const overview = architectureGraphData(nodes, edges, null);
  expect(overview.nodes).toHaveLength(400);
  expect(overview.edges).toHaveLength(1_600);
  const focus = architectureGraphData(nodes, edges, "14356");
  expect(focus.nodes.map((node) => node.id)).toEqual(["14355", "14356"]);
  expect(focus.edges).toEqual([{ source: "14356", target: "14355", weight: 1 }]);
});

it("keeps a busy file and its strongest connections within the spotlight limit", () => {
  const nodes = Array.from({ length: 500 }, (_, i) => ({
    id: String(i), file_path: `/repo/file-${i}.ts`, root_path: "/repo", symbol_count: 1,
  }));
  const edges = nodes.slice(1).map((node, i) => ({ source: "0", target: node.id, weight: i + 1 }));
  const focus = architectureGraphData(nodes, edges, "0");
  expect(focus.nodes).toHaveLength(150);
  expect(focus.eligibleFiles).toBe(500);
  expect(focus.edges).toHaveLength(149);
  expect(focus.edges.some((edge) => edge.target === "499")).toBe(true);
});
