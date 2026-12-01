import { describe, expect, it } from "vitest";
import { clearNoteHeading, findHeadingLine, peekNoteHeading, requestNoteHeading } from "./note-heading";
import { resolveWikilinkRef } from "./wikilink-parser";

const find = (t: string) => (["Plan", "C# tips"].includes(t) ? t : undefined);

describe("heading links", () => {
  it("resolves the note and keeps the heading", () => {
    expect(resolveWikilinkRef("Plan#Next steps", find)).toEqual({ hit: "Plan", target: "Plan", heading: "Next steps", label: "Plan › Next steps" });
    expect(resolveWikilinkRef("Plan#Next|later", find)).toMatchObject({ hit: "Plan", heading: "Next", label: "later" });
    expect(resolveWikilinkRef("#Next", find)).toMatchObject({ hit: undefined, target: "", heading: "Next", label: "Next" });
  });

  it("prefers a title that contains #", () => {
    expect(resolveWikilinkRef("C# tips", find)).toEqual({ hit: "C# tips", target: "C# tips", label: "C# tips" });
  });

  it("finds a heading line, ignoring markup and code fences", () => {
    expect(findHeadingLine("```\n# Next\n```\n## **Next** steps", "next steps")).toBe(4);
    expect(findHeadingLine("```\n# Next\n```", "Next")).toBeNull();
  });

  it("ignores link targets, comments and shorter fences", () => {
    expect(findHeadingLine("## [Next](https://x.test/y) steps", "Next steps")).toBe(1);
    expect(findHeadingLine("%%\n# Next\n%%\n# Next", "Next")).toBe(4);
    expect(findHeadingLine("````\n```\n# Next\n````\n# Next", "Next")).toBe(5);
  });

  it("parks a request for its note until it is cleared", () => {
    requestNoteHeading("a", "H");
    expect(peekNoteHeading("b")).toBeNull();
    expect(peekNoteHeading("a")).toBe("H");
    expect(peekNoteHeading("a")).toBe("H");
    clearNoteHeading("a");
    expect(peekNoteHeading("a")).toBeNull();
  });
});
