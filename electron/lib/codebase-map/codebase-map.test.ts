import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import type Database from "better-sqlite3";
import { makeDb } from "../../test-support/db";
import { indexCodebase } from "../codebase-index";
import {
  buildJavaIndex, extractImports, parseJsonc, resolveImport, tsAliasesFrom, type ResolveContext,
} from "./imports";
import { assignParts, dependencyLayers, importPath, stronglyConnected, analyzeCodebase } from "./analyze";
import { annotateCodebase, buildCodebaseMap, clearCodebaseMapCache } from "./build";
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
      .toEqual([".models", ".models.User", ".models.Group", "os", "app.util", ".views"]);
    expect(extractImports('import (\n  "fmt"\n  db "example.com/app/store"\n)\nimport "example.com/app/x"', ".go"))
      .toEqual(["fmt", "example.com/app/store", "example.com/app/x"]);
    expect(extractImports("mod parser;\npub mod lexer;\nuse crate::ast::Node;\nuse serde::Serialize;", ".rs"))
      .toEqual(["mod:parser", "mod:lexer", "crate::ast::Node", "serde::Serialize"]);
    expect(extractImports('#include "util.h"\n#include <stdio.h>', ".cpp")).toEqual(["util.h"]);
    expect(extractImports("require_relative 'lib/thing'", ".rb")).toEqual(["lib/thing"]);
    expect(extractImports("import com.acme.Foo;\nimport static com.acme.Bar.baz;", ".java")).toEqual(["java:com.acme.Foo", "java:com.acme.Bar.baz"]);
  });
});

describe("resolveImport", () => {
  it("resolves relative paths, index files, ESM .js specifiers and tsconfig aliases", () => {
    const files = ["src/a.ts", "src/lib/index.ts", "src/lib/util.ts", "src/types.ts", "src/comp.tsx"];
    const aliases = tsAliasesFrom(parseJsonc('{ "compilerOptions": { "paths": { "@/*": ["./src/*"] }, }, // comment\n }'), "", null);
    const ctx = ctxFor(files, aliases);
    expect(resolveImport("src/a.ts", "./lib", ctx)).toEqual({ files: ["src/lib/index.ts"] });
    expect(resolveImport("src/a.ts", "./lib/util.js", ctx)).toEqual({ files: ["src/lib/util.ts"] });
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
    expect(resolveImport("app/views.py", ".models.User", ctx)).toEqual({ files: [] });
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
    expect(map.edges).toContainEqual({ source: "web", target: "server", weight: 2, mutual: false });
    expect(map.parts.find((p) => p.id === "server")?.layer).toBe(0);
    expect(map.parts.find((p) => p.id === "web")?.layer).toBe(1);
    expect(map.files.find((f) => f.path === "server/log.ts")?.fanIn).toBe(3);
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
