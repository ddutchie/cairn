import { describe, expect, it } from "vitest";
import { stripComments } from "./comments";
import { toggleCheckboxInSource } from "./markdown";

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
