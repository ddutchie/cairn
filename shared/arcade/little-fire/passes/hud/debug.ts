/**
 * Debug overlays from the Debug menu, drawn in 2D over the finished frame:
 * routes, foe AI, sound cues, the light budget and cave chunks. Each reads
 * what the sim and renderer already hold; none changes play.
 */
import { arcadeFx } from "../../../pixel/fx-settings";
import type { Cam3D, RigPointLight } from "../../../pixel/raster3d";
import { CAVE_CHUNK } from "../../cave-chunks";
import type { FrameCtx } from "../frame";

type DebugCtx = Pick<FrameCtx, "caveChunks" | "circle" | "line" | "rect" | "sim" | "text" | "textC" | "toScreen2D">;
/** The frame plus the camera the scene was drawn with (the cave keeps its own). */
type DebugFrame = DebugCtx & { cam: Cam3D };

/** The point lights the last frame drew with, recorded where each scene picks them. */
let frameLights: readonly RigPointLight[] = [];
export function recordDebugLights(points: readonly RigPointLight[], limit = points.length): void {
  // Copied only while the overlay is on: no per-frame allocation otherwise.
  if (arcadeFx().debugLights) frameLights = points.slice(0, limit);
  else if (frameLights.length) frameLights = [];
}

export function drawDebugOverlays(ctx: DebugCtx, cam: Cam3D): void {
  const fx = arcadeFx();
  if (ctx.sim.state !== "play") return;
  if (!fx.debugChunks && !fx.debugPaths && !fx.debugLights && !fx.debugSounds && !fx.debugAi) return;
  const f: DebugFrame = Object.assign(Object.create(ctx) as DebugCtx, { cam });
  if (fx.debugChunks) drawChunks(f);
  if (fx.debugPaths) drawPaths(f);
  if (fx.debugLights) drawLights(f);
  if (fx.debugSounds) drawSounds(f);
  if (fx.debugAi) drawAi(f);
}

/** Screen point of a spot on the ground. */
function ground(f: DebugFrame, x: number, y: number, lift = 1) {
  return f.toScreen2D(f.cam, x, y, f.sim.surfaceZ(x, y) + lift);
}

function polyline(f: DebugFrame, points: readonly { x: number; y: number }[], color: string, alpha: number): void {
  let prev = null as { x: number; y: number } | null;
  for (const p of points) {
    const s = ground(f, p.x, p.y);
    if (s && prev) f.line(prev.x, prev.y, s.x, s.y, color, alpha);
    prev = s;
  }
}

/**
 * Routes: the hero's tapped route to its goal (white, the goal ringed), each
 * foe's next steps (orange), and in a cave the tiles a tapped route steps
 * round (red crosses: trap plates and cracked floors). Above ground, where
 * nothing is routed, the hero's line to its goal and each foe's heading.
 */
function drawPaths(f: DebugFrame): void {
  const s = f.sim, hero = s.hero;
  const routes = s.debugRoutes();
  if (routes) {
    const near = (x: number, y: number) => Math.abs(x - hero.x) < 200 && Math.abs(y - hero.y) < 240;
    for (const cell of routes.avoid) {
      if (!near(cell.x, cell.y)) continue;
      const p = ground(f, cell.x, cell.y);
      if (!p) continue;
      f.line(p.x - 2, p.y - 2, p.x + 2, p.y + 2, "#ff5050", 0.9);
      f.line(p.x - 2, p.y + 2, p.x + 2, p.y - 2, "#ff5050", 0.9);
    }
    for (const route of routes.foes) polyline(f, route, "#ffa040", 0.85);
    polyline(f, routes.hero, "#ffffff", 0.95);
  } else {
    if (s.moveTarget) polyline(f, [hero, s.moveTarget], "#ffffff", 0.95);
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const speed = Math.hypot(e.vx, e.vy);
      if (speed < 0.05) continue;
      polyline(f, [e, { x: e.x + (e.vx / speed) * 24, y: e.y + (e.vy / speed) * 24 }], "#ffa040", 0.85);
    }
  }
  if (s.moveTarget) {
    const g = ground(f, s.moveTarget.x, s.moveTarget.y);
    if (g) f.circle(g.x, g.y, 4, "#ffffff", 0.9, true);
  }
}

