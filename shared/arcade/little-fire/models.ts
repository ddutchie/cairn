/**
 * A Little Fire — voxel and low-poly 3D models.
 *
 * Characters (Ranger, Mage, Warrior), scattered Wanderer NPCs with their own
 * little fires, camp props (tent, fire pit, wood log), night enemies (shadow imp,
 * forest stalker, task brute), and faceted low-poly forest & terrain landmarks
 * (round-canopy trees, birch trees, tree stumps, cavern arches, amber crag
 * pillars, crystal clusters, stone ruin pillars, rocks and flower clumps).
 */

import { lerpHex } from "../pixel/kinds";
import { LowPoly, type FaceStyle } from "../pixel/lowpoly";
import { makeModel, type Model } from "../pixel/models";
import { meshFromModel, type Mesh3D } from "../pixel/raster3d";
import { mulberry32 } from "../pixel/terrain";

export type HeroClass = "range" | "magic" | "melee";

export interface HeroSpec {
  id: HeroClass;
  name: string;
  weapon: string;
  blurb: string;
  accent: string;
  cloak: string;
  range: number;
  cooldown: number;
  damage: number;
  chopPower: number;
  speed: number;
}

export const HERO_SPECS: Record<HeroClass, HeroSpec> = {
  range: {
    id: "range",
    name: "RANGER",
    weapon: "OAK BOW",
    blurb: "FAST ARROWS · LONG REACH",
    accent: "#a8e05f",
    cloak: "#4d7c32",
    range: 135,
    cooldown: 16,
    damage: 14,
    chopPower: 1.0,
    speed: 2.15,
  },
  magic: {
    id: "magic",
    name: "MYSTIC",
    weapon: "TEAL STAFF",
    blurb: "ARCANE BURST · SPLASH MAGIC",
    accent: "#2ee6c8",
    cloak: "#246b78",
    range: 112,
    cooldown: 22,
    damage: 18,
    chopPower: 1.1,
    speed: 1.98,
  },
  melee: {
    id: "melee",
    name: "WARDEN",
    weapon: "HEARTH AXE",
    blurb: "ARMOR · LIFESTEAL · FAST CHOP",
    accent: "#ff9e44",
    cloak: "#8f3d24",
    range: 48,
    cooldown: 18,
    damage: 26,
    chopPower: 1.8,
    speed: 2.12,
  },
};

const heroCache = new Map<string, Model>();

/**
 * Hero voxel model (11×11×16), facing -Y in local model coordinates.
 * Pose 0 = idle, 1 = left stride, 2 = right stride / swing.
 */
export function heroModel(cls: HeroClass, pose: 0 | 1 | 2): Model {
  const key = `${cls}:${pose}`;
  const hit = heroCache.get(key);
  if (hit) return hit;

  const spec = HERO_SPECS[cls];
  const step = pose === 0 ? 0 : pose === 1 ? 1 : -1;
  const m = makeModel(11, 11, 16, (x, y, z) => {
    const dx = x - 5, dy = y - 5;
    const adx = Math.abs(dx), ady = Math.abs(dy);

    // Weapon held on the right hand (+X side, extending forward toward -Y)
    if (x >= 8 && z >= 5 && z <= 13) {
      if (cls === "range") {
        // Tall curved hunting bow in the x=8 plane (belly drawn toward -Y)
        // with a bright full-length string and a chunkier grip.
        if (x === 8 && z >= 4 && z <= 13) {
          const arcY = 4.5 - 2.0 * Math.sin((Math.PI * (z - 4)) / 9);
          if (Math.abs(y - arcY) < 0.6) return "#c98a4b";
          if (y === 5) return "#eef3fc";
        }
        if (x === 9 && z >= 7 && z <= 10) {
          const arcY = 4.5 - 2.0 * Math.sin((Math.PI * (z - 4)) / 9);
          if (Math.abs(y - arcY) < 0.9) return "#a8713a";
        }
      } else if (cls === "magic") {
        // Staff shaft + glowing teal crystal head
        if (x === 8 && y === 3 && z >= 4 && z <= 11) return "#6e4726";
        if (x >= 7 && x <= 9 && y >= 2 && y <= 4 && z >= 12 && z <= 14 && Math.abs(x - 8) + Math.abs(y - 3) <= 1) {
          return z === 13 ? "#a8fff0" : "#2ee6c8";
        }
      } else {
        // Hearth axe: haft + broad iron/amber blade
        if (x === 8 && y === 3 && z >= 5 && z <= 11) return "#7a4a2a";
        if (x === 8 && y >= 1 && y <= 3 && z >= 10 && z <= 13) return y === 1 ? "#ffb347" : "#c7d4e6";
      }
    }

    // Boots & legs
    if (z < 4) {
      if (adx !== 1 && adx !== 2) return null;
      const legShift = dx < 0 ? step : -step;
      if (Math.abs(dy - legShift) <= 1) return z < 2 ? "#2b1d14" : "#3d4659";
      return null;
    }

    // Tunic & cloak
    if (z < 10) {
      if (adx > 3 || ady > 2) return null;
      if (adx === 3 && ady === 2) return null;
      if (z === 6 && adx <= 2 && ady <= 2) return "#52331c"; // belt
      if (dy >= 1 || adx === 3) return z % 2 ? spec.cloak : lerpHex(spec.cloak, "#0a0f1e", 0.2);
      return z % 2 ? "#4a3b2c" : "#5e4b38";
    }

    // Head & hood/hat
    if (z < 14) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      if (z === 11 && dy === -2 && adx === 1) return cls === "magic" ? "#2ee6c8" : "#1a1412"; // eyes
      if (dy <= -1 && z <= 12) return "#f0c8a0";
      return spec.cloak;
    }

    // Class crest/hat tip
    if (z === 14 && adx <= 1 && ady <= 1) return spec.accent;
    if (z === 15 && cls === "magic" && adx === 0 && ady === 0) return "#2ee6c8";
    return null;
  });

  heroCache.set(key, m);
  return m;
}

/** Scattered Wanderer NPCs and nomadic rim peddler who trade for wood. */
export type NpcRole = "smith" | "wayfarer" | "keeper" | "mystic" | "peddler";

const npcCache = new Map<string, Model>();

