import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterAll, describe, expect, it, vi } from "vitest";

const userData = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-voice-"));
vi.mock("electron", () => ({ app: { getPath: () => userData, isPackaged: false } }));
process.env.CAIRN_VOICE_ENGINE = "kokoro";

const { isPackReady, kokoroDir, MOONSHINE_MODEL, MOONSHINE_REVISION, packStatus, sttCacheDir } = await import("./assets");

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

describe("natural voice pack (Kokoro)", () => {
  it("offers the faster model as an update where an earlier one is installed", () => {
    expect(packStatus("speech")).toMatchObject({ engine: "kokoro", state: "missing" });
    expect(packStatus("speech").update).toBeUndefined();
    fs.mkdirSync(path.join(kokoroDir(), "onnx"), { recursive: true });
    fs.writeFileSync(path.join(kokoroDir(), "onnx", "model_quantized.onnx"), "old");
    // What earlier versions wrote once their files checked out: just the revision.
    fs.writeFileSync(path.join(kokoroDir(), ".verified"), "1939ad2a8e416c0acfeecc08a694d14ef25f2231");
    expect(isPackReady("speech")).toBe(false);
    expect(packStatus("speech")).toMatchObject({ state: "missing", update: true, approxMb: 332 });
  });
});
