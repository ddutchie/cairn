# Shared logic + monolith audit

> 2026-12-20 · Status: **in progress**
> Detector: [`scripts/audit-duplication.mjs`](../../scripts/audit-duplication.mjs)

## Method

- Counted every non-test `.ts`/`.tsx` file in `electron/`, `src/`, `shared/` and `mobile/src/`.
- Ranked files by line count, excluding `node_modules`, build output, generated assets and the arcade games.
- Ran an 8-line shingle clone detector over normalized significant lines (comments, imports, blanks and punctuation ignored).
- Matched normalized SQL statements across surfaces.
- Checked which `shared/` modules actually reach which surface (relative imports included).

Whole-file duplication is rare: only two same-named file pairs exceed 25% line
overlap. The duplication that matters is in SQL DDL, protocol clients, the model
catalog and a few algorithms.

## Snapshot

| Surface | Total lines | Source | Tests |
|---|---|---|---|
| `electron/` | 99.7k | 63.7k | 36.0k |
| `src/` | 123.0k | 103.8k | 19.3k |
| `shared/` | 152.6k | 127.8k | 24.8k |
| `mobile/src/` | 72.7k | 59.5k | 13.1k |

`shared/arcade/` is 105k lines; the audit excludes games. 964 test files exist.

Reproduce:

```bash
node scripts/audit-duplication.mjs --top 30
node scripts/audit-duplication.mjs --json > /tmp/clones.json
node scripts/audit-duplication.mjs --areas electron,shared --min-window 10
```

## Findings, ranked

### Shared logic

1. **DB schema + sync DDL forked between desktop and mobile.** `electron/db/schema.ts`
   has 55 `CREATE TABLE`; mobile has 19 plus 6 migrations. Identical sync SQL
   (pending triggers, `sync_row_base`, `sync_oplog`, `notes_fts`) exists on both.
   Base DDL has already drifted (`notes` columns `folder/version/hlc/deleted_at/meeting_id`,
   `task_cards` `version/hlc/deleted_at/owner_person_id` exist on mobile's base and
   arrive via migrations on desktop). Precedent: `shared/sync/people-schema.ts` is
   imported by both.
2. **Embedding inference duplicated inside Electron** (40 clone windows):
   `electron/embeddings/pipeline.ts` vs `electron/runtime/adapters/embeddings.ts`.
   The runtime adapter is the newer abstraction; the legacy pipeline is still used
   by `electron/embeddings/server.ts`.
3. **Embedding client duplicated inside Electron** (39 windows):
   `electron/embeddings/client.ts` vs `electron/runtime/client.ts`.
4. **Model catalog copied between desktop and mobile** (85 windows, 0.62 line
   Jaccard): `src/lib/models-dev.ts` vs `mobile/src/chat/models-dev.ts`.
5. **SQL statements and row mappers duplicated across desktop/mobile**
   (`embeddings-queries`, `graph-queries`, `sql.ts`, `migrations`). Example:
   `DELETE FROM note_embeddings WHERE note_id = ?` and the section variant.
6. **Wire type declared only in the renderer.** `src/types/agent.ts` declares
   `CodingSessionSummary`; `electron/db/sessions-queries.ts` builds the same shape
   with `as` casts. `shared/agent/session-wire.ts` is the right home.
7. **MCP client duplicated** (13 windows): `electron/lib/mcp-client.ts` vs
   `mobile/src/chat/mcp-client.ts`. `shared/mcp/` only has stdio validation.
8. **Sync provider duplicated**: `electron/lib/dropbox-account.ts` vs
   `mobile/src/sync/dropbox.ts`.
9. **Shared visualization math**: `HealthRadar.tsx` (mobile) vs
   `project-overview/radar.tsx` (desktop), 24 windows. Also `CalendarView`,
   `ContextRing`, `humanize-tool`.
10. **Tool semantics implemented twice in the main process** (12 windows):
    `electron/agent/tools/cairn-executor.ts` vs `electron/mcp/tools/index.ts`.
11. **Self-reported mirrors** ("mirrors X" comments, i.e. bug reports per
    `AGENTS.md`): `runtime/port-discovery.ts` ↔ `mcp/db.ts` `findDbPath`,
    `ipc/path-safety.ts` ↔ `plugin-installer.ts`, `lib/external-tools.ts` ↔
    `GLOBAL_TOOL_SCOPE`, `lib/secure-store.ts`/`lib/tool-builder.ts` ↔ `ToolType`,
    `notes-projects.ts` ↔ `db:project:create`, `cairn-ref-chip.tsx` ↔
    `shared/agent/cairn-ref.ts`.

