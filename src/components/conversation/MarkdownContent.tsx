"use client";

import React, { useMemo } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import "katex/dist/katex.min.css";
import { buildNoteRehypePlugins, buildNoteRemarkPlugins, makeLatexPlugins } from "@/lib/markdown/pipeline";
import { Callout } from "@/components/notes/Callout";
import { MathBlock } from "@/components/notes/MathBlock";
import { renderCodeFence } from "@/components/notes/markdown-code-fence";
import { renderCellWithCheckboxes } from "@/components/notes/note-markdown-components";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { openRef, openRefHint } from "@/store/open-ref";
import { useConversationSurface } from "./conversation-surface";
import { splitMarkdownBlocks } from "@/lib/markdown/split-blocks";
import { safeDecodeURIComponent } from "@/lib/utils";
import { stripComments } from "../../../shared/notes/comments";
import { parseWikilinks, resolveWikilinkRef } from "@/lib/wikilink-parser";
import type { Note, TaskCard } from "@/types";
import { CitationChip, CitationContext, CitationSources, useCitations, type CitationContextValue } from "./CitationChip";
import { citationFor, collectCitations, collectTurnSources } from "../../../shared/notes/citations";
import type { ConversationToolCall } from "@/lib/conversation/message";

/**
 * Pre-processes markdown text, replacing [[Note Title]] and file backticks with custom URI markdown links.
 */
function preprocessMarkdown(
  content: string,
  notes: Note[],
  cards: TaskCard[],
  cwd: string | null
): string {
  // Fast path: if the message has neither a `[[wikilink]]` nor any backtick
  // span, there's nothing to rewrite — skip the parseWikilinks scan and the
  // backtick regex entirely. This is the common case for assistant prose and
  // matters most during streaming, where this runs on every token.
  const hasWikilink = content.includes("[[");
  const hasBacktick = content.includes("`");
  if (!hasWikilink && !hasBacktick) return content;

  let processed = content;

  // 1. Replace wikilinks [[Title]]
  const wikilinks = hasWikilink ? parseWikilinks(content) : [];
  const sortedWikilinks = [...wikilinks].sort((a, b) => b.index - a.index);

  for (const wl of sortedWikilinks) {
    const { hit, label, heading } = resolveWikilinkRef(wl.title, (title) => {
      const wanted = title.toLowerCase();
      const note = notes.find((n) => n.title.toLowerCase() === wanted && !n.archivedAt);
      if (note) return { href: `cairn://note/${note.id}`, title: note.title };
      const card = cards.find((c) => c.title.toLowerCase() === wanted && !c.archivedAt);
      return card ? { href: `cairn://task/${card.id}`, title: card.title } : undefined;
    });
    if (!hit) continue;
    // An alias wins over the linked item's own title.
    const text = label !== wl.title ? label : hit.title;
    // `![[Note]]` would otherwise turn into an image of the link.
    const from = processed[wl.index - 1] === "!" ? wl.index - 1 : wl.index;
    const href = heading && hit.href.startsWith("cairn://note/") ? `${hit.href}#${encodeURIComponent(heading)}` : hit.href;
    processed = processed.slice(0, from) + `[${text}](${href})` + processed.slice(wl.end);
  }

  // 2. Replace backticked file paths
  if (!cwd) return processed;

  const backtickRegex = /`([^`\n]+?)`/g;
  const backtickMatches: { text: string; index: number; end: number }[] = [];
  let match;
  while ((match = backtickRegex.exec(content)) !== null) {
    const text = match[1].trim();
    if (text) {
      const isFilePath = /\.[a-zA-Z0-9]{1,10}$/.test(text) || text.includes("/") || text.includes("\\");
      if (isFilePath) {
        backtickMatches.push({
          text,
          index: match.index,
          end: match.index + match[0].length,
        });
      }
    }
  }

  backtickMatches.sort((a, b) => b.index - a.index);
  for (const bm of backtickMatches) {
    const cleanCwd = cwd.endsWith("/") || cwd.endsWith("\\") ? cwd.slice(0, -1) : cwd;
    const cleanPath = bm.text.startsWith("/") || bm.text.startsWith("\\") ? bm.text.slice(1) : bm.text;
    const absolutePath = `${cleanCwd}/${cleanPath}`;
    
    const encodedPath = encodeURIComponent(absolutePath);
    const link = `[\`${bm.text}\`](cairn://file/${encodedPath})`;
    processed = processed.slice(0, bm.index) + link + processed.slice(bm.end);
  }

  return processed;
}

