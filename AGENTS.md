<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Cairn — Agent Architecture Guide

## Stack summary

- **Electron + Next.js 16** (App Router, static export) — desktop app
- **Cairn agent engine** (`electron/agent/`) — one engine drives chat, coding and automation turns: pi-ai model streaming, JSONL sessions (`cairn-session/1`), tools, approvals (pure `decide()` policy + `Gate`), subagents, goals, jobs, terminals, LSP, hooks, compaction. The IPC handlers reach it through `electron/ipc/engine-bridge.ts`; app I/O goes through `electron/agent/host-store.ts`. History written by the retired DeepSeek harness is imported on first touch (`agent/session/legacy-import.ts`). Design: `docs/plans/agent-engine-design.md`
- **Tailwind CSS v4** — all colours via CSS custom properties (`var(--token)`), never raw Tailwind colour names
- **Zustand** — domain slices in `src/store/slices/`; composed in `src/store/index.ts`
- **better-sqlite3** — v13+ N-API (single binary for Electron + pkg/Node 24 + Node), arch-separated (arm64 + x64); all DB access goes through IPC from the renderer
- **D3 v7.9.0** — all SVG analytics rendering

## Styling rules

Start with [`docs/design-language.md`](docs/design-language.md) for how views are composed (headings, item cards, hero, colour-for-status, what we removed on purpose). The rules below are the mechanical layer under it.

