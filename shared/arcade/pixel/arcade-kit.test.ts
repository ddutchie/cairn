import { describe, expect, it } from "vitest";
import { DEMO_DATA } from "./arcade-data";
import { NO_HUD } from "./hud";
import { makeModel } from "./models";
import { PixelPainter, type PixelBackend, type PixelSurface } from "./painter";
import { fnv1a } from "./hash";
import { HAPTICS } from "./sound";
import { TICKER_HOLD_END, TICKER_HOLD_START, TICKER_PX_PER_FRAME, inRect, shadeHex, tickerDuration, tickerOffset } from "./ui";
import { CARTRIDGES } from "../menu";
import { GAME_REGISTRY, isPlayableGameId, type PlayableGameId } from "../registry";

const noopBackend: PixelBackend<unknown, number> = {
  createSurface(width, height): PixelSurface<unknown, number> {
    let w = width, h = height;
    return {
      get W() { return w; },
      get H() { return h; },
      resize(nw, nh) { w = nw; h = nh; },
      clear() {},
      snapshot() { return 0; },
      toImage() { return null; },
      drawRect() {},
      drawStrokeRect() {},
      drawCircle() {},
      drawLine() {},
      drawImage() {},
      drawImageRect() {},
      drawSprite() {},
      drawStack() {},
      drawShadow() {},
      drawGlyphs() {},
      clipRect(_x, _y, _w, _h, fn) { fn(); },
    };
  },
  makeImage: () => ({}),
  makeAtlas: (model) => ({ model, image: {}, shadow: {} }),
};

