/**
 * Office voxel models at 2x native voxel density, rendered at k = zoom / 2
 * (or k = 1 for props). +x right, +y toward the viewer, +z up.
 * Uses opt-in lit directional + crease AO shading and soft neighbor-tinted
 * outlines for a grounded studio miniature aesthetic while staying 100% pure
 * stacked-sprite data.
 */

import { makeModel, type Model, type ModelStyle } from "../pixel/models";
import type { Look } from "./character-looks";

const WOOD = "#a87a4c";
const WOOD_D = "#7c5534";
const WOOD_M = "#986c40";
const WOOD_L = "#c99a66";
const WOOD_GRAIN = "#b88956";
const LEG = "#464e64";
const LEG_D = "#32384a";
const DARK = "#202532";
const MAT = "#2b3142";
const KEYCAP = "#d8dde8";
const CHROME = "#a8b2c6";
const PAPER = "#f3eedf";
const PAPER_D = "#ddd5bf";
const PAGE_EDGE = "#ebe4cf";
const BOOKS = ["#5b8dd6", "#d9483b", "#7cc46a", "#c45aa8", "#2ec4b6", "#e3a23b", "#8f6ad6"];
const MUGS = ["#d9483b", "#5b8dd6", "#2ec4b6", "#e3a23b", "#e8ecf4"];

const EMISSIVE = new Set([
  "#8fe0ff",
  "#6cc8f0",
  "#a8e6ff",
  "#fff3bd",
  "#ffe066",
  "#ff5a4a",
  "#7cc46a",
  "#39c6ff",
  "#a8f0b0",
  "#b58cff",
  "#d6c2ff",
  "#ffb340",
  "#ffe9b8",
]);

const OFFICE_STYLE: ModelStyle = {
  outline: "soft",
  shading: "lit",
  ao: 1,
  emissive: EMISSIVE,
};

export interface DeskLook {
  paper: number;
  books: number;
  /** Someone works here: the monitor and desk lamp are on. */
  lit: boolean;
  /** An overdue card: a red tab on the pile. */
  overdue: boolean;
  accent: string;
  /** Deterministic project seed for mug glaze, code bars, and clutter. */
  seed?: number;
}

export const deskKey = (d: DeskLook) =>
  `${d.paper}|${d.books}|${d.lit ? 1 : 0}|${d.overdue ? 1 : 0}|${d.accent}|${d.seed ?? 0}`;

/**
 * A 2x-density desk (40×18 voxels): steel trestle frame + 3-drawer oak pedestal,
 * chamfered oak plank top with accent front trim inlay, felt mat, mechanical
 * keyboard, thin-bezel widescreen monitor, articulated desk lamp, mug,
 * seeded clutter, staggered paper pile, and 2-layer books.
 */
