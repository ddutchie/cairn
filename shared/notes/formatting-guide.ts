/**
 * What Cairn renders beyond plain markdown, told to agents. The one place to
 * change it: the note tool's `content` parameter and the PRD prompt use this.
 */
export const NOTE_FORMATTING_GUIDE = [
  "GitHub-flavoured Markdown. Cairn also renders:",
  "```mermaid diagrams;",
  "math between $$ (a single $ is plain text);",
  "callouts `> [!note|tip|warning|danger|success|question|quote] Title` (add - after ] to fold);",
  "collapsible <details><summary>Title</summary>, blank line, content, blank line, </details>;",
  "==highlight==;",
  "[[Note title]], [[Note title#Heading]] or [[Note title|shown text]];",
  "%%hidden comments%%;",
  "![[image.png]].",
].join(" ");
