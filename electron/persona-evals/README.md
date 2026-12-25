# Persona checks

The Persona test plan runs five personas (Maya, Priya, Sam, Dana, Leo) through
four tasks each. This folder turns the parts of those 20 tasks that a program
can judge into tests, so they rerun on every change instead of once per user
session. The rest stay with human testers, for the reasons in the table.

| File | Runs | What it checks |
| --- | --- | --- |
| `persona.test.ts` | every `npm test` | What the AI is handed: the board, overdue and due lists, blockers, MCP writes, vault import, People import. No model. If these fail, no model can pass the task. |
| `persona.live.test.ts` | `CAIRN_LIVE_TESTS=1` | The answers: a real chat turn (system prompt, tools, headless approvals) or text action against `TEST_LLM_*`, graded by `shared/persona-evals/graders.ts`. |
| `src/components/calendar/persona-overdue.test.ts` | every `npm test` | The Calendar overdue tray for Sam's board, so S4's "matches the tray" has a fixed answer. |
| `shared/persona-evals/personas-data.ts` | | The seeded personas, dated around a fixed today (Dec 10, 2026). |
| `personas.ts` | | Seeds those personas into a test database or a temp vault. |

```sh
npx vitest run electron/persona-evals shared/persona-evals src/components/calendar/persona-overdue.test.ts
CAIRN_LIVE_TESTS=1 npx vitest run electron/persona-evals/persona.live.test.ts
```

`CAIRN_PERSONA_TOOLS=compact` checks the small-context chat toolset instead of the full one, and
`CAIRN_PERSONA_CONTEXT` sets the model's context window. Add `--silent=false` to see requests, tokens
and tool calls per question. The "changes" tests let the write tools run and read the result back
from the database.

Live answers vary between runs, so a single live failure is a reason to look,
not a verdict. The graders only check what a right answer can't miss: the cards
it names exist, every overdue card is there, citations resolve to notes, and
names, numbers and dates survive a rewrite.

## All 20 tasks

**Code** = checked without a model. **Live** = checked against a model. **Manual** = a person still has to judge it.

| Task | Covered by | What is checked, or why it stays manual |
| --- | --- | --- |
| M1 "2 hours tonight, what should I work on?" | Code + Live | Code: `search_tasks` ready list on chat and MCP leaves out blocked and done cards and carries priority and due date. Live: names 1 to 3 open, unblocked cards, includes the urgent one, never a done card. Ranking quality and links stay manual. |
| M2 Cairn Agent, Plan then Execute | Manual | Needs a repo and the coding agent, which is being changed elsewhere right now. Worth scripting once that lands. |
| M3 Side bug captured once, no duplicate on re-run | Manual | Same as M2. |
| M4 Three bugs to cards over MCP | Code | MCP `create_task` puts all 3 in the right project's backlog and leaves other projects alone. The "Cairn open" path (app running beside the MCP server) stays manual. |
| P1 Vault into a new workspace, offline | Code | Every note imports; the vault diff shows only Cairn's own frontmatter keys and `.cairn*` files; bodies, original frontmatter and `.obsidian/` are unchanged. Rendering stays manual. |
| P2 Where 5 papers agree and disagree | Live | Every citation resolves to a note, whether a `[[wikilink]]` (by title) or the note-id link chat writes from search results (by id, so a renamed note still counts), and at least 2 different papers are cited. Whether claims are true to the notes stays manual. Which offline model Priya should use is still open, so the suite uses whatever `TEST_LLM_*` points to. |
| P3 Semantic map, missing links | Manual | Needs embeddings and a judgement of "useful". `isPlainWikilink` in the graders is ready for the "Obsidian still reads it" half. |
| P4 Summarize, then Change Tone, then undo | Live | Summary is under 150 words and still cites at least 3 different papers, all resolving. Undo is editor UI and stays manual. |
| S1 Four meeting notes into one Idea Flow canvas | Manual | Theme grouping is a judgement. Sam's 4 meeting notes are seeded for when this is scripted. |
| S2 Interactive PRD | Manual | "Needs only light edits" is a judgement. The question count (5 or fewer) could be a live check later. |
| S3 PRD into dated cards, list shown first | Manual | See gap 2 below: today nothing in code makes chat show the list before it creates cards. |
| S4 "What slipped?" | Code + Live | Code: overdue list on chat and MCP equals the Calendar tray, card for card (shipped and archived left out). Live: the answer names all 4 and neither left-out card. |
| D1 Today at 9 AM | Manual | Needs a connected calendar and a judgement of "sounds like her". |
| D2 1:1 prep keeps the private note out of chat | Code (existing) | Already covered by the "private persona notes" tests in `electron/mcp/tools/people.test.ts`. Brief contents stay manual. |
| D3 Import people from notes | Code | At least 9 of 10 people found at medium or high confidence, the duplicate folds to one name, topic notes aren't offered as people. "Nothing saved before review" is UI and stays manual. |
| D4 Move 2 engineers between teams | Manual | Not scripted yet. A good next candidate: seed two teams, run the turn, compare team pages. |
| L1 Writing Style "sounds like me" | Manual | A rating only Leo can give. |
| L2 Phone capture and outline with Apple Intelligence | Manual | Needs the phone, Apple Intelligence and Device Sync. |
| L3 Expand, Rephrase, Change Tone keep facts | Live | Every name, number and date in a client email survives each action. Voice stays manual. |
| L4 "Client work due this week, and what's blocked?" | Code + Live | Code: due-in-7-days list and the one blocked card, with its blocker. Live: the answer names all 4 due cards, says what's blocked, and leaves out far-off and done work. |

So 7 tasks have checks that need no model (M1, M4, P1, S4, D2, D3, L4), 3 more
are checked only with a model (P2, P4, L3), and 10 stay manual.

## Gaps these checks found

These are in agent code, which is being changed elsewhere, so they are only
recorded here.

1. **Lists stop at 10.** `search_tasks` defaults to `limit: 10`, so a board with
   more than 10 overdue or ready cards gets a short list and the answer can't
   match the Calendar tray. Marked `it.fails` in `persona.test.ts` so it turns
   red, and gets noticed, once it's fixed.
2. **No preview before chat creates cards (S3).** Under the default "safe"
   approval policy only deletes and outside tools ask, so `create_task` runs
   without showing the list first.
3. **The approval preview for `create_task` shows the description, not the
   title**, when both are set.
4. **A note in a People folder is offered as a person.** Dana's "Q1 Planning"
   note comes back as a low-confidence person because of its folder. The D3
   check allows that, but she may still see it offered for review.
