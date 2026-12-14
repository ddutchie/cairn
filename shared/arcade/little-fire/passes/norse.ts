import { HOUSEHOLDS } from "../systems/residents";
import { LowPoly } from "../../pixel/lowpoly";
import { mulberry32 } from "../../pixel/terrain";
import type { Mesh3D } from "../../pixel/raster3d";
import { cottageSize, roofRise, type Cottage } from "../systems/village";

const meshes = new Map<string, Mesh3D>();
const beam = { c: "#623c27" }, cut = { c: "#c08951" }, dark = { c: "#412d26" };
const snow = "#dbedf3";

/** Local X follows the ridge. Boards run all the way from eave to ridge. */
function gable(m: LowPoly, half: number, width: number, rise: number, snowy: boolean, variant: number) {
  const eave = width + 4, pitch = Math.atan2(rise, width);
  const drop = eave * Math.tan(pitch);
  const count = Math.round((half + 3) / 2.3), span = (half + 3) * 2 / count;
  const palette = variant === 4 || variant === -1 ? ["#284664", "#426886", "#365979"] : ["#926242", "#a67752", "#855d45"];
  for (const side of [-1, 1]) {
    const x = side * half;
    m.tri([x, -width, 0], [x, width, 0], [x, 0, rise], beam, [0, 0, 1]);
    if (variant === 3) {
      // Bow the thatch over the hall in overlapping courses, with exposed ribs.
      const profile = [[0, rise], [9, rise - 4], [16, rise - 13], [eave, rise - drop]];
      for (let j = 1; j < profile.length; j++) {
        const [a, high] = profile[j - 1], [b, low] = profile[j];
        const angle = Math.atan2(high - low, b - a);
        m.tri([x, 0, 0], [x, side * a, high], [x, side * b, low], beam, [0, 0, 1]);
        for (let i = 0; i < count; i++) {
          const straw = ["#cf9039", "#ebb653", "#dca545"][(i + j * 2) % 3];
          const drift = snowy && (i + 2 * j) % 7 < 4;
          m.box((i + .5) * span - half - 3, side * (a + b) / 2, (high + low) / 2,
            span + .05, Math.hypot(b - a, high - low) + 1.2, drift ? 2.7 : 1.6,
            { c: drift ? snow : straw }, 0, -side * angle);
        }
        for (const u of [-half - 3, -11, 11, half + 3]) {
          m.seg([u, side * a, high + 2], [u, side * b, low + 2], 1.6, 1.6, 5, beam);
        }
      }
      // Paired carved ridge beasts, facing away from the hall.
      const neck = side * (half + 8);
      m.seg([x, 0, rise + 1], [neck, 0, rise + 5], 2, 2.5, 6, beam);
      m.seg([neck, 0, rise + 5], [neck, 0, rise + 13], 2.6, 2, 6, beam);
      m.seg([neck, 0, rise + 13], [neck + side * 6, 0, rise + 11], 3, 1.5, 5, cut);
      m.seg([neck, 0, rise + 13], [neck - side * 3, 0, rise + 17], 1.6, .2, 5, cut);
      m.box(neck + side, 0, rise + 13, 1.4, 5.7, 1.3, dark);
    } else for (let i = 0; i < count; i++) {
      const color = palette[(i * 7 + (i >> 1)) % 3];
      m.box((i + .5) * span - half - 3, side * eave / 2, rise - drop / 2, span + .04,
        Math.hypot(eave, drop) + (i % 3) * .35, 1.6 + (i % 2) * .4,
        { c: color, top: snowy ? snow : color, topAt: .45 }, 0, -side * pitch);
    }
    // Crossed verge boards extend past the apex. A divided amber light sits below.
    if (variant !== 3) for (const end of [-1, 1]) {
      const u = end * (half + 3);
      m.seg([u, side * (eave + 1), rise - drop], [u, -side * 4, rise + 6], 1.65, 1.3, 5, cut);
    }
    m.seg([x, 0, rise * .38], [x + side * .9, 0, rise * .38], 3.2, 3.2, 8, { c: "#ffcf77" });
    m.box(x + side, 0, rise * .38 - .45, .6, 6.5, .9, dark);
    m.box(x + side, 0, rise * .38 - 3.2, .6, .9, 6.4, dark);
    m.seg([-half - 4, side * eave, rise - drop], [half + 4, side * eave, rise - drop], 1, 1, 5, beam);
  }
  m.seg([-half - 5, 0, rise + 1], [half + 5, 0, rise + 1], 1.9, 1.9, 6, { c: "#bc8857", top: snowy ? snow : "#d3a471" });
}

export function norseRoof(c: Cottage, snowy: boolean): Mesh3D {
  const key = c.variant + ":" + snowy;
  const hit = meshes.get(key);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(c.variant + 19));
  const { hx, hy } = cottageSize(c);
  gable(m, Math.max(hx, hy), Math.min(hx, hy), roofRise(c), snowy, c.variant);
  const mesh = m.build();
  meshes.set(key, mesh);
  return mesh;
}

export function watchTower(snowy: boolean): Mesh3D {
  const key = "tower" + snowy;
  const hit = meshes.get(key);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(41));
  for (const side of [-1, 1]) {
    for (const end of [-1, 1]) {
      m.column(side * 8, end * 8, -3, 1.8, 1.3, 40, 5, beam);
      m.seg([side * 8, end * 8, 1], [-side * 8, end * 8, 20], 1, 1, 4, cut);
    }
    m.seg([0, side * 9, 24], [0, side * 10, 24], 4.5, 4.5, 10, dark);
    m.seg([0, side * 10, 24], [0, side * 11, 24], 3.7, 3.7, 10, { c: "#ffc352" });
    m.seg([0, side * 11, 24], [0, side * 12, 24], 1.6, 1, 6, dark);
    m.box(0, side * 8, 21, 18, 1.5, 6, cut);
    m.box(side * 8, 0, 21, 1.5, 17, 6, cut);
  }
  m.box(0, 0, 19, 21, 21, 2, beam);
  m.shape({ deform: p => { p[2] += 36; } }, () => gable(m, 9, 9, 11, snowy, -1));
  const mesh = m.build();
  meshes.set(key, mesh);
  return mesh;
}

export function stockade(snowy: boolean): Mesh3D {
  const key = "wall" + snowy;
  const hit = meshes.get(key);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(93));
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 4.25, h = 15 + i % 3;
    m.column(x, 0, -3, 2.25, 2.1, h + 3, 5, i % 2 ? cut : { c: "#996640" }, { cap: false });
    m.column(x, 0, h, 2.1, .18, 4, 5, { c: snowy ? snow : "#d0a16b" });
  }
  m.box(0, -1.9, 10, 17, 1, 1.5, dark);
  const mesh = m.build();
  meshes.set(key, mesh);
  return mesh;
}

export function bedroll(index: number): Mesh3D {
  const key = "bed" + index;
  const hit = meshes.get(key);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(index));
  m.box(0, 0, -.5, 10, 15, 1.6, dark);
  m.box(0, -2, 1, 9, 11, 1, { c: HOUSEHOLDS[index].accent });
  m.box(0, 2, 2, 9, 1, .25, beam);
  m.seg([-4, 5, 2], [4, 5, 2], 1.7, 1.7, 6, { c: "#eee0bb" });
  for (const y of [-2, 1, 4]) m.seg([6, y, 1], [13, y, 1], 1.5, 1.5, 5, cut);
  const mesh = m.build();
  meshes.set(key, mesh);
  return mesh;
}
