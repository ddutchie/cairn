# Plans

Current design and refactor plans live here. When a plan is finished or
dropped, move it to `../archive/` so this directory only holds live work.

## Current

- `agent-engine-design.md` — the engine that replaced the DeepSeek harness (draft for review).
- `ui-consistency-pass.md` — UI consistency audit (2026-11-01).
- `unified-agent-session.md` — decided: fork instead of a merged session type.
- `agent-chat-split.md` — chat stays in the drawer, coding moves into the Agent view with preview tabs (draft v2 after four reviews, 2026-12-10).
- `morning-brief.md` — daily brief and connected-apps strategy: Today shipped in 3.2.0; connector tiers 2–3 still open.
- `people-layer.md` — People as a first-class entity, attendee auto-capture, 1:1 loop (draft for review, 2026-11-18).
- `mobile-people.md` — People tab, Teams and team editing on the phone, then the phone-sized pictures (draft, 2026-11-20).
- `apple-foundation-models-provider.md`, `iphone-duo.md`, `local-embeddings.md`
  (in progress), `mcp-payload-optimization.md`, `mobile-app-viability.md` (draft),
  `mobile-capture-and-widgets.md`, `mobile-skia-graph.md`, `sync-attachments.md`,
  `sync-lifecycle-hardening.md` — feature plans with their own status headers.
- Also here: `codebase-map.md`, `the-workspace.md`, `workspace-3d.md`, `mobile-desktop-parity.md`,
  `mobile-routing-analysis.md`, `mobile-tab-bar.md`, `mobile-today.md`, and the arcade and
  graphics plans (`arcade-improvements.md`, `arcade-overhaul.md`, `native-metal-arcade.md`,
  `gpu-rendering.md`, `gpu-visuals-next.md`, `gpu-world-scale.md`, `cinderwatch-realism.md`,
  `little-fire-cave-network.md`, `little-fire-tv-surround.md`).

## Retired (`../archive/`)

- `arcade-joints-and-poses.md` — complete (2026-12-05): one pose path, typed skeletons, layered foe poses, knees and elbows, sockets.
- `cordis-runtime.md`, `dsh-0.1.2-alpha.3-evaluation.md`,
  `electron-host-runtime.md` — DeepSeek harness era (Historical banner).
- `remove-dsh.md` — complete (2026-10-30), kept as the migration record.
- `approval-gating-audit.md` — superseded by the engine approval work.
- `shared-logic-refactor.md` — complete (2026-11-16, PRs #285–#304), kept as the execution record.
