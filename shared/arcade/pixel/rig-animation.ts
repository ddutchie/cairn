import type { PartSpec, PartPose, RigPose } from "./rig";

const ease = (u: number) => (u < 0 ? 0 : u > 1 ? 1 : u * u * (3 - 2 * u));

/** Named part slots a humanoid pose drives; absent parts are skipped. */
export interface HumanoidSlots {
  legL: number; legR: number; torso: number; head: number; armL: number; armR: number;
  /** Lower limbs, for rigs with knees and elbows. */
  shinL?: number; shinR?: number; foreArmL?: number; foreArmR?: number;
}

/**
 * Humanoid pose (mesh faces −Y): walk swings legs about the hip and
 * counter-swings arms, the torso leans into the stride and the head steadies;
 * `attack` 0..1 winds the right arm back, strikes through and recovers
 * (cinderwatch's eased three-phase arc); `flinch` 0..1 rocks the torso back.
 */
export function humanoidPose(n: number, slots: Partial<HumanoidSlots>, phase: number, move: number, attack: number, flinch: number): RigPose {
  // Plain loop + direct stores: this runs per character per frame, and the
  // old Array.from/closure + Object.assign-per-slot form was megamorphic
  // overhead on the interpreter. Values are unchanged.
  const parts: PartPose[] = new Array(n);
  for (let i = 0; i < n; i++) parts[i] = { pitch: 0, roll: 0, yaw: 0 };
  const sw = Math.sin(phase) * move;
  let i = slots.legL;
  if (i !== undefined && i >= 0) parts[i].pitch = sw * 0.7;
  i = slots.legR;
  if (i !== undefined && i >= 0) parts[i].pitch = -sw * 0.7;
  i = slots.armL;
  if (i !== undefined && i >= 0) { parts[i].pitch = -sw * 0.55; parts[i].roll = -0.08; }
  let armR = sw * 0.45, twist = Math.sin(phase) * 0.1 * move, lean = 0.06 * move;
  if (attack >= 0 && attack <= 1) {
    if (attack < 0.38) {
      const u = ease(attack / 0.38);
      armR = armR + (2.4 - armR) * u; twist = twist + (-0.35 - twist) * u; lean -= 0.1 * u;
    } else if (attack < 0.52) {
      const u = ease((attack - 0.38) / 0.14);
      armR = 2.4 - 3.6 * u; twist = -0.35 + 0.7 * u; lean += 0.18 * u;
    } else {
      const u = ease((attack - 0.52) / 0.48);
      armR = -1.2 * (1 - u) + armR * u; twist = 0.35 * (1 - u) + twist * u; lean += 0.18 * (1 - u);
    }
  }
  i = slots.armR;
  if (i !== undefined && i >= 0) parts[i].pitch = armR;
  // Knees fold as each leg swings through (lower end back), elbows hold a slight forward bend.
  const c = Math.cos(phase) * move;
  const aws = 0.25 + 0.2 * Math.abs(sw);
  i = slots.shinL;
  if (i !== undefined && i >= 0) parts[i].pitch = Math.max(0, c) * 0.9;
  i = slots.shinR;
  if (i !== undefined && i >= 0) parts[i].pitch = Math.max(0, -c) * 0.9;
  i = slots.foreArmL;
  if (i !== undefined && i >= 0) parts[i].pitch = -aws;
  i = slots.foreArmR;
  if (i !== undefined && i >= 0) parts[i].pitch = attack >= 0 && attack <= 1 ? 0 : -aws;
  i = slots.torso;
  if (i !== undefined && i >= 0) { parts[i].pitch = lean - flinch * 0.35; parts[i].yaw = twist; }
  i = slots.head;
  if (i !== undefined && i >= 0) { parts[i].pitch = -lean * 0.6 + flinch * 0.2; parts[i].yaw = -twist * 0.5; }
  return { parts, lift: Math.abs(Math.sin(phase)) * 0.9 * move };
}



/** Part slots a quadruped pose drives (body is the root; head and tail hang off it). */
export interface QuadrupedSlots {
  body: number; legFL: number; legFR: number; legBL: number; legBR: number; head: number; tail: number;
}

/**
 * Four-legged trot (cinderwatch's `rigWolf`), mesh facing −Y: diagonal pairs
 * move together (front-left with back-right), the body bobs twice per stride
 * and pitches into it, the head steadies against the body and the tail swings
 * a beat behind. `flinch` 0..1 rears the body back.
 */