- **All colours** must use CSS variables: `var(--background)`, `var(--accent)`, `var(--text-primary)`, etc.
- **Alpha variants**: `color-mix(in srgb, var(--token) X%, transparent)` — never hardcode `rgba()`
- **Font sizes**: use the type scale only: `text-2xs` (9px: counts, kbd, timestamps), `text-xs` (10.5px: UI default), `text-sm` (12.25px: body, inputs, card titles), `text-base` (14px), then `text-lg`+ for headings (all × `--font-scale`). No arbitrary `text-[Nrem]` sizes, and never `text-[Npx]` (pixel classes don't scale with the font size setting). The only arbitrary sizes left are data-density cases (timeline bars, matrix cells) and display numerals.
- **Elevation**: `shadow-elev-1` (resting cards, raised controls), `shadow-elev-2` (menus, popovers, tooltips, hovered cards), `shadow-elev-3` (modals, floating panels, dragged items). Themed in `globals.css`. Don't use Tailwind's `shadow-sm…2xl` or raw shadow colours. The one exception is the accent/danger glow on the chat send and stop buttons, which is colour, not elevation (an explicit `color-mix` shadow).
- **Labels**: sentence case. Use `SectionLabel` / `MicroLabel` from `ui/labels.tsx`; never `uppercase tracking-*`. The sidebar group headers in `DockSidebar` are the one deliberate exception.
- **Primitives**: every icon-only button is an `IconButton` (required `label` → tooltip + accessible name; one shape, `FOCUS_RING`, `pressed` for toggles). The `cairn/icon-button-label` lint rule (`eslint-rules/cairn.mjs`) reports any icon-only `<button>`; a deliberate exception carries `eslint-disable-next-line cairn/icon-button-label -- <why>`. Hover hints on other controls use `Tooltip`, not `title=`; keep `title=` only to show truncated text in full. Menus use `DropdownMenu`, rich floating panels use `Popover`, searchable pickers use `Combobox`, plain pickers use `Select`. Don't hand-roll `absolute … z-50` popovers.
- **Monospace**: `font-mono` is for code, paths, kbd and numeric counts, not dates or status words.
- **Font scaling**: `--font-scale` CSS variable is set on `<html>` inline by `applyFontScale()`. Root `font-size: calc(14px * var(--font-scale))`. SVG `fontSize` attributes must be multiplied by `useFontScale()` from `src/lib/viz/hooks.ts`.

## Native modules

- **better-sqlite3 (v13+, N-API)**: better-sqlite3 ≥13 is built on the N-API, so one prebuilt binary (shipped inside the package at `node_modules/better-sqlite3/prebuilds/<platform>-<arch>.node`) is ABI-stable across Electron, the pkg Node 24 runtime, and system Node. `scripts/rebuild-native.js` fans the in-package prebuild out to `electron-native/<arch>/better_sqlite3_electron.node`, `pkg-native/<arch>/better_sqlite3.node`, and `vitest-native/better_sqlite3.node` (arch-separated so a single macOS build ships both arm64 + x64, resolved at runtime via `process.arch`). On macOS it also re-signs each copy ad-hoc with an explicit identifier (`codesign -s - -i cairn-better-sqlite3-<arch>`): the shipped prebuilds are linker-signed, and dyld SIGKILLs an ad-hoc-signed `pkg` binary that dlopens them. The only place a `Database` is constructed is `electron/db/client.ts` (Electron) and the MCP runtime (`mcp-server.ts`, dev) / packaged `cairn-mcp` via `resolveMcpNativeBinding()` — plus the readonly workspace-detection probe in `electron/mcp/db.ts` (`findDbPath`, readonly + closed immediately) and the `query_db` worker process in `electron/mcp/tools/sql-worker.ts` (readonly, given the parent's binding path by `sql-runner.ts`) — always passing `nativeBinding` for the arch-matched addon. The standalone `cairn-mcp` binary must run independently of the app (so agents can read/write the workspace while Cairn is closed), which is why it bundles its own Node runtime + sqlite rather than reusing the Electron one; `build-mcp-binary.js` stages the addon as a real sidecar next to the executable and re-signs it on macOS. Helper functions in `electron/db/queries.ts` and `electron/db/graph-queries.ts` may be imported from `electron/mcp/tools/*` — they run on the already-constructed `db` handle regardless of which TS file defines them (see `electron/mcp/tools/codebase.ts`, which already does `import * as q from "../../db/queries"`). Never construct a `Database` outside those bootstrap sites in production/runtime code. (Test code is exempt — vitest runs in plain Node via the `vitest-sqlite-shim.cjs` alias, and v13's `exports` map means the shim must import the package main entry, not `better-sqlite3/lib/*`.)
- **onnxruntime-node is PINNED to 1.23.x (currently 1.23.2) — do not bump.** We ship mac Intel (x64) alongside arm64, and onnxruntime-node dropped the `darwin/x64` prebuild in **1.24.0** (every release since, up to 1.31.1 as checked 2026-11-01, is macOS-arm64-only; 1.23.2 is the newest patch that still ships x64). The loader does a hard `require('../bin/napi-v6/${process.platform}/${process.arch}/onnxruntime_binding.node')` with no fallback, so ≥1.24 cannot start the embeddings server on an Intel Mac. `@huggingface/transformers` (4.3.2 at last check) declares an exact `onnxruntime-node` (1.30.0 at last check), which can drop further than the pin; an npm `override` (`"onnxruntime-node": "1.23.2"` in `package.json`) forces it back. This is safe because Cairn creates the `InferenceSession` itself from `onnxruntime-node` (`electron/embeddings/pipeline.ts`, `electron/runtime/adapters/embeddings.ts`) and only uses transformers for tokenizers; verified 2026-11-01 by running the cached bge-small model on 1.23.2 under Node and Electron 45. Bumping onnxruntime-node therefore requires either (a) cross-compiling onnxruntime from source for darwin-x64, or (b) an explicit decision to drop mac Intel support.

## Shell sandbox

`electron/agent/sandbox.ts` wraps agent shell commands (bash, background jobs, model terminals) so writes stay within the cwd + temp/cache dirs: macOS `sandbox-exec` seatbelt, Linux `bwrap`, none on Windows. Mode lives in `agentConfig.sandbox` (default `workspace-write`; read via `getSandboxMode()` in host-store). `bash`'s `unsandboxed` param sets `RiskInfo.escalation`, which `decide()` always turns into an ask (even in yolo) with no grants offered. `.git/hooks` and the command folders `~/.cargo/bin` and `~/.yarn/bin` stay read-only inside it, and for Go, Bun and pnpm only the cache folders are writable (`HOME_CACHES`), so a sandboxed command cannot put a program on PATH; the mode is read per command. MCP servers and the `workflow` tool are not sandboxed.

## Build

```bash
npm run compile         # rebuilds dist-electron/ + dist-mcp/mcp-server.bundle.js
npm run type-check:all  # type-check renderer + electron (always run after changes)
```

Arcade games (`shared/arcade/`) are six 2D games; play and screenshot them in a browser with `npm run arcade:play` — see [`docs/arcade-play.md`](docs/arcade-play.md). To add a game, follow [`docs/arcade-new-game.md`](docs/arcade-new-game.md). A Little Fire, the other 3D games and the 3D engine live in their own repository, `ddutchie/little-fire`; don't add 3D here.

esbuild is stricter than tsc — backticks inside template literals must be unescaped at the template level. Use `import * as z from "zod"` (not `import { z }`) in all Electron files.

**Pull requests:** GitHub's default template (`.github/PULL_REQUEST_TEMPLATE.md`) is the desktop one. For changes under `mobile/`, use `.github/PULL_REQUEST_TEMPLATE/mobile.md` instead — pass its contents with `gh pr create --body-file`, or open the PR with `?template=mobile.md`. GitHub cannot choose a template by changed path.

**Never bump the project version.** The release scripts (`scripts/release.sh` for desktop, `scripts/releasemobile.sh` for mobile) bump the version and update the JSON automatically at release time — leave `package.json` / `mobile/app.json` untouched.

### Changelog rule (always keep the changelog ahead of the version)

Whenever you make a user-facing change, record it in a changelog **without being asked**. Always write to the changelog whose version is the next release *above the current package version* — never edit a changelog at or below the shipped version.

- **Desktop**: changelogs live in `changelogs/`; the current version is `version` in `package.json`.
- **Mobile**: changelogs live in `mobile/changelogs/`; the current version is `expo.version` in `mobile/app.json` (not `mobile/package.json`, which is stale).

**Exception — games.** Work on the arcade games (`shared/arcade/`, `ArcadeView`, and game assets) is not app-facing: never add it to a changelog (`changelogs/` or `mobile/changelogs/`) or to the What's New modal (`scripts/features.config.js`). A change that touches both a game and the app records only the app part.

Procedure for the relevant target (desktop and/or mobile):

1. Find the highest `changelogs/v*.md` file and compare its version to the current package version.
2. **If the latest changelog version is already `>` the current version**, append your entry to that existing file — it is the pending release. (e.g. version `2.4.6` + latest changelog `v2.4.7.md` → edit `v2.4.7.md`.)
3. **If no changelog is ahead of the current version** (the latest is `<=` the version), create a new file named for the next version above the current one — default to a patch bump (e.g. version `2.4.7`, latest changelog `v2.4.7.md` → create `v2.4.8.md`), unless the change clearly warrants a minor/major.

This guarantees `release.sh`'s gate (`changelogs/v<next>.md` must exist for the chosen bump) is satisfied, so the pending changelog and the version bump stay in lockstep — you never have to be told which changelog to touch.

### "What's New" modal rule (announce major features)

The What's New modal (`src/components/layout/NewFeatureModal.tsx`) is generated from a curated source, exactly like `licenses.json`:

- **Source of truth**: `scripts/features.config.js` (the `FEATURES` array). Hand-authored.
- **Generator**: `scripts/generate-features.js` → `src/generated/new-features.json` (git-ignored, baked into the static export). Runs in `build.js`, the `dev` script, and CI (next to `generate-licenses.js`).
- **Runtime**: `src/lib/new-features-registry.ts` reads the generated JSON — never edit the registry by hand.

**When you ship a MAJOR, user-facing feature, add an entry to `scripts/features.config.js`** (not every changelog line — only headline features worth announcing on launch; fixes and internal work stay in `changelogs/` only). Append at the end in release order with a stable, never-reused `id` (e.g. `v2.6.0-my-feature`), the release `version` (`vX.Y.Z`), a short `title`, a one-word-ish `category`, a `description`, and 3–4 `highlights` (a `"Prefix: rest"` highlight bolds the prefix). Run `node scripts/generate-features.js` after editing; it validates the shape and rejects duplicate ids.

**Gating is per MINOR version, not exact patch**: the modal auto-shows all *unseen* entries whose minor matches the newest minor in the registry. So a headline feature dropped in 2.6.1 still surfaces to a user who already saw 2.6.0, but a user who saw 2.6.0's entries only sees the new 2.6.1 ones (the per-user `seenFeatures` ids prevent re-shows).

**Condensing housekeeping**: one card per minor. When a new minor ships (e.g. `v2.6.0`), condense the previous minor's cards into a single `v2.5.x` entry — stable `id` `"v2.5.x"`, `version` `"v2.5.x"` (the generator accepts the `.x` suffix), a short "Cairn 2.5 — Highlights" title, and one `"Prefix: rest"` highlight per feature. Ancient majors can be merged into a single `v1.x` card covering the whole line. Condensed cards are never auto-shown (they aren't the newest minor); they only appear when the user browses What's New from Settings (forceOpen).

