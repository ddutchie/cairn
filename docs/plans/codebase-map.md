# Codebase map

A plain-language map of a codebase in the Architecture tab: the main parts, how they depend on each other, where the risk sits, and a one-line description of each part and file. Everything structural is computed without a model. Descriptions are written by the coding agent as a side effect of work it is already doing, so the map fills in over time without a separate "run the whole repo through an LLM" pass.

Inspired by [Floorplan](https://github.com/haydenschmitty/floorplan) (MIT), which splits the work the same way: deterministic scripts build the structure, the model only names and describes. We take the idea, not the code.

## Why

The existing index (`electron/lib/codebase-index.ts`) extracts symbols with regular expressions and guesses relations by matching any `name(` call against known symbol names. It never reads imports, so:

- The file graph is noisy, and symbols that share a name across files are dropped as ambiguous.
- Parts are fixed-depth folders.
- There's nothing about risk: no churn, cycles, oversized files or orphans.
- Agents have no cheap overview. They grep their way around.

## What we build

### 1. Import graph (deterministic)

- The indexer stores each file's raw import specifiers (`codebase_imports`), its line count and a **shape hash** (hash of its symbols' kinds, names and signatures, so body-only edits keep it).
- Specifiers are resolved to files when the map is built, so a reindex of one file never needs the whole tree:
  - **TS/JS:** relative paths with extension and `index.*` resolution, `.js` → `.ts` (ESM TS), and `compilerOptions.paths` from the nearest `tsconfig.json` (walking up from the file, so `mobile/` keeps its own `@/*`). Bare package names become externals; Node built-ins are dropped.
  - **Python:** `import a.b` and `from a import b, c` (relative dots too), resolved against the file's folder and the root.
  - **Go:** imports under the `go.mod` module path link to the files in that folder.
  - **Rust:** `mod x;` and `use crate::…`.
  - **C/C++:** `#include "x.h"`. **Ruby:** `require_relative`. **Java:** `import a.b.C` by path suffix.
- `PARSER_VERSION` goes to 3 so existing indexes reparse once.

#### Syntax trees (PARSER_VERSION 5)

The first version read symbols, imports and the shape hash by scanning lines with regular expressions. Review kept finding edge cases: string literals, arrow bodies, object and function return types, braces on the next line. So symbols, imports and the shape now come from real syntax trees (`electron/lib/codebase-map/syntax.ts`) for every language a Lezer grammar covers: TS/JS (`ts`, `ts jsx` and `jsx` dialects), Python, Go, Rust, Java and C/C++.

- **Why Lezer.** The grammars were already installed for the notes editor's highlighting. They are pure JS and error-tolerant, so they run in the Electron main process and inside the standalone `cairn-mcp` binary with nothing native or WASM to ship (see "Native modules" in `AGENTS.md`). Tree-sitter covers more languages but needs WASM grammars loaded in both runtimes. The TypeScript compiler API is exact but covers TS/JS only and is much larger.
- **The shape** is one entry per declaration a reader of the file sees: top-level declarations, `export … from` lists, and the members of classes, traits and impls (methods without bodies, fields without values). Interfaces, enums, structs and type aliases keep their members. Each entry is rebuilt from the tree, so comments drop out, whitespace collapses and string literals stay exactly as written. Local functions inside bodies no longer count.
- **Fallback.** Ruby, C#, shell, files over 1.5 MB and parses with more than 25 error nodes *and* more than one per 10 lines use the line scanners (`scanSymbols`, `scanImports`, unchanged). Requiring both keeps an ordinary file with a few unparsed constructs on the tree, so small edits don't flip it between the two readers.
- **Parser upgrades keep descriptions.** When a file's content is unchanged (same size and mtime) and only `PARSER_VERSION` moved, descriptions saved against its old shape hash move to the new one. Descriptions that were already out of date keep their old hash and stay marked.
- **Known gaps in the grammar.** `@lezer/javascript` 1.5 doesn't parse JSX comments (`{/* … */}`), inline `type` specifiers in import and export groups, or arrow-function type predicates (`(x): x is T =>`). Recovery keeps the rest of the file: a string whose previous token is a `from` after `}` or `*` is still read as an import, and a type predicate's head stops before `is`.
- **Cost.** One parse per file (the symbols, map data and imports share it). A full index of this repo (2,135 files) went from about 6.6 s to about 10 s; the parser runs at about 3.7 MB/s with no slow outliers. Saves reparse one file, a few milliseconds. The main bundle grows by about 0.57 MB and the MCP bundle by about 0.55 MB.

### 2. Parts (deterministic)

