/**
 * A Little Fire — 3D renderer.
 *
 * Renders the low-poly faceted forest, sunken river with whitewater ripples,
 * arched plank bridges, split-rail fences, camp clearing with tent and fire pit,
 * scattered Wanderer NPC camps with their own little fires, distinct terrain
 * biomes (Gloomstone Cavern with crystals & arch, Amber Crags, Mossy Stone Ruins,
 * Peat Hollow), day-to-night lighting with warm multi-fire falloff, and particles.
 */

import { textWidth } from "../pixel/font";
import { hudFrame, type PixelHud } from "../pixel/hud";
import { clamp, lerpHex } from "../pixel/kinds";
import { INK, PixelPainter, type PixelBackend } from "../pixel/painter";
import { Framebuffer3D, fbSizeFor, makeCam3D, meshFromModel, screenRay, worldToCam, type Cam3D, type Mesh3D } from "../pixel/raster3d";
import { hash2, rgb } from "../pixel/terrain";
import {
  buildBridgeMesh,
  buildFirePitMesh,
  buildTentMesh,
  foeModel,
  getForestMeshes,
  HERO_SPECS,
  heroModel,
  LOG_MODEL,
  npcModel,
  type FoeKind,
  type HeroClass,
  type NpcRole,
} from "./models";
import { CYCLE_FRAMES, DUSK_FRAC, FIRE_MAX, NIGHT_FRAC, WORLD_R, type BridgeSpec, type LittleFireSim } from "./sim";

/** Ground grid cell size in world units, and draw radius around the hero. */
const CELL = 20;
const GROUND_RADIUS = 230;
const PROP_RADIUS = 250;

export class LittleFireRenderer<Img = unknown, Frame = unknown> extends PixelPainter<Img, Frame> {
  private readonly sim: LittleFireSim;
  private fb: Framebuffer3D;
  private lastCam: Cam3D | null = null;
  private readonly heroMeshes = new Map<string, Mesh3D>();
  private readonly npcMeshes = new Map<string, Mesh3D>();
  private readonly foeMeshes = new Map<FoeKind, Mesh3D>();
  private readonly logMesh: Mesh3D;
  private readonly pitUnlit: Mesh3D;
  private readonly pitLit: Mesh3D;
  private readonly tentMesh: Mesh3D;
  private readonly bridgeMesh: Mesh3D;

  constructor(backend: PixelBackend<Img, Frame>, sim: LittleFireSim) {
    super(backend, sim.W, sim.H);
    this.sim = sim;
    this.fb = this.allocFB(sim.W, sim.H);
    sim.raycast = (sx, sy) => this.pickWorld(sx, sy);

    this.logMesh = meshFromModel(LOG_MODEL, 1.4, 1.4);
    this.pitUnlit = buildFirePitMesh(false);
    this.pitLit = buildFirePitMesh(true);
    this.tentMesh = buildTentMesh("#d49b4b");
    this.bridgeMesh = buildBridgeMesh(16, 40, 10);
  }

  private allocFB(w: number, h: number): Framebuffer3D {
    const size = fbSizeFor(w, h, 44_000);
    return new Framebuffer3D(size.w, size.h);
  }

  override resize(width: number, height: number, hud?: PixelHud): void {
    this.sim.resize(width, height, hud);
    super.resize(width, height);
    this.fb = this.allocFB(width, height);
  }

  private getHeroMesh(cls: HeroClass, pose: 0 | 1 | 2): Mesh3D {
    const key = `${cls}:${pose}`;
    let m = this.heroMeshes.get(key);
    if (!m) {
      m = meshFromModel(heroModel(cls, pose), 1.35, 1.35);
      m.lod = undefined;
      this.heroMeshes.set(key, m);
    }
    return m;
  }

  private getNpcMesh(role: NpcRole, accent: string): Mesh3D {
    const key = `${role}:${accent}`;
    let m = this.npcMeshes.get(key);
    if (!m) {
      m = meshFromModel(npcModel(role, accent), 1.35, 1.35);
      this.npcMeshes.set(key, m);
    }
    return m;
  }

  private getFoeMesh(kind: FoeKind): Mesh3D {
    let m = this.foeMeshes.get(kind);
    if (!m) {
      const sc = kind === "brute" ? 1.55 : kind === "stalker" ? 1.35 : 1.25;
      m = meshFromModel(foeModel(kind), sc, sc);
      this.foeMeshes.set(kind, m);
    }
    return m;
  }

  /** Elevated isometric-style 3D camera looking down over the hero (or camp clearing on title). */
  private buildCam(): Cam3D {
    const s = this.sim;
    const isTitle = s.state === "title";
    const tx = isTitle ? 0 : s.hero.x;
    const ty = isTitle ? 8 : s.hero.y;
    const tz = isTitle ? 6 : s.hero.z + 8;

    const jx = s.shake > 0 && !s.calm ? Math.sin(s.t * 1.9) * s.shake * 1.5 : 0;
    const jz = s.shake > 0 && !s.calm ? Math.cos(s.t * 2.3) * s.shake * 1.1 : 0;

    const sway = isTitle ? Math.sin(s.t * 0.01) * 18 : 0;
    const eye = {
      x: tx + sway + jx,
      y: ty - (isTitle ? 128 : 138),
      z: tz + (isTitle ? 115 : 128) + jz,
    };
    const target = {
      x: tx,
      y: ty + 14,
      z: tz,
    };
    return makeCam3D(eye, target, this.fb.w, this.fb.h, 50, 8, 520);
  }

  /** Raycast from screen coordinates onto the terrain plane for tap-to-walk / tap-to-chop. */
  pickWorld(sx: number, sy: number): { x: number; y: number } | null {
    const cam = this.lastCam ?? this.buildCam();
    const rx = (sx / Math.max(1, this.W)) * this.fb.w;
    const ry = (sy / Math.max(1, this.H)) * this.fb.h;
    const ray = screenRay(cam, rx, ry);
    for (let t = 30; t <= 420; t += 10) {
      const px = ray.origin.x + ray.dir.x * t;
      const py = ray.origin.y + ray.dir.y * t;
      const pz = ray.origin.z + ray.dir.z * t;
      if (pz <= this.sim.surfaceZ(px, py)) {
        return { x: clamp(px, -WORLD_R, WORLD_R), y: clamp(py, -WORLD_R, WORLD_R) };
      }
    }
    return null;
  }

