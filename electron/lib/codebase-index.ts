import * as fs from "fs";
import * as path from "path";
import type Database from "better-sqlite3";
import * as q from "../db/queries";
import { newId } from "../db/utils";
import { resolveWithinRoot } from "../ipc/path-safety";
import { gitSafe } from "./git-exec";
import type { CodebaseIndexProgress } from "../../shared/types/codebase";
import { clearCodebaseMapCache, toRel } from "./codebase-map/build";
import {
  PARSER_VERSION, SUPPORTED_EXTENSIONS, fileMapData, isGeneratedOrMinifiedSource, isIgnoredDir,
  parseFileContent, walkDir, REJECTED_RELATION_TARGETS, type ExtractedSymbol,
} from "./codebase-parse";

/**
 * The shape hash a file's descriptions should move to: set when the file's
 * content is unchanged (same size and mtime) and only the parser version moved,
 * so a parser upgrade doesn't mark every description out of date.
 */
function parserOnlyChange(previous: { hash: string; shape_hash?: string | null } | undefined, stat: fs.Stats): string | null {
  if (!previous?.shape_hash) return null;
  return previous.hash.startsWith(`${stat.size}-${stat.mtimeMs}-p`) ? previous.shape_hash : null;
}

function carryAnnotations(db: Database.Database, root: string, filePath: string, fromHash: string | null, toHash: string): void {
  if (fromHash && fromHash !== toHash) q.carryCodebaseAnnotationShape(db, root, toRel(root, filePath), fromHash, toHash);
}

