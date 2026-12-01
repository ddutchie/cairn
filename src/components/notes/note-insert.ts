/** The text the note editor's Insert menu writes. */

export type InsertKind = "callout" | "details" | "mermaid" | "math" | "table" | "tasks" | "highlight";

/** `[before, placeholder, after]`. A selection replaces the placeholder. */
const SNIPPETS: Record<InsertKind, [string, string, string]> = {
  callout: ["> [!note] Title\n> ", "Text", ""],
  details: ["<details>\n<summary>Title</summary>\n\n", "Content", "\n\n</details>"],
  mermaid: ["```mermaid\nflowchart LR\n  ", "A[Start] --> B[End]", "\n```"],
  math: ["$$\n", "E = mc^2", "\n$$"],
  table: ["| Column | Column |\n| --- | --- |\n| ", "Cell", " |  |"],
  tasks: ["- [ ] ", "Task", ""],
  highlight: ["==", "highlight", "=="],
};

export interface InsertEdit {
  /** Replaces `from`–`to`, which can be narrower than the selection. */
  from: number;
  to: number;
  insert: string;
  selectFrom: number;
  selectTo: number;
}

export function buildInsert(doc: string, from: number, to: number, kind: InsertKind): InsertEdit {
  const [head, placeholder, tail] = SNIPPETS[kind];
  // "== word ==" is not a highlight: keep surrounding spaces outside the markers.
  if (kind === "highlight") {
    const selected = doc.slice(from, to);
    if (selected.trim()) {
      from += selected.length - selected.trimStart().length;
      to -= selected.length - selected.trimEnd().length;
    } else {
      from = to;
    }
  }
  let body = doc.slice(from, to) || placeholder;
  // Every line of a callout needs its ">".
  if (kind === "callout") body = body.replace(/\n/g, "\n> ");

  // Everything but highlight is a block: give it blank lines on both sides.
  let lead = "";
  let trail = "";
  if (kind !== "highlight") {
    const before = doc.slice(0, from);
    const after = doc.slice(to);
    if (before && !before.endsWith("\n\n")) lead = before.endsWith("\n") ? "\n" : "\n\n";
    if (after && !after.startsWith("\n\n")) trail = after.startsWith("\n") ? "\n" : "\n\n";
  }

  const selectFrom = from + lead.length + head.length;
  return { from, to, insert: lead + head + body + tail + trail, selectFrom, selectTo: selectFrom + body.length };
}
