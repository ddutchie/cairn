# AI privacy controls

Status: shipped on desktop (v3.3.7). Code: `shared/agent/ai-privacy.ts`, `electron/lib/ai-consent.ts`.

## Never send to AI (`#no-ai`)

A note tagged `no-ai` (any case, `#` optional) is left out of everything a model reads.

- **Why a tag:** it lives in the note's frontmatter, syncs with the note, survives Obsidian, and needs no schema change. The note toolbar's AI-off button adds or removes it.
- **Where it's enforced:** `agentHiddenNoteIds` (shared, used by desktop and mobile) now includes no-ai notes beside private people's persona notes. Every agent tool goes through the existing scrub (`scrubAgentPrivate` / `refusesHiddenWrite`), and `guardHiddenNotes` covers the tools outside the consolidated set (Idea Flow, neighbours, semantic search, people). Paths that read notes without a tool also skip them: `[[wikilink]]` attachments in chat and the agent, text actions and Spawn tasks in the editor, Idea Flow summaries, People autofill, Quick Capture candidates, the Today brief's facts, and writing-style samples.
- **Local models too:** the person asked for no AI, not for no cloud. Local embedding indexing isn't sending, so search on this computer still finds the note.

## Ask before sending (desktop)

Mirrors `mobile/src/chat/ai-consent.ts`: the first request to a new cloud host asks once (a native dialog), Allow is remembered per host in `<userData>/ai-consent.json`, a decline isn't. Loopback, private ranges, `.local` and single-label hosts never ask.

- **Where:** every model call: `AgentHost` turns and compaction (the `consent` dep) and `runOneShot`.
- **Unattended runs:** an automation (profile `automation`) asks only while a Cairn window has focus; otherwise it fails with a message pointing to Settings → AI → Privacy, where a provider can be allowed ahead of time.
- **Existing users** are asked once for the provider they already use.

## Known gaps

- Coding sessions: `read`, `glob` and `grep` skip a no-ai note's file (judged by its frontmatter: a `tags:` name, or a Cairn `id:`/`tagIds:` matched against the database), and `bash` refuses a command that names one. A shell can still reach a file in ways the command line doesn't show (a glob like `cat *.md`, a variable, a script, the terminal tool), so the shell check is best effort.
- Commit and PR descriptions: the diff sent to the model has each no-ai note's changes replaced by one line, judged by the frontmatter the diff shows and by the file in the repository.
- Text sent before a note was marked stays in earlier sessions and their summaries. The toolbar button and Settings → AI → Privacy say the mark applies from now on.
- The MCP server can't know an external agent's provider, so it only scrubs no-ai notes from its output.
- Marking a whole folder as never-send is a possible follow-up.
