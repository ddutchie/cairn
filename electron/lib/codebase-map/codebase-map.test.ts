import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import type Database from "better-sqlite3";
import { makeDb } from "../../test-support/db";
import { declarationHead, fileMapData, indexCodebase, parseFileContent } from "../codebase-index";
import {
  buildJavaIndex, extractImports, parseJsonc, resolveImport, tsAliasesFrom, type ResolveContext,
} from "./imports";
import { assignParts, dependencyLayers, importPath, stronglyConnected, analyzeCodebase } from "./analyze";
import { annotateCodebase, buildCodebaseMap, clearCodebaseMapCache, unquoteGitPath } from "./build";
import { buildArchitectureGraph } from "./graph";
import { buildCodebaseFocus, UnknownFocusError } from "./focus";
import { codebase_annotate, codebase_map } from "../../mcp/tools/codebase";

function ctxFor(files: string[], aliases: ReturnType<typeof tsAliasesFrom> = null): ResolveContext {
  const dirFiles = new Map<string, string[]>();
  for (const f of files) {
    const d = path.posix.dirname(f) === "." ? "" : path.posix.dirname(f);
    if (!dirFiles.has(d)) dirFiles.set(d, []);
    dirFiles.get(d)!.push(f);
  }
  return { files: new Set(files), dirFiles, tsAliasesFor: () => aliases, goModules: [{ module: "example.com/app", dir: "" }], javaIndex: buildJavaIndex(files) };
}

describe("extractImports", () => {
  it("reads every JS/TS import form and skips commented ones", () => {
    const src = [
      'import a from "./a";',
      "import {",
      "  b,",
      "  c,",
      '} from "../b";',
      'import type { T } from "@/types";',
      'import "./side-effect";',
      'export * from "./re-export";',
      'const r = require("./req");',
      'const lazy = () => import("./lazy");',
      'const w = new Worker(new URL("./worker.ts", import.meta.url));',
      '// import gone from "./gone";',
      '/* import alsoGone from "./also-gone"; */',
      'obj.import("./not-an-import");',
    ].join("\n");
    expect(extractImports(src, ".ts")).toEqual([
      "./a", "../b", "@/types", "./side-effect", "./re-export", "./req", "./lazy", "./worker.ts",
    ]);
  });

  it("reads Python, Go, Rust, C, Ruby and Java imports", () => {
    expect(extractImports("from .models import User, Group\nimport os, app.util as u\nfrom . import views", ".py"))
      .toEqual([".models", "?.models.User", "?.models.Group", "os", "app.util", "?.views"]);
    expect(extractImports("from app.models import (\n    User,  # the account\n    Group as G,\n)\nimport app.util", ".py"))
      .toEqual(["app.models", "?app.models.User", "?app.models.Group", "app.util"]);
    expect(extractImports('import (\n  "fmt"\n  db "example.com/app/store"\n)\nimport "example.com/app/x"', ".go"))
      .toEqual(["fmt", "example.com/app/store", "example.com/app/x"]);
    expect(extractImports("mod parser;\npub mod lexer;\nuse crate::ast::Node;\nuse serde::Serialize;", ".rs"))
      .toEqual(["mod:parser", "mod:lexer", "crate::ast::Node", "serde::Serialize"]);
    expect(extractImports("use crate::{ast::Node, lexer::{self, Token as T}};\nuse std::io::*;", ".rs"))
      .toEqual(["crate::ast::Node", "crate::lexer", "crate::lexer::Token", "std::io"]);
    expect(extractImports('#include "util.h"\n#include <stdio.h>', ".cpp")).toEqual(["util.h", "cpp-angle:stdio.h"]);
    expect(extractImports("require_relative 'lib/thing'", ".rb")).toEqual(["lib/thing"]);
    expect(extractImports("import com.acme.Foo;\nimport static com.acme.Bar.baz;", ".java")).toEqual(["java:com.acme.Foo", "java:com.acme.Bar.baz"]);
  });
});

