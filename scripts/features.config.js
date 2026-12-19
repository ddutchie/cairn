/**
 * Cairn — "What's New" feature source of truth (curated).
 *
 * This is the hand-authored list of MAJOR, user-facing features surfaced in the
 * What's New modal (src/components/layout/NewFeatureModal.tsx). It is the input
 * to scripts/generate-features.js, which validates it and writes the baked
 * src/generated/new-features.json the app reads at runtime — mirroring how
 * scripts/generate-licenses.js turns the curated ROLE_MAP into licenses.json.
 *
 * ── When to add an entry ──────────────────────────────────────────────────────
 * Add an entry ONLY for a major, headline feature a user would want announced on
 * launch — not every changelog line (fixes, small tweaks, and internal work stay
 * in changelogs/ only). Append new entries at the END, in release order. The
 * modal auto-shows unseen entries belonging to the newest MINOR version present
 * (so a headline feature dropped in 2.6.1 still surfaces to users who saw 2.6.0;
 * the per-user "seen" ids make sure already-dismissed entries never re-show).
 *
 * ── Condensing older minors (housekeeping) ─────────────────────────────────────
 * One card per MINOR version. When a new minor ships (e.g. v2.6.0), condense the
 * previous minor's cards into a single "vX.Y.x" entry so the registry stays
 * readable:
 *   id          "v2.5.x" — stable per minor, never reused.
 *   version     "v2.5.x" — the ".x" suffix marks a condensed minor line; the
 *               generator accepts it and it still groups under the minor in the
 *               boot gate.
 *   title/desc  A short "Cairn 2.5 — Highlights" summary.
 *   highlights  One "Prefix:" line per feature that shipped in that minor.
 * Condensed cards are NEVER auto-shown (they aren't the newest minor); they only
 * appear when the user browses What's New from Settings (forceOpen).
 *
 * ── Entry shape ───────────────────────────────────────────────────────────────
 *   id          Stable unique key, e.g. "v2.5.9-saved-providers". NEVER reuse or
 *               renumber — it's how "already seen" is tracked per user.
 *   version     Release tag string, e.g. "v2.5.9" (or "v2.5.x" for a condensed
 *               minor card). Group multiple features of the same release under
 *               the same version.
 *   title       Short headline (a few words).
 *   category    One-word-ish label shown as the eyebrow (e.g. "AI Chat", "Agent").
 *   description  One or two sentences of context.
 *   highlights  3–4 bullet strings. "Prefix: rest" bolds the prefix in the modal.
 *
 * @typedef {{ id: string, version: string, title: string, category: string,
 *             description: string, highlights: string[] }} NewFeature
 * @type {NewFeature[]}
 */
