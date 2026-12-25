import type { Cam3D, Framebuffer3D } from "../pixel/raster3d";
import { fadePose } from "../pixel/pose-fade";
import { drawMovingRig, humanoidPose, posePart, quadrupedPose, type RigKit } from "../pixel/rig";
import { rgb } from "../pixel/terrain";
import { isQuadBoss } from "./cave-boss-models";
import { caveAttackHits, type CaveBossProfile, type CaveBossAttack } from "./cave-boss";

type Ground = (x: number, y: number) => number;

/** Presentation inputs the boss's aura and tells need beyond its pose. */
export interface CaveBossFx {
  /** Floor height under a point (the chambers have relief). */
  ground?: Ground;
  /** Animation clock, ticks. */
  time?: number;
  /** Below half health: hotter seams and a denser swarm of motes. */
  enraged?: boolean;
  /** Reduce Motion: no motes, no flicker. */
  calm?: boolean;
  /** Reeling after a charge into rock: slumped, with sparks circling its head. */
  dazed?: boolean;
}

export function drawCaveBoss(
  fb: Framebuffer3D, cam: Cam3D, rig: RigKit, boss: CaveBossProfile, x: number, y: number, z: number, yaw: number,
  phase: number, attack: CaveBossAttack | undefined, recovery: number, hitFlash: number, fx: CaveBossFx = {},
): ReturnType<typeof drawMovingRig> {
  const progress = attack ? 1 - attack.remaining / attack.duration : 0;
  const quadruped = isQuadBoss(boss);
  const floating = boss.move === "cross" || boss.move === "mark";
  const moving = attack || recovery || floating ? 0 : 1;
  const recoil = fx.calm || attack ? 0 : hitFlash / 8;
  const pose = quadruped
    ? quadrupedPose(rig.parts.length, rig.slot, phase, moving, recoil)
    : humanoidPose(rig.parts.length, rig.slot, phase, moving, -1, recoil);
  if (floating) pose.lift += 2 + Math.sin(phase * 0.48) * 1.8;
  if (attack && quadruped) {
    pose.parts[0].pitch = -0.32 * progress;
    posePart(rig, pose, "head")!.pitch = -0.75 * progress;
    pose.lift += Math.sin(progress * Math.PI) * 2;
  } else if (attack) {
    const magic = attack.shape === "mark" || attack.shape === "cross";
    posePart(rig, pose, "armL")!.pitch = -1.9 * progress;
    posePart(rig, pose, "armR")!.pitch = (magic ? -1.3 : -2.25) * progress;
    posePart(rig, pose, "armL")!.roll = magic ? -0.75 * progress : 0;
    posePart(rig, pose, "armR")!.roll = magic ? 0.75 * progress : 0;
    pose.parts[0].pitch = (attack.shape === "line" ? 0.52 : -0.2) * progress;
    // Casters rise as they gather the blow.
    if (magic) pose.lift += 3 * progress;
  } else if (fx.dazed) {
    pose.parts[0].pitch = 0.55;
    pose.parts[0].roll = fx.calm ? 0 : Math.sin((fx.time ?? 0) * 0.15) * 0.2;
  } else if (recovery > 0) {
    pose.parts[0].pitch = Math.min(0.8, recovery * 0.025);
  }
  // Being dazed and recovering ease in and out; an attack snaps in, since its wind-up is the tell.
  const key = attack ? `attack:${attack.shape}` : fx.dazed ? "dazed" : recovery > 0 ? "recover" : null;
  const shown = fx.time === undefined ? pose : fadePose(boss, key, pose, fx.time, attack ? 0 : undefined);
  // The body heats as a blow gathers, flickering in the last beat before it lands.
  const flicker = !fx.calm && progress > 0.8 && Math.floor((fx.time ?? 0) / 3) % 2 === 0 ? 0.25 : 0;
  const lit = 1.25 + 0.45 * progress + flicker + (fx.enraged ? 0.15 : 0);
  const tint = lit + (2 - lit) * Math.min(1, hitFlash / 6);
  const xf = drawMovingRig(boss, fb, cam, rig, shown, x, y, z, yaw, tint);
  drawBossAura(fb, cam, boss, x, y, z, progress, fx);
  if (fx.dazed) drawDazed(fb, cam, x, y, z + 42, fx.calm ? 0 : fx.time ?? 0);
  return xf;
}

/** Sparks circling a staggered boss's head. */
function drawDazed(fb: Framebuffer3D, cam: Cam3D, x: number, y: number, z: number, time: number): void {
  fb.glowPaint = 200;
  for (let i = 0; i < 4; i++) {
    const a = time * 0.14 + (i * Math.PI) / 2;
    const sx = x + Math.cos(a) * 9, sy = y + Math.sin(a) * 9, sz = z + Math.sin(a * 2) * 1.5;
    fb.drawBox(cam, sx - 1, sy - 1, sz - 1, sx + 1, sy + 1, sz + 1, 255, 222, 110, false, 1);
  }
  fb.glowPaint = 0;
}