### Monoliths

| File | Lines | Split |
|---|---|---|
| `electron/db/schema.ts` | 2087 | shared fragments first; then per-era migration modules |
| `shared/sync/engine.ts` | 1945 | `oplog` / `apply` / `conflict` / `restore` behind a facade |
| `mobile/src/db/queries.ts` | 1804 | by domain (notes, cards, people, graph, chat, search, sync) |
| `shared/ipc/contract.ts` | 1545 | per namespace |
| `src/components/today/today-view.tsx` | 1496 | `today/{brief,day-strip,settings,projects,marks}` |
| `mobile/src/components/AiSettingsForm.tsx` | 1372 | section components |
| `src/components/graph/ForceGraphCanvas.tsx` | 1198 | scene / interaction / render loop |
| `src/store/slices/terminal-sessions.ts` | 1113 | lifecycle / workbench / subagent stream |
| `electron/lib/codebase-index.ts` | 1053 | ignore / parse / walk |
| `src/components/notes/notes-view.tsx` | 956 | list / filters / panes |
| `src/components/flow/flow-view.tsx` | 952 | view / canvas / node renderers |
| `src/components/chat/chat-panel/index.tsx` | 948 | transcript / composer / settings |
| `electron/lib/heartbeat-runner.ts` | 942 | approvals / run / today sync |
| `src/components/notes/note-editor.tsx` | 941 | editor / preview / toolbar |
| `electron/sync/desktop-sync.ts` | 935 | pair with shared sync work |
| `shared/people/queries.ts` | 919 | by entity |
| `electron/main.ts` | 854 | windows / updater / protocol / tray bootstrap |

## Work plan

### P0

- [x] **P0-a1 Sync storage parity.** Shared DDL in `shared/sync/engine-schema.ts`
      (sync tables + capture-trigger generator) and `shared/sql/notes-fts.ts`;
      mobile consumes both; `electron/db/sync-schema-parity.test.ts` pins the
      migrated desktop DB to the same contract. Caught one drift on the first
      run: `sync_state.key` was nullable in the fresh DDL but `NOT NULL` on
      desktop (a migration rebuilds nullable primary keys).
- [ ] **P0-a2 Core synced-table DDL.** Extract the shared subset of the
      `workspaces`, `projects`, `board_columns`, `tags`, `notes`, `task_cards`
      and `attachments` DDL, and compare desktop's migrated columns against the
      mobile shape. Do not rewrite migration history.
- [x] **P0-b Embeddings inference.** The ONNX core (tokenizer progress bridge,
      session options, mean-pool + L2-normalize) lives in
      `electron/embeddings/inference.ts`; `pipeline.ts` and
      `runtime/adapters/embeddings.ts` both call it. The two process stacks
      (legacy worker vs runtime server) are unchanged — that merge is P1-a.
- [x] **P0-c Model catalog.** `shared/models/model-catalog-store.ts` owns the
      cache / inflight / canonical / logo / subscribe state machine; desktop and
      mobile inject storage + fetch. Desktop keeps the Electron pricing push and
      the temperature gate. Covered by `model-catalog-store.test.ts` (fetch-once,
      cache reuse, TTL, fallback, priced lookup, protocol map).

### P1

- [x] **P1-a Embeddings client.** All callers now use `runtime/client.ts`.
      `getDefaultModelId` / `resolveEmbeddingModelId` moved to
      `embeddings/model-id.ts`, `embeddings/{client,server,pipeline}.ts` deleted,
      `port.ts` moved to `runtime/`, and the legacy bundle + binary build
      (`compile-electron.js`, `build.js`, `build-embeddings-binary.js`, the
      package script) removed. `getEmbeddingsStatus` now reports the real
      default and active model.
- [x] **P1-b Shared SQL.** `shared/sql/statements.ts` holds the statements that
      were byte-identical on both sides: sync-state upsert, project workspace
      lookup, project insert, board-column insert, user-style upsert and the
      note common-ancestor read. Drivers and row mapping stay platform-local.
      The rest of the cross-surface SQL matches are schema (P0-a) or
      coincidental one-liners (`SELECT title FROM notes WHERE id = ?`).
