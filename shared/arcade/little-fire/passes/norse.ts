import { HOUSEHOLDS } from "../systems/residents";
import { type FaceStyle, LowPoly } from "../../pixel/lowpoly";
import { mulberry32 } from "../../pixel/terrain";
import type { Mesh3D } from "../../pixel/raster3d";
import { cottageSize, roofRise, type Cottage } from "../systems/village";

const meshes = new Map<string, Mesh3D>();
const beam = { c: "#623c27" }, cut = { c: "#c08951" }, dark = { c: "#412d26" };
const snow = "#dbedf3";

/** Local X follows the ridge. Boards run all the way from eave to ridge. */
function gable(m: LowPoly, half: number, width: number, rise: number, snowy: boolean, variant: number, base = 0) {
  const eave = width + 4, pitch = Math.atan2(rise, width);
  const drop = eave * Math.tan(pitch);
  const loft = base + rise * .38;
  const peak = base + rise;
  const count = Math.round((half + 3) / 2.3), span = (half + 3) * 2 / count;
  const palette = variant === 3 ? ["#cf9039", "#ebb653", "#dca545"]
    : variant === 4 || variant === -1 ? ["#284664", "#426886", "#365979"] : ["#926242", "#a67752", "#855d45"];
  for (const side of [-1, 1]) {
    const x = side * half;
    m.tri([x, -width, base], [x, width, base], [x, 0, peak], beam, [0, 0, base + 1]);
    if (variant === 3) {
      // Straight timber ribs follow the same pitch as the thatch.
      for (const u of [-half - 3, -11, 11, half + 3]) {
        m.seg([u, 0, peak + 3], [u, side * (eave + 1), peak - drop + 1.5], 1.6, 1.6, 5, beam);
      }
      // Paired carved ridge beasts, facing away from the hall.
      const neck = side * (half + 8);
      m.seg([x, 0, rise + 1], [neck, 0, rise + 5], 2, 2.5, 6, beam);
      m.seg([neck, 0, rise + 5], [neck, 0, rise + 13], 2.6, 2, 6, beam);
      m.seg([neck, 0, rise + 13], [neck + side * 6, 0, rise + 11], 3, 1.5, 5, cut);
      m.seg([neck, 0, rise + 13], [neck - side * 3, 0, rise + 17], 1.6, .2, 5, cut);
      m.box(neck + side, 0, rise + 13, 1.4, 5.7, 1.3, dark);
    }
    for (let i = 0; i < count; i++) {
      const color = palette[(i * 7 + (i >> 1)) % 3];
      const u = (i + .5) * span - half - 3;
      const length = Math.hypot(eave, drop);
      if (snowy) {
        // Wind leaves uneven fingers of snow down the boards.
        const cover = .58 + .22 * Math.cos(i * 1.1 + side) + .12 * Math.sin(i * 3);
        m.box(u, side * (eave * cover / 2 + 1.8 * Math.sin(pitch)), peak - drop * cover / 2 + 1.8 * Math.cos(pitch),
          span + .06, length * cover, 1.2, { c: snow }, 0, -side * pitch);
      }
      m.box(u, side * eave / 2, peak - drop / 2, span + .04,
        length + (i % 3) * .35, 1.6 + (i % 2) * .4,
        { c: color }, 0, -side * pitch);
    }
    // Crossed verge boards extend past the apex. A divided amber light sits below.
    if (variant !== 3) for (const end of [-1, 1]) {
      const u = end * (half + 3);
      m.seg([u, side * (eave + 1), peak - drop], [u, -side * 4, peak + 6], 1.65, 1.3, 5, cut);
    }
    m.seg([x, 0, loft], [x + side * .9, 0, loft], 3.2, 3.2, 8, { c: "#ffcf77" });
    m.box(x + side, 0, loft - .45, .6, 6.5, .9, dark);
    m.box(x + side, 0, loft - 3.2, .6, .9, 6.4, dark);
    m.seg([-half - 4, side * eave, peak - drop], [half + 4, side * eave, peak - drop], 1, 1, 5, beam);
  }
  if (variant === 3) {
    for (let x = -24; x <= 24; x += 6) m.seg([x, 0, peak + 2], [x, 0, peak + 5], 1.6, .65, 5, cut);
  }
  m.seg([-half - 5, 0, peak + 1], [half + 5, 0, peak + 1], 1.9, 1.9, 6, { c: "#bc8857", top: snowy ? snow : "#d3a471" });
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
    // A sea-green standard hangs from each side of the lookout.
    m.seg([-6, side * 10, 26], [6, side * 10, 26], .8, .8, 5, cut);
    m.box(0, side * 10, 10, 9, 1, 16, { c: "#167371" });
    for (const x of [-3, 3]) m.box(x, side * 10, 7, 3, 1, 4, { c: "#167371" });
    m.box(0, side * 10, 11, 9, 1.3, 1, brass);
    m.box(0, side * 8, 21, 18, 1.5, 6, cut);
    m.box(side * 8, 0, 21, 1.5, 17, 6, cut);
  }
  roundel(m, 0, 10.5, 21, "#d78f20");
  m.box(0, 0, 19, 21, 21, 2, beam);
  gable(m, 9, 9, 11, snowy, -1, 36);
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