export function buildDesk(d: DeskLook): Model {
  const paperH = Math.max(0, d.paper * 2);
  const bookH = Math.max(0, d.books * 2);
  const H = 10 + Math.max(12, paperH, bookH) + 2;
  const seed = Math.abs(d.seed ?? 0);
  const mugColor = MUGS[seed % MUGS.length];
  const clutter = seed % 3;

  return makeModel(
    40,
    18,
    H,
    (x, y, z) => {
      // Understructure (z = 0..7): steel trestle on left, 3-drawer oak pedestal on right.
      if (z < 8) {
        // Left steel trestle frame + lower cross-brace.
        if (x >= 1 && x <= 2) {
          if (y === 2 || y === 3 || y === 14 || y === 15) return LEG;
          if (z === 1 && y > 3 && y < 14) return LEG_D;
        }
        // Rear steel cable tray / stretcher.
        if (z === 6 && y === 2 && x > 2 && x < 29) return LEG_D;
        // Right 3-drawer pedestal.
        if (x >= 29 && x <= 38 && y >= 2 && y <= 15) {
          if (z === 0) return (x === 29 || x === 38) && (y === 2 || y === 15) ? LEG_D : null;
          if (y === 15 && (z === 2 || z === 5)) return "#4e3420";
          if (y === 15 && x >= 32 && x <= 35 && (z === 1 || z === 3 || z === 6)) return CHROME;
          return x === 29 || x === 38 || y === 2 ? WOOD_D : WOOD_M;
        }
        return null;
      }

      // Desktop oak slab (z = 8..9) with chamfered corners and accent front trim.
      if (z === 8 || z === 9) {
        if ((x === 0 || x === 39) && (y === 0 || y === 17)) return null;
        if (y === 17 && z === 8) return d.accent;
        if (y === 17 && z === 9) return WOOD_L;
        if (x === 0 || x === 39 || y === 0) return WOOD_D;
        if ((x + y * 5) % 11 === 0 || (x % 7 === 0 && (y + x) % 3 === 0)) return WOOD_GRAIN;
        return z === 9 ? WOOD : WOOD_M;
      }

      const zz = z - 10;

      // Desk mat (z = 10, center).
      if (zz === 0 && x >= 11 && x <= 27 && y >= 6 && y <= 14) {
        // Keyboard sitting flush or raised above mat.
        if (x >= 14 && x <= 23 && y >= 10 && y <= 12) return LEG_D;
        // Mouse next to keyboard.
        if (x >= 25 && x <= 26 && y >= 10 && y <= 12) return "#cfd6e4";
        return MAT;
      }

      // Keyboard keycaps (zz = 1).
      if (zz === 1 && x >= 15 && x <= 22 && y === 11) {
        return x === 15 ? d.accent : KEYCAP;
      }
      if (zz === 1 && x >= 25 && x <= 26 && y === 11) return "#e8ecf4";

      // Monitor stand base (zz = 0..1) and brushed aluminum neck (zz = 1..4).
      if (zz <= 1 && x >= 17 && x <= 22 && y >= 2 && y <= 5) return CHROME;
      if (zz >= 1 && zz <= 4 && x >= 19 && x <= 20 && y === 2) return "#7d869c";

      // Widescreen thin-bezel monitor (y = 3 panel, y = 2 slim rear casing).
      if (x >= 13 && x <= 26 && zz >= 2 && zz <= 10) {
        const frame = x === 13 || x === 26 || zz === 2 || zz === 10;
        if (y === 3) {
          if (frame) return DARK;
          if (d.lit) {
            if (zz === 8 && x >= 15 && x <= 20) return "#a8e6ff";
            if (zz % 2 === 1 && x >= 15 && x <= 17 + ((seed + zz * 3) % 7)) return "#8fe0ff";
            return "#6cc8f0";
          }
          return x + zz === 22 || x + zz === 23 ? "#434c66" : "#2b3246";
        }
        if (y === 2 && !frame) return "#2f3548";
      }

      // Articulated desk lamp (right rear, x = 33..37).
      if (zz === 0 && x >= 34 && x <= 37 && y >= 1 && y <= 4) return LEG_D;
      if (x === 36 && y === 2 && zz >= 1 && zz <= 5) return CHROME;
      if (x === 35 && y === 3 && zz >= 6 && zz <= 8) return CHROME;
      if (zz >= 9 && zz <= 10 && x >= 33 && x <= 36 && y >= 2 && y <= 5) {
        if (zz === 9 && (x === 33 || x === 36 || y === 2 || y === 5)) return WOOD_L;
        return DARK;
      }
      if (zz === 8 && x >= 34 && x <= 35 && y >= 3 && y <= 4) return d.lit ? "#fff3bd" : "#565d75";

      // Seeded ceramic coffee mug (x = 27..30, y = 6..8).
      if (zz <= 3 && x >= 27 && x <= 29 && y >= 6 && y <= 8) {
        if (zz === 3 && x === 28 && y === 7) return "#4e2a16";
        if (zz === 0 || (x === 28 && y === 7 && zz < 3)) return mugColor;
        return mugColor;
      }
      if ((zz === 1 || zz === 2) && x === 30 && y === 7) return mugColor;

      // Seeded desk accessory left of mat.
      if (clutter === 0) {
        // Mini succulent in terracotta pot.
        if (zz <= 1 && x >= 10 && x <= 12 && y >= 2 && y <= 4) return "#b86442";
        if (zz >= 2 && zz <= 4 && x >= 10 && x <= 12 && y >= 2 && y <= 4) {
          if (zz === 4 && x === 11 && y === 3) return "#8fd694";
          if ((x + y) % 2 === 0 || zz === 2) return "#4f9a46";
        }
      } else if (clutter === 1) {
        // Sticky note pad.
        if (zz <= 1 && x >= 8 && x <= 10 && y >= 9 && y <= 11) return zz === 1 ? "#ffe066" : "#d9b63c";
      } else {
        // Stationery cup + pen tips.
        if (zz <= 2 && x >= 10 && x <= 11 && y >= 2 && y <= 3) return "#3a4154";
        if (zz >= 3 && zz <= 4 && ((x === 10 && y === 2) || (x === 11 && y === 3))) return x === 10 ? "#d9483b" : "#5b8dd6";
      }

      // Staggered paper stack (left front).
      if (zz < paperH) {
        const sheet = zz >> 1;
        const dx = (sheet % 3) - 1;
        if (x >= 2 + Math.max(0, dx) && x <= 8 + Math.min(0, dx) && y >= 4 && y <= 13) {
          if (d.overdue && zz >= paperH - 2 && x >= 7 && y <= 6) return "#ff3b30";
          return zz % 2 === 1 ? PAPER_D : PAPER;
        }
      }

      // Detailed 2-layer books (right front, in front of the lamp).
      if (zz < bookH) {
        const bi = zz >> 1;
        const insetL = bi % 2 ? 0 : 1;
        const insetR = bi % 3 === 1 ? 1 : 0;
        if (x >= 30 + insetL && x <= 37 - insetR && y >= 7 && y <= 14) {
          if ((x === 30 + insetL || x === 37 - insetR) && zz % 2 === 0 && y < 14) return PAGE_EDGE;
          return BOOKS[bi % BOOKS.length];
        }
      }

      return null;
    },
    OFFICE_STYLE,
  );
}

/** 2x-density ergonomic office chair (14×12×12): 5-star caster base, seat cushion, armrests, and backrest. */
export const CHAIR = makeModel(
  14,
  12,
  12,
  (x, y, z) => {
    // Casters & 5-star base.
    if (z === 0) {
      if ((x === 2 || x === 11) && (y === 2 || y === 9)) return "#1d2232";
      if (x === 6 && y === 1) return "#1d2232";
      if (y === 5 && x >= 3 && x <= 10) return LEG_D;
      if (x >= 6 && x <= 7 && y >= 2 && y <= 9) return LEG_D;
      return null;
    }
    if (z === 1 && y === 5 && x >= 4 && x <= 9) return LEG;
    if (z >= 1 && z <= 3 && x >= 6 && x <= 7 && y >= 5 && y <= 6) return LEG;
    // Cushioned seat.
    if (z === 4 || z === 5) {
      if (x >= 2 && x <= 11 && y >= 2 && y <= 9) {
        if ((x === 2 || x === 11) && (y === 2 || y === 9)) return null;
        return z === 5 ? "#4a5370" : "#3a4158";
      }
      return null;
    }
    // Armrests (sides).
    if (z === 6 && (x === 2 || x === 11) && y >= 4 && y <= 8) return LEG_D;
    if (z === 7 && (x === 2 || x === 11) && y >= 3 && y <= 9) return "#252a38";
    // Contoured mesh/fabric backrest.
    if (z >= 6 && z <= 11 && (y === 9 || y === 10)) {
      const top = z >= 10;
      const minX = top ? 4 : 3;
      const maxX = top ? 9 : 10;
      if (x >= minX && x <= maxX) {
        if (y === 10 && (x === minX || x === maxX || z === 11)) return "#2c3346";
        return y === 10 ? "#384058" : "#4a5370";
      }
    }
    return null;
  },
  OFFICE_STYLE,
);

