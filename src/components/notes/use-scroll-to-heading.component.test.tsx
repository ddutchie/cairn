/**
 * A link to a note heading (a chat citation, a TOC entry) scrolls the open note
 * to that heading and briefly tints it, so the eye finds the cited section.
 */
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { requestNoteHeading } from "@/lib/note-heading";
import { useScrollToHeading } from "./use-scroll-to-heading";

function Preview() {
  const previewRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef(null);
  useScrollToHeading("n-1", "read", previewRef, editorRef);
  return (
    <div ref={previewRef}>
      <h2>Intro</h2>
      <h2>Pricing (v2)</h2>
    </div>
  );
}

const realScroll = Element.prototype.scrollIntoView;
afterEach(() => {
  vi.useRealTimers();
  Element.prototype.scrollIntoView = realScroll;
});

describe("useScrollToHeading", () => {
  it("scrolls to the asked heading and tints it for a moment", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    render(<Preview />);
    const heading = screen.getByRole("heading", { name: "Pricing (v2)" });
    act(() => requestNoteHeading("n-1", "pricing (v2)"));
    await act(async () => { vi.advanceTimersByTime(50); });
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(heading).toHaveAttribute("data-heading-flash");
    expect(screen.getByRole("heading", { name: "Intro" })).not.toHaveAttribute("data-heading-flash");
    await act(async () => { vi.advanceTimersByTime(1700); });
    expect(heading).not.toHaveAttribute("data-heading-flash");
  });
});
