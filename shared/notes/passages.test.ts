import { describe, it, expect } from "vitest";
import { citedPassage, notePassage, noteCitation, trimPassage, PASSAGE_MAX_CHARS } from "./passages";
import { resolveWikilinkRef } from "./wikilinks";

const NOTE = `Intro line about the project.

## Pricing
We settled on 12 dollars a month after the March review.

## Hiring
Two engineers in Q3, one designer later.`;

describe("notePassage", () => {
  it("quotes the section the semantic index named", () => {
    expect(notePassage("Plan", NOTE, { query: "cost", sectionTitle: "Pricing" })).toEqual({
      heading: "Pricing",
      text: "We settled on 12 dollars a month after the March review.",
    });
  });

  it("falls back to the section with the most query words when no section is named", () => {
    expect(notePassage("Plan", NOTE, { query: "engineers designer" })?.heading).toBe("Hiring");
  });

  it("uses the first section, with no heading, for text before any heading", () => {
    expect(notePassage("Plan", NOTE, { query: "nothing matches" })).toEqual({ text: "Intro line about the project." });
  });

  it("drops a heading that only repeats the note title", () => {
    expect(notePassage("Plan", "# Plan\nThe whole plan.", { query: "plan" })).toEqual({ text: "The whole plan." });
  });

  it("returns null for an empty note", () => {
    expect(notePassage("Empty", "   ")).toBeNull();
  });
});

describe("trimPassage", () => {
  it("keeps short text whole", () => {
    expect(trimPassage("short text", ["text"])).toBe("short text");
  });

  it("cuts long text around the first match, on word boundaries", () => {
    const words = Array.from({ length: 200 }, (_, i) => `word${i}`);
    words[150] = "needle";
    const out = trimPassage(words.join(" "), ["needle"]);
    expect(out).toContain("needle");
    expect(out.startsWith("…")).toBe(true);
    expect(out.endsWith("…")).toBe(true);
    expect(out.length).toBeLessThanOrEqual(PASSAGE_MAX_CHARS + 2);
    // No word is cut in half.
    expect(out.slice(1, -1).split(" ").every((w) => /^word\d+$|^needle$/.test(w))).toBe(true);
  });

  it("starts at the top when the match is near it", () => {
    const out = trimPassage(`needle ${"x ".repeat(400)}`, ["needle"]);
    expect(out.startsWith("needle")).toBe(true);
  });
});

describe("noteCitation", () => {
  it("links the note by id, with the heading as the fragment", () => {
    expect(noteCitation("n-1", "Plan", "Pricing")).toBe("[Plan › Pricing](cairn://note/n-1#Pricing \"source\")");
    expect(noteCitation("n-1", "Plan")).toBe("[Plan](cairn://note/n-1 \"source\")");
  });

  it("keeps brackets and parentheses from breaking the markdown link", () => {
    const cite = noteCitation("n-2", "Roadmap [WIP]", "Q3 (draft)");
    expect(cite).toBe("[Roadmap \\[WIP\\] › Q3 (draft)](cairn://note/n-2#Q3%20%28draft%29 \"source\")");
    // The target decodes back to the heading.
    const href = cite.slice(cite.indexOf("](") + 2, cite.lastIndexOf(" \""));
    expect(decodeURIComponent(href.split("#")[1])).toBe("Q3 (draft)");
  });

  it("is not a title wikilink, so a rename can't orphan it", () => {
    const cite = noteCitation("n-1", "Old title", "Pricing");
    expect(cite).not.toContain("[[");
    // Resolving by title finds nothing once the note is renamed; the id link doesn't depend on it.
    expect(resolveWikilinkRef("Old title#Pricing", () => undefined).hit).toBeUndefined();
    expect(cite).toContain("cairn://note/n-1");
  });
});

describe("citedPassage", () => {
  it("bundles passage, heading and citation", () => {
    expect(citedPassage("n-1", "Plan", NOTE, { query: "dollars" })).toEqual({
      passage: "We settled on 12 dollars a month after the March review.",
      heading: "Pricing",
      cite: "[Plan › Pricing](cairn://note/n-1#Pricing \"source\")",
    });
  });
});