export function npcModel(role: NpcRole, accent: string): Model {
  const key = `${role}:${accent}`;
  const hit = npcCache.get(key);
  if (hit) return hit;

  const cloak =
    role === "smith"
      ? "#8c4830"
      : role === "wayfarer"
        ? "#3d7a4c"
        : role === "keeper"
          ? "#c98636"
          : role === "peddler"
            ? "#5c3a6e"
            : "#2e6b7e";

  const m = makeModel(11, 11, 16, (x, y, z) => {
    const dx = x - 5, dy = y - 5;
    const adx = Math.abs(dx), ady = Math.abs(dy);

    // Role prop held on side (hammer, lantern, staff)
    if (x === 8 && y === 3 && z >= 4 && z <= 11) {
      if (role === "smith") return z >= 9 ? "#a8b4c4" : "#6e4726";
      if (role === "keeper") return z >= 8 && z <= 10 ? "#fff2a0" : "#52331c";
      if (role === "peddler") return z >= 9 ? "#ffe066" : "#6e4726";
      return "#6e4726";
    }
    if (role === "mystic" && x === 8 && y === 3 && z === 12) return "#2ee6c8";
    if (role === "peddler" && ((x === 8 && y === 3 && z === 12) || (x === 8 && y === 2 && z >= 10 && z <= 11))) {
      return z === 12 ? "#fff6c2" : "#ffe066";
    }

    if (z < 4) {
      return (adx === 1 || adx === 2) && ady <= 1 ? (z < 2 ? "#241810" : "#3a322c") : null;
    }
    if (z < 10) {
      if (adx > 3 || ady > 2 || (adx === 3 && ady === 2)) return null;
      // Backpack / bedroll on back (+Y); peddler carries an oversized gold-trimmed pack
      if (dy === 2 && adx <= 2 && z >= 6 && z <= 9) {
        return role === "peddler" && z === 9 ? "#d49b4b" : "#6e4c2e";
      }
      if (z === 6) return "#4a2e1b";
      return (x + z) % 2 ? cloak : lerpHex(cloak, accent, 0.35);
    }
    if (z < 14) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      if (z === 11 && dy === -2 && adx === 1) return "#1a1412";
      if (dy <= -1 && z <= 12) return "#ecc49c";
      return accent;
    }
    // Wide traveler hat brim & crown
    if (z === 14 && adx <= 3 && ady <= 3 && adx + ady <= 4) return accent;
    if (z === 15 && adx <= 1 && ady <= 1) return lerpHex(accent, "#fff2a0", 0.3);
    return null;
  });

  npcCache.set(key, m);
  return m;
}

/** Enemy kinds: shadow imp (fast), stalker (hunter wolf), dusk bat (flying swooper), task brute (siege tank), cinder titan (boss). */
export type FoeKind = "imp" | "stalker" | "brute" | "titan" | "bat";

const foeCache = new Map<FoeKind, Model>();

export function foeModel(kind: FoeKind): Model {
  const hit = foeCache.get(kind);
  if (hit) return hit;

  const m =
    kind === "bat"
      ? // Dusk bat (13x9x9), facing -Y: compact violet-charcoal body with wide scalloped wings & magenta eyes
        makeModel(13, 9, 9, (x, y, z) => {
          const dx = Math.abs(x - 6);
          // Central body + pointed ears (x 5..7)
          if (dx <= 1) {
            if (z >= 2 && z <= 6 && y >= 2 && y <= 6) {
              if (y === 2 && z === 5 && dx === 1) return "#ff4d9e"; // glowing eyes
              if (y === 2 && z === 4 && dx === 0) return "#1c1328"; // snout
              return (x + y + z) % 2 ? "#2c1e3e" : "#1e142c";
            }
            if (z === 7 && y === 3 && dx === 1) return "#4a2c63"; // pointed ears
            return null;
          }
          // Wide bat wings (x 0..4 and x 8..12)
          if (dx >= 2 && dx <= 6 && y >= 3 && y <= 6) {
            const topZ = dx <= 4 ? 6 : 5;
            const botZ = dx === 2 ? 3 : dx === 3 ? 2 : dx === 4 ? 3 : dx === 5 ? 2 : 3;
            if (z >= botZ && z <= topZ) {
              // Leading bone edge along y=3, z=topZ
              if (y === 3 && z === topZ) return "#4a3066";
              if (y === 6 && z === botZ) return null; // scalloped trailing edge
              return (x + z) % 2 ? "#28193b" : "#3a2352";
            }
          }
          return null;
        })
      : kind === "imp"
      ? makeModel(9, 9, 11, (x, y, z) => {
          const dx = Math.abs(x - 4), dy = Math.abs(y - 4);
          if (z < 2) return dx === 1 && dy <= 1 ? "#1a1228" : null;
          if (z < 7) return dx + dy <= 3 ? (z % 2 ? "#2d1f44" : "#3f2b5e") : null;
          if (z < 10) {
            if (dx > 2 || dy > 2) return null;
            // Big hot-pink gaze: two voxels tall so it reads at night distance.
            if ((z === 8 || z === 9) && y === 2 && dx === 1) return "#ff6b8a";
            return "#241838";
          }
          // Horns
          return z === 10 && dx === 2 && dy === 0 ? "#ff4d6d" : null;
        })
      : kind === "stalker"
        ? // Forest stalker: a lean four-legged shadow wolf (slice 25), facing −Y.
          makeModel(9, 16, 11, (x, y, z) => {
            const dx = Math.abs(x - 4);
            // Legs: front pair at y 4, back pair at y 11, x 2 and 6.
            if (z < 4) return (x === 2 || x === 6) && (y === 4 || y === 11) ? "#16202a" : null;
            // Body: z 4..7 from the shoulders (y 3) to the haunch (y 12), a raised ridge.
            if (z < 8 && y >= 3 && y <= 12) {
              if (dx > 2 || (z === 7 && dx > 1)) return null;
              return z === 7 ? "#2f4659" : (x + y + z) % 2 ? "#263849" : "#1b2836";
            }
            // Head: muzzle forward (y 0..3), eyes in the brow.
            if (y <= 3 && z >= 5 && z <= 8) {
              if (dx > 1 || (y === 0 && z > 6)) return null;
              if (z === 7 && y === 1 && dx === 1) return "#7cf5e6";
              return "#2f4659";
            }
            if (z === 9 && y === 2 && dx === 1) return "#527994"; // ears
            // Tail: up and back from the haunch.
            if (x === 4 && y >= 13 && y <= 15 && z === 6 + (y - 13)) return "#263849";
            return null;
          })
        : kind === "titan"
          ? // Cinder Titan boss (15x15x20), facing −Y with glowing magma chest & heavy slam fists
            makeModel(15, 15, 20, (x, y, z) => {
              const dx = Math.abs(x - 7), dy = Math.abs(y - 7);
              // Broad basalt legs
              if (z < 4) return dx >= 1 && dx <= 3 && dy <= 2 ? (z < 2 ? "#1c121a" : "#2c1a26") : null;
              // Armored obsidian torso + magma core fissure + heavy club-fists on sides
              if (z < 14) {
                if (dx >= 5 && dx <= 6 && dy <= 2 && z >= 5 && z <= 13) {
                  return z >= 12 || z <= 7 ? "#ff7242" : "#3a222e";
                }
                if (dx <= 4 && dy <= 3 && !(dx === 4 && dy === 3)) {
                  if (y <= 4 && dx <= 1 && z >= 6 && z <= 11) {
                    return z >= 8 && z <= 9 && dx === 0 ? "#fff2a0" : z >= 7 && z <= 10 ? "#ffb347" : "#ff5a2a";
                  }
                  if (z === 12 && dx >= 3) return "#ff7242";
                  return (x + y + z) % 2 ? "#2d1924" : "#1f1119";
                }
                return null;
              }
              // Horned obsidian helm + blazing amber eyes
              if (z < 18) {
                if (dx > 2 || dy > 2 || (dx === 2 && dy === 2)) return null;
                if (z === 15 && y === 5 && dx === 1) return "#fff2a0";
                return z === 17 ? "#3a1d2b" : "#24131c";
              }
              return z <= 19 && dx === 3 && dy <= 1 ? (z === 19 ? "#ffb347" : "#ff5a2a") : null;
            })
          : makeModel(13, 13, 16, (x, y, z) => {
            const dx = Math.abs(x - 6), dy = Math.abs(y - 6);
            if (z < 3) return dx >= 1 && dx <= 3 && dy <= 2 ? "#22161c" : null;
            if (z < 11) {
              if (dx > 4 || dy > 3 || (dx === 4 && dy === 3)) return null;
              if (z === 7 || z === 8) return dx === 4 ? "#ff7242" : "#592832";
              return (x + y + z) % 2 ? "#3d1e28" : "#2b141d";
            }
            if (z < 15) {
              if (dx > 2 || dy > 2) return null;
              if (z === 12 && y === 4 && dx === 1) return "#ffb347";
              return "#4f2532";
            }
            return z === 15 && dx === 2 && dy <= 1 ? "#ff7242" : null;
          });

  foeCache.set(kind, m);
  return m;
}

