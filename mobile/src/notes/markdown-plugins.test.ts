import { describe, expect, it } from "vitest";
import { calloutPlugin, detailsPlugin, emojiPlugin, mathPlugin } from "./markdown-plugins";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const MarkdownIt = require("markdown-it");

const md = new MarkdownIt({ breaks: true }).use(calloutPlugin).use(mathPlugin).use(detailsPlugin).use(emojiPlugin);
const tokens = (src: string): any[] => md.parse(src, {});
const types = (src: string) => tokens(src).flatMap((t) => [t.type, ...(t.children ?? []).map((c: any) => c.type)]);

describe("mobile markdown plugins", () => {
  it("keeps a formatted callout title whole", () => {
    const out = tokens("> [!tip]- A **bold** title\n> body");
    expect(out[0].meta.callout).toEqual({ type: "tip", title: "A bold title" });
    expect(out[2].content).toBe("body");
  });

  it("treats only $$ as math", () => {
    expect(types("from $5 to $10")).not.toContain("math_inline");
    expect(types("inline $$x^2$$ here")).toContain("math_inline");
    expect(types("$$a$$ then text")).toContain("math_inline");
    expect(types("$$\nx^2\n$$")).toContain("math_block");
  });

  it("wraps the markdown inside <details>", () => {
    const out = tokens("<details>\n<summary>More</summary>\n\n- [ ] inside\n\n</details>\n\nafter");
    expect(out[0].type).toBe("details_open");
    expect(out[0].meta.details).toEqual({ title: "More", open: false });
    expect(out.map((t) => t.type)).toEqual(expect.arrayContaining(["bullet_list_open", "details_close"]));
    expect(out.at(-2).content).toBe("after");
  });

  it("shows emoji codes in prose only", () => {
    const [, inline] = tokens(":rocket: `:rocket:`");
    expect(inline.children.map((c: any) => c.content).join("")).toBe("🚀 :rocket:");
  });

  it("leaves an unclosed <details> as text", () => {
    expect(types("<details>\ntext")).not.toContain("details_open");
  });
});

describe("mobile markdown plugins and code", () => {
  it("ignores details tags inside a code block", () => {
    const out = types("<details>\n<summary>A</summary>\n\n```html\n<details>\n```\n\n</details>\n\nafter");
    expect(out.filter((t) => t === "details_close")).toHaveLength(1);
  });

  it("keeps $$a$$ followed by text inline", () => {
    expect(types("$$a$$ and $$b$$")).not.toContain("math_block");
    expect(types("$$a$$")).toContain("math_block");
  });
});
