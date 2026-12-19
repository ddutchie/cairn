/**
 * Cairn — Rich screenshot fixture (shared by Route A + B)
 * Deterministic, marketing-grade workspace: Cairn HQ with 3 projects, 38 notes, 65 cards, 27 tags — 133 graph nodes.
 */

// Build-time only: the session factory's SOURCE is embedded into the page
// script (the page itself stays import-free). See src/test-utils/session-mock.
import { buildSessionMock } from "../../src/test-utils/session-mock";
import { buildPeopleFixture } from "./people-fixture";
import * as fs from "node:fs";
import * as path from "node:path";

export const WS_ID = "ws-cairn-hq";
export const PROJ_A = "proj-cairn-core";
export const PROJ_B = "proj-mobile";
export const PROJ_C = "proj-design-system";
export const TAG_BUG = "tag-bug";
export const TAG_FEAT = "tag-feature";
export const TAG_DOCS = "tag-docs";
export const TAG_RESEARCH = "tag-research";
export const TAG_DESIGN = "tag-design";
export const TAG_PLANNING = "tag-planning";
export const TAG_ARCH = "tag-architecture";
export const TAG_INFRA = "tag-infrastructure";
export const TAG_UX = "tag-ux";
export const TAG_MOBILE_T = "tag-mobile";
export const TAG_SYNC_T = "tag-sync";
export const TAG_AI = "tag-ai";
export const TAG_SEARCH = "tag-search";
export const TAG_PERF = "tag-performance";
export const TAG_SECURITY = "tag-security";
export const TAG_RELEASE = "tag-release";
export const TAG_ROADMAP = "tag-roadmap";
export const TAG_ANALYTICS = "tag-analytics";
export const TAG_AUTOMATION = "tag-automation";
export const TAG_ONBOARDING = "tag-onboarding";
export const TAG_TESTING = "tag-testing";
export const TAG_REFACTOR = "tag-refactor";
export const TAG_API = "tag-api";
export const TAG_CONTENT = "tag-content";
export const TAG_BACKEND = "tag-backend";
export const TAG_POLISH = "tag-polish";
export const TAG_MIGRATION = "tag-migration";
export const NOW = "2026-08-27T10:00:00.000Z";

const col = (id: string, projectId: string, name: string, type: string, order: number) => ({
  id, projectId, workspaceId: WS_ID, name, type, order, createdAt: NOW, updatedAt: NOW,
});