/**
 * 2x-density person (18×8×H), facing away from the viewer (-y forward).
 * Includes shoes, trousers, collared shirt with belt & sleeves, neck, ears,
 * eyes on face, and styled hair (short, long, bald with fringe, or cap with visor).
 */
export interface PersonPose {
  /** In an office chair: no legs. */
  sit?: boolean;
  /** Both forearms raised, holding something. */
  carry?: boolean;
  /** Reaching for the keyboard, with this hand (1 left, 2 right) lifted. */
  typing?: 0 | 1 | 2;
  /** Mid-step, with this foot (1 left, 2 right) forward and the arms swinging against it. */
  stride?: 0 | 1 | 2;
  /** Seen from the side: deeper and narrower, or the flat front-on figure turns into a post. */
  side?: boolean;
  /** Settled into the sofa: thighs out, feet on the floor. */
  rest?: boolean;
}

/** `v` squeezed towards the middle `mid` of its axis, for the side-on figures. */
const squeeze = (v: number, mid: number, k: number) => Math.round(mid + (v - mid) * k);

export function buildPerson(look: Look, pose: PersonPose = {}): Model {
  const { sit: sitting = false, carry: carrying = false, typing = 0, stride = 0, side = false, rest = false } = pose;
  const legs = sitting ? 2 : 8;
  const body = legs + 8;
  const H = body + 8;
  const { style } = look;
  // The front-on figure is 8 deep; the others need room in front and behind for a step or a deeper body.
  const pad = stride || side || rest ? 2 : 0;
  return makeModel(
    18,
    8 + pad * 2,
    H,
    (px, py, z) => {
      let x = px, y = py - pad;
      if (side) {
        x = squeeze(px, 8.5, 1.3);
        // The torso grows from 4 deep to 6 and the head from 5 to 7.
        if (z >= body) y = y < 0 || y > 6 ? (y === -1 ? 0 : 9) : 1 + Math.floor((y * 5) / 7);
        else if (z >= legs) y = y < 1 || y > 6 ? (y < 1 ? y - 1 : y + 1) : 2 + Math.floor(((y - 1) * 2) / 3);
      }
      if (z < legs) {
        if (sitting) return null;
        const leftLeg = x >= 5 && x <= 7;
        const rightLeg = x >= 10 && x <= 12;
        if (!(leftLeg || rightLeg)) return null;
        if (rest) {
          if (z >= 5) return y >= -1 && y <= 5 ? "#2e3548" : null;
          if (y < -2 || y > 0) return null;
          return z === 0 ? "#151a26" : z === 1 ? (y === -2 ? "#3a4358" : "#1f2330") : y === -2 ? null : "#2e3548";
        }
        // A step: the feet part most, the hips not at all.
        if (stride) y += Math.round(((leftLeg === (stride === 1) ? 1 : -1) * 2.4 * (legs - z)) / legs);
        if (y < 2 || y > 5) return null;
        if (z === 0) return "#151a26"; // sole
        if (z === 1) return y === 2 ? "#3a4358" : "#1f2330"; // shoe with toe cap
        return "#2e3548"; // trousers
      }

      if (z < body) {
        const bz = z - legs;
        // Long hair cascading over back of shoulders.
        if (style === "long" && y === 5 && bz >= 4 && x >= 6 && x <= 11) return look.hair;
        // Belt at waist.
        if (bz === 0 && x >= 4 && x <= 13 && y >= 2 && y <= 5) return "#252a38";
        // Torso, broader than the head.
        if (x >= 4 && x <= 13 && y >= 2 && y <= 5) {
          if (bz === 7 && y <= 3 && x >= 7 && x <= 10) return look.skin; // open collar
          if (bz === 7 && y === 2 && (x === 6 || x === 11)) return "#e8ecf4"; // collar tips
          return look.shirt;
        }
        // Arms & hands: raised forward forearms when carrying, down at sides otherwise.
        const arm = (x >= 2 && x <= 3) || (x >= 14 && x <= 15);
        if (typing && (arm || x === 1 || x === 16)) {
          // Elbows out, forearms forward: the lifted hand and its shoulder move, which reads from behind.
          const up = (x < 9) === (typing === 1) ? 1 : 0;
          if (arm && y >= 2 && y <= 4 && bz >= 4 + up && bz <= 6 + up) return look.shirt;
          if (y <= 3 && bz >= 2 + up && bz <= 3 + up && (x === 1 || x === 2 || x === 15 || x === 16)) return y <= 1 ? look.skin : look.shirt;
          return null;
        }
        if (carrying && !sitting) {
          if (arm && y >= 2 && y <= 5 && bz >= 5 && bz <= 7) return look.shirt;
          if ((x === 3 || x === 14) && y >= 0 && y <= 2 && bz >= 3 && bz <= 4) {
            return y === 0 ? look.skin : look.shirt;
          }
          return null;
        }
        // Arms swing against the legs, most at the hand.
        const swing = stride && bz <= 4 ? ((x < 9) === (stride === 1) ? -1 : 1) * (bz <= 2 ? 2 : 1) : 0;
        if (arm && y + swing >= 2 && y + swing <= 5) {
          if (bz <= 1) return look.skin;
          if (bz === 2) return "#e8ecf4"; // shirt cuff
          if (bz <= 7) return look.shirt;
        }
        return null;
      }

      const hz = z - body;
      // Neck + draping hair.
      if (hz === 0) {
        if (style === "long" && y === 5 && x >= 6 && x <= 11) return look.hair;
        if (x >= 7 && x <= 10 && y >= 2 && y <= 4) return style === "long" && y === 4 ? look.hair : look.skin;
        return null;
      }

      if (hz >= 1 && hz <= 7) {
        // Cap visor jutting forward at -y.
        if (style === "cap" && hz === 5 && y === 0 && x >= 6 && x <= 11) return look.cap ?? look.hair;
        if (x < 5 || x > 12 || y < 1 || y > 5) return null;

        // Tapered jaw and skull: narrower than the crown.
        if (hz === 1 && (x === 5 || x === 12)) return null;
        if (hz === 2 && y === 5 && (x === 5 || x === 12)) return null;

        // Top crown narrowing.
        if (hz === 7) {
          if (x < 6 || x > 11 || y < 2 || y > 4) return null;
          if (style === "cap") return look.cap ?? look.hair;
          if (style === "bald") return look.skin;
          return look.hair;
        }
        if (hz === 6) {
          if (x < 5 || x > 12 || y < 1 || y > 5) return null;
          if ((x === 5 || x === 12) && (y === 1 || y === 5)) return null;
          if (style === "cap") return look.cap ?? look.hair;
          if (style === "bald") return look.skin;
          return look.hair;
        }
        // Cap dome down to hz = 4.
        if (style === "cap" && hz >= 4) {
          if (hz === 4 && y === 1) return look.skin;
          return look.cap ?? look.hair;
        }
        // Ears at middle-sides.
        if ((x === 4 || x === 13) && (y === 2 || y === 3) && hz >= 2 && hz <= 3) return look.skin;
        // Side-on, the cheek and an eye show too.
        if (side && y >= 2 && y <= 3 && hz <= 4 && (x <= 5 || x >= 12)) return hz === 3 && y === 2 ? "#1a1f2e" : look.skin;
        // Back & sides of head.
        if (y >= 2) {
          if (style === "bald") return hz <= 2 && y >= 4 ? look.hair : look.skin;
          if (y === 5 && (x === 5 || x === 12) && hz === 1) return null;
          return look.hair;
        }
        // Face at y = 1.
        if (y === 1) {
          if (hz === 5 && (x >= 6 && x <= 11)) return style === "bald" ? look.skin : look.hair;
          if (hz === 3 && (x === 6 || x === 7 || x === 10 || x === 11)) return x === 7 || x === 10 ? "#1a1f2e" : look.skin;
          return look.skin;
        }
      }
      return null;
    },
    OFFICE_STYLE,
  );
}