/** A pulsing ring of the boss's colour at its feet, and motes rising off it. */
function drawBossAura(
  fb: Framebuffer3D, cam: Cam3D, boss: CaveBossProfile, x: number, y: number, z: number, progress: number, fx: CaveBossFx,
): void {
  const [r, g, b] = rgb(boss.color);
  const t = fx.time ?? 0;
  const ground = fx.ground ?? (() => z);
  const lights = fb.lights;
  fb.setLights(null);
  fb.stipple = true;
  fb.glowPaint = Math.round(90 + 120 * progress);
  const radius = 17 + (fx.calm ? 0 : Math.sin(t * 0.08) * 1.5) + progress * 6;
  groundRing(fb, cam, ground, x, y, radius - 2, radius, r, g, b, 20);
  fb.stipple = false;
  if (!fx.calm) {
    const count = fx.enraged ? 12 : 7;
    const speed = fx.enraged ? 0.02 : 0.012;
    for (let i = 0; i < count; i++) {
      const u = (t * speed + i / count) % 1;
      const a = i * 2.39 + t * 0.025;
      const spread = 9 + 6 * u + progress * 4;
      const mx = x + Math.cos(a) * spread, my = y + Math.sin(a) * spread, mz = z + 4 + u * 34;
      const size = 0.5 + 0.9 * (1 - u);
      fb.glowPaint = Math.round(220 * (1 - u * 0.6));
      fb.drawBox(cam, mx - size, my - size, mz - size, mx + size, my + size, mz + size,
        Math.min(255, r + 60), Math.min(255, g + 60), Math.min(255, b + 60), false, 0.9);
    }
  }
  fb.glowPaint = 0;
  fb.setLights(lights);
}

function groundRing(
  fb: Framebuffer3D, cam: Cam3D, ground: Ground, x: number, y: number, rIn: number, rOut: number,
  r: number, g: number, b: number, segments: number,
): void {
  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2, a1 = ((i + 1) / segments) * Math.PI * 2;
    const p = [
      [x + Math.cos(a0) * rIn, y + Math.sin(a0) * rIn], [x + Math.cos(a0) * rOut, y + Math.sin(a0) * rOut],
      [x + Math.cos(a1) * rOut, y + Math.sin(a1) * rOut], [x + Math.cos(a1) * rIn, y + Math.sin(a1) * rIn],
    ].map(([px, py]) => [px, py, ground(px, py) + 0.7]);
    fb.drawTri(cam, p[0][0], p[0][1], p[0][2], p[1][0], p[1][1], p[1][2], p[2][0], p[2][1], p[2][2], r, g, b, false, null);
    fb.drawTri(cam, p[0][0], p[0][1], p[0][2], p[2][0], p[2][1], p[2][2], p[3][0], p[3][1], p[3][2], r, g, b, false, null);
  }
}

/**
 * When a cell of the struck area fills (0..1), so the tell sweeps the way the
 * blow travels: a slam spreads out from the boss, a mark closes in on its
 * target, a ring tightens from its rim, a charge runs out along its line and a
 * cross reaches out along its arms.
 */
function sweepAt(attack: CaveBossAttack, x: number, y: number): number {
  const dx = x - attack.x, dy = y - attack.y;
  const distance = Math.hypot(dx, dy);
  const forward = dx * attack.dx + dy * attack.dy;
  const side = dy * attack.dx - dx * attack.dy;
  switch (attack.shape) {
    case "mark": return 1 - distance / attack.reach;
    case "ring": return (attack.reach - distance) / (attack.reach * 0.55);
    case "line": return forward / attack.reach;
    case "cross": return Math.max(Math.abs(side) <= 11 ? Math.abs(forward) : 0, Math.abs(forward) <= 11 ? Math.abs(side) : 0) / attack.reach;
    default: return distance / attack.reach;
  }
}

const CELL = 6;

