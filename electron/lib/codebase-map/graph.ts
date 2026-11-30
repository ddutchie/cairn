import path from "node:path";
import type Database from "better-sqlite3";
import { findCodebaseRoot, getCodebaseGraph } from "../../db/codebase-queries";
import { buildCodebaseMap, toRel } from "./build";

/** Add source-level dependencies to the symbol-reference graph without duplicating file pairs. */
export async function buildArchitectureGraph(db: Database.Database, folder: string) {
  const graph = getCodebaseGraph(db, folder);
  if (!graph.nodes.length || !findCodebaseRoot(db, folder)) return graph;
  const { imports, root } = await buildCodebaseMap(db, folder);
  const idByFile = new Map(graph.nodes.map((node) => [toRel(root, path.resolve(node.file_path)), node.id]));
  const existing = new Set(graph.edges.map((edge) => `${edge.source}\0${edge.target}`));
  for (const [file, dependencies] of imports) {
    const source = idByFile.get(file);
    if (!source) continue;
    for (const dependency of dependencies) {
      const target = idByFile.get(dependency);
      if (target && !existing.has(`${source}\0${target}`)) graph.edges.push({ source, target, weight: 1 });
    }
  }
  return graph;
}
