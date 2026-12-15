import { afterEach, describe, expect, it } from "vitest";
import { activeResolutionMode, arcadeFx, arcadeScreenScale, capCrisp, renderScale, res3dScale, resolutionModes, setArcadeScreenScale, subscribeArcadeScreenScale, toggleTaaPatch, DEBUG3D_GROUPS, METAL_ONLY_DEBUG3D, DEBUG3D_VIEWS, DEFAULT_ARCADE_FX, DESKTOP_ARCADE_FX, parseArcadeFx, PHONE_MAX_CRISP, setArcadeFx, vignetteFor } from "./fx-settings";

afterEach(() => setArcadeFx(DEFAULT_ARCADE_FX));

describe("arcade visual effect settings", () => {
  it("lists every WebGL debug view in exactly one menu group", () => {
    const listed = DEBUG3D_GROUPS.flatMap((g) => g.views.map(([v]) => v));
    // The Metal-only views (GI probes, specular occlusion) are listed by the Metal menus instead.
    const metalOnly = METAL_ONLY_DEBUG3D.map(([v]) => v);
    expect([...listed].sort()).toEqual(DEBUG3D_VIEWS.filter((v) => !metalOnly.includes(v)).sort());
  });

  it("parses saved JSON or objects, falling back per field", () => {
    expect(parseArcadeFx(null)).toEqual(DEFAULT_ARCADE_FX);
    // Desktop defaults to crisp 4×, but a saved Off stays off on either host.
    expect(parseArcadeFx(null, DESKTOP_ARCADE_FX).crisp).toBe(4);
    expect(parseArcadeFx({ crisp: 0 }, DESKTOP_ARCADE_FX).crisp).toBe(0);
    expect(parseArcadeFx({ crisp: false }, DESKTOP_ARCADE_FX).crisp).toBe(0);
    // Phones default to TAAU 67%; desktop uses Crisp 4× without upscaling. A saved choice wins.
    expect(parseArcadeFx(null).taa).toBe(true);
    expect(parseArcadeFx(null).upscale).toBe(true);
    expect(parseArcadeFx(null).res3d).toBe("full");
    expect(parseArcadeFx(null, DESKTOP_ARCADE_FX).taa).toBe(false);
    expect(parseArcadeFx(null, DESKTOP_ARCADE_FX).upscale).toBe(false);
    expect(parseArcadeFx({ taa: false }).taa).toBe(false);
    expect(parseArcadeFx({ crisp: true }).crisp).toBe(2);
    expect(parseArcadeFx({}).crisp).toBe(3);
    expect(parseArcadeFx("not json")).toEqual(DEFAULT_ARCADE_FX);
    expect(parseArcadeFx('{"vignette":"off","bloom":false}')).toEqual({ ...DEFAULT_ARCADE_FX, vignette: "off", bloom: false });
    expect(parseArcadeFx({ vignette: "huge", grain: "yes", weather: false })).toEqual({ ...DEFAULT_ARCADE_FX, weather: false });
  });

  it("carries the old FPS and Profiler HUD switches into the performance overlay", () => {
    expect(parseArcadeFx({ showFps: true })).toMatchObject({ perfOverlay: true, perfOpen: false });
    expect(parseArcadeFx({ profHud: true })).toMatchObject({ perfOverlay: true, perfOpen: true });
    expect(parseArcadeFx({ showFps: false, profHud: false })).toMatchObject({ perfOverlay: false, perfOpen: false });
    expect(parseArcadeFx({ perfOverlay: false, showFps: true }).perfOverlay).toBe(false);
  });

  it("defaults to a soft vignette and scales the game's strength by level", () => {
    expect(arcadeFx().vignette).toBe("soft");
    expect(vignetteFor(1)).toBeCloseTo(0.45);
    setArcadeFx({ vignette: "strong" });
    expect(vignetteFor(1.1)).toBeCloseTo(1.1);
    setArcadeFx({ vignette: "off" });
    expect(vignetteFor(1.1)).toBe(0);
  });
});

describe("capCrisp", () => {
  it("lowers a Crisp above the cap and leaves lower settings alone", () => {
    expect(capCrisp({ crisp: 4 }, 2).crisp).toBe(2);
    expect(capCrisp({ crisp: 2 }, 2).crisp).toBe(2);
    expect(capCrisp({ crisp: 0 }, 2).crisp).toBe(0);
    expect(capCrisp({ bloom: false }, 2)).toEqual({ bloom: false });
  });

  it("lets a phone play 4x", () => {
    expect(capCrisp({ crisp: 4 }, PHONE_MAX_CRISP).crisp).toBe(4);
  });
});

