# Chat drawer and Agent view — separating chat from coding

> 2026-12-10 · Status: **draft for review** (research only; nothing below is built except step 0)
> Builds on `unified-agent-session.md` (fork, not a merged session type). Does not change the engine.

## Problem

Chat and coding sessions share one surface. `SessionPane`, mounted once in the drawer
(`UnifiedChatPanel`), hosts the chat panel, every coding session (each kept mounted so a running turn
survives), the pty terminals, the session dropdown and the "new chat or agent session" menu. One
field, `activeSessionId`, holds `"chat" | "agent" | <coding id> | <pty id>`, so the *surface* and the
*session* are the same selector.

Visible effects:

- Opening the Agent view forced the drawer open, because the coding conversation only exists there.
  (Step 0 below stops this for projects with no codebase.)
- It is not obvious whether you are talking to chat or to the coding agent.
- Two ways to show the same session (drawer, center) and a header that serves both kinds.

## The constraint: the agent has to stay put when you open a note or task

The coding agent edits notes and tasks as well as code. Today a link in its output goes through
`useOpenCairnRef` (`components/shared/cairn-ref-chip.tsx`):

| Session shown | Click on a note or task chip |
|---|---|
| Drawer | `revealNote` / `revealCard` → `setView("notes" \| "board")`. The main area leaves the Agent view, but the drawer stays on the right, so **the agent travels with you**. |
| Center | Sets `activePreviewItem`; `PreviewPane` opens beside the session. Nothing navigates. |

If the coding agent simply moves into the Agent view, every chip click would navigate away from it.
That is the failure this plan must prevent. Principle: **a click from the coding agent never leaves
the coding agent.**

## Decision

1. **Chat = the drawer.** Only chat sessions. Never opened automatically. Chips from chat behave as
   today (navigate; the drawer follows).
2. **Coding = the Agent view.** The coding conversation is a pane inside the Agent view, next to
   the file tree and editor. The drawer no longer renders coding sessions.
3. **Peek in place.** A note, task, person, file or diff opened from the coding agent opens inside
   the Agent view (reusing `PreviewPane`), with an explicit "Open in Notes / Board" to leave.
4. **"Touched by the agent" tab** in the Agent view: the notes and tasks the session changed, built
   on the open buttons tool cards already have (`CairnRefOpenButton`).
5. **Running-session pin** on other views while a coding turn is live, returning to the Agent view
   on click. Extends the idea in `layout/shells/RunningChatPins.tsx` (which pins chat threads only
   today).
6. **Fork stays as the bridge.** Chat → coding via the existing fork; coding → chat stays refused.

Rejected: keeping one shared drawer with a mode switch (leaves the confusion), and a second
view-independent coding dock (competes with the chat drawer).

## Constraints from the code

- **Single mount.** `AgentView` documents that mounting a `SessionPane`/`ChatPanel` in two places
  double-subscribes `useChatStream` and duplicates assistant messages. Exactly one owner for each
  kind of pane at any time.
- **Keep-alive.** `AgentView` stays mounted and is CSS-hidden when inactive (`page.tsx`), so xterm and
  running turns survive navigation. Hosting the coding pane there keeps that property for free.