export function quadrupedPose(n: number, slots: Partial<QuadrupedSlots>, phase: number, move: number, flinch: number): RigPose {
  // As above: plain loop + direct stores, values unchanged.
  const parts: PartPose[] = new Array(n);
  for (let i = 0; i < n; i++) parts[i] = { pitch: 0, roll: 0, yaw: 0 };
  const a = Math.sin(phase) * 0.75 * move, g = Math.sin(phase * 2);
  let i = slots.legFL;
  if (i !== undefined && i >= 0) parts[i].pitch = a;
  i = slots.legBR;
  if (i !== undefined && i >= 0) parts[i].pitch = a;
  i = slots.legFR;
  if (i !== undefined && i >= 0) parts[i].pitch = -a;
  i = slots.legBL;
  if (i !== undefined && i >= 0) parts[i].pitch = -a;
  const body = g * 0.05 * move - flinch * 0.4;
  i = slots.body;
  if (i !== undefined && i >= 0) { parts[i].pitch = body; parts[i].roll = Math.sin(phase) * 0.04 * move; }
  i = slots.head;
  if (i !== undefined && i >= 0) { parts[i].pitch = -body * 0.8 + flinch * 0.15; parts[i].yaw = Math.sin(phase * 0.5) * 0.12 * move; }
  i = slots.tail;
  if (i !== undefined && i >= 0) { parts[i].pitch = -0.25 + Math.sin(phase * 2 + 1) * 0.18 * move; parts[i].yaw = Math.sin(phase + 1) * 0.3 * Math.max(0.3, move); }
  return { parts, lift: Math.abs(g) * 0.7 * move };
}

/** Standard 6-part biped spec & slot map: torso root, legs independent, arms/head parented to torso. */
export const HUMANOID_PARTS: PartSpec[] = [
  { name: "torso", parent: -1, pivot: "bottom" },
  { name: "legL", parent: -1, pivot: "top" },
  { name: "legR", parent: -1, pivot: "top" },
  { name: "head", parent: 0, pivot: "bottom" },
  { name: "armL", parent: 0, pivot: "top" },
  { name: "armR", parent: 0, pivot: "top" },
];
export const HUMANOID_SLOTS: HumanoidSlots = { torso: 0, legL: 1, legR: 2, head: 3, armL: 4, armR: 5 };

/** Standard 7-part quadruped spec & slot map: body root with four legs, head and tail attached. */
export const QUAD_PARTS: PartSpec[] = [
  { name: "body", parent: -1, pivot: "bottom" },
  { name: "legFL", parent: 0, pivot: "top" },
  { name: "legFR", parent: 0, pivot: "top" },
  { name: "legBL", parent: 0, pivot: "top" },
  { name: "legBR", parent: 0, pivot: "top" },
  { name: "head", parent: 0, pivot: "bottom" },
  { name: "tail", parent: 0, pivot: "bottom" },
];
export const QUAD_SLOTS: QuadrupedSlots = { body: 0, legFL: 1, legFR: 2, legBL: 3, legBR: 4, head: 5, tail: 6 };

/** Part slots for a snowboarder rig (carve, tuck and grab in air). */
export interface BoarderSlots {
  board: number; legs: number; torso: number; head: number; armL: number; armR: number;
}

/**
 * Snowboarder pose: leans into `carve` (−1..1), tucks under speed/drag (`tuck`
 * 0..1), counter-rotates shoulders and head downhill, and bends into a board
 * `grab` (0..1) while airborne.
 */