let cachedPenguin: Model | null = null;

/**
 * Friendly campfire penguin (9×9×13), facing -Y.
 * Waddles in to cozy up by the hearth and sometimes leaves carrying a glowing ember.
 */
export function penguinModel(): Model {
  if (cachedPenguin) return cachedPenguin;
  cachedPenguin = makeModel(9, 9, 13, (x, y, z) => {
    const dx = x - 4, dy = y - 4;
    const adx = Math.abs(dx), ady = Math.abs(dy);

    // Webbed orange feet
    if (z < 2) {
      if ((x === 2 || x === 3 || x === 5 || x === 6) && y >= 2 && y <= 5) {
        return z === 0 ? "#e07020" : "#ff9436";
      }
      return null;
    }

    // Side flippers (classified separately in the penguin rig)
    if (adx === 3 && y >= 3 && y <= 5 && z >= 3 && z <= 7) {
      return z <= 4 ? "#2c3852" : "#1c2436";
    }

    // Little tail stub at back (+Y)
    if (x === 4 && y === 7 && z >= 2 && z <= 3) return "#1c2436";

    // Plump oval torso with crisp white belly on front (-Y)
    if (z < 9) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      if (y <= 3 && adx <= 1) return z === 2 ? "#d7e2ec" : "#f0f5fa";
      if (y === 2 && adx === 2 && z >= 3 && z <= 7) return "#dce6f0";
      return (x + y + z) % 2 ? "#253047" : "#1a2233";
    }

    // Orange beak sticking forward at -Y
    if (x === 4 && y <= 1 && z === 10) return y === 0 ? "#ffb347" : "#ff8c32";

    // Rounded head + bright eyes + white cheeks
    if (z <= 11) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      if (z === 11 && y === 2 && adx === 1) return "#0b0f18"; // eyes
      if (z === 10 && y === 2 && adx <= 1) return "#eef4fa"; // bright face/cheeks
      if (z === 10 && y === 3 && adx === 2) return "#dde7f0";
      return (x + z) % 2 ? "#242e44" : "#1a2233";
    }

    // Crown top
    if (z === 12 && adx <= 1 && ady <= 1) return "#242e44";
    return null;
  });
  return cachedPenguin;
}

let cachedRanges: Mesh3D[] | null = null;

/**
 * Distant alpine ranges (Alaska Range look): three archetypes sharing one
 * ridgeline footprint (~700 wide along local X) so the horizon never reads as
 * triplets — a broad snow dome massif, a snowfield bristling with dark rock
 * needles, and a serrated knife-edge ridge. Every variant overlaps its peaks
 * and stitches them with high snowy saddles so it reads as one continuous
 * range, over a dark forested foothill mass.
 *
 * Snow vs rock is picked per face by slope (`top`/`topAt`): gentle faces carry
 * the snowfields, steep faces and ribs show the dark rock underneath.
 * (Poly budget assumes the GPU path; the auto-LOD still covers software.)
 */