const iron: FaceStyle = { c: "#536073", finish: "worn" }, brass: FaceStyle = { c: "#efb854", finish: "metal" };

/** Front faces local +Y. Alternate painted wedges around a raised centre. */
function roundel(m: LowPoly, x: number, y: number, z: number, paint: string) {
  m.seg([x, y, z], [x, y + .8, z], 4.5, 4.5, 12, { c: "#bec4c5", finish: "brushed" });
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6, b = a + Math.PI / 6;
    m.tri([x, y + 1.2, z], [x + 3.8 * Math.cos(a), y + .9, z + 3.8 * Math.sin(a)],
      [x + 3.8 * Math.cos(b), y + .9, z + 3.8 * Math.sin(b)],
      { c: i % 6 < 3 ? paint : "#fff0bc" }, [x, y, z]);
  }
  m.seg([x, y + 1, z], [x, y + 2.2, z], 1.6, .9, 8, iron);
}

export function portal(variant: number): Mesh3D {
  const key = "portal" + variant;
  const hit = meshes.get(key);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(71));
  const hall = variant === 3, post = hall ? 8 : 5;
  const plank = (post - 1) / 3;
  for (let i = -3; i < 3; i++) {
    m.box((i + .5) * plank, .8, 2, plank - .1, .55, 16, i % 2 ? beam : { c: "#865037" });
  }
  for (const side of [-1, 1]) {
    const x = side * post;
    m.column(x, 1, 2, 1.7, 1.3, 16, 6, cut);
    for (const h of [3, 14, 17]) m.column(x, 1, h, 1.9, 1.9, 1.2, 6, h === 14 ? brass : iron);
    m.seg([x, 1, 14], [x * .54, 1, 18], .9, .9, 4, beam);
    for (const h of [6, 12]) m.box(x * .55, 1, h, post * .76, .8, 1.2, iron);
    if (hall) roundel(m, side * 12, 1.4, 17, "#ad3025");
  }
  m.box(0, 1, 18, post * 2 + 5, 3, 2, beam);
  m.box(0, 1.15, 2, .7, .5, 16, dark);
  m.seg([0, 2, 19], [0, 3, 19], 2.6, 2, 4, brass);
  const mesh = m.build();
  meshes.set(key, mesh);
  return mesh;
}

export function yardProp(kind: "barrel" | "well" | "woodpile", snowy: boolean): Mesh3D {
  const key = kind + snowy;
  const hit = meshes.get(key);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(37));
  if (kind === "barrel") {
    for (const side of [-1, 1]) {
      const x = side * 2.6, h = side < 0 ? 8 : 6;
      m.column(x, 0, 0, 2, 2.6, h / 2, 8, beam, { spin: 0 });
      m.column(x, 0, h / 2, 2.6, 2, h / 2, 8, { c: "#995932", top: snowy ? snow : cut.c }, { spin: 0 });
      for (const z of [1, h - 2]) m.column(x, 0, z, 2.55, 2.55, .9, 8, iron, { spin: 0 });
    }
  } else if (kind === "woodpile") {
    for (let row = 0; row < 3; row++) for (let i = 0; i < 5 - row; i++) {
      const x = (i + row / 2 - 2) * 2.7, z = 1.4 + row * 2.3;
      m.seg([x, -4, z], [x, 4, z], 1.37, 1.37, 6, { c: beam.c, top: snowy && row === 2 ? snow : cut.c });
      for (const end of [-4, 4]) m.seg([x, end, z], [x, end * 1.03, z], 1.1, 1.1, 6, cut);
    }
    for (const x of [-7, 7]) m.box(x, 0, 0, 1, 2, 6, dark);
  } else {
    for (const side of [-1, 1]) {
      m.box(0, side * 2.6, 15, 14, 7.1, 1.3, { c: "#963e31", top: snowy ? snow : "#c95c40" }, 0, -side * .65);
      for (const x of [-7, 7]) m.seg([x, side * 6, 12], [x, -side * 2, 19], .8, .8, 5, cut);
    }
    m.column(0, 0, 8, .35, .35, 4, 4, cut);
    m.column(0, 0, 6, 1.4, 1.8, 3, 7, beam);
    m.column(0, 0, 8, 1.9, 1.9, .7, 7, iron);
  }
  const mesh = m.build();
  meshes.set(key, mesh);
  return mesh;
}

