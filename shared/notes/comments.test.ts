import { describe, expect, it } from "vitest";
import { stripComments } from "./comments";
import { toggleCheckboxInSource } from "./markdown";
import { linksToTitle } from "./wikilinks";

describe("stripComments", () => {
  it("removes inline and block comments, keeping line numbers", () => {
    expect(stripComments("a %%secret%% b")).toBe("a  b");
    expect(stripComments("a\n%%\nsecret\n%%\nb")).toBe("a\n\n\n\nb");
    expect(stripComments("%%secret%% after")).toBe("after");
  });

  it("leaves code and a lone %% alone", () => {
    const code = "`%%x%%`\n```\n%%y%%\n```";
    expect(stripComments(code)).toBe(code);
    expect(stripComments("100%% sure")).toBe("100%% sure");
    expect(stripComments("%%\nunclosed")).toBe("%%\nunclosed");
  });

  it("does not count commented-out checkboxes when ticking one", () => {
    const src = "%%\n- [ ] hidden\n%%\n- [ ] shown %%- [ ]%%";
    expect(toggleCheckboxInSource(src, 0)).toBe("%%\n- [ ] hidden\n%%\n- [x] shown %%- [ ]%%");
  });
});

describe("comments and code", () => {
  it("leaves indented, long-fenced and multi-backtick code alone", () => {
    for (const code of ["    %%literal%%", "````\n```\n%%literal%%\n````", "``a ` %%literal%% b``", "`one\n%%literal%%`"]) {
      expect(stripComments(code)).toBe(code);
    }
  });

  it("still removes comments from indented list content", () => {
    expect(stripComments("- item\n\n    more %%secret%%")).toBe("- item\n\n    more ");
  });

  it("ticks a box whose brackets held a comment", () => {
    expect(toggleCheckboxInSource("- [%%x%% ] task", 0)).toBe("- [%%x%%x] task");
  });
});

describe("linksToTitle", () => {
  it("does not also count the alias reading when the whole title exists", () => {
    const exists = (t: string) => t === "home | docs";
    expect(linksToTitle("[[Home | Docs]]", "Home", exists)).toBe(false);
    expect(linksToTitle("[[Home | Docs]]", "Home | Docs", exists)).toBe(true);
    expect(linksToTitle("[[Home | Docs]]", "Home")).toBe(true);
  });
});
