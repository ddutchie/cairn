import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterAll, describe, expect, it, vi } from "vitest";

const userData = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-voice-"));
vi.mock("electron", () => ({ app: { getPath: () => userData } }));

const { isPackReady, MOONSHINE_MODEL, MOONSHINE_REVISION, sttCacheDir } = await import("./assets");

afterAll(() => fs.rmSync(userData, { recursive: true, force: true }));

describe("listening pack", () => {
  it("asks for a new download when the cached model isn't the pinned one", () => {
    fs.mkdirSync(sttCacheDir(), { recursive: true });
    const marker = path.join(sttCacheDir(), ".ready");
    fs.writeFileSync(marker, MOONSHINE_MODEL); // what builds before the pin wrote
    expect(isPackReady("listening")).toBe(false);
    fs.writeFileSync(marker, `${MOONSHINE_MODEL}@${MOONSHINE_REVISION}`);
    expect(isPackReady("listening")).toBe(true);
  });
});