const FEATURES = [
  {
    id: "v0.x",
    version: "v0.x",
    title: "Cairn 0.x — The Beginning",
    category: "Release highlights",
    description: "Where Cairn started: notes, boards, tags, and folders, the knowledge graph, task blockers, rich markdown, and the interactive PRD generator.",
    highlights: [
      "Knowledge Graph: Force-directed and radial tree layouts over projects, notes, cards, and tags, with auto-discovered relationships (co-mention, keyword similarity, shared assignee).",
      "Task Blockers: Mark one card as blocking another and see the dependency chain on the board and in the graph.",
      "Rich Markdown: Callouts, KaTeX math, highlights, and footnotes in notes and chat, with content-addressed image serving.",
      "Undo & Redo: ⌘Z / ⌘⇧Z across notes, the board, and Idea Flow — rapid typing coalesces into single undo steps.",
      "PRD Generation & Question Forms: Generate product-requirement notes interactively, with inline question forms the AI fills in chat.",
      "Onboarding Wizard: A guided first-run setup with an AI enable/disable toggle and instant workspace setup.",
    ],
  },
  {
    id: "v1.x",
    version: "v1.x",
    title: "Cairn 1.x — Highlights",
    category: "Release highlights",
    description: "The foundations: wikilinks and backlinks, a plan-then-execute coding agent with skills, Obsidian vault compatibility, on-device local LLMs, and the mobile companion.",
    highlights: [
      "Wikilinks & Backlinks: Link notes with `[[Title]]` and see every note that references the current one in a dedicated backlinks panel.",
      "Plan Mode: Launch the coding agent in read-only planning mode — it writes a grounded PRD note you approve before it executes.",
      "Skill System: The agent discovers and loads SKILL.md files from your project and home directories, compatible with OpenCode, Cline, and Claude Code.",
      "Obsidian Vault Compatibility: Point any Cairn workspace directly to an Obsidian folder, with native `![[image]]` embeds and vault-aware assets.",
      "Decoupled AI Configurations: Run lightweight on-device models for inline editor actions while using large cloud endpoints for coding loops.",
      "Local LLM Integration: Full cross-platform local engine routing — a 1-click llama-server binary downloader with CDN mirrors and self-healing output parsing.",
    ],
  },
  {
    id: "v2.0.x",
    version: "v2.0.x",
    title: "Cairn 2.0 — Highlights",
    category: "Release highlights",
    description: "Codebase indexing and agent guardrails.",
    highlights: [
      "Semantic Codebase Indexing: Incremental parser mapping functions, classes, and call graph relations for Rust, Go, Python, and JS.",
      "Plan & Execute Toggles: Lower temperature Outline settings for safe, deterministic planning drafts.",
      "Modifying Tool Confirmation: Security gate pausing execution for inline Confirm/Deny tool approval in message bubbles.",
    ],
  },
  {
    id: "v2.1.x",
    version: "v2.1.x",
    title: "Cairn 2.1 — Highlights",
    category: "Release highlights",
    description: "Local semantic search.",
    highlights: [
      "Semantic Neighbours: A packaged on-device embedding model links notes by meaning; the Knowledge Graph gains a \"semantic\" edge type.",
      "Section-Based Embeddings: Notes are split by headings so each section gets its own vector — multi-topic notes connect to the right clusters.",
      "Fully Offline: Inference runs in a local background worker (ONNX Runtime); nothing is sent to a cloud service.",
    ],
  },
  {
    id: "v2.2.x",
    version: "v2.2.x",
    title: "Cairn 2.2 — Highlights",
    category: "Release highlights",
    description: "Reasoning and thinking streams.",
    highlights: [
      "Collapsible Thinking Blocks: Follow the model's reasoning stream. Blocks auto-collapse once generation starts.",
      "Context & Usage Metrics: View exact breakdown of answer tokens vs reasoning tokens in the ContextRing popover.",
    ],
  },
  {
    id: "v2.3.x",
    version: "v2.3.x",
    title: "Cairn 2.3 — Highlights",
    category: "Release highlights",
    description: "Everything that shipped across the Cairn 2.3 line: polished Git workflows, dynamic chat layouts, guided tours, a calendar view, and external AI tools.",
    highlights: [
      "Polished Git Integrations: A Radix branch switcher, file-level and bulk discarding, and theme-aware action tooltips.",
      "Dynamic Chat Layout & Previews: Toggle the chat between right-docked and full-workspace modes, with side-by-side context previews and direct workspace navigation.",
      "Interactive Workspace Tour: Step through guided visual tours with a highlight portal that adapts to resizing — plus a paginated What's New carousel on launch.",
      "Calendar View: Schedule tasks by due date with month/week layouts, drag-to-reschedule, and overdue trays.",
      "External Tools: Connect the AI chat and agent to remote MCP servers and any HTTP API, per-project, with an AI tool builder and keychain-backed credentials.",
      "OAuth Sign-in for Remote MCP Servers: One-click sign-in to OAuth-gated servers — Figma, Linear, Notion, GitHub — with PKCE and automatic refresh.",
    ],
  },
  {
    id: "v2.4.x",
    version: "v2.4.x",
    title: "Cairn 2.4 — Highlights",
    category: "Release highlights",
    description: "The mobile companion, device sync, and codebase architecture: Cairn 2.4 brought your workspace to your phone and made multi-device, shared-folder sync safe.",
    highlights: [
      "Mobile Companion App: An offline-first mobile client for notes, tasks, boards, folders, and AI chat — markdown parity with the desktop, reconciling when connected.",
      "Device Sync: Connect a shared cloud folder (iCloud, Dropbox, Syncthing) that your phone also points at — offline-first, append-only oplog files, never your database.",
      "Conflict-Safe Reconciliation: Concurrent edits resolve with last-writer-wins plus a preserved conflicted copy, with a side-by-side resolution dialog and automatic merge.",
      "Codebase Architecture: The Codebase view visualises the indexed project — a zoomable module map, dependency matrix and graph, with explain-with-AI and a contextual editor panel.",
    ],
  },
  {
    id: "v2.5.x",
    version: "v2.5.x",
    title: "Cairn 2.5 — Highlights",
    category: "Release highlights",
    description: "Everything that shipped across the Cairn 2.5 line: saved AI providers, project merging, accent colors, Obsidian vault import, custom slash commands, and community providers.",
    highlights: [
      "Saved AI Providers: Save several OpenAI-compatible connections and switch between them in a click — keys live in your OS keychain.",
      "Merge Projects: Consolidate two projects into one — all notes, tasks, columns, and Idea Flow nodes move across in a single action.",
      "Pick Your Accent Color: Ten curated accent presets, each tuned for light and dark themes, applied live across the whole app.",
      "Open an Obsidian Vault: Point Cairn at an existing vault — or drop a folder of notes in — and projects and notes appear automatically.",
      "Custom Slash Commands: Create your own slash commands for chat and the coding agent, with every built-in documented.",
      "Community AI Providers: Install ready-made AI providers from the cairn-community catalog with one click — just add your API key.",
    ],
  },
  {
    id: "v2.6.x",
    version: "v2.6.x",
    title: "Cairn 2.6 — Highlights",
    category: "Release highlights",
    description: "Everything that shipped across the Cairn 2.6 line: heartbeat automations, connector-aware automations, vault import preview, the live preview editor, usage tracking, agent todos, chat personalities, and writing style.",
    highlights: [
      "Heartbeat Automations: Schedule background agent tasks that run while Cairn is open, with approve/deny gates and community recipes.",
      "Connector-Aware Automations: Automations can use your MCP servers and HTTP services (Linear, GitHub, Slack), with keys or OAuth asked at install.",
      "Vault Import Preview: Pointing at an Obsidian vault or Markdown folder shows exactly what it will adopt before any file is touched.",
      "Live Preview Editor: Callouts, code, tables, math, and Mermaid render inline as you write, with a follow-the-cursor preview panel.",
      "Usage View: Every LLM and agent call is recorded locally — tokens, cost, and volume with charts and a per-call history.",
      "Agent Todo List: The agent plans multi-step work with a live, collapsible, session-persistent todo list.",
      "Chat Personalities: Layer behavioral rules onto the system prompt from a community catalog or your own.",
      "Writing Style: A guided session builds a full style guide plus a cheat sheet so chat and the agent draft in your voice.",
    ],
  },
  {
    id: "v2.7.x",
    version: "v2.7.x",
    title: "Cairn 2.7 — Highlights",
    category: "Release highlights",
    description: "Everything that shipped across the Cairn 2.7 line: the Responses API, the automation mini-app, note fonts, and full chat theming.",
    highlights: [
      "Responses API: Chat, the agent, one-shots, compaction, and subagents route through /v1/responses when the provider supports it, with automatic fallback to Chat Completions.",
      "Automation Mini-App: Turn a scheduled automation into a tiny app — Develop agent authors scripts in place, with env vars, keychain-only secrets, and a live run transcript.",
      "Note Fonts: Pick Sans, Serif, or Mono for note text — editor, preview, and PDF exports all follow, while UI stays on the system font.",
      "Chat Themes: Re-skin chat with five built-ins (Default, Paper, Terminal, Midnight, Aurora) plus community themes that arrive without an app update.",
    ],
  },
  {
    id: "v3.0.x",
    version: "v3.0.x",
    title: "Cairn 3.0 — Highlights",
    category: "Release highlights",
    description: "Everything that shipped across the Cairn 3.0 line: one runtime for chat, coding and automations, durable subagents, and focused graph neighbourhoods.",
    highlights: [
      "Unified Runtime: Chat, coding, automations and one-shots share one Cordis/dsh engine, with portable sessions, a calmer shell and the Instrument Overview.",
      "Durable Subagents: Delegate to background subagents you can message mid-run, stop, and browse from the session header, with background jobs to match.",
      "Graph Neighbourhoods: Focus the Knowledge Graph on one node and its 1–3 hop neighbourhood, with layout running in the background.",
    ],
  },
  {
    id: "v3.1.x",
    version: "v3.1.x",
    title: "Cairn 3.1 — Highlights",
    category: "Release highlights",
    description: "See what shipped and what's at risk, hear from agents when they need you, and connect local tools.",
    highlights: [
      "Delivery Views: Shipped This Week, At Risk, generated reviews and saved board views.",
      "Agent Notifications: System notifications and live card status when a session finishes, fails or waits for you.",
      "Quick Capture: ⌘⇧Space adds a card or note from any app.",
      "Self-Healing Automations: Retries with backoff, auto-pause after repeated failures, and a daily spend budget.",
      "Local MCP Servers: Connect stdio servers by command, or paste a Claude Desktop entry.",
      "Find in Note: ⌘F in any note, and search results that show and jump to the matching line.",
    ],
  },
  {
    id: "v3.2.0-engine",
    version: "v3.2.0",
    title: "A new agent engine",
    category: "AI",
    description:
      "Chat, coding sessions and automations now run on Cairn's own engine, with sandboxed shell commands. Your earlier sessions carry over the first time you open them.",
    highlights: [
      "Sandboxed commands: On by default on macOS and Linux. The agent's shell commands can only write inside the working folder and temp folders unless you approve otherwise.",
      "Auto permissions: A model reviews risky actions in coding sessions, and anything unclear still asks you.",
      "Memory of past work: The AI can search your earlier chats and coding sessions in this workspace.",
      "Smaller install: Dropping the old runtime removes about 230 packages.",
    ],
  },
  {
    id: "v3.2.0-look",
    version: "v3.2.0",
    title: "A calmer, more consistent Cairn",
    category: "App",
    description:
      "The sidebar, Settings and every menu and button now follow one design, so things are easier to find and behave the same everywhere.",
    highlights: [
      "Tidier sidebar: One Calendar entry with a This project / All projects switch; Knowledge Graph, Insights and Automations move up to ⌘7–⌘9 (Ctrl+7–Ctrl+9 on Windows and Linux).",
      "Searchable Settings: One list of pages with a search box; providers live on the new Models page.",
      "Plain words: Insights labels every chart, and automations read like \"Weekdays at 08:00\".",
      "Mobile Access retired: The phone-browser companion is gone; use Settings → Device sync with the Cairn mobile app.",
    ],
  },
  {
    id: "v3.2.0-today",
    version: "v3.2.0",
    title: "Today, your daily brief",
    category: "AI",
    description:
      "Each morning Cairn reads your boards, notes and connected apps and sorts what it finds into what needs you, what's prepared for you and what's moving without you. It only reads: nothing is sent until you say so.",
    highlights: [
      "Decisions, not a digest: Each item is a question with answers as buttons, with a drafted reply where Cairn can write one.",
      "Act in place: Ask Cairn about an item, rewrite a draft, or send it through a connector after you approve the exact call.",
      "Your day at a glance: Meetings and free time on one strip, with the best slot for focus marked.",
      "Look back: Open items carry over, and 30 days of briefs stay on a timeline you can step through.",
    ],
  },
  {
    id: "v3.3.0-people",
    version: "v3.3.0",
    title: "People, a place for the people you work with",
    category: "AI",
    description:
      "Cairn now knows who you work with. Each person has a page with a persona note, role and relationship, and meetings, tasks and notes link back to them.",
    highlights: [
      "Find people in your notes: Import people from your existing notes and review what Cairn found before anything is saved.",
      "1:1 prep: Cairn drafts a brief ahead of a meeting and Today nudges you when a 1:1 is due.",
      "@ a person in chat: The assistant gets what Cairn knows about them; private persona notes stay out.",
      "Org chart and Relationships: Two new canvases in Insights, and the same people on your phone.",
    ],
  },
  {
    id: "v3.3.0-teams",
    version: "v3.3.0",
    title: "Teams, and better People pictures",
    category: "People",
    description:
      "Teams have their own page: what they own, who leads them and where they sit. The assistant can read and update them, and the org chart, list, Bridges and Map got a design pass.",
    highlights: [
      "Team pages: Describe a team, set its lead and parent team, give members a role, and see who used to be on it.",
      "Guilds and projects: Someone has one team and can be in any number of guilds, projects and committees.",
      "Ask about teams: The assistant lists teams, fills them in, and merges duplicate teams or people.",
      "Org chart by team: Highlight one team, or switch to the team tree; group the list by team or place, and spin the globe.",
    ],
  },
  {
    id: "v3.3.0-codebase-map",
    version: "v3.3.0",
    title: "A map of your codebase",
    category: "Coding",
    description:
      "The Architecture tab opens on a map of your code's main parts and how they depend on each other, with health findings beside it. It's built from your imports and git history, and the coding agent adds plain descriptions as it works.",
    highlights: [
      "Parts and links: Each part sits above the parts it uses. Click one to see what uses it, what's inside and what it uses.",
      "Health: Hotspots, import cycles, very large files and files nothing imports, found without an AI.",
      "Described as you go: The coding agent writes one line for each part and file it reads, and you can edit any of them.",
      "For agents too: Coding agents and MCP clients read the map with codebase_map before they search.",
    ],
  },
  {
    id: "v3.3.6-little-fire-cave-gear",
    version: "v3.3.6",
    title: "Cave gear in A Little Fire",
    category: "Arcade",
    description:
      "From Day 1, explore a marked cavern cache for a choice of weapon or outfit with rolled stats, then compare your finds in the Hero fitting room.",
    highlights: [
      "Four weapons per class: Try the Ranger’s Reedbow, Mystic’s Rime Staff, Warden’s Hookblade, and Keeper’s Groundwire, plus deeper cave finds.",
      "Outfits by act: Earn Trailcoat on Day 3, look for Hearthplate from Day 7, and seek Rimeweave when winter sets in.",
      "Three rarities: Legendary gear can drop from Day 1, and Valhalla makes it much easier to find.",
    ],
  },
  {
    id: "v3.3.7-agent-workbench",
    version: "v3.3.7",
    title: "The coding workbench",
    category: "Coding",
    description:
      "Use Codebase to browse files and review changes in the workbench. You can see when an agent needs you from any view.",
    highlights: [
      "Chats | Agents: Switch between chats and agent sessions in the sidebar. When you continue a chat with an agent, each conversation links back to the other.",
      "Workbench tabs: Files, notes, tasks and people the agent links to open as preview tabs beside the session. The Touched tab and This session diff show what it changed.",
      "Needs you: A button in the top bar shows when an agent is waiting for an approval or an answer, on any view, and lets you allow a simple one in place.",
      "Focus and keys: Focus mode gives the conversation the room. ⌘L sends your editor selection to the agent, ⌘J folds the shell.",
    ],
  },
  {
    id: "v3.3.7-session-worktrees",
    version: "v3.3.7",
    title: "A worktree for each agent session",
    category: "Coding",
    description:
      "Switch on New worktree when you spawn an agent from a task, or turn it on for every session in Project settings. The session works on its own branch, in its own copy of the repository, so several can run at once without editing the same files.",
    highlights: [
      "Its own branch: Each session gets a cairn/… branch made from the branch you're on, in a folder outside your repository.",
      "Switch folders: The tree, editor, Diff, Git and shell follow the session you're looking at, or stay on the checkout or worktree you pick.",
      "Finish your way: Merge the branch back from the session's header, keep it for later, or discard it.",
      "Nothing lost: Removing a worktree or deleting the session commits unfinished work to its branch first.",
    ],
  },
  {
    id: "v3.3.7-quick-capture-files-itself",
    version: "v3.3.7",
    title: "Quick Capture that files itself",
    category: "AI",
    description:
      "Press ⌘⇧Space (Ctrl⇧Space on Windows and Linux), type anything, and Cairn suggests where it goes and what it becomes. You confirm or adjust before anything is saved.",
    highlights: [
      "Right project: Picked from your related notes, or the project you're in when nothing matches.",
      "Notes and cards: Information becomes a note, to-dos become cards with due dates and priority.",
      "Tags and links: Reuses your existing tags and links the related notes it found.",
      "Works offline: Without AI it suggests a plain note in the closest project.",
    ],
  },
  {
    id: "v3.3.7-voice-mode",
    version: "v3.3.7",
    title: "Talk to Cairn",
    category: "AI",
    description:
      "Turn on Voice in Settings, then talk to the chat thread and hear the answer. Listening and speaking both run on your computer, after a one-time download.",
    highlights: [
      "Your way: Just speak, hands-free, or switch to hold to talk.",
      "Interrupt: Talk over Cairn to cut in, or say stop to cancel the reply.",
      "On your computer: Your voice is written down and replies are spoken locally.",
      "You stay in charge: Deletes, connectors and the shell still need a click.",
    ],
  },
  {
    id: "v3.3.7-write-in-note",
    version: "v3.3.7",
    title: "AI that writes in your note",
    category: "AI",
    description:
      "Press ⌘J (Ctrl+J) in a note, or Write on selected text, and say what you want. The draft streams in place and nothing changes until you keep it.",
    highlights: [
      "From the cursor: Continue writing, summarize the note, or list next steps where you are.",
      "Over a selection: Rephrase, shorten, expand, fix grammar, or describe your own change.",
      "You decide: Tab keeps the draft as one undoable edit, Esc drops it, a follow-up redrafts it.",
      "Sounds like you: Uses the text around the cursor and your writing style.",
    ],
  },
  {
    id: "v3.3.10-conversation-rail",
    version: "v3.3.10",
    title: "Chat and Agent in every view",
    category: "Conversations",
    description: "Open Conversations from the top bar. Keep a chat or coding session beside your notes, board or any other view as you work.",
    highlights: [
      "Shared sidebar: Switch between Chat and Agent without losing either draft. Press ⌘⇧B or Ctrl+Shift+B to hide or restore the sidebar.",
      "Codebase: The former Agent view is now a dedicated workbench for files, Git and the terminal. Opening it leaves a closed sidebar closed.",
      "File previews: In an expanded conversation, inspect files beside the transcript and choose Open in Codebase when you want to edit.",
    ],
  },
];

module.exports = { FEATURES };
