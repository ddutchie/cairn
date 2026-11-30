import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_ARCADE_FX, arcadeFx, parseArcadeFx, setArcadeFx, vignetteFor } from "./fx-settings";

afterEach(() => setArcadeFx(DEFAULT_ARCADE_FX));

describe("arcade visual effect settings", () => {
  it("parses saved JSON or objects, falling back per field", () => {
    expect(parseArcadeFx(null)).toEqual(DEFAULT_ARCADE_FX);
    expect(parseArcadeFx("not json")).toEqual(DEFAULT_ARCADE_FX);
    expect(parseArcadeFx('{"vignette":"off","bloom":false}')).toEqual({ ...DEFAULT_ARCADE_FX, vignette: "off", bloom: false });
    expect(parseArcadeFx({ vignette: "huge", grain: "yes", weather: false })).toEqual({ ...DEFAULT_ARCADE_FX, weather: false });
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
