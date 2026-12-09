import { describe, expect, it } from "vitest";
import { groupTools } from "./McpToolList";

describe("groupTools", () => {
  it("groups a server's tools by kind in read, write, delete, other order, sorted by name", () => {
    const groups = groupTools([
      { name: "update_issue", tokens: 300 },
      { name: "search_issues", tokens: 200 },
      { name: "delete_issue", tokens: 100 },
      { name: "frobnicate" },
      { name: "get_issue", tokens: 150 },
      // The kind from the server's hints wins over the name.
      { name: "create_report", kind: "read" },
    ]);
    expect(groups.map((g) => [g.kind, g.tools.map((t) => t.name)])).toEqual([
      ["read", ["create_report", "get_issue", "search_issues"]],
      ["write", ["update_issue"]],
      ["delete", ["delete_issue"]],
      ["other", ["frobnicate"]],
    ]);
  });

  it("leaves out empty groups", () => {
    expect(groupTools([{ name: "list_pages" }]).map((g) => g.kind)).toEqual(["read"]);
  });
});
