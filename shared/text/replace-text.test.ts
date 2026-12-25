import { describe, expect, it } from "vitest";
import { replaceText } from "./replace-text";

const replace = (source: string, from: string, to: string, all?: boolean) => replaceText(source, from, to, all).text;

describe("replaceText", () => {
  it("replaces an exact match literally", () => {
    expect(replace("a b c", "b", "$& $1")).toBe("a $& $1 c");
    expect(replace("a b", "a ", "")).toBe("b");
    expect(replace("x x x", "x", "yy", true)).toBe("yy yy yy");
    expect(replace("aaa", "aa", "b", true)).toBe("ba");
  });

  it("counts matches and changes nothing when there is not exactly one", () => {
    expect(replaceText("x x", "x", "y")).toEqual({ text: "x x", count: 2 });
    expect(replaceText("abc", "z", "y")).toEqual({ text: "abc", count: 0 });
    expect(replaceText("abc", "", "y")).toEqual({ text: "abc", count: 0 });
  });

  it("matches across Windows line endings and writes the same ones", () => {
    expect(replace("one\r\ntwo\r\nthree\r\n", "one\ntwo", "1\n1b\n2")).toBe("1\r\n1b\r\n2\r\nthree\r\n");
    expect(replace("one\r\ntwo\r\n", "two", "2a\n2b")).toBe("one\r\n2a\r\n2b\r\n");
    expect(replace("one\r\ntwo\r\n", "one\r\ntwo", "1\r\n2")).toBe("1\r\n2\r\n");
    expect(replace("one\ntwo\n", "one\r\ntwo", "1\r\n2")).toBe("1\n2\n");
    expect(replace("one\r\ntwo\r\n", "one\n", "")).toBe("two\r\n");
  });

  it("keeps unchanged lines as they are in a file with mixed endings", () => {
    expect(replace("a\nb\r\nc\n", "a\nb\nc", "a\nb\nC")).toBe("a\nb\r\nC\n");
  });

  it("matches curly quotes, dashes and hard spaces, keeping those it does not change", () => {
    expect(replace("It’s “done” – ok\n", "It's \"done\" - ok", "It's \"done\" - great")).toBe("It’s “done” – great\n");
    expect(replace("10\u00A0km away", "10 km", "12 km")).toBe("12\u00A0km away");
  });

  it("prefers an exact match over a similar one, and can change only the quotes", () => {
    expect(replace("“a” \"a\"", "\"a\"", "b")).toBe("“a” b");
    expect(replace("“a”", "“a”", "\"a\"")).toBe("\"a\"");
  });

  it("keeps characters outside the basic plane intact", () => {
    expect(replace("🎉 “hi” 🎉", "🎉 \"hi\"", "🎊 \"hi\"")).toBe("🎊 “hi” 🎉");
  });
});