Adaptive folder split: start from the top-level folders and keep splitting the biggest part that has subfolders until there are about 24 parts or none is over 40 files. Loose files in a split folder become their own part (`electron (other)`). Part ids are stable folder paths, so descriptions survive reindexing.

When a folder with four or more subfolders is split, subfolders of one or two files join the folder's "(other)" part instead of becoming parts of their own. Past the target, any part over 150 files keeps splitting, up to 36 parts.

Parts are laid out in layers: collapse import cycles, then put each part above the parts it depends on. Foundations sit at the bottom. Imports from test files count toward a file's importers but not toward part links, so a shared module's test that imports app code doesn't make the module depend on the app.

### 3. Health (deterministic)

Per file: lines, symbols, importers (fan-in), imports (fan-out), commits in the last 180 days (one `git log --name-only` per map build, cached by `HEAD`), last change.

Findings, each with the files involved:

- **Hotspots:** changed often and large (`log(churn) × log(lines)`, the Tornhill measure).
- **Import cycles:** strongly connected components of the file graph.
- **Large files:** over 1,000 lines.
- **Hubs:** files many others import.
- **Nothing imports it:** files with no importers that don't look like entry points (tests, configs, scripts, pages, `main`/`index`, and so on). Marked as information, not a warning.

### 4. Descriptions written by the agent

- `codebase_annotations` stores a name and one-line summary per part or file, with the shape hash at the time of writing. A file whose shape hash has moved on shows its description as **stale**.
- Two new coding and MCP tools (not chat):
  - `codebase_map` (read, no approval): `overview` (parts, their links, top findings, description coverage), `part`, `file`, `path` (shortest import chain between two files) and `findings`.
  - `codebase_annotate` (writes the local index, like `codebase_reindex`): batch-save names and summaries for parts and files.
- The coding prompt tells the agent to start from `codebase_map` instead of broad greps, and to describe the files and parts it has read when their entry is missing or stale. The agent already read the code, so this costs a few output tokens rather than a separate pass.
- People can edit any description in the Architecture tab. Their edits are kept as `user` and the agent is told not to overwrite them unless the file's shape changed.

### 5. Parts view

A new default **Parts** tab in Architecture:

- Layered part cards (name, folder, summary, files, lines, hotspot marker, stale count) with dependency arrows. Mutual dependencies are drawn in the danger colour. Hovering or selecting a card highlights its links.
- Side panel: **Health** findings and description coverage when nothing is selected. With a part selected: its description (editable), what it uses and what uses it, packages it uses, and its files sorted by hotspot score with their descriptions. Clicking a file opens it in the editor.

## Later (not in this change)

- **Drill into a part.** Very large folders with many subfolders stay one part because splitting them would pass the part cap (on Cairn itself, `src/components` and `shared`). Opening a part as its own map of sub-parts, with a breadcrumb back, fixes that.
- **Respect `.gitignore`.** The walker uses a fixed ignore list. Listing files with `git ls-files` where there is a repo would match what the project actually tracks.

- **Endpoints and screens:** IPC channels (`registerContractHandle` ↔ `invokeContract`), HTTP routes (Express, FastAPI, Flask, Next.js route files) and the client calls that hit them, so the map can trace a request from screen to handler.
- **Rule-based health checks:** secrets in source, handlers with no validation.
- **Background describe job** on a cheap model for parts nobody has touched yet, off by default.
- **Import-graph clustering** (community detection) as a second part strategy for repos with flat folders.
- **Flows and a tour**, written by the agent through `codebase_annotate`.

## Files

| Area | Files |
|---|---|
| Schema | `electron/db/schema.ts` (v70: `codebase_imports`, `codebase_annotations`, `codebase_files.line_count` and `shape_hash`) |
| Indexer | `electron/lib/codebase-index.ts` |
| Map engine | `electron/lib/codebase-map/` (`syntax.ts`, `imports.ts`, `analyze.ts`, `build.ts`) |
| Queries | `electron/db/codebase-queries.ts` |
| Tools | `electron/lib/tool-schemas.ts`, `electron/mcp/tools/codebase.ts`, `electron/mcp/tools/index.ts`, `electron/agent/tools/cairn-executor.ts`, `shared/agent/tool-risk.ts`, `shared/agent/tool-names.ts` |
| Prompt | `electron/lib/coding-session-prompt.ts` |
| IPC | `shared/ipc/contract.ts`, `electron/ipc/agent-handlers.ts`, `electron/preload/agent.ts`, `src/lib/ipc/agent.ts`, both test mocks |
| UI | `src/components/agent/PartsMap.tsx`, `ArchitectureView.tsx` |
