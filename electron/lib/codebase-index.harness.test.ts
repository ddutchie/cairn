/**
 * Run with CAIRN_INDEX_HARNESS=1 npx vitest run electron/lib/codebase-index.harness.test.ts
 * Optionally set CAIRN_INDEX_REPORT to an absolute output filename or
 * CAIRN_INDEX_ROOT to run against a different checkout. Set CAIRN_INDEX_WORKSPACE
 * to audit every immediate Git checkout in that directory.
 */
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { escapeHtml } from "../../shared/notes/note-html";
import { makeDb } from "../test-support/db";
import { getCodebaseOverview } from "../db/codebase-queries";
import { indexCodebase } from "./codebase-index";
import { buildCodebaseMap, toRel } from "./codebase-map/build";
import { gitSafe } from "./git-exec";

function table(columns: string[], rows: Array<Array<string | number>>): string {
  return `<table><thead><tr>${columns.map((column) => `<th scope="col">${escapeHtml(column)}</th>`).join("")}</tr></thead>
<tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(String(cell))}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}

it.skipIf(process.env.CAIRN_INDEX_HARNESS !== "1")("indexes local checkouts and writes an HTML report", async () => {
  const cairn = path.resolve(__dirname, "../..");
  const site = path.resolve(cairn, "../cairn-site");
  const customRoot = process.env.CAIRN_INDEX_ROOT;
  const workspace = process.env.CAIRN_INDEX_WORKSPACE;
  const roots = workspace
    ? readdirSync(workspace, { withFileTypes: true }).filter((entry) => entry.isDirectory())
      .map((entry) => path.resolve(workspace, entry.name)).filter((root) => existsSync(path.join(root, ".git"))).sort()
    : customRoot ? [path.resolve(customRoot)] : [cairn, site].filter((root) => existsSync(path.join(root, ".git")));
  expect(roots.length).toBeGreaterThan(0);

  const sections: string[] = [];
  const failures: string[] = [];
  const summary: Array<Array<string | number>> = [];
  for (const root of roots) {
    const nested = root === cairn ? path.join(cairn, "mobile") : "";
    const expectedHtml = root === site;
    const started = performance.now();
    const db = makeDb();
    const logged: string[] = [];
    const originalError = console.error;
    const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      if (String(args[0]).startsWith("[codebase-indexer]")) logged.push(args.map(String).join(" "));
      originalError(...args);
    });
    try {
      // Seed the same single-file rows a nested project can leave before indexing the repository.
      if (nested) await indexCodebase(db, nested);
      await indexCodebase(db, root);
      const initialPaths = new Set(getCodebaseOverview(db, root).files.map((file) => file.file_path));
      const warmStarted = performance.now();
      await indexCodebase(db, root);
      const warmSeconds = ((performance.now() - warmStarted) / 1000).toFixed(2);
      const overview = getCodebaseOverview(db, root);
      const { map, imports } = await buildCodebaseMap(db, root);
      const htmlFiles = map.files.filter((file) => /\.html?$/i.test(file.path));
      const foreignKeys = db.pragma("foreign_key_check") as unknown[];
      if (overview.fileCount !== initialPaths.size || overview.files.some((file) => !initialPaths.has(file.file_path))) {
        logged.push("The indexed file inventory changed during warm reindex.");
      }
      if (foreignKeys.length) logged.push(`${foreignKeys.length} foreign-key violations.`);
      if (nested && !map.files.some((file) => file.path === "mobile/src/components/chat/MessageBubble.tsx")) {
        logged.push("The parent index is missing mobile/src/components/chat/MessageBubble.tsx.");
      }
      if (nested && map.files.some((file) => file.path.startsWith("scratch/"))) logged.push("The map includes ignored scratch files.");
      if (expectedHtml && htmlFiles.length === 0) logged.push("The site map contains no HTML files.");

      const fileLinks = [...imports.values()].reduce((total, targets) => total + targets.size, 0);
      const linkedFiles = map.files.filter((file) => file.fanIn > 0 || file.fanOut > 0).length;
      const isolatedParts = map.parts.filter((part) => !map.edges.some((edge) => edge.source === part.id || edge.target === part.id)).length;
      const tracked = await gitSafe(["-c", "core.fsmonitor=false", "ls-files", "-z", "--stage", "--", "."], root);
      const byExtension = new Map<string, [number, number]>();
      const indexed = new Set(overview.files.map((file) => toRel(root, file.file_path)));
      const trackedFiles = new Set(tracked.stdout.split("\0").filter((row) => /^100(?:644|755) /.test(row))
        .map((row) => row.slice(row.indexOf("\t") + 1)));
      for (const file of trackedFiles) {
        const ext = path.posix.extname(file).toLowerCase() || "(none)";
        const counts = byExtension.get(ext) ?? [0, 0];
        counts[0]++;
        if (indexed.has(file)) counts[1]++;
        byExtension.set(ext, counts);
      }
      const extensions = [...byExtension].sort((a, b) => b[1][0] - a[1][0])
        .map(([ext, [total, covered]]) => [ext, total, covered]);
      summary.push([path.basename(root), overview.fileCount, map.files.length, linkedFiles, fileLinks, map.edges.length, isolatedParts, logged.length]);

      sections.push(`<section><h2>${escapeHtml(path.basename(root))}</h2><p><code>${escapeHtml(root)}</code></p>
<p>${overview.fileCount} indexed files · ${map.files.length} mapped files · ${htmlFiles.length} HTML files · ${map.edges.length} directed part links</p>
<p>${((performance.now() - started) / 1000).toFixed(2)} seconds total · ${warmSeconds} seconds for warm reindex · ${logged.length} errors</p>
${map.cppIncludes ? `<p>C and C++ includes: ${map.cppIncludes.resolved} linked · ${map.cppIncludes.unresolved} unresolved</p>
${map.cppIncludes.examples.length ? `<details><summary>Examples of unresolved includes</summary>
${table(["File", "Include"], map.cppIncludes.examples.map((item) => [item.from, item.include]))}</details>` : ""}` : ""}
${logged.length ? `<pre>${escapeHtml(logged.join("\n"))}</pre>` : ""}
<p>${linkedFiles} connected files · ${fileLinks} file links · ${isolatedParts} isolated parts</p>
${tracked.status === 0 ? `<details><summary>Tracked file coverage by extension</summary>
${table(["Extension", "Tracked files", "Indexed tracked files"], extensions)}</details>` : "<p>Git file inventory unavailable.</p>"}
<h3>Parts</h3>${table(["Part", "Files", "Lines"], map.parts.map((part) => [part.label, part.files, part.lines]))}
${htmlFiles.length ? `<details><summary>Indexed HTML files</summary><ul>${htmlFiles.map((file) => `<li>${escapeHtml(file.path)}</li>`).join("")}</ul></details>` : ""}
<h3>Imports between parts</h3>${table(["Importer", "Dependency", "Imports", "File-level cycle"], map.edges.map((edge) => [edge.source, edge.target, edge.weight, edge.cycle ? "Yes" : ""]))}</section>`);
    } catch (error) {
      logged.push(String(error));
      summary.push([path.basename(root), "—", "—", "—", "—", "—", "—", logged.length]);
      sections.push(`<section><h2>${escapeHtml(root)}</h2><pre>${escapeHtml(logged.join("\n"))}</pre></section>`);
    } finally {
      failures.push(...logged);
      spy.mockRestore();
      db.close();
    }
  }

  const output = process.env.CAIRN_INDEX_REPORT ?? path.join(mkdtempSync(path.join(tmpdir(), "cairn-index-")), "report.html");
  writeFileSync(output, `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Cairn indexer report</title>
<style>
  :root { color-scheme: light dark; } body { font: 1rem/1.5 system-ui, sans-serif; margin: 2rem auto; padding: 0 1rem; max-width: 65rem; }
  section { margin-block: 2.5rem; } table { border-collapse: collapse; width: 100%; } th, td { padding: .4rem .75rem; border-bottom: 1px solid GrayText; text-align: left; overflow-wrap: anywhere; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
<h1>Cairn indexer report</h1><p>Production indexer and Parts map builder, run against isolated SQLite databases.</p>
<p>File links connect resolved source dependencies. Parts links collapse file links across part boundaries. Tracked files can be excluded by type, generated-file rules, or working-tree state.</p>
${table(["Repository", "Indexed", "Mapped", "Connected files", "File links", "Part links", "Isolated parts", "Errors"], summary)}
${sections.join("\n")}
</html>`);
  console.info(`Indexer report: ${output}`);
  expect(failures).toEqual([]);
}, 600_000);