/**
 * Markdown renderer for assistant chat messages. Long content is split at safe
 * heading boundaries into memoized chunks, so while a reply streams only the
 * trailing chunk re-parses per token (completed sections are skipped).
 */
const NO_IDS: ReadonlySet<string> = new Set();

export function MarkdownContent({ content, isUser, toolCalls, streaming }: {
  content: string;
  isUser?: boolean;
  /** The reply's tool calls (empty when it made none): what it searched and read, for its citation chips. */
  toolCalls?: readonly ConversationToolCall[];
  /** While the reply streams, no chip is flagged as unread yet. */
  streaming?: boolean;
}) {
  const chunks = useMemo(() => splitMarkdownBlocks(content), [content]);
  const citations = useMemo(() => (isUser ? [] : collectCitations(stripComments(content))), [content, isUser]);
  const surface = useConversationSurface();
  // Judge what a reply read only for a finished chat reply whose tool calls we
  // were given: an agent session can spread one turn's calls over several messages.
  const judge = !streaming && citations.length > 0 && toolCalls !== undefined && surface === "chat";
  const sources = useMemo(() => (judge ? collectTurnSources(toolCalls) : null), [judge, toolCalls]);
  const notes = useCairnStore((s) => s.notes);
  const hasCitations = citations.length > 0;
  const liveNoteIds = useMemo(() => (hasCitations ? new Set(notes.filter((n) => !n.archivedAt).map((n) => n.id)) : NO_IDS), [hasCitations, notes]);
  const ctx = useMemo<CitationContextValue>(() => ({ citations, sources, liveNoteIds }), [citations, sources, liveNoteIds]);
  const body = chunks.length === 1
    ? <MarkdownChunk content={content} isUser={isUser} />
    : <>{chunks.map((chunk, i) => <MarkdownChunk key={i} content={chunk} isUser={isUser} />)}</>;
  if (citations.length === 0) return body;
  return (
    <CitationContext.Provider value={ctx}>
      {body}
      {!streaming && <CitationSources surface={surface} />}
    </CitationContext.Provider>
  );
}

