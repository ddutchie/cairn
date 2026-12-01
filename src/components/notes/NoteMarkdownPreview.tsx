"use client";

/**
 * NoteMarkdownPreview — stateless markdown renderer using the same pipeline
 * as the NoteEditor read mode. Takes a plain `content` string and renders it.
 *
 * Used by AgentEditor to preview .md files without duplicating the plugin stack.
 * No note mutation, no TOC, no scroll-container ref dependency.
 */

import React, { useMemo, useState, useEffect } from "react";
import ReactMarkdown, { type ExtraProps } from "react-markdown";
import { urlTransform, safeDecodeURIComponent } from "@/lib/utils";
import "katex/dist/katex.min.css";
import { stripComments } from "../../../shared/notes/comments";
import { resolveWikilinkRef } from "@/lib/wikilink-parser";
import { headingKey } from "@/lib/note-heading";
import { renderCodeFence } from "./markdown-code-fence";
import { agentClient } from "../../lib/ipc/agent";
import { hasElectron } from "../../lib/ipc/client";
import { Callout } from "./Callout";
import { MathBlock } from "./MathBlock";
import { makeLatexPlugins, InlineCode, buildNoteRemarkPlugins, buildNoteRehypePlugins, contentHasMath, contentHasHighlight } from "@/lib/markdown/pipeline";
import { renderCellWithCheckboxes } from "./note-markdown-components";
import { useShallow } from "zustand/react/shallow";
import { useCairnStore } from "@/store";
import { revealNote } from "@/lib/events";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

// ── NoteMarkdownPreview ───────────────────────────────────────────────────────

interface NoteMarkdownPreviewProps {
  content: string;
  className?: string;
  filePath?: string;
  projectRoot?: string;
  /**
   * Inline/embedded rendering (e.g. inside a callout body or a Live Preview
   * block widget): drops the full-pane chrome (`px-6 py-5`, `h-full`,
   * `overflow-y-auto`) so the content sits compactly in its host container the
   * way it does in read mode. Default false = the standalone preview pane.
   */
  inline?: boolean;
  /**
   * Render `[[Note]]` as links that open the note (title match, as in the note
   * editor's read mode). Off by default: other callers preview plain .md files.
   */
  wikilinks?: boolean;
}

/** A `[[wikilink]]` chip: opens the matching note in Notes, or shows as unresolved. */
function PreviewWikilink({ title }: { title: string }) {
  const { notes, activeProjectId, activeWorkspaceId, setActiveProject, setView } = useCairnStore(useShallow((s) => ({
    notes: s.notes, activeProjectId: s.activeProjectId, activeWorkspaceId: s.activeWorkspaceId, setActiveProject: s.setActiveProject, setView: s.setView,
  })));
  // Prefer a note in this workspace; a link to a note elsewhere still resolves.
  const { hit: target, target: linked, label, heading } = resolveWikilinkRef(title, (name) => {
    const matches = notes.filter((n) => n.title.toLowerCase() === name.toLowerCase());
    return matches.find((n) => n.workspaceId === activeWorkspaceId) ?? matches[0];
  });
  return (
    <Tooltip content={target ? `Open: ${linked}` : linked ? `Note not found: ${linked}` : `Go to: ${heading}`}>
      <button
        type="button"
        onClick={(e) => {
          if (!target) {
            // `[[#Heading]]`: scroll within this preview (no note editor owns it).
            if (heading && !linked) {
              [...(e.currentTarget.closest("[data-note-preview]")?.querySelectorAll("h1, h2, h3, h4, h5, h6") ?? [])]
                .find((el) => headingKey(el.textContent ?? "") === headingKey(heading))
                ?.scrollIntoView({ block: "nearest" });
            }
            return;
          }
          if (target.projectId !== activeProjectId) setActiveProject(target.projectId);
          revealNote(setView, target.id, heading);
        }}
        className={cn(
          "inline-flex items-center px-1.5 py-0.5 rounded-md text-[0.82em] font-medium transition-colors align-baseline",
          target || !linked
            ? "text-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] hover:bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] cursor-pointer"
            : "text-[var(--text-tertiary)] bg-[var(--surface-2)] cursor-default opacity-60",
        )}
      >
        {target || !linked ? label : `${label} ↗`}
      </button>
    </Tooltip>
  );
}

interface MarkdownImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src"> {
  src?: string;
  filePath?: string;
  projectRoot?: string;
}