  private toScreen2D(cam: Cam3D, wx: number, wy: number, wz: number): { x: number; y: number; z: number } | null {
    const c = worldToCam(cam, wx, wy, wz);
    if (c.z < cam.near || c.z > cam.far) return null;
    const inv = cam.focal / c.z;
    const fx = cam.hw + c.x * inv;
    const fy = cam.hh - c.y * inv;
    return {
      x: (fx / this.fb.w) * this.W,
      y: (fy / this.fb.h) * this.H,
      z: c.z,
    };
  }

  /**
   * Compute dynamic lighting multiplier for a world position (wx, wy):
   * - By day: bright warm sunlight + extra golden glow near the main fire & NPC fires.
   * - At dusk/night: ambient light drops outside the main campfire's radius and the
   *   scattered Wanderer NPC campfires, so NPC camps glow as warm beacons in the dark woods.
   */
  private lightAt(wx: number, wy: number): { r: number; g: number; b: number; scalar: number } {
    const s = this.sim;
    const day = s.daylight;
    const dFire = Math.hypot(wx - s.fire.x, wy - s.fire.y);
    const fireR = s.fireLightRadius;
    const flicker = 1 + Math.sin(s.t * 0.22) * 0.04;
    let fireWarmth = s.fire.lit ? Math.max(0, 1 - dFire / fireR) * flicker : 0;

    // Each Wanderer NPC has their own little fire that casts warm light!
    for (const n of s.npcs) {
      const dn = Math.hypot(wx - n.fireX, wy - n.fireY);
      if (dn < n.fireRadius) {
        const w = (1 - dn / n.fireRadius) * 0.85 * flicker;
        if (w > fireWarmth) fireWarmth = w;
      }
    }

    // Lit Bridge Outpost Watchfires also cast a warm 95-unit pool of light
    for (const b of s.bridges) {
      if (!b.brazierLit) continue;
      const db = Math.hypot(wx - b.brazierX, wy - b.brazierY);
      if (db < 95) {
        const w = (1 - db / 95) * 0.8 * flicker;
        if (w > fireWarmth) fireWarmth = w;
      }
    }

    // Hero personal aura so the player is always readable in the deep woods at night
    const dHero = Math.hypot(wx - s.hero.x, wy - s.hero.y);
    const heroGlow = Math.max(0, 1 - dHero / 75) * 0.45;

    const ambR = 0.18 + day * 0.82;
    const ambG = 0.21 + day * 0.79;
    const ambB = 0.32 + day * 0.68;

    const r = clamp(ambR + fireWarmth * 1.05 + heroGlow * 0.55, 0.16, 1.45);
    const g = clamp(ambG + fireWarmth * 0.76 + heroGlow * 0.55, 0.18, 1.32);
    const b = clamp(ambB + fireWarmth * 0.32 + heroGlow * 0.65, 0.24, 1.2);
    return { r, g, b, scalar: (r + g + b) / 3 };
  }

  private drawTerrainAndRiver(cam: Cam3D): void {
    const s = this.sim;
    const fb = this.fb;
    const cx = s.state === "title" ? 0 : s.hero.x;
    const cy = s.state === "title" ? 8 : s.hero.y;

    const x0 = Math.floor((cx - GROUND_RADIUS) / CELL) * CELL;
    const x1 = Math.ceil((cx + GROUND_RADIUS) / CELL) * CELL;
    const y0 = Math.floor((cy - GROUND_RADIUS + 20) / CELL) * CELL;
    const y1 = Math.ceil((cy + GROUND_RADIUS + 40) / CELL) * CELL;

    for (let y = y0; y < y1; y += CELL) {
      for (let x = x0; x < x1; x += CELL) {
        const mx = x + CELL * 0.5, my = y + CELL * 0.5;
        if (Math.hypot(mx - cx, my - cy) > GROUND_RADIUS + CELL) continue;
        const z00 = s.groundHeight(x, y);
        if (fb.sphereHidden(cam, mx, my, z00, CELL * 0.9)) continue;

        const z10 = s.groundHeight(x + CELL, y);
        const z01 = s.groundHeight(x, y + CELL);
        const z11 = s.groundHeight(x + CELL, y + CELL);

        const ry = s.riverCenterY(mx);
        const rd = Math.abs(my - ry);
        const hw = s.riverHalfWidth(mx);
        const lt = this.lightAt(mx, my);
        const h = hash2(x / CELL, y / CELL, 19);

        if (rd < hw) {
          // River water with whitewater foam streaks (matching screenshot 2)
          const wz = -1.5;
          const wave = Math.sin(s.t * 0.08 + mx * 0.05 + my * 0.08);
          const foam = Math.abs(rd - hw * 0.45) < 4.5 || wave > 0.72;
          const baseR = foam ? 205 : 74;
          const baseG = foam ? 232 : 138;
          const baseB = foam ? 240 : 158;
          const r = clamp(Math.round(baseR * lt.r), 0, 255);
          const g = clamp(Math.round(baseG * lt.g), 0, 255);
          const b = clamp(Math.round(baseB * lt.b), 0, 255);
          fb.drawTri(cam, x, y, wz, x + CELL, y, wz, x + CELL, y + CELL, wz, r, g, b, true);
          fb.drawTri(cam, x, y, wz, x + CELL, y + CELL, wz, x, y + CELL, wz, Math.round(r * 0.94), Math.round(g * 0.96), b, true);
          continue;
        }

        // Land cell colored by terrain zone: camp clearing, dirt road, cavern slate, amber crag, ruins, hollow or moss
        const rCamp = Math.hypot(mx, my);
        const onRoad = s.isDirtPath(mx, my);
        const zone = s.zoneAt(mx, my);
        const nearNpcFire = s.npcs.some((n) => Math.hypot(mx - n.fireX, my - n.fireY) < 28);

        let baseHex: string;
        if (rCamp < 34 || nearNpcFire) {
          baseHex = h < 0.5 ? "#7a5835" : "#6b4c2e"; // warm camp earth around a fire
        } else if (onRoad) {
          baseHex = h < 0.45 ? "#4a3321" : "#593e28"; // dark rich dirt path
        } else if (zone === "cavern") {
          baseHex = h < 0.35 ? "#38404f" : h < 0.7 ? "#2e3542" : "#454f61"; // Gloomstone Cavern slate floor
        } else if (zone === "crags") {
          baseHex = h < 0.4 ? "#856a42" : h < 0.75 ? "#725b39" : "#5c6b42"; // Amber Crag ochre/moss plateau
        } else if (zone === "ruins") {
          baseHex = h < 0.45 ? "#5a6354" : h < 0.75 ? "#4b5945" : "#6b7365"; // Ancient Stone Ruins flagstones
        } else if (zone === "hollow") {
          baseHex = h < 0.4 ? "#283d36" : h < 0.75 ? "#324a3e" : "#1f302b"; // Sunken Peat Hollow
        } else if (rd < hw + 18) {
          baseHex = h < 0.5 ? "#5c6346" : "#4e563b"; // rocky riverbank
        } else {
          baseHex = h < 0.33 ? "#4b5d3b" : h < 0.66 ? "#566942" : "#3f5032"; // olive/moss faceted forest floor
        }

        const [br, bg, bb] = rgb(baseHex);
        const slopeA = clamp(1 + (z00 - z11) * 0.018, 0.82, 1.18);
        const slopeB = clamp(1 + (z10 - z01) * 0.018, 0.82, 1.18);

        const rA = clamp(Math.round(br * lt.r * slopeA), 0, 255);
        const gA = clamp(Math.round(bg * lt.g * slopeA), 0, 255);
        const bA = clamp(Math.round(bb * lt.b * slopeA), 0, 255);

        const rB = clamp(Math.round(br * lt.r * slopeB * 0.95), 0, 255);
        const gB = clamp(Math.round(bg * lt.g * slopeB * 0.95), 0, 255);
        const bB = clamp(Math.round(bb * lt.b * slopeB * 0.95), 0, 255);

        fb.drawTri(cam, x, y, z00, x + CELL, y, z10, x + CELL, y + CELL, z11, rA, gA, bA, true);
        fb.drawTri(cam, x, y, z00, x + CELL, y + CELL, z11, x, y + CELL, z01, rB, gB, bB, true);
      }
    }
  }

