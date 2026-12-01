import { describe, expect, it } from "vitest";
import { linksToTitle, resolveWikilinkRef, splitWikilink } from "./wikilinks";
import { preprocessCairnMarkdown } from "./markdown";

describe("wikilink aliases", () => {
  it("splits on the first pipe, including a table-escaped one", () => {
    expect(splitWikilink("Title|shown")).toEqual({ target: "Title", label: "shown" });
    expect(splitWikilink("Title\\|shown")).toEqual({ target: "Title", label: "shown" });
    expect(splitWikilink("Title")).toEqual({ target: "Title", label: "Title" });
  });

  it("prefers a title that itself contains a pipe", () => {
    const find = (t: string) => (t === "Home | Docs" ? "id" : undefined);
    expect(resolveWikilinkRef("Home | Docs", find)).toMatchObject({ hit: "id", label: "Home | Docs" });
  });

  it("counts an aliased link as a backlink", () => {
    expect(linksToTitle("see [[Plan|the plan]]", "Plan")).toBe(true);
  });

  it("uses the alias as the mobile link text", () => {
    expect(preprocessCairnMarkdown("[[Plan|the plan]]")).toBe("[the plan](cairn://note/Plan)");
    expect(preprocessCairnMarkdown("[[Plan|the plan]]", (t) => (t === "Plan" ? { kind: "note", id: "n1", title: "Plan" } : null)))
      .toBe("[the plan](cairn://note/n1)");
  });
});