export function boarderPose(n: number, slots: Partial<BoarderSlots>, t: number, carve: number, tuck: number, grab: number): RigPose {
  const parts: PartPose[] = Array.from({ length: n }, () => ({ pitch: 0, roll: 0, yaw: 0 }));
  const set = (slot: keyof BoarderSlots, p: Partial<PartPose>) => {
    const i = slots[slot];
    if (i !== undefined && i >= 0) Object.assign(parts[i], p);
  };
  const idle = Math.sin(t * 2.2) * 0.04;
  // BOARDER_MODEL faces +Y (downhill): negative pitch leans standing parts (+Z) forward (+Y).
  set("board", { roll: carve * 0.14 });
  set("legs", { pitch: tuck * 0.25 - grab * 0.45, roll: carve * 0.18 });
  set("torso", { pitch: -(0.16 + tuck * 0.45 + grab * 0.5 + idle), roll: carve * 0.28, yaw: -carve * 0.25 });
  set("head", { pitch: 0.14 + tuck * 0.22 + grab * 0.25, roll: -carve * 0.12, yaw: carve * 0.35 });
  set("armL", { pitch: -0.15 - tuck * 0.25 + grab * 0.8 + Math.sin(t * 3.1) * 0.08, roll: -0.55 - Math.abs(carve) * 0.35 + tuck * 0.35 });
  set("armR", { pitch: -0.15 - tuck * 0.25 + grab * 1.15 - Math.sin(t * 3.1) * 0.08, roll: 0.55 + Math.abs(carve) * 0.35 - tuck * 0.35 });
  return { parts, lift: -tuck * 0.45 + grab * 0.8 };
}

/** Part slots for low-slung / segmented crawlers (crabs, scorpions, beetles, snakes, slugs). */
export interface CreatureSlots {
  body: number; legsL: number; legsR: number; head: number; tail: number; clawL: number; clawR: number;
}

/**
 * Multi-legged / crawling creature pose: opposite-phase lateral leg scuttling,
 * body roll/rear, tail whip and pincer snap on `attack` (0..1 or <0 at rest).
 */
export function creaturePose(n: number, slots: Partial<CreatureSlots>, phase: number, move: number, attack: number, flinch: number): RigPose {
  const parts: PartPose[] = Array.from({ length: n }, () => ({ pitch: 0, roll: 0, yaw: 0 }));
  const set = (slot: keyof CreatureSlots, p: Partial<PartPose>) => {
    const i = slots[slot];
    if (i !== undefined && i >= 0) Object.assign(parts[i], p);
  };
  const sc = Math.sin(phase) * move;
  set("legsL", { pitch: sc * 0.45, roll: sc * 0.14 });
  set("legsR", { pitch: -sc * 0.45, roll: sc * 0.14 });
  let lunge = 0, tailWhip = Math.sin(phase * 0.5 + 0.8) * 0.22 * Math.max(0.25, move), claw = Math.sin(phase) * 0.15;
  if (attack >= 0 && attack <= 1) {
    if (attack < 0.4) {
      const u = ease(attack / 0.4);
      lunge = -0.25 * u; tailWhip = 0.5 * u; claw = -0.65 * u;
    } else if (attack < 0.6) {
      const u = ease((attack - 0.4) / 0.2);
      lunge = -0.25 + 0.65 * u; tailWhip = 0.5 - 1.45 * u; claw = -0.65 + 1.4 * u;
    } else {
      const u = ease((attack - 0.6) / 0.4);
      lunge = 0.4 * (1 - u); tailWhip = -0.95 * (1 - u) + tailWhip * u; claw = 0.75 * (1 - u) + claw * u;
    }
  }
  set("body", { pitch: lunge - flinch * 0.35, roll: Math.sin(phase) * 0.08 * move });
  set("head", { pitch: -lunge * 0.4 + flinch * 0.15, yaw: Math.sin(phase * 0.7) * 0.18 * move });
  set("tail", { pitch: tailWhip, yaw: Math.sin(phase + 1.1) * 0.28 * Math.max(0.25, move) });
  set("clawL", { pitch: claw, yaw: 0.18 * Math.sin(phase) * move });
  set("clawR", { pitch: claw, yaw: -0.18 * Math.sin(phase) * move });
  return { parts, lift: Math.abs(Math.sin(phase * 2)) * 0.45 * move };
}

/**
 * Hover (cinderwatch's `rigWraith`): no stride, the body floats and bobs on
 * `t` (seconds-ish clock, seeded per foe), sways side to side and leans into
 * its travel; legs trail back and arms drift. Uses the humanoid slots.
 */