/** 2x-density espresso station (16×12×24): timber/charcoal bar cabinet, steel brewer, drip tray, steaming mug, and bean hopper. */
export const COFFEE = makeModel(
  16,
  12,
  24,
  (x, y, z) => {
    if (x < 1 || x > 14 || y < 1 || y > 10) return null;
    // Lower espresso cabinet (z < 12).
    if (z < 12) {
      if (z === 11) return "#c99a66";
      if (y === 10 && z >= 4 && z <= 9 && x >= 3 && x <= 12) {
        if (z === 5 && x >= 6 && x <= 8) return "#f3eedf"; // stacked saucers/mug niche
        return "#252a38";
      }
      return x === 1 || x === 14 ? "#4e3420" : "#5e432b";
    }
    // Machine body (z = 12..21).
    if (z < 22) {
      if (x < 2 || x > 13 || y < 2 || y > 9) return null;
      // Open brew alcove on front (+y).
      if (y >= 8 && z >= 13 && z <= 17 && x >= 4 && x <= 11) {
        if (z === 13 && y === 8 && x >= 6 && x <= 8) return "#f3eedf"; // mug on drip tray
        if (z === 17 && x === 7 && y === 8) return CHROME; // grouphead
        if (z === 17 && x >= 8 && x <= 10 && y === 9) return "#202532"; // portafilter handle
        return null;
      }
      if (y === 9 && z === 19 && x === 11) return "#ff5a4a"; // status LED
      if (y === 9 && z === 19 && x >= 4 && x <= 6) return CHROME; // steam knob
      return z === 12 || z === 21 ? CHROME : "#3e4558";
    }
    // Bean hopper on top.
    if (x >= 5 && x <= 10 && y >= 3 && y <= 7) {
      if (z === 23 && (x === 5 || x === 10)) return null;
      return "#5a2e1a";
    }
    return null;
  },
  OFFICE_STYLE,
);

/** 2x-density water cooler (12×12×28): recessed tap alcove, red/blue taps, side cup sleeve, and translucent ribbed water bottle. */
export const COOLER = makeModel(
  12,
  12,
  28,
  (x, y, z) => {
    const dx = Math.abs(x - 5.5);
    const dy = Math.abs(y - 5.5);
    // Cabinet (z < 15).
    if (z < 15) {
      if (dx > 4.6 || dy > 4.6) {
        // Side cup dispenser cylinder.
        if (x === 11 && y >= 5 && y <= 7 && z >= 7 && z <= 13) return "#cfd6e4";
        return null;
      }
      if (y >= 8 && z >= 9 && z <= 13 && x >= 3 && x <= 8) {
        if (z === 9) return "#4a5370"; // drip grill
        if (z === 13 && x === 4) return "#d9483b"; // hot tap
        if (z === 13 && x === 7) return "#5b8dd6"; // cold tap
        return null;
      }
      return z === 14 ? "#f4f6fa" : "#e3e8f2";
    }
    // Bottle neck collar.
    if (z === 15) return dx <= 2.2 && dy <= 2.2 ? "#c7d4e6" : null;
    // Ribbed translucent sky-blue 5-gallon jug.
    const radius = z >= 26 ? 2.4 : z === 25 ? 3.4 : 4.0;
    if (dx <= radius && dy <= radius && !(dx > radius - 0.8 && dy > radius - 0.8)) {
      if (z === 19 || z === 22) return "#5fa3df"; // jug rib
      if (x <= 3 && y <= 4) return "#bde2ff"; // specular glass glint
      return "#88c2f2";
    }
    return null;
  },
  OFFICE_STYLE,
);