describe("res3d", () => {
  it("reads the old Full-res switch as Full", () => {
    expect(parseArcadeFx({ fullRes: true }).res3d).toBe("full");
    expect(parseArcadeFx({ fullRes: false }).res3d).toBe("game");
    expect(parseArcadeFx({ res3d: "double" }).res3d).toBe("double");
  });

  it("never asks for finer 3D pixels than Crisp renders", () => {
    expect(res3dScale("double", 4)).toBe(2);
    expect(res3dScale("double", 2)).toBe(2);
    expect(res3dScale("full", 4)).toBe(4);
    expect(res3dScale("full", 0)).toBe(1);
    expect(res3dScale("game", 4)).toBe(1);
  });
});

describe("renderScale", () => {
  it("renders 1.5x smaller per side when upscaling with TAA, and only then", () => {
    expect(renderScale({ crisp: 4, upscale: true, taa: true })).toBeCloseTo(4 / 1.5);
    expect(renderScale({ crisp: 3, upscale: true, taa: true })).toBe(2);
    expect(renderScale({ crisp: 2, upscale: true, taa: true })).toBeCloseTo(2 / 1.5);
    // Rebuilding to a screen smaller than Crisp (Crisp 3 on a Steam Deck at 2x).
    expect(renderScale({ crisp: 3, upscale: true, taa: true }, 2)).toBeCloseTo(2 / 1.5);
    expect(renderScale({ crisp: 3, upscale: false, taa: true }, 2)).toBe(3);
    expect(renderScale({ crisp: 4, upscale: true, taa: false })).toBe(4);
    expect(renderScale({ crisp: 0, upscale: true, taa: true })).toBe(1);
    expect(renderScale({ crisp: 4, upscale: false, taa: true })).toBe(4);
  });
});

describe("resolutionModes", () => {
  it("lists Pixel, TAAU 67%, Native, and supersampling steps above the display scale", () => {
    expect(resolutionModes(2).map((m) => m.id)).toEqual(["pixel", "taau", "native", "super1.5", "super2"]);
    expect(resolutionModes(3).map((m) => m.id)).toEqual(["pixel", "taau", "native", "super1.5"]);
    expect(resolutionModes(4).map((m) => m.id)).toEqual(["pixel", "taau", "native"]);
  });

  it("matches the active mode only when res3d is full and returns null for unmatched configs", () => {
    expect(activeResolutionMode({ crisp: 0, res3d: "game", upscale: false, taa: true }, 2)?.id).toBe("pixel");
    expect(activeResolutionMode({ crisp: 4, res3d: "full", upscale: true, taa: true }, 2)?.id).toBe("taau");
    expect(activeResolutionMode({ crisp: 2, res3d: "full", upscale: false, taa: true }, 2)?.id).toBe("native");
    expect(activeResolutionMode({ crisp: 3, res3d: "full", upscale: false, taa: true }, 2)?.id).toBe("super1.5");
    expect(activeResolutionMode({ crisp: 4, res3d: "full", upscale: false, taa: true }, 2)?.id).toBe("super2");
    // Unmatched legacy/sub-native settings do not masquerade as Native.
    expect(activeResolutionMode({ crisp: 2, res3d: "double", upscale: false, taa: true }, 2)).toBeNull();
    expect(activeResolutionMode({ crisp: 4, res3d: "double", upscale: true, taa: true }, 2)).toBeNull();
    expect(activeResolutionMode({ crisp: 2, res3d: "full", upscale: false, taa: true }, 3)).toBeNull();
    expect(activeResolutionMode({ crisp: 3, res3d: "full", upscale: false, taa: true }, 3)?.id).toBe("native");
  });

  it("drops TAAU cleanly back to Native when Temporal AA is turned off, without touching Pixel", () => {
    expect(toggleTaaPatch({ crisp: 4, taa: true, upscale: true }, 2)).toEqual({
      taa: false,
      upscale: false,
      crisp: 2,
      res3d: "full",
    });
    // Saved crisp: 0 with stale upscale: true stays Pixel when AA is disabled.
    expect(toggleTaaPatch({ crisp: 0, taa: true, upscale: true }, 2)).toEqual({ taa: false });
    expect(toggleTaaPatch({ crisp: 2, taa: true, upscale: false }, 2)).toEqual({ taa: false });
    expect(toggleTaaPatch({ crisp: 2, taa: false, upscale: false }, 2)).toEqual({ taa: true });
  });

  it("notifies screen-scale listeners only when scale changes", () => {
    let calls = 0;
    const unsub = subscribeArcadeScreenScale(() => {
      calls += 1;
    });
    setArcadeScreenScale(3);
    expect(arcadeScreenScale()).toBe(3);
    expect(calls).toBe(1);
    setArcadeScreenScale(3);
    expect(calls).toBe(1);
    setArcadeScreenScale(0);
    unsub();
  });
});