  /** Draw the arched wooden plank bridges and their Outpost Watchfire Braziers. */
  private drawBridge(cam: Cam3D, b: BridgeSpec): void {
    const fb = this.fb;
    const lt = this.lightAt(b.x, b.y);
    fb.drawMesh(cam, this.bridgeMesh, b.x, b.y, 0.5, b.yaw, 1, lt.scalar);

    // Outpost Watchfire Brazier at the south entrance of the bridge
    if (Math.hypot(b.brazierX - (this.sim.state === "title" ? 0 : this.sim.hero.x), b.brazierY - (this.sim.state === "title" ? 8 : this.sim.hero.y)) <= PROP_RADIUS) {
      fb.drawMesh(cam, b.brazierLit ? this.pitLit : this.pitUnlit, b.brazierX, b.brazierY, b.brazierZ, 0, 0.65, b.brazierLit ? 1.3 : lt.scalar);
      if (b.brazierLit) {
        const fh = 5.5 + Math.sin(this.sim.t * 0.35 + b.brazierX) * 1.4;
        fb.drawBox(cam, b.brazierX - 2.4, b.brazierY - 2.4, b.brazierZ + 1.5, b.brazierX + 2.4, b.brazierY + 2.4, b.brazierZ + 1.5 + fh * 0.65, 255, 148, 48);
        fb.drawBox(cam, b.brazierX - 1.3, b.brazierY - 1.3, b.brazierZ + 2.5, b.brazierX + 1.3, b.brazierY + 1.3, b.brazierZ + 1.5 + fh, 255, 240, 150);
      }
    }
  }

  /** Draw 3D split-rail wooden fences along the dirt road (screenshot 2). */
  private drawFences(cam: Cam3D): void {
    const s = this.sim;
    const fb = this.fb;
    const cx = s.state === "title" ? 0 : s.hero.x;
    const cy = s.state === "title" ? 8 : s.hero.y;

    for (const f of s.fences) {
      if (Math.hypot(f.ax - cx, f.ay - cy) > PROP_RADIUS) continue;
      const za = s.groundHeight(f.ax, f.ay);
      const zb = s.groundHeight(f.bx, f.by);
      if (fb.sphereHidden(cam, (f.ax + f.bx) * 0.5, (f.ay + f.by) * 0.5, za + 5, 22)) continue;
      const lt = this.lightAt(f.ax, f.ay);
      const r = clamp(Math.round(132 * lt.r), 0, 255);
      const g = clamp(Math.round(92 * lt.g), 0, 255);
      const b = clamp(Math.round(52 * lt.b), 0, 255);
      // Posts
      fb.drawBox(cam, f.ax - 1.3, f.ay - 1.3, za, f.ax + 1.3, f.ay + 1.3, za + 8.5, r, g, b);
      fb.drawBox(cam, f.bx - 1.3, f.by - 1.3, zb, f.bx + 1.3, f.by + 1.3, zb + 8.5, r, g, b);
      // Two solid horizontal rail beams (drawn as series of thick boxes so they never break into dotted lines)
      for (const h of [3.4, 6.6]) {
        for (let k = 0; k < 4; k++) {
          const u = (k + 0.5) / 4;
          const rx = f.ax + (f.bx - f.ax) * u;
          const ry = f.ay + (f.by - f.ay) * u;
          const rz = za + (zb - za) * u + h;
          fb.drawBox(cam, rx - 1.6, ry - 2.6, rz - 0.8, rx + 1.6, ry + 2.6, rz + 0.8, r, g, b);
        }
      }
    }
  }