### Marketing site sync (cairn-site, sibling checkout)

The static site renders from generated sources — never hand-edit generated regions (markers `NAV`/`TABLE`/`ROWS`/`PAGENAV`/`HEAD`/`HEADER`/`VIEWS`):

1. `node scripts/export-site-data.js > /tmp/site-data.json` — app tool inventory (`TOOL_SCHEMAS` + `toolCategory`) and view labels/shortcuts (computed from `NUMBERED_VIEWS` exactly like the app's shortcut handler).
2. Diff it against the site's `docs/_tools.json` (kinds matter only for MCP-listed tools; chat-only descriptions are site-tuned copy) and `docs/_views.json`. New/removed tools or shortcut-order changes mean the site needs a copy update.
3. On the site: update `_tools.json` / `_views.json` (+ `_nav.json` for new pages), run `node sync-site.mjs` (and `--check` in CI), regenerate screenshots with `npm run screenshots` here (the fixture seeds Today/usage/repo-tree data; output lands in `../cairn-site/assets/screenshots/`).
4. Update the site's `SITE-SYNC.md` (version + touched pages + log row).

Test-side rule: every bridge path the typed clients (`src/lib/ipc/*`) address must exist on BOTH page-script mocks (`tests/fixtures/ipc-mock.ts`, `tests/fixtures/screenshot-fixture.ts`) — enforced by `src/test-utils/ipc-mock-parity.test.ts`, which derives required paths from the client sources. When you add an IPC channel, extend the mocks in the same change.

## Views and navigation

| View | Key | Component |
|------|-----|-----------|
| Overview | `⌘1` | `ProjectOverview` |
| Notes | `⌘2` | `NotesView` |
| Today | Sidebar (above Automations) | `TodayView` (own entry `docs/today.html` on the site) |
| Extra views | `⌘3`–`⌘9` | Sidebar order over visible views (`NUMBERED_VIEWS` in `layout/sidebar-utils.ts`; default: Board `KanbanBoard`, Calendar, Idea Flow `IdeaFlowView`, Agent, People `PeopleView`, Knowledge Graph `KnowledgeGraphView` — Force, 3D and Radial, Insights `InsightsView` — all analytics canvases, Automations, Usage). The sidebar's single Calendar entry reopens this-project or all-projects, whichever was used last; when the project calendar is hidden, the sidebar shows an all-projects Calendar button instead (it always opens `calendar-all`, whatever scope was last used) and `calendar-all` takes the number; and Insights takes ⌘9 by default, so Automations and Usage only get a number when earlier views are hidden. The site's shortcuts table (`docs/_views.json`, generated from this order — see "Marketing site sync") must match. Hide views in Settings → Sidebar & views to compress |
| Settings | — | `SettingsView` |

`activeView` union (`src/types/app.ts`): `"overview" | "notes" | "board" | "flow" | "calendar" | "calendar-all" | "agent" | "people" | "graph" | "insights" | "automations" | "today" | "usage" | "chat" | "search" | "settings" | "arcade"`. The views a user can hide are `ToggleableView` (`slices/ui-layout.ts`)

## Knowledge Graph vs Insights split

**KnowledgeGraphView** (`src/components/graph/KnowledgeGraphView.tsx`) — Force-directed, 3D and Radial tree layouts. Reads from `graphData` store slice (populated by `loadGraph()`). `GraphLayoutMode = "force" | "radial" | "3d"`.

**InsightsView** (`src/components/graph/InsightsView.tsx`) — hosts the analytics canvases: eight over notes and tasks, plus Relationships and Org chart for people (which live alongside it in `src/components/graph/`, next to the KnowledgeGraph canvases and the shared scaffold). Also calls `loadGraph()` on mount (same as KGV) because canvases scope data via `useScopeSets`/`useScopedData(nodes)` which needs `graphData.nodes` populated. Local `InsightsLayout` type — not stored in the global store.

## Analytics canvas architecture

All analytics canvases follow the same pattern:

```
InsightsView
  └── <XxxCanvas nodes={allNodes} ... />
        ├── useContainerDims(ref)     — ResizeObserver → { width, height }
        ├── useScopedData(nodes)      — derives activeProjects, scopedCards etc. from store
        ├── useFontScale()            — returns fontScale number for SVG fontSize scaling
        └── D3 / SVG rendering
```

Shared modules:
- `src/lib/viz/hooks.ts` — renderer-generic: `useFontScale`, `useContainerDims`, `useResizeObserver`, `useRelativePointer`, `useNow`, `useThemeRepaint` (also used by agent/, usage/ and the Overview radar)
- `src/lib/viz/color.ts` — `resolveCssVar()` / `createCssVarReader()` for canvas-2D colour lookups, `withAlpha`, `tokenToCssVar`
- `graph/analyticsHooks.ts` — Insights store selectors: `useScopeSets`, `useScopedData`
- `graph/analyticsUtils.ts` — `PRIORITY_COLOR`, `PRIORITY_WEIGHT`, `CANVAS_PAD`, `truncateName`, `HOUR_MS`, `DAY_MS`
- `graph/AnalyticsShared.tsx` — `<CanvasEmptyState>`, `<CanvasCallout>`, `<SvgTimeAxis>`
- Tag colours: `TAG_PALETTE` in `src/lib/constants.ts`

## Store slices

| Slice | File | Key exports |
|-------|------|-------------|
| UI | `slices/ui.ts` (composer over `ui-appearance` + `ui-ai-config` + `ui-layout`) | `theme`, `setTheme`, `fontScale`, `setFontScale`, `activeView`, `setView`, `applyFontScale`, `applyTheme` |
| Workspace | `slices/workspace.ts` | `workspaces`, `projects`, `createProject`, `updateProject` |
| Board | `slices/board.ts` | `columns`, `cards`, `createCard`, `updateCard`, `moveCard` |
| Notes | `slices/notes.ts` | `notes`, `createNote`, `updateNote`, `deleteNote` |
| Tags | `slices/tags.ts` | `tags`, `createTag`, `updateTag` |
| Chat | `slices/chat.ts` | `threads`, `messages`, `sendMessage` |
| Tools | `slices/tools.ts` | Workspace MCP servers + custom services (CRUD/cache only; execution is main-process) |
| Graph | `slices/graph.ts` | `graphData`, `graphLoading`, `graphFilters`, `graphLayout`, `loadGraph`, `setGraphLayout`, `setGraphFilters` |
| Selectors | `slices/selectors.ts` | `getWorkspaceProjects`, `getProjectNotes`, `search` |
| Commands | `slices/commands.ts` | `customCommands`, `fetchCommands`, `createCommand`, `updateCommand`, `deleteCommand` |
| Automations | `slices/automations.ts` | `automations`, `fetchAutomations`, runs, schedules |
| Notifications | `slices/notifications.ts` | `notifications`, `fetchNotifications`, `markNotificationRead`, polling |
| Coding agents | `slices/coding-agents.ts` | `agents`, `fetchAgents`, `saveAgent`, `deleteAgent`, `setDefaultAgent` |
| User style | `slices/user-style.ts` | `userStyle`, `fetchUserStyle`, `saveUserStyle` |
| Terminal sessions | `slices/terminal-sessions.ts` | `terminalSessions`, jobs bridge, session summaries |

Hydration: `hydrate()` (web/localStorage) and `hydrateFromElectron()` both restore `theme` and `fontScale` from localStorage on startup.

## Font scale

```
FontScale = 1 | 1.1 | 1.2 | 1.3 | 1.4
DEFAULT_FONT_SCALE = 1.2  (M)
FONT_SCALE_KEY = "fontScale"  (localStorage key)
```

`applyFontScale(scale)` sets `document.documentElement.style.setProperty("--font-scale", scale)`. This overrides the CSS cascade `:root { --font-scale: 1 }` via inline style specificity.

## Data model (abbreviated)

```
Workspace
  └── Project
        ├── Note[]           (.md file + SQLite row)
        ├── BoardColumn[]
        │     └── TaskCard[]
        ├── IdeaFlow
        │     ├── IdeaFlowNode[]
        │     └── IdeaFlowEdge[]
        └── ChatThread
              └── ChatMessage[]
```

Notes write to both `.md` files and SQLite simultaneously. (Dashboards were removed in 3.1.3; any legacy `type="dashboard"` row is converted to a markdown note at boot by `electron/db/legacy-dashboards.ts`.)

## Where things live

Before writing a helper, look here. If the thing exists, use it; if it almost fits, extend it.

| Concept | Home | Notes |
|---|---|---|
| Domain and wire types | `shared/types/`, `shared/agent/session-wire.ts`, `shared/chat/registry-schema.ts` | Renderer and main import these with `import type`. Never re-declare a wire type in `src/`. |
| IPC channels and payloads | `shared/ipc/contract.ts` | Main registers with `registerContractHandle` (`electron/ipc/registry.ts`); renderer calls through `src/lib/ipc/<namespace>.ts`. |
| IPC result envelope | `electron/ipc/result-helpers.ts` (`handle`) | Main returns `{ data } \| { error }`; the typed client unwraps it. |
| Dates and relative time | `shared/format/date.ts` | Includes `formatRelative`, `formatWhenAbsent`, `formatWhenRelative`. |
| Numbers, tokens, bytes, durations | `shared/format/number.ts` | `formatCompact` (`upper` for `K` vs `k`), `formatCompactWithMillion`, `formatBytesBinary`, `formatBytesSI`, `formatMegabytes`, `formatDurationMs`. No rendered string changes — pick the function that matches. |
| Error to message | `errMsg` (`electron/host-shared/errors.ts`) | |
| Frontmatter read and write | `electron/host-shared/frontmatter.ts` (`parseFrontmatter`, `stringifyNoteFile`) | The only module that imports `gray-matter`: called directly, it runs `---js` headers. |
| Markdown to text, wikilinks | `shared/notes/text.ts`, `shared/notes/wikilinks.ts` | |
| Secrets in text (keys, tokens, passwords, codes) | `shared/security/secrets.ts` (`findSecrets`, `redactSecrets`, `spokenWithoutSecrets`) | `name=value` pairs and objects: `shared/chat/redaction.ts` (`redactSensitiveText`, `redactValue`), which uses it. Anything read aloud passes `spokenWithoutSecrets` in `shared/voice/`. |
| LLM base URL, defaults | `electron/lib/llm.ts` (`normaliseBaseUrl`, `buildApiUrl`) | Do not resolve keys/models outside the handler that owns them (see F4; `llm-config.ts` lands in B2). |
| Model calls | `electron/agent/provider.ts` (streaming), `electron/agent/one-shot.ts` (single reply) | There is no other transport. |
| Tool schemas (Cairn data tools) | `electron/lib/tool-schemas.ts` (`TOOL_SCHEMAS`) | |
| Chat toolset for small context windows | `electron/lib/compact-tools.ts` | Used when `usesCompactChatTools(contextWindow)`. Same tool names as `TOOL_SCHEMAS`, fewer arguments, reads through `query_db`. See `docs/sql-tools.md`. |
| Find-and-replace for edit tools | `shared/text/replace-text.ts` (`replaceText`) | Matches across line endings and curly/plain punctuation. `edit` and `edit_note` use it; don't use `String.replace` with model text (`$&` is expanded). |
| Messages sent mid-turn | `src/hooks/useChatMessageQueue.ts` (owner), `session:inbox` → `AgentHost.setInbox`, `takeMessages` in `electron/agent/loop.ts` | The window's queue is the truth; the engine is only offered a copy, takes from it between steps and reports each one with a `user/message` event carrying its queue id. Whatever it didn't take is sent as a prompt when the turn ends. |
| Retrying a model request | `shared/agent/retry.ts` (`createRetryPlan`, `requestedDelayMs`, `retryNoticeText`), `electron/agent/reachability.ts` (`isOffline`) | Three budgets: a passing error, a busy provider (honours its `retry-after`), and offline (limited by time). An unknown host only counts as offline if it has answered since the app started or the machine has no network; otherwise it is treated as a wrong address. Mobile uses the simple backoff only. |
| Long tool results | `electron/agent/tool-output.ts` | The loop cuts every result to `resultLimit` and saves the whole text in the session's folder; `get_full_output` reads it. A tool sets `maxResultChars` for a lower limit, or `Infinity` when the UI draws its result. Don't clamp in the tool. |
| Per-surface toolsets | `electron/agent/tools/index.ts` (`buildToolset`), shown by `electron/lib/tool-inventory.ts` | |
| Shell sandbox | `electron/agent/sandbox.ts` | |
| Session worktrees | `electron/lib/session-worktree.ts`, `electron/ipc/worktree-handlers.ts` (`git:worktree*`) | Main writes `session_worktrees`; `allowedCodeRoots` (`sessions-queries.ts`) is the one list of folders file and git IPC may reach. Renderer: `src/lib/session-worktree.ts` (`prepareSessionFolder`, `workbenchFolderList`); the workbench's folder (checkout or worktree) is `currentWorkbenchFolder` in the terminal-sessions slice; shared status reads in `src/lib/worktree-status.ts`. |
| DB access | `electron/db/*-queries.ts` on the handle from `electron/db/client.ts` | |
| Saving a note (row + `.md`) | `electron/lib/note-commit.ts` (`commitWithNoteFile`, `relinkWithNoteFiles`) | A failed file write rolls the row back. Don't call `writeNoteFile` after committing. |
| UI primitives | `src/components/ui/` | See "Styling rules". |
| Viz hooks and colour helpers | `src/lib/viz/` | |
| Syntax highlight colours | `shared/notes/syntax-palette.ts` | Renderer builds on it; no raw hex in components. |

(Future rows — `shared/agent/tool-names.ts`, `shared/agent/risk.ts`, `shared/net/address.ts`, `electron/lib/proc.ts`, `electron/lib/git-exec.ts`, `electron/ipc/session-guards.ts`, `electron/ipc/engine/session-state.ts`, `electron/agent/profiles.ts`, test-support modules — get added in the PR that creates each module.)

## Rules that keep it that way

- **Search before you write.** For any parser, validator, formatter, id/path check or config lookup, search `shared/` and the table above first. A second copy "kept local to avoid a dependency" is not allowed; move the original to `shared/` instead.
- **Pure logic used by both processes goes in `shared/`** (no Electron, no Node-only APIs). Main-only helpers go in `electron/lib/`. Renderer-only helpers go in `src/lib/`.
- **A comment that says "mirrors X" is a bug report.** Import X.
- **The renderer never touches `window.electron` directly** outside `src/lib/ipc/` and `src/store/ipc.ts`.
- **Tests take fixtures from the test-support modules** (once A1 lands in `electron/test-support/`). Do not declare `makeDb` in a test file.
- **Retired names stay out of live code.** `cordis`, `dsh`, `engine-tool-*`, `pwsh`, `str_replace_editor` belong only in `electron/agent/session/legacy-import.ts`, migrations and `docs/archive/`.
- **Plans in `docs/plans/` are current or marked.** When a plan is finished or dropped, move it to `docs/archive/`.

## Agent tools & surfaces

- **Source of truth**: `TOOL_SCHEMAS` in `electron/lib/tool-schemas.ts` (minus `CHAT_ONLY_TOOLS` on MCP, minus nothing on chat/coding — chat gates deletes via approval instead of exclusion)
- **Per-surface inventory**: `electron/lib/tool-inventory.ts` builds each surface's toolset with the engine's own `buildToolset` (chat = Cairn tools only, no `read`/`edit`/`bash`; coding = + filesystem/exec stack, subagents, goals, jobs, terminals; automation-dev = file tools only; MCP = minus chat-only) — served by `runtime:tools:inventory`, displayed in Settings → AI tabs
- **Prompt-cache rules**: providers cache by request prefix (tools → system prompt → messages), so nothing in that prefix may change mid-session. Built-in tools keep a fixed order with connector tools last (`buildToolset`), and the tool list never changes during a session; the skill list is sent as context, not in the `skill` tool's description; the date and the open project are facts (`electron/lib/session-facts.ts`, `PromptRequest.currentFacts`) sent only when they change; mode switches and the approved plan go in a prompt's model-only `context` (logged on `user/message`), never the system prompt; request-time pruning cuts from the start of the history in steps (`agent/context.ts`). A user who wants different tools forks the session (`agent/session/fork.ts`, `session:fork`): chat → chat, chat → coding and coding → coding, never coding → chat
- **Coding prompt**: `electron/lib/coding-session-prompt.ts` carries the board-tracking workflow (In Progress → Review/Done, PRD checklists, session summaries); chat prompt is `buildSystemPrompt` in `electron/lib/chat-prompt.ts`
- Never construct a `Database` instance outside `electron/db/client.ts` (Electron), `mcp-server.ts` (MCP runtime), the readonly probe in `electron/mcp/db.ts` (`findDbPath`), and the readonly `query_db` worker in `electron/mcp/tools/sql-worker.ts` — those are the only four ABI bootstrap sites (see "Native modules" above)
- All DB writes from renderer go through `ipc()` / `ipcAwait()` to the Electron main process
- `graphData` is lazy — only populated when `loadGraph(activeWorkspaceId)` is called. Both `KnowledgeGraphView` and `InsightsView` call it on mount.
- D3 `fontSize` in SVG must always be multiplied by `useFontScale()` — never hardcode px values

## Project Management

Track work in Cairn through the cairn MCP server; it sends its own workflow when you connect (`electron/mcp/instructions.ts`).

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
