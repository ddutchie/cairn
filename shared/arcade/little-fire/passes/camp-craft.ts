import { LowPoly } from "../../pixel/lowpoly";
import type { Mesh3D } from "../../pixel/raster3d";
import { mulberry32 } from "../../pixel/terrain";
import type { NpcRole } from "../models";
import type { NpcsFrame } from "./npcs";

const oak = { c: "#79442b" }, cut = { c: "#d49856" }, iron = { c: "#475369" };
const flax = { c: "#ffe2a1" }, stone = { c: "#787784" };
const cache = new Map<string, Mesh3D>();

function craft(id: NpcRole, snow: boolean) {
  const key = id + Number(snow);
  const cached = cache.get(key);
  if (cached) return cached;
  const m = new LowPoly(mulberry32(32));
  const half = id === "peddler" ? 4 : id === "keeper" ? 7 : 13;
  const h = id === "peddler" ? 6 : id === "wayfarer" ? 15 : 21;
  for (const x of [-half, half]) {
    m.column(x, 2, -4, 3, 2.3, 6, 5, stone);
    m.column(x, 2, 1, 1.7, 1.3, h, 5, oak);
    m.box(x, 2, h - 4, 3.4, 3.4, 1.6, iron);
    m.box(x, 0, h - 2, 2, 2, 2, cut);
  }
  m.box(0, 2, h - 2, half * 2 + 6, 3, 2.6, cut);
  if (snow) m.box(-1, 2, h + .6, half * 2, 3, 1, { c: "#e0f4ff" });
  if (id === "peddler") m.box(0, 0, h, 11, 9, 2, flax);
  else {
    const dye = { smith: "#993d25", wayfarer: "#bb8853", keeper: "#313c64", mystic: "#138686" }[id];
    m.box(0, 2, 3, half * 2, 1, h - 5, { c: dye });
    m.box(0, 1, 4, half * 2, 1, 1.5, flax);
  }
  const mesh = m.build();
  cache.set(key, mesh);
  return mesh;
}

export function drawCampCraft(f: NpcsFrame, id: NpcRole, owner: { x: number; y: number; fireX: number }) {
  const side = owner.x > owner.fireX ? 1 : -1;
  const x = owner.x + side * (id === "peddler" ? 11 : 16);
  const y = owner.y + (id === "peddler" ? -3 : 7);
  const z = f.heightAt(x, y);
  const fade = f.foregroundFade(f.cam, f.cx, f.cy, f.cz, x, y, z + (id === "peddler" ? 15 : 26), id === "peddler" ? 6 : 15);
  if (fade === "hide") return;
  f.fb.stipple = fade === "stipple";
  f.fb.drawMesh(f.cam, craft(id, f.sim.snowCover > .28), x, y, z, -side * .24, 1);
  f.fb.stipple = false;
}
