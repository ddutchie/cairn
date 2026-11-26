import { describe, expect, it } from "vitest";
import { clip, fontAtlasPixels, glyphIndices, CHARSET, textWidth } from "@cairn/shared/arcade/pixel/font";
import { ENEMIES, PLAYER } from "@cairn/shared/arcade/task-force/models";
import { makeModel } from "@cairn/shared/arcade/pixel/models";
import { DEMO_LEVELS, TaskForceSim, type Level } from "@cairn/shared/arcade/task-force/sim";
import { CHUNK, MARGIN, SEA, Terrain, chunkTop, mulberry32, visibleChunks } from "@cairn/shared/arcade/pixel/terrain";

describe("terrain", () => {
  it("is deterministic for a seed", () => {
    const a = new Terrain(120, "tropic", 3), b = new Terrain(120, "tropic", 3);
    expect(a.chunk(2).pixels[0]).toEqual(b.chunk(2).pixels[0]);
    expect(new Terrain(120, "tropic", 4).chunk(2).pixels[0]).not.toEqual(a.chunk(2).pixels[0]);
  });

  it("is mostly sea with islands", () => {
    const t = new Terrain(180, "tropic", 3);
    let land = 0, n = 0;
    for (let r = 0; r < 4000; r += 9) for (let x = 0; x < 180; x += 6, n++) if (t.heightAt(x, r) >= SEA) land++;
    expect(land / n).toBeGreaterThan(0.2);
    expect(land / n).toBeLessThan(0.5);
  });

  it("bakes opaque chunks with a strip margin on both sides", () => {
    const t = new Terrain(150, "volcano", 9);
    const c = t.chunk(0);
    expect(t.width).toBe(150 + MARGIN * 2);
    expect(c.pixels[0].length).toBe(t.width * CHUNK * 4);
    // Every pixel is painted (ray casting fills each column to the top).
    for (let i = 3; i < c.pixels[0].length; i += 4) expect(c.pixels[0][i]).toBe(255);
  });

  it("covers the whole screen with visible chunks", () => {
    for (const camR of [0, 37.5, 128, 999.4]) {
      const H = 300, vis = visibleChunks(camR, H);
      const covered = new Uint8Array(H);
      for (const c of vis) for (let y = chunkTop(c, camR, H); y < chunkTop(c, camR, H) + CHUNK; y++) if (y >= 0 && y < H) covered[y] = 1;
      expect(covered.every((v) => v === 1)).toBe(true);
    }
  });
});

describe("models", () => {
  it("pads every layer by a pixel and outlines it", () => {
    const m = makeModel(3, 3, 1, (x, y) => (x === 1 && y === 1 ? "#ffffff" : null));
    expect([m.w, m.d, m.h]).toEqual([5, 5, 1]);
    const alpha = (buf: Uint8Array, x: number, y: number) => buf[(y * m.w + x) * 4 + 3];
    expect(alpha(m.layers[0], 2, 2)).toBe(255);
    expect([alpha(m.outline[0], 1, 2), alpha(m.outline[0], 3, 2), alpha(m.outline[0], 2, 1), alpha(m.outline[0], 2, 3)]).toEqual([255, 255, 255, 255]);
    expect(alpha(m.outline[0], 2, 2)).toBe(0);
  });

  it("builds the fleet", () => {
    expect([PLAYER.w, PLAYER.d, PLAYER.h]).toEqual([17, 21, 6]);
    expect(ENEMIES.urgent.h).toBeGreaterThan(ENEMIES.low.h);
  });
});

describe("font", () => {
  it("maps characters to atlas cells, unknown to ?", () => {
    expect(glyphIndices("a?é")).toEqual([CHARSET.indexOf("A"), CHARSET.indexOf("?"), CHARSET.indexOf("?")]);
    expect(textWidth("ABC")).toBe(11);
    expect(textWidth("ABC", 2)).toBe(22);
    expect(clip("Fix sync conflict", 8)).toBe("Fix syn.");
    expect(fontAtlasPixels().w).toBe(CHARSET.length * 4);
  });
});

/** Fly under the nearest threat and let auto-fire do the rest. */
function autopilot(sim: TaskForceSim): void {
  const target = sim.boss ?? sim.enemies.reduce<{ x: number; y: number } | null>((best, e) => (!best || e.y > best.y ? e : best), null);
  if (target) sim.nudge(Math.sign(target.x - sim.player.tx) * Math.min(3, Math.abs(target.x - sim.player.tx)), 0);
}