describe("resolveImport", () => {
  it("resolves relative paths, index files, ESM .js specifiers and tsconfig aliases", () => {
    const files = ["src/a.ts", "src/lib/index.ts", "src/lib/util.ts", "src/types.ts", "src/comp.tsx", "src/common.cts", "src/module.mts"];
    const aliases = tsAliasesFrom(parseJsonc('{ "compilerOptions": { "paths": { "@/*": ["./src/*"] }, }, // comment\n }'), "", null);
    const ctx = ctxFor(files, aliases);
    expect(resolveImport("src/a.ts", "./lib", ctx)).toEqual({ files: ["src/lib/index.ts"] });
    expect(resolveImport("src/a.ts", "./lib/util.js", ctx)).toEqual({ files: ["src/lib/util.ts"] });
    expect(resolveImport("src/a.ts", "./common.cjs", ctx)).toEqual({ files: ["src/common.cts"] });
    expect(resolveImport("src/a.ts", "./module.mjs", ctx)).toEqual({ files: ["src/module.mts"] });
    expect(resolveImport("src/a.ts", "./lib/util.mjs", ctx)).toEqual({ files: [] });
    expect(resolveImport("src/lib/util.ts", "../comp", ctx)).toEqual({ files: ["src/comp.tsx"] });
    expect(resolveImport("src/a.ts", "@/types", ctx)).toEqual({ files: ["src/types.ts"] });
    expect(resolveImport("src/a.ts", "@/missing", ctx)).toEqual({ files: [] });
    expect(resolveImport("src/a.ts", "@scope/pkg/deep", ctx)).toEqual({ files: [], external: "@scope/pkg" });
    expect(resolveImport("src/a.ts", "react", ctx)).toEqual({ files: [], external: "react" });
    expect(resolveImport("src/a.ts", "node:fs", ctx)).toEqual({ files: [] });
    expect(resolveImport("src/a.ts", "path", ctx)).toEqual({ files: [] });
    expect(resolveImport("src/a.ts", "../../outside", ctx)).toEqual({ files: [] });
  });

  it("resolves Python, Go, Rust and Java", () => {
    const ctx = ctxFor([
      "app/__init__.py", "app/models.py", "app/views.py", "app/util/__init__.py",
      "store/db.go", "store/db_test.go", "main.go",
      "src/main.rs", "src/parser.rs", "src/ast/mod.rs",
      "java/com/acme/Foo.java",
    ]);
    expect(resolveImport("app/views.py", ".models", ctx)).toEqual({ files: ["app/models.py"] });
    expect(resolveImport("app/views.py", "?.models.User", ctx)).toEqual({ files: [] });
    expect(resolveImport("app/views.py", "?numpy.linalg", ctx)).toEqual({ files: [] });
    expect(resolveImport("app/__init__.py", "?.views", ctx)).toEqual({ files: ["app/views.py"] });
    expect(resolveImport("app/views.py", "app.util", ctx)).toEqual({ files: ["app/util/__init__.py"] });
    expect(resolveImport("app/views.py", "numpy", ctx)).toEqual({ files: [], external: "numpy" });
    expect(resolveImport("app/views.py", "os.path", ctx)).toEqual({ files: [] });
    expect(resolveImport("main.go", "example.com/app/store", ctx)).toEqual({ files: ["store/db.go"] });
    expect(resolveImport("main.go", "fmt", ctx)).toEqual({ files: [] });
    expect(resolveImport("src/main.rs", "mod:parser", ctx)).toEqual({ files: ["src/parser.rs"] });
    expect(resolveImport("src/parser.rs", "crate::ast::Node", ctx)).toEqual({ files: ["src/ast/mod.rs"] });
    expect(resolveImport("java/com/acme/Bar.java", "java:com.acme.Foo", ctx)).toEqual({ files: ["java/com/acme/Foo.java"] });
  });
});

describe("tsconfig aliases", () => {
  it("resolves paths without baseUrl against the config that sets them", () => {
    const parent = tsAliasesFrom({ compilerOptions: { paths: { "@/*": ["./src/*"] } } }, "", null);
    expect(parent?.baseDir).toBe("");
    const child = tsAliasesFrom({ compilerOptions: { paths: { "~/*": ["./lib/*"] } } }, "pkg", parent);
    expect(child?.baseDir).toBe("pkg");
    // An inherited baseUrl still wins.
    const based = tsAliasesFrom({ compilerOptions: { baseUrl: "src" } }, "", null);
    expect(tsAliasesFrom({ compilerOptions: { paths: { "~/*": ["./lib/*"] } } }, "pkg", based)?.baseDir).toBe("src");
  });
});