  draw(): Frame {
    const s = this.sim;
    const fb = this.fb;
    const day = s.daylight;

    const topHex = day > 0.6 ? lerpHex("#2c4230", "#4b7254", (day - 0.6) / 0.4) : lerpHex("#0b131e", "#3d2e3b", day / 0.6);
    const horHex = day > 0.6 ? lerpHex("#c2894e", "#95ab7a", (day - 0.6) / 0.4) : lerpHex("#152432", "#c26c3a", day / 0.6);
    const [tr, tg, tb] = rgb(topHex);
    const [hr, hg, hb] = rgb(horHex);

    fb.fogR = hr;
    fb.fogG = hg;
    fb.fogB = hb;
    fb.fogStart = 180 + day * 80;
    fb.fogEnd = 420 + day * 90;
    fb.clearSky(tr, tg, tb, hr, hg, hb, 0.35);

    const cam = this.buildCam();
    this.lastCam = cam;

    // 1. 3D Terrain, Sunken River, Arched Bridges & Split-Rail Fences
    this.drawTerrainAndRiver(cam);
    for (const b of s.bridges) this.drawBridge(cam, b);
    this.drawFences(cam);

    const forest = getForestMeshes();
    const cx = s.state === "title" ? 0 : s.hero.x;
    const cy = s.state === "title" ? 8 : s.hero.y;

    // 2. Main Camp Tent, Mastery Banners & Campfire Pit (+ Orbiting Ember Wisps if unlocked)
    if (Math.hypot(s.fire.x - cx, s.fire.y - cy) <= PROP_RADIUS) {
      const tentLt = this.lightAt(s.tent.x, s.tent.y);
      fb.drawMesh(cam, this.tentMesh, s.tent.x, s.tent.y, s.groundHeight(s.tent.x, s.tent.y), s.tent.yaw, 1, tentLt.scalar);

      // Class Mastery Trophy Pennants beside the tent
      let flagIdx = 0;
      for (const cls of ["range", "magic", "melee"] as const) {
        if (!s.masteredClasses.has(cls)) continue;
        const fx = s.tent.x + 20 + flagIdx * 8;
        const fy = s.tent.y + 4;
        const fz = s.groundHeight(fx, fy);
        const [cr, cg, cb] = rgb(HERO_SPECS[cls].accent);
        fb.drawBox(cam, fx - 0.8, fy - 0.8, fz, fx + 0.8, fy + 0.8, fz + 22, 96, 62, 34);
        fb.drawBox(cam, fx + 0.8, fy - 0.5, fz + 15, fx + 8.5, fy + 0.5, fz + 21, cr, cg, cb);
        flagIdx++;
      }

      const pitLt = this.lightAt(s.fire.x, s.fire.y);
      fb.drawMesh(
        cam,
        s.fire.lit ? this.pitLit : this.pitUnlit,
        s.fire.x,
        s.fire.y,
        s.groundHeight(s.fire.x, s.fire.y),
        0,
        1,
        s.fire.lit ? 1.25 : pitLt.scalar,
      );

      if (s.fire.lit && s.fire.fuel > 0) {
        const fh = 6 + (s.fire.fuel / FIRE_MAX) * 11 + Math.sin(s.t * 0.35) * 1.8;
        const fw = 3.5 + (s.fire.fuel / FIRE_MAX) * 3;
        fb.drawBox(cam, -fw, -fw, 2, fw, fw, 2 + fh * 0.65, 255, 148, 48);
        fb.drawBox(cam, -fw * 0.55, -fw * 0.55, 3, fw * 0.55, fw * 0.55, 2 + fh, 255, 240, 150);

        // Orbiting Ember Wisps around the main fire
        for (let w = 0; w < s.upgrades.wisp; w++) {
          const a = s.t * 0.06 + (w * Math.PI * 2) / s.upgrades.wisp;
          const wx = s.fire.x + Math.cos(a) * 26;
          const wy = s.fire.y + Math.sin(a) * 26;
          const wz = 12 + Math.sin(s.t * 0.15 + w) * 3;
          fb.drawBox(cam, wx - 2.5, wy - 2.5, wz - 2.5, wx + 2.5, wy + 2.5, wz + 2.5, 46, 230, 200);
          fb.drawBox(cam, wx - 1.2, wy - 1.2, wz - 1.2, wx + 1.2, wy + 1.2, wz + 1.2, 200, 255, 245);
        }
      }
    }

    // 2b. Scattered Wanderer NPCs & Their Own Little Fires
    for (const n of s.npcs) {
      if (Math.hypot(n.fireX - cx, n.fireY - cy) > PROP_RADIUS) continue;
      // NPC's little fire pit (scaled down 0.78× so it reads as a cozy traveler's fire)
      fb.drawMesh(cam, this.pitLit, n.fireX, n.fireY, n.fireZ, 0.5, 0.78, 1.25);
      const fh = 6.5 + Math.sin(s.t * 0.3 + n.fireX) * 1.5;
      const [ar, ag, ab] = rgb(n.accent);
      fb.drawBox(cam, n.fireX - 2.8, n.fireY - 2.8, n.fireZ + 1.5, n.fireX + 2.8, n.fireY + 2.8, n.fireZ + 1.5 + fh * 0.65, 255, 150, 52);
      fb.drawBox(cam, n.fireX - 1.5, n.fireY - 1.5, n.fireZ + 2.5, n.fireX + 1.5, n.fireY + 1.5, n.fireZ + 1.5 + fh, ar, ag, ab);

      // Log seat / anvil / crate beside the NPC
      fb.drawMesh(cam, this.logMesh, n.fireX - (n.x - n.fireX) * 0.6, n.fireY + 12, n.fireZ + 1, 0.8, 1.35, 1.05);

      // The Wanderer NPC (facing their fire or the hero)
      const bob = Math.abs(Math.sin(s.t * 0.05 + n.x)) * 0.7;
      fb.drawMesh(cam, this.getNpcMesh(n.id, n.accent), n.x, n.y, n.z + bob, -n.yaw + Math.PI, 1, 1.2);
    }

    // 3. Low-Poly Landmarks, Cavern Arches, Crystals, Amber Crags, Ruin Pillars, Boulders & Flowers
    for (const r of s.rocks) {
      if (Math.hypot(r.x - cx, r.y - cy) > PROP_RADIUS) continue;
      const lt = this.lightAt(r.x, r.y);
      let mesh: Mesh3D;
      let tint = lt.scalar;
      if (r.kind === "cavern-arch") {
        mesh = forest.cavernArch;
      } else if (r.kind === "crystal") {
        mesh = forest.crystalCluster;
        tint = Math.max(1.15, lt.scalar); // crystals glow softly even at night
      } else if (r.kind === "crag") {
        mesh = forest.amberCrag;
      } else if (r.kind === "ruin") {
        mesh = forest.ruinPillar;
      } else if (r.kind === "flower") {
        mesh = forest.flowers[r.variant % forest.flowers.length];
      } else {
        mesh = forest.rocks[r.variant % forest.rocks.length];
      }
      fb.drawMesh(cam, mesh, r.x, r.y, r.z, r.yaw, r.scale, tint);
    }

    // 4. Low-Poly Faceted Trees (or Stumps / Regrowing Saplings)
    const sx = cx - cam.ex, sy = cy - cam.ey, len2 = sx * sx + sy * sy || 1;
    for (const tr of s.trees) {
      if (Math.hypot(tr.x - cx, tr.y - cy) > PROP_RADIUS) continue;
      const lt = this.lightAt(tr.x, tr.y);
      if (tr.respawnTimer > 0) {
        const mesh = tr.respawnTimer < CYCLE_FRAMES ? forest.sapling : forest.stump;
        fb.drawMesh(cam, mesh, tr.x, tr.y, tr.z, tr.yaw, tr.scale, lt.scalar);
        continue;
      }

      const list = tr.kind === "birch" ? forest.birchTrees : forest.oakTrees;
      const mesh = list[tr.variant % list.length];
      const shakeX = tr.shake > 0 ? Math.sin(tr.shake * 1.7) * 1.8 : 0;

      const t = ((tr.x - cam.ex) * sx + (tr.y - cam.ey) * sy) / len2;
      fb.stipple =
        s.state === "play" &&
        t > 0.15 &&
        t < 0.98 &&
        Math.abs((tr.x - cam.ex) * sy - (tr.y - cam.ey) * sx) / Math.sqrt(len2) < 18;
      fb.drawMesh(cam, mesh, tr.x + shakeX, tr.y, tr.z, tr.yaw, tr.scale, lt.scalar);
      fb.stipple = false;
    }

    // 5. Dropped Firewood Logs
    for (const d of s.drops) {
      if (Math.hypot(d.x - cx, d.y - cy) > PROP_RADIUS) continue;
      const bob = Math.sin(d.bob) * 1.8 + 2;
      fb.drawMesh(cam, this.logMesh, d.x, d.y, d.z + bob, d.bob * 0.4, 1, 1.15);
    }

    // 6. Night Enemies (foeModel faces -Y in mesh space, so rotate by -e.yaw + Math.PI)
    for (const e of s.enemies) {
      if (e.hp <= 0 || Math.hypot(e.x - cx, e.y - cy) > PROP_RADIUS) continue;
      const mesh = this.getFoeMesh(e.kind);
      const bob = Math.abs(Math.sin(s.t * 0.2 + e.id)) * 1.6;
      const tint = e.hitFlash > 0 ? 2.2 : Math.max(0.55, this.lightAt(e.x, e.y).scalar);
      fb.drawMesh(cam, mesh, e.x, e.y, e.z + bob, -e.yaw + Math.PI, 1, tint);
    }

    // 7. Projectiles (Arrows & Teal Magic Bolts)
    for (const p of s.projectiles) {
      const [pr, pg, pb] = rgb(p.color);
      const sz = p.cls === "magic" ? 2.4 : 1.5;
      fb.drawBox(cam, p.x - sz, p.y - sz, p.z - sz, p.x + sz, p.y + sz, p.z + sz, pr, pg, pb);
    }

    // 8. 3D Particles (Teal magic diamonds, wood chips, fire embers)
    for (const p of s.particles) {
      const [pr, pg, pb] = rgb(p.color);
      const hs = p.size * 0.75;
      fb.drawBox(cam, p.x - hs, p.y - hs, p.z - hs, p.x + hs, p.y + hs, p.z + hs, pr, pg, pb);
    }

    // 9. Hero Character
    {
      const h = s.hero;
      const swing = Math.sin(h.walkPhase);
      const pose: 0 | 1 | 2 = h.swingTimer > 0 ? 2 : Math.abs(swing) < 0.35 ? 0 : swing > 0 ? 1 : 2;
      const bob = Math.abs(swing) * 1.2;
      const tint = h.hurtTimer > 0 && (s.t & 2) ? 2.2 : 1.12;
      const lungeX = h.swingTimer > 0 ? Math.sin(h.yaw) * 3.5 : 0;
      const lungeY = h.swingTimer > 0 ? Math.cos(h.yaw) * 3.5 : 0;
      fb.drawMesh(
        cam,
        this.getHeroMesh(s.heroClass, pose),
        h.x + lungeX,
        h.y + lungeY,
        h.z + bob,
        -h.yaw + Math.PI,
        1,
        tint,
      );
    }

    // Blit 3D Framebuffer to full canvas
    const img = this.makeImage(fb.w, fb.h, fb.rgba);
    this.imageRect(img, 0, 0, fb.w, fb.h, 0, 0, this.W, this.H);

    // 10. Crisp 2D Overlays (Enemy & Tree health bars, NPC names & dialogue, bridge labels, HUD)
    this.drawWorldOverlays(cam);

    if (s.state === "title") {
      this.drawTitle();
    } else if (s.state === "play") {
      this.drawHud(cam);
      if (s.showMap) this.drawMap();
    } else if (s.state === "over") {
      this.drawHud(cam);
      this.drawGameOver();
    }

    return this.snapshot();
  }

