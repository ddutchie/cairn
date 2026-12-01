import { describe, expect, it } from "vitest";
import { consumeNoteHeading, findHeadingLine, requestNoteHeading } from "./note-heading";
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

  it("parks a request for its note only", () => {
    requestNoteHeading("a", "H");
    expect(consumeNoteHeading("b")).toBeNull();
    expect(consumeNoteHeading("a")).toBe("H");
    expect(consumeNoteHeading("a")).toBeNull();
  });
});