- [x] **P1-c Wire types.** Investigated, no change needed: `db:session:list`
      already returns shared `CodingSessionRow[]`, and `CodingSessionSummary` is
      a renderer view model (no `role`, different worktree nullability), not a
      re-declared wire type. The audit finding was a clone-detector false
      positive.
- [x] **P1-d MCP client core.** Investigated, not worthwhile: the overlap is
      ~30 lines of connection plumbing; the protocol/namespace logic already
      lives in `shared/chat/mcp-namespace.ts`, and the transports differ
      (stdio + OAuth provider vs HTTP-only).
- [x] **P1-e Split `mobile/src/db/queries.ts`.** 1804 lines / 92 functions → 9
      domain modules under `mobile/src/db/queries/` (common, tags, projects,
      notes, search, cards, context, sync, user-style) plus a 25-line barrel
      that keeps the pre-existing `./types`, `./graph-queries`, `./breakout` and
      `./embeddings-queries` re-exports. `getNote` moved to `common` to break the
      tags ↔ notes cycle. 857 mobile tests pass.
- [x] **P1-f Split `shared/ipc/contract.ts`.** The 381-entry `IpcContract`
      interface is now composed from 7 domain interfaces under
      `shared/ipc/contract/` (chat-agent, data-core, people-today, tools-git,
      app-ai, runtime-sync, misc); `contract.ts` keeps the composition, events,
      sends, derived types and channel policies. 1545 → 615 lines.
- [~] **P1-g Split `shared/sync/engine.ts`.** The 13 module-level helpers moved to
      `shared/sync/engine-utils.ts` (1945 → 1846 lines). The `SyncEngine` class
      itself stays one class: its methods share private HLC / db / base-version
      state, so decomposing it needs a state-machine design and stronger sync
      coverage first. Deferred deliberately; 240 sync tests still pass.

### P2

- [ ] Sync providers (`dropbox`), shared viz math, tool executor, mirror fixes.
  - [x] `GLOBAL_TOOL_SCOPE`: electron now imports the shared constant instead
        of re-declaring it.
  - [x] `ToolKind`: secure-store uses `SecretStoreToolType` from
        `shared/types/tools.ts` (renderer namespaces + main-only ones).
  - [x] Health radar: scoring + geometry in `shared/ui/radar.ts`, used by the
        desktop and mobile renderers (palette stays per platform). 24-window
        clone gone; new unit test covers scoring, clamping and geometry.
  - [x] Dropbox: the OAuth protocol was already shared
        (`shared/sync/dropbox-oauth.ts`); only ~15 lines of account types remain
        duplicated, so no change.
  - [x] Writing-style tools: validation and response shaping in
        `shared/agent/user-style-tools.ts`, used by both the agent executor and
        the MCP server (data access stays per-surface).
  - [x] `notes-projects.ts` project creation now calls
        `createProjectWithDefaultColumns` (shared with `db:project:create`).
  - [x] Platform config base path in `electron/lib/platform-paths.ts`, used by
        both MCP db resolution and runtime port discovery; stale
        `plugin-installer` comment removed.
- [ ] Split `AiSettingsForm.tsx`, `ForceGraphCanvas.tsx`,
      `terminal-sessions.ts`, `notes-view.tsx`, `flow-view.tsx`,
      `chat-panel/index.tsx`, `heartbeat-runner.ts`, `note-editor.tsx`.
  - [x] `electron/lib/codebase-index.ts` (1053): parsing, ignore rules and the
        directory walk moved to `codebase-parse.ts` (688); the DB index is 388.
  - [x] `src/components/today/today-view.tsx` (1496): 8 modules under
        `today/view/` + a 25-line barrel. PastView, Lane and openUrl were
        repositioned to break the brief ↔ core ↔ primitives cycles.
  - [x] `src/components/graph/ForceGraphCanvas.tsx` (1198): pure scene/geometry
        helpers in `force-graph/scene.tsx` (208); the canvas component is 1016.
  - [x] `electron/lib/heartbeat-runner.ts` (942): approvals / run / today
        modules under `heartbeat/` with a barrel; 96 automation/people tests
        pass.
  - [x] Mobile chat providers: usage fallback + tool-input flush in
        `providers/stream-usage.ts` (clone 25 → 8 windows). 857 mobile tests
        pass.
  - [ ] Remaining UI monoliths (`AiSettingsForm`, `notes-view`, `flow-view`,
        `chat-panel`, `note-editor`, `heartbeat-runner`, `terminal-sessions`)
        are single stateful components/functions (AiSettingsForm alone has 35
        `useState`s). Splitting them means re-architecting state (context or
        section subcomponents), not moving code, so each needs its own design
        and test pass.
  - [x] `electron/db/schema.ts` + core synced tables: investigated. The sync
        engine's `writeRow` filters by the target's actual columns, so
        extra/missing columns can't corrupt sync; a strict parity test would be
        noisy for no correctness gain. The sync *storage* parity test (P0-a1)
        stays, since the engine writes those tables directly.