- **Per-session panes.** Each coding session keeps its own `AgentChatPane` once shown (#346); the
  host must preserve this.
- **Prompt cache.** No change to tools or prompts; this is presentation and routing only.
- **Blast radius.** About 24 non-test files read `activeSessionId`, `setActiveSession`, `openSession`,
  `sessionPresentation`, `chatOpen` or `toggleChat`.

## Focus mode (the full-screen conversation stays)

Today "Expand to central view" gives a full-width conversation with `PreviewPane` on the right for
files, diffs, notes and tasks. That way of working is kept for coding sessions, inside the Agent view:

- A **Focus** toggle in the agent pane's header. Focus hides the file tree and the shell, puts the
  conversation full width with a readable column (about 720 px), and turns the workbench tabs
  (Editor, Diff, Git, Architecture, Touched by agent, peek tabs) into a panel on the right.
- It is the same tab set and the same peek rules, laid out differently, so links behave the same
  in both layouts: a file opens in Editor, a change in Diff, a note or task in a peek tab.
- Focus is remembered per window, like the file tree width.
- The chat drawer keeps its own centred view (`activeView === "chat"`) with `PreviewPane`; nothing
  changes for chat.
- Phase 3 builds the tabs host-agnostic so both layouts use one component; the Focus toggle lands
  in phase 4.

## Sidebar: Conversations with a Chats | Coding toggle

The sidebar's Conversations section (`DockSidebar`, `SessionBrowser variant="project"`) lists chat
threads, coding sessions and external agent sessions together. It gets a two-way toggle:

- **Chats | Coding**, built on `ui/segmented-control.tsx`. Coding covers Cairn coding sessions and
  external CLI agents (pty), each with its kind badge.
- **Routing by kind:** a chat opens in the drawer and leaves the current view alone; a coding row
  opens the Agent view on that session (`openCodingSession`).
- **Nothing hides silently:** the segment you are not on shows a dot when one of its sessions is
  running (green) or needs you (amber), so an approval is never behind the toggle.
- **Choice is remembered** per window (like the existing topic grouping), not switched by the
  current view; switching the list when you change view would move rows under the pointer.
- **Grouping:** chats keep topic grouping (`useTopicGroups`). Coding groups as Needs you, Running,
  Recent, and shows the linked task when a session has one.
- **Search** covers the active segment, with a "2 matches in Coding" link to the other.
- **No codebase:** the toggle is hidden and the list is chats only, unless the project still has old
  coding sessions.
- The dropdown in the Agent pane header lists coding sessions only; the drawer's lists chats only.
- Lands with phase 2, where routing by kind is built.

## Phases

0. **Done.** The Agent view no longer opens the drawer on a project without a codebase
   (`src/app/page.tsx`, `AgentView.tsx`).
1. **Extract a coding host.** Move the coding-session mounting, session switcher and "new agent
   session" out of `SessionPane` into a component rendered in `AgentView`'s right column (resizable,
   same width store as the drawer). `SessionPane` becomes chat-only. Remove the Agent-view
   auto-open effect in `page.tsx`.
2. **Split the state.** Coding uses only `activeCodingSessionId`; `activeSessionId` becomes
   chat-only (drop `"agent"` and coding ids from it). `openSession` and `SessionBrowser` route by
   kind: coding → `setView("agent")` + select; chat → drawer. Card agent badges go through the same
   path.
3. **Peek in place.** Make `PreviewPane` host-agnostic (props, not `isCenterMode`), render it as a tab
   or split inside `AgentView`, and give `useOpenCairnRef` a surface argument: agent → peek, chat
   drawer → navigate, center → existing preview.
4. **Pin and cleanup.** Running coding-session pin on other views. Revisit `reconcileNarrowChat`
   and `chatAutoExpanded`, which assume the drawer can hold either kind. Replace "expand coding
   session to center" with the Agent view's Focus toggle (see Focus mode).
5. **Tests.** Update `SessionPane.component.test.tsx` and the `ui` slice tests; add tests for
   routing by kind and for chip clicks from each surface. No IPC changes, so the mock-parity
   test is unaffected.

Each phase should land on its own and leave the app working.

## Decisions on the open questions (2026-12-10)

- **Terminals** leave the drawer, which holds chat only. Revised after review (see below): the
  external agent sessions join the Agent view's session tabs, and the bottom panel stays a plain shell.
- **No-codebase projects** keep the Agent view and its sidebar entry, with the existing empty state
  and a "Choose folder" action. Navigation does not appear or disappear per project.
- **Peek style** is a tab in the editor area, beside editor, diff, git and architecture, so the agent
  pane keeps its width. One preview tab at a time, replaced by the next click.
- **Naming** stays: "Chat" for the drawer, "Agent" for the view. Clarity comes from the split itself
  and a kind badge on each session in the session list.
- **Pop-out window** stays as is, for both kinds. Phase 1 only needs to check that pop-in returns to
  the right surface per kind.

## Review findings (2026-12-10, second pass)

### Correction: the drawer's "terminals" are external coding agents

The pty tabs in the drawer are not plain shells. They are CLI coding agents (the `coding-agents`
slice) started from `SpawnAgentModal` via `agentClient.spawn`, which already calls `setView("agent")`.
`AgentBottomTerminal` is a different thing: one plain login shell in the code folder, outside
`TerminalManager`. So the terminals decision is revised:

- **External agent sessions (pty) join the Agent view's session tabs**, next to Cairn coding sessions,
  rendered with `SessionMount`. They are agents, so they sit where agents sit.
- **The bottom panel stays the user's own shell.** Unchanged.
- The earlier open question about terminals started from chat is moot: the chat toolset has no
  `bash` or terminal tools (see "Agent tools & surfaces" in `AGENTS.md`), so chat never owns one.

### Gaps the phases must cover