/** Foe AI: each foe's state over its head, and a line to where it aims or to the hero while it hunts. */
function drawAi(f: DebugFrame): void {
  const s = f.sim, hero = s.hero;
  for (const e of s.enemies) {
    if (e.hp <= 0 || Math.hypot(e.x - hero.x, e.y - hero.y) > 260) continue;
    const head = f.toScreen2D(f.cam, e.x, e.y, e.z + 26);
    if (!head) continue;
    const state = e.fleeing ? `flee ${e.fleeing.phase}`
      : e.dormant ? "asleep"
      : e.nest ? "nest"
      : e.pinned ? "pinned"
      : e.caveDazed ? "dazed"
      : e.windup ? `strike ${e.windup}`
      : e.caveAttack ? "attack"
      : e.aggroTimer ? "aggro"
      : "hunt";
    const color = e.windup || e.caveAttack ? "#ff6060" : e.dormant ? "#8aa0c0" : e.fleeing ? "#c0a0ff" : "#ffd27a";
    f.textC(`${e.kind} ${state}`, head.x, head.y - 6, color, 1);
    const from = ground(f, e.x, e.y, 6);
    const target = e.aim ?? (e.dormant || e.nest ? null : hero);
    const to = target && ground(f, target.x, target.y, 6);
    if (from && to) f.line(from.x, from.y, to.x, to.y, color, 0.45);
  }
}

/**
 * Sound cues: a ring where each sound played, sized by how loud it reached
 * the hero, fading over two seconds. Red when rock stood in the way; dimmer
 * the more it was muffled. The newest few carry their name.
 */
function drawSounds(f: DebugFrame): void {
  const now = Date.now();
  const log = f.sim.debugSoundLog;
  const q = f.sim.cueStats;
  const lines = [`QUEUE MAX ${q.peak} DROP ${q.full} FAR ${q.distant}`];
  if (q.last) lines.push("FULL " + q.last.toUpperCase());
  if (f.sim.audioStats) lines.push(...f.sim.audioStats);
  lines.forEach((line, i) => f.text(line, 5, 36 + i * 9, "#7ee0ff", 1));
  for (let i = 0; i < log.length; i++) {
    const cue = log[i];
    const age = (now - cue.at) / 2000;
    if (age >= 1) continue;
    const p = ground(f, cue.x, cue.y, 4);
    if (!p) continue;
    const alpha = (1 - age) * (1 - cue.muffle * 0.6);
    const color = cue.blocked ? "#ff5a5a" : "#7ee0ff";
    f.circle(p.x, p.y, 2 + cue.gain * 7 + age * 6, color, alpha, true);
    if (i >= log.length - 3 && age < 0.5) f.text(cue.event, p.x + 5, p.y - 3, color, 1);
  }
}

/** Light budget: every point light that won a slot, ringed out to its range; shadow casters drawn bold. */
function drawLights(f: DebugFrame): void {
  const anyShadow = frameLights.some(l => (l.shadow ?? 0) > 0);
  frameLights.forEach((light, i) => {
    const c = f.toScreen2D(f.cam, light.x, light.y, light.z);
    if (!c) return;
    const edge = f.toScreen2D(f.cam, light.x + light.range, light.y, light.z);
    const r = edge ? Math.max(3, Math.hypot(edge.x - c.x, edge.y - c.y)) : 6;
    const color = `#${[light.r, light.g, light.b].map(v => Math.round(Math.min(1, v) * 255).toString(16).padStart(2, "0")).join("")}`;
    const shadow = anyShadow ? (light.shadow ?? 0) > 0 : i === 0;
    f.circle(c.x, c.y, r, color, shadow ? 0.9 : 0.4, true);
    f.rect(c.x - 1, c.y - 1, 3, 3, color, 1);
    f.text(`${i}${shadow ? " S" : ""}`, c.x + 4, c.y - 4, color, 1);
  });
}

/** Cave chunks: each baked chunk outlined (grey, dim when empty), amber for half a second after it bakes. */
function drawChunks(f: DebugFrame): void {
  const s = f.sim;
  if (!s.cave) return;
  const now = Date.now();
  for (const chunk of f.caveChunks.baked.values()) {
    const x0 = chunk.column * CAVE_CHUNK, y0 = chunk.row * CAVE_CHUNK;
    if (Math.abs(x0 - s.hero.x) > 220 || Math.abs(y0 - s.hero.y) > 260) continue;
    const fresh = now - chunk.at < 500;
    const color = fresh ? "#ffb347" : "#9aa4b8";
    const alpha = fresh ? 1 : chunk.empty ? 0.1 : 0.22;
    const corners = [[x0, y0], [x0 + CAVE_CHUNK, y0], [x0 + CAVE_CHUNK, y0 + CAVE_CHUNK], [x0, y0 + CAVE_CHUNK], [x0, y0]];
    polyline(f, corners.map(([x, y]) => ({ x, y })), color, alpha);
  }
}