export function hoverPose(n: number, slots: Partial<HumanoidSlots>, t: number, move: number, flinch: number, height = 3): RigPose {
  const parts: PartPose[] = Array.from({ length: n }, () => ({ pitch: 0, roll: 0, yaw: 0 }));
  const set = (slot: keyof HumanoidSlots, p: Partial<PartPose>) => {
    const i = slots[slot];
    if (i !== undefined && i >= 0) Object.assign(parts[i], p);
  };
  const trail = 0.35 + 0.25 * move + Math.sin(t * 1.9) * 0.08;
  set("legL", { pitch: trail, roll: 0.08 });
  set("legR", { pitch: trail - 0.1, roll: -0.08 });
  set("armL", { pitch: -0.25 + Math.sin(t * 1.7) * 0.22, roll: -0.25 });
  set("armR", { pitch: -0.25 + Math.sin(t * 1.7 + 1) * 0.22, roll: 0.25 });
  set("torso", { pitch: 0.16 * move - flinch * 0.4, roll: Math.sin(t * 1.3) * 0.06 });
  set("head", { pitch: -0.08 * move + flinch * 0.2, yaw: Math.sin(t * 0.9) * 0.15 });
  return { parts, lift: height + Math.sin(t * 2.1) * height * 0.3 };
}

/** Ticks between an idle figure's glances around, and how long one takes. */
export const IDLE_GLANCE_EVERY = 300;
const IDLE_GLANCE = 110;

/**
 * A humanoid standing still: it breathes (chest and shoulders rise), shifts its
 * weight, and every few seconds looks over one shoulder and back. `still` (0..1)
 * is how far it has stopped walking, so the idle fades in as a walk settles;
 * `seed` offsets its rhythm so a crowd doesn't breathe in step.
 */
export function idleLayer(pose: RigPose, slots: Partial<HumanoidSlots>, t: number, still: number, seed = 0): void {
  if (still <= 0.01) return;
  t += seed;
  const breath = Math.sin(t * 0.07) * still;
  const sway = Math.sin(t * 0.019) * still;
  const at = (i: number | undefined) => (i === undefined ? undefined : pose.parts[i]);
  const torso = at(slots.torso), head = at(slots.head), armL = at(slots.armL), armR = at(slots.armR);
  pose.lift += 0.22 * breath;
  if (torso) { torso.pitch -= 0.035 * breath; torso.roll += 0.04 * sway; }
  if (armL) { armL.roll -= 0.05 * breath; armL.pitch += 0.04 * sway; }
  if (armR) { armR.roll += 0.05 * breath; armR.pitch -= 0.04 * sway; }
  // A glance: ease round, hold, ease back; alternate sides.
  const n = Math.floor(t / IDLE_GLANCE_EVERY), into = t - n * IDLE_GLANCE_EVERY;
  if (into < IDLE_GLANCE) {
    const g = Math.sin((into / IDLE_GLANCE) * Math.PI) ** 0.6 * still * (n & 1 ? 1 : -1);
    if (head) { head.yaw += 0.55 * g; head.pitch -= 0.06 * Math.abs(g); }
    if (torso) torso.yaw += 0.1 * g;
  }
  if (head) head.roll -= 0.03 * sway;
}

/**
 * A four-legged creature standing still: its flanks rise and fall, its tail
 * sways slowly, and every few seconds it lowers its head to sniff, then looks
 * to one side. `still` and `seed` as for `idleLayer`.
 */
export function quadIdleLayer(pose: RigPose, slots: Partial<QuadrupedSlots>, t: number, still: number, seed = 0): void {
  if (still <= 0.01) return;
  t += seed;
  const at = (i: number | undefined) => (i === undefined || i < 0 ? undefined : pose.parts[i]);
  const body = at(slots.body), head = at(slots.head), tail = at(slots.tail);
  const breath = Math.sin(t * 0.08) * still;
  pose.lift += 0.18 * breath;
  if (body) body.pitch += 0.025 * breath;
  if (tail) tail.yaw += Math.sin(t * 0.045) * 0.35 * still;
  const n = Math.floor(t / IDLE_GLANCE_EVERY), into = t - n * IDLE_GLANCE_EVERY;
  if (head && into < IDLE_GLANCE) {
    const u = into / IDLE_GLANCE;
    // First half: nose down to sniff; second half: a look to the side.
    const sniff = u < 0.5 ? Math.sin(u * 2 * Math.PI) : 0;
    const look = u >= 0.5 ? Math.sin((u - 0.5) * 2 * Math.PI) * (n & 1 ? 1 : -1) : 0;
    head.pitch += 0.35 * sniff * still;
    head.yaw += 0.5 * look * still;
  }
}