function MarkdownImage({ src, alt, title, filePath, projectRoot, ...props }: MarkdownImageProps) {
  const [resolvedSrc, setResolvedSrc] = useState<string | undefined>(undefined);
  const [error, setError] = useState<boolean>(false);

  useEffect(() => {
    let active = true;

    // eslint-disable-next-line react-hooks/set-state-in-effect
    setResolvedSrc(undefined);

    if (!src) {
      return;
    }

    if (/^(https?|data):/i.test(src)) {
      setResolvedSrc(src);
      setError(false);
      return;
    }

    const isWindowsAbsolute = /^[a-zA-Z]:[/\\]/.test(src) || src.startsWith("\\\\");
    let absolutePath = "";

    if (src.toLowerCase().startsWith("file:")) {
      const pathPart = src.substring(5).replace(/^\/{1,3}/, "");
      const hasDriveLetter = /^[a-zA-Z]:/.test(pathPart);
      absolutePath = (!hasDriveLetter && !pathPart.startsWith("/")) ? "/" + pathPart : pathPart;
      absolutePath = safeDecodeURIComponent(absolutePath);
    } else if (isWindowsAbsolute) {
      absolutePath = src;
    } else if (src.startsWith("/")) {
      if (projectRoot) {
        const cleanSrc = src.substring(1);
        const separator = projectRoot.includes("\\") ? "\\" : "/";
        const rootParts = projectRoot.split(separator);
        const relParts = safeDecodeURIComponent(cleanSrc).split(/[/\\]/);
        for (const part of relParts) {
          if (part === "." || part === "") continue;
          if (part === "..") {
            if (rootParts.length > 0) rootParts.pop();
          } else {
            rootParts.push(part);
          }
        }
        absolutePath = rootParts.join(separator);
      } else {
        absolutePath = src;
      }
    } else {
      if (filePath) {
        const separator = filePath.includes("\\") ? "\\" : "/";
        const dirParts = filePath.split(separator);
        dirParts.pop();

        const relParts = safeDecodeURIComponent(src).split(/[/\\]/);
        for (const part of relParts) {
          if (part === "." || part === "") continue;
          if (part === "..") {
            if (dirParts.length > 0) dirParts.pop();
          } else {
            dirParts.push(part);
          }
        }
        absolutePath = dirParts.join(separator);
      }
    }

    if (absolutePath && hasElectron()) {
      agentClient.readFileBase64(absolutePath)
        .then((dataUrl: string) => {
          if (!active) return;
          setResolvedSrc(dataUrl);
          setError(false);
        })
        .catch((err) => {
          if (!active) return;
          console.error("Failed to read image as base64:", absolutePath, err);
          setError(true);
        });
    } else {
      setResolvedSrc(src);
      setError(false);
    }

    return () => {
      active = false;
    };
  }, [src, filePath, projectRoot]);

  if (error) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-[var(--danger)] border border-[color-mix(in_srgb,_var(--danger)_30%,_transparent)] bg-[color-mix(in_srgb,_var(--danger)_10%,_transparent)] px-2 py-1 rounded">
        Failed to load image: {alt || src}
      </span>
    );
  }

  if (!resolvedSrc) {
    return <span className="inline-block w-4 h-4 rounded animate-pulse bg-[var(--surface-2)]" />;
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      title={title}
      className="max-w-full h-auto rounded my-2 border border-[var(--border)]"
      {...props}
    />
  );
}

