# Contributing to Cairn

Thanks for your interest in contributing. Cairn is a local-first desktop app built with Electron + Next.js, and contributions of all kinds are welcome — bug fixes, new features, docs improvements, and test coverage.

This guide covers everything you need to go from zero to a working dev environment, understand the codebase, and submit a pull request.

---

## Table of contents

- [Getting started](#getting-started)
- [Project structure](#project-structure)
- [Architecture](#architecture)
  - [Views](#views)
  - [Process model](#process-model)
  - [Workspace folder](#workspace-folder)
  - [Storage split](#storage-split)
  - [Note file format](#note-file-format)
  - [Data model](#data-model)
  - [Write paths](#write-paths)
  - [Font scaling](#font-scaling)
  - [Analytics canvas pattern](#analytics-canvas-pattern)
  - [Key files](#key-files)
- [Coding conventions](#coding-conventions)
- [Working on specific areas](#working-on-specific-areas)
  - [Working on the Agent workspace](#working-on-the-agent-workspace)
  - [Working on the Cairn Agent](#working-on-the-cairn-agent)
  - [Adding a new MCP / AI chat tool](#adding-a-new-mcp--ai-chat-tool)
- [Tests](#tests)
- [Submitting a pull request](#submitting-a-pull-request)
- [Good first issues](#good-first-issues)
- [Questions](#questions)

---

## Getting started

### Prerequisites

- **Node.js 24** — what CI and releases use. The dependencies need at least 22.22.2 on the 22 line, or 24.15 on the 24 line. Check with `node --version`
- **macOS** — day-to-day development happens on macOS. Releases are also built for Windows and Linux, and CI runs on Linux
- **Python 3** and **Xcode Command Line Tools** (`xcode-select --install`) — for native build tooling

### First-time setup

```bash
git clone https://github.com/ddutchie/cairn
cd cairn
npm install
npm run rebuild   # puts the native SQLite binaries where Electron, the MCP binary and vitest look for them
npm run compile   # bundles the Electron main process, MCP server and sidecar servers
npm run dev       # starts Next.js + Electron together
```

> **Why `npm run rebuild`?** Cairn uses `better-sqlite3`, a native Node addon. Its prebuilt N-API binary works in all three runtimes (Electron, the self-contained MCP binary and the system Node used by vitest), but each one loads it from its own folder, arch-separated and re-signed on macOS (see [AGENTS.md](AGENTS.md#native-modules)). Run it again after updating `better-sqlite3` or Electron. On Linux it also compiles `node-pty`.

The app opens automatically once Next.js is ready.

### Subsequent dev sessions

```bash
npm run dev
```

That's it — `compile:watch` runs in parallel and rebuilds the Electron bundles when `.ts` files change, and Electron restarts when the main or preload bundle does. The renderer (Next.js) hot-reloads.

### Useful commands

```bash
npm run type-check:all    # renderer + electron + shared — run this before every commit
npm test                  # full gate (licenses + features + compile + vitest) — run this before every commit
npm run test:watch        # watch mode
npm run test:e2e          # E2E smoke tests (headless Chromium) — run before any UI PR
npm run compile           # one-shot rebuild of dist-electron/ + dist-mcp/
npm run lint              # eslint (CI uses --max-warnings 0 — keep it clean)
```

The first `test:e2e` run needs a browser: `npx playwright install chromium`.

The mobile companion app in `mobile/` has its own dependencies and checks — see [mobile/README.md](mobile/README.md).

### Getting help

Not sure where to start? [Ask a question](https://github.com/ddutchie/cairn/issues/new?template=question.md) on the issue tracker. [Bugs](https://github.com/ddutchie/cairn/issues/new/choose) go there too.

> **Working with an AI coding agent?** Read [AGENTS.md](AGENTS.md) — the architecture guide written for coding agents (and read by the built-in Cairn agent). It also has the "Where things live" table: check it before writing a new helper.

---

## Project structure

```
cairn/
├── electron/               # Electron main process
│   ├── main.ts             # Startup: BrowserWindow, IPC registration, file watcher
│   ├── preload.ts          # contextBridge: composes window.electron from preload/<domain>.ts
│   ├── preload/            # One slice of window.electron per domain; ipc.ts holds the typed helpers
│   ├── mcp-server.ts       # Standalone MCP server entry point
│   ├── notes-files.ts      # Note sync between .md files and SQLite
│   ├── file-watcher.ts     # chokidar watcher → SQLite sync on external .md edits
│   ├── workspace-config.ts # Read/write workspace-config.json
│   ├── agent/              # The Cairn agent engine: loop, tools, policy, sandbox, session logs
│   ├── db/                 # client.ts, schema.ts, queries.ts (barrel) + per-domain *-queries.ts
│   ├── ipc/                # Per-domain IPC registrars; handlers.ts, registry.ts, engine-bridge.ts
│   ├── mcp/                # MCP server instructions and tool handlers (mcp/tools/)
│   ├── lib/                # Main-process helpers: tool schemas, prompts, LLM, pollers, tray…
│   ├── host-shared/        # Used by both the app and the MCP server: note file I/O, mappers, text utils
│   ├── embeddings/         # Local embeddings server
│   ├── voice/              # On-device speech to text (Moonshine) and text to speech (Kokoro)
│   ├── persona-evals/      # Persona checks for the AI features (see its README)
│   ├── runtime/            # Local model runtime server
│   ├── sync/               # Desktop side of device sync
│   └── test-support/       # Shared test fixtures (makeDb etc.)
│
├── shared/                 # Pure code used by main, renderer and mobile: types/, ipc/contract.ts, formatters…
│
├── src/                    # Next.js renderer
│   ├── app/                # page.tsx (root shell, view switcher, shortcuts), globals.css (design tokens)
│   ├── store/              # Zustand store: index.ts + slices/
│   ├── components/         # One folder per feature; ui/ holds the shared primitives
│   ├── hooks/              # Shared React hooks
│   ├── lib/                # Renderer helpers; lib/ipc/ typed IPC clients, lib/viz/ chart hooks and colours
│   └── types/              # Renderer types (re-exports leaf types from shared/)
│
├── mobile/                 # Expo companion app (separate package)
├── tests/                  # Playwright E2E, perf tests and IPC mocks
├── scripts/                # Build, release and generator scripts
├── docs/                   # Design language, plans and guides
├── changelogs/             # One .md file per release
├── AGENTS.md               # Architecture guide for AI coding agents
└── README.md
```

---

## Architecture

### Views

| View | Key | Level | Description |
|------|-----|-------|-------------|
| Overview | `⌘1` | Project | Project summary — metrics, pinned notes, recent activity |
| Notes | `⌘2` | Project | Split-pane markdown editor |
| Board | by position | Project | Kanban with drag-and-drop |
| Calendar | by position | Project or workspace | Tasks by due date |
| Idea Flow | by position | Project | Freeform node canvas |
| Agent | by position | Project | Coding agent workspace — Cairn's own agent sessions beside the editor (optionally a git worktree per session), with external PTY agents (Claude Code, OpenCode, Aider) as tabs; file tree, editor, terminal, git view |
| People | by position | Workspace | People you work with, their meetings and notes |
| Knowledge Graph | by position | Workspace | Force-directed, 3D and Radial views of the workspace graph |
| Insights | by position | Workspace | Analytics canvases (Ridgeline, Beeswarm, Bullet, Sankey, Timeline, Matrix, Table, Semantic) plus the People canvases (Relationships, Org chart) |
| Automations, Usage | by position | Workspace | Scheduled agent runs; model usage and cost |
| Today | — (sidebar) | Workspace | Daily brief |
| Settings | — | App | One grouped rail: App, AI, Extensions and Data pages |

**Shortcuts by position:** `⌘3`–`⌘9` go to the visible views in `NUMBERED_VIEWS` order (`src/components/layout/sidebar-utils.ts`). Hiding a view in Settings → Sidebar & views moves the later ones up. The all-projects calendar only takes a number when the project calendar is hidden.

### Process model

The Electron app and the standalone MCP server share the same `cairn.db` (SQLite, WAL mode). The app also runs local sidecar servers for embeddings and models. Voice models run inside the main process (`electron/voice/`), downloaded on first use.

**Renderer** (Next.js + React) — everything in `src/`. Never touches the filesystem or database directly. Calls go through the typed clients in `src/lib/ipc/` to `window.electron`, which is defined in `electron/preload/<domain>.ts` (composed by `electron/preload.ts`). Channels and payloads are typed in `shared/ipc/contract.ts` and registered in `electron/ipc/` with `registerContractHandle`.

**Main process** (Node.js) — everything in `electron/`. Owns the database, the filesystem and the agent engine. Handlers return `{ data: T } | { error: string }` via `handle()`.

**External agent workspace** (`electron/ipc/agent-handlers.ts`) — PTY sessions spawned via `node-pty`. File access is validated against registered `code_directory` paths. PTY output is streamed to the renderer as `agent:data` events, and the renderer-side `TerminalManager` holds the `xterm.js` instances so they survive view navigation.

**Cairn agent engine** (`electron/agent/`) — one engine runs chat, coding and automation turns in the main process. No external binary required. Key files:

- `electron/ipc/session-runtime-handlers.ts` — `session:*` channels, abort and persona lifecycle
- `electron/ipc/engine-bridge.ts` — the seam between IPC handlers and the engine (implementation in `electron/ipc/engine/`)
- `electron/agent/host.ts` — `AgentHost`: sessions, turns, approvals (`gate.ts` + pure `policy.ts`), subagents, goals
- `electron/agent/session/` — JSONL session logs, replay and legacy-log import
- `electron/agent/tools/` — the tools; `buildToolset` in `tools/index.ts` decides which surface gets which
- `electron/agent/host-store.ts` — the adapter between the engine and app I/O (DB, config, usage)
- `electron/agent/provider.ts` (streaming) and `one-shot.ts` (single reply) — the only model transport
- `electron/lib/coding-session-prompt.ts` — Cairn coding-session context

Chat gets Cairn's data tools and no filesystem or shell tools; coding sessions add the filesystem and exec stack. `AgentView` is always mounted (CSS-hidden when inactive) so agent refs and IPC subscriptions survive view switches.

**MCP server** (`electron/mcp-server.ts`) — a separate compiled binary that external AI agents connect to. It works while the app is closed, shares the database and writes `.md` files directly; a running app notices by polling the database's WAL file. Its tool handlers in `electron/mcp/tools/*` use the same query helpers as the app. Only constructing the `Database` is ABI-sensitive (see [IPC boundary](#ipc-boundary)).

External `.md` edits (e.g. a note edited in another editor) are picked up by a **chokidar file watcher** in the main process, which upserts the SQLite row and fires `db:changed` to the renderer.

### Workspace folder

On first launch Cairn asks for a **workspace folder** — any directory you control (Documents, iCloud Drive, a git repo, an Obsidian vault). Notes and the database live inside it:

```
<workspace>/
  cairn.db              ← SQLite database
  <Project Name>/
    <Note Title>.md     ← one file per note, YAML frontmatter + markdown body
    <Folder>/<Note>.md  ← note folders are real subfolders
```

The workspace path is stored in `<userData>/workspace-config.json` so it survives app updates.

### Storage split

| What | Where | Why |
|------|-------|-----|
| Notes content | `.md` files | Human-readable, portable, editable in any editor |
| Note metadata | YAML frontmatter in the same `.md` file | Keeps content and metadata together |
| Everything else (projects, tasks, columns, chat, ideas, people…) | `cairn.db` (SQLite) | Relational structure, fast queries, drag-and-drop ordering |
| Note search text | `content_text` column in the `notes` table | Full-text search without parsing files |

Every note write (UI, AI chat or MCP) updates **both** the `.md` file and SQLite.

### Note file format

```markdown
---
id: abc123def456
projectId: xyz789
workspaceId: ws001
title: My Note
folder: ""
tagIds: []
linkedNoteIds: []
linkedCardIds: []
isPinned: false
createdAt: 2025-01-01T00:00:00.000Z
updatedAt: 2025-01-01T00:00:00.000Z
---

Note body in plain markdown.
```

The `id` in the frontmatter is the stable identifier, and the file watcher uses it to match files to rows. A new file is named after the title, but **later saves keep the filename** — only an explicit rename changes it, because Obsidian resolves `[[wikilinks]]` by filename. Frontmatter keys Cairn doesn't own are preserved.

### Data model

```
Workspace
  └── Project
        ├── Note[]           (.md file + SQLite row, type = "note" or "template")
        ├── BoardColumn[]    (SQLite only)
        │     └── TaskCard[] (SQLite only)
        ├── IdeaFlow         (SQLite only — one per project)
        │     ├── IdeaFlowNode[]  (type: idea | note_ref | task_ref | group | url | ai_summary)
        │     └── IdeaFlowEdge[]
        └── ChatThread       (SQLite only)
              └── ChatMessage[]
```

This is abbreviated: people, meetings, tags and automations are in `shared/types/` and `electron/db/schema.ts`.

Notes and task cards link bidirectionally via `linkedNoteIds` / `linkedCardIds`. Dashboards (`type = 'dashboard'`) were removed in 3.1.3; `electron/db/legacy-dashboards.ts` converts any remaining one into a markdown note at boot.

### Write paths

```
Note write (UI / chat / MCP)
  │
  ├── writeNoteFile()  → same location: rewrite in place (with a .bak while writing)
  │                      moved or renamed: write .md.tmp → rename → remove the old file
  └── SQLite upsert    → notes table (content_text re-derived from markdown, version + 1)

External .md edit (app running)
  │
  └── chokidar watcher → SQLite → db:changed → renderer refresh

External .md edit (Cairn was closed)
  │
  └── syncNotesFromDisk() at startup → compare frontmatter updatedAt / file mtime with the DB
                                     → newer files are upserted
```

`writeNoteFile()` lives in `electron/host-shared/notes-io.ts`; `syncNotesFromDisk()` in `electron/notes-files.ts`. Read the comments in `writeNoteFile()` before changing how files are written: the in-place rewrite stops the file watcher from mistaking a save for a delete.

**AI edit lock.** While the AI writes to a note the editor is read-only:

- **In-process (agent engine)** — `electron/lib/ai-write-lock.ts` holds a `Set` of note ids. The note-writing cases in `electron/agent/tools/cairn-executor.ts` lock and unlock in a `try/finally`, which sends `note:aiWriteStarted` / `note:aiWriteEnded` to the renderer.
- **Cross-process (MCP server)** — the `mcp_active_writes` SQLite table. MCP tools insert a row on start and delete it when done; the poller (`electron/lib/mcp-poller.ts`) fires the same events.

`note-editor.tsx` listens for both and flips the CodeMirror editor to read-only through a `Compartment`, so undo history is preserved.

**Row versions.** `notes` and `task_cards` carry a `version` integer that increments on every write, and `get_item` returns it.

### Font scaling

`--font-scale` is a CSS custom property set inline on `<html>` by `applyFontScale()`. The root `font-size: calc(14px * var(--font-scale))` scales every `rem`-based Tailwind class. The preference is stored in `localStorage` under `fontScale`. SVG `fontSize` attributes must be multiplied by `useFontScale()` from `src/lib/viz/hooks.ts`. The type scale is under [Styling](#styling).

### Analytics canvas pattern

All analytics canvases share a pattern:

```
InsightsView
  └── <XxxCanvas nodes={allNodes} />
        ├── useContainerDims(ref)   — ResizeObserver → { width, height }
        ├── useScopedData(nodes)    — derives activeProjects, scopedCards from the store
        ├── useFontScale()          — font scale multiplier for SVG fontSize
        └── D3 / SVG rendering
```

| Module | Provides |
|--------|----------|
| `src/lib/viz/hooks.ts` | `useContainerDims`, `useFontScale`, `useResizeObserver`, `useRelativePointer`, `useNow`, `useThemeRepaint` |
| `src/lib/viz/color.ts` | `resolveCssVar`, `createCssVarReader`, `withAlpha`, `tokenToCssVar` |
| `src/components/graph/analyticsHooks.ts` | `useScopeSets`, `useScopedData` |
| `src/components/graph/analyticsUtils.ts` | `PRIORITY_COLOR`, `PRIORITY_WEIGHT`, `CANVAS_PAD`, `truncateName`, `HOUR_MS`, `DAY_MS` |
| `src/components/graph/AnalyticsShared.tsx` | `<CanvasEmptyState>`, `<CanvasCallout>`, `<SvgTimeAxis>` |

### Key files

The process model above lists the engine files. Beyond those:

| File | Purpose |
|------|---------|
| `electron/main.ts` | Startup — window, IPC registration, file watcher |
| `electron/migrations.ts` | Workspace migrations (folder layout, imports) |
| `electron/db/schema.ts` | SQLite DDL + versioned migrations (`PRAGMA user_version`) |
| `electron/db/queries.ts` | Barrel over the per-domain `*-queries.ts` modules |
| `electron/db/graph-queries.ts` | Knowledge Graph queries |
| `electron/ipc/handlers.ts` | Calls most per-domain registrars; the rest are registered in `main.ts` |
| `electron/lib/tool-schemas.ts` | `TOOL_SCHEMAS` — the model-facing Cairn tools |
| `electron/lib/chat-prompt.ts` | `TOOLS`, `TOOL_LABELS`, `buildSystemPrompt` |
| `electron/lib/llm.ts` | LLM base URL handling and config types |
| `electron/lib/protocol.ts` | `app://` scheme registration + CSP headers |
| `src/app/page.tsx` | Root shell: hydration, shortcuts, view switcher |
| `src/store/index.ts` | Zustand store composition + hydration |
| `src/store/ipc.ts` | `ipc`, `ipcAwait`, `markOwnNoteWrite` |
| `src/components/layout/shells/DockSidebar.tsx` | Sidebar |
| `src/components/settings/settings-index.ts` | Settings pages and settings search |
| `src/lib/editor-theme.ts` | Shared CodeMirror theme |

---

## Coding conventions

### TypeScript

- Run `npm run type-check:all` before every commit. It checks the renderer, the Electron main process (`tsconfig.electron.json`) and `shared/`. PRs with type errors will not be merged.
- Avoid `any` — use specific types or `unknown` with a type guard.
- All IPC handlers return `IpcResult<T>` (`{ data: T } | { error: string }`); the preload bridge unwraps it and rejects on `error`.
- Domain and wire types live in `shared/types/`. Pure logic used by both processes goes in `shared/`.

### Styling

Read [docs/design-language.md](docs/design-language.md) for how views are composed. The mechanical rules:

- **All colours use CSS variables** — `var(--background)`, `var(--accent)`, `var(--text-primary)`, etc. Never raw Tailwind colour names (`text-gray-500`, `bg-blue-600`).
- **Alpha variants** — `color-mix(in srgb, var(--token) X%, transparent)`. Never hardcode `rgba()`.
- **Font sizes** — the type scale only: `text-2xs`, `text-xs`, `text-sm`, `text-base`, then `text-lg` and up for headings. No `text-[Npx]` or arbitrary `text-[Nrem]`, except for data-density cases and display numerals.
- **Elevation** — `shadow-elev-1`, `-2` or `-3`, not Tailwind's `shadow-sm…2xl`.
- **Labels** — sentence case, using `SectionLabel` / `MicroLabel` from `src/components/ui/labels.tsx`.
- **Primitives** — use `src/components/ui/` (`IconButton`, `Tooltip`, `DropdownMenu`, `Popover`, `Select`, `Combobox`) rather than hand-rolling. Icon-only buttons must be `IconButton`; lint enforces it.
- **SVG font sizes** — multiply by `useFontScale()` from `src/lib/viz/hooks.ts`.
- The full token list is in `src/app/globals.css`.

### State management

- All state lives in Zustand slices under `src/store/slices/`. Add new domain state there.
- Components read from the store via `useCairnStore()`. Never call `window.electron.*` directly from a component — go through a store action.
- The `graph` slice is lazy — `graphData` is only populated when `loadGraph()` is called. Both `KnowledgeGraphView` and `InsightsView` call it on mount.

**Performance: use narrow selectors, not full-store subscriptions.**

Calling `useCairnStore()` with no selector subscribes to the entire store — every write anywhere re-renders the component. Always select only the fields you need:

```ts
// Avoid — subscribes to the entire store
const { cards, columns } = useCairnStore();

// Prefer — only re-renders when cards or columns change
import { useShallow } from 'zustand/react/shallow';
const { cards, columns } = useCairnStore(
  useShallow((s) => ({ cards: s.cards, columns: s.columns }))
);

// For a single value, no useShallow needed
const fontScale = useCairnStore((s) => s.fontScale);
```

Use `React.memo` on list-item components (`KanbanCard`, `NoteListItem`, `ProjectItem`, etc.) so their memoisation is meaningful once selectors are in place. Wrap expensive derivations in `useMemo` — `buildFolderTree`, `getWorkspaceProjects`, tag lookups — so they only recompute when their inputs change, not on every store write.

### IPC boundary

- Add the channel to `IpcContract` in `shared/ipc/contract.ts` (set `writes: true` if it changes data), register it with `registerContractHandle` in the matching `electron/ipc/` registrar, wrap the body in `handle()`, and expose it in `electron/preload/<domain>.ts`.
- A new registrar is called from `electron/ipc/handlers.ts` or `electron/main.ts`.
- The renderer calls it through `src/lib/ipc/<namespace>.ts`, or `ipc()` / `ipcAwait()` in `src/store/ipc.ts`. Don't touch `window.electron` anywhere else.
- Add the new bridge path to both mocks (`tests/fixtures/ipc-mock.ts` and `tests/fixtures/screenshot-fixture.ts`); `src/test-utils/ipc-mock-parity.test.ts` checks them.
- **SQL lives in `electron/db/`**, in the per-domain `*-queries.ts` module (`queries.ts` re-exports them). The app and the MCP server share them.
- **Never construct a `Database`** outside `electron/db/client.ts` (Electron), `electron/mcp-server.ts` (MCP runtime) and the read-only workspace probe in `electron/mcp/db.ts`. Tests are exempt.
- Use `import * as z from "zod"` (not `import { z }`) in all Electron/MCP files.
- When calling `ipc()` or `ipcAwait()` for a note mutation, call `markOwnNoteWrite(noteId)` from `src/store/ipc.ts` immediately before, so re-hydration keeps the optimistic state for that note.

### Database migrations

- Schema changes go in `electron/db/schema.ts` as a new numbered entry in the `MIGRATIONS` array.
- **Never edit existing migrations** — they've already run on users' databases. Only append.
- The version is tracked with `PRAGMA user_version`, set by the runner from the array position.

### Analytics canvases

All canvases in `src/components/graph/` follow a shared pattern:

```
export function XxxCanvas({ nodes, onNodeClick }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const fontScale    = useFontScale();           // for SVG fontSize
  const dims         = useContainerDims(containerRef);
  const { activeProjects, scopedCards, ... } = useScopedData(nodes);
  // D3 / SVG rendering ...
}
```

Use `CanvasEmptyState`, `CanvasCallout`, and `SvgTimeAxis` from `AnalyticsShared.tsx` rather than reinventing them.

### Changelogs and versions

- Record every user-facing change in `changelogs/` (`mobile/changelogs/` for mobile), in the file for the next release above the current version. Create it if there isn't one.
- A major user-facing feature also gets an entry in `scripts/features.config.js` (the "What's New" modal); run `node scripts/generate-features.js` to validate it.
- Don't bump the version. The release scripts do that.
- A new dependency needs a role in `ROLE_MAP` in `scripts/generate-licenses.js`.

---

## Working on specific areas

### Adding a new view

1. Add the key to `activeView` and `lastContentView` in `src/types/app.ts`
2. Render the component in `src/app/page.tsx`
3. Add the sidebar button in `src/components/layout/shells/DockSidebar.tsx` (collapsed and expanded variants)
4. For a numbered shortcut, add it to `NUMBERED_VIEWS` in `src/components/layout/sidebar-utils.ts`
5. If it can be hidden, add it to `ToggleableView` (`src/store/slices/ui-layout.ts`) and to `ViewVisibilitySettings.tsx`

### Working on the Agent workspace

The Agent workspace has its own IPC namespace (`agent:*`) entirely separate from the main `db:*` handlers:

- **PTY sessions** — spawned in `electron/ipc/agent-handlers.ts` via `node-pty`, which is `external` in `scripts/compile-electron.js` and ships N-API prebuilds (compiled by `npm run rebuild` on Linux only). Output goes to the renderer as `agent:data` events.
- **File I/O security** — every handler that takes a path calls `assertWithinCodeDirectory(db, path)` first, which checks it against the registered `code_directory` values in the `projects` table. Never skip this when adding a file IPC handler.
- **Renderer terminal** — `TerminalManager` (module-scope singleton) holds the `xterm.js` Terminal + FitAddon instances, so sessions survive view navigation. After a font size change, set `terminal.options.fontSize` and call `fitAddon.fit()` in a `requestAnimationFrame`.
- **CodeMirror editor** — one `EditorView` per open file, CSS-hidden when inactive. `buildTheme(fontScale)` in `src/lib/editor-theme.ts` follows the font size setting. `HighlightStyle.define` needs static colour strings, so CSS variables can't be used there. `buildSearchTheme()` must come **after** `buildTheme()` in the extensions array.
- **File search** — `agent:searchFiles` walks the `code_directory` for filename matches (up to 50, skipping `node_modules`, `.git` and build folders). `⌘⇧F` in `FileTree.tsx` uses a capture-phase listener so it runs before the global handler in `page.tsx`.
- **`code_directory`** — a column on the `projects` table, written through `db:project:update`.

### Working on the Cairn Agent

The Cairn coding agent (`sessionType: "coding"`) runs in the Electron main process. Its IPC namespace is `session:*`, separate from `agent:*` (PTY and code files) and `db:*` (data). Design notes: [docs/plans/agent-engine-design.md](docs/plans/agent-engine-design.md).

**Adding a new coding tool**

1. Define it with `defineTool` in `electron/agent/tools/` (give it a `risk()` that classifies the call: READ, WRITE_CAIRN, WRITE_LOCAL, EXEC or EXTERNAL) and add it to `buildToolset` in `electron/agent/tools/index.ts` for the surfaces that should have it.
2. Add presentation metadata or a renderer tool view only when the result needs a specialized display.
3. Add it to the shared risk classification (`shared/agent/tool-risk.ts`) if its approval behavior differs from the default (unknown tools always ask).

**Adding a new Cairn data tool to the agent**

Cairn data tools come from `TOOL_SCHEMAS` (`electron/lib/tool-schemas.ts`) and run through `electron/agent/tools/cairn-executor.ts`. See "Adding a new MCP / AI chat tool" below; the engine picks them up through `cairnTools()`.

**IPC event flow for a single agent turn**

The engine runs the model↔tool loop (`electron/agent/loop.ts`); the bridge in `electron/ipc/engine-bridge.ts` forwards what it emits. The renderer gets two streams:

```
renderer                         main process
   │                                  │
   ├─ session:prompt ───────────────► runEnginePrompt()
   │                                  │  engine loop runs model↔tool steps
   │ ◄── session:event ───────────────┤  raw session events
   │ ◄── session:projection ──────────┤  typed UI updates: token, thought,
   │                                  │  tool-call, tool-done, todos, usage,
   │                                  │  retry, compact, plan-note, mode-change
   ├─ session:abort ───────────────► abort the running turn
   ├─ session:respond-tool ────────► pending approval (Gate)
   ├─ session:respond-questions ───► pending question resolver
   ├─ session:approve-plan ────────► execute mode with PRD context
```

Live token/thought deltas stream via `session:event`; chips, todos, usage, and status lines arrive as `session:projection`. The session log (JSONL, `cairn-session/1`) is the source of truth for interrupted prefixes and reloads.

**Approvals** — a pure `decide()` (`agent/policy.ts`) turns a tool call's risk, the session mode (ask / auto / yolo / plan) and rules-as-data into allow / ask / deny; the `Gate` holds pending asks with nonces. Do not add per-tool approval prompts elsewhere.

**Shell sandbox** — `bash`, background jobs and model terminals run inside `agent/sandbox.ts` (seatbelt on macOS, bubblewrap on Linux). A tool that spawns processes must go through it; leaving the sandbox is only possible via `bash`'s `unsandboxed`, which always asks.

**Retry and compaction** — the engine retries transient provider failures and compacts context itself (`loop.ts`, `session/`). Do not add a second retry or compaction loop in an IPC handler; `/compact` goes through the command registry (`ipc/engine-commands.ts`).

**Cancellation** — `host.abort(sessionId)` aborts the turn and cancels its pending approvals; the session log keeps the interrupted prefix.

**Output limits** — tools clamp their own output (`tools/schema.ts` `clampMiddle`); adapters should not introduce a second truncation contract.

**Subagents**

`subagent` (one-shot) and `delegate` (continuable) are tools in `electron/agent/tools/subagent.ts`. Children are separate sessions linked to the parent; the bridge forwards their events through the shared subagent channel.

**Plan Mode**

Start a session with `mode: "plan"`, or switch to it, for planning. Plan mode is read-only by policy and the model hands over its plan with `exit_plan_mode`; the renderer shows the plan-review card and approving it starts execute mode with the plan as context.

**System prompt**

`buildAgentSystemPrompt()` in `electron/lib/coding-session-prompt.ts` provides the stable Cairn coding-session context, including the project name, `cwd`, active task and date. The system prompt stays the same for the whole session so provider prompt caching works: the approved plan and mode switches are sent as context on a prompt instead (see "Prompt-cache rules" in [AGENTS.md](AGENTS.md#agent-tools--surfaces)). Plan-mode behavior belongs to the engine's plan-mode prompt.

### Adding a new analytics canvas

1. Create `src/components/graph/XxxCanvas.tsx` following the pattern above
2. Add it to `InsightsView.tsx` — the `InsightsLayout` type, an entry in `LAYOUTS` and a render block
3. If it has its own toolbar controls (zoom, mode toggle etc.), lift that state into `InsightsView`

### Adding a new MCP / AI chat tool

> **First, prefer extending an existing tool.** The model-facing set is consolidated — one tool per intent, with `mode` / `filter` / `action` / `type` enums (`search_tasks filter:"overdue"`, `task_progress action:"claim"`, `delete type:"note"`). Every tool's schema is sent on every request, so a new parameter on an existing tool is far cheaper than a new tool. Run the live A/B test (`electron/lib/tool-schema-optimization.test.ts`, `CAIRN_LIVE_TESTS=1`) to catch tool-selection regressions.

1. Add or extend the Zod schema in `TOOL_SCHEMAS` (`electron/lib/tool-schemas.ts`). Use `CHAT_ONLY_TOOLS` / `CHAT_EXCLUDED_TOOLS` if it is surface-specific. The MCP server and the engine register from this map
2. Describe it: a `TOOL_LABELS` entry in `electron/lib/chat-prompt.ts` (the `TOOLS` array is derived automatically), a `humanizeTool` case in `src/lib/humanize-tool.ts`, and a bucket in `shared/agent/tool-risk.ts` — `APPROVAL_SAFE_TOOLS` for reads, `CAIRN_WRITE_TOOLS` for writes (`tool-risk.test.ts` fails if it is in neither). Name read tools `get_*`, `list_*` or `search_*` so they are listed as reads (`shared/agent/tool-names.ts`)
3. Implement it in `electron/mcp/tools/`. A new mode on a consolidated tool is routed in `consolidated.ts`; a new standalone tool needs a case in `dispatchTool` in `index.ts`
4. Wire up the in-app side in `electron/agent/tools/cairn-executor.ts`: a new standalone tool needs a case there (or in `executeReadTool`, `electron/lib/read-tools.ts`), and note writes need the AI write lock
5. Put any new SQL in the matching `electron/db/*-queries.ts` module
6. Add tests, and a changelog entry

### Adding a new database table

1. Append a migration to the `MIGRATIONS` array in `electron/db/schema.ts`
2. Add typed query helpers in a `electron/db/*-queries.ts` module
3. Add IPC channels as described under [IPC boundary](#ipc-boundary)
4. Add the store slice actions in `src/store/slices/`
5. If the data should sync between devices, look at `shared/sync/schema.ts`

---

## Tests

Unit and component tests live next to the code they cover, under `electron/`, `shared/`, `src/` and `mobile/`. Playwright tests are in `tests/`.

```bash
npm test                  # full gate: licenses + features + compile + all vitest projects
npm run test:fast         # vitest only
npm run test:watch        # watch mode — great for TDD
npm run test:coverage     # coverage report
npm run test:unit         # node project only
npm run test:component    # component project only (React + jsdom)
npm run test:bundle       # shipped-bundle and native-dependency guards
npm run test:e2e          # Playwright smoke tests against the Next.js dev server, IPC mocked
```

vitest runs **three projects** (see `vitest.config.ts`):

- **`node`** — store slices, pure libs, `shared/` and the electron/MCP layer, with the native SQLite shim. Matches `electron/**/*.test.ts`, `shared/**/*.test.ts`, `src/**/*.test.ts` and `src/**/*.test.tsx`, excluding component tests.
- **`component`** — React component tests in **jsdom** via `@testing-library/react`. Matches `src/**/*.component.test.tsx` and loads `vitest.setup.components.ts`. Store-connected components can mock `@/store` with `vi.mock`.
- **`mobile`** — the mobile app's pure-logic tests (`mobile/**/*.test.ts`).

| Test file | What it covers |
|-----------|---------------|
| `electron/db/queries.test.ts` | SQLite query helpers — CRUD, search, soft-delete |
| `electron/notes-files.test.ts` | File I/O, slugs, frontmatter round-trip, writes, startup sync |
| `electron/mcp-server.test.ts` | MCP tools end-to-end on in-memory SQLite |
| `electron/ipc/chat-executor.test.ts` | The in-app Cairn tool executor |
| `electron/ipc/handlers.test.ts` | IPC data layer and `executeReadTool` |
| `electron/agent/**/*.test.ts` | Engine loop, policy, gate, sandbox, session log, tools and host |

Database tests take their fixtures from `electron/test-support/` — don't declare your own `makeDb`.

**Live tests** (mostly `*.live.test.ts`) call a real model or local embeddings. They are skipped unless enabled; `npm run test:live` turns them on, and each file documents the endpoint variables it reads.

**Please add or update tests when:**
- Adding a query helper
- Adding a tool under `electron/agent/tools/`
- Fixing a bug — a test that would have caught it prevents regression

vitest uses a SQLite shim (`vitest-sqlite-shim.cjs`) to load the binary in `vitest-native/`. This is handled automatically.

---

## Submitting a pull request

1. **Fork** the repo and create a branch from `main`: `git checkout -b your-name/feature-description`
2. **Make your changes** — follow the conventions above
3. **Type-check**: `npm run type-check:all` — must pass with zero errors
4. **Tests**: `npm test` — must pass
5. **Commit** with a clear message describing *what* and *why*
6. **Open a PR** against `main`, filling in the template (changes under `mobile/` use `.github/PULL_REQUEST_TEMPLATE/mobile.md`), with:
   - A short description of what changed and why
   - Screenshots or a short screen recording for any UI changes
   - A note on anything you're unsure about or would like feedback on

### PR checklist

- [ ] `npm run type-check:all` passes with zero errors
- [ ] `npm run lint` passes with zero warnings
- [ ] `npm test` passes
- [ ] `npm run test:e2e` passes (required for UI changes or release PRs)
- [ ] No raw colour values — CSS variables only (`var(--accent)`, `var(--text-primary)`, etc.)
- [ ] Type scale and elevation tokens only — no `text-[Npx]` or arbitrary `text-[Nrem]`
- [ ] New IPC handlers wrapped in `handle()` and return `IpcResult<T>`
- [ ] New DB migrations appended (not edited) in `schema.ts`
- [ ] New SQL goes in the `electron/db/*-queries.ts` modules
- [ ] User-facing change recorded in `changelogs/`; version not bumped
- [ ] Screenshots or recording included for any UI changes
- [ ] `useCairnStore()` calls use narrow selectors (not full-store subscriptions)
- [ ] If subscribing to store functions (e.g. `getColumnCards`) ensure raw data (e.g. `cards`) is also in the selector so mutations trigger re-renders
- [ ] List-item components wrapped in `React.memo`
- [ ] Expensive derivations wrapped in `useMemo` (not recomputed every render)
- [ ] IPC-driven state updates that must paint before the next IPC message arrives use `flushSync` to bypass React 18 automatic batching

---

## Good first issues

If you're new to the codebase, these are good places to start. Each one is self-contained, won't conflict with ongoing work, and has clear acceptance criteria.

### 🟢 No TypeScript required

- **Accessibility audit** — check components for missing ARIA labels (`aria-label`, `role`), keyboard navigation gaps, or colour contrast issues. Focus on the Kanban board and the Settings panel first.
- **Docs improvements** — the [cairn-site](https://github.com/ddutchie/cairn-site) docs always lag behind new features. A static HTML/CSS site; some regions are generated, so don't hand-edit anything between its generator markers.
- **Improve the `Good first issues` list** — if you find something genuinely approachable that isn't listed here, add it and open a PR.

### 🟡 TypeScript / React

- **Test coverage for small utilities** — `sanitizeFilename` (`electron/host-shared/text-utils.ts`) and `newId` / `ts` (`electron/db/utils.ts`) have no direct tests. Add a test file next to each.

### 🔴 Electron / SQLite

- **Open issues** — check the [issue tracker](https://github.com/ddutchie/cairn/issues), including anything labelled [`good first issue`](https://github.com/ddutchie/cairn/labels/good%20first%20issue).
- **Teach an existing tool something new** — if there's a question an AI agent can't answer about a workspace, add a `mode` or `filter` to the closest tool, following [Adding a new MCP / AI chat tool](#adding-a-new-mcp--ai-chat-tool). Open an issue first to agree on the shape.

> **Tip:** if you're unsure which file to touch, [ask a question](https://github.com/ddutchie/cairn/issues/new?template=question.md) or leave a comment on the existing issue before writing code.

---

## Questions

[Ask a question](https://github.com/ddutchie/cairn/issues/new?template=question.md) on the issue tracker. We read every one and are happy to help orient you.

For security vulnerabilities, please see [SECURITY.md](SECURITY.md) rather than opening a public issue.
