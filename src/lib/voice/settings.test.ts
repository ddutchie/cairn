import { describe, expect, it, vi } from "vitest";

let saved: unknown = null;
vi.mock("@/lib/storage", () => ({ storage: { get: () => saved, set: () => true } }));

describe("voice settings", () => {
  it("reads the engine stored by earlier versions as the natural voice", async () => {
    saved = { enabled: true, engine: "kokoro", voice: "af_bella" };
    vi.resetModules();
    const { getVoiceSettings } = await import("./settings");
    expect(getVoiceSettings()).toMatchObject({ engine: "natural", voice: "af_bella" });
  });

  it("keeps a Phonon voice and the system voice", async () => {
    saved = { engine: "system", voice: "Freya" };
    vi.resetModules();
    const { getVoiceSettings } = await import("./settings");
    expect(getVoiceSettings()).toMatchObject({ engine: "system", voice: "Freya" });
  });

  it("drops a voice neither engine has", async () => {
    saved = { voice: "nobody" };
    vi.resetModules();
    const { getVoiceSettings } = await import("./settings");
    expect(getVoiceSettings()).toMatchObject({ engine: "natural", voice: "af_heart" });
  });
});
