import { describe, expect, it } from "vitest";
import { readDropboxCallback } from "./dropbox-callback";

describe("readDropboxCallback", () => {
  it("takes the code when the state matches this sign-in", () => {
    expect(readDropboxCallback("cairn://oauth/callback?code=abc&state=s1", "s1")).toEqual({ kind: "code", code: "abc" });
  });

  it("refuses a code meant for another sign-in", () => {
    expect(readDropboxCallback("cairn://oauth/callback?code=abc&state=other", "s1")).toEqual({ kind: "mismatch" });
    expect(readDropboxCallback("cairn://oauth/callback?code=abc", "s1")).toEqual({ kind: "mismatch" });
  });

  it("treats a refusal or an unrelated link as cancelled", () => {
    expect(readDropboxCallback("cairn://oauth/callback?error=access_denied&state=s1", "s1")).toEqual({ kind: "cancelled" });
    expect(readDropboxCallback("cairn://note/123", "s1")).toEqual({ kind: "cancelled" });
  });
});