const MarkdownChunk = React.memo(function MarkdownChunk({ content, isUser }: { content: string; isUser?: boolean }) {
  const { notes, cards, projects, activeProjectId } = useCairnStore(useShallow((s) => ({
    notes: s.notes,
    cards: s.cards,
    projects: s.projects,
    activeProjectId: s.activeProjectId,
  })));
  // Links open by surface: beside an agent session, or (from chat) in the item's own view.
  const surface = useConversationSurface();
  const { citations } = useCitations();

  const activeProject = useMemo(() => projects.find((p) => p.id === activeProjectId), [projects, activeProjectId]);
  const cwd = activeProject?.codeDirectory ?? null;

  const preprocessed = useMemo(() => {
    // Balance unclosed ** so a model that opens bold without closing (e.g. "**Cairn is ..."
    // with no trailing **) still renders as markdown instead of literal **. The last
    // session's final paragraph started with ** and had an odd count (1), so the
    // whole paragraph showed raw asterisks and no bold/italic.
    let balanced = stripComments(content);
    const strongMarkers = (balanced.match(/\*\*/g) || []).length;
    if (strongMarkers % 2 === 1) {
      // Avoid appending inside a fenced code block — close after it.
      balanced += "**";
    }
    return preprocessMarkdown(balanced, notes, cards, cwd);
  }, [content, notes, cards, cwd]);

  // The user bubble has a themed background. All text there renders in the
  // bubble's foreground token (`--chat-user-fg`, falling back to the accent-foreground
  // so the default theme keeps today's behaviour), which is theme-aware and meets
  // AA contrast on the bubble surface. Chrome (borders, code/table backgrounds)
  // use bubble-fg alpha via color-mix. Assistant bubbles keep the dark surface tokens.
  const bubbleFg = "var(--chat-user-fg, var(--accent-fg))";
  const strongColor = isUser ? `text-[${bubbleFg}]` : "text-[var(--text-primary)]";
  const headingColor = isUser ? `text-[${bubbleFg}]` : "text-[var(--text-primary)]";
  const listColor = isUser ? `text-[${bubbleFg}]` : "text-[var(--text-secondary)]";
  const codeClass = isUser
    ? `bg-[color-mix(in_srgb,var(--chat-user-fg,var(--accent-fg))_20%,transparent)] text-[${bubbleFg}]`
    : "bg-[var(--surface-3)] text-[var(--text-primary)]";
  const quoteClass = isUser
    ? `border-[color-mix(in_srgb,var(--chat-user-fg,var(--accent-fg))_40%,transparent)] text-[color-mix(in_srgb,var(--chat-user-fg,var(--accent-fg))_85%,transparent)]`
    : "border-[var(--accent)] text-[var(--text-tertiary)]";
  // Table / rule chrome — re-themed against the user bubble for the user path.
  const ruleBorder = isUser
    ? `border-[color-mix(in_srgb,var(--chat-user-fg,var(--accent-fg))_40%,transparent)]`
    : "border-[var(--border)]";
  const thClass = isUser
    ? `text-[${bubbleFg}] bg-[color-mix(in_srgb,var(--chat-user-fg,var(--accent-fg))_15%,transparent)] border-[color-mix(in_srgb,var(--chat-user-fg,var(--accent-fg))_40%,transparent)]`
    : "text-[var(--text-primary)] bg-[var(--surface-2)] border-[var(--border)]";
  const tdClass = isUser
    ? `text-[${bubbleFg}] border-[color-mix(in_srgb,var(--chat-user-fg,var(--accent-fg))_40%,transparent)]`
    : "text-[var(--text-secondary)] border-[var(--border)]";

  // The same syntax as notes: callouts, $$ math, ==highlight==, image embeds.
  const latex = makeLatexPlugins(preprocessed);

  return (
    <ReactMarkdown
      remarkPlugins={buildNoteRemarkPlugins(preprocessed)}
      rehypePlugins={buildNoteRehypePlugins(preprocessed, { latex })}
      urlTransform={(url) => url.startsWith("cairn://") || url.startsWith("asset://") ? url : defaultUrlTransform(url)}
      components={({
        callout: (props: Record<string, unknown> & { children?: React.ReactNode }) => (
          <Callout
            type={String(props["data-callout-type"] ?? "note")}
            title={String(props["data-title"] ?? "") || undefined}
            collapsible={props["data-collapsible"] === "true"}
            defaultOpen={props["data-default-open"] !== "false"}
          >
            {props.children}
          </Callout>
        ),
        mathblock: (props: Record<string, unknown> & { children?: React.ReactNode }) => (
          <MathBlock renderedChildren={props.children} latex={String(props["data-latex"] ?? "")} />
        ),
        mark: ({ children }: { children?: React.ReactNode }) => (
          <mark className="rounded px-0.5 bg-[color-mix(in_srgb,var(--accent)_22%,transparent)] text-[var(--text-primary)]">{children}</mark>
        ),
        details: ({ children, open }: React.DetailsHTMLAttributes<HTMLElement>) => (
          <details open={open} className="md-details">{children}</details>
        ),
        p: ({ children }) => <p className="mb-1.5 last:mb-0 leading-relaxed break-words">{children}</p>,
        strong: ({ children }) => <strong className={`font-semibold ${strongColor}`}>{children}</strong>,
        em: ({ children }) => <em className="italic opacity-80">{children}</em>,
        ul: ({ children }) => <ul className={`my-1.5 pl-4 list-disc space-y-0.5 ${listColor}`}>{children}</ul>,
        ol: ({ children }) => <ol className={`my-1.5 pl-4 list-decimal space-y-0.5 ${listColor}`}>{children}</ol>,
        li: ({ children }) => <li className="leading-relaxed break-words">{children}</li>,
        h1: ({ children }) => <h1 className={`font-semibold ${headingColor} text-sm mt-2 mb-1`}>{children}</h1>,
        h2: ({ children }) => <h2 className={`font-semibold ${headingColor} text-sm mt-2 mb-1`}>{children}</h2>,
        h3: ({ children }) => <h3 className={`font-medium ${headingColor} mt-1.5 mb-0.5`}>{children}</h3>,
        pre: ({ children }) => renderCodeFence(children),
        code: ({ children, className }) => {
          // Fenced blocks handled by `pre` above — this only runs for inline code
          if (className?.startsWith("language-")) return <>{children}</>;
          return (
            <code className={`px-1 py-0.5 rounded font-mono text-sm break-all ${codeClass}`}>
              {children}
            </code>
          );
        },
        blockquote: ({ children }) => (
          <blockquote className={`border-l-2 pl-2.5 my-1.5 italic ${quoteClass}`}>
            {children}
          </blockquote>
        ),
        a: ({ href, title, children }) => {
          // A `cite` link from note search shows as a numbered source chip.
          const cite = isUser ? null : citationFor(citations, href, title);
          if (cite) return <CitationChip cite={cite} surface={surface} />;
          // User-bubble links use the chat foreground token (with accent-fg
          // fallback), matching bubbleFg — on a non-default theme the user
          // bubble text colour isn't the global accent foreground.
          const linkClass = isUser
            ? `inline-flex items-center text-[${bubbleFg}] hover:text-[color-mix(in_srgb,${bubbleFg}_85%,transparent)] underline font-medium cursor-pointer`
            : "inline-flex items-center text-[var(--accent)] hover:underline font-medium cursor-pointer";
          const fallbackClass = isUser
            ? `text-[${bubbleFg}] hover:text-[color-mix(in_srgb,${bubbleFg}_85%,transparent)] underline`
            : "text-[var(--accent)] hover:underline";

          if (href?.startsWith("cairn://note/")) {
            const [noteId, fragment] = href.replace("cairn://note/", "").split("#");
            const heading = fragment ? safeDecodeURIComponent(fragment) : undefined;
            return (
              <button
                type="button"
                title={openRefHint({ type: "note" }, surface)}
                onClick={() => openRef({ type: "note", id: noteId, heading }, surface)}
                className={linkClass}
              >
                {children}
              </button>
            );
          }
          if (href?.startsWith("cairn://task/")) {
            const cardId = href.replace("cairn://task/", "");
            return (
              <button
                type="button"
                title={openRefHint({ type: "task" }, surface)}
                onClick={() => openRef({ type: "task", id: cardId }, surface)}
                className={linkClass}
              >
                {children}
              </button>
            );
          }
          if (href?.startsWith("cairn://file/")) {
            const encodedPath = href.replace("cairn://file/", "");
            const absolutePath = decodeURIComponent(encodedPath);
            return (
              <button
                type="button"
                onClick={() => openRef({ type: "file", path: absolutePath }, surface)}
                className={linkClass}
              >
                {children}
              </button>
            );
          }
          return (
            <a href={href} className={fallbackClass} target="_blank" rel="noreferrer">
              {children}
            </a>
          );
        },
        hr: () => <hr className={`my-2 ${ruleBorder}`} />,
        // Skip images with no/empty src (model-emitted raw <img> via rehypeRaw
        // otherwise renders <img src=""> — the browser re-fetches the whole page).
        img: ({ src, alt }) => {
          const s = typeof src === "string" ? src.trim() : "";
          if (!s) return null;
           
          return <img src={s} alt={alt ?? ""} className="max-w-full rounded my-1.5" />;
        },
        table: ({ children }) => (
          <div className="my-2 overflow-x-auto">
            <table className="w-full border-collapse text-xs">{children}</table>
          </div>
        ),
        thead: ({ children }) => <thead>{children}</thead>,
        tbody: ({ children }) => <tbody>{children}</tbody>,
        tr: ({ children }) => <tr className={`border-b ${ruleBorder}`}>{children}</tr>,
        th: ({ children }) => (
          <th className={`px-2.5 py-1.5 text-left font-semibold border ${thClass}`}>
            {renderCellWithCheckboxes(children)}
          </th>
        ),
        td: ({ children }) => (
          <td className={`px-2.5 py-1.5 border ${tdClass}`}>
            {renderCellWithCheckboxes(children)}
          </td>
        ),
      } as Components)}
    >
      {preprocessed}
    </ReactMarkdown>
  );
});
