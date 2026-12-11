/**
 * A citation from note search (`[Title › Heading](cairn://note/<id>#Heading)`)
 * renders in a chat reply as a link that opens the note by id at that heading,
 * whatever the note is called now.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConversationMessageBubble } from "./ConversationMessageBubble";
import { noteCitation } from "../../../shared/notes/passages";

const openRef = vi.fn();
vi.mock("@/store/open-ref", () => ({
  openRef: (...args: unknown[]) => openRef(...args),
  openRefHint: () => "Open",
}));

describe("note citations in chat", () => {
  it("open the cited note by id at the cited heading", async () => {
    const user = userEvent.setup();
    const content = `You settled on twelve dollars a month. ${noteCitation("n-42", "Old plan name", "Pricing (v2)")}`;
    render(
      <TooltipProvider>
        <ConversationMessageBubble message={{ id: "m", role: "assistant", content, createdAt: "2026-12-11T00:00:00Z" }} sessionId="s" />
      </TooltipProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Old plan name › Pricing (v2)" }));
    expect(openRef).toHaveBeenCalledWith({ type: "note", id: "n-42", heading: "Pricing (v2)" }, expect.anything());
  });
});