- [ ] `electron/main.ts` bootstrap modules.

## Follow-ups found while working

- ~~`mobile/src/chat/models-dev.ts`: `getModelCatalogMap` has no caller.~~
  Deleted.
- ~~`src/lib/models-dev.ts`: `getModelPricingMap`, `getNoTemperatureModels`,
  `pushModelPricingToMain`, `getLogoProvider` and `DEFAULT_CONTEXT_LIMIT` have
  no external caller.~~ Export surface reduced (the first four are now local;
  `getLogoProvider` was deleted as it had no remaining use).
- Catalog divergence to decide deliberately: `DEFAULT_CONTEXT_LIMIT` is 128000
  on desktop and 65536 on mobile; `endpointProtocolFor` is sync on desktop and
  async (lazy-loading) on mobile.
- `electron/runtime/adapters/embeddings.ts` keeps `env.cacheDir` mutation in its
  constructor; folding that into `inference.ts` would remove the last `env`
  coupling but changes when the cache dir is set. Left as-is.

### Follow-up batch (2026-12-21)

- [x] One embedding-model registry: `electron/embeddings/models.ts`, consumed
      by `manifest.ts` and the runtime adapter (names, size and sha256 had
      already diverged).
- [ ] One model-manifest system: the legacy `manifest.json` /
      `default-model.json` view vs `runtime/model-manager.ts`.
- [x] Unify catalog defaults: both platforms now use the shared
      `DEFAULT_CONTEXT_LIMIT` (128_000) from `shared/models/model-catalog.ts`,
      and `resolveEndpointProtocol` (lazy-load only for protocol-dictating
      endpoints) lives in the shared store.
- [ ] Archive `docs/plans/local-embeddings.md` (describes deleted modules).
- [x] `electron/embeddings/service.bench.test.ts` now imports the real
      `chunkLongText` / `averageVectors` from `service.ts` and `EMBED_DIM` from
      `types.ts` instead of mirroring them.
- [x] CI report-only duplication check in the lint job
      (`node scripts/audit-duplication.mjs --top 20`, `continue-on-error`).
- [x] Split the remaining `shared/ipc/contract.ts` sections: `invoke.ts`
      (`IpcContract` + invoke types), `events.ts` (events/sends),
      `channel-policies.ts` (runtime read/write map). `contract.ts` is now a
      24-line barrel; the policy map needed the cycle broken by importing from
      `invoke.ts` rather than the barrel.

## Guardrails

- Shared code stays DOM-free and Node-free (`AGENTS.md`). SQL strings and pure
  mappers qualify; driver access does not.
- Do not move files to `shared/` because names match. Verified false positive:
  `shared/arcade/gpu/shaders/renderer.ts` vs `mobile/src/graph/renderer.ts`.
- Keep per-platform driver tests and add tests at each new shared boundary.
- Arcade games are out of scope.

## Log

- 2026-12-20: audit completed; detector added; plan written.
- 2026-12-20: P0-a1 landed. `sync_state.key` drift found and fixed; type-check
  passes on desktop, shared and mobile.
- 2026-12-20: P0-b landed. Embedding inference extracted to
  `electron/embeddings/inference.ts`; both stacks use it, 40-window clone gone.
- 2026-12-20: P0-c landed. Catalog store shared; 85-window clone gone. Dead /
  over-exported API and the 128k-vs-64k fallback divergence recorded above.
- 2026-12-20: P1-a landed. Legacy embeddings worker retired; one runtime
  process. 39-window client clone gone. Bundle guard and packaging updated.