describe("sim", () => {
  const level: Level = {
    name: "Test",
    biome: "tropic",
    tasks: [
      { title: "a", priority: "low" },
      { title: "b", priority: "medium" },
      { title: "c", priority: "high" },
    ],
    notes: ["n"],
  };

  it("starts on tap and turns each task into one enemy", () => {
    const sim = new TaskForceSim({ width: 180, height: 320, levels: [level], rand: mulberry32(1) });
    expect(sim.state).toBe("title");
    sim.tap();
    expect(sim.state).toBe("intro");
    expect(sim.total).toBe(3);
    expect(sim.events).toContain("start");
  });

  it("clears a level, fights the boss and loops", () => {
    const sim = new TaskForceSim({ width: 180, height: 320, levels: [level], rand: mulberry32(2) });
    sim.tap();
    sim.lives = 999;
    const seen = new Set<string>();
    for (let i = 0; i < 20000 && sim.state !== "win"; i++) {
      autopilot(sim);
      sim.step();
      seen.add(sim.state);
      for (const e of sim.events) seen.add(e);
      sim.events.length = 0;
    }
    expect(sim.state).toBe("win");
    expect(sim.done).toBe(3);
    for (const k of ["play", "boss", "kill", "boss-down", "clear"]) expect(seen).toContain(k);
    expect(sim.loop).toBe(1);
    expect(sim.best).toBeGreaterThan(0);
    // "Tap to continue" appears once the banner settles, and starts the harder loop.
    sim.tap();
    expect(sim.state).toBe("win");
    for (let i = 0; i < 61; i++) sim.step();
    sim.tap();
    expect(sim.state).toBe("intro");
    expect(sim.loop).toBe(1);
  });

  it("brings back tasks that slip past", () => {
    const sim = new TaskForceSim({ width: 180, height: 320, levels: [{ ...level, tasks: [{ title: "slip", priority: "low" }] }], rand: mulberry32(3) });
    sim.tap();
    sim.player.fire = 1e9; // never shoots
    sim.player.inv = 1e9;
    let carried = 0;
    for (let i = 0; i < 1500; i++) {
      sim.step();
      carried += sim.events.filter((e) => e === "carried").length;
      sim.events.length = 0;
    }
    expect(carried).toBeGreaterThan(0);
    expect(sim.done).toBe(0);
    expect(sim.state).toBe("play");
  });

  it("ends the run when the last heart goes", () => {
    const sim = new TaskForceSim({ width: 180, height: 320, levels: DEMO_LEVELS, rand: mulberry32(4) });
    sim.tap();
    sim.lives = 1;
    sim.player.inv = 0;
    sim.ebul.push({ x: sim.player.x, y: sim.player.y, vx: 0, vy: 0 });
    sim.step();
    expect(sim.state).toBe("over");
    expect(sim.events).toContain("over");
  });

  it("sends light tasks in threes and gives each project its own boss", () => {
    const tasks = ["a", "b", "c", "d"].map((title) => ({ title, priority: "low" as const }));
    const sim = new TaskForceSim({ width: 180, height: 320, levels: [{ ...level, tasks }], rand: mulberry32(5) });
    sim.tap();
    sim.player.inv = 1e9;
    for (let i = 0; i < 400 && !sim.enemies.length; i++) sim.step();
    expect(sim.enemies).toHaveLength(3);
    expect(new Set(sim.enemies.map((e) => e.x)).size).toBeGreaterThan(1);

    const kinds = [0, 1, 2].map((levelIdx) => {
      const s = new TaskForceSim({ width: 180, height: 320, levels: DEMO_LEVELS, rand: mulberry32(6) });
      s.tap();
      s.levelIdx = levelIdx;
      s.player.inv = 1e9;
      for (let i = 0; i < 20000 && !s.boss; i++) {
        s.enemies.length = 0;
        s.step();
      }
      return s.boss?.kind;
    });
    expect(kinds).toEqual(["review", "deadline", "creep"]);
  });

  it("blocks invulnerable ramming, shields entering bosses, clamps medium dives, and drops supplies with 0 notes", () => {
    const sim = new TaskForceSim({ width: 180, height: 320, levels: [{ ...level, notes: [] }], rand: mulberry32(7) });
    sim.tap();
    for (let i = 0; i < 160; i++) sim.step();
    expect(sim.state).toBe("play");

    // Invulnerable player does NOT ram-damage enemies
    sim.player.inv = 50;
    const foe = { task: { title: "e", priority: "low" as const }, pr: "low" as const, x: sim.player.x, x0: sim.player.x, y: sim.player.y, hp: 2, r: 7, t: 0, ang: Math.PI, flash: 0, ft: 99, ph: 0, mode: 1, mt: 0, ty: 80 };
    sim.enemies.push(foe);
    sim.step();
    expect(foe.hp).toBe(2);

    // Medium diving foe stays inside screen X and moving downward
    const med = { task: { title: "m", priority: "medium" as const }, pr: "medium" as const, x: 175, x0: 175, y: 120, hp: 2, r: 8, t: 10, ang: Math.PI * 0.2, flash: 0, ft: 99, ph: 0, mode: 1, mt: 5, ty: 80 };
    sim.enemies = [med];
    sim.step();
    expect(med.x).toBeLessThanOrEqual(sim.W - 12);
    expect(med.y).toBeGreaterThan(120);

    // Zero-note levels still spawn periodic SUPPLY DROP pickups
    sim.noteT = 1;
    sim.step();
    expect(sim.pickups.some((p) => p.title === "SUPPLY DROP")).toBe(true);

    // Boss ignores bullets during entrance (sway === 0), and damages on body contact once settled (sway > 0)
    sim.enemies = [];
    sim.boss = { kind: "review", x: 90, y: 30, hp: 50, max: 50, t: 0, sway: 0, ang: Math.PI, flash: 0, r: 17, dying: 0 };
    sim.state = "boss";
    sim.pbul.push({ x: 90, y: 30, vx: 0, vy: -5 });
    sim.step();
    expect(sim.boss.hp).toBe(50);

    sim.boss.y = sim.hudTop + 50;
    sim.step();
    expect(sim.boss.sway).toBeGreaterThan(0);
    sim.player.inv = 0;
    sim.player.x = sim.player.tx = sim.boss.x;
    sim.player.y = sim.player.ty = sim.boss.y;
    const livesBefore = sim.lives;
    sim.step();
    expect(sim.lives).toBe(livesBefore - 1);
  });
});
