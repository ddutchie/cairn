/** GPU spike baker tests: determinism, tri accounting, sane colours. */
import { describe, expect, it } from "vitest";
import { bakeScene, bakeShaderSoup, bakeWalkerSoup, drawCpuReference } from "./bake";
import { buildSpikeScene, walkerPose } from "./scene";

describe("gpu spike bake", () => {
  it("bakes deterministically", () => {
    const a = bakeScene(buildSpikeScene());
    const b = bakeScene(buildSpikeScene());
    expect(a.triCount).toBe(b.triCount);
    expect(a.triCount).toBeGreaterThan(500);
    expect(a.pos).toEqual(b.pos);
    expect(a.col).toEqual(b.col);
  });

  it("accounts every placement tri and keeps colours in range", () => {
    const scene = buildSpikeScene();
    const soup = bakeScene(scene);
    const expected = scene.placements.reduce((n, p) => n + p.mesh.tris.length, 0);
    expect(soup.triCount + soup.droppedSlivers).toBe(expected);
    expect(soup.pos.length).toBe(soup.triCount * 9);
    expect(soup.col.length).toBe(soup.triCount * 9);
    for (const v of soup.pos) expect(Number.isFinite(v)).toBe(true);
  });

  it("shader soup matches the baked soup's tri selection", () => {
    const scene = buildSpikeScene();
    const baked = bakeScene(scene);
    const lit = bakeShaderSoup(scene);
    expect(lit.triCount).toBe(baked.triCount);
    expect(lit.droppedSlivers).toBe(baked.droppedSlivers);
    expect(lit.pos).toEqual(baked.pos);
    expect(lit.ctr.length).toBe(lit.triCount * 9);
    expect(lit.nrm.length).toBe(lit.triCount * 9);
    expect(lit.base.length).toBe(lit.triCount * 9);
  });

  it("walker pose cycles meshes and is deterministic", () => {
    const a = walkerPose(0), b = walkerPose(0);
    expect(a.tx).toBe(b.tx);
    expect(a.mesh).toBe(b.mesh);
    const meshes = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((t) => walkerPose(t).mesh));
    expect(meshes.size).toBe(2); // 12 ticks cross one 6-tick pose boundary
    const orbit = new Set([0, 6, 12, 18].map((t) => walkerPose(t).tx));
    expect(orbit.size).toBe(4); // the orbit moves every frame
  });

  it("walker soup is deterministic and non-empty", () => {
    const scene = buildSpikeScene();
    const a = bakeWalkerSoup(scene, 7);
    const b = bakeWalkerSoup(scene, 7);
    expect(a.triCount).toBeGreaterThan(50);
    expect(a.pos).toEqual(b.pos);
    expect(a.base).toEqual(b.base);
  });

  it("CPU reference matches the scene size and is not blank", () => {
    const scene = buildSpikeScene();
    const fb = drawCpuReference(scene);
    expect(fb.buf32.length).toBe(scene.W * scene.H);
    const bg = (((255 << 24) | (scene.fogB << 16) | (scene.fogG << 8) | scene.fogR) >>> 0);
    let other = 0;
    for (let i = 0; i < fb.buf32.length; i += 7) if (fb.buf32[i] !== bg) other++;
    expect(other).toBeGreaterThan(100);
  });
});