export function getMountainRanges(): Mesh3D[] {
  if (cachedRanges) return cachedRanges;
  const SNOW = "#dfe8f2";
  const ROCK = "#1f2733";
  /** Snow on anything gentler than `topAt`, bare rock on the steep faces. */
  const alpine = (topAt: number): FaceStyle => ({ c: ROCK, top: SNOW, topAt, vary: 0.05 });
  const rock: FaceStyle = { c: ROCK, vary: 0.1 };
  const scree: FaceStyle = { c: "#2a3340", vary: 0.1 };
  const forest: FaceStyle = { c: "#1c2620", vary: 0.1 };
  type R = (a: number, b: number) => number;
  /** Build, clipping every face to the ground plane so no skirts or
   * undersides hang below z = 0 (from a low camera they read as floating
   * mirrors under the range). Winding and flat face colour are preserved. */
  const build = (lp: LowPoly): Mesh3D => {
    const clipped: typeof lp.tris = [];
    for (const t of lp.tris) {
      const px = [t.ax, t.bx, t.cx], py = [t.ay, t.by, t.cy], pz = [t.az, t.bz, t.cz];
      const pw = t.sw ?? [0, 0, 0];
      // Sutherland–Hodgman against z >= 0.
      const qx: number[] = [], qy: number[] = [], qz: number[] = [], qw: number[] = [];
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3;
        const sz = pz[i], ez = pz[j];
        const sin = sz >= 0, ein = ez >= 0;
        if (sin && ein) {
          qx.push(px[j]); qy.push(py[j]); qz.push(ez); qw.push(pw[j]);
        } else if (sin !== ein) {
          const k = sz / (sz - ez);
          qx.push(px[i] + (px[j] - px[i]) * k);
          qy.push(py[i] + (py[j] - py[i]) * k);
          qz.push(0);
          qw.push(pw[i] + (pw[j] - pw[i]) * k);
          if (ein) {
            qx.push(px[j]); qy.push(py[j]); qz.push(ez); qw.push(pw[j]);
          }
        }
      }
      for (let i = 1; i + 1 < qx.length; i++) {
        // Skip slivers flattened onto the plane (zero area -> NaN raster).
        const ux = qx[i] - qx[0], uy = qy[i] - qy[0], uz = qz[i] - qz[0];
        const vx = qx[i + 1] - qx[0], vy = qy[i + 1] - qy[0], vz = qz[i + 1] - qz[0];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        if (nx * nx + ny * ny + nz * nz < 1e-6) continue;
        clipped.push({
          ax: qx[0], ay: qy[0], az: qz[0],
          bx: qx[i], by: qy[i], bz: qz[i],
          cx: qx[i + 1], cy: qy[i + 1], cz: qz[i + 1],
          r: t.r, g: t.g, b: t.b,
          ...(t.sw ? { sw: [qw[0], qw[i], qw[i + 1]] as [number, number, number] } : {}),
        });
      }
    }
    lp.tris.length = 0;
    lp.tris.push(...clipped);
    return lp.build();
  };

  /** Dark forested foothill mass skirting the base, front and back. */
  const foothills = (lp: LowPoly, r: R): void => {
    for (let i = 0; i < 9; i++) {
      const x = -320 + i * 80 + r(-14, 14);
      lp.blob(x, r(-80, -64), 0, r(78, 92), r(38, 46), r(36, 52), forest, 0, 0.2);
      lp.blob(x + 40, r(64, 80), 0, r(78, 92), r(38, 46), r(36, 52), forest, 0, 0.2);
    }
  };

  /**
   * One summit: a broad faceted cone (snow on its shoulders, rock where it
   * steepens) over a wide snowfield apron, with dark ribs running down the
   * steep faces from just under the top.
   */
  const peak = (lp: LowPoly, r: R, x: number, y: number, h: number, ribs: number, steep = 0.38): void => {
    const lean: [number, number] = [r(-18, 18), r(-8, 8)];
    const r0 = h * r(0.66, 0.78);
    // Squash the footprint across the ridge (local Y): keeps the range a
    // shallow wall and steepens the faces the ring actually shows.
    const deform = (v: [number, number, number]): void => {
      v[1] = y + (v[1] - y) * 0.56;
    };
    lp.column(x, y, 0, r0, 0, h, 7, alpine(steep), { jitter: 0.2, lean, deform });
    // Snow mantle hugging the upper cone (same apex). Its base ring matches
    // the body radius so jitter weaves it through the surface: the snowline
    // reads as snow poking out of rock, never a shell hovering over it.
    const f = r(0.3, 0.4);
    lp.column(x + lean[0] * f, y + lean[1] * f, h * f, r0 * (1 - f), 0, h * (1 - f), 7, alpine(0.22), {
      deform,
      jitter: 0.18,
      lean: [lean[0] * (1 - f), lean[1] * (1 - f)],
    });
    // Lower apron: broad shoulders, snow well down the flanks.
    lp.column(x + r(-20, 20), y + r(-10, 10), 0, h * r(0.62, 0.72), h * 0.1, h * r(0.34, 0.42), 7, alpine(0.55), { jitter: 0.2, deform });
    for (let k = 0; k < ribs; k++) {
      // Ribs face the ring's inside/outside (local ±Y), where they are seen.
      // Rooted inside the cone so the buttress emerges from the snowfield.
      const a = (k % 2 ? Math.PI / 2 : -Math.PI / 2) + r(-0.9, 0.9);
      const fb = r(0.18, 0.28), ft = r(0.78, 0.9);
      const cb = (r0 * (1 - fb)) * 0.8, ct = (r0 * (1 - ft)) * 0.85;
      const bx = x + lean[0] * fb + Math.cos(a) * cb, by = y + lean[1] * fb + Math.sin(a) * cb;
      const tx = x + lean[0] * ft + Math.cos(a) * ct, ty = y + lean[1] * ft + Math.sin(a) * ct;
      // A rib: dark rock buttress standing proud of the snow up the steep face.
      lp.column(bx, by, h * fb, r(10, 15), r(3, 5), h * (ft - fb), 4, rock, { jitter: 0.22, lean: [tx - bx, ty - by], deform });
    }
  };

  /** High saddle between two summits: a faceted snow ridge stretched along X. */
  const saddle = (lp: LowPoly, r: R, x0: number, x1: number, y: number, crest: number): void => {
    // Equator on the ground so only the upper, snow-catching facets show.
    lp.blob((x0 + x1) / 2, y, 0, Math.abs(x1 - x0) * 0.72, r(80, 92), crest, alpine(0.22), 1, 0.2);
  };

  // Broad snow dome massif (Denali-like): one huge white summit flanked by
  // lesser peaks, all fused by high saddles.
  const dome = (): Mesh3D => {
    const rand = mulberry32(6101);
    const lp = new LowPoly(rand, true);
    const r: R = (a, b) => a + rand() * (b - a);
    foothills(lp, r);
    const peaks: [number, number, number][] = [[-255, 0, 158], [-150, 14, 200], [-20, -6, 252], [110, 10, 214], [245, -4, 170]];
    for (let i = 0; i < peaks.length - 1; i++) {
      const [xa, ya, ha] = peaks[i];
      const [xb, yb, hb] = peaks[i + 1];
      saddle(lp, r, xa, xb, (ya + yb) / 2, Math.min(ha, hb) * r(0.78, 0.86));
    }
    for (const [x, y, h] of peaks) peak(lp, r, x, y, h, h > 200 ? 4 : 3);
    // Back-row shoulders overlapping the front summits so the massif layers.
    const back: [number, number, number][] = [[-205, 30, 176], [-80, 32, 214], [55, 30, 228], [185, 26, 188]];
    for (const [x, y, h] of back) peak(lp, r, x, y, h, 2);
    return build(lp);
  };

  // Rock needles (Moose's Tooth / Cathedral Spires): a high glaciated shelf
  // with dark granite spires punching out of it.
  const needles = (): Mesh3D => {
    const rand = mulberry32(6102);
    const lp = new LowPoly(rand, true);
    const r: R = (a, b) => a + rand() * (b - a);
    foothills(lp, r);
    // Glacier shelf: three overlapping snow massifs carrying the spires.
    const shelf: [number, number][] = [[-210, 138], [-15, 160], [185, 146]];
    for (let i = 0; i < shelf.length - 1; i++) saddle(lp, r, shelf[i][0], shelf[i + 1][0], 0, Math.min(shelf[i][1], shelf[i + 1][1]) * 0.86);
    for (const [x, h] of shelf) peak(lp, r, x, r(-10, 10), h, 1, 0.32);
    // Spires rising out of the shelf, tallest in the middle, leaning together.
    // Roots start deep (40-80) so every spire is buried in the shelf mass.
    const n = 7;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1);
      const x = -255 + t * 510 + r(-16, 16);
      const y = r(-26, 6);
      const base = 40 + 40 * Math.sin(t * Math.PI);
      const top = 195 + 65 * Math.sin(t * Math.PI) + r(-30, 30);
      const h = top - base;
      const lean: [number, number] = [r(-16, 16) - (t - 0.5) * 34, r(-6, 6)];
      const rb = r(40, 50);
      lp.column(x, y, base, rb, r(6, 12), h, 5, alpine(0.3), { jitter: 0.28, lean });
      // A snow patch plastered on the spire's show face, breaking up the rock.
      const pf = r(0.42, 0.6);
      const pr = rb + (r(6, 12) - rb) * pf;
      lp.blob(x + lean[0] * pf + r(-8, 8), y + lean[1] * pf + (i % 2 ? pr * 0.55 : -pr * 0.55), base + h * pf, r(16, 22), r(9, 13), r(13, 17), alpine(0.15), 0, 0.18);
      // A twin blade fused to the flank: makes the spire a craggy cluster.
      if (i % 3 !== 1) {
        const s2 = i % 2 ? 1 : -1;
        lp.column(x + s2 * rb * 0.55, y + r(-6, 6), base, rb * 0.55, r(3, 6), h * r(0.5, 0.65), 5, rock, { jitter: 0.22, lean: [lean[0] + s2 * 10, lean[1]] });
      }
      // Snow streaking down the upper spire (two in three), bare rock below.
      // Base ring matches the spire radius so it weaves through the surface.
      if (i % 3 !== 2) {
        const f = r(0.34, 0.44);
        const cr = rb + (r(6, 12) - rb) * f;
        lp.column(x + lean[0] * f, y + lean[1] * f, base + h * f, cr, 0, h * (1 - f) + 8, 5, alpine(0.28), {
          jitter: 0.18,
          lean: [lean[0] * (1 - f), lean[1] * (1 - f)],
        });
      }
    }
    // Moraine scree hugging the shelf toe, bellies on the ground.
    for (let i = 0; i < 4; i++) lp.blob(-210 + i * 140 + r(-20, 20), r(-30, 30), 8, r(40, 60), r(22, 30), r(18, 26), scree, 0, 0.2);
    return build(lp);
  };

  // Serrated knife-edge ridge: a long angular snow crest with a saw of
  // sharp rock-ribbed teeth along it.
  const ridge = (): Mesh3D => {
    const rand = mulberry32(6103);
    const lp = new LowPoly(rand, true);
    const r: R = (a, b) => a + rand() * (b - a);
    foothills(lp, r);
    // Main crest: overlapping knife-edge ridges stepping up toward the west end.
    const crest: [number, number, number][] = [[-290, -120, 150], [-150, 20, 178], [-10, 150, 186], [130, 290, 162]];
    for (const [x0, x1, c] of crest) saddle(lp, r, x0, x1, r(-8, 8), c);
    // Two anchoring summits so the saw sits on real mass.
    peak(lp, r, -95, -8, 222, 3);
    peak(lp, r, 175, 10, 198, 2);
    // Teeth: sharp faceted cones sawing along the crest line, broad enough
    // to hold snow on their gentle faces and show rock on the steep ones.
    // Roots start deep inside the crest so no tooth floats above it.
    const n = 9;
    for (let i = 0; i < n; i++) {
      const x = -265 + (i / (n - 1)) * 530 + r(-12, 12);
      const base = 55 + r(0, 15);
      const h = 70 + ((i * 37) % 50) + r(0, 15);
      lp.column(x, r(-12, 8), base, h * r(0.62, 0.75), 0, h, 5, alpine(0.32), { jitter: 0.2, lean: [r(-18, 18), r(-5, 5)] });
    }
    return build(lp);
  };

  cachedRanges = [dome(), needles(), ridge()];
  return cachedRanges;
}

