"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { FOCUS_RING } from "@/components/ui/button";

/**
 * A project's description under the Overview title: three lines by default, with
 * "Show more" / "Show less" once it runs longer. Short descriptions show no control.
 * Remount per project (`key`) so one project's expanded state never carries to the next.
 */
export function ProjectDescription({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  // Collapsed, the clamp hides the overflow, so scrollHeight > clientHeight says there is more.
  // Expanded, nothing overflows, so keep the last answer: the toggle must stay to collapse again.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => { if (!expanded) setOverflows(el.scrollHeight > el.clientHeight + 1); };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, expanded]);

  return (
    <div className="mt-2.5 max-w-[62ch]">
      <p
        ref={ref}
        id={id}
        className={cn("text-base text-[var(--text-secondary)] leading-relaxed text-pretty break-words", !expanded && "line-clamp-3")}
      >
        {text}
      </p>
      {overflows && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls={id}
          className={cn("mt-1 rounded text-xs font-medium text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors", FOCUS_RING)}
        >
          {expanded ? "Show less" : "Show more"}
        </button>
      )}
    </div>
  );
}