function gitWorktree(dir: string): string | null {
  for (;;) {
    if (fs.existsSync(path.join(dir, ".git"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

async function discoverFiles(root: string): Promise<string[]> {
  const [tracked, untracked] = await Promise.all([
    gitSafe(["-c", "core.fsmonitor=false", "ls-files", "-z", "--stage", "--", "."], root),
    gitSafe(["-c", "core.fsmonitor=false", "ls-files", "-z", "--others", "--exclude-standard", "--", "."], root),
  ]);
  if (tracked.status !== 0 || untracked.status !== 0) {
    if (!gitWorktree(root)) return walkDir(root);
    throw new Error("Could not list source files in the Git working tree. The previous index was kept.");
  }

  const files = new Set(untracked.stdout.split("\0"));
  const submodules = new Set<string>();
  for (const entry of tracked.stdout.split("\0")) {
    const tab = entry.indexOf("\t");
    if (tab < 0) continue;
    const relative = entry.slice(tab + 1);
    if (entry.startsWith("160000 ")) submodules.add(relative);
    else files.add(relative);
  }
  const candidates = [...files].filter((file) => SUPPORTED_EXTENSIONS.has(path.extname(file).toLowerCase())
    && !file.split("/").some(isIgnoredDir)).map((file) => path.join(root, file));
  for (const relative of submodules) {
    if (relative.split("/").some(isIgnoredDir)) continue;
    const dir = resolveWithinRoot(root, relative);
    if (!dir) continue;
    const stat = await fs.promises.lstat(dir).catch(() => null);
    if (stat?.isDirectory() && fs.existsSync(path.join(dir, ".git"))) {
      candidates.push(...await discoverFiles(dir));
    }
  }
  return candidates;
}

type IndexOptions = { force?: boolean; onProgress?: (progress: CodebaseIndexProgress) => void };

const indexWrites = new WeakMap<Database.Database, Promise<void>>();

// Overlapping roots can share file rows and symbol relations.
async function queueIndexWrite<T>(db: Database.Database, run: () => Promise<T>): Promise<T> {
  const result = (indexWrites.get(db) ?? Promise.resolve()).then(run);
  const tail = result.then(() => {}, () => {});
  indexWrites.set(db, tail);
  try {
    return await result;
  } finally {
    if (indexWrites.get(db) === tail) indexWrites.delete(db);
  }
}

export function indexCodebase(db: Database.Database, rootPath: string, opts: IndexOptions = {}): Promise<void> {
  const root = path.resolve(rootPath);
  return queueIndexWrite(db, async () => {
    await scanCodebase(db, root, opts);
    clearCodebaseMapCache(root);
  });
}

async function scanCodebase(db: Database.Database, absoluteRoot: string, opts: IndexOptions): Promise<void> {
  
  // 1. Walk files
  opts.onProgress?.({ phase: "discovering" });
  const files = await discoverFiles(absoluteRoot);
  const filePathsSet = new Set(files);
  const realRoot = files.length > 0 ? await fs.promises.realpath(absoluteRoot) : absoluteRoot;
  
  // The parent overview includes nested indexes, so reconcile those paths too.
  const dbFiles = q.getCodebaseFilesByRoot(db, absoluteRoot, true);
  const previous = new Map(dbFiles.map((file) => [file.file_path, file]));
  db.transaction(() => {
    for (const file of dbFiles) {
      if (!filePathsSet.has(file.file_path)) q.deleteCodebaseFile(db, file.id);
    }
  })();

  const filesToScan: string[] = [];
  
  const saveFileSymbolsTx = db.transaction((filePath: string, hash: string, symbols: ExtractedSymbol[], mapData: ReturnType<typeof fileMapData>, carryFrom: string | null) => {
    const { id: fileId } = q.upsertCodebaseFile(db, {
      id: newId(), rootPath: absoluteRoot, filePath, hash,
    });
    q.clearCodebaseFileData(db, fileId);
    for (const sym of symbols) {
      q.insertCodebaseSymbol(db, {
        id: newId(),
        fileId,
        name: sym.name,
        kind: sym.kind,
        line: sym.line,
        signature: sym.signature,
        docstring: sym.docstring
      });
    }
    q.setCodebaseFileMapData(db, fileId, mapData);
    carryAnnotations(db, absoluteRoot, filePath, carryFrom, mapData.shapeHash);
  });
  
  // 3. Process each file on disk
  let nextUpdate = 0;
  for (const [completed, filePath] of files.entries()) {
    if (opts.onProgress && Date.now() >= nextUpdate) {
      opts.onProgress({ phase: "indexing", completed, total: files.length });
      nextUpdate = Date.now() + 100;
    }
    let stat: fs.Stats;
    let realFile: string;
    try {
      stat = await fs.promises.lstat(filePath);
      realFile = await fs.promises.realpath(filePath);
    } catch (error) {
      const missing = previous.get(filePath);
      const code = (error as NodeJS.ErrnoException).code;
      if (missing && (code === "ENOENT" || code === "ENOTDIR")) q.deleteCodebaseFile(db, missing.id);
      continue;
    }
    // Git can list a tracked path whose working-tree parent became a symlink.
    if (!stat.isFile() || realFile !== path.resolve(realRoot, path.relative(absoluteRoot, filePath))
      || isGeneratedOrMinifiedSource(realFile)) {
      const removed = previous.get(filePath);
      if (removed) q.deleteCodebaseFile(db, removed.id);
      continue;
    }
    
    const hash = `${stat.size}-${stat.mtimeMs}-p${PARSER_VERSION}`;
    const dbFile = previous.get(filePath);
    
    if (opts.force || dbFile?.hash !== hash) {
      try {
        const content = await fs.promises.readFile(filePath, "utf-8");
        const ext = path.extname(filePath).toLowerCase();
        const symbols = parseFileContent(content, ext);
        saveFileSymbolsTx(filePath, hash, symbols, fileMapData(content, ext, symbols, toRel(absoluteRoot, filePath)), parserOnlyChange(previous.get(filePath), stat));
        filesToScan.push(filePath);
      } catch (err) {
        console.error(`[codebase-indexer] Failed to index file ${filePath}:`, err);
      }
    }

    // Yield to the event loop after every single file to guarantee Electron responsiveness
    await new Promise(resolve => setImmediate(resolve));
  }
  
  opts.onProgress?.({ phase: "linking" });
  // 4. Resolve Relations (Call Graph)
  const knownSymbolNames = new Set(q.getCodebaseSymbolNames(db, absoluteRoot));

  const saveFileRelationsTx = db.transaction((relations: Array<{ sourceId: string; targetName: string }>) => {
    for (const rel of relations) {
      q.insertCodebaseRelation(db, {
        sourceId: rel.sourceId,
        targetName: rel.targetName,
        type: "calls"
      });
    }
  });
  
  for (const filePath of filesToScan) {
    const dbFile = q.getCodebaseFileByPath(db, filePath);
    if (dbFile?.root_path !== absoluteRoot) continue;
    
    const fileSymbols = q.getCodebaseFileSymbols(db, filePath);
    if (fileSymbols.length === 0) continue;
    
    let content: string;
    try {
      content = await fs.promises.readFile(filePath, "utf-8");
    } catch {
      continue;
    }
    
    const lines = content.split(/\r?\n/);
    const fileRelations: Array<{ sourceId: string; targetName: string }> = [];
    
    for (let i = 0; i < lines.length; i++) {
      const lineNum = i + 1;
      const line = lines[i];
      
      let enclosingSymbol: typeof fileSymbols[0] | null = null;
      for (const sym of fileSymbols) {
        if (sym.line <= lineNum) {
          if (!enclosingSymbol || sym.line > enclosingSymbol.line) {
            enclosingSymbol = sym;
          }
        }
      }
      
      if (!enclosingSymbol) continue;

      // Only treat a name as a CALL/reference when it's actually invoked —
      // i.e. followed by `(` (optionally with whitespace). This excludes bare
      // variables, property values, type annotations and stray identifiers
      // that merely happen to share a name with a symbol (which previously
      // exploded the graph with false edges — e.g. `.status`, `row`, `p`, or
      // the vitest global `it`). We still guard against keywords and require a
      // known symbol name that isn't the enclosing symbol itself.
      const callRe = /([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
      let m: RegExpExecArray | null;
      while ((m = callRe.exec(line)) !== null) {
        const token = m[1];
        if (token.length < 3) continue; // skip 1–2 char names (p, b, ts, on…)
        if (REJECTED_RELATION_TARGETS.has(token)) continue;
        if (knownSymbolNames.has(token) && token !== enclosingSymbol.name) {
          fileRelations.push({
            sourceId: enclosingSymbol.id,
            targetName: token,
          });
        }
      }
    }
    
    if (fileRelations.length > 0) {
      try {
        saveFileRelationsTx(fileRelations);
      } catch (err) {
        console.error(`[codebase-indexer] Failed to save relations for ${filePath}:`, err);
      }
    }
    
    // Yield to the event loop after every single relation file scanned
    await new Promise(resolve => setImmediate(resolve));
  }
}

/** Extract this file's outgoing relations (call syntax → known symbol names). */
function extractFileRelations(
  content: string,
  fileSymbols: Array<{ id: string; name: string; line: number }>,
  knownSymbolNames: Set<string>,
): Array<{ sourceId: string; targetName: string }> {
  const lines = content.split(/\r?\n/);
  const out: Array<{ sourceId: string; targetName: string }> = [];
  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    let enclosing: { id: string; name: string; line: number } | null = null;
    for (const sym of fileSymbols) {
      if (sym.line <= lineNum && (!enclosing || sym.line > enclosing.line)) enclosing = sym;
    }
    if (!enclosing) continue;
    const callRe = /([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = callRe.exec(lines[i])) !== null) {
      const token = m[1];
      if (token.length < 3) continue;
      if (REJECTED_RELATION_TARGETS.has(token)) continue;
      if (knownSymbolNames.has(token) && token !== enclosing.name) {
        out.push({ sourceId: enclosing.id, targetName: token });
      }
    }
  }
  return out;
}

/**
 * Incrementally re-index a SINGLE file (used by the debounced auto-reindex on
 * save/change). Re-parses the file's symbols and its outgoing relations without
 * re-walking the whole tree — cheap enough to run on every save. Skipped for
 * ignored/generated files and unsupported extensions. Returns true if the file
 * was (re)indexed.
 */
export function reindexFile(db: Database.Database, rootPath: string, filePath: string): Promise<boolean> {
  const root = path.resolve(rootPath);
  const file = path.resolve(filePath);
  if (resolveWithinRoot(root, file) === null) return Promise.resolve(false);
  return queueIndexWrite(db, () => {
    const owner = q.getCodebaseFileByPath(db, file)?.root_path ?? root;
    return scanFile(db, owner, file);
  });
}

async function scanFile(db: Database.Database, absoluteRoot: string, absFile: string): Promise<boolean> {
  const ext = path.extname(absFile).toLowerCase();
  if (!SUPPORTED_EXTENSIONS.has(ext)) return false;

  const relative = path.relative(absoluteRoot, absFile);
  if (resolveWithinRoot(absoluteRoot, relative) === null) return false;
  const existing = q.getCodebaseFileByPath(db, absFile);
  if (existing && existing.root_path !== absoluteRoot) return false;

  let stat: fs.Stats;
  try {
    stat = await fs.promises.lstat(absFile);
    const realRoot = await fs.promises.realpath(absoluteRoot);
    const realFile = await fs.promises.realpath(absFile);
    if (!stat.isFile() || realFile !== path.resolve(realRoot, relative)) {
      if (existing) q.deleteCodebaseFile(db, existing.id);
      return false;
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (existing && (code === "ENOENT" || code === "ENOTDIR")) q.deleteCodebaseFile(db, existing.id);
    return false;
  }

  const gitRoot = gitWorktree(path.dirname(absFile));
  const ignoreResult = gitRoot
    ? await gitSafe(["-c", "core.fsmonitor=false", "check-ignore", "-q", "--", `./${toRel(gitRoot, absFile)}`], gitRoot)
    : null;
  if (ignoreResult && ignoreResult.status !== 0 && ignoreResult.status !== 1) return false;
  const ignored = relative.split(path.sep).some(isIgnoredDir) || ignoreResult?.status === 0;
  if (ignored || isGeneratedOrMinifiedSource(absFile)) {
    if (existing) q.deleteCodebaseFile(db, existing.id);
    return false;
  }

  let content: string;
  try {
    content = await fs.promises.readFile(absFile, "utf-8");
  } catch {
    return false;
  }

  const symbols = parseFileContent(content, ext);
  const hash = `${stat.size}-${stat.mtimeMs}-p${PARSER_VERSION}`;
  const mapData = fileMapData(content, ext, symbols, toRel(absoluteRoot, absFile));
  const carryFrom = existing?.root_path === absoluteRoot ? parserOnlyChange(existing, stat) : null;

  db.transaction(() => {
    const { id: fileId } = q.upsertCodebaseFile(db, { id: newId(), rootPath: absoluteRoot, filePath: absFile, hash });
    q.clearCodebaseFileData(db, fileId); // clears this file's symbols (+ cascades its relations)
    for (const sym of symbols) {
      q.insertCodebaseSymbol(db, {
        id: newId(), fileId, name: sym.name, kind: sym.kind,
        line: sym.line, signature: sym.signature, docstring: sym.docstring,
      });
    }
    q.setCodebaseFileMapData(db, fileId, mapData);
    carryAnnotations(db, absoluteRoot, absFile, carryFrom, mapData.shapeHash);
  })();

  // Recompute this file's outgoing relations against all known symbol names in
  // the root (so new calls to symbols elsewhere are captured).
  const allNames = new Set(
    (db.prepare(`
      SELECT DISTINCT s.name FROM codebase_symbols s
      JOIN codebase_files f ON s.file_id = f.id WHERE f.root_path = ?
    `).all(absoluteRoot) as Array<{ name: string }>).map((r) => r.name),
  );
  const fileSymbols = q.getCodebaseFileSymbols(db, absFile).map((s) => ({ id: s.id, name: s.name, line: s.line }));
  const relations = extractFileRelations(content, fileSymbols, allNames);
  if (relations.length > 0) {
    db.transaction(() => {
      for (const rel of relations) {
        q.insertCodebaseRelation(db, { sourceId: rel.sourceId, targetName: rel.targetName, type: "calls" });
      }
    })();
  }
  return true;
}


// The parsing API stays reachable from this module for existing importers.
export {
  declarationHead, fileMapData, isGeneratedOrMinifiedSource, isIgnoredDir,
  parseFile, parseFileContent, scanSymbols, walkDir,
} from "./codebase-parse";
export type { ExtractedSymbol } from "./codebase-parse";