/** Dropped firewood log pickup. */
export const LOG_MODEL: Model = makeModel(7, 5, 4, (x, y, z) => {
  if (z === 0 || z === 3) return y >= 1 && y <= 3 && x >= 1 && x <= 5 ? "#6e4726" : null;
  if (y < 1 || y > 3) return null;
  if (x === 0 || x === 6) return "#d9b078";
  return (x + z) % 2 ? "#8a5a32" : "#6e4726";
});

/** Campfire stone ring & stacked kindling. */
export function buildFirePitMesh(lit: boolean): Mesh3D {
  const rand = mulberry32(409);
  const lp = new LowPoly(rand, true);
  // 8 stones in a circle, raised slightly so tops stay proud of uneven camp ground.
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    lp.blob(Math.cos(a) * 10, Math.sin(a) * 10, 2.6, 4.2, 3.6, 3.2, { c: i % 2 ? "#6e737b" : "#555a63", top: "#8e949e", topAt: 0.65 }, 0, 0.2);
  }
  // Ash bed
  lp.column(0, 0, 0, 9.5, 8.5, 1.5, 7, { c: lit ? "#4a2a1c" : "#2c2e33" });
  // Crossed logs in the pit
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI + 0.3;
    const dx = Math.cos(a) * 6, dy = Math.sin(a) * 6;
    lp.column(-dx, -dy, 1.2, 1.8, 1.5, 4.8, 5, { c: lit ? "#8a4b26" : "#5c4028" }, { lean: [dx * 1.6, dy * 1.6] });
  }
  const mesh = lp.build();
  mesh.lod = undefined;
  return mesh;
}

