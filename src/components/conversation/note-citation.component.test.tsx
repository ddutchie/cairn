/**
 * A citation from note search (`[Title › Heading](cairn://note/<id>#Heading "source")`)
 * renders in a chat reply as a numbered chip that opens the note by id at that
 * heading, whatever the note is called now, with a Sources list under the reply.
 * A chip says when the reply never read that note, and is disabled when the note
 * doesn't exist.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCairnStore } from "@/store";
import type { Note } from "@/types";
import type { ConversationToolCall } from "@/lib/conversation/message";
import { ConversationMessageBubble } from "./ConversationMessageBubble";
import { noteCitation } from "../../../shared/notes/passages";

const openRef = vi.fn();
vi.mock("@/store/open-ref", () => ({
  openRef: (...args: unknown[]) => openRef(...args),
  openRefHint: () => "Open",
}));

const note = (id: string, title: string) => ({ id, title, content: "", projectId: "p" }) as unknown as Note;

const searched: ConversationToolCall[] = [{
  name: "search_notes",
  label: "Search notes",
  ok: true,
  output: JSON.stringify([{ id: "n-42", title: "Plan", heading: "Pricing (v2)", passage: "Twelve dollars a month from May.", cite: noteCitation("n-42", "Plan", "Pricing (v2)") }]),
}];

function renderReply(content: string, extra: { toolCalls?: ConversationToolCall[]; isStreaming?: boolean } = {}) {
  return render(
    <TooltipProvider>
      <ConversationMessageBubble message={{ id: "m", role: "assistant", content, createdAt: "2026-12-11T00:00:00Z", ...extra }} sessionId="s" />
    </TooltipProvider>,
  );
}

beforeEach(() => {
  openRef.mockClear();
  useCairnStore.setState({ notes: [note("n-42", "Old plan name"), note("n-7", "Roadmap")] });
});

describe("note citations in chat", () => {
  it("show a numbered chip that opens the cited note by id at the cited heading", async () => {
    const user = userEvent.setup();
    renderReply(`You settled on twelve dollars a month. ${noteCitation("n-42", "Old plan name", "Pricing (v2)")}`, { toolCalls: searched });
    const chip = screen.getByRole("button", { name: "Source 1: Old plan name › Pricing (v2)" });
    expect(chip).toHaveTextContent("1");
    await user.click(chip);
    expect(openRef).toHaveBeenCalledWith({ type: "note", id: "n-42", heading: "Pricing (v2)" }, expect.anything());
  });

  it("list each source once, numbered in the order first cited", async () => {
    const user = userEvent.setup();
    const a = noteCitation("n-42", "Plan", "Pricing (v2)");
    renderReply(`Twelve dollars ${a}. Q3 slips ${noteCitation("n-7", "Roadmap")}. Still twelve ${a}.`, { toolCalls: [...searched, { name: "get_item", label: "Open note", ok: true, output: JSON.stringify({ id: "n-7", title: "Roadmap" }) }] });
    expect(screen.getAllByRole("button", { name: /^Source 1:/ })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Source 2: Roadmap" })).toBeInTheDocument();
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["1.Plan › Pricing (v2)", "2.Roadmap"]);
    await user.click(within(list).getByRole("button", { name: "Roadmap" }));
    expect(openRef).toHaveBeenCalledWith({ type: "note", id: "n-7", heading: undefined }, expect.anything());
  });

  it("flag a note the reply cited without reading it", () => {
    renderReply(`Q3 slips a month ${noteCitation("n-7", "Roadmap")}.`, { toolCalls: searched });
    expect(screen.getByRole("button", { name: "Source 1: Roadmap. Not read in this reply" })).toBeEnabled();
  });

  it("disable a chip whose note doesn't exist", () => {
    renderReply(`See ${noteCitation("n-gone", "Deleted note")}.`, { toolCalls: searched });
    expect(screen.getByRole("button", { name: "Source 1: Deleted note. This note doesn't exist" })).toBeDisabled();
  });

  it("flag nothing and hold the Sources list while the reply streams", () => {
    renderReply(`Q3 slips a month ${noteCitation("n-7", "Roadmap")}.`, { toolCalls: searched, isStreaming: true });
    expect(screen.getByRole("button", { name: "Source 1: Roadmap" })).toBeInTheDocument();
    expect(screen.queryByText("Sources")).not.toBeInTheDocument();
  });

  it("leave a plain note link as a link", () => {
    renderReply("Open [the roadmap](cairn://note/n-7) for dates.", { toolCalls: [] });
    expect(screen.getByRole("button", { name: "the roadmap" })).toBeInTheDocument();
    expect(screen.queryByText("Sources")).not.toBeInTheDocument();
  });
});
