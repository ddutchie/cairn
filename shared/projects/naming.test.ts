import { describe, it, expect } from "vitest";
import { editedProjectName, findProjectNameClash, toSlug } from "./naming";

const projects = [
  { id: "a", name: "Alpha" },
  { id: "b", name: "Beta: Two" },
];

describe("findProjectNameClash", () => {
  it("finds another project with the same folder name, ignoring case and illegal chars", () => {
    expect(findProjectNameClash("alpha", "b", projects)?.id).toBe("a");
    expect(findProjectNameClash("beta two", "a", projects)?.id).toBe("b");
  });
  it("ignores the project itself and free names", () => {
    expect(findProjectNameClash("ALPHA", "a", projects)).toBeUndefined();
    expect(findProjectNameClash("Gamma", "a", projects)).toBeUndefined();
  });
  it("keeps toSlug's behaviour", () => {
    expect(toSlug("..")).toBe("Untitled");
    expect(toSlug(" a/b ")).toBe("ab");
  });
});

describe("editedProjectName", () => {
  it("leaves an untouched name alone, even when the stored name has surrounding spaces", () => {
    expect(editedProjectName("Alpha", " Alpha ", " Alpha ")).toBeUndefined();
  });
  it("doesn't undo a rename made elsewhere while the dialog was open", () => {
    expect(editedProjectName(" Alpha ", " Alpha ", "Renamed")).toBeUndefined();
  });
  it("sends a name the user changed, trimmed", () => {
    expect(editedProjectName("  Gamma ", "Alpha", "Alpha")).toBe("Gamma");
  });
  it("ignores an empty name", () => {
    expect(editedProjectName("   ", "Alpha", "Alpha")).toBeUndefined();
  });
});
