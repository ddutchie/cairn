import { describe, expect, it } from "vitest";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { mulberry32 } from "@cairn/shared/arcade/pixel/terrain";
import { BOARDS, BreakoutSim, LIVES, MAX_COLS, MIN_COLS, ROWS } from "@cairn/shared/arcade/breakout/sim";
import { BreakoutRenderer } from "@cairn/shared/arcade/breakout/render";
import type { Model } from "@cairn/shared/arcade/pixel/models";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import { isRunOver } from "@cairn/shared/arcade/pixel/results";
import { PAD_W } from "@cairn/shared/arcade/breakout/models";
import { INK } from "@cairn/shared/arcade/pixel/painter";

function started(width = 180, seed = 1) {
  const sim = new BreakoutSim({ width, height: 320, rand: mulberry32(seed) });
  sim.tap();
  return sim;
}

describe("breakout", () => {
  it("fits the grid to the playfield", () => {
    expect(started(180).cols).toBe(MIN_COLS);
    expect(started(600).cols).toBe(MAX_COLS);
    const sim = started(180);
    expect(sim.bricks).toHaveLength(ROWS * MIN_COLS);
    for (const b of sim.bricks) {
      expect(b.x - 13).toBeGreaterThanOrEqual(sim.left);
      expect(b.x + 13).toBeLessThanOrEqual(sim.right);
    }
  });

  it("moves the live bricks down when the HUD lowers the ceiling", () => {
    const sim = started(180);
    sim.bricks.splice(0, 3);
    const ys = sim.bricks.map((b) => b.y);
    sim.resize(180, 320, { ...NO_HUD, top: 40 });
    expect(sim.bricks).toHaveLength(ys.length);
    sim.bricks.forEach((b, i) => expect(b.y).toBe(ys[i] + 40));
    // Same HUD again: nothing moves.
    sim.resize(180, 320, { ...NO_HUD, top: 40 });
    sim.bricks.forEach((b, i) => expect(b.y).toBe(ys[i] + 40));
  });

  it("keeps the ball out of the side rail", () => {
    const sim = new BreakoutSim({ width: 240, height: 320, hud: { ...NO_HUD, right: 30 }, rand: mulberry32(2) });
    expect(sim.right).toBe(210);
    sim.tap();
    sim.tap();
    sim.bricks = [];
    Object.assign(sim.ball, { x: 200, y: 200, vx: 3, vy: 0.2 });
    let bounced = false;
    for (let i = 0; i < 20; i++) {
      sim.step();
      expect(sim.ball.x + 2).toBeLessThanOrEqual(210);
      if (sim.ball.vx < 0) bounced = true;
    }
    expect(bounced).toBe(true);
  });

  it("waits on the paddle until a tap, then breaks bricks", () => {
    const sim = started();
    expect(sim.ball.stuck).toBe(true);
    for (let i = 0; i < 30; i++) sim.step();
    expect(sim.ball.stuck).toBe(true);
    sim.tap();
    expect(sim.ball.stuck).toBe(false);
    let broke = 0;
    for (let i = 0; i < 4000 && sim.state === "play"; i++) {
      sim.aim(sim.ball.x + 4);
      sim.step();
      broke += sim.events.filter((e) => e === "brick" || e === "streak").length;
      sim.events.length = 0;
    }
    expect(broke).toBeGreaterThan(5);
    expect(sim.score).toBeGreaterThanOrEqual(broke);
    expect(sim.best).toBe(sim.score);
  });

  it("wins on an empty board and loses when the ball drops", () => {
    const sim = started();
    sim.tap();
    while (sim.bricks.length) sim.breakBrick(sim.bricks.shift()!);
    expect(sim.state).toBe("win");
    expect(sim.events).toContain("win");

    const lost = started();
    const drop = () => {
      lost.tap();
      Object.assign(lost.ball, { x: 10, y: 330, vx: 0, vy: 3 });
      lost.aim(170);
      lost.step();
    };
    for (let left = LIVES - 1; left > 0; left--) {
      drop();
      expect(lost.state).toBe("play");
      expect(lost.lives).toBe(left);
      expect(lost.ball.stuck).toBe(true);
    }
    drop();
    expect(lost.state).toBe("over");
    for (let i = 0; i < 41; i++) lost.step();
    lost.tap();
    expect(lost.state).toBe("play");
    expect(lost.lives).toBe(LIVES);
    expect(lost.terrainGen).toBe(2);
  });

  it("carries score and balls to the next board, which has a new shape", () => {
    const sim = started(240);
    const wall = sim.bricks.length;
    sim.lives = 2;
    while (sim.bricks.length) sim.breakBrick(sim.bricks.shift()!);
    const score = sim.score;
    for (let i = 0; i < 41; i++) sim.step();
    sim.tap();
    expect(sim.boardName).toBe(BOARDS[1].name);
    expect(sim.bricks.length).toBeLessThan(wall);
    expect([sim.score, sim.lives]).toEqual([score, 2]);
  });

  it("makes high-priority bricks tough, and catches capsules", () => {
    const sim = new BreakoutSim({ width: 180, height: 320, rand: mulberry32(1), labels: [{ label: "A", kind: "card", high: true }] });
    sim.tap();
    expect(sim.bricks.every((b) => b.hp === 2)).toBe(true);
    sim.tap();
    sim.drops.push({ x: sim.pad.x, y: sim.padY - 4, kind: "wide" });
    sim.step();
    expect(sim.padW).toBeGreaterThan(PAD_W);
    // Multi-ball spawns a 2nd live ball when at least one ball is active
    sim.collect("life");
    expect(sim.balls).toHaveLength(2);
    // Smashing goes straight through a two-hit brick.
    sim.collect("smash");
    const br = sim.bricks[sim.bricks.length - 1];
    const count = sim.bricks.length;
    Object.assign(sim.ball, { x: br.x, y: br.y + 6, vx: 0, vy: -2 });
    sim.step();
    expect(sim.bricks.length).toBeLessThan(count);
    expect(sim.ball.vy).toBeLessThan(0);
  });

  it("fixes crack bounce teleport, enforces min |vx|, multiplies streaks, keeps PYRAMID row 0, and suppresses mid-run RunResults", () => {
    // PYRAMID row 0 is non-empty even at MIN_COLS = 6
    const pyramid = BOARDS[1];
    let topRowCount = 0;
    for (let c = 0; c < MIN_COLS; c++) if (pyramid.has(0, c, MIN_COLS)) topRowCount++;
    expect(topRowCount).toBeGreaterThan(0);

    // 2-HP crack pushes clear along collision axis rather than warping across the brick
    const sim = new BreakoutSim({ width: 180, height: 320, rand: mulberry32(3), labels: [{ label: "A", kind: "card", high: true }] });
    sim.tap();
    sim.tap();
    const target = sim.bricks[sim.bricks.length - 1];
    Object.assign(sim.ball, { x: target.x, y: target.y + 4, vx: 0, vy: -2 });
    sim.step();
    expect(target.hp).toBe(1);
    expect(sim.ball.y).toBeGreaterThan(target.y); // bounced back downward cleanly
    expect(Math.abs(sim.ball.vx)).toBeGreaterThan(0.3); // min |vx| prevents vertical trap

    // Streak multiplier >= 3 doubles points; win != runEnded until over
    sim.bricks = [
      { x: 50, y: 80, kind: "note", label: "N1", ph: 0, hp: 1 },
      { x: 80, y: 80, kind: "note", label: "N2", ph: 0, hp: 1 },
      { x: 110, y: 80, kind: "note", label: "N3", ph: 0, hp: 1 },
    ];
    sim.score = 0;
    sim.streak = 0;
    while (sim.bricks.length) sim.breakBrick(sim.bricks.shift()!);
    expect(sim.score).toBe(1 + 1 + 2);
    expect(sim.state).toBe("win");
    expect(isRunOver(sim)).toBe(false);
    sim.state = "over";
    expect(isRunOver(sim)).toBe(true);
  });

  it("draws visible walls on the ball bounds, even inside a Duo side-rail gap", () => {
    type Rect = { x: number; y: number; w: number; h: number; color: string; alpha?: number };
    const seen: Rect[] = [];
    const rec: PixelBackend<unknown, number> = {
      createSurface(width: number, height: number): PixelSurface<unknown, number> {
        let w = width, h = height;
        return {
          get W() { return w; },
          get H() { return h; },
          resize(nw: number, nh: number) { w = nw; h = nh; },
          clear() {},
          snapshot: () => 1,
          toImage: () => null,
          drawRect(x: number, y: number, ww: number, hh: number, color: string, alpha?: number) {
            seen.push({ x, y, w: ww, h: hh, color, alpha });
          },
          drawStrokeRect() {}, drawCircle() {}, drawLine() {},
          drawImage() {}, drawImageRect() {}, drawTintedImage() {}, drawSprite() {},
          drawStack() {}, drawShadow() {}, drawGlyphs() {},
          clipRect(_x: number, _y: number, _w: number, _h: number, fn: () => void) { fn(); },
        };
      },
      makeImage: () => ({}),
      makeAtlas: (model: Model) => ({ model, image: {}, shadow: {} }),
    };
    // Duo-like side rail: the bounce wall sits well inside the screen edge.
    const sim = new BreakoutSim({ width: 320, height: 320, hud: { ...NO_HUD, right: 30 }, rand: mulberry32(3) });
    sim.tap();
    const renderer = new BreakoutRenderer(rec, sim);
    renderer.draw();
    const has = (x: number, y: number, color: string) =>
      seen.some((r) => r.x === x && r.y === y && r.color === color);
    // Left strip + bright inner edge on the bounce plane.
    expect(has(sim.left - 3, sim.ceiling, INK)).toBe(true);
    expect(has(sim.left - 1, sim.ceiling, "#c7e4ff")).toBe(true);
    // Right wall floats in the rail gap, far from the screen edge.
    expect(sim.W - sim.right).toBeGreaterThan(10);
    expect(has(sim.right, sim.ceiling, INK)).toBe(true);
    expect(has(sim.right, sim.ceiling, "#c7e4ff")).toBe(true);
    // Ceiling strip + bright lower edge.
    expect(has(sim.left - 3, sim.ceiling - 3, INK)).toBe(true);
    expect(has(sim.left - 3, sim.ceiling - 1, "#c7e4ff")).toBe(true);
  });
});