describe("shape hash", () => {
  const hash = (src: string) => fileMapData(src, ".ts", parseFileContent(src, ".ts")).shapeHash;

  it("ignores bodies, values and whitespace", () => {
    expect(declarationHead("export function run(a: number): string { return \"1\"; }", "function")).toBe("export function run(a:number):string");
    expect(declarationHead("export const limit = 5;", "variable")).toBe("export const limit");
    expect(hash("export function run() { return 1; }")).toBe(hash("export function run() { return 2; }"));
    expect(hash("export function run(a: number) {}")).not.toBe(hash("export function run(a: string) {}"));
    expect(hash("export interface Options {\n  value: string;\n}")).toBe(hash("export interface Options {\n    value:   string; // the value\n}"));
  });

  it("changes when an interface member changes", () => {
    expect(hash("export interface Options {\n  value: string;\n}")).not.toBe(hash("export interface Options {\n  value: number;\n}"));
    // Brace on the next line.
    expect(hash("export interface Options\n{\n  value: string;\n}")).not.toBe(hash("export interface Options\n{\n  value: number;\n}"));
    // Comment markers inside string literal types are part of the type.
    expect(hash('export interface Link {\n  url: "https://a"; // where\n}')).not.toBe(hash('export interface Link {\n  url: "https://b";\n}'));
    expect(hash('export interface Link {\n  url: "https://a"; // where\n}')).toBe(hash('export interface Link {\n  /* where */ url: "https://a";\n}'));
    // A brace inside a string doesn't end the members, and spacing inside a string counts.
    expect(hash('export interface Split {\n  delimiter: "}";\n  value: string;\n}')).not.toBe(hash('export interface Split {\n  delimiter: "}";\n  value: number;\n}'));
    expect(hash('export interface Label {\n  text: "a b";\n}')).not.toBe(hash('export interface Label {\n  text: "a  b";\n}'));
    // Spacing next to punctuation doesn't count.
    expect(hash("export interface Options {\n  value: string;\n}")).toBe(hash("export interface Options {\n  value:string;\n}"));
  });

  it("ignores arrow bodies and keeps object return types", () => {
    expect(declarationHead("export const f = (a: number): number => a + 1;", "function")).toBe("export const f=(a:number):number");
    expect(hash("export const f = () => 1;")).toBe(hash("export const f = () => 2;"));
    expect(hash("export const f = (a: number) => a;")).not.toBe(hash("export const f = (a: string) => a;"));
    expect(declarationHead("export function read(): { value: string } {", "function")).toBe("export function read():{value:string}");
    expect(hash("export function read(): { value: string } { return x; }")).not.toBe(hash("export function read(): { value: number } { return x; }"));
    expect(declarationHead("export function run(cb: () => void) { cb(); }", "function")).toBe("export function run(cb:()=>void)");
    // A function-valued return type stays in the head.
    expect(declarationHead("export function make(): () => string { return f; }", "function")).toBe("export function make():()=>string");
    expect(hash("export function make(): () => string { return f; }")).not.toBe(hash("export function make(): () => number { return f; }"));
    expect(declarationHead("export function make(): () => { value: string } {", "function")).toBe("export function make():()=>{value:string}");
    expect(hash("export function make(): () => { value: string } {\n  return g;\n}")).not.toBe(hash("export function make(): () => { value: number } {\n  return g;\n}"));
  });
});