  private drawWorldOverlays(cam: Cam3D): void {
    const s = this.sim;

    // Damaged tree health bars
    for (const tr of s.trees) {
      if (tr.respawnTimer > 0 || tr.hp >= tr.maxHp) continue;
      const sp = this.toScreen2D(cam, tr.x, tr.y, tr.z + 28);
      if (!sp) continue;
      const w = 18;
      this.rect(sp.x - w / 2 - 1, sp.y - 1, w + 2, 4, INK, 0.85);
      this.rect(sp.x - w / 2, sp.y, Math.round((w * tr.hp) / tr.maxHp), 2, "#a8e05f");
    }

    // Wanderer NPC name tags, upgrade tier badges & dialogue speech bubbles
    for (const n of s.npcs) {
      if (Math.hypot(n.x - s.hero.x, n.y - s.hero.y) > 210) continue;
      const sp = this.toScreen2D(cam, n.x, n.y, n.z + 24);
      if (!sp) continue;
      const tag = n.level > 0 ? `${n.name} · LV${n.level}` : `${n.name} · ${n.title}`;
      this.textC(tag, sp.x, sp.y - 4, n.accent);

      if (n.sayTimer > 0 || Math.hypot(n.fireX - s.hero.x, n.fireY - s.hero.y) < 62) {
        const msg = PixelPainter.clip(n.say, 30);
        const wpx = textWidth(msg, 1) + 8;
        const bx = clamp(sp.x - wpx / 2, 4, this.W - wpx - 4);
        this.rect(bx, sp.y - 18, wpx, 11, INK, 0.88);
        this.strokeRect(bx, sp.y - 18, wpx, 11, n.accent, 0.6);
        this.text(msg, bx + 4, sp.y - 15, "#ffffff");
      }
    }

    // Enemy health bars & task labels
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const sp = this.toScreen2D(cam, e.x, e.y, e.z + 24);
      if (!sp) continue;
      const w = e.kind === "brute" ? 24 : 16;
      this.rect(sp.x - w / 2 - 1, sp.y - 1, w + 2, 4, INK, 0.85);
      this.rect(sp.x - w / 2, sp.y, Math.round((w * e.hp) / e.maxHp), 2, "#ff4d6d");
      if (e.taskTitle && Math.hypot(e.x - s.hero.x, e.y - s.hero.y) < 140) {
        this.textC(PixelPainter.clip(e.taskTitle, 14), sp.x, sp.y - 8, e.accent);
      }
    }