export const SCREENSHOT_SNAPSHOT = {
  workspaces: [
    { id: WS_ID, name: "Cairn HQ", description: "Marketing fixture", icon: "🗂️", createdAt: NOW, updatedAt: NOW },
  ],
  projects: [
    { id: PROJ_A, workspaceId: WS_ID, name: "Cairn \u2014 Personal Knowledge Base", description: "Core product", icon: "🧠", status: "active", priority: "high" as const, tagIds: [TAG_FEAT, TAG_DOCS], codeDirectory: "/tmp/cairn-demo", createdAt: NOW, updatedAt: NOW },
    { id: PROJ_B, workspaceId: WS_ID, name: "Mobile Companion", description: "iOS + Android", icon: "📱", status: "active", priority: "medium" as const, tagIds: [TAG_FEAT], codeDirectory: null, createdAt: NOW, updatedAt: NOW },
    { id: PROJ_C, workspaceId: WS_ID, name: "Design System", description: "Tokens & components", icon: "🎨", status: "active", priority: "medium" as const, tagIds: [TAG_DESIGN, TAG_DOCS], codeDirectory: null, createdAt: NOW, updatedAt: NOW },
  ],
  notes: [
    { id: "note-vision", projectId: PROJ_A, workspaceId: WS_ID, title: "Product Vision", content: "# Product Vision\n\nCairn is a local-first notes, tasks and agentic desktop app.\n\n- **Private by default** — everything stays on your machine\n- **AI that works with your data** — chat, coding agent, and automations\n- **Beautiful, fast** — a delight to open every day\n\n> [!NOTE]\n> Local-first means plain `.md` files you can read anywhere.\n\n## Architecture at a Glance\n\n| Layer | Technology | Purpose |\n|---|---|---|\n| Editor | CodeMirror 6 | Markdown + live preview with widgets |\n| State | Zustand + better-sqlite3 | Local-first single source of truth |\n| Search | FTS5 + onnxruntime | Keyword + semantic hybrid retrieval |\n| Runtime | Electron + Next.js 16 | Desktop shell + static export |\n\n## System Flow\n\n```mermaid\ngraph TD\n  A[Vault — .md files] --> B[SQLite index]\n  B --> C{Query}\n  C -->|semantic| D[Embeddings]\n  C -->|keyword| E[FTS5]\n  D --> F[Knowledge Graph]\n  E --> F\n  F --> G[Insights]\n  G --> H[Chat & Agent]\n```\n\n- [x] Agent engine + heartbeat\n- [ ] Mobile companion GA\n- [ ] Widget gallery (Publish / Metrics / Focus)\n\nSee [[Roadmap 2026]] and [[Sync Engine RFC]] for next steps.", contentText: "Product Vision Cairn is a local-first notes tasks and agentic desktop app.", tagIds: [TAG_DOCS, TAG_ARCH], linkedNoteIds: ["note-roadmap","note-architecture"], linkedCardIds: ["card-1"], isPinned: true, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-roadmap", projectId: PROJ_A, workspaceId: WS_ID, title: "Roadmap 2026", content: "# Roadmap 2026\n\n| Quarter | Focus |\n|---|---|\n| Q3 | Onboarding polish, sync engine |\n| Q4 | Mobile companion, shared workspaces |\n\n```ts\nconst ship = () => \"fast\";\n```\n\n- [x] Agent engine\n- [ ] Widget gallery\n\nLinks: [[Product Vision]] · [[Agent Principles]]", contentText: "Roadmap 2026 Q3 Onboarding polish", tagIds: [TAG_FEAT, TAG_ROADMAP], linkedNoteIds: ["note-agent"], linkedCardIds: [], isPinned: false, type: "note" as const, folder: "Planning", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-agent", projectId: PROJ_A, workspaceId: WS_ID, title: "Agent Principles", content: "# Agent Principles\n\nThe built-in coding agent should feel like a teammate:\n\n1. Plan before acting\n2. Keep a clear todo list\n3. Prefer workspace conventions\n\n$E = mc^2$\n\n$$\\sum_{i=1}^n i = \\frac{n(n+1)}{2}$$", contentText: "Agent Principles Plan before acting", tagIds: [TAG_AI], linkedNoteIds: [], linkedCardIds: ["card-6"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-research", projectId: PROJ_A, workspaceId: WS_ID, title: "Meeting — User Research", content: "# User Research — May\n\n**Likes**\n- 'It finally understands my vault'\n- 'The agent reads my notes and just gets it'\n\n**Wants**\n- Cross-note AI summaries\n- Smarter automations", contentText: "User Research", tagIds: [TAG_RESEARCH], linkedNoteIds: [], linkedCardIds: [], isPinned: false, type: "note" as const, folder: "Research", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-canvas", projectId: PROJ_A, workspaceId: WS_ID, title: "Idea Canvas — Q3 Bets", content: "# Q3 Bets\n\nWe should double down on **offline AI** and **graph views**.", contentText: "Q3 Bets", tagIds: [TAG_FEAT, TAG_ROADMAP], linkedNoteIds: ["note-vision"], linkedCardIds: ["card-8"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-mobile", projectId: PROJ_B, workspaceId: WS_ID, title: "Mobile Spec", content: "# Mobile Spec\n\nAccess notes, board, chat from any phone on the local network.\n\n```mermaid\ngraph LR\n  Phone-->|QR| Desktop\n  Desktop-->|LAN| Phone\n```", contentText: "Mobile Spec", tagIds: [TAG_DESIGN, TAG_MOBILE_T], linkedNoteIds: [], linkedCardIds: ["card-12"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-sync", projectId: PROJ_A, workspaceId: WS_ID, title: "Sync Engine RFC", content: "# Sync Engine RFC\n\nCRDT vs OT for offline-first sync. Propose Automerge + WAL.\n\n| Approach | Pros | Cons |\n|---|---|---|\n| CRDT | Merge-safe | Size |\n| OT | Compact | Central server |\n\n[[Sync — Conflict Resolution]]", contentText: "Sync Engine RFC CRDT", tagIds: [TAG_FEAT, TAG_RESEARCH, TAG_SYNC_T], linkedNoteIds: ["note-sync-conflict","note-offline"], linkedCardIds: ["card-2"], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-embeddings", projectId: PROJ_A, workspaceId: WS_ID, title: "Embeddings Pipeline", content: "# Embeddings\n\nLocal transformer + onnxruntime for semantic search.\n\n```ts\nawait embed('hello world')\n```", contentText: "Embeddings Pipeline", tagIds: [TAG_FEAT, TAG_AI, TAG_SEARCH], linkedNoteIds: ["note-search-rfc"], linkedCardIds: ["card-7"], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-tokens", projectId: PROJ_C, workspaceId: WS_ID, title: "Design Tokens v2", content: "# Tokens v2\n\nSage #8faf6f is new default. Warm neutrals, stone palette.\n\n| Token | Light | Dark |\n|---|---|---|\n| --accent | #8faf6f | #8faf6f |\n| --background | #fdfcf8 | #1a1917 |", contentText: "Design Tokens", tagIds: [TAG_DESIGN, TAG_DOCS, TAG_POLISH], linkedNoteIds: [], linkedCardIds: ["card-13","card-30"], isPinned: true, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-metrics", projectId: PROJ_C, workspaceId: WS_ID, title: "Health Radar Spec", content: "# Health Radar\n\n6-axis radar: Done, Momentum, Focus, Knowledge, Flow, Calm.\n\n```mermaid\nradarBeta\n  axis done, momentum, focus, knowledge, flow, calm\n  curve teamA{85,70,60,90,75,80}\n```", contentText: "Health Radar", tagIds: [TAG_DESIGN, TAG_ANALYTICS], linkedNoteIds: [], linkedCardIds: ["card-14"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-architecture", projectId: PROJ_A, workspaceId: WS_ID, title: "System Architecture Overview", content: "# System Architecture Overview\n\nElectron main + Next.js renderer + better-sqlite3.\n\n```mermaid\ngraph TD\n  Main[Electron Main]-->DB[(SQLite)]\n  Renderer[Next.js]-->IPC[IPC]\n  IPC-->Main\n  DB-->FTS[FTS5]\n  DB-->Embed[Embeddings]\n```\n\n| Process | Responsibility |\n|---|---|\n| Main | DB, file IO |\n| Renderer | UI, Zustand |", contentText: "System Architecture Overview Electron main", tagIds: [TAG_ARCH, TAG_INFRA], linkedNoteIds: ["note-tech-stack","note-vision"], linkedCardIds: ["card-21"], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-tech-stack", projectId: PROJ_A, workspaceId: WS_ID, title: "Tech Stack Decisions", content: "# Tech Stack Decisions\n\n| Choice | Why |\n|---|---|\n| better-sqlite3 v13 | N-API, pkg + Electron |\n| onnxruntime 1.23 | darwin/x64 prebuild |\n| Zustand | Minimal, slices |\n| D3 7.9 | Graph + insights |", contentText: "Tech Stack Decisions", tagIds: [TAG_ARCH, TAG_INFRA], linkedNoteIds: ["note-architecture"], linkedCardIds: [], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-offline", projectId: PROJ_A, workspaceId: WS_ID, title: "Offline Storage & WAL", content: "# Offline Storage & WAL\n\nWrite-ahead log + .md file mirror. Every note write hits SQLite + filesystem.\n\n- [x] WAL mode\n- [ ] Conflict UI", contentText: "Offline Storage WAL", tagIds: [TAG_SYNC_T, TAG_BACKEND], linkedNoteIds: ["note-sync"], linkedCardIds: ["card-22"], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-codebase-map", projectId: PROJ_A, workspaceId: WS_ID, title: "Codebase Map — Modules", content: "# Codebase Map — Modules\n\nIndex TS files → symbols → relations. Used by Architecture to show symbol references.\n\n```mermaid\ngraph LR\n  File-->Symbol\n  Symbol-->Relation\n  Relation-->Graph\n```", contentText: "Codebase Map Modules", tagIds: [TAG_ARCH, TAG_SEARCH], linkedNoteIds: [], linkedCardIds: ["card-23"], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-retro", projectId: PROJ_A, workspaceId: WS_ID, title: "Sprint 34 Retro", content: "# Sprint 34 Retro\n\n**Shipped**\n- Screenshot harness (deterministic)\n- Sage rebrand\n\n**Next**\n- Widget gallery\n- Mobile GA\n\n| Metric | Value |\n|---|---|\n| Velocity | 34 pts |\n| Bugs | 2 |", contentText: "Sprint 34 Retro", tagIds: [TAG_PLANNING, TAG_RELEASE], linkedNoteIds: [], linkedCardIds: ["card-24"], isPinned: false, type: "note" as const, folder: "Planning", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-interviews", projectId: PROJ_A, workspaceId: WS_ID, title: "User Interviews — JTBD", content: "# User Interviews — JTBD\n\n> \"I want my notes to be queryable, not just searchable.\"\n\n| Job | Pain | Opportunity |\n|---|---|---|\n| Capture | Friction | Quick add |\n| Recall | Forgot | Semantic |\n| Act | Manual | Agent |", contentText: "User Interviews JTBD", tagIds: [TAG_RESEARCH, TAG_UX], linkedNoteIds: ["note-research"], linkedCardIds: [], isPinned: false, type: "note" as const, folder: "Research", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-pricing", projectId: PROJ_A, workspaceId: WS_ID, title: "Pricing & Packaging", content: "# Pricing & Packaging\n\nFree & open source. No cloud, no subscription.\n\n| Tier | Price | Includes |\n|---|---|---|\n| OSS | $0 | Everything local |\n| Sponsors | $9/mo | Priority + themes |", contentText: "Pricing Packaging", tagIds: [TAG_CONTENT, TAG_RELEASE], linkedNoteIds: [], linkedCardIds: [], isPinned: false, type: "note" as const, folder: "Planning", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-automations-cookbook", projectId: PROJ_A, workspaceId: WS_ID, title: "Automations Cookbook", content: "# Automations Cookbook\n\nCron + every + webhook. Each run can write a note.\n\n```mermaid\nsequenceDiagram\n  participant Cron\n  participant Runner\n  participant LLM\n  Cron->>Runner: tick\n  Runner->>LLM: prompt + context\n  LLM-->>Runner: note\n```", contentText: "Automations Cookbook", tagIds: [TAG_AUTOMATION, TAG_DOCS], linkedNoteIds: ["note-metrics"], linkedCardIds: ["card-25"], isPinned: false, type: "note" as const, folder: "Automations", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-chat-themes", projectId: PROJ_A, workspaceId: WS_ID, title: "Chat Themes & Personalities", content: "# Chat Themes & Personalities\n\nSwitchable bubble styles, fonts, gradients. Community catalog.\n\n| Theme | Vibe |\n|---|---|\n| Default | Sage, clean |\n| Midnight | OLED |\n| Paper | Warm |", contentText: "Chat Themes", tagIds: [TAG_DESIGN, TAG_UX, TAG_POLISH], linkedNoteIds: [], linkedCardIds: ["card-26"], isPinned: false, type: "note" as const, folder: "Design", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-coding-sessions", projectId: PROJ_A, workspaceId: WS_ID, title: "Coding Agent — Session Log", content: "# Coding Agent — Session Log\n\nPlan → execute → verify loop. Sessions persist with todos.\n\n- [x] Agent engine\n- [x] Tool approvals\n- [ ] Multi-agent", contentText: "Coding Agent Session Log", tagIds: [TAG_AI, TAG_TESTING], linkedNoteIds: ["note-agent"], linkedCardIds: ["card-27"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-sync-conflict", projectId: PROJ_A, workspaceId: WS_ID, title: "Sync — Conflict Resolution", content: "# Sync — Conflict Resolution\n\nHLC + sync_row_base for last-write-wins with conflict copy.\n\n| Scenario | Result |\n|---|---|\n| Same HLC | Tie-break by origin |\n| Deleted | Tombstone |", contentText: "Sync Conflict Resolution", tagIds: [TAG_SYNC_T, TAG_BACKEND, TAG_INFRA], linkedNoteIds: ["note-sync","note-offline"], linkedCardIds: ["card-28"], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-search-rfc", projectId: PROJ_A, workspaceId: WS_ID, title: "Search Pipeline RFC", content: "# Search Pipeline RFC\n\nHybrid FTS5 + embeddings. RRF fusion.\n\n```ts\nconst results = await hybridSearch(query, { k: 20 })\n```\n\n| Stage | Latency |\n|---|---|\n| FTS | 5ms |\n| Embed | 40ms |", contentText: "Search Pipeline RFC", tagIds: [TAG_SEARCH, TAG_AI, TAG_PERF], linkedNoteIds: ["note-embeddings"], linkedCardIds: ["card-29"], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-onboarding-copy", projectId: PROJ_A, workspaceId: WS_ID, title: "Onboarding Tour Copy", content: "# Onboarding Tour Copy\n\n5-step tour: vault → notes → board → graph → chat.\n\n> [!TIP]\n> Keep each step under 20 words.\n\n- [ ] Write copy\n- [x] Add progress dots", contentText: "Onboarding Tour Copy", tagIds: [TAG_ONBOARDING, TAG_CONTENT], linkedNoteIds: [], linkedCardIds: ["card-31"], isPinned: false, type: "note" as const, folder: "Planning", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-perf-budget", projectId: PROJ_A, workspaceId: WS_ID, title: "Performance Budget", content: "# Performance Budget\n\n| Budget | Limit | Current |\n|---|---|---|\n| Cold start | 1.2s | 0.9s |\n| Graph 100 nodes | 16ms | 12ms |\n| MD preview | 8ms | 6ms |", contentText: "Performance Budget", tagIds: [TAG_PERF, TAG_INFRA], linkedNoteIds: [], linkedCardIds: ["card-32"], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-threat-model", projectId: PROJ_A, workspaceId: WS_ID, title: "Threat Model & Keys", content: "# Threat Model & Keys\n\nAPI keys in OS keychain (secret://). No plaintext in localStorage.\n\n```mermaid\nflowchart LR\n  Key-->Keychain\n  Keychain-->App\n  App-->|secret://| Storage\n```", contentText: "Threat Model", tagIds: [TAG_SECURITY, TAG_API], linkedNoteIds: [], linkedCardIds: ["card-33"], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-release-v28", projectId: PROJ_A, workspaceId: WS_ID, title: "Release Notes v2.8", content: "# Release Notes v2.8\n\nHighlights since v2.7.x (condensed).\n\n| Feature | Status |\n|---|---|\n| Unified Runtime | Shipped |\n| Note fonts | Shipped |\n| Mobile deep-link | Beta |", contentText: "Release Notes v2.8", tagIds: [TAG_RELEASE, TAG_DOCS], linkedNoteIds: ["note-retro"], linkedCardIds: [], isPinned: false, type: "note" as const, folder: "Planning", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-api-spec", projectId: PROJ_A, workspaceId: WS_ID, title: "API — MCP & Tool Builder", content: "# API — MCP & Tool Builder\n\nMCP servers + custom services. Tool attachments per project.\n\n| Tool | Scope |\n|---|---|\n| mcpQuery | Read-only |\n| agent.spawn | Coding |", contentText: "API MCP Tool Builder", tagIds: [TAG_API, TAG_DOCS, TAG_ARCH], linkedNoteIds: [], linkedCardIds: ["card-34"], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-testing-strategy", projectId: PROJ_A, workspaceId: WS_ID, title: "Testing Strategy — Unit + E2E", content: "# Testing Strategy\n\nVitest + Playwright. Screenshot harness mocks IPC.\n\n- [x] IPC mock\n- [x] Mock graph (130 nodes)\n- [ ] Visual regression", contentText: "Testing Strategy", tagIds: [TAG_TESTING, TAG_REFACTOR], linkedNoteIds: [], linkedCardIds: ["card-35"], isPinned: false, type: "note" as const, folder: "RFC", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-mobile-protocol", projectId: PROJ_B, workspaceId: WS_ID, title: "Mobile Sync Protocol", content: "# Mobile Sync Protocol\n\nQR + PIN over LAN. No cloud relay.\n\n```mermaid\nsequenceDiagram\n  Phone->>Desktop: scan QR\n  Desktop->>Phone: HLC + token\n  Phone->>Desktop: sync\n```", contentText: "Mobile Sync Protocol", tagIds: [TAG_MOBILE_T, TAG_SYNC_T, TAG_SECURITY], linkedNoteIds: ["note-mobile"], linkedCardIds: ["card-36"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-push", projectId: PROJ_B, workspaceId: WS_ID, title: "Push & Background Sync", content: "# Push & Background Sync\n\nLocal network push via WebSocket. No FCM.\n\n| Event | Push? |\n|---|---|\n| Note edit | yes |\n| Task done | yes |", contentText: "Push Background Sync", tagIds: [TAG_MOBILE_T, TAG_INFRA], linkedNoteIds: [], linkedCardIds: ["card-37"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-store-copy", projectId: PROJ_B, workspaceId: WS_ID, title: "App Store Copy", content: "# App Store Copy\n\n**Tagline:** Think clearly. Ship faster.\n\n| Asset | Copy |\n|---|---|\n| Title | Cairn — Local PKM |\n| Subtitle | Notes, tasks, AI — offline |", contentText: "App Store Copy", tagIds: [TAG_CONTENT, TAG_ONBOARDING], linkedNoteIds: [], linkedCardIds: ["card-38"], isPinned: false, type: "note" as const, folder: "Planning", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-qr-deep", projectId: PROJ_B, workspaceId: WS_ID, title: "QR Pairing Deep Dive", content: "# QR Pairing Deep Dive\n\n6-digit PIN fallback for cameras that can't scan.\n\n> [!WARNING]\n> Tokens expire in 5 minutes.", contentText: "QR Pairing Deep Dive", tagIds: [TAG_MOBILE_T, TAG_SECURITY], linkedNoteIds: ["note-mobile-protocol"], linkedCardIds: ["card-39"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-offline-queue", projectId: PROJ_B, workspaceId: WS_ID, title: "Offline Queue & Retry", content: "# Offline Queue & Retry\n\nPending sync queue with exponential backoff.\n\n| State | Retry |\n|---|---|\n| Online | immediate |\n| Offline | 30s → 5m |", contentText: "Offline Queue Retry", tagIds: [TAG_MOBILE_T, TAG_BACKEND, TAG_PERF], linkedNoteIds: ["note-sync-conflict"], linkedCardIds: ["card-40"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-typography", projectId: PROJ_C, workspaceId: WS_ID, title: "Typography Scale", content: "# Typography Scale\n\nrem-based, never px. --font-scale drives calc(14px * var).\n\n| Role | Size |\n|---|---|\n| xs | 0.714rem |\n| sm | 0.786rem |\n| base | 0.857rem |", contentText: "Typography Scale", tagIds: [TAG_DESIGN, TAG_POLISH], linkedNoteIds: ["note-tokens"], linkedCardIds: [], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-icons", projectId: PROJ_C, workspaceId: WS_ID, title: "Icon System — 72% Fill", content: "# Icon System — 72% Fill\n\nOpaque + transparent variants. Lucide base.\n\n| Icon | Fill |\n|---|---|\n| Project | 72% |\n| Note | 48% |", contentText: "Icon System 72% Fill", tagIds: [TAG_DESIGN, TAG_POLISH], linkedNoteIds: ["note-tokens"], linkedCardIds: ["card-41"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-motion", projectId: PROJ_C, workspaceId: WS_ID, title: "Motion & Spring Curves", content: "# Motion & Spring Curves\n\n120ms snappy, 220ms smooth. No bouncy.\n\n```mermaid\ngraph LR\n  A[Trigger]-->B[120ms snap]\n  B-->C[Settle]\n```", contentText: "Motion Spring Curves", tagIds: [TAG_UX, TAG_POLISH, TAG_DESIGN], linkedNoteIds: [], linkedCardIds: ["card-42"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-accent-variants", projectId: PROJ_C, workspaceId: WS_ID, title: "Accent Variants — Sage & More", content: "# Accent Variants\n\nSage #8faf6f is default. 8 presets.\n\n| Preset | Hex |\n|---|---|\n| Sage | #8faf6f |\n| Stone | #a8a29e |\n| Sky | #0ea5e9 |", contentText: "Accent Variants", tagIds: [TAG_DESIGN, TAG_DOCS], linkedNoteIds: ["note-tokens"], linkedCardIds: ["card-43"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "note-tokens-deep", projectId: PROJ_C, workspaceId: WS_ID, title: "Token Studio — Light/Dark Sync", content: "# Token Studio — Light/Dark Sync\n\nCSS vars per theme. Accent trio per mode.\n\n| Token | Dark | Light |\n|---|---|---|\n| --surface | #1f1e1c | #fdfcf8 |\n| --accent-dim | mix 12% | mix 10% |", contentText: "Token Studio", tagIds: [TAG_DESIGN, TAG_INFRA], linkedNoteIds: ["note-tokens","note-typography"], linkedCardIds: ["card-44"], isPinned: false, type: "note" as const, folder: "", createdAt: NOW, updatedAt: NOW, version: 1 },
  ],
  columns: [
    col("col-a-backlog", PROJ_A, "Backlog", "backlog", 0),
    col("col-a-todo", PROJ_A, "To Do", "todo", 1),
    col("col-a-inprog", PROJ_A, "In Progress", "in_progress", 2),
    col("col-a-review", PROJ_A, "Review", "review", 3),
    col("col-a-done", PROJ_A, "Done", "done", 4),
    col("col-b-backlog", PROJ_B, "Backlog", "backlog", 0),
    col("col-b-todo", PROJ_B, "To Do", "todo", 1),
    col("col-b-review", PROJ_B, "Review", "review", 2),
    col("col-b-done", PROJ_B, "Done", "done", 3),
    col("col-c-backlog", PROJ_C, "Backlog", "backlog", 0),
    col("col-c-todo", PROJ_C, "To Do", "todo", 1),
    col("col-c-review", PROJ_C, "Review", "review", 2),
    col("col-c-done", PROJ_C, "Done", "done", 3),
    col("col-a-archive", PROJ_A, "Archive", "done", 5),
  ],
  cards: [
    { id: "card-1", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Design the mobile companion app", description: "Figma + native sync", tagIds: [TAG_FEAT], priority: "high" as const, dueDate: null, linkedNoteIds: ["note-vision"], blockedByIds: [], order: 0, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-2", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Evaluate embedded sync engine (CRDTs)", description: "", tagIds: [TAG_RESEARCH], priority: "medium" as const, dueDate: null, linkedNoteIds: ["note-sync"], blockedByIds: [], order: 1, assignee: null, createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-3", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Widget gallery — Publish, Metrics, Focus", description: "", tagIds: [TAG_FEAT], priority: "medium" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 2, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-4", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Ship the shared-workspaces beta", description: "", tagIds: [TAG_FEAT], priority: "high" as const, dueDate: "2026-09-01", linkedNoteIds: [], blockedByIds: [], order: 0, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-5", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Write onboarding copy for new vaults", description: "", tagIds: [TAG_DOCS], priority: "medium" as const, dueDate: "2026-08-25", linkedNoteIds: [], blockedByIds: [], order: 1, assignee: null, createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-6", columnId: "col-a-inprog", projectId: PROJ_A, workspaceId: WS_ID, title: "Port the coding agent onto the new agent engine", description: "", tagIds: [TAG_FEAT, TAG_ARCH], priority: "high" as const, dueDate: "2026-08-22", linkedNoteIds: ["note-agent"], blockedByIds: [], order: 0, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-7", columnId: "col-a-inprog", projectId: PROJ_A, workspaceId: WS_ID, title: "Stream thinking blocks for the chat loop", description: "", tagIds: [TAG_FEAT], priority: "medium" as const, dueDate: "2026-08-21", linkedNoteIds: ["note-embeddings"], blockedByIds: [], order: 1, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-8", columnId: "col-a-inprog", projectId: PROJ_A, workspaceId: WS_ID, title: "Add cross-note AI summaries", description: "", tagIds: [TAG_DOCS], priority: "medium" as const, dueDate: "2026-08-28", linkedNoteIds: ["note-canvas"], blockedByIds: ["card-6"], order: 2, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-9", columnId: "col-a-review", projectId: PROJ_A, workspaceId: WS_ID, title: "Verify the heartbeat automation runner", description: "", tagIds: [], priority: "high" as const, dueDate: "2026-08-20", linkedNoteIds: [], blockedByIds: [], order: 0, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-10", columnId: "col-a-done", projectId: PROJ_A, workspaceId: WS_ID, title: "Local-first notes with markdown vaults", description: "", tagIds: [TAG_DOCS], priority: "low" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 0, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-11", columnId: "col-a-done", projectId: PROJ_A, workspaceId: WS_ID, title: "Knowledge graph + insights canvases", description: "", tagIds: [TAG_FEAT], priority: "medium" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 1, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-12", columnId: "col-b-todo", projectId: PROJ_B, workspaceId: WS_ID, title: "Scan QR to pair device", description: "", tagIds: [TAG_DESIGN, TAG_MOBILE_T], priority: "high" as const, dueDate: "2026-08-30", linkedNoteIds: ["note-mobile"], blockedByIds: [], order: 0, assignee: null, createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-13", columnId: "col-c-todo", projectId: PROJ_C, workspaceId: WS_ID, title: "Ship Sage rebrand (#8faf6f)", description: "Update site + app accent", tagIds: [TAG_DESIGN, TAG_POLISH], priority: "high" as const, dueDate: "2026-08-28", linkedNoteIds: ["note-tokens"], blockedByIds: [], order: 0, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-14", columnId: "col-c-todo", projectId: PROJ_C, workspaceId: WS_ID, title: "Health radar polish", description: "6-axis radar for overview", tagIds: [TAG_DESIGN, TAG_FEAT, TAG_ANALYTICS], priority: "medium" as const, dueDate: "2026-08-25", linkedNoteIds: ["note-metrics"], blockedByIds: [], order: 1, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-15", columnId: "col-c-backlog", projectId: PROJ_C, workspaceId: WS_ID, title: "Token studio — light/dark sync", description: "", tagIds: [TAG_DESIGN], priority: "medium" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 0, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-16", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Add plugin overlay slots", description: "app.overlay + statusbar", tagIds: [TAG_FEAT], priority: "low" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 3, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-17", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Light/dark site toggle", description: "Swap screenshots per theme", tagIds: [TAG_DESIGN, TAG_DOCS], priority: "high" as const, dueDate: "2026-08-27", linkedNoteIds: [], blockedByIds: [], order: 2, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-18", columnId: "col-a-review", projectId: PROJ_A, workspaceId: WS_ID, title: "Deterministic screenshot harness", description: "Playwright + Electron", tagIds: [TAG_FEAT, TAG_TESTING], priority: "medium" as const, dueDate: "2026-08-27", linkedNoteIds: [], blockedByIds: [], order: 1, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-19", columnId: "col-c-done", projectId: PROJ_C, workspaceId: WS_ID, title: "Icon refresh — 72% fill", description: "Opaque + transparent", tagIds: [TAG_DESIGN, TAG_POLISH], priority: "low" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 0, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-20", columnId: "col-b-done", projectId: PROJ_B, workspaceId: WS_ID, title: "QR auth + PIN fallback", description: "Mobile companion", tagIds: [TAG_DESIGN, TAG_MOBILE_T], priority: "medium" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 1, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-21", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Document system architecture diagram", description: "Mermaid + table", tagIds: [TAG_ARCH, TAG_DOCS], priority: "high" as const, dueDate: "2026-08-26", linkedNoteIds: ["note-architecture"], blockedByIds: [], order: 3, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-22", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Implement WAL for offline storage", description: "", tagIds: [TAG_BACKEND, TAG_SYNC_T], priority: "high" as const, dueDate: null, linkedNoteIds: ["note-offline"], blockedByIds: [], order: 4, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-23", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Ship codebase module graph canvas", description: "For InsightsView", tagIds: [TAG_SEARCH, TAG_FEAT], priority: "medium" as const, dueDate: "2026-08-29", linkedNoteIds: ["note-codebase-map"], blockedByIds: [], order: 4, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-24", columnId: "col-a-review", projectId: PROJ_A, workspaceId: WS_ID, title: "Triage Sprint 34 retro items", description: "Retro → board", tagIds: [TAG_PLANNING], priority: "medium" as const, dueDate: "2026-08-23", linkedNoteIds: ["note-retro"], blockedByIds: [], order: 2, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-25", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Expand automations cookbook examples", description: "Cron + every", tagIds: [TAG_AUTOMATION, TAG_DOCS], priority: "medium" as const, dueDate: null, linkedNoteIds: ["note-automations-cookbook"], blockedByIds: [], order: 5, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-26", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Ship chat themes gallery", description: "Pick + preview", tagIds: [TAG_UX, TAG_POLISH], priority: "high" as const, dueDate: "2026-08-24", linkedNoteIds: ["note-chat-themes"], blockedByIds: [], order: 5, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-27", columnId: "col-a-inprog", projectId: PROJ_A, workspaceId: WS_ID, title: "Audit coding agent session persistence", description: "Session + todos", tagIds: [TAG_AI, TAG_TESTING], priority: "high" as const, dueDate: "2026-08-22", linkedNoteIds: ["note-coding-sessions"], blockedByIds: [], order: 3, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-28", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Resolve sync conflict edge cases", description: "HLC + tombstone", tagIds: [TAG_SYNC_T, TAG_BACKEND], priority: "high" as const, dueDate: null, linkedNoteIds: ["note-sync-conflict"], blockedByIds: [], order: 6, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-29", columnId: "col-a-inprog", projectId: PROJ_A, workspaceId: WS_ID, title: "Implement hybrid search RRF fusion", description: "FTS + semantic", tagIds: [TAG_SEARCH, TAG_AI, TAG_PERF], priority: "high" as const, dueDate: "2026-08-27", linkedNoteIds: ["note-search-rfc"], blockedByIds: [], order: 4, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-30", columnId: "col-c-review", projectId: PROJ_C, workspaceId: WS_ID, title: "Finalize Sage token QA", description: "Check light/dark", tagIds: [TAG_DESIGN, TAG_POLISH], priority: "high" as const, dueDate: "2026-08-24", linkedNoteIds: ["note-tokens"], blockedByIds: [], order: 0, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-31", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Write onboarding tour docs", description: "Step copy", tagIds: [TAG_ONBOARDING, TAG_CONTENT], priority: "medium" as const, dueDate: "2026-08-25", linkedNoteIds: ["note-onboarding-copy"], blockedByIds: [], order: 6, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-32", columnId: "col-a-review", projectId: PROJ_A, workspaceId: WS_ID, title: "Profile perf budget (cold start)", description: "1.2s target", tagIds: [TAG_PERF], priority: "medium" as const, dueDate: "2026-08-26", linkedNoteIds: ["note-perf-budget"], blockedByIds: [], order: 3, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-33", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Keychain migration for API keys", description: "secret://", tagIds: [TAG_SECURITY, TAG_API], priority: "high" as const, dueDate: null, linkedNoteIds: ["note-threat-model"], blockedByIds: [], order: 7, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-34", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Document MCP tool builder API", description: "mcpQuery + tools", tagIds: [TAG_API, TAG_DOCS], priority: "medium" as const, dueDate: "2026-08-28", linkedNoteIds: ["note-api-spec"], blockedByIds: [], order: 7, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-35", columnId: "col-a-done", projectId: PROJ_A, workspaceId: WS_ID, title: "Add screenshot visual regression", description: "Harness", tagIds: [TAG_TESTING], priority: "low" as const, dueDate: null, linkedNoteIds: ["note-testing-strategy"], blockedByIds: [], order: 2, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-36", columnId: "col-b-todo", projectId: PROJ_B, workspaceId: WS_ID, title: "Implement mobile sync protocol", description: "QR + PIN", tagIds: [TAG_MOBILE_T, TAG_SYNC_T], priority: "high" as const, dueDate: "2026-08-30", linkedNoteIds: ["note-mobile-protocol"], blockedByIds: [], order: 1, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-37", columnId: "col-b-backlog", projectId: PROJ_B, workspaceId: WS_ID, title: "Add background sync push", description: "WebSocket", tagIds: [TAG_MOBILE_T, TAG_INFRA], priority: "medium" as const, dueDate: null, linkedNoteIds: ["note-push"], blockedByIds: [], order: 0, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-38", columnId: "col-b-todo", projectId: PROJ_B, workspaceId: WS_ID, title: "Draft App Store screenshots copy", description: "Hero + features", tagIds: [TAG_CONTENT], priority: "medium" as const, dueDate: "2026-08-29", linkedNoteIds: ["note-store-copy"], blockedByIds: [], order: 2, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-39", columnId: "col-b-review", projectId: PROJ_B, workspaceId: WS_ID, title: "Security review for QR pairing", description: "Expiry + replay", tagIds: [TAG_SECURITY, TAG_MOBILE_T], priority: "high" as const, dueDate: "2026-08-27", linkedNoteIds: ["note-qr-deep"], blockedByIds: [], order: 0, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-40", columnId: "col-b-backlog", projectId: PROJ_B, workspaceId: WS_ID, title: "Ship offline queue with backoff", description: "Retry", tagIds: [TAG_BACKEND, TAG_PERF], priority: "medium" as const, dueDate: null, linkedNoteIds: ["note-offline-queue"], blockedByIds: [], order: 1, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-41", columnId: "col-c-todo", projectId: PROJ_C, workspaceId: WS_ID, title: "Icon 72% fill audit", description: "Check all icons", tagIds: [TAG_DESIGN, TAG_POLISH], priority: "medium" as const, dueDate: "2026-08-26", linkedNoteIds: ["note-icons"], blockedByIds: [], order: 2, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-42", columnId: "col-c-backlog", projectId: PROJ_C, workspaceId: WS_ID, title: "Add spring motion to modals", description: "120ms snap", tagIds: [TAG_UX, TAG_POLISH], priority: "low" as const, dueDate: null, linkedNoteIds: ["note-motion"], blockedByIds: [], order: 1, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-43", columnId: "col-c-review", projectId: PROJ_C, workspaceId: WS_ID, title: "Ship 3 new accent presets", description: "Oak, Sky, Rose", tagIds: [TAG_DESIGN], priority: "medium" as const, dueDate: "2026-08-28", linkedNoteIds: ["note-accent-variants"], blockedByIds: [], order: 1, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-44", columnId: "col-c-todo", projectId: PROJ_C, workspaceId: WS_ID, title: "Token studio dark sync polish", description: "Var parity", tagIds: [TAG_DESIGN, TAG_INFRA], priority: "medium" as const, dueDate: "2026-08-27", linkedNoteIds: ["note-tokens-deep"], blockedByIds: [], order: 3, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-45", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Deprecate legacy temperature field", description: "Model defaults", tagIds: [TAG_REFACTOR], priority: "low" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 8, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-46", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Add assignee filter to board", description: "Filter chips", tagIds: [TAG_UX, TAG_FEAT], priority: "medium" as const, dueDate: "2026-08-29", linkedNoteIds: [], blockedByIds: [], order: 8, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-47", columnId: "col-a-inprog", projectId: PROJ_A, workspaceId: WS_ID, title: "Wire up relevance scorer for chat", description: "RRF", tagIds: [TAG_AI, TAG_SEARCH], priority: "medium" as const, dueDate: "2026-08-24", linkedNoteIds: [], blockedByIds: [], order: 5, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-48", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Migrate to onnx 1.23 pinned", description: "darwin/x64", tagIds: [TAG_INFRA, TAG_AI], priority: "high" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 9, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-49", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Polish chat quick settings", description: "Theme + model", tagIds: [TAG_UX, TAG_POLISH], priority: "medium" as const, dueDate: "2026-08-25", linkedNoteIds: [], blockedByIds: [], order: 9, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-50", columnId: "col-a-done", projectId: PROJ_A, workspaceId: WS_ID, title: "Ship unified rail shell", description: "Header + dock", tagIds: [TAG_DESIGN, TAG_ARCH], priority: "medium" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 3, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-51", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Refactor graph force params", description: "Spacing + hulls", tagIds: [TAG_REFACTOR, TAG_PERF], priority: "low" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 10, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-52", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Add wiki-link autocomplete", description: "Picker", tagIds: [TAG_SEARCH, TAG_UX], priority: "high" as const, dueDate: "2026-08-26", linkedNoteIds: [], blockedByIds: [], order: 10, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-53", columnId: "col-b-backlog", projectId: PROJ_B, workspaceId: WS_ID, title: "Design mobile empty states", description: "No notes yet", tagIds: [TAG_UX, TAG_MOBILE_T], priority: "low" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 2, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-54", columnId: "col-b-todo", projectId: PROJ_B, workspaceId: WS_ID, title: "Fix LAN discovery mDNS", description: "Bonjour", tagIds: [TAG_INFRA, TAG_MOBILE_T], priority: "high" as const, dueDate: "2026-08-28", linkedNoteIds: [], blockedByIds: [], order: 3, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-55", columnId: "col-c-backlog", projectId: PROJ_C, workspaceId: WS_ID, title: "Audit WCAG contrast for Sage", description: "AA check", tagIds: [TAG_POLISH, TAG_SECURITY], priority: "medium" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 2, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-56", columnId: "col-c-todo", projectId: PROJ_C, workspaceId: WS_ID, title: "Document font-scale calc", description: "14px * var", tagIds: [TAG_DESIGN, TAG_DOCS], priority: "low" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 4, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-57", columnId: "col-a-review", projectId: PROJ_A, workspaceId: WS_ID, title: "Verify better-sqlite3 prebuild split", description: "arm64 + x64", tagIds: [TAG_INFRA, TAG_TESTING], priority: "high" as const, dueDate: "2026-08-23", linkedNoteIds: [], blockedByIds: ["card-48"], order: 4, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-58", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Ship note templates gallery", description: "Starter packs", tagIds: [TAG_FEAT, TAG_CONTENT], priority: "medium" as const, dueDate: "2026-08-27", linkedNoteIds: [], blockedByIds: [], order: 11, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-59", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Add automation heartbeat metrics", description: "Grafana", tagIds: [TAG_AUTOMATION, TAG_ANALYTICS], priority: "medium" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 11, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-60", columnId: "col-a-inprog", projectId: PROJ_A, workspaceId: WS_ID, title: "Implement dashboard live query", description: "window.cairn.query", tagIds: [TAG_FEAT, TAG_API], priority: "high" as const, dueDate: "2026-08-24", linkedNoteIds: [], blockedByIds: [], order: 6, assignee: "Leo", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-61", columnId: "col-a-todo", projectId: PROJ_A, workspaceId: WS_ID, title: "Tighten mobile QR token TTL", description: "5m → 2m", tagIds: [TAG_SECURITY], priority: "high" as const, dueDate: "2026-08-30", linkedNoteIds: [], blockedByIds: ["card-39"], order: 12, assignee: "Sam", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-62", columnId: "col-a-done", projectId: PROJ_A, workspaceId: WS_ID, title: "Launch PRD generator modal", description: "AI PRD", tagIds: [TAG_FEAT, TAG_AI], priority: "medium" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 4, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-63", columnId: "col-b-done", projectId: PROJ_B, workspaceId: WS_ID, title: "Ship PIN fallback UX", description: "6-digit", tagIds: [TAG_UX, TAG_MOBILE_T], priority: "medium" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 4, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-64", columnId: "col-c-done", projectId: PROJ_C, workspaceId: WS_ID, title: "Publish design changelog v2.8", description: "Highlights", tagIds: [TAG_RELEASE, TAG_DOCS], priority: "low" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 1, assignee: "Maya", createdAt: NOW, updatedAt: NOW, version: 1 },
    { id: "card-65", columnId: "col-a-backlog", projectId: PROJ_A, workspaceId: WS_ID, title: "Plan Q4 shared-workspaces beta", description: "Invite flow", tagIds: [TAG_ROADMAP, TAG_PLANNING], priority: "high" as const, dueDate: null, linkedNoteIds: [], blockedByIds: [], order: 12, assignee: "Aria", createdAt: NOW, updatedAt: NOW, version: 1 },
  ],
  tags: [
    { id: TAG_BUG, name: "bug", color: "#ef4444", workspaceId: WS_ID },
    { id: TAG_FEAT, name: "feature", color: "#8faf6f", workspaceId: WS_ID },
    { id: TAG_DOCS, name: "docs", color: "#06b6d4", workspaceId: WS_ID },
    { id: TAG_RESEARCH, name: "research", color: "#f59e0b", workspaceId: WS_ID },
    { id: TAG_DESIGN, name: "design", color: "#b981d8", workspaceId: WS_ID },
    { id: TAG_PLANNING, name: "planning", color: "#22c55e", workspaceId: WS_ID },
    { id: TAG_ARCH, name: "architecture", color: "#6366f1", workspaceId: WS_ID },
    { id: TAG_INFRA, name: "infrastructure", color: "#0ea5e9", workspaceId: WS_ID },
    { id: TAG_UX, name: "ux", color: "#ec4899", workspaceId: WS_ID },
    { id: TAG_MOBILE_T, name: "mobile", color: "#f97316", workspaceId: WS_ID },
    { id: TAG_SYNC_T, name: "sync", color: "#06b6d4", workspaceId: WS_ID },
    { id: TAG_AI, name: "ai", color: "#8b5cf6", workspaceId: WS_ID },
    { id: TAG_SEARCH, name: "search", color: "#14b8a6", workspaceId: WS_ID },
    { id: TAG_PERF, name: "performance", color: "#eab308", workspaceId: WS_ID },
    { id: TAG_SECURITY, name: "security", color: "#dc2626", workspaceId: WS_ID },
    { id: TAG_RELEASE, name: "release", color: "#f59e0b", workspaceId: WS_ID },
    { id: TAG_ROADMAP, name: "roadmap", color: "#84cc16", workspaceId: WS_ID },
    { id: TAG_ANALYTICS, name: "analytics", color: "#06b6d4", workspaceId: WS_ID },
    { id: TAG_AUTOMATION, name: "automation", color: "#a855f7", workspaceId: WS_ID },
    { id: TAG_ONBOARDING, name: "onboarding", color: "#f43f5e", workspaceId: WS_ID },
    { id: TAG_TESTING, name: "testing", color: "#10b981", workspaceId: WS_ID },
    { id: TAG_REFACTOR, name: "refactor", color: "#78716c", workspaceId: WS_ID },
    { id: TAG_API, name: "api", color: "#0ea5e9", workspaceId: WS_ID },
    { id: TAG_CONTENT, name: "content", color: "#e11d48", workspaceId: WS_ID },
    { id: TAG_BACKEND, name: "backend", color: "#334155", workspaceId: WS_ID },
    { id: TAG_POLISH, name: "polish", color: "#d946ef", workspaceId: WS_ID },
    { id: TAG_MIGRATION, name: "migration", color: "#6366f1", workspaceId: WS_ID },
  ],
};

/** Authored card due dates, pinned on first buildScreenshotMock() call so the
 *  relative-date rewrite below is idempotent across the light + dark passes. */
const ORIG_DUE_DATES = new Map<string, string | null>();

/**
 * A real slice of the Cairn repo for the Agent file-tree screenshot: the mock
 * code directory ("/tmp/cairn-demo") is backed by the actual checkout, walked at
 * mock-build time (Node side) and embedded as plain data. Bounded (top-level
 * entries + two levels, caps per dir) so the injected script stays small and
 * deterministic in shape. Falls back to a small static tree when the repo
 * layout can't be read (e.g. unfamiliar cwd).
 */
const MOCK_CODE_ROOT = "/tmp/cairn-demo";
function buildAgentTree(): { dirs: Record<string, Array<{ name: string; type: "file" | "dir"; path: string }>>; files: Record<string, string> } {
  const skip = /^(node_modules|\.git|\.next|dist[^/]*|coverage|playwright-report|screenshots|\.turbo|\.DS_Store|.*\.log|ffmpeg2pass.*|logs|spill|out|scratch|remotion|electron-recordings|design|design-audit|build-resources|electron-native|pkg-native|playwright-electron-report|\.agents|\.claude|\.impeccable|\.cairn-sessions|\.opencode|patches|mobile|test-results|vitest-native)$/;
  const toMockPath = (rel: string) => path.posix.join(MOCK_CODE_ROOT, rel);
  try {
    // Both runners (Playwright, vitest) launch with the repo root as cwd.
    const root = process.cwd();
    if (!fs.existsSync(path.join(root, "package.json"))) throw new Error("no repo");
    const dirs: Record<string, Array<{ name: string; type: "file" | "dir"; path: string }>> = {};
    const files: Record<string, string> = {};
    const read = (rel: string, cap: number) => {
      const abs = path.join(root, rel);
      const st = fs.readdirSync(abs, { withFileTypes: true })
        .filter((d) => !skip.test(d.name))
        .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || (a.name < b.name ? -1 : 1))
        .slice(0, cap);
      const key = toMockPath(rel);
      dirs[key] = st.map((d) => ({ name: d.name, type: d.isDirectory() ? "dir" as const : "file" as const, path: path.posix.join(key, d.name) }));
      return st.filter((d) => d.isDirectory()).map((d) => (rel ? rel + "/" + d.name : d.name));
    };
    const top = read("", 26);
    for (const sub of top.slice(0, 8)) for (const deep of read(sub, 18).slice(0, 4)) read(deep, 12);
    // A few real file previews so an opened file looks like code, not lorem.
    for (const rel of ["package.json", "AGENTS.md", "electron/agent/tools/index.ts", "src/lib/utils.ts"]) {
      try {
        const abs = path.join(root, rel);
        const raw = fs.readFileSync(abs, "utf8");
        if (/\.(png|ico|icns|zip|node|wasm)$/.test(rel)) continue;
        files[toMockPath(rel)] = raw.split("\n").slice(0, 60).join("\n").slice(0, 6000);
      } catch { /* skip unreadable */ }
    }
    return { dirs, files };
  } catch {
    const dirs: Record<string, Array<{ name: string; type: "file" | "dir"; path: string }>> = {
      [MOCK_CODE_ROOT]: [
        { name: "electron", type: "dir", path: MOCK_CODE_ROOT + "/electron" },
        { name: "src", type: "dir", path: MOCK_CODE_ROOT + "/src" },
        { name: "package.json", type: "file", path: MOCK_CODE_ROOT + "/package.json" },
        { name: "AGENTS.md", type: "file", path: MOCK_CODE_ROOT + "/AGENTS.md" },
      ],
    };
    return { dirs, files: {} };
  }
}


/**
 * Seeded codebase index + map for the Architecture tab (Parts map and Health).
 * Plain data, embedded as JSON; the folder is filled in from the request.
 */
function buildCodebaseFixture() {
  const ann = (name: string | null, summary: string, stale = false) => ({ name, summary, source: "agent", updatedAt: "2026-12-10T09:00:00.000Z", stale });
  const parts = [
    { id: "shared/types", label: "shared/types", layer: 0, files: 14, lines: 2100, hotspot: 0.1, externals: ["zod"], annotation: ann("Shared types", "Domain and wire types both processes import."), described: 9, stale: 0 },
    { id: "electron/db", label: "electron/db", layer: 1, files: 22, lines: 6400, hotspot: 0.62, externals: ["better-sqlite3"], annotation: ann("Database", "SQLite handle, migrations and every query helper."), described: 14, stale: 1 },
    { id: "electron/lib", label: "electron/lib", layer: 1, files: 31, lines: 5200, hotspot: 0.3, externals: ["gray-matter"], annotation: ann("Main-process helpers", "Note commits, worktrees, prompts and small utilities."), described: 12, stale: 0 },
    { id: "electron/agent", label: "electron/agent", layer: 2, files: 58, lines: 14800, hotspot: 0.88, externals: ["@mariozechner/pi-ai", "zod"], annotation: ann("Agent engine", "Streams model turns, runs tools and gates approvals."), described: 21, stale: 3 },
    { id: "electron/ipc", label: "electron/ipc", layer: 3, files: 40, lines: 9100, hotspot: 0.45, externals: ["electron"], annotation: null, described: 6, stale: 0 },
    { id: "electron/mcp", label: "electron/mcp", layer: 3, files: 19, lines: 3300, hotspot: 0.2, externals: ["@modelcontextprotocol/sdk"], annotation: ann("MCP server", "The cairn-mcp tools other agents call."), described: 8, stale: 0 },
    { id: "src/store", label: "src/store", layer: 2, files: 27, lines: 7000, hotspot: 0.5, externals: ["zustand"], annotation: ann("Renderer store", "Zustand slices over the IPC clients."), described: 10, stale: 0 },
    { id: "src/components", label: "src/components", layer: 3, files: 210, lines: 52000, hotspot: 0.7, externals: ["react", "d3"], annotation: ann("Views", "Every screen and shared UI primitive."), described: 40, stale: 2 },
  ];
  const edge = (source: string, target: string, weight: number, extra: Record<string, unknown> = {}) => ({ source, target, weight, mutual: false, ...extra });
  const edges = [
    edge("electron/db", "shared/types", 24), edge("electron/lib", "shared/types", 18), edge("electron/lib", "electron/db", 11),
    edge("electron/agent", "electron/db", 16), edge("electron/agent", "electron/lib", 22), edge("electron/agent", "shared/types", 30),
    edge("electron/ipc", "electron/agent", 19), edge("electron/ipc", "electron/db", 27), edge("electron/mcp", "electron/db", 14),
    edge("electron/mcp", "electron/lib", 6), edge("src/store", "shared/types", 15), edge("src/components", "src/store", 88),
    edge("src/components", "shared/types", 41), edge("electron/lib", "electron/agent", 3, { cycle: true, mutual: true }),
  ];
  const f = (path: string, partId: string, lines: number, fanIn: number, fanOut: number, churn: number, hotspot: number, summary: string | null, stale = false) => ({ path, partId, lines, symbols: Math.round(lines / 40), fanIn, fanOut, churn, lastChanged: churn ? "2026-12-12T10:00:00.000Z" : null, hotspot, annotation: summary ? ann(null, summary, stale) : null });
  const files = [
    f("electron/agent/engine.ts", "electron/agent", 1450, 12, 9, 38, 0.88, "Runs one agent turn from prompt to final reply."),
    f("electron/agent/decide.ts", "electron/agent", 620, 8, 3, 21, 0.5, "Pure approval policy: allow, ask or deny a tool call.", true),
    f("electron/db/queries.ts", "electron/db", 2300, 31, 4, 44, 0.62, "Every note, task and project query in one place."),
    f("src/components/chat/ChatView.tsx", "src/components", 1900, 2, 26, 29, 0.7, "The full-width chat view and its composer."),
    f("electron/ipc/engine-bridge.ts", "electron/ipc", 540, 6, 7, 9, 0.2, null),
  ];
  const findings = [
    { id: "hotspot:electron/agent/engine.ts", kind: "hotspot", severity: "warn", title: "electron/agent/engine.ts", detail: "Changed in 38 commits in the last 180 days and holds 1,450 lines.", files: ["electron/agent/engine.ts"] },
    { id: "cycle:agent-lib", kind: "cycle", severity: "warn", title: "Import cycle between electron/lib and electron/agent", detail: "3 file-level imports loop back, through prompt-context.ts.", files: ["electron/lib/prompt-context.ts", "electron/agent/context.ts"] },
    { id: "large:electron/db/queries.ts", kind: "large-file", severity: "warn", title: "electron/db/queries.ts", detail: "2,300 lines and 31 files import it.", files: ["electron/db/queries.ts"] },
    { id: "hub:shared/types/index.ts", kind: "hub", severity: "info", title: "shared/types/index.ts", detail: "Imported by 112 files.", files: ["shared/types/index.ts"] },
    { id: "orphans", kind: "orphan", severity: "info", title: "4 files nothing imports", detail: "Possibly dead code, or entry points.", files: ["electron/lib/old-export.ts"] },
  ];
  const map = {
    builtAt: "2026-12-14T08:30:00.000Z", hasGit: true, churnDays: 180, parts, edges, files, findings,
    coverage: { parts: 8, partsDescribed: 7, files: 421, filesDescribed: 120, filesStale: 6 },
  };
  const overview = {
    roots: ["/tmp/cairn-demo"], fileCount: 421, totalSymbols: 9860, totalRelations: 31200, lastIndexedAt: "2026-12-14T08:30:00.000Z",
    kinds: [{ kind: "function", count: 5100 }, { kind: "method", count: 2900 }, { kind: "class", count: 640 }, { kind: "interface", count: 1220 }],
    files: files.slice(0, 5).map((x, i) => ({ id: "cf-" + i, file_path: "/tmp/cairn-demo/" + x.path, root_path: "/tmp/cairn-demo", indexed_at: "2026-12-14T08:30:00.000Z", symbol_count: x.symbols, relation_count: x.symbols * 3 })),
  };
  return { map, overview };
}

export const SCREENSHOT_GRAPH = {
  nodes: [
    { id: PROJ_A, type: "project", title: "Cairn \u2014 Personal Knowledge Base", workspaceId: WS_ID },
    { id: PROJ_B, type: "project", title: "Mobile Companion", workspaceId: WS_ID },
    { id: PROJ_C, type: "project", title: "Design System", workspaceId: WS_ID },
    { id: "note-vision", type: "note", title: "Product Vision", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-roadmap", type: "note", title: "Roadmap 2026", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-agent", type: "note", title: "Agent Principles", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-research", type: "note", title: "Meeting — User Research", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-canvas", type: "note", title: "Idea Canvas — Q3 Bets", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-mobile", type: "note", title: "Mobile Spec", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "note-sync", type: "note", title: "Sync Engine RFC", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-embeddings", type: "note", title: "Embeddings Pipeline", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-tokens", type: "note", title: "Design Tokens v2", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "note-metrics", type: "note", title: "Health Radar Spec", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "note-architecture", type: "note", title: "System Architecture Overview", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-tech-stack", type: "note", title: "Tech Stack Decisions", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-offline", type: "note", title: "Offline Storage & WAL", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-codebase-map", type: "note", title: "Codebase Map — Modules", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-retro", type: "note", title: "Sprint 34 Retro", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-interviews", type: "note", title: "User Interviews — JTBD", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-pricing", type: "note", title: "Pricing & Packaging", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-automations-cookbook", type: "note", title: "Automations Cookbook", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-chat-themes", type: "note", title: "Chat Themes & Personalities", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-coding-sessions", type: "note", title: "Coding Agent — Session Log", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-sync-conflict", type: "note", title: "Sync — Conflict Resolution", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-search-rfc", type: "note", title: "Search Pipeline RFC", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-onboarding-copy", type: "note", title: "Onboarding Tour Copy", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-perf-budget", type: "note", title: "Performance Budget", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-threat-model", type: "note", title: "Threat Model & Keys", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-release-v28", type: "note", title: "Release Notes v2.8", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-api-spec", type: "note", title: "API — MCP & Tool Builder", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-testing-strategy", type: "note", title: "Testing Strategy — Unit + E2E", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "note-mobile-protocol", type: "note", title: "Mobile Sync Protocol", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "note-push", type: "note", title: "Push & Background Sync", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "note-store-copy", type: "note", title: "App Store Copy", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "note-qr-deep", type: "note", title: "QR Pairing Deep Dive", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "note-offline-queue", type: "note", title: "Offline Queue & Retry", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "note-typography", type: "note", title: "Typography Scale", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "note-icons", type: "note", title: "Icon System — 72% Fill", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "note-motion", type: "note", title: "Motion & Spring Curves", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "note-accent-variants", type: "note", title: "Accent Variants — Sage & More", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "note-tokens-deep", type: "note", title: "Token Studio — Light/Dark Sync", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-1", type: "card", title: "Design the mobile companion app", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-2", type: "card", title: "Evaluate embedded sync engine (CRDTs)", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-3", type: "card", title: "Widget gallery — Publish, Metrics, Focus", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-4", type: "card", title: "Ship the shared-workspaces beta", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-5", type: "card", title: "Write onboarding copy for new vaults", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-6", type: "card", title: "Port the coding agent onto the new agent engine", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-7", type: "card", title: "Stream thinking blocks for the chat loop", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-8", type: "card", title: "Add cross-note AI summaries", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-9", type: "card", title: "Verify the heartbeat automation runner", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-10", type: "card", title: "Local-first notes with markdown vaults", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-11", type: "card", title: "Knowledge graph + insights canvases", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-12", type: "card", title: "Scan QR to pair device", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "card-13", type: "card", title: "Ship Sage rebrand (#8faf6f)", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-14", type: "card", title: "Health radar polish", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-15", type: "card", title: "Token studio — light/dark sync", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-16", type: "card", title: "Add plugin overlay slots", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-17", type: "card", title: "Light/dark site toggle", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-18", type: "card", title: "Deterministic screenshot harness", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-19", type: "card", title: "Icon refresh — 72% fill", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-20", type: "card", title: "QR auth + PIN fallback", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "card-21", type: "card", title: "Document system architecture diagram", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-22", type: "card", title: "Implement WAL for offline storage", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-23", type: "card", title: "Ship codebase module graph canvas", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-24", type: "card", title: "Triage Sprint 34 retro items", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-25", type: "card", title: "Expand automations cookbook examples", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-26", type: "card", title: "Ship chat themes gallery", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-27", type: "card", title: "Audit coding agent session persistence", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-28", type: "card", title: "Resolve sync conflict edge cases", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-29", type: "card", title: "Implement hybrid search RRF fusion", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-30", type: "card", title: "Finalize Sage token QA", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-31", type: "card", title: "Write onboarding tour docs", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-32", type: "card", title: "Profile perf budget (cold start)", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-33", type: "card", title: "Keychain migration for API keys", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-34", type: "card", title: "Document MCP tool builder API", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-35", type: "card", title: "Add screenshot visual regression", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-36", type: "card", title: "Implement mobile sync protocol", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "card-37", type: "card", title: "Add background sync push", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "card-38", type: "card", title: "Draft App Store screenshots copy", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "card-39", type: "card", title: "Security review for QR pairing", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "card-40", type: "card", title: "Ship offline queue with backoff", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "card-41", type: "card", title: "Icon 72% fill audit", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-42", type: "card", title: "Add spring motion to modals", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-43", type: "card", title: "Ship 3 new accent presets", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-44", type: "card", title: "Token studio dark sync polish", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-45", type: "card", title: "Deprecate legacy temperature field", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-46", type: "card", title: "Add assignee filter to board", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-47", type: "card", title: "Wire up relevance scorer for chat", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-48", type: "card", title: "Migrate to onnx 1.23 pinned", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-49", type: "card", title: "Polish chat quick settings", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-50", type: "card", title: "Ship unified rail shell", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-51", type: "card", title: "Refactor graph force params", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-52", type: "card", title: "Add wiki-link autocomplete", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-53", type: "card", title: "Design mobile empty states", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "card-54", type: "card", title: "Fix LAN discovery mDNS", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "card-55", type: "card", title: "Audit WCAG contrast for Sage", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-56", type: "card", title: "Document font-scale calc", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-57", type: "card", title: "Verify better-sqlite3 prebuild split", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-58", type: "card", title: "Ship note templates gallery", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-59", type: "card", title: "Add automation heartbeat metrics", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-60", type: "card", title: "Implement dashboard live query", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-61", type: "card", title: "Tighten mobile QR token TTL", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-62", type: "card", title: "Launch PRD generator modal", projectId: PROJ_A, workspaceId: WS_ID },
    { id: "card-63", type: "card", title: "Ship PIN fallback UX", projectId: PROJ_B, workspaceId: WS_ID },
    { id: "card-64", type: "card", title: "Publish design changelog v2.8", projectId: PROJ_C, workspaceId: WS_ID },
    { id: "card-65", type: "card", title: "Plan Q4 shared-workspaces beta", projectId: PROJ_A, workspaceId: WS_ID },
    { id: TAG_BUG, type: "tag", title: "bug", workspaceId: WS_ID },
    { id: TAG_FEAT, type: "tag", title: "feature", workspaceId: WS_ID },
    { id: TAG_DOCS, type: "tag", title: "docs", workspaceId: WS_ID },
    { id: TAG_RESEARCH, type: "tag", title: "research", workspaceId: WS_ID },
    { id: TAG_DESIGN, type: "tag", title: "design", workspaceId: WS_ID },
    { id: TAG_PLANNING, type: "tag", title: "planning", workspaceId: WS_ID },
    { id: TAG_ARCH, type: "tag", title: "architecture", workspaceId: WS_ID },
    { id: TAG_INFRA, type: "tag", title: "infrastructure", workspaceId: WS_ID },
    { id: TAG_UX, type: "tag", title: "ux", workspaceId: WS_ID },
    { id: TAG_MOBILE_T, type: "tag", title: "mobile", workspaceId: WS_ID },
    { id: TAG_SYNC_T, type: "tag", title: "sync", workspaceId: WS_ID },
    { id: TAG_AI, type: "tag", title: "ai", workspaceId: WS_ID },
    { id: TAG_SEARCH, type: "tag", title: "search", workspaceId: WS_ID },
    { id: TAG_PERF, type: "tag", title: "performance", workspaceId: WS_ID },
    { id: TAG_SECURITY, type: "tag", title: "security", workspaceId: WS_ID },
    { id: TAG_RELEASE, type: "tag", title: "release", workspaceId: WS_ID },
    { id: TAG_ROADMAP, type: "tag", title: "roadmap", workspaceId: WS_ID },
    { id: TAG_ANALYTICS, type: "tag", title: "analytics", workspaceId: WS_ID },
    { id: TAG_AUTOMATION, type: "tag", title: "automation", workspaceId: WS_ID },
    { id: TAG_ONBOARDING, type: "tag", title: "onboarding", workspaceId: WS_ID },
    { id: TAG_TESTING, type: "tag", title: "testing", workspaceId: WS_ID },
    { id: TAG_REFACTOR, type: "tag", title: "refactor", workspaceId: WS_ID },
    { id: TAG_API, type: "tag", title: "api", workspaceId: WS_ID },
    { id: TAG_CONTENT, type: "tag", title: "content", workspaceId: WS_ID },
    { id: TAG_BACKEND, type: "tag", title: "backend", workspaceId: WS_ID },
    { id: TAG_POLISH, type: "tag", title: "polish", workspaceId: WS_ID },
    { id: TAG_MIGRATION, type: "tag", title: "migration", workspaceId: WS_ID },
  ],
  edges: [
    { id: "e-1", source: "proj-cairn-core", target: "note-vision", type: "project-member" },
    { id: "e-2", source: "proj-cairn-core", target: "note-roadmap", type: "project-member" },
    { id: "e-3", source: "proj-cairn-core", target: "note-agent", type: "project-member" },
    { id: "e-4", source: "proj-cairn-core", target: "note-research", type: "project-member" },
    { id: "e-5", source: "proj-cairn-core", target: "note-canvas", type: "project-member" },
    { id: "e-6", source: "proj-mobile", target: "note-mobile", type: "project-member" },
    { id: "e-7", source: "proj-cairn-core", target: "note-sync", type: "project-member" },
    { id: "e-8", source: "proj-cairn-core", target: "note-embeddings", type: "project-member" },
    { id: "e-9", source: "proj-design-system", target: "note-tokens", type: "project-member" },
    { id: "e-10", source: "proj-design-system", target: "note-metrics", type: "project-member" },
    { id: "e-11", source: "proj-cairn-core", target: "note-architecture", type: "project-member" },
    { id: "e-12", source: "proj-cairn-core", target: "note-tech-stack", type: "project-member" },
    { id: "e-13", source: "proj-cairn-core", target: "note-offline", type: "project-member" },
    { id: "e-14", source: "proj-cairn-core", target: "note-codebase-map", type: "project-member" },
    { id: "e-15", source: "proj-cairn-core", target: "note-retro", type: "project-member" },
    { id: "e-16", source: "proj-cairn-core", target: "note-interviews", type: "project-member" },
    { id: "e-17", source: "proj-cairn-core", target: "note-pricing", type: "project-member" },
    { id: "e-18", source: "proj-cairn-core", target: "note-automations-cookbook", type: "project-member" },
    { id: "e-19", source: "proj-cairn-core", target: "note-chat-themes", type: "project-member" },
    { id: "e-20", source: "proj-cairn-core", target: "note-coding-sessions", type: "project-member" },
    { id: "e-21", source: "proj-cairn-core", target: "note-sync-conflict", type: "project-member" },
    { id: "e-22", source: "proj-cairn-core", target: "note-search-rfc", type: "project-member" },
    { id: "e-23", source: "proj-cairn-core", target: "note-onboarding-copy", type: "project-member" },
    { id: "e-24", source: "proj-cairn-core", target: "note-perf-budget", type: "project-member" },
    { id: "e-25", source: "proj-cairn-core", target: "note-threat-model", type: "project-member" },
    { id: "e-26", source: "proj-cairn-core", target: "note-release-v28", type: "project-member" },
    { id: "e-27", source: "proj-cairn-core", target: "note-api-spec", type: "project-member" },
    { id: "e-28", source: "proj-cairn-core", target: "note-testing-strategy", type: "project-member" },
    { id: "e-29", source: "proj-mobile", target: "note-mobile-protocol", type: "project-member" },
    { id: "e-30", source: "proj-mobile", target: "note-push", type: "project-member" },
    { id: "e-31", source: "proj-mobile", target: "note-store-copy", type: "project-member" },
    { id: "e-32", source: "proj-mobile", target: "note-qr-deep", type: "project-member" },
    { id: "e-33", source: "proj-mobile", target: "note-offline-queue", type: "project-member" },
    { id: "e-34", source: "proj-design-system", target: "note-typography", type: "project-member" },
    { id: "e-35", source: "proj-design-system", target: "note-icons", type: "project-member" },
    { id: "e-36", source: "proj-design-system", target: "note-motion", type: "project-member" },
    { id: "e-37", source: "proj-design-system", target: "note-accent-variants", type: "project-member" },
    { id: "e-38", source: "proj-design-system", target: "note-tokens-deep", type: "project-member" },
    { id: "e-39", source: "proj-cairn-core", target: "card-1", type: "project-member" },
    { id: "e-40", source: "proj-cairn-core", target: "card-2", type: "project-member" },
    { id: "e-41", source: "proj-cairn-core", target: "card-3", type: "project-member" },
    { id: "e-42", source: "proj-cairn-core", target: "card-4", type: "project-member" },
    { id: "e-43", source: "proj-cairn-core", target: "card-5", type: "project-member" },
    { id: "e-44", source: "proj-cairn-core", target: "card-6", type: "project-member" },
    { id: "e-45", source: "proj-cairn-core", target: "card-7", type: "project-member" },
    { id: "e-46", source: "proj-cairn-core", target: "card-8", type: "project-member" },
    { id: "e-47", source: "proj-cairn-core", target: "card-9", type: "project-member" },
    { id: "e-48", source: "proj-cairn-core", target: "card-10", type: "project-member" },
    { id: "e-49", source: "proj-cairn-core", target: "card-11", type: "project-member" },
    { id: "e-50", source: "proj-mobile", target: "card-12", type: "project-member" },
    { id: "e-51", source: "proj-design-system", target: "card-13", type: "project-member" },
    { id: "e-52", source: "proj-design-system", target: "card-14", type: "project-member" },
    { id: "e-53", source: "proj-design-system", target: "card-15", type: "project-member" },
    { id: "e-54", source: "proj-cairn-core", target: "card-16", type: "project-member" },
    { id: "e-55", source: "proj-cairn-core", target: "card-17", type: "project-member" },
    { id: "e-56", source: "proj-cairn-core", target: "card-18", type: "project-member" },
    { id: "e-57", source: "proj-design-system", target: "card-19", type: "project-member" },
    { id: "e-58", source: "proj-mobile", target: "card-20", type: "project-member" },
    { id: "e-59", source: "proj-cairn-core", target: "card-21", type: "project-member" },
    { id: "e-60", source: "proj-cairn-core", target: "card-22", type: "project-member" },
    { id: "e-61", source: "proj-cairn-core", target: "card-23", type: "project-member" },
    { id: "e-62", source: "proj-cairn-core", target: "card-24", type: "project-member" },
    { id: "e-63", source: "proj-cairn-core", target: "card-25", type: "project-member" },
    { id: "e-64", source: "proj-cairn-core", target: "card-26", type: "project-member" },
    { id: "e-65", source: "proj-cairn-core", target: "card-27", type: "project-member" },
    { id: "e-66", source: "proj-cairn-core", target: "card-28", type: "project-member" },
    { id: "e-67", source: "proj-cairn-core", target: "card-29", type: "project-member" },
    { id: "e-68", source: "proj-design-system", target: "card-30", type: "project-member" },
    { id: "e-69", source: "proj-cairn-core", target: "card-31", type: "project-member" },
    { id: "e-70", source: "proj-cairn-core", target: "card-32", type: "project-member" },
    { id: "e-71", source: "proj-cairn-core", target: "card-33", type: "project-member" },
    { id: "e-72", source: "proj-cairn-core", target: "card-34", type: "project-member" },
    { id: "e-73", source: "proj-cairn-core", target: "card-35", type: "project-member" },
    { id: "e-74", source: "proj-mobile", target: "card-36", type: "project-member" },
    { id: "e-75", source: "proj-mobile", target: "card-37", type: "project-member" },
    { id: "e-76", source: "proj-mobile", target: "card-38", type: "project-member" },
    { id: "e-77", source: "proj-mobile", target: "card-39", type: "project-member" },
    { id: "e-78", source: "proj-mobile", target: "card-40", type: "project-member" },
    { id: "e-79", source: "proj-design-system", target: "card-41", type: "project-member" },
    { id: "e-80", source: "proj-design-system", target: "card-42", type: "project-member" },
    { id: "e-81", source: "proj-design-system", target: "card-43", type: "project-member" },
    { id: "e-82", source: "proj-design-system", target: "card-44", type: "project-member" },
    { id: "e-83", source: "proj-cairn-core", target: "card-45", type: "project-member" },
    { id: "e-84", source: "proj-cairn-core", target: "card-46", type: "project-member" },
    { id: "e-85", source: "proj-cairn-core", target: "card-47", type: "project-member" },
    { id: "e-86", source: "proj-cairn-core", target: "card-48", type: "project-member" },
    { id: "e-87", source: "proj-cairn-core", target: "card-49", type: "project-member" },
    { id: "e-88", source: "proj-cairn-core", target: "card-50", type: "project-member" },
    { id: "e-89", source: "proj-cairn-core", target: "card-51", type: "project-member" },
    { id: "e-90", source: "proj-cairn-core", target: "card-52", type: "project-member" },
    { id: "e-91", source: "proj-mobile", target: "card-53", type: "project-member" },
    { id: "e-92", source: "proj-mobile", target: "card-54", type: "project-member" },
    { id: "e-93", source: "proj-design-system", target: "card-55", type: "project-member" },
    { id: "e-94", source: "proj-design-system", target: "card-56", type: "project-member" },
    { id: "e-95", source: "proj-cairn-core", target: "card-57", type: "project-member" },
    { id: "e-96", source: "proj-cairn-core", target: "card-58", type: "project-member" },
    { id: "e-97", source: "proj-cairn-core", target: "card-59", type: "project-member" },
    { id: "e-98", source: "proj-cairn-core", target: "card-60", type: "project-member" },
    { id: "e-99", source: "proj-cairn-core", target: "card-61", type: "project-member" },
    { id: "e-100", source: "proj-cairn-core", target: "card-62", type: "project-member" },
    { id: "e-101", source: "proj-mobile", target: "card-63", type: "project-member" },
    { id: "e-102", source: "proj-design-system", target: "card-64", type: "project-member" },
    { id: "e-103", source: "proj-cairn-core", target: "card-65", type: "project-member" },
    { id: "e-104", source: "note-vision", target: "tag-docs", type: "tag-member" },
    { id: "e-105", source: "note-vision", target: "tag-architecture", type: "tag-member" },
    { id: "e-106", source: "note-roadmap", target: "tag-feature", type: "tag-member" },
    { id: "e-107", source: "note-roadmap", target: "tag-roadmap", type: "tag-member" },
    { id: "e-108", source: "note-agent", target: "tag-ai", type: "tag-member" },
    { id: "e-109", source: "note-research", target: "tag-research", type: "tag-member" },
    { id: "e-110", source: "note-canvas", target: "tag-feature", type: "tag-member" },
    { id: "e-111", source: "note-canvas", target: "tag-roadmap", type: "tag-member" },
    { id: "e-112", source: "note-mobile", target: "tag-design", type: "tag-member" },
    { id: "e-113", source: "note-mobile", target: "tag-mobile", type: "tag-member" },
    { id: "e-114", source: "note-sync", target: "tag-feature", type: "tag-member" },
    { id: "e-115", source: "note-sync", target: "tag-research", type: "tag-member" },
    { id: "e-116", source: "note-sync", target: "tag-sync", type: "tag-member" },
    { id: "e-117", source: "note-embeddings", target: "tag-feature", type: "tag-member" },
    { id: "e-118", source: "note-embeddings", target: "tag-ai", type: "tag-member" },
    { id: "e-119", source: "note-embeddings", target: "tag-search", type: "tag-member" },
    { id: "e-120", source: "note-tokens", target: "tag-design", type: "tag-member" },
    { id: "e-121", source: "note-tokens", target: "tag-docs", type: "tag-member" },
    { id: "e-122", source: "note-tokens", target: "tag-polish", type: "tag-member" },
    { id: "e-123", source: "note-metrics", target: "tag-design", type: "tag-member" },
    { id: "e-124", source: "note-metrics", target: "tag-analytics", type: "tag-member" },
    { id: "e-125", source: "note-architecture", target: "tag-architecture", type: "tag-member" },
    { id: "e-126", source: "note-architecture", target: "tag-infrastructure", type: "tag-member" },
    { id: "e-127", source: "note-tech-stack", target: "tag-architecture", type: "tag-member" },
    { id: "e-128", source: "note-tech-stack", target: "tag-infrastructure", type: "tag-member" },
    { id: "e-129", source: "note-offline", target: "tag-sync", type: "tag-member" },
    { id: "e-130", source: "note-offline", target: "tag-backend", type: "tag-member" },
    { id: "e-131", source: "note-codebase-map", target: "tag-architecture", type: "tag-member" },
    { id: "e-132", source: "note-codebase-map", target: "tag-search", type: "tag-member" },
    { id: "e-133", source: "note-retro", target: "tag-planning", type: "tag-member" },
    { id: "e-134", source: "note-retro", target: "tag-release", type: "tag-member" },
    { id: "e-135", source: "note-interviews", target: "tag-research", type: "tag-member" },
    { id: "e-136", source: "note-interviews", target: "tag-ux", type: "tag-member" },
    { id: "e-137", source: "note-pricing", target: "tag-content", type: "tag-member" },
    { id: "e-138", source: "note-pricing", target: "tag-release", type: "tag-member" },
    { id: "e-139", source: "note-automations-cookbook", target: "tag-automation", type: "tag-member" },
    { id: "e-140", source: "note-automations-cookbook", target: "tag-docs", type: "tag-member" },
    { id: "e-141", source: "note-chat-themes", target: "tag-design", type: "tag-member" },
    { id: "e-142", source: "note-chat-themes", target: "tag-ux", type: "tag-member" },
    { id: "e-143", source: "note-chat-themes", target: "tag-polish", type: "tag-member" },
    { id: "e-144", source: "note-coding-sessions", target: "tag-ai", type: "tag-member" },
    { id: "e-145", source: "note-coding-sessions", target: "tag-testing", type: "tag-member" },
    { id: "e-146", source: "note-sync-conflict", target: "tag-sync", type: "tag-member" },
    { id: "e-147", source: "note-sync-conflict", target: "tag-backend", type: "tag-member" },
    { id: "e-148", source: "note-sync-conflict", target: "tag-infrastructure", type: "tag-member" },
    { id: "e-149", source: "note-search-rfc", target: "tag-search", type: "tag-member" },
    { id: "e-150", source: "note-search-rfc", target: "tag-ai", type: "tag-member" },
    { id: "e-151", source: "note-search-rfc", target: "tag-performance", type: "tag-member" },
    { id: "e-152", source: "note-onboarding-copy", target: "tag-onboarding", type: "tag-member" },
    { id: "e-153", source: "note-onboarding-copy", target: "tag-content", type: "tag-member" },
    { id: "e-154", source: "note-perf-budget", target: "tag-performance", type: "tag-member" },
    { id: "e-155", source: "note-perf-budget", target: "tag-infrastructure", type: "tag-member" },
    { id: "e-156", source: "note-threat-model", target: "tag-security", type: "tag-member" },
    { id: "e-157", source: "note-threat-model", target: "tag-api", type: "tag-member" },
    { id: "e-158", source: "note-release-v28", target: "tag-release", type: "tag-member" },
    { id: "e-159", source: "note-release-v28", target: "tag-docs", type: "tag-member" },
    { id: "e-160", source: "note-api-spec", target: "tag-api", type: "tag-member" },
    { id: "e-161", source: "note-api-spec", target: "tag-docs", type: "tag-member" },
    { id: "e-162", source: "note-api-spec", target: "tag-architecture", type: "tag-member" },
    { id: "e-163", source: "note-testing-strategy", target: "tag-testing", type: "tag-member" },
    { id: "e-164", source: "note-testing-strategy", target: "tag-refactor", type: "tag-member" },
    { id: "e-165", source: "note-mobile-protocol", target: "tag-mobile", type: "tag-member" },
    { id: "e-166", source: "note-mobile-protocol", target: "tag-sync", type: "tag-member" },
    { id: "e-167", source: "note-mobile-protocol", target: "tag-security", type: "tag-member" },
    { id: "e-168", source: "note-push", target: "tag-mobile", type: "tag-member" },
    { id: "e-169", source: "note-push", target: "tag-infrastructure", type: "tag-member" },
    { id: "e-170", source: "note-store-copy", target: "tag-content", type: "tag-member" },
    { id: "e-171", source: "note-store-copy", target: "tag-onboarding", type: "tag-member" },
    { id: "e-172", source: "note-qr-deep", target: "tag-mobile", type: "tag-member" },
    { id: "e-173", source: "note-qr-deep", target: "tag-security", type: "tag-member" },
    { id: "e-174", source: "note-offline-queue", target: "tag-mobile", type: "tag-member" },
    { id: "e-175", source: "note-offline-queue", target: "tag-backend", type: "tag-member" },
    { id: "e-176", source: "note-offline-queue", target: "tag-performance", type: "tag-member" },
    { id: "e-177", source: "note-typography", target: "tag-design", type: "tag-member" },
    { id: "e-178", source: "note-typography", target: "tag-polish", type: "tag-member" },
    { id: "e-179", source: "note-icons", target: "tag-design", type: "tag-member" },
    { id: "e-180", source: "note-icons", target: "tag-polish", type: "tag-member" },
    { id: "e-181", source: "note-motion", target: "tag-ux", type: "tag-member" },
    { id: "e-182", source: "note-motion", target: "tag-polish", type: "tag-member" },
    { id: "e-183", source: "note-motion", target: "tag-design", type: "tag-member" },
    { id: "e-184", source: "note-accent-variants", target: "tag-design", type: "tag-member" },
    { id: "e-185", source: "note-accent-variants", target: "tag-docs", type: "tag-member" },
    { id: "e-186", source: "note-tokens-deep", target: "tag-design", type: "tag-member" },
    { id: "e-187", source: "note-tokens-deep", target: "tag-infrastructure", type: "tag-member" },
    { id: "e-188", source: "card-1", target: "tag-feature", type: "tag-member" },
    { id: "e-189", source: "card-2", target: "tag-research", type: "tag-member" },
    { id: "e-190", source: "card-3", target: "tag-feature", type: "tag-member" },
    { id: "e-191", source: "card-4", target: "tag-feature", type: "tag-member" },
    { id: "e-192", source: "card-5", target: "tag-docs", type: "tag-member" },
    { id: "e-193", source: "card-6", target: "tag-feature", type: "tag-member" },
    { id: "e-194", source: "card-6", target: "tag-architecture", type: "tag-member" },
    { id: "e-195", source: "card-7", target: "tag-feature", type: "tag-member" },
    { id: "e-196", source: "card-8", target: "tag-docs", type: "tag-member" },
    { id: "e-197", source: "card-10", target: "tag-docs", type: "tag-member" },
    { id: "e-198", source: "card-11", target: "tag-feature", type: "tag-member" },
    { id: "e-199", source: "card-12", target: "tag-design", type: "tag-member" },
    { id: "e-200", source: "card-12", target: "tag-mobile", type: "tag-member" },
    { id: "e-201", source: "card-13", target: "tag-design", type: "tag-member" },
    { id: "e-202", source: "card-13", target: "tag-polish", type: "tag-member" },
    { id: "e-203", source: "card-14", target: "tag-design", type: "tag-member" },
    { id: "e-204", source: "card-14", target: "tag-feature", type: "tag-member" },
    { id: "e-205", source: "card-14", target: "tag-analytics", type: "tag-member" },
    { id: "e-206", source: "card-15", target: "tag-design", type: "tag-member" },
    { id: "e-207", source: "card-16", target: "tag-feature", type: "tag-member" },
    { id: "e-208", source: "card-17", target: "tag-design", type: "tag-member" },
    { id: "e-209", source: "card-17", target: "tag-docs", type: "tag-member" },
    { id: "e-210", source: "card-18", target: "tag-feature", type: "tag-member" },
    { id: "e-211", source: "card-18", target: "tag-testing", type: "tag-member" },
    { id: "e-212", source: "card-19", target: "tag-design", type: "tag-member" },
    { id: "e-213", source: "card-19", target: "tag-polish", type: "tag-member" },
    { id: "e-214", source: "card-20", target: "tag-design", type: "tag-member" },
    { id: "e-215", source: "card-20", target: "tag-mobile", type: "tag-member" },
    { id: "e-216", source: "card-21", target: "tag-architecture", type: "tag-member" },
    { id: "e-217", source: "card-21", target: "tag-docs", type: "tag-member" },
    { id: "e-218", source: "card-22", target: "tag-backend", type: "tag-member" },
    { id: "e-219", source: "card-22", target: "tag-sync", type: "tag-member" },
    { id: "e-220", source: "card-23", target: "tag-search", type: "tag-member" },
    { id: "e-221", source: "card-23", target: "tag-feature", type: "tag-member" },
    { id: "e-222", source: "card-24", target: "tag-planning", type: "tag-member" },
    { id: "e-223", source: "card-25", target: "tag-automation", type: "tag-member" },
    { id: "e-224", source: "card-25", target: "tag-docs", type: "tag-member" },
    { id: "e-225", source: "card-26", target: "tag-ux", type: "tag-member" },
    { id: "e-226", source: "card-26", target: "tag-polish", type: "tag-member" },
    { id: "e-227", source: "card-27", target: "tag-ai", type: "tag-member" },
    { id: "e-228", source: "card-27", target: "tag-testing", type: "tag-member" },
    { id: "e-229", source: "card-28", target: "tag-sync", type: "tag-member" },
    { id: "e-230", source: "card-28", target: "tag-backend", type: "tag-member" },
    { id: "e-231", source: "card-29", target: "tag-search", type: "tag-member" },
    { id: "e-232", source: "card-29", target: "tag-ai", type: "tag-member" },
    { id: "e-233", source: "card-29", target: "tag-performance", type: "tag-member" },
    { id: "e-234", source: "card-30", target: "tag-design", type: "tag-member" },
    { id: "e-235", source: "card-30", target: "tag-polish", type: "tag-member" },
    { id: "e-236", source: "card-31", target: "tag-onboarding", type: "tag-member" },
    { id: "e-237", source: "card-31", target: "tag-content", type: "tag-member" },
    { id: "e-238", source: "card-32", target: "tag-performance", type: "tag-member" },
    { id: "e-239", source: "card-33", target: "tag-security", type: "tag-member" },
    { id: "e-240", source: "card-33", target: "tag-api", type: "tag-member" },
    { id: "e-241", source: "card-34", target: "tag-api", type: "tag-member" },
    { id: "e-242", source: "card-34", target: "tag-docs", type: "tag-member" },
    { id: "e-243", source: "card-35", target: "tag-testing", type: "tag-member" },
    { id: "e-244", source: "card-36", target: "tag-mobile", type: "tag-member" },
    { id: "e-245", source: "card-36", target: "tag-sync", type: "tag-member" },
    { id: "e-246", source: "card-37", target: "tag-mobile", type: "tag-member" },
    { id: "e-247", source: "card-37", target: "tag-infrastructure", type: "tag-member" },
    { id: "e-248", source: "card-38", target: "tag-content", type: "tag-member" },
    { id: "e-249", source: "card-39", target: "tag-security", type: "tag-member" },
    { id: "e-250", source: "card-39", target: "tag-mobile", type: "tag-member" },
    { id: "e-251", source: "card-40", target: "tag-backend", type: "tag-member" },
    { id: "e-252", source: "card-40", target: "tag-performance", type: "tag-member" },
    { id: "e-253", source: "card-41", target: "tag-design", type: "tag-member" },
    { id: "e-254", source: "card-41", target: "tag-polish", type: "tag-member" },
    { id: "e-255", source: "card-42", target: "tag-ux", type: "tag-member" },
    { id: "e-256", source: "card-42", target: "tag-polish", type: "tag-member" },
    { id: "e-257", source: "card-43", target: "tag-design", type: "tag-member" },
    { id: "e-258", source: "card-44", target: "tag-design", type: "tag-member" },
    { id: "e-259", source: "card-44", target: "tag-infrastructure", type: "tag-member" },
    { id: "e-260", source: "card-45", target: "tag-refactor", type: "tag-member" },
    { id: "e-261", source: "card-46", target: "tag-ux", type: "tag-member" },
    { id: "e-262", source: "card-46", target: "tag-feature", type: "tag-member" },
    { id: "e-263", source: "card-47", target: "tag-ai", type: "tag-member" },
    { id: "e-264", source: "card-47", target: "tag-search", type: "tag-member" },
    { id: "e-265", source: "card-48", target: "tag-infrastructure", type: "tag-member" },
    { id: "e-266", source: "card-48", target: "tag-ai", type: "tag-member" },
    { id: "e-267", source: "card-49", target: "tag-ux", type: "tag-member" },
    { id: "e-268", source: "card-49", target: "tag-polish", type: "tag-member" },
    { id: "e-269", source: "card-50", target: "tag-design", type: "tag-member" },
    { id: "e-270", source: "card-50", target: "tag-architecture", type: "tag-member" },
    { id: "e-271", source: "card-51", target: "tag-refactor", type: "tag-member" },
    { id: "e-272", source: "card-51", target: "tag-performance", type: "tag-member" },
    { id: "e-273", source: "card-52", target: "tag-search", type: "tag-member" },
    { id: "e-274", source: "card-52", target: "tag-ux", type: "tag-member" },
    { id: "e-275", source: "card-53", target: "tag-ux", type: "tag-member" },
    { id: "e-276", source: "card-53", target: "tag-mobile", type: "tag-member" },
    { id: "e-277", source: "card-54", target: "tag-infrastructure", type: "tag-member" },
    { id: "e-278", source: "card-54", target: "tag-mobile", type: "tag-member" },
    { id: "e-279", source: "card-55", target: "tag-polish", type: "tag-member" },
    { id: "e-280", source: "card-55", target: "tag-security", type: "tag-member" },
    { id: "e-281", source: "card-56", target: "tag-design", type: "tag-member" },
    { id: "e-282", source: "card-56", target: "tag-docs", type: "tag-member" },
    { id: "e-283", source: "card-57", target: "tag-infrastructure", type: "tag-member" },
    { id: "e-284", source: "card-57", target: "tag-testing", type: "tag-member" },
    { id: "e-285", source: "card-58", target: "tag-feature", type: "tag-member" },
    { id: "e-286", source: "card-58", target: "tag-content", type: "tag-member" },
    { id: "e-287", source: "card-59", target: "tag-automation", type: "tag-member" },
    { id: "e-288", source: "card-59", target: "tag-analytics", type: "tag-member" },
    { id: "e-289", source: "card-60", target: "tag-feature", type: "tag-member" },
    { id: "e-290", source: "card-60", target: "tag-api", type: "tag-member" },
    { id: "e-291", source: "card-61", target: "tag-security", type: "tag-member" },
    { id: "e-292", source: "card-62", target: "tag-feature", type: "tag-member" },
    { id: "e-293", source: "card-62", target: "tag-ai", type: "tag-member" },
    { id: "e-294", source: "card-63", target: "tag-ux", type: "tag-member" },
    { id: "e-295", source: "card-63", target: "tag-mobile", type: "tag-member" },
    { id: "e-296", source: "card-64", target: "tag-release", type: "tag-member" },
    { id: "e-297", source: "card-64", target: "tag-docs", type: "tag-member" },
    { id: "e-298", source: "card-65", target: "tag-roadmap", type: "tag-member" },
    { id: "e-299", source: "card-65", target: "tag-planning", type: "tag-member" },
    { id: "e-300", source: "note-vision", target: "card-1", type: "note-card" },
    { id: "e-301", source: "note-sync", target: "card-2", type: "note-card" },
    { id: "e-302", source: "note-agent", target: "card-6", type: "note-card" },
    { id: "e-303", source: "note-embeddings", target: "card-7", type: "note-card" },
    { id: "e-304", source: "note-canvas", target: "card-8", type: "note-card" },
    { id: "e-305", source: "note-mobile", target: "card-12", type: "note-card" },
    { id: "e-306", source: "note-tokens", target: "card-13", type: "note-card" },
    { id: "e-307", source: "note-metrics", target: "card-14", type: "note-card" },
    { id: "e-308", source: "note-architecture", target: "card-21", type: "note-card" },
    { id: "e-309", source: "note-offline", target: "card-22", type: "note-card" },
    { id: "e-310", source: "note-codebase-map", target: "card-23", type: "note-card" },
    { id: "e-311", source: "note-retro", target: "card-24", type: "note-card" },
    { id: "e-312", source: "note-automations-cookbook", target: "card-25", type: "note-card" },
    { id: "e-313", source: "note-chat-themes", target: "card-26", type: "note-card" },
    { id: "e-314", source: "note-coding-sessions", target: "card-27", type: "note-card" },
    { id: "e-315", source: "note-sync-conflict", target: "card-28", type: "note-card" },
    { id: "e-316", source: "note-search-rfc", target: "card-29", type: "note-card" },
    { id: "e-317", source: "note-tokens", target: "card-30", type: "note-card" },
    { id: "e-318", source: "note-onboarding-copy", target: "card-31", type: "note-card" },
    { id: "e-319", source: "note-perf-budget", target: "card-32", type: "note-card" },
    { id: "e-320", source: "note-threat-model", target: "card-33", type: "note-card" },
    { id: "e-321", source: "note-api-spec", target: "card-34", type: "note-card" },
    { id: "e-322", source: "note-testing-strategy", target: "card-35", type: "note-card" },
    { id: "e-323", source: "note-mobile-protocol", target: "card-36", type: "note-card" },
    { id: "e-324", source: "note-push", target: "card-37", type: "note-card" },
    { id: "e-325", source: "note-store-copy", target: "card-38", type: "note-card" },
    { id: "e-326", source: "note-qr-deep", target: "card-39", type: "note-card" },
    { id: "e-327", source: "note-offline-queue", target: "card-40", type: "note-card" },
    { id: "e-328", source: "note-icons", target: "card-41", type: "note-card" },
    { id: "e-329", source: "note-motion", target: "card-42", type: "note-card" },
    { id: "e-330", source: "note-accent-variants", target: "card-43", type: "note-card" },
    { id: "e-331", source: "note-tokens-deep", target: "card-44", type: "note-card" },
    { id: "e-332", source: "note-vision", target: "note-roadmap", type: "note-note" },
    { id: "e-333", source: "note-vision", target: "note-architecture", type: "note-note" },
    { id: "e-334", source: "note-roadmap", target: "note-agent", type: "note-note" },
    { id: "e-335", source: "note-canvas", target: "note-vision", type: "note-note" },
    { id: "e-336", source: "note-sync", target: "note-sync-conflict", type: "note-note" },
    { id: "e-337", source: "note-sync", target: "note-offline", type: "note-note" },
    { id: "e-338", source: "note-embeddings", target: "note-search-rfc", type: "note-note" },
    { id: "e-339", source: "note-architecture", target: "note-tech-stack", type: "note-note" },
    { id: "e-340", source: "note-architecture", target: "note-vision", type: "note-note" },
    { id: "e-341", source: "note-tech-stack", target: "note-architecture", type: "note-note" },
    { id: "e-342", source: "note-offline", target: "note-sync", type: "note-note" },
    { id: "e-343", source: "note-interviews", target: "note-research", type: "note-note" },
    { id: "e-344", source: "note-automations-cookbook", target: "note-metrics", type: "note-note" },
    { id: "e-345", source: "note-coding-sessions", target: "note-agent", type: "note-note" },
    { id: "e-346", source: "note-sync-conflict", target: "note-sync", type: "note-note" },
    { id: "e-347", source: "note-sync-conflict", target: "note-offline", type: "note-note" },
    { id: "e-348", source: "note-search-rfc", target: "note-embeddings", type: "note-note" },
    { id: "e-349", source: "note-release-v28", target: "note-retro", type: "note-note" },
    { id: "e-350", source: "note-mobile-protocol", target: "note-mobile", type: "note-note" },
    { id: "e-351", source: "note-qr-deep", target: "note-mobile-protocol", type: "note-note" },
    { id: "e-352", source: "note-offline-queue", target: "note-sync-conflict", type: "note-note" },
    { id: "e-353", source: "note-typography", target: "note-tokens", type: "note-note" },
    { id: "e-354", source: "note-icons", target: "note-tokens", type: "note-note" },
    { id: "e-355", source: "note-accent-variants", target: "note-tokens", type: "note-note" },
    { id: "e-356", source: "note-tokens-deep", target: "note-tokens", type: "note-note" },
    { id: "e-357", source: "note-tokens-deep", target: "note-typography", type: "note-note" },
    { id: "e-358", source: "note-vision", target: "note-canvas", type: "keyword" },
    { id: "e-359", source: "note-roadmap", target: "note-architecture", type: "keyword" },
    { id: "e-360", source: "note-sync", target: "note-sync-conflict", type: "keyword" },
    { id: "e-361", source: "note-search-rfc", target: "note-embeddings", type: "keyword" },
    { id: "e-362", source: "note-tokens", target: "note-typography", type: "keyword" },
    { id: "e-363", source: "note-tokens-deep", target: "note-icons", type: "keyword" },
    { id: "e-364", source: "note-interviews", target: "note-research", type: "keyword" },
    { id: "e-365", source: "note-architecture", target: "note-tech-stack", type: "wikilink" },
    { id: "e-366", source: "note-vision", target: "note-roadmap", type: "wikilink" },
    { id: "e-367", source: "note-sync", target: "note-vision", type: "wikilink" },
    { id: "e-368", source: "note-mobile-protocol", target: "note-mobile", type: "wikilink" },
    { id: "e-369", source: "note-qr-deep", target: "note-mobile-protocol", type: "wikilink" },
    { id: "e-370", source: "note-automations-cookbook", target: "note-metrics", type: "wikilink" },
    { id: "e-371", source: "note-vision", target: "note-canvas", type: "semantic" },
    { id: "e-372", source: "card-1", target: "card-3", type: "semantic" },
    { id: "e-373", source: "note-tokens", target: "card-13", type: "semantic" },
    { id: "e-374", source: "note-search-rfc", target: "note-codebase-map", type: "semantic" },
    { id: "e-375", source: "note-architecture", target: "note-tech-stack", type: "semantic" },
    { id: "e-376", source: "note-sync", target: "note-offline", type: "semantic" },
    { id: "e-377", source: "note-mobile-protocol", target: "note-offline-queue", type: "semantic" },
    { id: "e-378", source: "card-6", target: "card-23", type: "semantic" },
    { id: "e-379", source: "card-36", target: "card-37", type: "semantic" },
    { id: "e-380", source: "card-41", target: "card-43", type: "semantic" },
    { id: "e-381", source: "card-6", target: "card-7", type: "co-mention" },
    { id: "e-382", source: "note-research", target: "card-8", type: "co-mention" },
    { id: "e-383", source: "card-13", target: "card-14", type: "co-mention" },
    { id: "e-384", source: "card-6", target: "card-8", type: "co-mention" },
    { id: "e-385", source: "card-16", target: "card-17", type: "co-mention" },
    { id: "e-386", source: "card-28", target: "card-22", type: "co-mention" },
    { id: "e-387", source: "card-36", target: "card-39", type: "co-mention" },
    { id: "e-388", source: "card-41", target: "card-42", type: "co-mention" },
    { id: "e-389", source: "card-26", target: "card-44", type: "co-mention" },
    { id: "e-390", source: "note-retro", target: "card-24", type: "co-mention" },
    { id: "e-391", source: "note-interviews", target: "card-5", type: "co-mention" },
    { id: "e-392", source: "card-21", target: "card-34", type: "co-mention" },
    { id: "e-393", source: "card-48", target: "card-57", type: "co-mention" },
    { id: "e-394", source: "card-6", target: "card-7", type: "assignee" },
    { id: "e-395", source: "card-4", target: "card-8", type: "assignee" },
    { id: "e-396", source: "card-1", target: "card-10", type: "assignee" },
    { id: "e-397", source: "card-13", target: "card-19", type: "assignee" },
    { id: "e-398", source: "card-22", target: "card-28", type: "assignee" },
    { id: "e-399", source: "card-23", target: "card-29", type: "assignee" },
    { id: "e-400", source: "card-36", target: "card-40", type: "assignee" },
    { id: "e-401", source: "card-41", target: "card-30", type: "assignee" },
    { id: "e-402", source: "card-27", target: "card-35", type: "assignee" },
    { id: "e-403", source: "card-38", target: "card-45", type: "assignee" },
    { id: "e-404", source: "card-52", target: "card-17", type: "assignee" },
  ],
};

export const SCREENSHOT_FLOW = {
  nodes: [
    { id: "fn-1", projectId: PROJ_A, type: "idea", data: { title: "Offline AI", body: "On-device Llama via llama.cpp — private, fast." }, x: 80, y: 80, width: 220, height: 90, createdAt: NOW, updatedAt: NOW },
    { id: "fn-2", projectId: PROJ_A, type: "idea", data: { title: "Graph views", body: "Force + Radial + 7 Insights canvases." }, x: 360, y: 80, width: 220, height: 90, createdAt: NOW, updatedAt: NOW },
    { id: "fn-3", projectId: PROJ_A, type: "note_ref", data: { noteId: "note-vision" }, x: 80, y: 220, width: 220, height: 72, createdAt: NOW, updatedAt: NOW },
    { id: "fn-4", projectId: PROJ_A, type: "task_ref", data: { cardId: "card-6" }, x: 360, y: 220, width: 220, height: 72, createdAt: NOW, updatedAt: NOW },
    { id: "fn-5", projectId: PROJ_A, type: "url", data: { url: "https://github.com/ggml-org/llama.cpp", title: "llama.cpp", description: "LLM inference in C/C++" }, x: 640, y: 80, width: 240, height: 90, createdAt: NOW, updatedAt: NOW },
    { id: "fn-g", projectId: PROJ_A, type: "group", data: { label: "Q3 Bets", color: "#8faf6f" }, x: 60, y: 60, width: 560, height: 280, createdAt: NOW, updatedAt: NOW },
    { id: "fn-ai", projectId: PROJ_A, type: "ai_summary", data: { content: "Focus on offline AI + graph views for Q3. They reinforce the local-first story and demo well." }, x: 640, y: 220, width: 240, height: 96, createdAt: NOW, updatedAt: NOW },
  ],
  edges: [
    { id: "fe-1", source: "fn-1", target: "fn-ai", label: "" },
    { id: "fe-2", source: "fn-2", target: "fn-ai", label: "" },
    { id: "fe-3", source: "fn-3", target: "fn-1", label: "" },
    { id: "fe-4", source: "fn-4", target: "fn-1", label: "implements" },
  ],
};

/**
 * Build the window.electron IPC mock string for the screenshot run.
 * Extends buildIpcMock with the richer SCREENSHOT_* fixtures.
 */
export function buildScreenshotMock(opts?: {
  chatReply?: string;
  needsWorkspaceSetup?: boolean;
  /** Replace the knowledge graph (e.g. the large graph in tests/perf). */
  graph?: { nodes: unknown[]; edges: unknown[] };
  /** Turn the People layer on and seed people (screenshots of the People feature). Default off. */
  people?: boolean;
}): string {
  // Mock due dates must sit relative to the REAL current date: the calendar
  // renders the current month and "overdue" is computed against Date.now().
  // Fixed 2026-08 due dates would all read as overdue and leave the month grid
  // empty. Spread them across past/future so board, calendar and Today facts
  // look alive whenever the screenshots are (re)generated.
  {
    const dueOffsets = [0, 2, 5, 9, -1, -4, 13, 21, -11, 4, 7, -7, 1, 11, 16, -16, 26, 6, -2, 30, -25, 3];
    const dayMs = 86_400_000;
    const today = new Date(); today.setHours(12, 0, 0, 0);
    type DueCard = { id: string; dueDate: string | null };
    // Pin the authored due dates on first call: this function mutates the
    // module-level fixture, and the light + dark passes call it twice in one
    // process — without this the second pass would shift already-shifted dates.
    if (ORIG_DUE_DATES.size === 0) {
      for (const c of SCREENSHOT_SNAPSHOT.cards as DueCard[]) ORIG_DUE_DATES.set(c.id, c.dueDate);
    }
    let i = 0;
    for (const c of SCREENSHOT_SNAPSHOT.cards as DueCard[]) {
      const orig = ORIG_DUE_DATES.get(c.id);
      if (orig) c.dueDate = new Date(today.getTime() + dueOffsets[i++ % dueOffsets.length] * dayMs).toISOString().slice(0, 10);
    }
  }
  const snapshot = JSON.stringify(SCREENSHOT_SNAPSHOT);
  const graph = JSON.stringify(opts?.graph ?? SCREENSHOT_GRAPH);
  const flow = JSON.stringify(SCREENSHOT_FLOW);

  // Mock usage — realistic 30-day series so UsageView (cost page) is populated
  // in screenshots. Anchored to the real current date (like the card due dates
  // above) so the chart's day labels match the viewer's month.
  const usageDay = (d: Date) => d.toISOString().slice(0, 10);
  const base = new Date();
  const series = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(base);
    d.setDate(base.getDate() - (29 - i));
    const prompt = 1800 + Math.round(Math.sin(i * 0.5) * 1200 + Math.random() * 800);
    const completion = 900 + Math.round(Math.cos(i * 0.7) * 800 + Math.random() * 600);
    const cost = Number((prompt * 0.000002 + completion * 0.000008 + (Math.random() * 0.15)).toFixed(2));
    return {
      day: usageDay(d),
      promptTokens: prompt,
      completionTokens: completion,
      reasoningTokens: Math.round(completion * 0.18),
      cacheReadTokens: Math.round(prompt * (0.15 + Math.random() * 0.2)),
      costUsd: cost,
      requests: 1 + (i % 3),
    };
  });
  const totals = series.reduce(
    (a, b) => ({
      promptTokens: a.promptTokens + b.promptTokens,
      completionTokens: a.completionTokens + b.completionTokens,
      reasoningTokens: a.reasoningTokens + b.reasoningTokens,
      cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
      costUsd: Number((a.costUsd + b.costUsd).toFixed(2)),
      requests: a.requests + b.requests,
    }),
    { promptTokens: 0, completionTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, costUsd: 0, requests: 0 },
  );
  const prevTotals = {
    promptTokens: Math.round(totals.promptTokens * 0.78),
    completionTokens: Math.round(totals.completionTokens * 0.74),
    reasoningTokens: Math.round(totals.reasoningTokens * 0.72),
    cacheReadTokens: Math.round(totals.cacheReadTokens * 0.65),
    costUsd: Number((totals.costUsd * 0.81).toFixed(2)),
    requests: Math.round(totals.requests * 0.82),
  };
  const usageOverview = {
    totals,
    previous: prevTotals,
    series,
    byModel: [
      { model: "gpt-5.6-luna", promptTokens: Math.round(totals.promptTokens * 0.45), completionTokens: Math.round(totals.completionTokens * 0.48), reasoningTokens: Math.round(totals.reasoningTokens * 0.5), cacheReadTokens: Math.round(totals.cacheReadTokens * 0.4), costUsd: Number((totals.costUsd * 0.48).toFixed(2)), requests: Math.round(totals.requests * 0.42) },
      { model: "claude-sonnet-4.5", promptTokens: Math.round(totals.promptTokens * 0.32), completionTokens: Math.round(totals.completionTokens * 0.3), reasoningTokens: Math.round(totals.reasoningTokens * 0.28), cacheReadTokens: Math.round(totals.cacheReadTokens * 0.35), costUsd: Number((totals.costUsd * 0.32).toFixed(2)), requests: Math.round(totals.requests * 0.33) },
      { model: "deepseek-v4-flash", promptTokens: Math.round(totals.promptTokens * 0.23), completionTokens: Math.round(totals.completionTokens * 0.22), reasoningTokens: Math.round(totals.reasoningTokens * 0.22), cacheReadTokens: Math.round(totals.cacheReadTokens * 0.25), costUsd: Number((totals.costUsd * 0.2).toFixed(2)), requests: Math.round(totals.requests * 0.25) },
    ],
    bySource: [
      { source: "chat", promptTokens: Math.round(totals.promptTokens * 0.5), completionTokens: Math.round(totals.completionTokens * 0.46), reasoningTokens: Math.round(totals.reasoningTokens * 0.4), cacheReadTokens: Math.round(totals.cacheReadTokens * 0.45), costUsd: Number((totals.costUsd * 0.46).toFixed(2)), requests: Math.round(totals.requests * 0.48) },
      { source: "coding-agent", promptTokens: Math.round(totals.promptTokens * 0.32), completionTokens: Math.round(totals.completionTokens * 0.34), reasoningTokens: Math.round(totals.reasoningTokens * 0.38), cacheReadTokens: Math.round(totals.cacheReadTokens * 0.32), costUsd: Number((totals.costUsd * 0.34).toFixed(2)), requests: Math.round(totals.requests * 0.32) },
      { source: "automation", promptTokens: Math.round(totals.promptTokens * 0.18), completionTokens: Math.round(totals.completionTokens * 0.2), reasoningTokens: Math.round(totals.reasoningTokens * 0.22), cacheReadTokens: Math.round(totals.cacheReadTokens * 0.23), costUsd: Number((totals.costUsd * 0.2).toFixed(2)), requests: Math.round(totals.requests * 0.2) },
    ],
  };
  const usageRecent = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(base);
    d.setDate(base.getDate() - Math.floor(i / 2));
    d.setHours(10 + (i % 8), (i * 7) % 60, 0, 0);
    const models = ["gpt-5.6-luna", "claude-sonnet-4.5", "deepseek-v4-flash"];
    const sources: Array<"chat" | "coding-agent" | "automation" | "chat-subagent"> = ["chat", "coding-agent", "chat-subagent", "automation"];
    const model = models[i % models.length];
    const source = sources[i % sources.length];
    const prompt = 800 + (i * 311) % 2400;
    const completion = 400 + (i * 197) % 1800;
    const cacheRead = i % 3 === 0 ? Math.round(prompt * 0.62) : 0;
    const cost = Number((prompt * 0.000002 + completion * 0.000008).toFixed(4));
    return {
      id: `ur-${String(i + 1).padStart(3, "0")}`,
      workspaceId: WS_ID,
      projectId: i % 2 === 0 ? PROJ_A : PROJ_B,
      source,
      sessionId: `sess-${i + 1}`,
      provider: model.startsWith("gpt") ? "openai" : model.startsWith("claude") ? "anthropic" : "deepseek",
      model,
      baseUrl: model.startsWith("gpt") ? "https://api.openai.com" : model.startsWith("claude") ? "https://api.anthropic.com" : "https://api.deepseek.com",
      promptTokens: prompt,
      completionTokens: completion,
      reasoningTokens: Math.round(completion * 0.18),
      cacheReadTokens: cacheRead,
      cacheCreationTokens: 0,
      costUsd: cost,
      costEstimated: i % 4 === 0,
      finishReason: "stop",
      createdAt: d.getTime(),
    };
  });
  const usageOverviewJson = JSON.stringify(usageOverview);
  const usageRecentJson = JSON.stringify(usageRecent);
  // Thread groups rolled up from the recent rows (mirrors the main-process
  // usage:threads rollup: one group per sessionId, newest activity first).
  const usageThreads = (() => {
    const by = new Map();
    for (const r of usageRecent) {
      if (!r.sessionId) continue;
      let g = by.get(r.sessionId);
      if (!g) {
        g = { sessionId: r.sessionId, source: r.source, title: "Session " + r.sessionId, models: [], promptTokens: 0, completionTokens: 0, reasoningTokens: 0, cacheReadTokens: 0, costUsd: 0, requests: 0, firstAt: r.createdAt, lastAt: r.createdAt, hasEstimated: false };
        by.set(r.sessionId, g);
      }
      g.promptTokens += r.promptTokens; g.completionTokens += r.completionTokens;
      g.reasoningTokens += r.reasoningTokens; g.cacheReadTokens += (r.cacheReadTokens || 0);
      g.costUsd = Number((g.costUsd + (r.costUsd || 0)).toFixed(4)); g.requests += 1;
      if (r.createdAt < g.firstAt) g.firstAt = r.createdAt;
      if (r.createdAt > g.lastAt) g.lastAt = r.createdAt;
      if (!g.models.includes(r.model)) g.models.push(r.model);
      if (r.costEstimated) g.hasEstimated = true;
    }
    return [...by.values()].sort((a, b) => b.lastAt - a.lastAt);
  })();
  const usageThreadsJson = JSON.stringify(usageThreads);

  // Mock automations — 4 recipes with recent runs so Automations panels are populated
  const automations = [
    { id: "auto-morning", workspaceId: WS_ID, projectId: PROJ_A, name: "Morning Brief", description: "Daily standup digest", instructions: "Summarize yesterday's notes and today's due tasks", scheduleKind: "cron" as const, scheduleExpr: "0 8 * * 1-5", timezone: "America/New_York", nextRunAt: new Date(new Date(NOW).getTime() + 12 * 3600 * 1000).toISOString(), enabled: true, maxRuns: null, runCount: 42, approvalMode: "auto" as const, activeHoursStart: null, activeHoursEnd: null, standingRules: [], requires: [], env: [], source: "custom" as const, communityId: null, createdAt: NOW, updatedAt: NOW },
    { id: "auto-weekly", workspaceId: WS_ID, projectId: PROJ_A, name: "Weekly Review", description: "Friday retro + next week plan", instructions: "Collect completed cards and draft a retro note", scheduleKind: "cron" as const, scheduleExpr: "0 16 * * 5", timezone: "America/New_York", nextRunAt: new Date(new Date(NOW).getTime() + 3 * 24 * 3600 * 1000).toISOString(), enabled: true, maxRuns: null, runCount: 12, approvalMode: "ask" as const, activeHoursStart: "09:00", activeHoursEnd: "18:00", standingRules: [], requires: [], env: [], source: "community" as const, communityId: "weekly-review", createdAt: NOW, updatedAt: NOW },
    { id: "auto-pr", workspaceId: WS_ID, projectId: PROJ_A, name: "PR Inbox", description: "Every 6h — GitHub PR summary", instructions: "Fetch open PRs via the GitHub MCP and summarize blockers", scheduleKind: "every" as const, scheduleExpr: "every 6 hours", timezone: null, nextRunAt: new Date(new Date(NOW).getTime() + 2 * 3600 * 1000).toISOString(), enabled: true, maxRuns: null, runCount: 87, approvalMode: "auto" as const, activeHoursStart: null, activeHoursEnd: null, standingRules: [], requires: [{ kind: "mcp" as const, name: "GitHub" }], env: [], source: "community" as const, communityId: "github-pr-summary", createdAt: NOW, updatedAt: NOW },
    { id: "auto-research", workspaceId: WS_ID, projectId: PROJ_B, name: "Research Sync", description: "Hourly — Linear sprint digest", instructions: "Pull Linear issues and update the board", scheduleKind: "every" as const, scheduleExpr: "every 1 hours", timezone: null, nextRunAt: new Date(new Date(NOW).getTime() + 30 * 60 * 1000).toISOString(), enabled: false, maxRuns: 100, runCount: 8, approvalMode: "ask" as const, activeHoursStart: null, activeHoursEnd: null, standingRules: [], requires: [{ kind: "mcp" as const, name: "Linear" }], env: [], source: "custom" as const, communityId: null, createdAt: NOW, updatedAt: NOW },
  ];
  const automationRuns = [
    { id: "run-1", automationId: "auto-morning", status: "done" as const, resultNoteId: "note-research", startedAt: new Date(new Date(NOW).getTime() - 2 * 3600 * 1000).toISOString(), finishedAt: new Date(new Date(NOW).getTime() - 2 * 3600 * 1000 + 45 * 1000).toISOString(), error: null, scratch: null, createdAt: NOW, automationName: "Morning Brief", automationProjectId: PROJ_A },
    { id: "run-2", automationId: "auto-morning", status: "done" as const, resultNoteId: null, startedAt: new Date(new Date(NOW).getTime() - 26 * 3600 * 1000).toISOString(), finishedAt: new Date(new Date(NOW).getTime() - 26 * 3600 * 1000 + 38 * 1000).toISOString(), error: null, scratch: null, createdAt: NOW, automationName: "Morning Brief", automationProjectId: PROJ_A },
    { id: "run-3", automationId: "auto-weekly", status: "done" as const, resultNoteId: "note-metrics", startedAt: new Date(new Date(NOW).getTime() - 20 * 60 * 1000).toISOString(), finishedAt: new Date(new Date(NOW).getTime() - 20 * 60 * 1000 + 40 * 1000).toISOString(), error: null, scratch: "Done", createdAt: NOW, automationName: "Weekly Review", automationProjectId: PROJ_A },
    { id: "run-4", automationId: "auto-pr", status: "done" as const, resultNoteId: "note-sync", startedAt: new Date(new Date(NOW).getTime() - 5 * 3600 * 1000).toISOString(), finishedAt: new Date(new Date(NOW).getTime() - 5 * 3600 * 1000 + 22 * 1000).toISOString(), error: null, scratch: null, createdAt: NOW, automationName: "PR Inbox", automationProjectId: PROJ_A },
    { id: "run-5", automationId: "auto-pr", status: "error" as const, resultNoteId: null, startedAt: new Date(new Date(NOW).getTime() - 30 * 3600 * 1000).toISOString(), finishedAt: new Date(new Date(NOW).getTime() - 30 * 3600 * 1000 + 5 * 1000).toISOString(), error: "GitHub rate limit", scratch: null, createdAt: NOW, automationName: "PR Inbox", automationProjectId: PROJ_A },
  ];
  const automationsJson = JSON.stringify(automations);
  const automationRunsJson = JSON.stringify(automationRuns);

  // Today — one ready brief so the Today view screenshots populated. Shapes
  // mirror shared/today/brief.ts (TodayState / TodayBrief / TodayProjectFacts).
  // Dated at the real today (like card due dates above) so the header, the
  // day strip and "since …" tags read current.
  // Local calendar day, matching isoAt below (which sets local clock times).
  const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const todayStr = localDay(new Date());
  const yesterdayStr = localDay(new Date(Date.now() - 86_400_000));
  const nowIso = new Date().toISOString();
  const nextRun = new Date(); nextRun.setDate(nextRun.getDate() + 1); nextRun.setHours(7, 0, 0, 0);
  const todayBrief = {
    version: 1, status: "ready" as const, generatedAt: nowIso, date: todayStr,
    headline: "Decide on the Q3 bets first.",
    lede: "Two decisions need you, one draft is ready to send, and the morning is meeting-light.",
    focusId: "tn-1",
    events: [
      { id: "09:30-standup", title: "Team standup", start: "09:30", end: "09:45" },
      { id: "14:00-design-review", title: "Design review", start: "14:00", end: "15:00", location: "Room B" },
    ],
    needYou: [
      { id: "tn-1", kind: "decision" as const, title: "Which Q3 bet ships first?", body: "Offline AI and the graph views both want the sprint. Pick one to staff fully.", why: "Blocks sprint planning", facts: ["Asked yesterday", "Maya is waiting"], choices: [{ label: "Offline AI first", draftId: "tp-1" }, { label: "Graph views first" }], source: "Slack", age: "3h", projectId: PROJ_A, priority: "high" as const },
      { id: "tn-2", kind: "todo" as const, title: "Reply to the QR pairing thread", body: "Leo asked whether the token TTL stays at 5 minutes.", why: "Waiting 2 days", facts: [], choices: [], source: "GitHub", age: "2d", projectId: PROJ_B, since: yesterdayStr },
    ],
    prepared: [
      { id: "tp-1", title: "Reply: offline AI first", kind: "reply" as const, target: "#product in Slack", draft: "We're staffing offline AI first — it unblocks the mobile story and demos well. Graph views follow in the next sprint.", source: "Slack", projectId: PROJ_A },
      { id: "tp-2", title: "Weekly review draft", kind: "review" as const, draft: "Shipped the screenshot harness and the Sage rebrand. Next: widget gallery and mobile pairing.", source: "Cairn", projectId: PROJ_A },
    ],
    fyi: [
      { id: "tf-1", title: "Sprint velocity at 34 points", detail: "Up from 28 last sprint.", tone: "good" as const, source: "Linear", projectId: PROJ_A },
    ],
    sources: [
      { name: "Slack", status: "ok" as const, items: 4 },
      { name: "GitHub", status: "ok" as const, items: 3 },
      { name: "Calendar", status: "ok" as const, items: 2 },
    ],
    note: "Read 3 apps and your boards. One connector was slow, nothing failed.",
  };
  const todayState = {
    automationId: "auto-today", enabled: true, time: "07:00", weekdaysOnly: true,
    nextRunAt: nextRun.toISOString(),
    running: false, activity: null, brief: todayBrief,
    marks: { done: [], edits: {} }, lastError: null,
    settings: { excludedProjects: [], excludedApps: [], webApps: [] },
    projects: [
      { id: PROJ_A, name: "Cairn — Personal Knowledge Base" },
      { id: PROJ_B, name: "Mobile Companion" },
      { id: PROJ_C, name: "Design System" },
    ],
    facts: [
      { projectId: PROJ_A, name: "Cairn — Personal Knowledge Base",
        dueToday: [{ id: "card-4", title: "Ship the shared-workspaces beta" }],
        overdue: [{ id: "card-6", title: "Port the coding agent onto the new agent engine" }],
        inReview: [{ id: "card-9", title: "Verify the heartbeat automation runner" }],
        stale: [{ id: "card-22", title: "Implement WAL for offline storage", days: 6 }],
        counts: { dueToday: 1, overdue: 1, inReview: 1, stale: 1 },
        failingAutomations: [], notesChanged: [{ id: "note-vision", title: "Product Vision" }] },
      { projectId: PROJ_B, name: "Mobile Companion",
        dueToday: [], overdue: [], inReview: [{ id: "card-39", title: "Security review for QR pairing" }], stale: [],
        counts: { dueToday: 0, overdue: 0, inReview: 1, stale: 0 },
        failingAutomations: [], notesChanged: [] },
    ],
    apps: [
      { id: "slack", name: "Slack", kind: "mcp" as const },
      { id: "github", name: "GitHub", kind: "mcp" as const },
      { id: "calendar", name: "Calendar", kind: "mcp" as const },
    ],
  };
  const todayStateJson = JSON.stringify(todayState);
  // A week of earlier weekday briefs for the history rail and the stack behind
  // the live card: each opens read-only from its snapshot. Today also has an
  // earlier version (a same-day refresh), which shows as a dot on its tick.
  const pastDays: Array<{ ago: number; headline: string; lede: string; need: number }> = [
    { ago: 1, headline: "Two reviews are waiting on you.", lede: "Security review for QR pairing needs a verdict, and the sprint scope is still open.", need: 2 },
    { ago: 2, headline: "A quiet day with one real decision.", lede: "Most of the board is moving; only the pricing copy needs you.", need: 1 },
    { ago: 3, headline: "The beta cut is due at five.", lede: "Three items block the shared-workspaces beta. Two are reviews, one is a call.", need: 3 },
    { ago: 6, headline: "Start the week with the roadmap.", lede: "Sprint planning is at 10:00 and the roadmap draft is not signed off.", need: 2 },
    { ago: 7, headline: "Last week's loose ends.", lede: "Four items carried over from Friday; none are urgent.", need: 1 },
  ];
  const isoAt = (ago: number, h: number, m = 0) => { const d = new Date(); d.setDate(d.getDate() - ago); d.setHours(h, m, 0, 0); return d.toISOString(); };
  const dateAt = (ago: number) => { const d = new Date(); d.setDate(d.getDate() - ago); return localDay(d); };
  const todayHistory: unknown[] = [];
  const todaySnaps: Record<string, unknown> = {};
  todayHistory.push({ key: todayStr, date: todayStr, generatedAt: nowIso, headline: todayBrief.headline, counts: { need: 2, prepared: 2, fyi: 1, events: 2, carried: 1 } });
  const earlierKey = `${todayStr}@065500`;
  const earlierAt = isoAt(0, 6, 55);
  todayHistory.push({ key: earlierKey, date: todayStr, generatedAt: earlierAt, headline: "Decide on the Q3 bets.", counts: { need: 2, prepared: 1, fyi: 1, events: 2, carried: 1 } });
  todaySnaps[earlierKey] = { brief: { ...todayBrief, generatedAt: earlierAt, headline: "Decide on the Q3 bets.", prepared: todayBrief.prepared.slice(0, 1) }, marks: { done: [], edits: {} } };
  for (const d of pastDays) {
    const date = dateAt(d.ago);
    const at = isoAt(d.ago, 7, 2);
    const need = todayBrief.needYou.slice(0, Math.min(d.need, 2)).map((n, i) => ({ ...n, id: `${n.id}-${d.ago}`, age: `${d.ago}d`, ...(i === 1 ? { since: dateAt(d.ago + 1) } : {}) }));
    const brief = { ...todayBrief, date, generatedAt: at, headline: d.headline, lede: d.lede, focusId: need[0]?.id ?? "", needYou: need, prepared: [{ ...todayBrief.prepared[1], id: `tp-2-${d.ago}` }], fyi: todayBrief.fyi.map((f) => ({ ...f, id: `${f.id}-${d.ago}` })) };
    todayHistory.push({ key: date, date, generatedAt: at, headline: d.headline, counts: { need: d.need, prepared: 1, fyi: 1, events: 2, carried: Math.max(0, d.need - 1) } });
    todaySnaps[date] = { brief, marks: { done: need.length > 1 ? [need[1].id] : [], edits: {} } };
  }
  const todayHistoryJson = JSON.stringify(todayHistory);
  const todaySnapsJson = JSON.stringify(todaySnaps);

  // Real repo slice for the Agent file tree (see buildAgentTree above).
  const agentTree = buildAgentTree();
  const agentDirsJson = JSON.stringify(agentTree.dirs);
  const agentFilesJson = JSON.stringify(agentTree.files);
  const codebaseFixture = buildCodebaseFixture();
  const codebaseMapJson = JSON.stringify(codebaseFixture.map);
  const codebaseOverviewJson = JSON.stringify(codebaseFixture.overview);

  // Chat — 2 threads with tool-call rich history so the drawer/panel looks alive
  const chatThreads = [
    { id: "t-1", scope: "project" as const, workspaceId: WS_ID, projectId: PROJ_A, title: "Summarize this project", createdAt: NOW, updatedAt: NOW },
    { id: "t-2", scope: "project" as const, workspaceId: WS_ID, projectId: PROJ_B, title: "Mobile auth flow", createdAt: NOW, updatedAt: NOW },
  ];
  const chatMessages: Record<string, Array<Record<string, unknown>>> = {
    "t-1": [
      { id: "m-1", threadId: "t-1", role: "user" as const, content: "Summarize this project.", createdAt: NOW },
      { id: "m-2", threadId: "t-1", role: "assistant" as const, content: opts?.chatReply ?? "Cairn is a local-first PKM with notes, kanban, graph + insights. **Q3 focus:** offline AI + sync engine + Sage rebrand (#8faf6f). 65 cards across 3 projects, 38 notes, dense knowledge graph (133 nodes). Ship the screenshot harness next.", reasoning: "Checked project overview and recent notes…", toolCalls: [{ tool: "get_project_context_pack", label: "Read project context", ok: true, cairnRef: { type: "note" as const, id: "note-vision", title: "Product Vision" } }], createdAt: NOW },
      { id: "m-3", threadId: "t-1", role: "user" as const, content: "Create tasks from the Q3 bets note", createdAt: NOW },
      { id: "m-4", threadId: "t-1", role: "assistant" as const, content: "Created 2 tasks in **Cairn — Personal Knowledge Base** and linked them to `Idea Canvas — Q3 Bets`.", toolCalls: [{ tool: "create_card", label: "Create card", ok: true, cairnRef: { type: "task" as const, id: "card-8", title: "Add cross-note AI summaries" } }, { tool: "create_card", label: "Create card", ok: true, cairnRef: { type: "task" as const, id: "card-16", title: "Add plugin overlay slots" } }], createdAt: NOW },
    ],
    "t-2": [
      { id: "m-5", threadId: "t-2", role: "user" as const, content: "How does QR auth work?", createdAt: NOW },
      { id: "m-6", threadId: "t-2", role: "assistant" as const, content: "Scan the **Settings → Mobile** QR (or enter the 6-digit PIN). The phone pairs over your LAN — no cloud, no account. Try `Scan QR to pair device` on the board.", toolCalls: [{ tool: "read_note", label: "Read note", ok: true, cairnRef: { type: "note" as const, id: "note-mobile", title: "Mobile Spec" } }], createdAt: NOW },
    ],
  };
  const chatThreadsJson = JSON.stringify(chatThreads);
  const chatMessagesJson = JSON.stringify(chatMessages);

  const peopleJson = JSON.stringify(opts?.people ? buildPeopleFixture() : null);

  const wsId = JSON.stringify(WS_ID);
  const projId = JSON.stringify(PROJ_A);
  const needsSetup = JSON.stringify(opts?.needsWorkspaceSetup ?? false);

  return /* js */ `
(function () {
  const snap = ${snapshot};
  const graphData = ${graph};
  const flowData = ${flow};
  const peopleData = ${peopleJson};
  const wsId = ${wsId};
  const projId = ${projId};
  const needsSetup = ${needsSetup};
  const usageOverviewData = ${usageOverviewJson};
  const usageRecentData = ${usageRecentJson};
  const usageThreadsData = ${usageThreadsJson};
  const codebaseMapData = ${codebaseMapJson};
  const codebaseOverviewData = ${codebaseOverviewJson};
  const todayStateData = ${todayStateJson};
  const todayHistoryData = ${todayHistoryJson};
  const todaySnapsData = ${todaySnapsJson};
  const agentDirsData = ${agentDirsJson};
  const agentFilesData = ${agentFilesJson};
  const automationsData = ${automationsJson};
  const automationRunsData = ${automationRunsJson};
  const chatThreadsData = ${chatThreadsJson};
  const chatMessagesData = ${chatMessagesJson};
  const noop = () => Promise.resolve(null);
  const __listeners = {};
  function makeListener(channel) {
    if (!__listeners[channel]) __listeners[channel] = new Set();
    return (cb) => { __listeners[channel].add(cb); return () => { __listeners[channel].delete(cb); }; };
  }
  window.__cairnEmit = (channel, payload) => {
    const set = __listeners[channel];
    if (!set) return 0;
    for (const cb of set) cb(payload);
    return set.size;
  };
  window.electron = {
    snapshot:              () => Promise.resolve(snap),
    hasData:               () => Promise.resolve(true),
    changes:               { get: () => Promise.resolve(null) },
    command:               { list: () => Promise.resolve([]), create: noop, update: noop, delete: noop },

    // ── Extended coverage (parity with preload API; see ipc-mock-parity.test.ts) ──
    git: { status: () => Promise.resolve({ branch: "main", ahead: "0", behind: "0", hasUpstream: false, defaultBranch: "main", staged: [], unstaged: [], untracked: [] }), branches: () => Promise.resolve({ current: "main", branches: [] }), checkout: noop, stage: noop, unstage: noop, commit: () => Promise.resolve({ ok: true }), push: noop, log: () => Promise.resolve([]), diff: () => Promise.resolve(""), diffBranch: () => Promise.resolve(""), diffFile: () => Promise.resolve(""), stash: noop, createPr: () => Promise.resolve(null), prStatus: () => Promise.resolve(null), discard: noop, worktreeCreate: () => Promise.resolve(null), worktreeStatus: () => Promise.resolve(null), worktreeMerge: () => Promise.resolve({ commits: 0 }), worktreeRemove: () => Promise.resolve({ ok: true, cwd: null }) },
    embeddings: { getSettings: () => Promise.resolve(null), saveSettings: noop, status: () => Promise.resolve(null), needsReindex: () => Promise.resolve(false), reindex: noop, stop: noop, search: () => Promise.resolve([]), projections: () => Promise.resolve([]), recomputeProjections: noop, models: { install: noop, list: () => Promise.resolve([]), remove: noop, setDefault: noop, onProgress: makeListener("embeddings.models.onProgress") } },
    sync: { status: () => Promise.resolve({ state: "disabled", pending: 0, conflicts: 0, lastSyncAt: null, connected: false }), pendingBreakdown: () => Promise.resolve(null), onStatus: makeListener("sync.onStatus"), listConflicts: () => Promise.resolve([]), resolveConflict: noop, activity: () => Promise.resolve([]), listRestorable: () => Promise.resolve([]), restoreNote: noop, repairNoteFile: noop, getFolder: () => Promise.resolve(null), selectFolder: () => Promise.resolve(null), clearFolder: noop, pickFolder: () => Promise.resolve(null), listFolderWorkspaces: () => Promise.resolve([]), joinWorkspace: () => Promise.resolve({ name: null }), removeFromFolder: () => Promise.resolve({ removed: false }), dropboxStatus: () => Promise.resolve({ available: false, signedIn: false, email: null, displayName: null, connected: false }), dropboxSignIn: () => Promise.resolve({ status: "cancelled" }), dropboxSignOut: () => Promise.resolve({ ok: true }), s3Status: () => Promise.resolve({ available: true, saved: false, provider: null, endpoint: null, region: null, bucket: null, prefix: null, accessKeyHint: null, connected: false }), s3Save: () => Promise.resolve({ status: "saved" }), s3Forget: () => Promise.resolve({ ok: true }), projectScope: () => Promise.resolve({ scope: null, projects: [] }), setProjectScope: () => Promise.resolve({ ok: true, removedProjects: 0 }), connectService: () => Promise.resolve({ ok: true }), listServiceWorkspaces: () => Promise.resolve([]), joinFromService: () => Promise.resolve({ name: null }), now: () => Promise.resolve(Date.now()), peerProtocols: () => Promise.resolve([]) },
    runtime: { status: () => Promise.resolve(null), stop: noop, onProgress: makeListener("runtime.onProgress"), embeddings: { ensureStarted: noop, install: noop, remove: noop, setDefault: noop, models: () => Promise.resolve([]), status: () => Promise.resolve(null), onProgress: makeListener("runtime.embeddings.onProgress") }, sandboxStatus: () => Promise.resolve(null), listCommands: () => Promise.resolve([]), executeCommand: noop, toolsInventory: () => Promise.resolve([]), revealLastRequest: () => Promise.resolve({ path: null }), systemPromptPreview: () => Promise.resolve(""), codingPromptPreview: () => Promise.resolve("") },
    arcade: { capabilities: () => Promise.resolve({ metal: false, rayTracing: false }), create: () => Promise.resolve({ handle: 0 }), setFrame: noop, setRunning: noop, setCap60: noop, command: noop, key: noop, destroy: noop, onMessage: makeListener("arcade.onMessage"), onPerf: makeListener("arcade.onPerf"), onError: makeListener("arcade.onError") },
    voice: { overlayState: () => Promise.resolve({ ok: true }), overlayReady: () => Promise.resolve({ state: null }), overlayAction: () => Promise.resolve({ ok: true }), onOverlayState: makeListener("voice.onOverlayState"), onOverlayAction: makeListener("voice.onOverlayAction"), status: () => Promise.resolve({ packs: [], mic: "unknown" }), install: noop, remove: noop, speak: () => Promise.resolve({ sampleRate: 24000, pcm: new Float32Array(0) }), transcribe: () => Promise.resolve({ text: "" }), keepAwake: noop, requestMic: () => Promise.resolve({ granted: false }), onDownloadProgress: makeListener("voice.onDownloadProgress") },
    registry: { fetch: () => Promise.resolve([]), refresh: () => Promise.resolve([]), fetchProviders: () => Promise.resolve([]), fetchAutomations: () => Promise.resolve([]), fetchChatThemes: () => Promise.resolve([]), fetchPersonalities: () => Promise.resolve([]), refreshProviders: noop, refreshAutomations: noop, refreshChatThemes: noop, refreshPersonalities: noop },
    needsWorkspaceSetup:   () => Promise.resolve(needsSetup),
    workspace: { list: () => Promise.resolve(snap.workspaces), create: noop, update: noop },
    project:   { list: () => Promise.resolve(snap.projects),   create: noop, update: noop, updateSettings: noop, delete: noop, merge: noop },
    note:      { list: () => Promise.resolve(snap.notes),      create: noop, update: noop, delete: noop, moveToFolder: noop, moveToProject: noop, bodies: (ids) => Promise.resolve(snap.notes.filter(n => ids.indexOf(n.id) >= 0).map(n => ({ id: n.id, content: n.content }))), search: () => Promise.resolve([]), searchSnippets: () => Promise.resolve([]), backlinks: () => Promise.resolve([]), clearChangeMark: noop },
    column:    { list: () => Promise.resolve(snap.columns),    create: noop, update: noop, delete: noop },
    card:      { list: () => Promise.resolve(snap.cards),      create: noop, update: noop, delete: noop, addBlocker: noop, removeBlocker: noop, ready: () => Promise.resolve(snap.cards), moveToProject: noop, archiveDone: () => Promise.resolve([]) },
    // People layer: peopleData seeds it for the People screenshots; without it the mock reports no people.
    people: {
      flag:      { get: () => Promise.resolve(!!peopleData), set: (on) => Promise.resolve(!!on) },
      list:      (f) => Promise.resolve(!peopleData ? [] : (() => { const st = (f && f.statuses) || ["confirmed"]; return peopleData.people.concat(peopleData.suggestions).filter(p => st.indexOf(p.status) >= 0); })()),
      summaries: (f) => Promise.resolve(!peopleData ? [] : (() => { const st = (f && f.statuses) || ["confirmed"]; return peopleData.people.concat(peopleData.suggestions).filter(p => st.indexOf(p.status) >= 0); })()),
      network:   () => Promise.resolve(peopleData ? peopleData.network : { edges: [], coAttendance: [] }),
      get:       (id) => Promise.resolve(peopleData ? (peopleData.pages[id] || {}).person || null : null),
      page:      (id) => Promise.resolve(peopleData ? peopleData.pages[id] || null : null),
      create:    noop,
      update:    noop,
      delete:    noop,
      relations: () => Promise.resolve([]),
      edge:      { add: noop, update: noop, remove: noop },
      merge:     noop,
      teams:     {
        list: () => Promise.resolve(peopleData ? peopleData.teams || [] : []), create: noop, update: noop, delete: noop, merge: noop,
        memberships: () => Promise.resolve(peopleData ? peopleData.memberships || [] : []), addMember: noop, endMember: noop, deleteMember: noop,
      },
      meetings:  () => Promise.resolve([]),
      mentionNoteIds: () => Promise.resolve([]),
      ownedCardIds:   () => Promise.resolve([]),
      attendees: () => Promise.resolve([]),
      attendee:  { add: noop, remove: noop },
      autofill:  { propose: () => Promise.resolve({ skipped: "no-ai" }) },
      profile:   { get: (id) => Promise.resolve((peopleData && peopleData.profiles[id]) || { fields: {}, stale: false }), refresh: (id) => Promise.resolve((peopleData && peopleData.profiles[id]) || { fields: {}, stale: false }) },
      prep:      { get: (wid, id) => Promise.resolve(peopleData && peopleData.featuredId === id ? { brief: peopleData.brief, running: false } : { brief: null, running: false }), run: () => Promise.resolve({ skipped: "no-ai" }), onUpdated: () => () => {} },
      migration: {
        inventory: () => Promise.resolve({
          workspaceId: "", personas: [], meetings: [], owners: [], ambiguousShortNames: [],
          counts: { notesScanned: 0, personaCandidates: 0, highConfidence: 0, meetingNotes: 0, ownedChecklistItems: 0, openOwnedChecklistItems: 0, archivedCandidates: 0, existingPeople: 0, collisions: 0, ambiguousNames: 0 },
        }),
        apply: () => Promise.resolve({
          dryRun: true, applied: false, personas: [], meetings: [], frontmatterNotes: [],
          index: { mentionsBefore: 0, mentionsAfter: 0, ownedItemsBefore: 0, ownedItemsAfter: 0 },
        }),
      },
    },
    flow:      { get: () => Promise.resolve(flowData), node: { create: noop, update: noop, delete: noop, summarize: noop }, edge: { create: noop, delete: noop }, url: { fetch: () => Promise.resolve({ title: "", description: "" }) } },
    tag:       { list: () => Promise.resolve(snap.tags), create: noop, update: noop, delete: noop },
    chat:      { threads: (wid) => Promise.resolve(chatThreadsData.filter(t => !wid || t.workspaceId===wid)), sessionMessages: (tid) => Promise.resolve(chatMessagesData[tid] || []), upsertThread: noop, deleteThread: noop, clearThreadMessages: noop, clearAllThreads: noop, compactThread: () => Promise.resolve(null), summarizeTranscript: () => Promise.resolve(null), popOut: noop, popoutReady: noop, popIn: noop, requestPopIn: noop, stream: () => {}, abort: () => {}, onToken: makeListener("chat.onToken"), onDone: makeListener("chat.onDone"), onToolCall: makeListener("chat.onToolCall"), onToolCallDone: makeListener("chat.onToolCallDone"), onUsage: makeListener("chat.onUsage"), onChatPoppedIn: makeListener("chat.onChatPoppedIn"), onChatPoppedOutClosed: makeListener("chat.onChatPoppedOutClosed"), onChatRequestPopIn: makeListener("chat.onChatRequestPopIn"), onChatSessionUpdated: makeListener("chat.onChatSessionUpdated") },
    usage:     { overview: () => Promise.resolve(usageOverviewData), recent: (args) => Promise.resolve((() => { let rows = usageRecentData; if (args && args.sessionId) rows = rows.filter(r => r.sessionId === args.sessionId); else if (args && args.noSession) rows = rows.filter(r => !r.sessionId); return rows.slice(0, (args && args.limit) || 100); })()), threads: () => Promise.resolve(usageThreadsData), clear: () => Promise.resolve({ deleted: 0, ok: true }), setPricing: noop, setNoTemperatureModels: noop, setEndpointProtocols: noop },
    automation: { list: (wid) => Promise.resolve(automationsData.filter(a => !wid || a.workspaceId===wid)), get: (id) => Promise.resolve(automationsData.find(a=>a.id===id) || null), create: noop, update: (id,patch) => Promise.resolve(Object.assign({}, automationsData.find(a=>a.id===id) || {}, patch, { id })), delete: noop, runs: (aid, lim) => Promise.resolve(automationRunsData.filter(r=>r.automationId===aid).slice(0, lim||20)), recentRuns: (wid, pid, lim) => Promise.resolve(automationRunsData.filter(r=> !wid || automationsData.find(a=>a.id===r.automationId)?.workspaceId===wid).slice(0, lim||8)), runNow: (id) => Promise.resolve({ runId: "run-now-" + id }), runningCount: () => Promise.resolve(automationRunsData.filter(r=>r.status==="running").length), onRunEvent: makeListener("automation:run"), env: { get: () => Promise.resolve([]), set: () => Promise.resolve([]), delete: () => Promise.resolve([]) }, checkRequirements: () => Promise.resolve([]), preview: () => Promise.resolve({ nextRunAt: new Date(Date.now()+3600*1000).toISOString() }), approve: noop, folder: () => Promise.resolve({ folder: "/mock/automations/auto-mock" }), syncFromManifest: noop, runLog: () => Promise.resolve({ log: {} }), files: () => Promise.resolve([]), budget: { get: () => Promise.resolve({ budgetUsd: null, spentTodayUsd: 3.42 }), set: () => Promise.resolve({ budgetUsd: null }) }, pendingApprovals: () => Promise.resolve({ approvals: [] }), today: { get: () => Promise.resolve(todayStateData), enable: () => Promise.resolve(todayStateData), disable: () => Promise.resolve(Object.assign({}, todayStateData, { enabled: false })), settings: (wid, s) => Promise.resolve(Object.assign({}, todayStateData, { settings: s })), mark: () => Promise.resolve({ done: [], edits: {} }), history: () => Promise.resolve(todayHistoryData), snapshot: (wid, key) => Promise.resolve(todaySnapsData[key] || null), run: () => Promise.resolve({ skipped: false }), route: () => Promise.resolve({ target: null, tools: [] }), export: () => Promise.resolve(null), onUpdated: makeListener("today:updated") } },
    graph:     { get: () => Promise.resolve(graphData), neighbors: () => Promise.resolve({ nodes: [], edges: [] }), recompute: noop },
    ai:        { generatePrd: noop, generateCommitMessage: () => Promise.resolve(""), generatePrDescription: () => Promise.resolve(""), explainArchitecture: () => Promise.resolve(""), fetchModels: () => Promise.resolve([]), fetchKeyInfo: () => Promise.resolve(null), probeProtocols: () => Promise.resolve([]), proposeCapture: () => Promise.resolve(null), noteWrite: () => Promise.resolve({ text: "" }), noteWriteAbort: () => Promise.resolve({ ok: true }), onNoteWriteDelta: makeListener("ai.onNoteWriteDelta"), proposeNoteTasks: () => Promise.resolve({ noteId: "", projectId: "", drafts: [] }), privacyGet: () => Promise.resolve({ askBeforeSending: true, allowedHosts: [] }), privacySetAsk: (on) => Promise.resolve({ askBeforeSending: on, allowedHosts: [] }), privacyAllowHost: () => Promise.resolve({ askBeforeSending: true, allowedHosts: [] }), privacyRevokeHost: () => Promise.resolve({ askBeforeSending: true, allowedHosts: [] }) },
    mcpServerPath: () => Promise.resolve("/mock/mcp-server"), latestChangelog: () => Promise.resolve(null),
    llmLeftovers: () => Promise.resolve([]), clearLlmLeftovers: noop,
    revealNote: noop, exportNotePdf: noop, exportMarkdown: noop, openExternal: () => {},
    getUserStyle: () => Promise.resolve(null), saveUserStyle: noop, clearUserStyle: noop, generateUserStyle: () => Promise.resolve(""), generateUserStyleStream: noop, abortUserStyleStream: noop, onUserStyleToken: makeListener("userStyle.onUserStyleToken"), onUserStyleToolCall: makeListener("userStyle.onUserStyleToolCall"), onUserStyleToolCallDone: makeListener("userStyle.onUserStyleToolCallDone"), onUserStyleDone: makeListener("userStyle.onUserStyleDone"), uploadAsset: () => Promise.resolve({ assetUrl: "" }), revealAssets: noop,
    selectWorkspaceFolder: () => Promise.resolve(null), getWorkspacePath: () => Promise.resolve("/mock/workspace"),
    needsWorkspaceSetup: () => Promise.resolve(needsSetup), isDev: () => Promise.resolve(true),
    setTheme: noop, setAccent: noop, initWorkspace: () => Promise.resolve({ ok: true }), listWorkspaces: () => Promise.resolve([{ path: "/mock/workspace", name: "Personal", lastOpenedAt: null, current: true, exists: true }]), switchWorkspace: () => Promise.resolve({ ok: true }), forgetWorkspace: () => Promise.resolve({ ok: true }),
    rescanWorkspace: () => Promise.resolve({ projectsCreated: 0, createdProjects: [] }),
    rollbackImport: noop,
    probeWorkspaceFolder: () => Promise.resolve({ isObsidianVault: false, vaultName: "Notes", noteCount: 0, skippedCount: 0, projects: [], excludedFolders: [] }),
    relaunch: noop, resetAllData: noop,
    getAiSettings: () => Promise.resolve(null), saveAiSettings: noop,
    getAgentSettings: () => Promise.resolve(null), saveAgentSettings: noop,
    getTheme: () => Promise.resolve(null), saveTheme: noop,
    getFontScale: () => Promise.resolve(null), saveFontScale: noop,
    checkMigrations: () => Promise.resolve([]), runMigration: noop,
    onMigrationProgress: makeListener("app.migrationProgress"),
    onQuickCapture: makeListener("app.quickCapture"),
    onSpellcheckContext: makeListener("spellcheck.context"),
    spellcheckAddWord: noop,
    platform: "darwin",
    updater: { onUpdateAvailable: makeListener("updater.onUpdateAvailable"), onUpdateDownloaded: makeListener("updater.onUpdateDownloaded"), install: noop },
    onDbChanged: makeListener("onDbChanged"), onMcpUnreadCount: makeListener("onMcpUnreadCount"), markMcpNotificationsRead: noop,
    notification: { list: () => Promise.resolve([]), count: () => Promise.resolve(0), markRead: noop, markAllRead: noop, clear: noop },
    onAiWriteStarted: makeListener("onAiWriteStarted"), onAiWriteEnded: makeListener("onAiWriteEnded"),
    agent: { getCodingAgents: () => Promise.resolve([]), saveCodingAgent: noop, deleteCodingAgent: noop, setDefaultAgent: noop, readDir: (dir) => Promise.resolve(agentDirsData[dir] || []), readFile: (p) => Promise.resolve(agentFilesData[p] !== undefined ? agentFilesData[p] : "[preview not available in screenshots]"), readFileBase64: () => Promise.resolve(""), writeFile: noop, revealPath: noop, searchFiles: () => Promise.resolve([]),
      codebaseOverview: (folder) => Promise.resolve(Object.assign({ folder }, codebaseOverviewData)), codebaseGraph: () => Promise.resolve(null), codebaseFileSymbols: () => Promise.resolve([]), codebaseRelations: () => Promise.resolve([]), codebaseReindex: noop, onCodebaseIndexProgress: makeListener("agent.onCodebaseIndexProgress"), codebaseReindexFile: noop, codebaseMap: (folder) => Promise.resolve(Object.assign({ folder }, codebaseMapData)), codebaseFocus: () => Promise.resolve(null), codebaseAnnotate: () => Promise.resolve({ saved: 0, skipped: [] }), modelTerminals: () => Promise.resolve([]), validateDirectory: () => Promise.resolve(true), gitDiff: () => Promise.resolve(""), pickDirectory: () => Promise.resolve(null), pickFile: () => Promise.resolve(null), spawn: () => Promise.resolve({ sessionId: "mock-session" }), input: noop, resize: noop, spawnShell: () => Promise.resolve({ sessionId: "mock-shell-session-" + Math.random().toString(36).slice(2, 8) }), kill: () => Promise.resolve(), onData: makeListener("agent.onData"), onExit: makeListener("agent.onExit"), onModelTerminal: makeListener("agent.onModelTerminal") },
    session: (${buildSessionMock.toString()})({ noop, makeListener }),
    tools: { listMcpServers: () => Promise.resolve([]), saveMcpServer: noop, deleteMcpServer: noop, testMcp: () => Promise.resolve({ ok: true, toolCount: 0, toolNames: [] }), listMcpTools: () => Promise.resolve({ ok: true, tools: [] }), listServices: () => Promise.resolve([]), saveService: noop, deleteService: noop, testService: () => Promise.resolve({ ok: true }), listAttachments: () => Promise.resolve([]), setAttachment: noop, clearAttachment: noop, startMcpAuth: () => Promise.resolve({ status: "already_authorized" }), mcpAuthStatus: () => Promise.resolve({ connected: false }), signOutMcp: noop, cancelMcpAuth: () => Promise.resolve({ cancelled: false }), startServiceAuth: () => Promise.resolve({ status: "already_authorized" }), serviceAuthStatus: () => Promise.resolve({ connected: false }), signOutService: noop, cancelServiceAuth: () => Promise.resolve({ cancelled: false }), onOauthCallback: makeListener("tools.onOauthCallback"), onAuthRequired: makeListener("tools.onAuthRequired") },
    secrets: { available: () => Promise.resolve(false), set: () => Promise.resolve(""), has: () => Promise.resolve(false), delete: noop },
    toolBuilder: { prompt: () => {}, abort: () => {}, end: () => {}, onToken: makeListener("toolBuilder.onToken"), onStep: makeListener("toolBuilder.onStep"), onProbeHost: makeListener("toolBuilder.onProbeHost"), onProposal: makeListener("toolBuilder.onProposal"), onDone: makeListener("toolBuilder.onDone") },
    notification: { list: () => Promise.resolve([]), count: () => Promise.resolve(0), markRead: noop, markAllRead: noop, clear: noop },
  };
})();
`;
}
