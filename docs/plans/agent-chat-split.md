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
   and `chatAutoExpanded`, which assume the drawer can hold either kind. Retire "expand coding
   session to center" in favour of a focus mode in the Agent view that hides the editor.
5. **Tests.** Update `SessionPane.component.test.tsx` and the `ui` slice tests; add tests for
   routing by kind and for chip clicks from each surface. No IPC changes, so the mock-parity
   test is unaffected.

Each phase should land on its own and leave the app working.

## Decisions on the open questions (2026-12-10)

- **Terminals** move to the Agent view's bottom panel (`AgentBottomTerminal`), next to the code they
  act on. The drawer holds chat only.
- **No-codebase projects** keep the Agent view and its sidebar entry, with the existing empty state
  and a "Choose folder" action. Navigation does not appear or disappear per project.
- **Peek style** is a tab in the editor area, beside editor, diff, git and architecture, so the agent
  pane keeps its width. One preview tab at a time, replaced by the next click.
- **Naming** stays: "Chat" for the drawer, "Agent" for the view. Clarity comes from the split itself
  and a kind badge on each session in the session list.
- **Pop-out window** stays as is, for both kinds. Phase 1 only needs to check that pop-in returns to
  the right surface per kind.

## Still open

- Whether model-run terminals started from a chat turn need to stay visible from chat (the drawer
  would then link to the Agent view's terminal instead of showing it).