function NoteMarkdownPreviewImpl({ content, className, filePath, projectRoot, inline, wikilinks }: NoteMarkdownPreviewProps) {
  // Content-aware plugins: omit the math stack (remark-math + rehype-katex + the
  // two custom LaTeX passes ≈ 12ms on a large note) when the source has no `$`.
  // Keyed on math/highlight *presence* (booleans), not raw content, so the
  // arrays stay referentially stable while content is edited but math-free.
  const mathPresence = contentHasMath(content);
  const highlightPresence = contentHasHighlight(content);
  const latex = useMemo(
    () => makeLatexPlugins(content),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mathPresence, highlightPresence],
  );
  const remarkPlugins = useMemo(
    () => buildNoteRemarkPlugins(content, { wikilinks }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mathPresence, wikilinks],
  );
  const rehypePlugins = useMemo(
    () => buildNoteRehypePlugins(content, { latex }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mathPresence, latex],
  );

  if (!content.trim()) {
    return (
      <div
        className={
          inline
            ? "text-xs text-[var(--text-tertiary)]"
            : "flex items-center justify-center h-full text-xs text-[var(--text-tertiary)] p-8"
        }
      >
        Empty file
      </div>
    );
  }

  return (
    <div
      data-note-preview
      className={`prose-cairn ${
        inline
          ? "[&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
          : "px-6 py-5 overflow-y-auto h-full"
      } ${className ?? ""}`}
    >
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        urlTransform={urlTransform}
        components={({
          mark({ children }: React.HTMLAttributes<HTMLElement> & ExtraProps) {
            return (
              <mark className="rounded px-0.5" style={{ background: "color-mix(in srgb, var(--accent) 22%, transparent)", color: "var(--text-primary)" }}>
                {children}
              </mark>
            );
          },
          callout({ children, ...props }: React.HTMLAttributes<HTMLElement> & ExtraProps) {
            const p = props as Record<string, string>;
            return (
              <Callout
                type={p["data-callout-type"] ?? "note"}
                title={p["data-title"] || undefined}
                collapsible={p["data-collapsible"] === "true"}
                defaultOpen={p["data-default-open"] !== "false"}
              >
                {children}
              </Callout>
            );
          },
          mathblock({ children, ...props }: React.HTMLAttributes<HTMLElement> & ExtraProps) {
            return <MathBlock renderedChildren={children} latex={(props as Record<string, string>)["data-latex"] ?? ""} />;
          },
          wikilink({ ...props }: React.HTMLAttributes<HTMLElement> & ExtraProps) {
            return <PreviewWikilink title={(props as Record<string, string>)["data-title"] ?? ""} />;
          },
          blockquote({ children }: React.BlockquoteHTMLAttributes<HTMLElement> & ExtraProps) {
            return <blockquote className="border-l-2 border-[var(--border)] pl-4 text-[var(--text-secondary)] my-3">{children}</blockquote>;
          },
          img({ src, alt, title, ...props }: React.ImgHTMLAttributes<HTMLImageElement> & ExtraProps) {
            return <MarkdownImage src={typeof src === "string" ? src : undefined} alt={alt} title={title} filePath={filePath} projectRoot={projectRoot} {...props} />;
          },
          pre({ children }: React.HTMLAttributes<HTMLPreElement> & ExtraProps) {
            return renderCodeFence(children);
          },
          code({ className, children }: React.HTMLAttributes<HTMLElement> & ExtraProps) {
            return <InlineCode className={className}>{children}</InlineCode>;
          },
          input({ type, checked, ...props }: React.InputHTMLAttributes<HTMLInputElement> & ExtraProps) {
            // GFM task-list checkboxes come through as bare <input type="checkbox">
            // where `checked` is present only when checked (undefined otherwise).
            // Rendering that directly makes React flip the input uncontrolled↔
            // controlled when the previewed text changes (e.g. drag-selecting
            // across checkboxes updates the preview), which warns. Render a
            // STABLE controlled, read-only checkbox: `checked` is always a
            // boolean and there's a no-op onChange. Non-checkbox inputs (rare in
            // markdown) pass through unchanged.
            if (type !== "checkbox") return <input type={type} checked={checked} {...props} />;
            return (
              <input
                type="checkbox"
                checked={checked === true}
                readOnly
                disabled
                className="accent-[var(--accent)] w-3.5 h-3.5 relative top-[1px] mr-1 cursor-default"
              />
            );
          },
          h1({ children }: React.HTMLAttributes<HTMLHeadingElement> & ExtraProps) { return <h1>{children}</h1>; },
          h2({ children }: React.HTMLAttributes<HTMLHeadingElement> & ExtraProps) { return <h2>{children}</h2>; },
          h3({ children }: React.HTMLAttributes<HTMLHeadingElement> & ExtraProps) { return <h3>{children}</h3>; },
          a({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & ExtraProps) {
            return <a href={href} {...props}>{children}</a>;
          },
          section({ children, ...props }: React.HTMLAttributes<HTMLElement> & ExtraProps) {
            if ((props.className ?? "").includes("footnotes")) {
              return <section {...props} className="footnotes mt-8 pt-4 text-sm text-[var(--text-secondary)]" style={{ borderTop: "1px solid var(--border)" }}>{children}</section>;
            }
            return <section {...props}>{children}</section>;
          },
          table({ children }: { children?: React.ReactNode }) {
            return (
              <div className="w-full overflow-x-auto my-3 scrollbar-thin">
                <table className="min-w-full border-collapse">
                  {children}
                </table>
              </div>
            );
          },
          td({ children, style }: { children?: React.ReactNode; style?: React.CSSProperties }) {
            return <td style={style}>{renderCellWithCheckboxes(children)}</td>;
          },
          th({ children, style }: { children?: React.ReactNode; style?: React.CSSProperties }) {
            return <th style={style}>{renderCellWithCheckboxes(children)}</th>;
          },
        } as import("react-markdown").Components)}
      >
        {stripComments(content)}
      </ReactMarkdown>
    </div>
  );
}

/**
 * Memoized: the markdown pipeline (react-markdown + remark/rehype/KaTeX) is
 * expensive, and this renderer is used inside list items (e.g. Kanban cards)
 * that re-render for reasons unrelated to their content. All props are
 * primitives, so a shallow compare safely skips re-parsing identical content.
 */
export const NoteMarkdownPreview = React.memo(NoteMarkdownPreviewImpl);
