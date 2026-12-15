import { expect, it } from "vitest";
import { decodeClip } from "./decode-clip";

it("rejects malformed clips instead of rendering garbage", () => {
  expect(() => decodeClip("abc")).toThrow();
  expect(() => decodeClip("zz")).toThrow();
  expect(decodeClip("ff").pcm).toHaveLength(1);
});
