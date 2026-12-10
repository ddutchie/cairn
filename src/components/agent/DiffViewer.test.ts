import { describe, expect, it } from "vitest";
import { diffKeyMatchesPath } from "./DiffViewer";

describe("diffKeyMatchesPath", () => {
  it("matches a repo-relative key to an absolute or relative path", () => {
    expect(diffKeyMatchesPath("src/a.ts", "/home/me/repo/src/a.ts")).toBe(true);
    expect(diffKeyMatchesPath("src/a.ts", "src/a.ts")).toBe(true);
    expect(diffKeyMatchesPath("src/a.ts", "C:\\repo\\src\\a.ts")).toBe(true);
  });
  it("does not match a different file with the same ending", () => {
    expect(diffKeyMatchesPath("a.ts", "/repo/src/ba.ts")).toBe(false);
    expect(diffKeyMatchesPath("src/a.ts", "/repo/lib/a.ts")).toBe(false);
  });
});