/** 2x-density blue office recycling bin (10×10×12): tapered plastic body, rolled rim, open mouth with paper inside, white recycle emblem. */
export const BIN = makeModel(
  10,
  10,
  12,
  (x, y, z) => {
    // Taper: inset one voxel per side along the bottom two layers.
    const pad = z < 2 ? 1 : 0;
    const min = pad, max = 9 - pad;
    if (x < min || x > max || y < min || y > max) return null;
    if (z === 0) return "#1a365d";
    if (z === 11) {
      // Rolled rim; open mouth.
      if (x === min || x === max || y === min || y === max) return "#7fb3e0";
      return null;
    }
    if (x === min || x === max || y === min || y === max) {
      // White recycle emblem on the front (+y) face: a small triangle mark.
      if (y === max && z >= 4 && z <= 8) {
        const ex = x - min - ((max - min - 1) >> 1);
        const ez = z - 6;
        if (Math.abs(ex) + Math.abs(ez) === 2 || (ez === -2 && Math.abs(ex) <= 1)) return "#f4f6fa";
      }
      // Vertical ribs pick up the light in turn.
      if ((x + z) % 3 === 0) return "#2456a0";
      return "#2b6cb0";
    }
    // Crumpled paper visible down the mouth.
    if (z <= 4 && x >= 3 && x <= 6 && y >= 3 && y <= 6) {
      return (x + y + z) % 3 === 0 ? PAPER_D : PAPER;
    }
    return z === 1 ? "#10131c" : null;
  },
  OFFICE_STYLE,
);

/** 2x-density multi-tray office printer (18×14×14) with paper drawers, output slot, and status LED. */
export const PRINTER = makeModel(
  18,
  14,
  14,
  (x, y, z) => {
    if (x < 1 || x > 16 || y < 2 || y > 11) return null;
    if (z < 10) {
      if (z === 0) return "#4a5166";
      // Front trays + controls (+y).
      if (y === 11) {
        if ((z === 2 || z === 5) && x >= 4 && x <= 13) return PAPER;
        if (z === 8 && x === 14) return "#7cc46a"; // power LED
        if (z === 8 && x >= 4 && x <= 7) return DARK; // mini LCD
      }
      return (x + z) % 5 === 0 ? "#bec5d4" : "#d8dde8";
    }
    // Top flatbed / output bay.
    if (z === 10 || z === 11) {
      if (y === 6 && x >= 4 && x <= 13) return DARK;
      return z === 11 ? "#c7cdd9" : "#9aa3b8";
    }
    // Rear document feeder with fresh paper sheet.
    if (y <= 4 && x >= 4 && x <= 13) return z === 13 ? PAPER : PAPER_D;
    return null;
  },
  OFFICE_STYLE,
);

/** 2x-density helper robot (14×8×19): twin wheel pods, pearl shell, titanium trim, cyan core, wide visor head, and red-tipped antenna. */
export function buildRobot(light: string, glow: string, raised = false, side = false): Model {
  return makeModel(
  14,
  side ? 10 : 8,
  22,
  (px, py, z) => {
    let x = px, y = py;
    if (side) {
      // Side-on it is as deep as it is wide, and its visor wraps round (see PersonPose.side).
      x = squeeze(px, 6.5, 1.25);
      y = py < 1 || py > 8 ? (py < 1 ? 0 : 7) : 1 + Math.floor(((py - 1) * 3) / 4);
      if (y >= 1 && y <= 2 && z >= 12 && z <= 13 && (x === 2 || x === 11)) return z === 13 && y === 2 ? glow : "#101420";
    }
    // A raised hand, for when it needs you.
    if (raised && x >= 12 && y >= 2 && y <= 5 && z >= 6) {
      if (z >= 18) return "#ffb340";
      return y >= 3 && y <= 4 ? "#c6d2e4" : null;
    }
    // Twin wheel pods with cream trim.
    if (z < 3) {
      if ((x >= 3 && x <= 5) || (x >= 8 && x <= 10)) {
        if (y >= 3 && y <= 4) return z === 0 ? "#f4dfc0" : DARK;
      }
      return null;
    }
    // Rounded chassis with blue side lights and a glowing chest core.
    if (z < 9) {
      if (x < 1 || x > 12 || y < 1 || y > 6) return null;
      if ((x === 1 || x === 12) && (y === 1 || y === 6)) return null;
      if ((x === 1 || x === 12) && y >= 3 && y <= 4 && z >= 5 && z <= 6) return light;
      if (y === 1 && x >= 5 && x <= 8 && z >= 5 && z <= 6) return glow;
      if (z === 8) return "#c6d2e4";
      return x <= 1 || x >= 12 ? "#a8b6cc" : "#e6edf7";
    }
    // Neck servo column.
    if (z === 9) return x >= 6 && x <= 7 && y >= 3 && y <= 4 ? "#5a637a" : null;
    // Wide rounded head with a dark visor and two cyan eyes.
    if (z >= 10 && z <= 15) {
      if (x < 2 || x > 11 || y < 1 || y > 6) return null;
      if ((x === 2 || x === 11) && (y === 1 || y === 6)) return null;
      // Front visor (-y): dark band with glowing eyes.
      if (y === 1 && x >= 4 && x <= 9 && z >= 12 && z <= 13) {
        if (z === 13 && (x === 4 || x === 9)) return glow;
        return "#101420";
      }
      // Rear titanium cooling grille (+y).
      if (y === 6 && x >= 6 && x <= 7 && z >= 12 && z <= 13) return z % 2 ? "#7f8da6" : "#a8b6cc";
      // Domed top cap, catching the light.
      if (z === 15) return x <= 2 || x >= 11 ? "#a8b6cc" : "#f4f8ff";
      return x <= 2 || x >= 11 ? "#a8b6cc" : "#eef3fa";
    }
    // Antenna with a glowing red indicator tip.
    if (x >= 6 && x <= 7 && y >= 3 && y <= 4) {
      if (z <= 17) return "#8a93a8";
      if (z === 18 && x === 6 && y === 3) return "#ff5a4a";
    }
    return null;
  },
  OFFICE_STYLE,
);
}

