import { parseWikilinks, resolveWikilinkRef } from "./wikilink-parser";
import type { Note, TaskCard, BoardColumn } from "@/types";
import { agentClient } from "./ipc/agent";
import { hasElectron } from "./ipc/client";
import { isNoAiTagName, isNoteAiExcluded, markdownIsNoAi, NO_AI_TAG } from "../../shared/agent/ai-privacy";

/**
 * Parses raw prompt text for wikilinks [[Title]] and backticked paths `path`.
 * Resolves notes and task cards from memory (Zustand store), and files
 * asynchronously via Electron PTY fs APIs.
 *
 * Appends all resolved entities to the end of the prompt under a structured
 * === Attached Context === section.
 */
export async function resolvePromptContext(
  prompt: string,
  notes: Note[],
  cards: TaskCard[],
  columns: BoardColumn[],
  cwd: string | null,
  /** Loads a note body that isn't in memory yet (Electron loads bodies lazily). */
  loadNoteBody?: (noteId: string) => Promise<string | undefined>,
  /** The workspace's tags, to spot notes tagged no-ai ("never send to AI"). */
  tags: ReadonlyArray<{ id: string; name: string }> = [],
): Promise<string> {
  const tagName = new Map(tags.map((t) => [t.id, t.name]));
  // Cairn writes a note's tag ids, not names, into its file, so a file is judged by these too.
  const noAiIndex = {
    tagIds: new Set(tags.filter((t) => isNoAiTagName(t.name)).map((t) => t.id)),
    noteIds: new Set(notes.filter((n) => isNoteAiExcluded(n.tagIds, (id) => tagName.get(id))).map((n) => n.id)),
  };
  const wikilinks = parseWikilinks(prompt);

  // Extract backticked paths
  const backtickRegex = /`([^`\n]+?)`/g;
  const backtickMatches: string[] = [];
  let match;
  while ((match = backtickRegex.exec(prompt)) !== null) {
    const term = match[1].trim();
    if (term) backtickMatches.push(term);
  }

  const known = new Set([...notes, ...cards].filter((item) => !item.archivedAt).map((item) => item.title.toLowerCase()));
  const uniqueWikilinks = Array.from(new Set(wikilinks.map(
    (wl) => resolveWikilinkRef(wl.title, (t) => (known.has(t.toLowerCase()) ? t : undefined)).target,
  )));
  const uniqueBackticks = Array.from(new Set(backtickMatches));

  const attachedContext: string[] = [];

  // Resolve wikilinks
  for (const title of uniqueWikilinks) {
    // 1. Check notes
    const note = notes.find(
      (n) => n.title.toLowerCase() === title.toLowerCase() && !n.archivedAt
    );
    if (note && isNoteAiExcluded(note.tagIds, (id) => tagName.get(id))) {
      // The person marked this note "never send to AI": say so, send nothing of it.
      attachedContext.push(`[[${note.title}]]:
---
(This note is tagged #${NO_AI_TAG}, so Cairn doesn't send its content to AI.)`);
      continue;
    }
    if (note) {
      // A body that failed to load is reported as such — never as "(empty)".
      const body = note.content ?? (await loadNoteBody?.(note.id));
      attachedContext.push(`[[${note.title}]]:
---
ID: ${note.id}
Type: ${note.type}
Folder: ${note.folder || "(root)"}
Content:
${body === undefined ? "(content could not be loaded)" : body || "(empty)"}`);
      continue;
    }

    // 2. Check cards
    const card = cards.find(
      (c) => c.title.toLowerCase() === title.toLowerCase() && !c.archivedAt
    );
    if (card) {
      const col = columns.find((col) => col.id === card.columnId);
      attachedContext.push(`[[${card.title}]]:
---
ID: ${card.id}
Status: ${col?.name || "Unknown"}
Priority: ${card.priority}
Assignee: ${card.assignee || "none"}
Due Date: ${card.dueDate || "none"}
Description:
${card.description || "(no description)"}`);
    }
  }

  // Resolve backticks (files)
  if (typeof window !== "undefined" && hasElectron() && cwd) {
    for (const fileMatch of uniqueBackticks) {
      // Basic heuristic: check if it looks like a file path (has extension or slash)
      const hasExtension = /\.[a-zA-Z0-9]{1,10}$/.test(fileMatch);
      const hasSlash = fileMatch.includes("/") || fileMatch.includes("\\");
      if (hasExtension || hasSlash) {
        try {
          // Normalize paths
          const cleanCwd = cwd.endsWith("/") || cwd.endsWith("\\") ? cwd.slice(0, -1) : cwd;
          const cleanPath = fileMatch.startsWith("/") || fileMatch.startsWith("\\") ? fileMatch.slice(1) : fileMatch;
          const absolutePath = `${cleanCwd}/${cleanPath}`;

          const content = await agentClient.readFile(absolutePath);
          if (/\.md$/i.test(fileMatch) && markdownIsNoAi(content, noAiIndex)) {
            attachedContext.push(`\`${fileMatch}\`:
---
(This note is tagged #${NO_AI_TAG}, so Cairn doesn't send its content to AI.)`);
            continue;
          }
          attachedContext.push(`\`${fileMatch}\`:
---
${content}`);
        } catch (err) {
          // Ignore if file read fails (e.g. not a file, outside directory, or error)
          console.warn(`[context-resolver] Failed to read mentioned file: ${fileMatch}`, err);
        }
      }
    }
  }

  if (attachedContext.length > 0) {
    return `${prompt}\n\n=== Attached Context ===\n${attachedContext.join("\n\n")}`;
  }

  return prompt;
}