describe("arcade shared kits", () => {
  it("inRect checks bounds with optional padding and shadeHex scales colors safely", () => {
    const r = { x: 10, y: 20, w: 30, h: 12 };
    expect(inRect(r, 10, 20)).toBe(true);
    expect(inRect(r, 39, 31)).toBe(true);
    expect(inRect(r, 40, 20)).toBe(false);
    expect(inRect(r, 40, 20, 2)).toBe(true);
    expect(inRect(r, 7, 20, 2)).toBe(false);
    expect(shadeHex("#804020", 0.5)).toBe("#402010");
    expect(shadeHex("#ffffff", 2)).toBe("#ffffff");
    expect(shadeHex("invalid", 0.5)).toBe("invalid");
  });

  it("bevelButton and bevelPanel emit multi-layer 3D bevels across chamfer, pill, and dome shapes", () => {
    const rects: { y: number; h: number; c: string }[] = [];
    const circles: { cx: number; cy: number; r: number; c: string; stroke?: boolean }[] = [];
    const spyBackend: PixelBackend<unknown, number> = {
      ...noopBackend,
      createSurface(w, h) {
        const base = noopBackend.createSurface(w, h);
        return {
          ...base,
          drawRect(_x, y, _w, rh, c) { rects.push({ y, h: rh, c }); },
          drawCircle(cx, cy, r, c, _a, stroke) { circles.push({ cx, cy, r, c, stroke }); },
        };
      },
    };
    class ProbePainter extends PixelPainter<unknown, number> {
      draw() {
        this.bevelPanel({ x: 10, y: 10, w: 80, h: 40 }, { bg: "#1a2844", border: "#4cc9f0", accentBar: "#4cc9f0", cut: 2 });
        this.bevelButton({ x: 14, y: 60, w: 72, h: 20 }, "PLAY", { shape: "chamfer", bg: "#205070", accent: "#ffb347", subLabel: "GO", keyBadge: "E" });
        this.bevelButton({ x: 14, y: 84, w: 60, h: 14 }, "LOCKED", { disabled: true });
        this.bevelButton({ x: 14, y: 102, w: 60, h: 16 }, "ON", { shape: "pill", active: true });
        this.bevelButton({ x: 14, y: 122, w: 36, h: 36 }, "CHOP", { shape: "dome", bg: "#245874", accent: "#52d1f7" });
        return this.snapshot();
      }
    }
    const p = new ProbePainter(spyBackend, 120, 170);
    p.draw();
    expect(rects.length).toBeGreaterThan(20);
    // Shaded bottom skirt color for "#205070" is shadeHex("#205070", 0.58)
    expect(rects.some((r) => r.c === shadeHex("#205070", 0.58))).toBe(true);
    // Embedded keycap badge uses bright ivory "#eef3fc"
    expect(rects.some((r) => r.c === "#eef3fc")).toBe(true);
    // Disabled button renders muted slate face "#222a3d"
    expect(rects.some((r) => r.c === "#222a3d")).toBe(true);
    // Dome button draws circular cap + coloured skirt circles
    expect(circles.some((c) => c.c === "#245874")).toBe(true);
    expect(circles.some((c) => c.c === shadeHex("#245874", 0.58))).toBe(true);
  });

  it("tickerDuration and tickerOffset scroll long messages cleanly after hold-start", () => {
    const short = "HI!";
    expect(tickerDuration(short, 96, 160)).toBe(160);
    expect(tickerOffset(short, 96, 80)).toBe(0);

    const long = "I'M NOT SUPERSTITIOUS, BUT I AM A LITTLE STITIOUS"; // 49 chars * 4 - 1 = 195px
    const dur = tickerDuration(long, 96, 160);
    expect(dur).toBe(TICKER_HOLD_START + Math.ceil((195 - 96) / TICKER_PX_PER_FRAME) + TICKER_HOLD_END);
    expect(tickerOffset(long, 96, 0)).toBe(0);
    expect(tickerOffset(long, 96, TICKER_HOLD_START)).toBe(0);
    expect(tickerOffset(long, 96, TICKER_HOLD_START + 20)).toBe(10);
    expect(tickerOffset(long, 96, dur)).toBe(195 - 96);
    expect(tickerOffset(long, 96, 10, true)).toBe(0);
    expect(tickerOffset(long, 96, dur - 10, true)).toBe(195 - 96);
    expect(tickerOffset(long, 96, dur + TICKER_HOLD_START + 20, false, true)).toBe(10);
  });

  it("fnv1a is deterministic", () => {
    expect(fnv1a("cairn")).toBe(fnv1a("cairn"));
    expect(fnv1a("cairn")).not.toBe(fnv1a("arcade"));
  });

  it("GAME_REGISTRY covers every non-office cartridge with uniform input & lifecycle", () => {
    const playableIds = CARTRIDGES.filter((c) => c.id !== "office").map((c) => c.id) as PlayableGameId[];
    expect(Object.keys(GAME_REGISTRY).sort()).toEqual([...playableIds].sort());
    expect(isPlayableGameId("office")).toBe(false);
    expect(isPlayableGameId("little-fire")).toBe(false);
    expect(isPlayableGameId("stacker")).toBe(true);

    for (const id of playableIds) {
      const { sim, renderer } = GAME_REGISTRY[id].create(noopBackend, {
        width: 233,
        height: 320,
        hud: NO_HUD,
        inputMode: "touch",
        best: 0,
        data: DEMO_DATA,
      });
      renderer.draw();
      sim.down(116, 160);
      sim.move(126, 160, 10, 0);
      sim.up();
      sim.cancel();
      sim.setKey("Space", true);
      sim.setKey("Space", false);
      renderer.resize(320, 320, NO_HUD);
      sim.step();
      renderer.draw();
      for (const ev of sim.events) {
        if (typeof ev === "string" && ev in HAPTICS) {
          expect(typeof HAPTICS[ev]).toBe("string");
        }
      }
    }
  });

  it("makeModel supports opt-in lit/AO shading, emissive bypass, and soft neighbor-tinted outlines", () => {
    const fn = (x: number, y: number, z: number) => {
      if (x === 1 && y === 1 && z === 1) return "#8fe0ff";
      if (x >= 1 && x <= 2 && y >= 1 && y <= 2 && z === 2) return "#a87a4c";
      return null;
    };
    const crisp = makeModel(4, 4, 3, fn);
    const soft = makeModel(4, 4, 3, fn, { outline: "soft", shading: "lit", emissive: new Set(["#8fe0ff"]) });

    // Empty border cell next to (1,1,1): crisp has opaque dark ink; soft is semi-transparent.
    const edgeIdx = ((1 + 1) * crisp.w + (0 + 1)) * 4;
    expect(crisp.outline[1][edgeIdx + 3]).toBe(255);
    expect(soft.outline[1][edgeIdx + 3]).toBeGreaterThan(0);
    expect(soft.outline[1][edgeIdx + 3]).toBeLessThan(255);

    // Emissive voxel stays brighter than occluded flat shading despite block above at z=2.
    const vIdx = ((1 + 1) * crisp.w + (1 + 1)) * 4;
    expect(soft.layers[1][vIdx]).toBeGreaterThan(crisp.layers[1][vIdx]);
  });
});