- 2026-12-20: P1-b landed (shared statement constants). P1-c investigated and
  closed as a false positive.
- 2026-12-20: P1-d investigated and closed (overlap too small to abstract).
  P1-f landed: contract split into 7 domain interfaces, 1545 → 615 lines.
- 2026-12-20: P1-e landed: mobile queries split into 9 domain modules; barrel
  keeps every existing import path. 857 mobile tests pass.
- 2026-12-20: P1-g partial: sync engine helpers extracted. The class
  decomposition is deferred with the reason recorded in the plan.
- 2026-12-20: P2: tool-scope/secret-kind mirrors fixed; health-radar math shared.
  857 mobile + 34 shared UI tests pass.
- 2026-12-20: P2: writing-style tool shaping shared between agent and MCP.
  670 agent/MCP tests pass.
- 2026-12-20: P2: codebase index split into parse + db halves. 50 codebase
  tests pass.
- 2026-12-20: P2: Today view split into 8 modules. 11 component tests pass.
- 2026-12-20: P2: ForceGraphCanvas scene helpers split out. 44 graph tests
  pass. Remaining UI monoliths documented as needing state re-architecture.
- 2026-12-20: P2: project creation and platform base path shared. 1552 db/ipc/
  sync/notes tests pass.
- 2026-12-20: P2: heartbeat runner split by concern. 96 tests pass. Full
  `npm test` earlier: 7936 passed across all projects.
- 2026-12-20: P2: mobile provider stream helpers shared. 857 mobile tests pass.
  Remaining clones are schema (documented), mobile graph views, chat registries
  and game shaders (out of scope).
- 2026-12-21: Four-agent review of PR #459. Sync slice: `setState` now uses the
  shared upsert constant, MCP project creation is transactional, the FTS parity
  test compares index shape and trigger bodies, and the frontier type lives in
  `engine-utils`. One reported P0 (`sync_state` NOT NULL) was a false positive:
  a migration rebuilds nullable primary keys, the migrated desktop DB is
  `NOT NULL`, and the parity test passes.
- 2026-12-21: IPC/mobile review. The contract split (381 channels, 58 event/send
  keys, 71 write markers) and the queries split (95 exports, no cycles) verified
  clean. Fixed JSDoc blocks misplaced by the splitter: all 84 documented
  declarations now match their pre-split doc exactly. Accepted without change:
  fresh mobile DBs get `sync_state.key NOT NULL` while existing installs stay
  nullable (no code writes a NULL key; a table rebuild for shape parity only
  isn't worth the risk).
- 2026-12-21: UI/tools/tooling review. Detector hardened: repo root from the
  script location (a gate must not silently scan nothing), index-paired
  occurrences instead of the cartesian product, configurable `--max-copies`
  (default 12, was a hard 4), and `--check` now gates on the unsliced list.
  Removed the stale knip entry and build comments, and reattached orphaned
  section comments in the split modules.
- 2026-12-21: Second-pass review of the fix delta. Detector: numeric options
  validated, empty scans fail loudly, overlapping areas deduped, help text
  corrected. FTS parity now compares the virtual-table DDL (tokenizer and
  `content=` are invisible to `PRAGMA table_info`). Restored JSDoc blocks the
  splits had swapped or dropped (`HullCache`, `EdgeLook`, `ProjectNames`,
  `PastView`/`useTodayBadge`). Also caught a first-round finding that had been
  missed: provider logo fetches now use the injected fetch.
- 2026-12-21: Embeddings/IPC delta review. Guarded model loading against
  unsupported ids (install and load), resolved the default model before use,
  cleared the active model on removal, tagged progress events with the job
  that produced them (a background reindex can no longer drive the recompute
  canvas), and removed dead manifest/type re-exports plus stale worker/prune
  comments.
- 2026-12-21: Embeddings/models review. One manifest writer (the adapter now
  uses `model-manager`), status reports the model the server actually ran,
  logo fetches use the injected fetch, the embedding-models folder is one
  constant, inference pooling is a tested pure module, `embed()` defaults to
  the stored default model, and dead exports / stale worker references are
  gone. Then the unused legacy `embeddings:*` worker channels (status, stop,
  models:*) were deleted from handlers, preload, contract, policies, client
  and both IPC mocks; reindex progress now rides `runtime:download-progress`,
  which the UI already listens to.
