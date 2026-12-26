import { describe, expect, it } from "vitest";
import { fitScreen } from "./screen-fit";

const grid = (w: number, h: number, dpr = 1) => {
  const f = fitScreen(w, h, dpr);
  return `${f.gw}x${f.gh}@${f.k}`;
};

describe("fitScreen", () => {
  it("fits common screens at a whole number of device pixels per game pixel", () => {
    expect(grid(1280, 800)).toBe("640x400@2"); // Steam Deck
    expect(grid(1280, 720)).toBe("640x360@2");
    expect(grid(1920, 1080)).toBe("640x360@3");
    expect(grid(1536, 864, 1.25)).toBe("640x360@3"); // 1080p at 125%
    expect(grid(2560, 1440)).toBe("640x360@4");
    expect(grid(3840, 2160)).toBe("548x308@7"); // 4K: 12 rows under beats 40 over
    expect(grid(2560, 1440, 2)).toBe("568x320@9"); // 5K iMac / Studio Display
    expect(grid(1512, 982, 2)).toBe("504x327@6"); // MacBook Pro 14
    expect(grid(1728, 1117, 2)).toBe("493x319@7"); // MacBook Pro 16
    expect(grid(3440, 1440)).toBe("860x360@4"); // ultrawide
  });

  it("fills a whole-number screen edge to edge", () => {
    const deck = fitScreen(1280, 800, 1);
    expect(deck).toMatchObject({ exact: true, cssW: 1280, cssH: 800, left: 0, top: 0, cssScale: 2 });
  });

  it("centres a leftover on whole device pixels", () => {
    const f = fitScreen(1512, 982, 2); // 3024×1964 device; 504×327 at 6 = 3024×1962
    expect(f.cssW * 2).toBe(3024);
    expect(f.cssH * 2).toBe(1962);
    expect(f.top * 2).toBe(1);
    expect(Number.isInteger(f.left * 2) && Number.isInteger(f.top * 2)).toBe(true);
  });

  it("boxes in a grid past the widest it allows", () => {
    const f = fitScreen(5120, 1440, 1);
    expect(f.gw).toBe(960);
    expect(f.k).toBe(4);
    expect(f.left).toBe((5120 - 960 * 4) / 2);
  });

  it("prefers a little over the design height to a little under", () => {
    // 1440 rows: 360 at 4× (40 over) beats 288 at 5× (32 under).
    expect(fitScreen(2560, 1440, 1).gh).toBe(360);
    // A short window still goes under rather than doubling the rows.
    expect(grid(900, 600)).toBe("450x300@2");
  });

  it("fits portrait phones by width", () => {
    expect(grid(390, 844, 3)).toBe("234x506@5");
  });

  it("falls back to a fractional fit when no whole number fits", () => {
    const f = fitScreen(400, 250, 1);
    expect(f.exact).toBe(false);
    expect(f.gh).toBe(320);
    expect(f.k).toBeCloseTo(250 / 320);
  });
});