/** The struck area's cells on the floor: whether each is on the shape's rim, and when it fills. */
function attackCells(attack: CaveBossAttack, onFloor: (x: number, y: number) => boolean, ground: Ground): { x: number; y: number; rim: boolean; sweep: number }[] {
  const out: { x: number; y: number; rim: boolean; sweep: number }[] = [];
  // A raised ledge sheltered from a ground blow drops out of the tell, so the safe high ground shows.
  const hits = (x: number, y: number) => caveAttackHits(attack, x, y, ground(x, y));
  const x0 = Math.floor((attack.x - attack.reach) / CELL) * CELL, y0 = Math.floor((attack.y - attack.reach) / CELL) * CELL;
  for (let y = y0; y < attack.y + attack.reach; y += CELL) {
    for (let x = x0; x < attack.x + attack.reach; x += CELL) {
      const cx = x + CELL / 2, cy = y + CELL / 2;
      if (!onFloor(cx, cy) || !hits(cx, cy)) continue;
      const rim = !hits(cx - CELL, cy) || !hits(cx + CELL, cy) || !hits(cx, cy - CELL) || !hits(cx, cy + CELL);
      out.push({ x, y, rim, sweep: sweepAt(attack, cx, cy) });
    }
  }
  return out;
}

function cellQuad(fb: Framebuffer3D, cam: Cam3D, ground: Ground, x: number, y: number, inset: number, r: number, g: number, b: number): void {
  const z = ground(x + CELL / 2, y + CELL / 2) + 0.5;
  const a = x + inset, c = x + CELL - inset, d = y + inset, e = y + CELL - inset;
  fb.drawTri(cam, a, d, z, c, d, z, c, e, z, r, g, b, false, null);
  fb.drawTri(cam, a, d, z, c, e, z, a, e, z, r, g, b, false, null);
}

/**
 * The tell for a boss's blow: a crisp rim around everything it will strike,
 * filled in the direction the blow travels as it gathers, and heating to white
 * in the last beat. Drawn on the floor's own height.
 */
export function drawCaveTelegraph(
  fb: Framebuffer3D, cam: Cam3D, attack: CaveBossAttack, color: string,
  onFloor: (x: number, y: number) => boolean, ground: Ground = () => 0,
): void {
  const [r, g, b] = rgb(color);
  const progress = 1 - attack.remaining / attack.duration;
  const hot = Math.max(0, (progress - 0.75) / 0.25);
  const lights = fb.lights;
  fb.setLights(null);
  const cells = attackCells(attack, onFloor, ground);
  // The filled sweep: stippled, so the floor and the hero still read through it.
  fb.stipple = true;
  fb.glowPaint = Math.round(70 + 120 * progress);
  const fr = r + (255 - r) * hot * 0.6, fg = g + (255 - g) * hot * 0.6, fbb = b + (255 - b) * hot * 0.6;
  for (const cell of cells) if (!cell.rim && cell.sweep <= progress) cellQuad(fb, cam, ground, cell.x, cell.y, 0.6, fr, fg, fbb);
  // The rim: solid from the first frame, so the whole danger zone is known at once.
  fb.stipple = false;
  fb.glowPaint = Math.round(150 + 100 * progress);
  const rr = r + (255 - r) * (0.35 + hot * 0.5), rg = g + (255 - g) * (0.35 + hot * 0.5), rb = b + (255 - b) * (0.35 + hot * 0.5);
  for (const cell of cells) if (cell.rim) cellQuad(fb, cam, ground, cell.x, cell.y, 1.4, rr, rg, rb);
  fb.glowPaint = 0;
  fb.setLights(lights);
}

/**
 * The blow landing: a bright wave runs across the struck area the way the tell
 * filled, then fades, with grit thrown up behind it. `age` runs 0..1.
 */
export function drawCaveImpact(
  fb: Framebuffer3D, cam: Cam3D, attack: CaveBossAttack, color: string, age: number,
  onFloor: (x: number, y: number) => boolean, ground: Ground = () => 0,
): void {
  const [r, g, b] = rgb(color);
  const front = age * 1.25;
  const fade = 1 - age;
  const lights = fb.lights;
  fb.setLights(null);
  fb.stipple = true;
  fb.glowPaint = Math.round(230 * fade);
  const wr = r + (255 - r) * 0.55, wg = g + (255 - g) * 0.55, wb = b + (255 - b) * 0.55;
  for (const cell of attackCells(attack, onFloor, ground)) {
    if (cell.sweep > front || cell.sweep < front - 0.22) continue;
    cellQuad(fb, cam, ground, cell.x, cell.y, 0.4, wr, wg, wb);
    // Grit kicked up where the wave passes.
    if (((cell.x * 7 + cell.y * 13) & 7) === 0) {
      const lift = (front - cell.sweep) * 40;
      const gx = cell.x + CELL / 2, gy = cell.y + CELL / 2, gz = ground(gx, gy) + 1 + lift;
      fb.drawBox(cam, gx - 0.8, gy - 0.8, gz - 0.8, gx + 0.8, gy + 0.8, gz + 0.8, wr, wg, wb, false, 0.8);
    }
  }
  fb.stipple = false;
  fb.glowPaint = 0;
  fb.setLights(lights);
}