    // Bridge project sign labels when near a crossing
    for (const b of s.bridges) {
      if (Math.hypot(b.x - s.hero.x, b.y - s.hero.y) > 130) continue;
      const sp = this.toScreen2D(cam, b.x, b.y, 22);
      if (sp) {
        this.textC(PixelPainter.clip(b.projectName, 16), sp.x, sp.y - 4, b.accent);
      }
    }

    // Floating pop texts
    for (const p of s.pops) {
      const sp = this.toScreen2D(cam, p.x, p.y, p.z);
      if (sp) this.textC(p.text, sp.x, sp.y, p.color);
    }

    // Rain streaks during a rain squall
    if (s.weather === "squall" && !s.calm && s.state === "play") {
      for (let i = 0; i < 22; i++) {
        const rx = ((i * 67 + s.t * 3) % (this.W + 16)) - 8;
        const ry = ((i * 43 + s.t * 7) % (this.H + 16)) - 8;
        this.line(rx, ry, rx - 3, ry + 7, "#8fb8ff", 0.42);
      }
    }
  }

  private drawHud(cam: Cam3D): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const lx = f.top.lx, rx = f.top.rx, ty = f.top.y;

    this.band(0, ty + 24, 0.65);

    const phaseCol = s.phase === "day" ? "#fff2a0" : s.phase === "dusk" ? "#ff9e44" : "#8fb8ff";
    const weatherTag = s.weather === "squall" ? " · RAIN" : s.weather === "breeze" ? " · WIND" : "";
    const phaseLabel = `DAY ${s.day} · ${s.phase.toUpperCase()}${weatherTag}`;
    this.circle(lx + 3, ty + 3, 3, phaseCol);
    this.text(phaseLabel, lx + 9, ty + 1, phaseCol);

    const sc = String(s.score).padStart(5, "0");
    this.text(sc, rx - textWidth(sc), ty + 1, "#fff2a0");

    // Second row: Fire Fuel Bar, Wood Count, Hero HP
    const fireBarW = 48;
    const fireCol = !s.fire.lit ? "#8b98bc" : s.fire.fuel < 25 ? "#ff4d6d" : "#ff9e44";
    this.text("FIRE", lx, ty + 10, fireCol);
    this.rect(lx + 19, ty + 11, fireBarW, 4, "#151c2e");
    const fuelW = s.fire.lit ? Math.round((fireBarW * clamp(s.fire.fuel, 0, s.fire.maxFuel)) / s.fire.maxFuel) : 0;
    this.rect(lx + 19, ty + 11, fuelW, 4, fireCol);

    const woodFull = s.hero.wood >= s.hero.maxWood;
    const woodStr = `WOOD ${s.hero.wood}/${s.hero.maxWood}`;
    this.text(woodStr, lx + 72, ty + 10, woodFull ? "#ffb347" : "#d9b078");

    const hpStr = `HP ${Math.ceil(s.hero.hp)}`;
    this.text(hpStr, rx - textWidth(hpStr), ty + 10, s.hero.hp < 35 ? "#ff4d6d" : "#8dff9a");

    // Day-to-night cycle progress bar
    const frac = clamp(s.cycleTick / CYCLE_FRAMES, 0, 1);
    const barW = rx - lx;
    this.rect(lx, ty + 18, barW, 2, "#151c2e");
    this.rect(lx, ty + 18, Math.round(barW * frac), 2, phaseCol);
    this.rect(lx + Math.round(barW * DUSK_FRAC), ty + 17, 1, 4, "#ff9e44");
    this.rect(lx + Math.round(barW * NIGHT_FRAC), ty + 17, 1, 4, "#ff4d6d");

    // Compass Strip (showing bearings to Home Camp, Wanderer Fires, and Night Threats) + MAP button
    const mb = s.mapButtonRect();
    this.drawCompass(cam, lx, mb.x - 6, ty + 23);
    this.rect(mb.x, mb.y - 8, mb.w, mb.h, s.showMap ? "#fff2a0" : INK, 0.85);
    this.strokeRect(mb.x, mb.y - 8, mb.w, mb.h, "#c7e4ff", 0.7);
    this.textC("MAP", mb.x + mb.w / 2, mb.y - 5, s.showMap ? INK : "#c7e4ff");

    if (s.bannerTimer > 0) {
      const by = ty + 38;
      this.band(by - 2, 13, 0.6);
      this.textC(PixelPainter.clip(s.bannerText, 38), f.content.cx, by + 2, s.bannerColor);
    }

    // Trade with Wanderer NPC, Light Bridge Watchfire, OR Feed/Light Main Fire button
    const npc = s.nearbyNpc;
    const brazier = s.nearbyBrazier;
    if (npc) {
      const fb = s.feedButtonRect();
      const cost = s.npcUpgradeCost(npc);
      const canAfford = s.hero.wood >= cost && npc.level < npc.maxLevel;
      this.rect(fb.x, fb.y, fb.w, fb.h, INK, 0.92);
      this.strokeRect(fb.x, fb.y, fb.w, fb.h, canAfford ? npc.accent : "#5b6b82");
      const shortUpgrade = npc.upgradeLabel.split(" (")[0];
      const label =
        npc.level >= npc.maxLevel
          ? `${npc.name}: MAXED`
          : `${shortUpgrade} (${cost}W)${s.inputMode === "pointer" ? " (E)" : ""}`;
      this.textC(PixelPainter.clip(label, Math.floor((fb.w - 6) / 4)), fb.x + fb.w / 2, fb.y + 6, canAfford ? "#fff2a0" : "#8b98bc");
    } else if (brazier) {
      const fb = s.feedButtonRect();
      const canAfford = s.hero.wood >= 2;
      this.rect(fb.x, fb.y, fb.w, fb.h, INK, 0.92);
      this.strokeRect(fb.x, fb.y, fb.w, fb.h, canAfford ? "#ffb347" : "#5b6b82");
      const label = `LIGHT WATCHFIRE (2W)${s.inputMode === "pointer" ? " (E)" : ""}`;
      this.textC(PixelPainter.clip(label, Math.floor((fb.w - 6) / 4)), fb.x + fb.w / 2, fb.y + 6, canAfford ? "#fff2a0" : "#8b98bc");
    } else if (s.canFeedFire) {
      const fb = s.feedButtonRect();
      this.rect(fb.x, fb.y, fb.w, fb.h, INK, 0.9);
      this.strokeRect(fb.x, fb.y, fb.w, fb.h, "#ffb347");
      const label = !s.fire.lit
        ? s.inputMode === "pointer" ? "LIGHT FIRE (E)" : "TAP: LIGHT FIRE"
        : s.inputMode === "pointer" ? "FEED FIRE +1 WOOD (E)" : "TAP: FEED FIRE";
      this.textC(PixelPainter.clip(label, Math.floor((fb.w - 6) / 4)), fb.x + fb.w / 2, fb.y + 6, "#fff2a0");
    }

    // On-screen action button (Chop / Attack)
    const ab = s.actionButtonRect();
    const spec = HERO_SPECS[s.heroClass];
    const target = s.findActionTarget();
    const actLabel = target?.kind === "enemy" ? "ATK" : target?.kind === "tree" ? "CHOP" : s.heroClass === "magic" ? "CAST" : s.heroClass === "range" ? "SHOT" : "AXE";
    this.rect(ab.x, ab.y, ab.w, ab.h, INK, 0.85);
    this.strokeRect(ab.x, ab.y, ab.w, ab.h, spec.accent);
    this.textC(actLabel, ab.x + ab.w / 2, ab.y + 7, spec.accent);
    this.textC(s.inputMode === "pointer" ? "SPC" : "TAP", ab.x + ab.w / 2, ab.y + 16, "#c7e4ff");
  }

  /**
   * Compass strip below the HUD: pins Home Camp, the 4 Wanderer NPC fires, and
   * active Night Threats along the camera's ground-plane bearing.
   */
  private drawCompass(cam: Cam3D, lx: number, rx: number, y: number): void {
    const s = this.sim;
    const mid = (lx + rx) / 2;
    const half = (rx - lx) / 2 - 6;
    this.rect(lx, y + 3, rx - lx, 1, "#c7e4ff", 0.35);
    this.rect(Math.round(mid), y + 1, 1, 5, "#c7e4ff", 0.6);

    const leads: { x: number; y: number; label: string; col: string; hot: boolean }[] = [
      {
        x: s.fire.x,
        y: s.fire.y,
        label: "CAMP",
        col: s.fire.fuel < 35 ? "#ff4d6d" : "#ffb347",
        hot: s.heroFireDist > 90 || s.phase !== "day" || s.fire.fuel < 40,
      },
      ...s.npcs.map((n) => ({
        x: n.fireX,
        y: n.fireY,
        label: n.name,
        col: n.accent,
        hot: s.phase === "day" && s.hero.wood >= s.npcUpgradeCost(n) && n.level < n.maxLevel,
      })),
    ];

    for (const l of leads) {
      const dx = l.x - s.hero.x, dy = l.y - s.hero.y;
      const d = Math.hypot(dx, dy);
      if (d < 22) continue;
      const a = Math.atan2(dx * cam.rx + dy * cam.ry, dx * cam.fx + dy * cam.fy);
      const k = a / (Math.PI / 2);
      const edge = Math.abs(k) > 1;
      const px = Math.round(mid + clamp(k, -1, 1) * half);
      const pulse = l.hot && !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
      if (edge) {
        this.text(k < 0 ? "<" : ">", px - 1, y, l.col);
      } else {
        this.rect(px - 1 - pulse, y + 1 - pulse, 3 + pulse * 2, 5 + pulse * 2, l.col);
        this.px(px, y + 3, INK);
      }
      if ((l.label === "CAMP" && d > 85) || (!edge && Math.abs(k) < 0.22)) {
        const tag = `${l.label} ${Math.round(d / 10)}M`;
        const lbx = clamp(px, lx + textWidth(tag) / 2, rx - textWidth(tag) / 2);
        this.textC(tag, lbx, y + 8, l.col);
      }
    }
  }

  /**
   * Top-down Forest Map (`M` or `MAP` button), pausing the clock while open:
   * - River & two project bridges (+ watchfire status)
   * - Standing trees (green dots) vs. chopped regrowing stumps (brown dots)
   * - Central campfire & its light ring
   * - Four Wanderer NPC fires, their biome names, and upgrade levels
   * - Hero position & active night enemies
   */
  private drawMap(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const cx = f.content.cx;
    this.rect(0, 0, this.W, this.H, INK, 0.9);

    const top = f.top.y + 28;
    const R = Math.floor(Math.max(48, Math.min((f.content.rx - f.content.lx) / 2 - 10, (f.bottom.y - top - 44) / 2)));
    const cy = top + 12 + R;
    const scale = R / 540;
    const at = (wx: number, wy: number): [number, number] => [
      Math.round(cx + wx * scale),
      Math.round(cy - wy * scale),
    ];

    this.textC("THE FOREST MAP", cx, top, "#fff2a0");
    this.rect(cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4, "#111b14");
    this.strokeRect(cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4, "#3a4e3d");

    // 1. Dirt roads connecting camp, bridges and wanderer fires
    const roads: [number, number, number, number][] = [
      [0, 0, -115, s.riverCenterY(-115)],
      [-115, s.riverCenterY(-115), -210, 296],
      [0, 0, 135, s.riverCenterY(135)],
      [135, s.riverCenterY(135), 225, 298],
      [0, 0, -215, -195],
      [0, 0, 210, -185],
    ];
    for (const [ax, ay, bx, by] of roads) {
      const [x0, y0] = at(ax, ay), [x1, y1] = at(bx, by);
      this.line(x0, y0, x1, y1, "#593e28");
    }

    // 2. Winding river across the map
    for (let wx = -500; wx < 500; wx += 20) {
      const [x0, y0] = at(wx, s.riverCenterY(wx));
      const [x1, y1] = at(wx + 20, s.riverCenterY(wx + 20));
      this.line(x0, y0, x1, y1, "#4a8a9e");
      this.line(x0, y0 + 1, x1, y1 + 1, "#4a8a9e");
    }

    // 3. Arched bridges & watchfires
    for (const b of s.bridges) {
      const [bx, by] = at(b.x, b.y);
      this.rect(bx - 3, by - 4, 6, 8, "#a67140");
      if (b.brazierLit) this.circle(bx, by + 4, 2, "#ffb347");
    }

    // 4. Trees: green for standing, brown for chopped stumps regrowing
    let standing = 0, regrowing = 0;
    for (const tr of s.trees) {
      if (Math.abs(tr.x) > 520 || Math.abs(tr.y) > 520) continue;
      const [tx, ty] = at(tr.x, tr.y);
      if (tr.respawnTimer > 0) {
        regrowing++;
        this.px(tx, ty, "#7a5230", 1);
      } else {
        standing++;
        this.px(tx, ty, tr.kind === "birch" ? "#7cc46a" : "#3d6e3a", 2);
      }
    }

    // 5. Campfire & light radius ring
    const [fx, fy] = at(s.fire.x, s.fire.y);
    if (s.fire.lit) {
      this.circle(fx, fy, Math.max(4, Math.round(s.fireLightRadius * scale)), "#ffb347", 0.5, true);
    }
    this.circle(fx, fy, 3, s.fire.lit ? "#ffb347" : "#8b98bc");

    // 6. Four Wanderer NPC Fires & their upgrade levels
    for (const n of s.npcs) {
      const [nx, ny] = at(n.fireX, n.fireY);
      this.circle(nx, ny, 2.5, n.accent);
      const tag = `${n.name}${n.level > 0 ? ` L${n.level}` : ""}`;
      this.textC(tag, clamp(nx, cx - R + 16, cx + R - 16), ny - 8, n.accent);
    }

    // 7. Night enemies (red dots)
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const [ex, ey] = at(e.x, e.y);
      this.px(ex, ey, "#ff4d6d", 2);
    }

    // 8. Hero marker
    const [hx, hy] = at(s.hero.x, s.hero.y);
    const pulse = !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
    this.circle(hx, hy, 3 + pulse, "#ffffff");
    this.circle(hx, hy, 1.8, HERO_SPECS[s.heroClass].accent);

    this.textC(`TREES: ${standing} STANDING · ${regrowing} REGROWING (3D)`, cx, cy + R + 8, "#a8e05f");
    this.textC(`UPGRADES: ATK L${s.upgrades.power} · BOOTS L${s.upgrades.boots} · RESIN L${s.upgrades.hearth} · WISP L${s.upgrades.wisp}`, cx, cy + R + 18, "#c7e4ff");
    if ((s.t >> 5) & 1) {
      this.textC(s.inputMode === "pointer" ? "PRESS M OR CLICK TO CLOSE" : "TAP TO CLOSE MAP", cx, cy + R + 30, "#ffffff");
    }
  }

  private drawTitle(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const cx = f.content.cx;
    const top = f.top.y + 10;

    this.band(top - 4, 42, 0.68);
    this.textC("A LITTLE FIRE", cx, top + 2, "#ffb347", 2);
    this.textC("CHOP BY DAY · DEFEND THE FLAME BY NIGHT", cx, top + 20, "#fff2a0");
    this.textC("SEEK WANDERER FIRES TO TRADE WOOD FOR UPGRADES", cx, top + 29, "#a8e05f");

    const cards = s.classCardRects();
    for (const c of cards) {
      const spec = HERO_SPECS[c.id];
      const sel = s.heroClass === c.id;
      this.rect(c.x, c.y, c.w, c.h, sel ? "#1b2838" : INK, 0.9);
      this.strokeRect(c.x, c.y, c.w, c.h, sel ? spec.accent : "#3a465e");

      this.textC(spec.id.toUpperCase(), c.x + c.w / 2, c.y + 6, sel ? spec.accent : "#c7d4e6");
      this.textC(spec.name, c.x + c.w / 2, c.y + 16, "#ffffff");

      const ix = c.x + c.w / 2, iy = c.y + 36;
      this.circle(ix, iy, 10, spec.cloak, 0.7);
      if (c.id === "range") {
        this.line(ix - 3, iy - 6, ix + 3, iy, spec.accent);
        this.line(ix + 3, iy, ix - 3, iy + 6, spec.accent);
        this.line(ix - 5, iy, ix + 5, iy, "#fff2a0");
      } else if (c.id === "magic") {
        this.line(ix - 4, iy + 5, ix + 3, iy - 4, "#d9b078");
        this.rect(ix + 1, iy - 6, 4, 4, "#2ee6c8");
        this.px(ix - 4, iy - 3, "#2ee6c8", 2);
        this.px(ix + 5, iy + 2, "#a8fff0", 2);
      } else {
        this.line(ix - 4, iy + 5, ix + 3, iy - 5, "#d9b078");
        this.rect(ix, iy - 5, 5, 4, spec.accent);
      }

      const stat = c.id === "range" ? "LONG RANGE" : c.id === "magic" ? "AOE MAGIC" : "FAST CHOP";
      this.textC(stat, c.x + c.w / 2, c.y + 52, spec.accent);
      this.textC(spec.weapon, c.x + c.w / 2, c.y + 62, "#8b98bc");
    }

    const sb = s.startButtonRect();
    this.rect(sb.x, sb.y, sb.w, sb.h, "#1b2838", 0.92);
    this.strokeRect(sb.x, sb.y, sb.w, sb.h, "#ffb347");
    const startText = s.inputMode === "pointer" ? "SPARK THE FIRE (SPACE)" : "TAP TO SPARK THE FIRE";
    this.textC(startText, sb.x + sb.w / 2, sb.y + 7, (s.t >> 4) & 1 ? "#fff2a0" : "#ffb347");

    if (s.best > 0) {
      this.textC(`BEST ${s.best}`, cx, f.bottom.y - 8, "#c7d4e6");
    }
  }

  private drawGameOver(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const w = Math.min(210, f.content.rx - f.content.lx - 12);
    const h = 104;
    const x = Math.round(f.content.cx - w / 2);
    const midY = (f.top.y + f.bottom.y) / 2;
    const y = Math.round(midY - h / 2);

    this.rect(x, y, w, h, INK, 0.94);
    this.strokeRect(x, y, w, h, "#ff4d6d");

    this.textC("THE FIRE FADED", f.content.cx, y + 10, "#ff4d6d", 2);
    this.textC(PixelPainter.clip(s.bannerText, 32), f.content.cx, y + 28, "#ffb347");
    this.textC(`NIGHTS: ${s.nightsSurvived} · TREES: ${s.treesChopped} · TRADES: ${s.tradesMade}`, f.content.cx, y + 42, "#c7e4ff");
    this.textC(`FOES SLAIN: ${s.foesSlain} · TASKS: ${s.cleared.length}`, f.content.cx, y + 54, "#8dff9a");
    this.textC(`SCORE ${s.score} · BEST ${s.best}`, f.content.cx, y + 68, "#fff2a0");

    if ((s.t >> 4) & 1) {
      this.textC(s.inputMode === "pointer" ? "SPACE OR CLICK TO TRY AGAIN" : "TAP TO TRY AGAIN", f.content.cx, y + 86, "#ffffff");
    }
  }
}