/** Side lights and glow per robot: the resident's blue, then the helpers' (all emissive). */
export const ROBOT_LIGHTS: readonly [string, string][] = [
  ["#39c6ff", "#8fe0ff"],
  ["#7cc46a", "#a8f0b0"],
  ["#b58cff", "#d6c2ff"],
];

export const ROBOT = buildRobot(...ROBOT_LIGHTS[0]);

/** Two-seat sofa (46×14×13) facing the room, with a cushion: two people rest in it (`PersonPose.rest`). */
export const SOFA = makeModel(
  46,
  14,
  13,
  (x, y, z) => {
    const edge = x === 0 || x === 45;
    if (z === 0) return (x <= 3 || x >= 42) && !edge && (y === 1 || y === 12) ? DARK : null;
    // Rolled arms.
    if (x <= 4 || x >= 41) {
      if (y < 1 || z > 8 || (z === 8 && (edge || x === 4 || x === 41)) || (edge && y === 13)) return null;
      return z >= 7 ? "#d07c58" : y === 13 ? "#a9553c" : "#bb6546";
    }
    // The back, buttoned.
    if (y <= 3) {
      if (z === 12 && (x === 5 || x === 40 || y === 0)) return null;
      if (y === 3 && z === 9 && x % 9 === 5) return "#8f4632";
      return z >= 11 ? "#d07c58" : "#bb6546";
    }
    if (z >= 6) return x <= 11 && y <= 6 && z <= 10 && x >= 6 ? (z === 8 ? "#f0d48a" : "#e0b04a") : null;
    if (y === 13) return null;
    // Two seat cushions over a darker frame.
    if (z <= 2) return "#8f4632";
    return x === 22 || x === 23 ? "#a9553c" : z === 5 ? "#d9875f" : "#c56e4c";
  },
  OFFICE_STYLE,
);

/** Standing lamp (11×11×30) beside the sofa. */
export const LAMP = makeModel(
  11,
  11,
  30,
  (x, y, z) => {
    const r = Math.hypot(x - 5, y - 5);
    if (z <= 1) return r <= 3.6 ? "#3a4358" : null;
    if (z < 20) return r < 1 ? "#5a637a" : null;
    const at = 5.4 - (z - 20) * 0.22;
    if (r > at) return null;
    return z === 20 || z === 29 ? "#c99652" : "#ffe9b8";
  },
  OFFICE_STYLE,
);

/** 2x-density standing/prowling ginger tabby cat (10×10×8). */
export const CAT = makeModel(
  10,
  10,
  8,
  (x, y, z) => {
    const fur = "#e08a3c";
    const stripe = "#ad5c24";
    const cream = "#f4dfc0";
    // Four paws with cream tips.
    if (z <= 1) {
      if ((x >= 2 && x <= 3 || x >= 6 && x <= 7) && (y >= 2 && y <= 3 || y >= 6 && y <= 7)) {
        return z === 0 ? cream : stripe;
      }
      return null;
    }
    // Upright curved tail (+y rear).
    if (y >= 8 && x >= 4 && x <= 5 && z >= 2) {
      if (z <= 6 || y === 9) return z % 2 ? stripe : fur;
    }
    // Torso (y = 3..7).
    if (y >= 3 && y <= 7 && x >= 2 && x <= 7 && z >= 2 && z <= 4) {
      if (y === 3 && x >= 4 && x <= 5 && z === 2) return cream;
      return (x + y + z) % 3 === 0 ? stripe : fur;
    }
    // Head (-y front) & pink-lined ears.
    if (y <= 3 && x >= 2 && x <= 7 && z >= 3 && z <= 6) {
      if (z === 6) {
        if ((x === 2 || x === 3 || x === 6 || x === 7) && (y === 2 || y === 3)) {
          return y === 2 && (x === 3 || x === 6) ? "#f0a0a8" : fur;
        }
        return null;
      }
      if (y === 0 && z === 4 && (x === 3 || x === 6)) return "#241a12";
      if (y === 0 && z === 3 && x >= 4 && x <= 5) return cream;
      return fur;
    }
    return null;
  },
  OFFICE_STYLE,
);

/** 2x-density sleeping ginger tabby loaf (10×8×4). */
export const CAT_ASLEEP = makeModel(
  10,
  8,
  4,
  (x, y, z) => {
    const r = Math.hypot((x - 4.5) / 4.6, (y - 3.5) / 3.4);
    if (r > 1) return null;
    if (z >= 2 && r > 0.72) return null;
    if (z === 3 && r > 0.45) return null;
    if (x >= 7 && y >= 3 && y <= 5 && z === 1) return "#f4dfc0";
    return (x + y + z) % 3 === 0 ? "#ad5c24" : "#e08a3c";
  },
  OFFICE_STYLE,
);