/** Camp A-frame tent beside the fire, warm gold/ochre canvas like the original game. */
export function buildTentMesh(accent = "#d49b4b"): Mesh3D {
  const rand = mulberry32(911);
  const lp = new LowPoly(rand, true);
  const w = 16, d = 19, h = 21;
  const canvas = { c: accent, top: lerpHex(accent, "#fff2a0", 0.12), topAt: 0.6, vary: 0.05 };
  const dark = { c: "#2b1d14", vary: 0.04 };
  const trim = { c: "#7a4e28", vary: 0.04 };

  // Left & right pitched roof slopes
  const fl: [number, number, number] = [-w, -d, 0];
  const fr: [number, number, number] = [w, -d, 0];
  const bl: [number, number, number] = [-w, d, 0];
  const br: [number, number, number] = [w, d, 0];
  const tf: [number, number, number] = [0, -d + 1, h];
  const tb: [number, number, number] = [0, d - 1, h];

  lp.tri(fl, bl, tb, canvas, [0, 0, 6]);
  lp.tri(fl, tb, tf, canvas, [0, 0, 6]);
  lp.tri(fr, tf, tb, canvas, [0, 0, 6]);
  lp.tri(fr, tb, br, canvas, [0, 0, 6]);
  // Back gable
  lp.tri(bl, br, tb, trim, [0, 0, 6]);
  // Front door opening (dark interior + flaps)
  lp.tri(fl, fr, tf, dark, [0, 0, 6]);
  // Wooden ridge pole sticking out
  lp.column(0, -d - 2, h - 1.5, 1.1, 1.1, 3, 4, trim);
  const mesh = lp.build();
  mesh.lod = undefined;
  return mesh;
}

/**
 * Arched wooden river bridge mesh (matching screenshot 2):
 * Thick 3D timber deck planks with side faces, curved side beams,
 * vertical railing posts, and two smooth curved handrails.
 */
