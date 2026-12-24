import { bargainAge } from "../systems/camp-moments";
import { type FaceStyle, LowPoly } from "../../pixel/lowpoly";
import type { Mesh3D } from "../../pixel/raster3d";
import { mulberry32 } from "../../pixel/terrain";
import type { NpcRole } from "../models";
import type { NpcsFrame } from "./npcs";

const oak = { c: "#79442b" }, cut = { c: "#d49856" }, iron: FaceStyle = { c: "#475369", finish: "metal" };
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
  const gold: FaceStyle = { c: "#ffbe32", finish: "metal" }, silver: FaceStyle = { c: "#dceafa", finish: "metal" }, frost = { c: "#dceafa" }, ink = { c: "#18182b" };
  switch (id) {
    case "smith":
      m.box(0, 1, 20, 27, 13, 3, iron);
      m.box(0, 2, 23, 18, 10, 3, stone);
      m.box(0, 2, 26, 9, 7, 6, iron);
      m.box(0, 1, 32, 11, 8, 2, snow ? frost : stone);
      m.box(0, 0, 4, 17, 4, 12, ink);
      m.box(0, -2, 10, 10, 2, 3, { c: "#ff7026" });
      m.box(0, -7, 8, 29, 7, 2, cut);
      for (const s of [-1, 1]) {
        m.box(s * 10, -7, -2, 4, 5, 10, oak);
        m.box(s * 10, -7, 8, 2, 8, 2.4, iron);
        m.box(s * 10, -11, 5, 4, 4, 5, cut);
        for (const a of [-1, 1]) m.seg([s*10+a,-11,9], [s*10+a*3,-9,13], 1,.3,4,flax);
      }
      m.box(0,-11,4,1.5,1,5,silver);
      m.box(0,-11,3,6,2,2,silver);
      break;
    case "wayfarer":
      for (const s of [-1, 1]) {
        m.seg([-s*10,-2,0], [s*10,-2,32], 2,2,4,cut);
        m.seg([s*10,-2,32], [s*11,-5,35], 2,1,4,snow ? frost : oak);
        m.seg([0,-2,16], [s*3,-2,21], 2.2,2.2,4,iron);
      }
      for (const x of [-8,0,8]) for (const s of [-1,1])
        m.seg([x+s*4,0,5],[x,0,10],.8,.8,4,flax);
      break;
    case "keeper":
      m.box(0,-3,7,16,11,3,cut);
      m.box(0,2,20,9,3,6,oak);
      m.box(0,0,21,4,2,4,gold);
      for (const s of [-1,1]) {
        m.box(s*7,-6,0,3,3,13,oak);
        m.box(s*7,-3,12,3,10,2,cut);
        m.column(s*12,-2,0,3,3.6,6,6,oak);
        m.column(s*12,-2,6,3,2,1,6,gold);
        const z = s === 1 ? 14 : 21, y = s === 1 ? -6 : 2;
        m.seg([s*5,y+2,z],[s*8,y,z+4],1,2.6,5,ink);
        m.box(s*8,y,z+4,4,4,3,ink);
        m.seg([s*9,y,z+5],[s*13,y,z+4],1.3,.1,4,iron);
      }
      m.column(-14,-4,7,7,7,1,8,iron);
      m.column(-14,-4,8,4,2,5,7,iron);
      break;
    case "mystic":
      for (const s of [-1,1]) {
        m.box(0,2+s*5,24,33,12,2,{ c: "#22aaa6" },0,-s*.45);
        m.box(s*10,-7,0,4,4,12,oak);
        m.box(s*10,-7,11,6,5,5,cut);
        for (const a of [-1,1]) m.column(s*10+a*2,-7,16,1.6,.1,3,4,cut);
      }
      m.box(0,-6,3,16,2,9,{ c: "#254568" });
      for (const z of [2,12]) m.box(0,-6,z,19,3,2,cut);
      for (let x=-6;x<=6;x+=3) m.box(x,-7,4,1,1,8,flax);
      m.box(0,-8,8,16,1,1.5,gold);
      for (let x=-12;x<=12;x+=4) m.column(x,-4,17+Math.abs(x)*.3,1.5,1,3,5,gold);
      break;
    case "peddler":
      m.box(0,0,8,10,7,9,oak);
      m.column(0,0,17,4,4,2,6,{ c: "#ba3831" });
      for (const s of [-1,1]) m.seg([s*4,-4,17],[-s*3,-4,10],.75,.75,4,flax);
      m.box(0,-5,13,2,2,2,cut);
      break;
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
  const age = f.sim.calm ? Infinity : bargainAge(owner, f.sim.t);
  if (id === "mystic" && age >= 0 && age < 65) {
    const u = age / 4 - 8;
    const px = x + u * .971 - side * 2, py = y - 8.6 - side * u * .238;
    const glow = f.fb.glowPaint;
    f.fb.glowPaint = 255;
    f.fb.drawBox(f.cam, px - 1.4, py - 1, z + 8, px + 1.4, py + 1, z + 10, 255, 248, 171, true);
    f.fb.glowPaint = glow;
  }
  if (id === "peddler") {
    const flip = Math.min(1, age / 24);
    const width = Math.abs(Math.cos(flip * Math.PI));
    const traded = f.sim.rimNomad?.tradedToday;
    const c = traded && flip >= .5 ? [75, 232, 212] : [255, 141, 105];
    f.fb.drawBox(f.cam, x-3*width,y-6,z+11,x+2*width,y-5,z+14,c[0],c[1],c[2],true);
    f.fb.drawBox(f.cam, x+2*width,y-6,z+10,x+4*width,y-5,z+15,c[0],c[1],c[2],true);
  }
  if (id === "wayfarer") {
    const tick = f.sim.t % 720;
    if (!f.sim.calm && tick < 90) {
      for (let i = 0; i < 5; i++) {
        const a = tick - i * 7;
        if (a < 0 || a > 60) continue;
        const px = x + (i % 2 ? 10 : -10) + Math.sin(a * .13 + i) * 2;
        const h = z + 34 - a * .48;
        f.fb.drawBox(f.cam, px, y-6, h, px+1, y-5, h+1, 226, 249, 255, true);
      }
    }
    for (let i=1;i<=6;i++) {
      const u = owner.x + side * (i*2 + (i%2 ? 1 : -1)), v = owner.y - i*3;
      const ground = f.heightAt(u,v);
      f.fb.drawBox(f.cam,u-1,v-2,ground,u+1,v+2,ground+.4,109,86,70,true);
    }
  }
  f.fb.stipple = false;
}
