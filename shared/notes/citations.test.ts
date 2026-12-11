import { describe, expect, it } from "vitest";
import { citationFor, citationsToNumberedLinks, collectCitations, collectTurnSources, parseNoteHref, passageFor } from "./citations";
import { noteCitation } from "./passages";

describe("parseNoteHref", () => {
  it("reads the note id and decoded heading", () => {
    expect(parseNoteHref("cairn://note/n-1#Q3%20%28draft%29")).toEqual({ noteId: "n-1", heading: "Q3 (draft)" });
    expect(parseNoteHref("cairn://note/n-1")).toEqual({ noteId: "n-1" });
    expect(parseNoteHref("cairn://note/n-1#")).toEqual({ noteId: "n-1" });
  });

  it("ignores other links", () => {
    expect(parseNoteHref("cairn://task/t-1")).toBeNull();
    expect(parseNoteHref("https://example.com")).toBeNull();
    expect(parseNoteHref(undefined)).toBeNull();
  });
});

describe("collectCitations", () => {
  const plan = noteCitation("n-1", "Plan", "Pricing");
  const roadmap = noteCitation("n-2", "Roadmap [WIP]", "Q3 (draft)");

  it("numbers sources in the order they are first cited, reusing a number for the same section", () => {
    const md = `Prices rise in May ${plan}. Q3 slips ${roadmap}. Confirmed again ${plan}.`;
    expect(collectCitations(md)).toEqual([
      { noteId: "n-1", heading: "Pricing", n: 1, label: "Plan › Pricing", href: "cairn://note/n-1#Pricing" },
      { noteId: "n-2", heading: "Q3 (draft)", n: 2, label: "Roadmap [WIP] › Q3 (draft)", href: "cairn://note/n-2#Q3%20%28draft%29" },
    ]);
  });

  it("treats two sections of one note as two sources", () => {
    const md = `${noteCitation("n-1", "Plan", "Pricing")} ${noteCitation("n-1", "Plan", "Risks")}`;
    expect(collectCitations(md).map((c) => c.n)).toEqual([1, 2]);
  });

  it("leaves ordinary note links alone: only a link titled \"source\" is a citation", () => {
    expect(collectCitations("See [Plan](cairn://note/n-1) and [Plan](cairn://note/n-1 \"other\").")).toEqual([]);
  });

  it("keeps numbers stable while an answer streams", () => {
    const md = `One ${plan}. Two ${roadmap}.`;
    const partial = md.slice(0, md.indexOf("Two"));
    expect(collectCitations(partial).map((c) => c.n)).toEqual([1]);
    expect(collectCitations(md)[0]).toEqual(collectCitations(partial)[0]);
  });
});

describe("citationFor", () => {
  it("matches a rendered link back to its number", () => {
    const cites = collectCitations(`a ${noteCitation("n-1", "Plan", "Pricing")} b ${noteCitation("n-2", "Notes")}`);
    expect(citationFor(cites, "cairn://note/n-2", "source")?.n).toBe(2);
    expect(citationFor(cites, "cairn://note/n-1#pricing", "source")?.n).toBe(1);
    expect(citationFor(cites, "cairn://note/n-1#Pricing", undefined)).toBeNull();
  });
});

describe("citationsToNumberedLinks", () => {
  it("turns citations into numbered links and adds a Sources list", () => {
    const md = `Prices rise ${noteCitation("n-1", "Plan", "Pricing")}. Again ${noteCitation("n-1", "Plan", "Pricing")}. Ordinary [Plan](cairn://note/n-1).`;
    expect(citationsToNumberedLinks(md, "cairn://cite/")).toBe(
      "Prices rise [1](cairn://cite/n-1#Pricing). Again [1](cairn://cite/n-1#Pricing). Ordinary [Plan](cairn://note/n-1).\n\n"
      + "**Sources**\n\n1. [Plan › Pricing](cairn://note/n-1#Pricing)\n",
    );
  });

  it("keeps brackets and parentheses from breaking the links", () => {
    const out = citationsToNumberedLinks(`x ${noteCitation("n-2", "Roadmap [WIP]", "Q3 (draft)")}`);
    expect(out).toContain("[1](cairn://note/n-2#Q3%20%28draft%29)");
    expect(out).toContain("1. [Roadmap \\[WIP\\] › Q3 (draft)](cairn://note/n-2#Q3%20%28draft%29)");
  });

  it("returns an answer without citations unchanged", () => {
    expect(citationsToNumberedLinks("No notes here.")).toBe("No notes here.");
  });
});

describe("collectTurnSources", () => {
  const searchOutput = JSON.stringify([
    { id: "n-1", title: "Plan", passage: "Prices rise 10% in May.", heading: "Pricing", cite: noteCitation("n-1", "Plan", "Pricing") },
    { noteId: "n-2", title: "Roadmap", passage: "Q3 slips a month.", cite: noteCitation("n-2", "Roadmap") },
  ], null, 2);

  it("collects the notes a turn searched, with their passages by section", () => {
    const sources = collectTurnSources([{ name: "search_notes", ok: true, output: searchOutput }]);
    expect([...sources.keys()]).toEqual(["n-1", "n-2"]);
    expect(passageFor(sources, { noteId: "n-1", heading: "Pricing" })).toBe("Prices rise 10% in May.");
    expect(passageFor(sources, { noteId: "n-1", heading: "pricing" })).toBe("Prices rise 10% in May.");
    expect(passageFor(sources, { noteId: "n-2" })).toBe("Q3 slips a month.");
    expect(passageFor(sources, { noteId: "n-9" })).toBeUndefined();
  });

  it("counts a note opened with get_item as read, without a passage", () => {
    const sources = collectTurnSources([{ name: "get_item", ok: true, output: JSON.stringify({ id: "n-3", title: "Spec", content: "# Spec" }) }]);
    expect(sources.get("n-3")?.title).toBe("Spec");
    expect(sources.get("n-3")?.passages.size).toBe(0);
  });

  it("reads tool names that an MCP client prefixed", () => {
    expect([...collectTurnSources([{ name: "mcp__cairn__search_notes", ok: true, output: searchOutput }]).keys()]).toEqual(["n-1", "n-2"]);
  });

  it("still finds the cited notes in a result the transcript cut short", () => {
    const sources = collectTurnSources([{ name: "search_notes", ok: true, output: searchOutput.slice(0, searchOutput.indexOf("Q3 slips")) }]);
    expect([...sources.keys()]).toEqual(["n-1"]);
  });

  it("ignores failed, running and unrelated calls", () => {
    expect(collectTurnSources([
      { name: "search_notes", ok: false, output: searchOutput },
      { name: "search_notes", running: true, output: searchOutput },
      { name: "create_note", ok: true, output: JSON.stringify({ id: "n-4", title: "New" }) },
    ]).size).toBe(0);
    expect(collectTurnSources(undefined).size).toBe(0);
  });
});
