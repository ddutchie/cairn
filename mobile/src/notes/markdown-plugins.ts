/**
 * Cairn's markdown-it plugins for the mobile note renderer: callouts, `$$` math
 * and `<details>` collapsible sections. Pure (no React Native), so they are
 * testable on their own.
 */

import { stepFence, type Fence } from "@cairn/shared/notes/code";
import { replaceEmojiCodes } from "@cairn/shared/notes/emoji";

// markdown-it's runtime shapes are `any`: there is no @types/markdown-it here.

/** `:smile:` → emoji in prose. Code tokens are not text tokens, so they keep their colons. */
export function emojiPlugin(md: any) {
  md.core.ruler.push("cairn_emoji", (state: any) => {
    for (const token of state.tokens) {
      for (const child of token.children ?? []) {
        if (child.type === "text") child.content = replaceEmojiCodes(child.content);
      }
    }
    return true;
  });
}

/**
 * Strip the `[!type] Title` header line from callout blockquotes so it isn't
 * rendered twice (the render rule draws its own title). The header is every
 * inline token up to the first line break; we remove them and stash the parsed
 * meta on the blockquote_open token.
 */
export function calloutPlugin(md: any) {
  md.core.ruler.after("inline", "cairn_callouts", (state: any) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== "blockquote_open") continue;
      // blockquote_open → paragraph_open → inline
      const inline = tokens[i + 2];
      if (!inline || inline.type !== "inline" || !inline.children?.length) continue;
      const kids = inline.children;
      const first = kids[0];
      if (!first || first.type !== "text") continue;
      const m = /^\[!([^\]]+)\][+-]?\s*(.*)$/.exec(first.content);
      if (!m) continue;
      // The title can run over several tokens (`**bold**`, `code`, links).
      let end = kids.findIndex((k: any) => k.type === "softbreak" || k.type === "hardbreak");
      if (end === -1) end = kids.length;
      const title = (m[2] + kids.slice(1, end).map((k: any) => k.content).join("")).trim();
      const body = kids.slice(end + 1);
      kids.splice(0, kids.length, ...body);
      inline.content = body.map((k: any) => k.content).join("");
      tokens[i].meta = {
        ...tokens[i].meta,
        callout: { type: m[1].trim().toLowerCase(), title: replaceEmojiCodes(title) || undefined },
      };
    }
    return true;
  });
}

/**
 * KaTeX math, delimited by `$$` only, as on desktop: a single `$` is literal so
 * prices never turn into equations. Emits `math_inline` / `math_block` tokens
 * with the LaTeX source in `content`.
 */
export function mathPlugin(md: any) {
  // Inline: $$...$$ within a line of text.
  md.inline.ruler.after("escape", "math_inline", (state: any, silent: boolean) => {
    const start = state.pos;
    if (!state.src.startsWith("$$", start)) return false;
    const end = state.src.indexOf("$$", start + 2);
    if (end === -1 || end + 2 > state.posMax) return false;
    const content = state.src.slice(start + 2, end);
    if (!content.trim()) return false;
    if (!silent) {
      const token = state.push("math_inline", "math", 0);
      token.content = content.trim();
      token.markup = "$$";
    }
    state.pos = end + 2;
    return true;
  });

  // Block: a line that starts $$ and a line that ends $$ (or the same line).
  md.block.ruler.before(
    "fence",
    "math_block",
    (state: any, startLine: number, endLine: number, silent: boolean) => {
      const startPos = state.bMarks[startLine] + state.tShift[startLine];
      const max = state.eMarks[startLine];
      if (startPos + 2 > max) return false;
      if (state.src.slice(startPos, startPos + 2) !== "$$") return false;
      // Find the closing $$.
      let nextLine = startLine;
      let haveEnd = false;
      let firstLine = state.src.slice(startPos + 2, max);
      const closing = firstLine.indexOf("$$");
      if (closing !== -1) {
        // `$$a$$ and more text` is inline math in a paragraph.
        if (firstLine.slice(closing + 2).trim()) return false;
        firstLine = firstLine.slice(0, closing);
        haveEnd = true;
      }
      const buf: string[] = firstLine ? [firstLine] : [];
      while (!haveEnd) {
        nextLine += 1;
        if (nextLine >= endLine) break;
        const from = state.bMarks[nextLine] + state.tShift[nextLine];
        const to = state.eMarks[nextLine];
        const line = state.src.slice(from, to);
        if (line.trim().endsWith("$$")) {
          buf.push(line.trim().replace(/\$\$$/, ""));
          haveEnd = true;
        } else {
          buf.push(line);
        }
      }
      if (!haveEnd) return false;
      if (silent) return true;
      state.line = nextLine + 1;
      const token = state.push("math_block", "math", 0);
      token.block = true;
      token.content = buf.join("\n").trim();
      token.markup = "$$";
      return true;
    },
  );
}

/**
 * `<details><summary>Title</summary> … </details>` → `details_open` /
 * `details_close` tokens around the markdown inside, as on GitHub. Needed
 * because the renderer runs with raw HTML off.
 */
export function detailsPlugin(md: any) {
  md.block.ruler.before(
    "fence",
    "cairn_details",
    (state: any, startLine: number, endLine: number, silent: boolean) => {
      const line = (n: number): string => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]).trim();
      const open = /^<details(\s+open)?\s*>(.*)$/i.exec(line(startLine));
      if (!open) return false;

      let close = -1;
      let fence: Fence = null;
      for (let n = startLine + 1, depth = 1; n < endLine; n++) {
        // Tags written inside a code block are text.
        const step = stepFence(line(n), fence);
        fence = step.fence;
        if (step.isFence || fence) continue;
        if (/^<details[\s>]/i.test(line(n))) depth++;
        else if (/^<\/details>$/i.test(line(n)) && --depth === 0) {
          close = n;
          break;
        }
      }
      if (close === -1) return false;

      // The summary is on the opening line or the first line after it.
      let summary = open[2].trim();
      let bodyStart = startLine + 1;
      if (!summary) {
        let n = bodyStart;
        while (n < close && !line(n)) n++;
        if (n < close && /^<summary>/i.test(line(n))) {
          summary = line(n);
          bodyStart = n + 1;
        }
      }
      const title = /^<summary>(.*)<\/summary>$/i.exec(summary);
      if (summary && !title) return false;
      if (silent) return true;

      const lineMax = state.lineMax;
      state.lineMax = close;
      const token = state.push("details_open", "details", 1);
      token.block = true;
      token.meta = { details: { title: title?.[1].trim() || "Details", open: Boolean(open[1]) } };
      state.md.block.tokenize(state, bodyStart, close);
      state.push("details_close", "details", -1).block = true;
      state.lineMax = lineMax;
      state.line = close + 1;
      return true;
    },
    { alt: ["paragraph"] },
  );
}