describe("syntax trees", () => {
  const shapeOf = (src: string, ext: string) => fileMapData(src, ext, parseFileContent(src, ext)).shapeHash;
  const symbols = (src: string, ext: string) => parseFileContent(src, ext).map((s) => [s.kind, s.name, s.line]);

  it("reads symbols and docstrings across languages", () => {
    expect(symbols("# Runs it.\n@cached\ndef run(a: int) -> str:\n    return 1\nclass C(B):\n    def m(self): pass", ".py"))
      .toEqual([["function", "run", 3], ["class", "C", 5], ["method", "m", 6]]);
    expect(parseFileContent("# Runs it.\ndef run(): pass\ndef doc():\n    \"\"\"From the body.\"\"\"", ".py").map((s) => s.docstring)).toEqual(["Runs it.", "From the body."]);
    expect(symbols("package m\nfunc (s *S) M() error { return nil }\nfunc F() {}\ntype S struct { A int }\ntype I interface { M() }", ".go"))
      .toEqual([["method", "M", 2], ["function", "F", 3], ["struct", "S", 4], ["interface", "I", 5]]);
    expect(symbols("/// A point.\n#[derive(Debug)]\npub struct P { x: i32 }\nenum E { A }\ntrait T { fn m(&self); }\nimpl P { pub fn make() -> Self { P { x: 1 } } }", ".rs"))
      .toEqual([["struct", "P", 3], ["enum", "E", 4], ["interface", "T", 5], ["method", "m", 5], ["method", "make", 6]]);
    expect(parseFileContent("/// A point.\n#[derive(Debug)]\npub struct P { x: i32 }", ".rs")[0]?.docstring).toBe("A point.");
    expect(symbols("public class C {\n  public C() {}\n  @Override\n  public String m(int a) { return \"\"; }\n}\ninterface I { void m(); }", ".java"))
      .toEqual([["class", "C", 1], ["method", "C", 2], ["method", "m", 4], ["interface", "I", 6], ["method", "m", 6]]);
    expect(symbols("int run(int a) { return a; }\nvoid S::m() const {}\nstruct P { int a; };\nnamespace ns { int g() { return 0; } }", ".cpp"))
      .toEqual([["function", "run", 1], ["method", "S::m", 2], ["struct", "P", 3], ["module", "ns", 4], ["function", "g", 4]]);
    expect(symbols("export const App = ({ a }: { a: string }) => <div>{a}</div>;\nexport class K { run(): void {} }", ".tsx"))
      .toEqual([["function", "App", 1], ["class", "K", 2], ["method", "run", 2]]);
  });

  it("keeps bodies out of the shape and members in it", () => {
    expect(shapeOf("def run(a: int):\n    return 1", ".py")).toBe(shapeOf("def run(a: int):\n    # changed\n    return 2", ".py"));
    expect(shapeOf("def run(a: int):\n    return 1", ".py")).not.toBe(shapeOf("def run(a: str):\n    return 1", ".py"));
    expect(shapeOf("class C:\n    name: str = ''", ".py")).not.toBe(shapeOf("class C:\n    name: int = 0", ".py"));
    expect(shapeOf("package m\ntype S struct {\n  A int\n}", ".go")).not.toBe(shapeOf("package m\ntype S struct {\n  A string\n}", ".go"));
    expect(shapeOf("package m\nfunc F() int { return 1 }", ".go")).toBe(shapeOf("package m\nfunc F() int {\n  return 2\n}", ".go"));
    expect(shapeOf("pub struct P { x: i32 }", ".rs")).not.toBe(shapeOf("pub struct P { x: i64 }", ".rs"));
    expect(shapeOf("impl P { pub fn x(&self) -> i32 { 1 } }", ".rs")).toBe(shapeOf("impl P { pub fn x(&self) -> i32 { 2 } }", ".rs"));
    expect(shapeOf("class C { int f() { return 1; } }", ".java")).toBe(shapeOf("class C { int f() { return 2; } }", ".java"));
    expect(shapeOf("class C { private int x = 1; }", ".java")).toBe(shapeOf("class C { private int x = 2; }", ".java"));
    expect(shapeOf("struct P { int a; };", ".h")).not.toBe(shapeOf("struct P { long a; };", ".h"));
    expect(shapeOf("int proto(int a);", ".h")).not.toBe(shapeOf("int proto(long a);", ".h"));
    // Re-exports are part of what a module offers; class field values aren't.
    expect(shapeOf('export { a } from "./a";', ".ts")).not.toBe(shapeOf('export { a, b } from "./a";', ".ts"));
    expect(shapeOf("export class K { n = 1; }", ".ts")).toBe(shapeOf("export class K { n = 2; }", ".ts"));
  });

  it("reads imports the grammar only half parses, and skips strings that aren't imports", () => {
    expect(extractImports('export {\n  a,\n  type R,\n  type S,\n} from "./types";\nlet t: import("./lazy-type").T;', ".ts"))
      .toEqual(["./types", "./lazy-type"]);
    expect(extractImports('const cmd = `require("fs")`;\nconst s = "import x from \'./nope\'";', ".ts")).toEqual([]);
    expect(extractImports("fn main() { use std::io::Read; }", ".rs")).toEqual(["std::io::Read"]);
    // A `from` in a comment before a bare string isn't an import.
    expect(extractImports('// from\n"./a";\nconst from = 1;\nfrom\n"./b";', ".ts")).toEqual([]);
  });

  it("covers Go package values, extern C functions and many commented members", () => {
    expect(shapeOf("package m\nvar Limit int = 1", ".go")).not.toBe(shapeOf("package m\nvar Limit string = \"1\"", ".go"));
    expect(shapeOf("package m\nconst (\n  A = 1\n  B int = 2\n)", ".go")).toBe(shapeOf("package m\nconst (\n  A = 3\n  B int = 4\n)", ".go"));
    expect(shapeOf("package m\nconst (\n  A = 1\n)", ".go")).not.toBe(shapeOf("package m\nconst (\n  A = 1\n  C = 2\n)", ".go"));
    expect(symbols('extern "C" int ping() { return 0; }', ".c")).toEqual([["function", "ping", 1]]);
    const fields = (t: string) => `export interface Big {\n${Array.from({ length: 3000 }, (_, i) => `  f${i}: ${t}; // field ${i}`).join("\n")}\n}`;
    const started = performance.now();
    expect(shapeOf(fields("string"), ".ts")).not.toBe(shapeOf(fields("number"), ".ts"));
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("falls back to the line scanner where there's no grammar", () => {
    expect(symbols("class Thing\n  def run\n  end\nend", ".rb")).toEqual([["class", "Thing", 1], ["method", "run", 2]]);
    expect(symbols("deploy() {\n  echo hi\n}", ".sh")).toEqual([["function", "deploy", 1]]);
  });
});

describe("git paths", () => {
  it("unquotes C-quoted names", () => {
    expect(unquoteGitPath("src/plain name.ts")).toBe("src/plain name.ts");
    expect(unquoteGitPath('"src/a\\"b.ts"')).toBe('src/a"b.ts');
    expect(unquoteGitPath('"src/caf\\303\\251.ts"')).toBe("src/café.ts");
    expect(unquoteGitPath('"tab\\there.ts"')).toBe("tab\there.ts");
  });
});

describe("analysis", () => {
  it("splits big folders into parts and keeps small trees at the top level", () => {
    const small = assignParts(["src/a.ts", "src/b.ts", "lib/c.ts", "index.ts"]);
    expect(small.get("src/a.ts")).toBe("src");
    expect(small.get("lib/c.ts")).toBe("lib");
    expect(small.get("index.ts")).toBe(".");

    const big: string[] = [];
    for (let i = 0; i < 30; i++) big.push(`src/agent/f${i}.ts`, `src/ui/f${i}.ts`);
    big.push("src/root.ts", "docs/x.ts");
    const parts = assignParts(big);
    expect(parts.get("src/agent/f1.ts")).toBe("src/agent");
    expect(parts.get("src/ui/f1.ts")).toBe("src/ui");
    expect(parts.get("src/root.ts")).toBe("src/.");
    expect(parts.get("docs/x.ts")).toBe("docs");
  });

  it("folds tiny folders into their parent's (other) part when a folder has many", () => {
    const files: string[] = [];
    for (let i = 0; i < 50; i++) files.push(`app/core/f${i}.ts`);
    files.push("app/a/one.ts", "app/b/one.ts", "app/c/one.ts", "app/main.ts");
    const parts = assignParts(files);
    expect(parts.get("app/core/f1.ts")).toBe("app/core");
    expect(parts.get("app/a/one.ts")).toBe("app/.");
    expect(parts.get("app/main.ts")).toBe("app/.");
  });

  it("finds cycles, layers and import paths", () => {
    const adj = new Map<string, Set<string>>([
      ["ui", new Set(["core"])],
      ["core", new Set(["db", "util"])],
      ["db", new Set(["util", "core"])],
      ["util", new Set()],
    ]);
    const comps = stronglyConnected([...adj.keys()], adj).map((c) => c.sort());
    expect(comps).toContainEqual(["core", "db"]);
    const layers = dependencyLayers([...adj.keys()], adj);
    expect(layers.get("util")).toBe(0);
    expect(layers.get("core")).toBe(1);
    expect(layers.get("db")).toBe(1);
    expect(layers.get("ui")).toBe(2);
    expect(importPath("ui", "util", adj)).toEqual(["ui", "core", "util"]);
    expect(importPath("util", "ui", adj)).toBeNull();
  });

  it("scores hotspots and reports findings", () => {
    const map = analyzeCodebase({
      folder: "/repo",
      churnDays: 180,
      churn: new Map([["src/big.ts", { commits: 40, last: "2026-11-01T00:00:00.000Z" }], ["src/a.ts", { commits: 2, last: null }]]),
      annotations: [{ targetKind: "file", target: "src/a.ts", name: null, summary: "Does A.", shapeHash: "old", source: "agent", updatedAt: "x" }],
      files: [
        { path: "src/big.ts", lines: 2400, symbols: 80, shapeHash: "h1", imports: ["src/a.ts"], externals: ["react"] },
        { path: "src/a.ts", lines: 100, symbols: 3, shapeHash: "new", imports: ["src/big.ts"], externals: [] },
        { path: "src/lonely.ts", lines: 10, symbols: 1, shapeHash: "h3", imports: [], externals: [] },
        { path: "src/thing.test.ts", lines: 10, symbols: 1, shapeHash: "h4", imports: ["src/a.ts"], externals: [] },
      ],
    });
    const big = map.files.find((f) => f.path === "src/big.ts")!;
    expect(big.hotspot).toBe(1);
    expect(big.fanIn).toBe(1);
    expect(map.files.find((f) => f.path === "src/a.ts")!.annotation?.stale).toBe(true);
    const kinds = map.findings.map((f) => f.kind);
    expect(kinds).toContain("hotspot");
    expect(kinds).toContain("cycle");
    expect(kinds).toContain("large-file");
    const orphans = map.findings.find((f) => f.kind === "orphan")!;
    expect(orphans.files).toEqual(["src/lonely.ts"]); // tests are entry points, not orphans
    expect(map.parts.find((p) => p.id === "src")?.externals).toEqual(["react"]);
    expect(map.coverage).toMatchObject({ files: 4, filesDescribed: 1, filesStale: 1 });
  });
});

describe("buildCodebaseMap + tools", () => {
  let tmp: string;
  let db: Database.Database;

  beforeEach(() => {
    clearCodebaseMapCache();
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-map-test-"));
    db = makeDb();
    const write = (rel: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      fs.writeFileSync(path.join(tmp, rel), text);
    };
    write("tsconfig.json", '{ "compilerOptions": { "paths": { "@/*": ["./web/*"] } } }');
    write("web/app.ts", 'import { store } from "@/state/store";\nimport { log } from "../server/log";\nexport function app() { return store(); }');
    write("web/state/store.ts", 'import { log } from "../../server/log";\nexport function store() { log(); }');
    write("server/log.ts", "export function log() {}");
    write("server/api.ts", 'import { log } from "./log";\nexport function api() { log(); }');
    write("README.md", "# readme");
  });

  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("builds parts and links from real imports", async () => {
    await indexCodebase(db, tmp);
    const { map, imports } = await buildCodebaseMap(db, tmp);
    expect(map.files.map((f) => f.path)).toEqual(["server/api.ts", "server/log.ts", "web/app.ts", "web/state/store.ts"]);
    expect([...imports.get("web/app.ts")!].sort()).toEqual(["server/log.ts", "web/state/store.ts"]);
    expect(map.edges).toContainEqual({ source: "web", target: "server", weight: 2, mutual: false, cycle: false });
    expect(map.parts.find((p) => p.id === "server")?.layer).toBe(0);
    expect(map.parts.find((p) => p.id === "web")?.layer).toBe(1);
    expect(map.files.find((f) => f.path === "server/log.ts")?.fanIn).toBe(3);
  });

  it("resolves workspace exports, local web assets, Lua requires and Swift target imports", async () => {
    const files = {
      "app/main.mts": 'import { fromLocal } from "@local/lib/foo.js"; import "@local/lib";',
      "packages/lib/package.json": '{"name":"@local/lib","exports":{".":{"import":"./src/index.ts"},"./*.js":"./src/*.ts"}}',
      "packages/lib/src/foo.ts": "export const fromLocal = 1;",
      "packages/lib/src/index.ts": "export const lib = 1;",
      "site/index.html": `<!-- <script src="ignored.js"></script> -->
        <link href='/site/styles.css?v=2' rel='stylesheet'>
        <script type=module src=app.js></script>
        <script>const snippet = '<link rel="stylesheet" href="ignored.css">';</script>
        <link rel="stylesheet" href="https://example.test/style.css">
      `,
      "site/app.js": "export function boot() {}",
      "site/styles.css": '@import url(./theme.css); /* @import "ignored.css"; */',
      "site/theme.css": "body {}",
      "site/ignored.css": "body {}",
      "frontend/ui/main.lua": `local utils = require("util.format")
        --[[ require("ignored") ]]
        local text = 'require("ignored")'
        local function start() end
      `,
      "frontend/util/format.lua": "local function format() end",
      "frontend/ignored.lua": "local function ignored() end",
      "apple/Sources/Feature/Feature.swift": "import BaseKit\npublic struct Feature {}",
      "apple/Sources/BaseKit/BaseKit.swift": "public struct BaseKit {}",
    };
    for (const [relative, content] of Object.entries(files)) {
      const file = path.join(tmp, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
    await indexCodebase(db, tmp);
    const { imports } = await buildCodebaseMap(db, tmp);
    expect(imports.get("app/main.mts")).toEqual(new Set(["packages/lib/src/foo.ts", "packages/lib/src/index.ts"]));
    expect(imports.get("site/index.html")).toEqual(new Set(["site/styles.css", "site/app.js"]));
    expect(imports.get("site/styles.css")).toEqual(new Set(["site/theme.css"]));
    expect(imports.get("frontend/ui/main.lua")).toEqual(new Set(["frontend/util/format.lua"]));
    expect(imports.get("apple/Sources/Feature/Feature.swift")).toEqual(new Set(["apple/Sources/BaseKit/BaseKit.swift"]));

    const graph = await buildArchitectureGraph(db, tmp);
    const ids = new Map(graph.nodes.map((node) => [path.relative(tmp, node.file_path).split(path.sep).join("/"), node.id]));
    expect(graph.edges).toContainEqual({ source: ids.get("site/index.html"), target: ids.get("site/styles.css"), weight: 1 });
    const node = graph.nodes.find((entry) => entry.id === ids.get("frontend/ui/main.lua"));
    expect(node?.symbol_count).toBe(1);

    fs.writeFileSync(path.join(tmp, "packages/lib/package.json"), '{"name":"@local/lib","exports":{".":"./src/foo.ts"}}');
    await indexCodebase(db, tmp);
    expect((await buildCodebaseMap(db, tmp)).imports.get("app/main.mts")).toEqual(new Set(["packages/lib/src/foo.ts"]));
  });

  it("maps Unreal project and plugin modules, headers and build-rule dependencies", async () => {
    const files = {
      "Source/Game/Game.Build.cs": `
        PublicDependencyModuleNames.AddRange(new string[] { "Physics", "Engine" });
        PrivateDependencyModuleNames.Add("Core");
        // PrivateDependencyModuleNames.Add("Ignored");
      `,
      "Source/Game/Private/Game.cpp": `
        #include "Player.h"
        #include <Collision/Solver.hxx>
        #include "Shared.h"
        #include "Ambiguous.h"
        #include "Player.generated.h"
        #include "Engine/World.h"
        #include <vector>
      `,
      "Source/Game/Public/Player.h": "#pragma once",
      "Source/Game/Public/Player.generated.h": "#pragma once",
      "Plugins/Tools/Source/Physics/Physics.Build.cs": "",
      "Plugins/Tools/Source/Physics/Public/Collision/Solver.hxx": "#pragma once",
      "Plugins/Tools/Source/Physics/Public/Shared.h": "#pragma once",
      "Plugins/Tools/Source/Editor/Editor.Build.cs": "",
      "Plugins/Tools/Source/Editor/Public/Ambiguous.h": "#pragma once",
      "Plugins/Tools/Source/Other/Other.Build.cs": "",
      "Plugins/Tools/Source/Other/Public/Ambiguous.h": "#pragma once",
      "Plugins/Tools/Source/Editor/Public/Shared.h": "#pragma once",
    };
    for (const [relative, content] of Object.entries(files)) {
      const file = path.join(tmp, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
    }
    await indexCodebase(db, tmp);
    const { map, imports, externals } = await buildCodebaseMap(db, tmp);
    expect(imports.get("Source/Game/Private/Game.cpp")).toEqual(new Set([
      "Source/Game/Public/Player.h", "Plugins/Tools/Source/Physics/Public/Collision/Solver.hxx",
      "Plugins/Tools/Source/Physics/Public/Shared.h",
    ]));
    expect(imports.get("Source/Game/Game.Build.cs")).toEqual(new Set(["Plugins/Tools/Source/Physics/Physics.Build.cs"]));
    expect(externals.get("Source/Game/Game.Build.cs")).toEqual(new Set(["Engine", "Core"]));
    expect(map.edges).toContainEqual(expect.objectContaining({ source: "Source/Game", target: "Plugins/Tools/Source/Physics", weight: 3 }));
    expect(map.cppIncludes).toEqual({ resolved: 3, unresolved: 2, examples: [
      { from: "Source/Game/Private/Game.cpp", include: "Ambiguous.h" },
      { from: "Source/Game/Private/Game.cpp", include: "Engine/World.h" },
    ] });
    expect(map.files.some((file) => file.path.endsWith(".generated.h"))).toBe(false);
  });

  it("distinguishes reciprocal part imports from a file-level cycle", async () => {
    const api = path.join(tmp, "server/api.ts");
    fs.appendFileSync(api, '\nimport "../web/app";');
    await indexCodebase(db, tmp);
    const reciprocal = (await buildCodebaseMap(db, tmp)).map.edges;
    expect(reciprocal).toHaveLength(2);
    expect(reciprocal.every((edge) => edge.mutual && !edge.cycle)).toBe(true);

    fs.appendFileSync(path.join(tmp, "server/log.ts"), '\nimport "../web/app";');
    await indexCodebase(db, tmp);
    const cyclic = (await buildCodebaseMap(db, tmp)).map.edges;
    expect(cyclic).toHaveLength(2);
    expect(cyclic.every((edge) => edge.mutual && edge.cycle)).toBe(true);
  });

  it("answers codebase_map actions and saves descriptions", async () => {
    expect(await codebase_map(db, { action: "overview", folder: tmp })).toMatchObject({ error: expect.stringContaining("isn't indexed") });
    await indexCodebase(db, tmp);

    const overview = await codebase_map(db, { action: "overview", folder: tmp }) as { parts: Array<{ id: string }>; hint?: string };
    expect(overview.parts.map((p) => p.id)).toEqual(["server", "web"]);
    expect(overview.hint).toBeTruthy();

    const file = await codebase_map(db, { action: "file", folder: tmp, path: path.join(tmp, "server", "log.ts") }) as { importedBy: string[] };
    expect(file.importedBy).toEqual(["server/api.ts", "web/app.ts", "web/state/store.ts"]);

    expect(await codebase_map(db, { action: "path", folder: tmp, path: "web/app.ts", to: "server/log.ts" }))
      .toMatchObject({ chain: ["web/app.ts", "server/log.ts"] });

    const saved = await codebase_annotate(db, {
      folder: tmp,
      items: [
        { part: "server", name: "Server", summary: "Logging and the API." },
        { path: "server/log.ts", summary: "Writes log lines." },
        { part: "nope", summary: "x" },
        { path: "../elsewhere.ts", summary: "x" },
      ],
    });
    expect(saved).toMatchObject({ saved: 2 });
    expect((saved as { skipped: unknown[] }).skipped).toHaveLength(2);

    const part = await codebase_map(db, { action: "part", folder: tmp, part: "server" }) as { name?: string; files: Array<{ path: string; summary?: string }> };
    expect(part.name).toBe("Server");
    expect(part.files.find((f) => f.path === "server/log.ts")?.summary).toBe("Writes log lines.");
  });

  it("checks paths and keeps a saved name when an edit leaves it out", async () => {
    await indexCodebase(db, tmp);
    expect(await codebase_map(db, { action: "path", folder: tmp, path: "web/app.ts", to: "README.md" }))
      .toMatchObject({ error: expect.stringContaining("README.md") });

    const r = await annotateCodebase(db, tmp, [
      { path: "server/log.ts", name: "Logger", summary: "Writes log lines." },
      { path: "README.md", summary: "Not code." },
    ], "user");
    expect(r.saved).toBe(1);
    expect(r.skipped.map((s) => s.target)).toEqual(["README.md"]);

    await annotateCodebase(db, tmp, [{ path: "server/log.ts", summary: "Writes log lines to disk." }], "user");
    const { map } = await buildCodebaseMap(db, tmp);
    expect(map.files.find((f) => f.path === "server/log.ts")?.annotation).toMatchObject({ name: "Logger", summary: "Writes log lines to disk." });
  });

  it("stops at a nested tsconfig even when it has no aliases", async () => {
    fs.mkdirSync(path.join(tmp, "pkg"));
    fs.writeFileSync(path.join(tmp, "pkg", "tsconfig.json"), '{ "compilerOptions": { "strict": true } }');
    fs.writeFileSync(path.join(tmp, "pkg", "main.ts"), 'import { store } from "@/state/store";\nexport function main() { store(); }');
    await indexCodebase(db, tmp);
    const { imports } = await buildCodebaseMap(db, tmp);
    expect([...(imports.get("pkg/main.ts") ?? [])]).toEqual([]);
    expect([...imports.get("web/app.ts")!]).toContain("web/state/store.ts");
  });

  it("focuses on a part: what uses it, what's inside, and what it uses", async () => {
    await indexCodebase(db, tmp);
    const built = await buildCodebaseMap(db, tmp);
    const web = buildCodebaseFocus(built, "web");
    expect(web.nodes.map((n) => [n.path, n.kind, n.layer])).toEqual([["web/app.ts", "file", 1], ["web/state/store.ts", "file", 0]]);
    expect(web.edges).toContainEqual({ source: "n:web/app.ts", target: "n:web/state/store.ts", weight: 1 });
    expect(web.uses.map((o) => o.id)).toEqual(["p:server"]);
    expect(web.usedBy).toEqual([]);

    const server = buildCodebaseFocus(built, "server");
    expect(server.usedBy.map((o) => [o.id, o.partId])).toEqual([["p:web", "web"]]);
    expect(server.edges).toContainEqual({ source: "p:web", target: "n:server/log.ts", weight: 2 });

    // Inside a folder, the rest of the part sits outside.
    const state = buildCodebaseFocus(built, "web", "web/state");
    expect(state.nodes.map((n) => n.path)).toEqual(["web/state/store.ts"]);
    expect(state.usedBy.map((o) => o.id)).toEqual(["r:web"]);
    expect(state.crumbs).toEqual([{ label: "web", path: null }, { label: "state", path: "web/state" }]);

    expect(() => buildCodebaseFocus(built, "nope")).toThrow(UnknownFocusError);
    expect(() => buildCodebaseFocus(built, "web", "web/missing")).toThrow(UnknownFocusError);
  });

  it("carries descriptions to the new shape hash when only the parser changed", async () => {
    await indexCodebase(db, tmp);
    await annotateCodebase(db, tmp, [
      { path: "server/log.ts", summary: "Current." },
      { path: "server/api.ts", summary: "Written against an older shape." },
    ], "user");
    // Pretend the index came from an older parser whose hash for log.ts was "old-log",
    // and api.ts's description predates a shape change ("older" ≠ the file's "old-api").
    const rows = db.prepare("SELECT id, file_path, hash FROM codebase_files").all() as Array<{ id: string; file_path: string; hash: string }>;
    for (const r of rows) {
      const stale = r.file_path.endsWith("log.ts") ? "old-log" : r.file_path.endsWith("api.ts") ? "old-api" : null;
      if (!stale) continue;
      db.prepare("UPDATE codebase_files SET hash = ?, shape_hash = ? WHERE id = ?").run(r.hash.replace(/-p\d+$/, "-p1"), stale, r.id);
    }
    db.prepare("UPDATE codebase_annotations SET shape_hash = 'old-log' WHERE target = 'server/log.ts'").run();
    db.prepare("UPDATE codebase_annotations SET shape_hash = 'older' WHERE target = 'server/api.ts'").run();
    await indexCodebase(db, tmp);
    const { map } = await buildCodebaseMap(db, tmp);
    expect(map.files.find((f) => f.path === "server/log.ts")?.annotation).toMatchObject({ summary: "Current.", stale: false });
    expect(map.files.find((f) => f.path === "server/api.ts")?.annotation).toMatchObject({ stale: true });
  });

  it("keeps a person's description from the agent until the file changes shape", async () => {
    await indexCodebase(db, tmp);
    await annotateCodebase(db, tmp, [{ path: "server/log.ts", summary: "Mine." }], "user");
    const r = await annotateCodebase(db, tmp, [{ path: "server/log.ts", summary: "Agent's." }], "agent");
    expect(r.skipped[0]?.reason).toMatch(/person/);

    // Change the file's exports: the description is stale and the agent may replace it.
    fs.writeFileSync(path.join(tmp, "server", "log.ts"), "export function writeLog() {}\nexport function warnUser() {}");
    await indexCodebase(db, tmp);
    const { map } = await buildCodebaseMap(db, tmp);
    expect(map.files.find((f) => f.path === "server/log.ts")?.annotation).toMatchObject({ summary: "Mine.", stale: true });
    const r2 = await annotateCodebase(db, tmp, [{ path: "server/log.ts", summary: "Agent's." }], "agent");
    expect(r2.saved).toBe(1);

    // A person clearing the summary removes it.
    await annotateCodebase(db, tmp, [{ path: "server/log.ts", summary: "" }], "user");
    const after = await buildCodebaseMap(db, tmp);
    expect(after.map.files.find((f) => f.path === "server/log.ts")?.annotation).toBeNull();
  });
});
