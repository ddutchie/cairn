"use client";

import type { RefObject } from "react";
import ReactMarkdown from "react-markdown";
import { Eye } from "lucide-react";
import { cn, urlTransform } from "@/lib/utils";
import { EmptyState } from "@/components/ui/empty-state";
import { TableOfContents } from "../TableOfContents";
import { stripComments } from "../../../../shared/notes/comments";
import type { Note } from "@/types";

type MarkdownProps = React.ComponentProps<typeof ReactMarkdown>;

interface NoteReadPaneProps {
  note: Note;
  notes: Note[];
  previewScrollRef: RefObject<HTMLDivElement | null>;
  proseRef: RefObject<HTMLDivElement | null>;
  remarkPlugins: MarkdownProps["remarkPlugins"];
  rehypePlugins: MarkdownProps["rehypePlugins"];
  mdComponents: MarkdownProps["components"];
  /** Leave room for the banners pinned at the top of the editor. */
  padded: boolean;
}

/** Read mode: rendered markdown with a table of contents. */
export function NoteReadPane({
  note,
  notes,
  previewScrollRef,
  proseRef,
  remarkPlugins,
  rehypePlugins,
  mdComponents,
  padded,
}: NoteReadPaneProps) {
  return (
    <div ref={previewScrollRef} className={cn("absolute inset-0 overflow-y-auto overflow-x-hidden", padded && "pt-8")}>
      {/* TOC — floats to the right of the content column on wide viewports */}
      {note.content && (
        <TableOfContents
          markdown={note.content}
          scrollContainerRef={previewScrollRef}
          notes={notes}
        />
      )}
      <div className="px-6 py-5 max-w-4xl mx-auto">
        {note.content ? (
          <div className="prose-cairn" ref={proseRef}>
            <ReactMarkdown
              remarkPlugins={remarkPlugins}
              rehypePlugins={rehypePlugins}
              urlTransform={urlTransform}
              components={mdComponents}
            >
              {stripComments(note.content)}
            </ReactMarkdown>
          </div>
        ) : (
          <EmptyState icon={Eye} title="Nothing to preview yet" className="py-8" />
        )}
      </div>
    </div>
  );
}