1. **Selection is global, the view is per project.** `activeCodingSessionId` is not reset or scoped
   when the project changes, and the drawer today can show project A's coding session while project B
   is active. In the Agent view that becomes a visible mismatch (B's file tree, A's agent). Make the
   selection per project (`projectId → sessionId`) and show only the active project's sessions.
2. **Cross-project opens are order-sensitive.** `setActiveProject` forces `activeView: "overview"`, so
   opening a coding session from another project must switch project *then* `setView("agent")`.
   Put this in one store action (`openCodingSession(projectId, sessionId)`) instead of every caller.
3. **Every caller that opens a coding session**, to route through that action:
   `SessionBrowser` (dropdown, sidebar `project` variant, Overview `preview` variant, which today
   sends coding sessions to the centred "chat" view), `useSessionNavigation`, `useAgentSessionActions`
   (new and resume), `SpawnAgentModal`, `card-agent-badge`, `notification-center`, the startup
   restore in `page.tsx`, and the Agent-view effect in `page.tsx`.
   `card-agent-badge` and `notification-center` already call `openSession(id, "coding")` without
   opening the drawer or switching project, so today they can select a session nobody can see. The
   new action fixes both.
4. **File and diff links, not only notes and tasks.** `ConversationToolCall`'s "Open file" and "View
   diff" set a context panel and force the centred presentation. In the Agent view they should open
   in the existing editor and diff tabs (`CairnEvents.openFileAtLine`, `DiffViewer`) instead.
5. **Pop-out state is one flag.** `chatPoppedOut` is a single boolean shared by both kinds, and the
   pop-in listener lives in `SessionPane`. Track the popped-out session id instead, have each host
   listen, and route `chat:poppedIn` by the session's kind (the payload already carries `sessionId`).
6. **Width.** With the chat drawer open over the Agent view there are five columns (sidebar, tree,
   editor, agent pane, drawer). Define the narrow behaviour: collapse the file tree first, then let
   the agent pane take the editor's place, and replace `reconcileNarrowChat`'s assumption that the
   drawer may hold a coding session.
7. **Keyboard.** `⌘/` stays the chat toggle. Add a shortcut that focuses the agent composer in the
   Agent view (proposal: `⌘L`, if free). `⌘⇧F` is already left to the editor in the Agent view.
8. **Running-session pin should also show "needs you".** A coding turn waiting on an approval or a
   question matters more than one that is merely running. Read both from the session state, not
   only `useSessionRunningIds`.
9. **Automation-dev sessions** keep their own modal (`automation-dev-modal.tsx` mounts
   `AgentChatPane`); the coding host must keep excluding `role === "automation-dev"`, as
   `SessionPane` does now.
10. **Tutorial.** The `agent-view` and `chat-toggle` steps in `AppTutorial` need new copy, and the
    final step's auto-open of the drawer should stay chat-only.
11. **Release work.** A changelog entry per phase that users can see, a What's New card
    (`scripts/features.config.js`) when phase 3 lands, and a marketing-site pass: the Agent and Chat
    pages and the Agent view screenshots (`npm run screenshots`). `docs/design-language.md` should
    gain a line on peek tabs.

### Phase changes

- Phase 1 also adds the per-project selection and `openCodingSession` (gaps 1–3), since the host
  cannot render the right session without them.
- Phase 3 also covers file and diff links (gap 4).
- Phase 4 also covers pop-out (gap 5), width (gap 6), the shortcut (gap 7), the pin state (gap 8)
  and the tutorial (gap 10).

## Answered after review

- **Composer shortcut: `⌘J`, not `⌘L`.** No app shortcut uses `⌘L`, but the Agent view's editor
  (`FileEditorInner`) loads CodeMirror's `defaultKeymap`, where `Mod-l` selects the line, so `⌘L`
  would do two things depending on focus. `⌘J` is unused in the app (only the arcade games read
  letter keys) and, as far as checked, not in CodeMirror's default keymap. Confirm it against
  `@codemirror/commands` once `node_modules` is installed.
- **Overview's recent sessions:** route by kind, like everywhere else. Chat sessions keep opening in
  the centred chat view; coding sessions open the Agent view. The "New agent" button there
  (`handleNewAgentSession("center", …)`) opens a new session in the Agent view instead of the centre.

## Prototype

Clickable mock in the app's dark theme: https://claude.ai/artifact/8npgopfEoKfMwubngt7hWf
(sidebar Chats | Coding toggle, Focus mode, peek tabs, Diff tab, chat-only drawer, file tree collapsing when chat opens, the running-session pin on
Board, an external CLI agent as a session tab).