export function buildBridgeMesh(halfW = 16, halfLen = 40, archH = 10): Mesh3D {
  const rand = mulberry32(707);
  const lp = new LowPoly(rand, true);
  const plankLight = { c: "#8f5e32", top: "#a67140", topAt: 0.5, vary: 0.04 };
  const plankDark = { c: "#784c26", top: "#8f5e32", topAt: 0.5, vary: 0.04 };
  const beamStyle = { c: "#5e3a1c", top: "#784c26", topAt: 0.5, vary: 0.03 };
  const railStyle = { c: "#9c6838", top: "#b87f4a", topAt: 0.5, vary: 0.04 };

  const archZ = (y: number) => {
    const u = y / halfLen;
    return 1.8 + Math.max(0, 1 - u * u) * archH;
  };

  // Helper: 3D oriented box between y0 and y1 following the arch curve
  // `ends` skips the end faces a continuous run hides (bit 1 = y0 end, bit 2 = y1 end):
  // the stringers and rails are runs of segments, and their inner ends are never seen.
  const spanBox = (x0: number, x1: number, y0: number, y1: number, zOff0: number, zOff1: number, h: number, style: { c: string; top?: string; topAt?: number; vary?: number }, ends = 3) => {
    const z0 = archZ(y0) + zOff0;
    const z1 = archZ(y1) + zOff1;
    const inside: [number, number, number] = [(x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5 + h * 0.5];
    const b00: [number, number, number] = [x0, y0, z0];
    const b10: [number, number, number] = [x1, y0, z0];
    const b11: [number, number, number] = [x1, y1, z1];
    const b01: [number, number, number] = [x0, y1, z1];
    const t00: [number, number, number] = [x0, y0, z0 + h];
    const t10: [number, number, number] = [x1, y0, z0 + h];
    const t11: [number, number, number] = [x1, y1, z1 + h];
    const t01: [number, number, number] = [x0, y1, z1 + h];
    // Top
    lp.tri(t00, t10, t11, style, inside);
    lp.tri(t00, t11, t01, style, inside);
    // Left & right sides
    lp.tri(b00, b01, t01, style, inside);
    lp.tri(b00, t01, t00, style, inside);
    lp.tri(b10, t10, t11, style, inside);
    lp.tri(b10, t11, b11, style, inside);
    // Front & back ends
    if (ends & 1) {
      lp.tri(b00, t00, t10, style, inside);
      lp.tri(b00, t10, b10, style, inside);
    }
    if (ends & 2) {
      lp.tri(b01, b11, t11, style, inside);
      lp.tri(b01, t11, t01, style, inside);
    }
  };

  // 1. Two continuous curved stringer beams underneath the deck
  const segs = 8;
  const segLen = (halfLen * 2) / segs;
  const runEnds = (s: number) => (s === 0 ? 1 : 0) | (s === segs - 1 ? 2 : 0);
  for (let s = 0; s < segs; s++) {
    const y0 = -halfLen + s * segLen;
    const y1 = y0 + segLen;
    for (const side of [-1, 1]) {
      const cx = side * (halfW - 2.5);
      spanBox(cx - 1.6, cx + 1.6, y0, y1, -1.6, -1.6, 2.0, beamStyle, runEnds(s));
    }
  }

  // 2. Thick transverse deck planks with subtle chinks
  const planks = 11;
  const pStep = (halfLen * 2) / planks;
  for (let i = 0; i < planks; i++) {
    const y0 = -halfLen + i * pStep + 0.35;
    const y1 = y0 + pStep - 0.7;
    spanBox(-halfW, halfW, y0, y1, 0, 0, 1.8, i % 2 === 0 ? plankLight : plankDark);
  }

  // 3. Vertical railing posts + double arched handrails on left & right sides
  const posts = 5;
  for (const side of [-1, 1]) {
    const rx = side * (halfW - 1.4);
    for (let p = 0; p < posts; p++) {
      const py = -halfLen + 3 + (p / (posts - 1)) * (halfLen * 2 - 6);
      const pz = archZ(py) + 1.5;
      lp.column(rx, py, pz, 1.6, 1.4, 9.5, 4, beamStyle);
    }
    // Upper and mid curved rails
    for (let s = 0; s < segs; s++) {
      const y0 = -halfLen + 2 + (s / segs) * (halfLen * 2 - 4);
      const y1 = -halfLen + 2 + ((s + 1) / segs) * (halfLen * 2 - 4);
      spanBox(rx - 1.1, rx + 1.1, y0, y1, 9.2, 9.2, 1.6, railStyle, runEnds(s));
      spanBox(rx - 0.9, rx + 0.9, y0, y1, 5.2, 5.2, 1.3, plankDark, runEnds(s));
    }
  }

  const mesh = lp.build();
  mesh.lod = undefined; // Always draw full bridge detail
  return mesh;
}

export interface ForestMeshes {
  /** Faceted low-poly round-canopy trees (like screenshot 1). */
  oakTrees: Mesh3D[];
  /** White-bark birch trees by the river path (like screenshot 2). */
  birchTrees: Mesh3D[];
  /** Cut tree stump. */
  stump: Mesh3D;
  /** Regrowing sapling when a tree is partway back. */
  sapling: Mesh3D;
  /** Low-poly faceted rocks. */
  rocks: Mesh3D[];
  /** Small flower / mushroom clusters (red, purple, cream). */
  flowers: Mesh3D[];
  /** Gloomstone cavern arch / stalagmite mouth. */
  cavernArch: Mesh3D;
  /** Glowing teal/amethyst cavern crystal spires. */
  crystalCluster: Mesh3D;
  /** Tall amber/ochre faceted cliff pillars (like top of screenshot 1). */
  amberCrag: Mesh3D;
  /** Ancient mossy stone ruin column / monolith. */
  ruinPillar: Mesh3D;
  /** Carved Nordic granite runestone slab with crimson-ochre knotwork & base boulders. */
  runestone: Mesh3D;
}

/** Carved Nordic granite runestone monolith with iron-oxide knotwork, rune ticks, and base anchor rocks. */
export function buildRunestoneMesh(): Mesh3D {
  const m = makeModel(13, 7, 22, (x, y, z) => {
    // Low mossy anchor boulders flanking the foot of the slab
    if (y <= 2 && z <= 3) {
      if ((x <= 2 && x + y + z <= 4) || (x >= 10 && 12 - x + y + z <= 3)) {
        return z >= 2 && (x === 1 || x === 11) ? "#566b4c" : "#676f6c";
      }
    }

    const dx = x - 6;
    const adx = Math.abs(dx);
    // Asymmetric rounded monolith taper toward a slightly lopsided granite crown
    const tilt = z > 15 ? (dx < 0 ? 0.45 : -0.15) : 0;
    const t = z / 21;
    const halfW = 5.3 - t * t * 3.1 - (z > 17 ? (z - 17) * 0.55 : 0) + tilt;
    if (adx > halfW) return null;

    // Flat broad front face at y = 1 facing −Y; slightly rounded back/crown
    const minY = z >= 19 ? 2 : 1;
    const maxY = z >= 18 ? 4 : adx >= halfW - 0.8 ? 4 : 5;
    if (y < minY || y > maxY) return null;

    // Carved crimson-ochre Nordic knotwork & runes on the front face (y = 1) and subtle rear echo (y = 5)
    const carvedFace = y === 1 || (y === 5 && z >= 6 && z <= 14);
    if (carvedFace) {
      const borderBand = z >= 2 && z <= 17 && (Math.abs(adx - (halfW - 1.1)) < 0.7 || z === 3 || (z >= 15 && z <= 16 && adx <= 2));
      // Interlaced serpent / figure-8 rings down the heart of the stone
      const r1 = Math.hypot(dx, (z - 12.2) * 0.95);
      const r2 = Math.hypot(dx, (z - 7.4) * 0.95);
      const serpentLoop = (r1 >= 1.9 && r1 <= 3.1) || (r2 >= 1.9 && r2 <= 3.1);
      const runeTicks = adx <= 1 && ((z >= 5 && z <= 14 && (z + adx) % 2 === 0) || (z === 4 && adx === 1));
      if (y === 1 && (borderBand || serpentLoop || runeTicks)) {
        return z >= 8 && z <= 13 && (serpentLoop || runeTicks) ? "#994330" : (x + z) % 3 === 0 ? "#522119" : "#7a3122";
      }
      if (y === 5 && serpentLoop && adx <= 2) return "#6b3126";
    }

    // Weathered Nordic granite + subtle damp foot & moss flecks
    if (z <= 2) return (x + y) % 2 === 0 ? "#5d6460" : "#566b4c";
    if (z >= 19) return "#aeb5b0";
    if ((z >= 15 || z <= 4) && ((x * 7 + y * 13 + z * 5) % 11 === 0)) return "#566b4c";
    return (x + y * 2 + z * 3) % 5 === 0 ? "#7c8480" : (x + z) % 2 === 0 ? "#9aa19d" : "#8c9390";
  });

  const mesh = meshFromModel(m, 1.25, 1.25, true);
  mesh.lod = undefined;
  return mesh;
}

let cachedForest: ForestMeshes | null = null;

export function getForestMeshes(): ForestMeshes {
  if (cachedForest) return cachedForest;
  const rand = mulberry32(1337);
  const r = (a: number, b: number) => a + rand() * (b - a);

  const oakTrees: Mesh3D[] = Array.from({ length: 4 }, (_, i) => {
    const lp = new LowPoly(rand, true);
    const trunkH = r(22, 30);
    const leanX = r(-4, 4), leanY = r(-4, 4);
    lp.column(0, 0, 0, 3.4, 2.2, trunkH, 5, { c: "#3b281a", vary: 0.05 }, { lean: [leanX, leanY] });
    // Two side branches
    lp.column(leanX * 0.6, leanY * 0.6, trunkH * 0.65, 1.6, 1.0, 9, 4, { c: "#3b281a" }, { lean: [7, -4] });
    lp.column(leanX * 0.6, leanY * 0.6, trunkH * 0.72, 1.5, 0.9, 8, 4, { c: "#3b281a" }, { lean: [-6, 5] });

    const leafPalette = [
      { c: "#2e4631", top: "#466844", topAt: 0.45, vary: 0.09 },
      { c: "#263d29", top: "#3d5e3c", topAt: 0.45, vary: 0.09 },
    ][i % 2];

    // Main faceted canopy blobs (icosahedra for that low-poly Unity/Blender look in the screenshot)
    lp.blob(leanX, leanY, trunkH + 9, r(13, 16), r(13, 16), r(10, 13), leafPalette, 1, 0.16);
    lp.blob(leanX + 8, leanY - 4, trunkH + 3, r(8.5, 11), r(8.5, 11), r(7, 9), leafPalette, 1, 0.16);
    lp.blob(leanX - 7, leanY + 5, trunkH + 4, r(8, 10.5), r(8, 10.5), r(7, 9), leafPalette, 1, 0.16);
    return lp.build();
  });

  const birchTrees: Mesh3D[] = Array.from({ length: 3 }, () => {
    const lp = new LowPoly(rand, true);
    const trunkH = r(24, 32);
    const leanX = r(-3, 3), leanY = r(-3, 3);
    // Segmented silver/white birch bark
    for (let s = 0; s < 3; s++) {
      const z0 = (trunkH / 3) * s;
      const h = trunkH / 3 + 0.5;
      lp.column(
        (leanX * s) / 3,
        (leanY * s) / 3,
        z0,
        2.6 - s * 0.35,
        2.25 - s * 0.35,
        h,
        5,
        { c: s === 1 ? "#aeb5ad" : "#d8ded6", vary: 0.06 },
        { lean: [leanX / 3, leanY / 3] },
      );
    }
    const leaf = { c: "#355234", top: "#53784c", topAt: 0.4, vary: 0.08 };
    lp.blob(leanX, leanY, trunkH + 8, 12, 12, 10, leaf, 1, 0.15);
    lp.blob(leanX - 6, leanY + 4, trunkH + 2, 8, 8, 7, leaf, 0, 0.15);
    return lp.build();
  });

  const stumpLp = new LowPoly(rand, true);
  stumpLp.column(0, 0, 0, 4.2, 3.5, 5.5, 6, { c: "#4a3220", top: "#c89d66", topAt: 0.75, vary: 0.05 });
  const stump = stumpLp.build();
  stump.lod = undefined;

  const sapLp = new LowPoly(rand, true);
  sapLp.column(0, 0, 0, 2.2, 1.6, 8, 5, { c: "#4a3220", vary: 0.04 });
  sapLp.blob(0, 0, 10, 6.5, 6.5, 6, { c: "#3d663a", top: "#5c8c51", topAt: 0.4, vary: 0.08 }, 0, 0.15);
  const sapling = sapLp.build();
  sapling.lod = undefined;

  const rocks: Mesh3D[] = Array.from({ length: 4 }, (_, i) => {
    const lp = new LowPoly(rand, true);
    const sz = 7 + (i % 2) * 4;
    lp.blob(
      0,
      0,
      sz * 0.4,
      sz * 1.2,
      sz * 0.95,
      sz * 0.75,
      { c: i % 2 ? "#596052" : "#6b5b45", top: "#6f7a58", topAt: 0.6, vary: 0.1 },
      1,
      0.26,
    );
    return lp.build();
  });

  const flowerCols = ["#d9534f", "#7a52aa", "#e8dfc5"];
  const flowers: Mesh3D[] = flowerCols.map((col) => {
    const lp = new LowPoly(rand, true);
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + 0.3;
      const fx = Math.cos(a) * 3.5, fy = Math.sin(a) * 3.5;
      lp.blob(fx, fy, 2.2, 2.2, 2.2, 1.8, { c: col, vary: 0.06 }, 0, 0.1);
    }
    const mesh = lp.build();
    mesh.lod = undefined;
    return mesh;
  });

  // Gloomstone Cavern Arch: dark slate rock mouth with overhanging lintel & side stalagmites
  const cavLp = new LowPoly(rand, true);
  const slate = { c: "#3a4252", top: "#58657a", topAt: 0.6, vary: 0.1 };
  cavLp.column(-18, 0, 0, 11, 8, 28, 6, slate, { lean: [5, 0], jitter: 0.22 });
  cavLp.column(18, 0, 0, 11, 8, 28, 6, slate, { lean: [-5, 0], jitter: 0.22 });
  cavLp.blob(0, 2, 27, 22, 12, 8, { c: "#2f3644", top: "#5d6b80", topAt: 0.55, vary: 0.1 }, 1, 0.22);
  // Dark cave hollow backdrop
  cavLp.column(0, 6, 0, 14, 12, 22, 5, { c: "#121622", vary: 0.02 });
  const cavernArch = cavLp.build();

  // Glowing cavern crystal spires
  const cryLp = new LowPoly(rand, true);
  cryLp.column(0, 0, 0, 4.5, 0, 18, 5, { c: "#2ee6c8", top: "#a8fff0", topAt: 0.4, vary: 0.08 }, { lean: [2, 1] });
  cryLp.column(-4, 2, 0, 3.2, 0, 12, 5, { c: "#7a52aa", top: "#b58cff", topAt: 0.4, vary: 0.08 }, { lean: [-3, 2] });
  cryLp.column(4, -2, 0, 3.0, 0, 11, 5, { c: "#2ee6c8", vary: 0.08 }, { lean: [3, -1] });
  const crystalCluster = cryLp.build();
  crystalCluster.lod = undefined;

  // Tall Amber Crag Pillar (like the golden-tan faceted cliff columns in screenshot 1)
  const cragLp = new LowPoly(rand, true);
  const amberRock = { c: "#9c7a4c", top: "#657848", topAt: 0.72, vary: 0.09 };
  cragLp.column(0, 0, 0, 14, 11, 28, 6, amberRock, { jitter: 0.18, lean: [2, -1] });
  cragLp.column(10, -4, 0, 9, 7, 18, 5, { c: "#82643d", top: "#586b3f", topAt: 0.72, vary: 0.09 }, { jitter: 0.2 });
  const amberCrag = cragLp.build();

  // Ancient Mossy Stone Ruin Pillar
  const ruinLp = new LowPoly(rand, true);
  const stone = { c: "#6e7368", top: "#4f6b46", topAt: 0.65, vary: 0.08 };
  ruinLp.column(0, 0, 0, 6.5, 6.0, 4, 6, stone);
  ruinLp.column(0, 0, 4, 4.8, 4.4, 17, 6, stone, { lean: [1.2, -0.8], jitter: 0.1 });
  ruinLp.column(0, 0, 21, 5.8, 5.4, 3.5, 6, stone);
  const ruinPillar = ruinLp.build();
  const runestone = buildRunestoneMesh();

  cachedForest = {
    oakTrees,
    birchTrees,
    stump,
    sapling,
    rocks,
    flowers,
    cavernArch,
    crystalCluster,
    amberCrag,
    ruinPillar,
    runestone,
  };
  return cachedForest;
}
