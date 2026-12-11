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
  it("with the diff's folder, only matches absolute paths in a repository that holds it", () => {
    expect(diffKeyMatchesPath("a.ts", "/repo/a.ts", "/repo")).toBe(true);
    expect(diffKeyMatchesPath("app/a.ts", "/repo/app/a.ts", "/repo/app")).toBe(true);
    expect(diffKeyMatchesPath("index.ts", "/repo/src/lib/index.ts", "/repo")).toBe(false);
    expect(diffKeyMatchesPath("src/x.ts", "/repo/packages/a/src/x.ts", "/repo")).toBe(false);
    expect(diffKeyMatchesPath("a.ts", "/wt/a.ts", "/repo")).toBe(false);
    expect(diffKeyMatchesPath("a.ts", "C:\\repo\\a.ts", "C:\\repo")).toBe(true);
  });
});