/** 2x-density tall ceramic planter (18×18×30) with fluted trough, rich soil, and variegated snake-plant blades. */
export const PLANTER_TALL = makeModel(
  18,
  18,
  30,
  (x, y, z) => {
    // Ceramic pot (z = 0..7) with a cobalt glaze band under the rim.
    if (z < 8) {
      if (z === 7) {
        if (x === 0 || x === 17 || y === 0 || y === 17 || x === 1 || x === 16 || y === 1 || y === 16) return "#eef1f6";
        return null;
      }
      if (x === 0 || x === 17 || y === 0 || y === 17) {
        if ((x === 0 || x === 17) && (y === 0 || y === 17)) return null;
        if (z === 6) return "#4f6380";
        if (z === 5) return "#98aec9";
        return x % 2 === 0 || y % 2 === 0 ? "#d2d8e2" : "#bfc6d4";
      }
      return null;
    }
    // Potting soil (z = 8) with perlite specks.
    if (z === 8) {
      if (x < 2 || x > 15 || y < 2 || y > 15) return null;
      return (x * 7 + y * 13) % 17 === 0 ? "#e8e2d0" : "#4a3524";
    }
    // Snake-plant blades: a fountain silhouette of separated spears leaning
    // outward, tapering to pale points, with yellow margins and cross-bands.
    const blades: [number, number, number, number, number][] = [
      // bx, by, h, w, lean (columns of drift per layer going up).
      [8, 8, 21, 2, 0],
      [5, 7, 17, 2, -0.18],
      [11, 9, 18, 2, 0.18],
      [3, 8, 13, 2, -0.22],
      [13, 7, 14, 2, 0.22],
      [9, 11, 19, 1, 0],
      [6, 9, 7, 2, -0.1],
      [11, 8, 8, 2, 0.1],
    ];
    for (const [bx, by, h, w, lean] of blades) {
      const zz = z - 9;
      if (zz < 0 || zz >= h) continue;
      const x0 = bx + Math.round(zz * lean);
      const effW = w - (zz > h - 6 && w > 1 ? 1 : 0);
      if (effW < 1) continue;
      if (y !== by && !(effW > 1 && y === by + 1)) continue;
      if (x < x0 || x > x0 + effW - 1) continue;
      const edge = effW > 1 && (x === x0 || x === x0 + effW - 1);
      if (zz >= h - 2) return "#c9e08a";
      if (edge && zz > 2) return "#d9c95c";
      if (zz <= 1) return "#1f4a28";
      return (zz + bx) % 4 < 2 ? "#2d6a35" : "#3f8a4a";
    }
    return null;
  },
  OFFICE_STYLE,
);

/** 2x-density bonsai on walnut stand (18×18×26): stand, glazed pot, moss bed, gnarled trunk, and 3-tone foliage pads. */
export const PLANTER_BONSAI = makeModel(
  18,
  18,
  26,
  (x, y, z) => {
    // Walnut stand (z = 0..4).
    if (z < 4) {
      if ((x >= 2 && x <= 3 || x >= 14 && x <= 15) && (y >= 4 && y <= 5 || y >= 12 && y <= 13)) return "#3a291c";
      return null;
    }
    if (z === 4 || z === 5) {
      return x >= 2 && x <= 15 && y >= 4 && y <= 13 ? (x % 3 === 0 ? "#7a5436" : "#5e3f27") : null;
    }
    // Glazed shallow pot (z = 6..9).
    if (z >= 6 && z <= 9) {
      const wall = x === 4 || x === 13 || y === 6 || y === 11;
      if (x >= 4 && x <= 13 && y >= 6 && y <= 11 && wall) return z === 9 ? "#98aec9" : "#4f6380";
      if (z === 9 && x >= 5 && x <= 12 && y >= 7 && y <= 10) return "#6b8a42";
      return null;
    }
    // Gnarled trunk & branches.
    const trunk: Record<number, number> = {
      10: 8, 11: 7, 12: 6, 13: 6, 14: 7, 15: 8, 16: 9, 17: 10, 18: 10, 19: 9, 20: 9, 21: 8,
    };
    if (trunk[z] !== undefined && x >= trunk[z] && x <= trunk[z] + 1 && y >= 8 && y <= 9) {
      return z % 2 ? "#7a5a3e" : "#5a422d";
    }
    if ((z === 12 || z === 13) && y >= 8 && y <= 9 && x >= 3 && x <= 6) return "#5a422d";
    if ((z === 18 || z === 19) && y >= 8 && y <= 9 && x >= 11 && x <= 14) return "#5a422d";

    // Foliage cloud pads.
    const pad = (cx: number, pz: number, r: number) => (z >= pz && z <= pz + 3) && Math.hypot(x - cx, (y - 8.5) * 1.25) <= r;
    for (const [cx, pz, r] of [
      [3.5, 13, 3.0],
      [13.8, 19, 3.1],
      [8.5, 22, 4.0],
    ] as const) {
      if (pad(cx, pz, r)) {
        if (z === pz) return "#27592c";
        if (z >= pz + 2) return (x + y) % 3 === 0 ? "#a4d878" : "#6ab553";
        return "#438a3f";
      }
    }
    return null;
  },
  OFFICE_STYLE,
);

/** 2x-density bushy pothos planter (18×18×20): glazed ceramic trough with cascading heart-leaf vines over the front rim. */
export const PLANTER_BUSH = makeModel(
  18,
  18,
  20,
  (x, y, z) => {
    if (z < 8) {
      if (z === 7) {
        if (x === 0 || x === 17 || y === 0 || y === 17 || x === 1 || x === 16 || y === 1 || y === 16) return "#eef1f6";
        return null;
      }
      if (x === 0 || x === 17 || y === 0 || y === 17) {
        if ((x === 0 || x === 17) && (y === 0 || y === 17)) return null;
        if (z === 6) return "#4f6380";
        if (z === 5) return "#98aec9";
        return x % 2 === 0 || y % 2 === 0 ? "#d2d8e2" : "#bfc6d4";
      }
      return null;
    }
    if (z === 8) {
      if (x < 2 || x > 15 || y < 2 || y > 15) return null;
      return (x * 7 + y * 13) % 17 === 0 ? "#e8e2d0" : "#4a3524";
    }
    // Lush mound, leaning a little as it climbs, with tiny white blooms.
    const dx = x - (8.5 + (z - 9) * 0.14), dy = y - (9.0 - (z - 9) * 0.08);
    const r = Math.hypot(dx, dy);
    if (z >= 9 && r <= 8.2 - (z - 9) * 0.9) {
      if (z >= 14 && (x * 3 + y * 7) % 11 === 0) return "#f4f1e8";
      if (z >= 12 && (x * 3 + y * 5 + z * 2) % 13 === 0) return "#dfe8b0";
      if (z >= 14 && (x * 3 + y * 5) % 3 === 0) return "#a8e05f";
      return (x * 5 + y * 3 + z * 7) % 4 === 0 ? "#2d753b" : "#48a957";
    }
    // Cascading trailing vines over front rim, longest on the left.
    if (y === 16 && x >= 4 && x <= 12 && z >= 4 && z <= 12) return z >= 9 ? "#5cb86a" : "#2d753b";
    if (y === 17 && x >= 5 && x <= 11 && z >= 2 && z <= 9) return "#48a957";
    return null;
  },
  OFFICE_STYLE,
);

