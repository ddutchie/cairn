import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import BetterSqlite3 from "better-sqlite3";
import type Database from "better-sqlite3";
import { applySchema } from "../db/schema";
import * as q from "../db/queries";
import { git } from "./git-exec";
import { indexCodebase, reindexFile, scanSymbols, parseFile, walkDir, isIgnoredDir, isGeneratedOrMinifiedSource } from "./codebase-index";

let tmpDir: string;
let db: Database.Database;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-codebase-test-"));
  db = new BetterSqlite3(":memory:");
  applySchema(db);
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("Codebase Semantic Indexer", () => {
  it("finds fallback TypeScript declarations and skips nested Swift and Lua comments", () => {
    for (const ext of [".mts", ".cts"]) {
      expect(scanSymbols("export function bootstrap() {}", ext).map((symbol) => symbol.name)).toEqual(["bootstrap"]);
    }
    expect(scanSymbols("/* outer /* inner */\nstruct Hidden {}\n*/\nstruct Visible {}", ".swift")
      .map((symbol) => [symbol.name, symbol.line])).toEqual([["Visible", 4]]);
    expect(scanSymbols("--[=[ comment\nlocal function hidden() end\n]=]\nlocal function visible() end", ".lua")
      .map((symbol) => [symbol.name, symbol.line])).toEqual([["visible", 4]]);
  });

  describe("Directory Walker", () => {
    it("recursively finds files with supported extensions and ignores ignored directories", async () => {
      // Create subdirectories
      fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, "node_modules"), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, ".git"), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, ".venv"), { recursive: true });

      // Create files
      fs.writeFileSync(path.join(tmpDir, "src", "index.ts"), "const a = 1;");
      fs.writeFileSync(path.join(tmpDir, "src", "utils.js"), "const b = 2;");
      fs.writeFileSync(path.join(tmpDir, "node_modules", "package.ts"), "const c = 3;");
      fs.writeFileSync(path.join(tmpDir, ".git", "config.js"), "const d = 4;");
      fs.writeFileSync(path.join(tmpDir, ".venv", "dep.py"), "def library(): pass");
      fs.writeFileSync(path.join(tmpDir, "README.md"), "# Cairn");

      const files = (await walkDir(tmpDir)).map(f => path.relative(tmpDir, f));
      expect(files).toContain(path.join("src", "index.ts"));
      expect(files).toContain(path.join("src", "utils.js"));
      expect(files).toContain("README.md");
      expect(files).not.toContain(path.join("node_modules", "package.ts"));
      expect(files).not.toContain(path.join(".git", "config.js"));
      expect(files).not.toContain(path.join(".venv", "dep.py"));
    });

    it("skips dist-prefixed build output and packaged .app bundles", async () => {
      // Packaged Electron output — a full .app bundle full of minified JS —
      // plus other dist-* output dirs. None of these are source.
      fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, "dist-app", "mac", "Cairn.app", "Contents", "Resources"), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, "dist-electron"), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, "dist"), { recursive: true });

      fs.writeFileSync(path.join(tmpDir, "src", "app.ts"), "export const x = 1;");
      fs.writeFileSync(path.join(tmpDir, "dist-app", "mac", "Cairn.app", "Contents", "Resources", "bundle.js"), "var a=1;");
      fs.writeFileSync(path.join(tmpDir, "dist-electron", "main.js"), "var b=2;");
      fs.writeFileSync(path.join(tmpDir, "dist", "out.js"), "var c=3;");

      const files = (await walkDir(tmpDir)).map((f) => path.relative(tmpDir, f));
      expect(files).toEqual([path.join("src", "app.ts")]);
    });

    it("isIgnoredDir matches exact names, dist- prefixes and app bundles", () => {
      expect(isIgnoredDir("node_modules")).toBe(true);
      expect(isIgnoredDir("dist")).toBe(true);
      expect(isIgnoredDir("dist-app")).toBe(true);
      expect(isIgnoredDir("dist-electron")).toBe(true);
      expect(isIgnoredDir("dist-mcp")).toBe(true);
      expect(isIgnoredDir("Cairn.app")).toBe(true);
      expect(isIgnoredDir("Something.framework")).toBe(true);
      // Not ignored: legitimate source dirs, incl. a "distribution" folder that
      // isn't a dist-<x> build output.
      expect(isIgnoredDir("src")).toBe(false);
      expect(isIgnoredDir("distribution")).toBe(false);
      expect(isIgnoredDir("distances")).toBe(false);
    });

    it("skips generated / minified / vendored asset files", () => {
      // By name suffix.
      fs.writeFileSync(path.join(tmpDir, "mermaid-assets.ts"), "export const X = `...`;");
      fs.writeFileSync(path.join(tmpDir, "app.min.js"), "var a=1;");
      fs.writeFileSync(path.join(tmpDir, "types.d.ts"), "export type T = number;");
      // By explicit generated marker in the header.
      fs.writeFileSync(
        path.join(tmpDir, "generated-thing.ts"),
        "// AUTO-GENERATED by scripts/gen.js — do not edit by hand.\nexport function real() {}",
      );
      // By minification heuristic (one giant line, no newlines).
      fs.writeFileSync(path.join(tmpDir, "bundle-out.ts"), "export const B=" + "x".repeat(2000) + ";");
      // A normal source file that must NOT be skipped.
      fs.writeFileSync(path.join(tmpDir, "real.ts"), "export function realFn() {\n  return 1;\n}\n");

      expect(isGeneratedOrMinifiedSource(path.join(tmpDir, "mermaid-assets.ts"))).toBe(true);
      expect(isGeneratedOrMinifiedSource(path.join(tmpDir, "app.min.js"))).toBe(true);
      expect(isGeneratedOrMinifiedSource(path.join(tmpDir, "types.d.ts"))).toBe(true);
      expect(isGeneratedOrMinifiedSource(path.join(tmpDir, "generated-thing.ts"))).toBe(true);
      expect(isGeneratedOrMinifiedSource(path.join(tmpDir, "bundle-out.ts"))).toBe(true);
      expect(isGeneratedOrMinifiedSource(path.join(tmpDir, "real.ts"))).toBe(false);

      // And the walker excludes them end-to-end.
      const walked = walkDir(tmpDir);
      return walked.then((files) => {
        const names = files.map((f) => path.basename(f));
        expect(names).toContain("real.ts");
        expect(names).not.toContain("mermaid-assets.ts");
        expect(names).not.toContain("generated-thing.ts");
        expect(names).not.toContain("bundle-out.ts");
        expect(names).not.toContain("types.d.ts");
      });
    });
  });

  describe("File Symbol Parsers", () => {
    it("parses TypeScript symbols and docstrings", () => {
      const tsFile = path.join(tmpDir, "sample.ts");
      fs.writeFileSync(tsFile, `
        /**
         * Enclosing helper class
         */
        export class MyIndexer {
          // A basic property
          private version = 1;

          /**
           * Does some work
           */
          async index(path: string): Promise<boolean> {
            return true;
          }
        }

        // Inline function
        function runLoop() {
          console.log("running");
        }
      `);

      const symbols = parseFile(tsFile);
      expect(symbols).toHaveLength(3);

      const cls = symbols.find(s => s.name === "MyIndexer");
      expect(cls).toBeDefined();
      expect(cls!.kind).toBe("class");
      expect(cls!.docstring).toBe("Enclosing helper class");

      const method = symbols.find(s => s.name === "index");
      expect(method).toBeDefined();
      expect(method!.kind).toBe("method");
      expect(method!.docstring).toBe("Does some work");

      const fn = symbols.find(s => s.name === "runLoop");
      expect(fn).toBeDefined();
      expect(fn!.kind).toBe("function");
    });

    it("does not extract language keywords / built-ins as symbols", () => {
      // Constructs whose parsed 'name' collides with a keyword/built-in must be
      // dropped, otherwise they pollute the index (and show up as bogus
      // 'calls / uses' targets in the Architecture view).
      const f = path.join(tmpDir, "keywords.ts");
      fs.writeFileSync(f, `
        function string() { return 1; }
        function return_() { return 2; }
        class function {}
        const real = () => {};
        function properName() { return 3; }
      `);
      const names = parseFile(f).map((s) => s.name);
      expect(names).not.toContain("string");
      expect(names).not.toContain("function");
      expect(names).not.toContain("return");
      // Legitimately-named symbols are still extracted.
      expect(names).toContain("properName");
    });

    it("captures exported const/type/interface/enum declarations", () => {
      // Regression for the v2.5.0 dogfooding finding: the indexer previously
      // only captured functions/classes/methods, so exported data bindings like
      // TOOL_SCHEMAS (a const object) and type aliases were invisible to the
      // codebase-navigation tools.
      const f = path.join(tmpDir, "registry.ts");
      fs.writeFileSync(f, `
        export const TOOL_SCHEMAS = {
          get_note: { description: "read a note" },
        };
        export const MCP_TOOLS: string[] = ["get_note"];
        export type ToolName = keyof typeof TOOL_SCHEMAS;
        export interface ToolDef { name: string; }
        export enum ToolKind { Read, Write }
        export const doThing = (x: number) => x + 1;
        function localHelper() { return 1; }
        const notExported = { a: 1 };
      `);
      const symbols = parseFile(f);
      const byName = new Map(symbols.map((s) => [s.name, s.kind]));

      expect(byName.get("TOOL_SCHEMAS")).toBe("variable");
      expect(byName.get("MCP_TOOLS")).toBe("variable");
      expect(byName.get("ToolName")).toBe("type");
      expect(byName.get("ToolDef")).toBe("interface");
      expect(byName.get("ToolKind")).toBe("enum");
      // Arrow functions are still classified as functions, not variables.
      expect(byName.get("doThing")).toBe("function");
      expect(byName.get("localHelper")).toBe("function");
      // Non-exported bindings must NOT flood the index.
      expect(byName.has("notExported")).toBe(false);
    });

    it("parses Python symbols with indentation-based methods", () => {
      const pyFile = path.join(tmpDir, "sample.py");
      fs.writeFileSync(pyFile, `
# Enclosing user module
class UserSession:
    # Constructor
    def __init__(self, name):
        self.name = name

    def get_name(self):
        return self.name

# Top-level helper function
def format_username(user):
    return user.get_name()
      `);

      const symbols = parseFile(pyFile);
      expect(symbols).toHaveLength(4);

      const cls = symbols.find(s => s.name === "UserSession");
      expect(cls!.kind).toBe("class");
      expect(cls!.docstring).toBe("Enclosing user module");

      const init = symbols.find(s => s.name === "__init__");
      expect(init!.kind).toBe("method");

      const getName = symbols.find(s => s.name === "get_name");
      expect(getName!.kind).toBe("method");

      const formatUser = symbols.find(s => s.name === "format_username");
      expect(formatUser!.kind).toBe("function");
    });

    it("parses C++ symbols and docstrings", () => {
      const cppFile = path.join(tmpDir, "sample.cpp");
      fs.writeFileSync(cppFile, `
        // Enclosing parser class
        class CodeIndexer {
          public:
            // Does index work
            void index(std::string path) {
              // implementation
            }
        };

        // Struct definition
        struct Item {
          int id;
        };

        // Top level function
        int main() {
          return 0;
        }
      `);

      const symbols = parseFile(cppFile);
      expect(symbols).toHaveLength(4);

      const cls = symbols.find(s => s.name === "CodeIndexer");
      expect(cls).toBeDefined();
      expect(cls!.kind).toBe("class");
      expect(cls!.docstring).toBe("Enclosing parser class");

      const method = symbols.find(s => s.name === "index");
      expect(method).toBeDefined();
      expect(method!.kind).toBe("method");
      expect(method!.docstring).toBe("Does index work");

      const item = symbols.find(s => s.name === "Item");
      expect(item).toBeDefined();
      expect(item!.kind).toBe("struct");

      const fn = symbols.find(s => s.name === "main");
      expect(fn).toBeDefined();
      expect(fn!.kind).toBe("function");
    });

    it("parses Java/C# symbols and docstrings", () => {
      const javaFile = path.join(tmpDir, "Sample.java");
      fs.writeFileSync(javaFile, `
        /**
         * Enclosing Java Class
         */
        public class SampleClass {
          // Inner helper method
          public void runTask(int count) {
            // work
          }
        }
      `);

      const symbols = parseFile(javaFile);
      expect(symbols).toHaveLength(2);

      const cls = symbols.find(s => s.name === "SampleClass");
      expect(cls).toBeDefined();
      expect(cls!.kind).toBe("class");
      expect(cls!.docstring).toBe("Enclosing Java Class");

      const method = symbols.find(s => s.name === "runTask");
      expect(method).toBeDefined();
      expect(method!.kind).toBe("method");
      expect(method!.docstring).toBe("Inner helper method");
    });

    it("parses Ruby symbols", () => {
      const rbFile = path.join(tmpDir, "sample.rb");
      fs.writeFileSync(rbFile, `
        # Main controller
        class UserController
          def index
            # home
          end
        end
      `);

      const symbols = parseFile(rbFile);
      expect(symbols).toHaveLength(2);

      const cls = symbols.find(s => s.name === "UserController");
      expect(cls).toBeDefined();
      expect(cls!.kind).toBe("class");
      expect(cls!.docstring).toBe("Main controller");

      const method = symbols.find(s => s.name === "index");
      expect(method).toBeDefined();
      expect(method!.kind).toBe("method");
    });

    it("parses Shell symbols", () => {
      const shFile = path.join(tmpDir, "script.sh");
      fs.writeFileSync(shFile, `
        # Helper function
        deploy_app() {
          echo "deploying"
        }
      `);

      const symbols = parseFile(shFile);
      expect(symbols).toHaveLength(1);

      const fn = symbols.find(s => s.name === "deploy_app");
      expect(fn).toBeDefined();
      expect(fn!.kind).toBe("function");
      expect(fn!.docstring).toBe("Helper function");
    });
  });

  describe("Call Graph / Relation Building & Incremental Sync", () => {
    it("keeps the nested file identity and removes ignored descendants from the parent index", async () => {
      await git(["init", "-q"], tmpDir);
      const nested = path.join(tmpDir, "mobile");
      fs.mkdirSync(nested);
      const source = path.join(nested, "screen.ts");
      fs.writeFileSync(source, "export function screen() {}");
      await indexCodebase(db, nested);
      const id = q.getCodebaseFileByPath(db, source)?.id;
      expect(id).toBeDefined();

      await indexCodebase(db, tmpDir);
      expect(q.getCodebaseFileByPath(db, source)).toMatchObject({ id, root_path: nested });
      expect(q.getCodebaseMapRows(db, tmpDir).files.map((file) => file.id)).toContain(id);
      expect(q.getCodebaseFileSymbols(db, source).map((symbol) => symbol.name)).toEqual(["screen"]);
      fs.writeFileSync(source, "export function updatedScreen() {}");
      expect(await reindexFile(db, tmpDir, source)).toBe(true);
      expect(q.getCodebaseFileByPath(db, source)).toMatchObject({ id, root_path: nested });
      expect(q.getCodebaseFileSymbols(db, source).map((symbol) => symbol.name)).toEqual(["updatedScreen"]);

      fs.writeFileSync(path.join(tmpDir, ".gitignore"), "/mobile/\n");
      await indexCodebase(db, tmpDir);
      expect(q.getCodebaseFileByPath(db, source)).toBeUndefined();
      expect(db.pragma("foreign_key_check")).toEqual([]);
    });

    it("indexes initialized Git submodules and respects their ignore rules", async () => {
      await git(["init", "-q"], tmpDir);
      const submodule = path.join(tmpDir, "deps", "local");
      fs.mkdirSync(submodule, { recursive: true });
      await git(["init", "-q"], submodule);
      fs.writeFileSync(path.join(submodule, "module.ts"), "export const moduleValue = 1;");
      fs.writeFileSync(path.join(submodule, ".gitignore"), "ignored.ts\n");
      fs.writeFileSync(path.join(submodule, "ignored.ts"), "export const ignored = 1;");
      await git(["add", "module.ts"], submodule);
      await git(["-c", "user.name=Cairn Test", "-c", "user.email=test@example.test", "-c", "commit.gpgsign=false", "commit", "-qm", "Fixture"], submodule);
      const head = await git(["rev-parse", "HEAD"], submodule);
      await git(["update-index", "--add", "--cacheinfo", `160000,${head},deps/local`], tmpDir);

      await indexCodebase(db, tmpDir);
      expect(q.getCodebaseFilesByRoot(db, tmpDir).map((file) => file.file_path)).toEqual([path.join(submodule, "module.ts")]);
      await indexCodebase(db, tmpDir);
      expect(await reindexFile(db, tmpDir, path.join(submodule, "ignored.ts"))).toBe(false);
      expect(q.getCodebaseFilesByRoot(db, tmpDir)).toHaveLength(1);
    });

    it("keeps the previous index when Git cannot enumerate the checkout", async () => {
      await git(["init", "-q"], tmpDir);
      const source = path.join(tmpDir, "source.ts");
      fs.writeFileSync(source, "export const value = 1;");
      await git(["add", "source.ts"], tmpDir);
      await indexCodebase(db, tmpDir);
      fs.writeFileSync(path.join(tmpDir, ".git", "index"), "invalid");
      await expect(indexCodebase(db, tmpDir)).rejects.toThrow("The previous index was kept");
      expect(q.getCodebaseFileByPath(db, source)).toBeDefined();
    });

    it("removes a file when it becomes generated during single-file reindex", async () => {
      const source = path.join(tmpDir, "source.ts");
      fs.writeFileSync(source, "export const value = 1;");
      await indexCodebase(db, tmpDir);
      fs.writeFileSync(source, "// @generated\nexport const value = 2;");
      expect(await reindexFile(db, tmpDir, source)).toBe(false);
      expect(q.getCodebaseFileByPath(db, source)).toBeUndefined();
    });

    it("prunes newly ignored files and keeps tracked and non-ignored local code", async () => {
      await git(["init", "-q"], tmpDir);
      const tracked = path.join(tmpDir, "tracked.ts");
      const local = path.join(tmpDir, "local.ts");
      const scratch = path.join(tmpDir, "scratch", "experiment.ts");
      fs.mkdirSync(path.dirname(scratch));
      for (const file of [tracked, local, scratch]) fs.writeFileSync(file, "export const sample = 1;");
      await git(["add", "tracked.ts"], tmpDir);
      await indexCodebase(db, tmpDir);
      expect(q.getCodebaseFilesByRoot(db, tmpDir)).toHaveLength(3);

      fs.writeFileSync(path.join(tmpDir, ".gitignore"), "/scratch/\n/tracked.ts\n");
      const phases: string[] = [];
      await indexCodebase(db, tmpDir, { onProgress: (progress) => phases.push(progress.phase) });
      expect(phases[0]).toBe("discovering");
      expect(phases).toContain("indexing");
      expect(phases.at(-1)).toBe("linking");
      expect(q.getCodebaseFilesByRoot(db, tmpDir).map((file) => file.file_path).sort()).toEqual([local, tracked]);
      expect(await reindexFile(db, tmpDir, scratch)).toBe(false);
      expect(await reindexFile(db, tmpDir, tracked)).toBe(true);
    });

    it("populates files, symbols, relations, and performs incremental scanning", async () => {
      fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
      const mainFile = path.join(tmpDir, "src", "main.ts");
      const helperFile = path.join(tmpDir, "src", "helper.ts");

      fs.writeFileSync(mainFile, `
        function main() {
          const res = helper();
          console.log(res);
        }
      `);

      fs.writeFileSync(helperFile, `
        /**
         * Simple helper
         */
        export function helper() {
          return "hello";
        }
      `);

      // 1. Initial Scan
      await indexCodebase(db, tmpDir);

      // Verify files indexed
      const dbFiles = q.getCodebaseFilesByRoot(db, tmpDir);
      expect(dbFiles).toHaveLength(2);

      // Verify symbols indexed
      const mainSyms = q.getCodebaseFileSymbols(db, mainFile);
      expect(mainSyms).toHaveLength(1);
      expect(mainSyms[0].name).toBe("main");

      const helperSyms = q.getCodebaseFileSymbols(db, helperFile);
      expect(helperSyms).toHaveLength(1);
      expect(helperSyms[0].name).toBe("helper");
      expect(helperSyms[0].docstring).toBe("Simple helper");

      // Verify call relations resolved
      const rels = q.getCodebaseRelations(db, "helper", tmpDir);
      expect(rels.incoming).toHaveLength(1);
      expect(rels.incoming[0].source_name).toBe("main");
      expect(rels.incoming[0].source_file).toBe(mainFile);

      // 2. Incremental Scan (no changes)
      // Modify helper file without changing length or mtime significantly, or just run scan again
      const initialIndexedAt = dbFiles[0].indexed_at;
      await indexCodebase(db, tmpDir);

      const dbFilesAfter = q.getCodebaseFilesByRoot(db, tmpDir);
      expect(dbFilesAfter[0].indexed_at).toBe(initialIndexedAt); // unchanged because hash matched

      // 3. File modified scan
      // Let's modify helper.ts
      fs.writeFileSync(helperFile, `
        /**
         * Updated simple helper
         */
        export function helper() {
          return "world";
        }
      `);

      await indexCodebase(db, tmpDir);

      const dbFilesUpdated = q.getCodebaseFilesByRoot(db, tmpDir);
      const helperDbFile = dbFilesUpdated.find(f => f.file_path === helperFile);
      expect(helperDbFile!.indexed_at).not.toBe(initialIndexedAt); // updated!

      const helperSymsUpdated = q.getCodebaseFileSymbols(db, helperFile);
      expect(helperSymsUpdated[0].docstring).toBe("Updated simple helper");
    });

    it("reindexFile incrementally updates a single file's symbols + relations", async () => {
      fs.mkdirSync(path.join(tmpDir, "src"), { recursive: true });
      const mainFile = path.join(tmpDir, "src", "main.ts");
      const helperFile = path.join(tmpDir, "src", "helper.ts");
      fs.writeFileSync(mainFile, `function main() {\n  return helper();\n}\n`);
      fs.writeFileSync(helperFile, `export function helper() {\n  return 1;\n}\n`);
      await indexCodebase(db, tmpDir);

      const { reindexFile } = await import("./codebase-index");

      // Add a new symbol + a call to helper, then reindex ONLY main.ts.
      fs.writeFileSync(
        mainFile,
        `function main() {\n  return helper();\n}\nfunction extra() {\n  return helper();\n}\n`,
      );
      const changed = await reindexFile(db, tmpDir, mainFile);
      expect(changed).toBe(true);

      const mainSyms = q.getCodebaseFileSymbols(db, mainFile).map((s) => s.name).sort();
      expect(mainSyms).toEqual(["extra", "main"]);

      // helper is now referenced from two symbols in main.ts.
      const rels = q.getCodebaseRelations(db, "helper", tmpDir);
      expect(rels.incoming.map((r) => r.source_name).sort()).toEqual(["extra", "main"]);
    });

    it("reindexFile drops a file that was deleted from disk", async () => {
      const f = path.join(tmpDir, "gone.ts");
      fs.writeFileSync(f, `export function willVanish() { return 1; }\n`);
      await indexCodebase(db, tmpDir);
      expect(q.getCodebaseFileByPath(db, f)).toBeDefined();

      const { reindexFile } = await import("./codebase-index");
      fs.rmSync(f);
      const changed = await reindexFile(db, tmpDir, f);
      expect(changed).toBe(false);
      expect(q.getCodebaseFileByPath(db, f)).toBeUndefined();
    });

    it("force:true re-parses even when file content is unchanged (repairs a stale index)", async () => {
      const f = path.join(tmpDir, "reg.ts");
      fs.writeFileSync(f, `export const REGISTRY = { a: 1 };\n`);
      await indexCodebase(db, tmpDir);
      expect(q.getCodebaseFileSymbols(db, f).map((s) => s.name)).toContain("REGISTRY");

      // Simulate a stale index left by an OLD parser: wipe this file's symbols
      // WITHOUT touching the file on disk. A normal reindex would skip it
      // (hash unchanged); force must re-parse and restore the symbol.
      const dbFile = q.getCodebaseFileByPath(db, f)!;
      q.clearCodebaseFileData(db, dbFile.id);
      expect(q.getCodebaseFileSymbols(db, f)).toHaveLength(0);

      await indexCodebase(db, tmpDir); // no-op: content hash matches
      expect(q.getCodebaseFileSymbols(db, f)).toHaveLength(0);

      await indexCodebase(db, tmpDir, { force: true }); // rebuild
      expect(q.getCodebaseFileSymbols(db, f).map((s) => s.name)).toContain("REGISTRY");
    });
  });
});
