# Chat drawer and Agent view — separating chat from coding

> 2026-12-10 · Status: **in progress** (phases 0–4 built; 5 in progress: What's New card done)
> Builds on `unified-agent-session.md` (fork, not a merged session type). No engine changes.
> v2 folds in four reviews (project manager, developer, architecture against the code,
> accessibility and edge cases) and a check of CodeMirror's keymap.
> Prototype: https://claude.ai/artifact/8npgopfEoKfMwubngt7hWf

## Problem

Chat and coding sessions share one surface. `SessionPane`, mounted once in the drawer
(`UnifiedChatPanel`), hosts the chat panel, every coding session, the external CLI agents (pty) and
the session menus. One field, `activeSessionId`, holds `"chat" | "agent" | <coding id> | <pty id>`, so
the *surface* and the *session* are the same selector.

- Opening the Agent view forced the drawer open (step 0 fixed this for projects with no codebase).
- It is not obvious whether you are talking to chat or to the coding agent.
- Several callers select a coding session without showing it (card badge, notification centre).

## Principles

1. **A click from the coding agent never leaves the coding agent.** Notes, tasks, files and diffs it
   links to open beside it.
2. **Nothing the agent is doing is lost or hidden.** Output keeps arriving whether or not its pane is
   on screen; a session that needs you is visible from every view.
3. **Each surface does one thing.** The drawer is chat. The Agent view is coding sessions and
   external agents.
4. **Name things by what they can do.** Chat: notes, tasks, people. Agent: the same, plus the code
   folder, files and commands.

## Design

### Chat drawer
- Chat sessions only. Never opens by itself. Its centred view (`activeView === "chat"`) with
  `PreviewPane` stays as it is.
- Chips in chat navigate (the drawer follows), as today, but every chip shows what it will do:
  a preview icon with "Preview here" in the agent, ↗ with "Open in Board/Notes" in chat.

### Agent view
- Left to right: file tree, workbench, agent pane. Bottom: the user's shell (now collapsible).
- **Agent pane**: session tabs for Cairn coding sessions and external CLI agents (pty, rendered with
  `SessionMount`), each with a kind badge. Own width key (not `--chat-panel-width`, which also sets
  the main column's margin).
- **One tab strip.** Files, diffs, notes, tasks and people are all tabs in the workbench, using the
  preview-tab rule from VS Code: a single-click opens an italic preview tab that the next preview
  replaces; editing, double-clicking or "Keep open" makes it permanent. Built on `ui/tabs.tsx`.
- **Touched by agent** tab: what the session changed in notes and tasks (and files), with the
  change itself (field before/after where the session log has it) and "Open".
- **Diff scoped to the session**: the Diff tab defaults to files this session touched, with "All
  changes" as a toggle. Parallel sessions share one working tree today, so an unscoped diff mixes
  them.
- **Focus mode**: hides tree and shell, puts the conversation in a readable column (about 52 rem, so
  it scales with font size) and moves the tab strip to a panel on the right. Same tabs and link rules
  in both layouts. Remembered per window. Replaces "Expand to central view" for coding sessions.
- **Opening chat over the Agent view**: the drawer overlays the workbench instead of adding a fifth
  column. The agent pane keeps its width.
- **No codebase**: the view and its sidebar entry stay; the empty state says what the Agent can do
  and offers "Choose folder". Old coding sessions still open, read-only, with the reason shown.
  A missing folder shows "Folder not found — choose again" and keeps the conversation readable.
- **Sessions with no code changes yet** open on the Touched tab, not an empty editor.

### Sidebar: Conversations with a Chats | Agent toggle
- `ui/segmented-control.tsx` (a `role="group"` of `aria-pressed` buttons, the right pattern for a
  list filter). Extend its options with an accessible label so a segment reads "Agent, 1 needs
  you"; status uses `StatusDot` plus words, never colour alone.
- Chat rows open the drawer and keep the view; coding rows open the Agent view on that session.
- Choice remembered per window, not switched by view.
- **Search covers both kinds** by default, grouped by kind with badges. People remember a topic, not
  which kind of session it was.
- Chats keep topic grouping. Coding groups Needs you, Running, Recent (capped at about 10, "Show all"
  opens the full list), showing the linked task where there is one.
- Forked sessions link both ways: "Continued in Agent" on the chat, "Started from chat" on the
  coding session.
- Hidden toggle on projects with no codebase and no coding sessions.

### "Needs you", from anywhere
- A **top-rail indicator** next to the Chat button whenever any coding session needs an approval or
  an answer, on every view and whatever the sidebar's state. It names the project and the ask
  ("Allow: update 6 tasks?"). A popover answers simple approvals in place, or "Open session".
- An **OS notification** when the window is not focused.
- A polite **live region** announces it ("Session routing needs your approval").
- The sidebar pin and the toggle's dot repeat it; they are not the only signal.
- **External CLI agents can't report this**: their prompts live inside the terminal UI. They show
  running/exited only. A later option is Claude Code's notification hooks or the terminal bell.

### Returning
- Jumping to the Agent view from another view (badge, pin, notification) shows "Back to Board"
  (whatever the previous view was) in the agent pane header.

### Keyboard
- **Global handler fixed (phase 0.5, done).** It treated Ctrl as ⌘ on macOS and ignored
  `defaultPrevented`, so ⌘/ in the editor both commented the line (CodeMirror's `Mod-/`) and toggled
  chat, and Ctrl+K in a macOS text field opened Search instead of deleting to the end of the line.
  Now `lib/global-shortcuts.ts`: ⌘ on macOS, Ctrl elsewhere, never both; handled and composing
  keys are skipped. Terminals were never affected: xterm cancels and stops the keys it uses.
- **⌘L focuses the agent composer** in the Agent view and adds the editor selection as context
  (Cursor's convention). Verified free: CodeMirror 6.11.2's `selectLine` is Ctrl-L on macOS and
  Alt-L elsewhere, and the app binds nothing to it.
- **⌘J toggles the bottom shell** (VS Code's convention).
- **Ctrl+Tab / ⌘⇧[ ⌘⇧]** move between agent sessions; Esc in the composer returns to the editor.
- ⌘/ stays the chat toggle (outside the editor).

### Focus management
- Sidebar coding row → Agent view, focus the composer. Chat row → focus the chat composer.
- Chip → preview tab opens without moving focus from the conversation, and is announced. Closing
  a tab returns focus to its chip, or the composer if the chip is gone.
- Focus toggle keeps focus on itself (`IconButton pressed`); if focus was in the hidden tree, it moves
  to the composer.
- The preview tab's close button sits outside `role="tab"` (the `SessionRow` pattern).

### Small windows and large text
The main window's minimum width is 900 px (`main-window.ts`). On the Agent view, in this order as
width runs out: the file tree collapses; the chat drawer overlays (modal, focus trapped, Esc closes);
the workbench becomes a tab beside the conversation. Never navigate away from the Agent view, which
`reconcileNarrowChat` does today. Below 768 px show one pane at a time. At font scale 1.4 the tab
strip scrolls and the toggle's labels shorten; two-line rows truncate with the full text on hover.

## Architecture

### 1. Session output must not depend on a mounted pane (the root fix)
`AgentChatPane` folds `session:*` events into the store only while it is mounted
(`useSessionConversation` adapter, `AgentChatPane.tsx` ~165). Output that arrives while it is
unmounted is lost; on remount the running state comes back but the transcript stays cut short
(`handleResumeSession` skips loaded sessions). `SessionPane` already unmounts every coding pane when
the active project has no codebase (`hasCodeDirectory && mountedSessions.map`), so this is a bug
today, and the plan would add more ways to hit it (moving panes, per-project views).

Fix: a **store-level session subscriber**, one per live coding session, that folds events, usage,
tool calls, pending approvals and questions into the store regardless of UI. Panes become views over
the store. This also gives the "needs you" indicator its data for sessions never shown, and removes
the risk of doubled text when two panes exist during the move.

Chat has the mirror problem: `useChatStream` accepts unscoped events and the drawer's `ChatPanel`
saves every chat turn, so unmounting it (e.g. the pop-out placeholder) loses replies from other
threads. Same fix, same phase.

### 2. One way to open a coding session
`openCodingSession(workspaceId, projectId, sessionId)` in the store (not a hook):
- switch workspace and project if needed (`setActiveProject` forces the Overview, so order matters),
  then `setView("agent")`;
- load the session if it is not loaded (resume moves out of `useAgentSessionActions` into a store
  module, with a store-level request token replacing the hook's `requestRef`);
- look up or fetch the summary by project (`codingSessionHistory` is overwritten per project by
  `fetchCodingSessionHistory`, which races the all-projects fetch);
- record "came from" for the Back link.

Selection becomes `activeCodingByProject: Record<projectId, sessionId>`, persisted, seeded by the
startup restore, and updated by `removeTerminalSession` and `deleteCodingSessionFromHistory`
(deleting the open session falls back to the most recent one or the empty state).

Callers to route through it: `SessionBrowser` (dropdown, sidebar, Overview preview, and its
`codingSurfaceActive` check), `useSessionNavigation`, `useAgentSessionActions`, `useForkSession`
(`forkToCoding`), `SpawnAgentModal`, `card-agent-badge`, `notification-center`, the startup restore
and Agent-view effect in `page.tsx`, `project-overview/index.tsx` (Recent sessions and New agent),
and the office skin's `onAgent` (pass the session id).

### 3. Link routing by surface
One `openRef(ref, surface)` used by `useOpenCairnRef`, `MarkdownContent` (`cairn://note|task`
links, which decide by `activeView === "chat"` today), `ConversationToolCall` ("Open file" / "View
diff", which force the centred presentation today) and the PRD button in `AgentChatPane`.
Agent surface → preview tab; chat drawer → navigate; chat centred → `PreviewPane`.

### 4. Pop-out
Main keeps one pop-out window. A second pop-out replaces the shown session without sending
`chat:poppedIn` for the one it replaced; `chat:poppedOutClosed` has no `sessionId`; pop-in reports
the handed-off id, not the session on screen. Changes: main sends `poppedIn{old}` on replace, adds
`sessionId` to `poppedOutClosed`, and pop-in reports the current selection. The renderer stores
`poppedOutSessionId` instead of the `chatPoppedOut` boolean. One pop-out at a time stays the rule.
Chip clicks inside a popped-out coding session open a preview in the pop-out. IPC mocks
(`tests/fixtures/ipc-mock.ts`, `screenshot-fixture.ts`) gain the new payloads.

### 5. Unchanged on purpose
Tools, prompts and the prompt cache; the fork rules; automation-dev sessions (own modal, excluded
from the host); the mobile app (no coding sessions).

## Phases

Each phase lands alone and leaves the app working.

0. **Done.** Agent view no longer opens the drawer on a project without a codebase.
0.5 **Done.** Keyboard handler fix (macOS `metaKey` only, `defaultPrevented`, composition).
   Fixes ⌘/ in the editor and Ctrl text keys on macOS; no layout change.
1a. **Done.** Coding: one app-level subscriber (`components/agent/coding-session-sync.ts`)
    writes coding output, approvals, subagents, todos, jobs, mode and compaction to the store;
    busy, retry and compaction state moved to `codingLive` in the store. `AgentChatPane` writes
    nothing for events. Fixes lost output on project switch, pop-out and closing the Develop modal.
    Chat: the drawer's `ChatPanel` stays mounted (hidden, inert) behind the pop-out placeholder,
    the thread the pop-out showed is reloaded from the session log on pop-in or close, and
    `useChatStream` no longer accepts unscoped events (the engine scopes all of them).
    Left as is: a prompt queued while its pane is unmounted waits for the pane.
1b. **Done.** `openCodingSession` and `restoreCodingForProject` in `src/store/coding-sessions.ts`;
    `activeCodingByProject` (persisted) in the terminal-sessions slice. Routed: session browser
    (via `useSessionNavigation`), new session, resume, fork, `SpawnAgentModal`, card badge,
    notification centre, startup restore (now the `activeProjectId` effect in `page.tsx`).
    The summary lookup reads `listSessions` without overwriting `codingSessionHistory`.
    Automation Develop sessions are never restored as a project's session. Deleting the open
    session still shows the empty state; picking the next one is left for 1c. No `setView("agent")`
    and no Back link yet: both need the host in the Agent view (1c, 2).
1c. **Done.** `AgentSessionHost` is the Agent view's right column (own width key
    `agent-pane-width`): the project's coding session and external agents' terminal tabs, its own
    session menu (coding only), "New agent session" and "External agent…". It shows in the
    no-codebase branch too when the project has a loaded session. The drawer (`SessionPane`) is chat
    only; its session menu lists chats. `openCodingSession` goes to the Agent view and never uses the
    centred presentation. "Open file" / "View diff" on a coding tool call open the editor or the Diff
    tab scrolled to that file (`ConversationSurfaceContext`, `showInAgentWorkbench`). The Agent-view
    auto-open is gone. `poppedOutSessionId` decides which surface shows the pop-out placeholder.
    Left for later phases: `activeSessionId` still held "chat" / coding / pty ids (done in 2), note and
    task chips still navigate (phase 3), narrow windows and focus mode (phase 4).
2. **Done.** `activeSessionId` is gone: chat selection is `activeChatThreadId`, the Agent view's tab
    is `activeAgentTab` (null = the coding session, else an external agent's terminal id). The
    sidebar's Conversations list has the Chats | Agent switch (per window, `sessionStorage`), hidden
    on projects with no code folder and no agent sessions; Agent groups Running, then Recent (10,
    "Show all"); a search covers both kinds, grouped. Topic grouping is chats only. Forks record
    `forked_from` (migration v72), shown as "Continued in Agent" on the chat and "Started from chat"
    / "Forked from" on the agent session. `jumpToAgentView` records `agentReturnView` for the
    "Back to <view>" link; any other navigation clears it. Left for phase 4: "Needs you" as a
    group and the toggle's status (with the indicator), the linked task on agent rows.
3. **One tab strip with preview tabs**, link routing by surface (Architecture 3), Touched tab,
   session-scoped Diff.
   3a **done**: `workbenchTabs` (`lib/workbench-tabs.ts`) replaces `openEditorFiles`; the Editor tab
   strip holds files, notes, tasks and people, with preview tabs (single click; kept on
   double-click, "Keep open", editing or typing in it). `openRef(target, surface)`
   (`store/open-ref.ts`) routes chips, `cairn://` links and the PRD button; chips show the hint.
   Diff, Git and Architecture stay mode tabs above the strip rather than tabs in it. The pop-out
   renders conversations as chat, so its links navigate as before.
   3b **done**: the Touched tab (`SessionTouched`, `lib/conversation/session-touched.ts`) lists the
   files the session wrote (`write`/`edit`, subagents included; shell commands can't be named) and
   the notes and tasks it changed, with the action labels from the chips. The Diff tab has "This
   session" / "All changes" (`DiffViewer` `sessionPaths`) and switches to All when asked to show
   a file outside the session. Not done: before/after values for task fields (the log keeps the
   new values only), and opening a session with no changes on Touched.
4. **Needs-you indicator, OS notification and live region**; Focus mode; drawer overlay and narrow
   rules; ⌘L, ⌘J, session switching; pop-out (Architecture 4); tutorial copy.
   4a **done**: `lib/conversation/needs-you.ts` reads pending approvals and running
   `ask_questions` calls from the store's transcripts. `NeedsYouIndicator` in the top rail
   (popover with Allow once / Deny for simple approvals, "Open session" otherwise), a polite
   live region and an OS notification (renderer `Notification`, only when the window is in the
   background). The sidebar's Agent list has a Needs you group and the switch a dot plus an
   accessible label.
   4b **done**: ⌘L (`editor-registry.ts` reads the CodeMirror selection; the shown pane appends it
   to the draft and focuses), Esc in an empty composer back to the editor, ⌘J and a workbench-bar
   button fold the shell (`agentShellCollapsed`, remembered; hidden, not unmounted), ⌘⇧[ / ⌘⇧]
   cycle the session tabs (`cycleAgentTab`; Ctrl+Tab left out, it is not a shortcut chord on
   macOS here). Focus mode (`agentFocusMode`, per window): tree and shell hidden, the session in a
   52 rem column, the workbench a panel on the right; if focus was in the hidden part it moves to
   the composer. Listed in Settings → Shortcuts.
   4c **done**: on the Agent view the chat drawer floats over the workbench, left of the agent
   pane (AgentView publishes `--agent-pane-w`; the main column keeps no margin), with modal
   elevation; Esc inside it closes it. `reconcileNarrowChat` never leaves the Agent view. Below a
   960px view the tree folds away ("Show files" brings it back); below 768px the agent pane and
   the workbench take turns ("Agent | Workbench"; ⌘L shows the agent, opening something shows
   the workbench). Pop-out: main tracks the handed-off session, sends `poppedIn{old, replaced}`
   on replace and `poppedOutClosed{sessionId}`; the pop-out reports the session on screen at
   pop-in and the main window shows it (`handlePoppedIn` / `handlePoppedOutClosed` in
   `session-popout.ts`). The agent pane takes the pixel skin with the drawer. Tutorial copy
   updated. Not done: a focus trap in the floating drawer (it is marked, not inert).
4d **done** (after 3.3.9): one right sidebar. The chat no longer floats beside the agent pane:
   in Codebase the drawer lies exactly over the agent column (`--agent-pane-w` is the
   column's own width; the column's divider resizes both) and the column underneath is inert.
   `AgentSidebarSwitch` ("Agent | Chat", plus Hide) heads both the session host and the chat
   header there; the Chat side is simply `chatOpen`, so ⌘/ and chat rows land on it, and
   `showAgentSide()` (⌘L, `openCodingSession`) brings the agent back. `agentSidebarHidden`
   (remembered) hides the column and closes a chat over it; ⌘⇧B or the workbench bar's Show
   sidebar button (with a running / needs-you dot) brings it back. Focus mode stays the agent's
   full screen and leaves when the chat opens; Expand stays the chat's (centred view). In a
   compact view Hide shows the workbench. The floating drawer's Esc-to-close is gone: it is a
   side of the sidebar now, not a modal.
5. **Release**: changelog per user-facing phase, What's New card with phase 3, marketing site pages
   and screenshots, a line on preview tabs in `docs/design-language.md`.

## Tests

- Break and move: `SessionPane.component.test.tsx` (to a host test), `terminal-sessions.test.ts`
  (done in phase 2), `ui.test.ts` (`reconcileNarrowChat`),
  `useAgentSessionActions.component.test.tsx`, e2e `screenshots.spec.ts` and `design-audit.spec.ts`.
- Add: output keeps arriving with no pane mounted and across a project switch (including to a
  project with no codebase); `openCodingSession` across workspaces and projects, ordering and
  races, unloaded sessions; link routing from each surface; pop-out replace and close with
  `sessionId`; deleting the open session; IPC mock parity for the new payloads; keyboard handler
  cases (done: `lib/global-shortcuts.test.ts`).

## Follow-ups, not in this plan

- ~~**A git worktree per agent session**~~ **done (3.3.7)** for Cairn's own sessions: the project
  setting `sessionWorktrees`; `electron/lib/session-worktree.ts` makes `cairn/<title>-<id>`
  branches in folders under the app's data (`<userData>/worktrees/<repo>-<hash>/<id>`) and
  merges, keeps or discards them; `session_worktrees` (v73, main-written) makes those folders
  count as code directories (`allowedCodeRoots`). The Agent view's tree, Diff, Git and new shells
  follow the shown session's worktree; `SessionWorktreeBar` shows the branch and the actions.
  The spawn dialog's "New worktree" switch overrides the project setting for one session.
  Folder switching (3.3.7): `WorkbenchFolderSwitch` follows the shown session or pins a folder
  (`workbenchFollowFolder` / `workbenchPinnedFolder` in the terminal-sessions slice); file tabs and
  bottom shells belong to their folder (`lib/workbench-tabs.ts` `folderOfPath`/`switchFolder`,
  `shellVisibleIn`); session rows show branch and counts (`lib/worktree-status.ts`); Architecture
  keeps indexing the checkout and says so, and the editor's symbol panel maps worktree files to
  their checkout copy.
  Still open: worktrees for CLI agents spawned in terminal tabs, a per-project setup command
  (install dependencies in a new worktree), and copying ignored files such as `.env`.
- **Keep/undo per change and "rewind to before this turn"**, starting with per-file and per-hunk
  revert from the session-scoped Diff.
- **Reload on change for open editor files** (a "changed on disk" bar for unsaved buffers).
- **Marks on Board cards and notes the agent changed recently**, linking to the session.
- **One window per project**, which the per-project selection is a step towards.
- **"Needs you" for CLI agents** through their own hooks.

## Decided (2026-12-10)

- **Pixel skin:** when the office skin is on (`officeOpen`), the coding pane takes it too, the same
  way the drawer does today (`data-pixel="office"` on its container), so both surfaces match.
- **Navigation (2026-12-18)** The view is now Codebase. Its Chats | Agents history and
  Agent | Chat panel use the same selection. Other views retain the per-window history filter.
  In compact windows, Conversations | Workbench and ⌘⇧B use the same visibility setting.