// ── 2x carried prop models & voxel cairn stones ────────────────────────

/** 2x ceramic coffee mug carried in hand (6×6×6). */
export const CARRY_MUG = makeModel(
  6,
  6,
  6,
  (x, y, z) => {
    if (x === 5 && y >= 2 && y <= 3 && z >= 1 && z <= 4) return "#e8ecf4";
    if (x < 1 || x > 4 || y < 1 || y > 4) return null;
    if ((x === 1 || x === 4) && (y === 1 || y === 4)) return null;
    if (z >= 4 && x >= 2 && x <= 3 && y >= 2 && y <= 3) return z === 4 ? "#4e2a16" : null;
    return "#f4f6fa";
  },
  OFFICE_STYLE,
);

/** 2x sage-green watering can with spout toward -y (8×6×7). */
export const CARRY_CAN = makeModel(
  8,
  6,
  7,
  (x, y, z) => {
    // Spout reaching forward (-y).
    if (x >= 3 && x <= 4 && ((y === 1 && z >= 2 && z <= 4) || (y === 0 && z >= 4 && z <= 5))) return "#76cc82";
    // Curved handle over back/top.
    if (x >= 3 && x <= 4 && ((y === 5 && z >= 2 && z <= 5) || (y >= 3 && y <= 5 && z === 6))) return "#3f8a4a";
    // Tank body.
    if (x >= 2 && x <= 5 && y >= 2 && y <= 4 && z <= 4) {
      if (z === 4 && x >= 3 && x <= 4 && y === 3) return "#8fd0ff";
      return z === 0 ? "#3f8a4a" : "#5fb86a";
    }
    return null;
  },
  OFFICE_STYLE,
);

/** 2x printout stack carried in two hands (8×7×4). */
export const CARRY_PAPER = makeModel(
  8,
  7,
  4,
  (x, y, z) => {
    const ox = z >= 2 ? 1 : 0;
    if (x < 1 + ox || x > 6 + ox - 1 || y < 1 || y > 5) return null;
    if (z === 3 && y === 1 && x >= 2 && x <= 5) return "#5b8dd6";
    if (z === 3 && y === 3 && x >= 2 && x <= 4) return "#9aa3b8";
    return z % 2 === 1 ? PAPER : PAPER_D;
  },
  OFFICE_STYLE,
);

/** 2x rounded river stone carried to the Zen cairn (8×7×5). */
export const CARRY_STONE = makeModel(
  8,
  7,
  5,
  (x, y, z) => {
    const r = Math.hypot((x - 3.5) / 3.4, (y - 3) / 2.8);
    const limit = z === 0 || z === 4 ? 0.78 : 1;
    if (r > limit) return null;
    return (x + y + z) % 4 === 0 ? "#8a8072" : "#a39a8c";
  },
  OFFICE_STYLE,
);

/** 2x night-cleaner straw broom with upright handle (6×6×16). */
export const CARRY_BROOM = makeModel(
  6,
  6,
  16,
  (x, y, z) => {
    if (z <= 2) {
      const pad = z >= 2 ? 1 : 0;
      if (x >= pad && x <= 5 - pad && y >= 2 && y <= 3) {
        return (x + z) % 2 ? "#e3c04a" : "#c79f32";
      }
      return null;
    }
    if (z === 3 && x >= 1 && x <= 4 && y >= 2 && y <= 3) return WOOD_D;
    if (z >= 4 && x >= 2 && x <= 3 && y === 2) return z >= 14 ? "#8a613b" : WOOD;
    return null;
  },
  OFFICE_STYLE,
);

const STONE_TONES: [string, string][] = [
  ["#7a7268", "#625b52"],
  ["#9a9083", "#81776b"],
  ["#5f6066", "#4b4c52"],
  ["#aaa192", "#8e8578"],
  ["#8a7a68", "#706253"],
  ["#727a80", "#5b6268"],
  ["#b0a898", "#948c7d"],
];
const CAIRN_RAW_W = [15, 12, 13, 10, 11, 8, 9, 7, 6, 5];

/** 2x voxel river stones for the office cairn (matching index widths & layer heights). */
export const CAIRN_STONE_MODELS: Model[] = CAIRN_RAW_W.map((rawW, idx) => {
  const w = Math.max(6, rawW + 1);
  const d = Math.max(5, Math.round(w * 0.74));
  const h = idx < 2 ? 5 : idx % 3 === 1 ? 4 : 3;
  const [tone, vein] = STONE_TONES[(idx * 3 + ((idx * 37 + 11) % 7)) % STONE_TONES.length];
  const rx = w / 2 - 0.35;
  const ry = d / 2 - 0.35;
  return makeModel(
    w,
    d,
    h,
    (x, y, z) => {
      const dist = Math.hypot((x - (w - 1) / 2) / rx, (y - (d - 1) / 2) / ry);
      const shrink = z === h - 1 ? 0.84 : z === 0 ? 0.92 : 1.02;
      if (dist > shrink) return null;
      if (idx < 2 && z >= h - 2 && x <= 3 && y >= Math.floor(d / 2)) return "#6b8a42";
      return (x * 3 + y * 5 + z * 7 + idx) % 5 === 0 ? vein : tone;
    },
    OFFICE_STYLE,
  );
});