/** The market's red and flax stripes also mark the fallen cloth in Act II. */
export function marketAwning(): Mesh3D {
  const hit = meshes.get("awning");
  if (hit) return hit;
  const m = new LowPoly(mulberry32(17));
  for (let i = 0; i < 6; i++) {
    const x = i * 4 - 10, wool = { c: i % 2 ? "#bb4631" : "#f1cb88" };
    m.box(x, 3, 22, 4, 14.7, .8, wool, 0, .29);
    m.box(x, -4, 17, 4, .6, 3.3, wool);
    m.seg([x - 2, -4, 17], [x + 2, -4, 17], .45, .45, 4, brass);
  }
  for (const x of [-10, 10]) {
    m.seg([x, 5, 13], [x, -4, 20], .7, .7, 5, cut);
    m.seg([x, -5, 19.6], [x, 11, 24.4], .8, .8, 5, beam);
    m.column(x, 5, 22, 1.1, .25, 5, 6, brass);
  }
  const mesh = m.build();
  meshes.set("awning", mesh);
  return mesh;
}

/** Yard furniture is cosmetic. The broken axle and bare uprights mark the same sites after the raid. */
export function laneProp(kind: "cart" | "rack", ruined: boolean): Mesh3D {
  const key = kind + ruined;
  const hit = meshes.get(key);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(73));
  const wood = ruined ? { c: "#493832" } : cut;
  if (kind === "cart") {
    const floor = ruined ? 1 : 5;
    for (let i = -2; i <= 2; i++) m.box(i * 2, 0, floor, 1.9, 13, 1, i % 2 ? dark : beam);
    m.seg([-8, 0, floor - 1], [8, 0, floor - 1], 1, 1, 6, dark);
    for (const side of [-1, 1]) {
      m.seg([side * 4, 4, floor], [side * 4, -12, 1], .85, .65, 5, wood);
      if (ruined && side === 1) continue;
      for (const y of [-6, 6]) m.box(side * 5, y, floor, 1, 1, 5, dark);
      for (const z of [1, 3]) m.box(side * 5, 0, floor + z, .9, 13, 1.7, wood);
      const x = side * 6.5, z = ruined ? 3.8 : 4;
      for (let i = 0; i < 10; i++) {
        const a = i * Math.PI / 5, b = a + Math.PI / 5;
        const y = 3.7 * Math.cos(a), h = z + 3.7 * Math.sin(a);
        m.seg([x, y, h], [x, 3.7 * Math.cos(b), z + 3.7 * Math.sin(b)], .65, .65, 5, wood);
        if (i % 2 === 0) m.seg([x, 0, z], [x, y, h], .45, .38, 4, wood);
      }
      m.seg([x - 1, 0, z], [x + 1, 0, z], 1.3, 1.3, 6, iron);
    }
    if (!ruined) {
      m.box(0, 6, 6, 10, 1, 3.7, beam);
      for (const x of [-2, 2]) {
        m.blob(x, 2, 9, 2.6, 3.6, 3.8, { c: "#deb575" });
        m.column(x, 2, 12, .55, 1.35, 1.5, 6, cut);
      }
    }
  } else {
    for (const x of [-8, 8]) {
      for (const side of [-1, 1]) m.seg([x, side * 4, -.5], [x, 0, ruined ? 4 : 15], .95, .75, 5, wood);
    }
    const h = ruined ? 1 : 13;
    m.seg([-10, 0, h], [10, 0, h], .85, .85, 6, wood);
    if (!ruined) for (let i = 0; i < 5; i++) {
      const x = (i - 2) * 3.2, z = 8 - i % 2;
      m.column(x, 0, z + 2, .25, .25, 11 - z, 4, brass);
      const skin = { c: i % 2 ? "#cf7851" : "#8cafaf" };
      m.blob(x, 0, z, 1.45, .95, 3.2, skin, 1, .1);
      m.column(x, 0, z + 2.4, .4, 1.4, 1.6, 4, skin);
      m.box(x, 0, z - 1.6, .6, 2, .65, dark);
    }
  }
  const mesh = m.build();
  meshes.set(key, mesh);
  return mesh;
}
