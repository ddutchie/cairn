import { describe, it, expect } from "vitest";
import { buildSystemPrompt } from "./chat-prompt";
import { TOOL_SCHEMAS } from "./tool-schemas";

describe("chat prompt: answering from notes", () => {
  const prompt = buildSystemPrompt({ message: "", threadId: "t" });

  it("tells the model to search notes first and cite the passages it used", () => {
    expect(prompt).toContain("search first with search_notes");
    expect(prompt).toContain("`cite` link exactly as given");
    expect(prompt).toContain("say plainly when the notes don't cover the question");
  });

  it("sends the model to get_item for the whole note before an edit", () => {
    expect(prompt).toContain("get_item when the passage isn't enough or before editing it");
  });

  it("documents the passage and cite fields on search_notes", () => {
    expect(TOOL_SCHEMAS.search_notes.description).toContain("`passage`");
    expect(TOOL_SCHEMAS.search_notes.description).toContain("`cite` link (by note id)");
  });
});
