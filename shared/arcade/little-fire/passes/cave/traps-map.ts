/**
 * Cavern traps (blades, falling rock, darts, spikes, the boulder) and the
 * cavern map.
 */
import { hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { INK, PixelPainter } from "../../../pixel/painter";
import { LowPoly } from "../../../pixel/lowpoly";
import type { Cam3D } from "../../../pixel/raster3d";
import { hash2, mulberry32 } from "../../../pixel/terrain";
import { CAVE_TILE, caveCellKey, caveTileKey, CRYPT_FROM } from "../../cave";
import { CAVE_STEP } from "../../cave-relief";
import { BLADE_PIVOT, bladeSwing, BOULDER_FUSE, BOULDER_RADIUS, type CaveTrap, DART_FLIGHT, pointAlong, spikeRise } from "../../cave-traps";
import { HERO_SPECS } from "../../models";
import type { LittleFireSim } from "../../sim";
import type { TileStage } from "../../stage";
import type { FrameCtx } from "../frame";

/** Cave map colours: each route matches its wall lights. */
const CAVE_MAP_COLORS = {
  floor: "#566078", ledge: "#7c87a3", pit: "#3a4054", water: "#2f7fc4", crypt: "#a39579",
  stair: "#e0a85a", tunnel: "#c27ae8", overpass: "#7fc4ff", deck: "#d8e8ff",
} as const;

export type TrapsMapFrame = Pick<FrameCtx,
  | "H" | "W" | "caveMapCache" | "circle" | "clip" | "fb" | "px" | "rect" | "sim" | "strokeRect" | "text"
  | "textC">;

/**
 * Top-down Forest Map (`M` or `MAP` button), pausing the clock while open:
 * - River & two project bridges (+ watchfire status)
 * - Standing trees (green dots) vs. chopped regrowing stumps (brown dots)
 * - Central campfire & its light ring
 * - Four Wanderer NPC fires, their upgrade levels & wood stacks
 * - Active daytime Edge Event beacon
 * - Hero position & active night enemies
 */
/**
 * The cave map (`M` or the MAP button underground): the floor the hero has
 * seen, coloured by route in the same colours as each route's wall lights,
 * so loops and levels read as a system. Side tunnels and high roads the
 * hero has glimpsed are drawn faintly the rest of their way. North is up;
 * dragging or W/S scrolls it.
 */
/**
 * The crypt's traps and their tells: a raised, cracked flag for a plate;
 * dart slots in the wall, a lane that glows red between the click and the
 * darts; a grate whose spike tips show before they shoot up; and the boulder.
 */
export function drawCaveTraps(f: TrapsMapFrame, cam: Cam3D, cave: Pick<TileStage, "style" | "traps">): void {
  const s = f.sim, fb = f.fb, hero = s.hero;
  const [fr, fg, fbl] = cave.style.floor;
  // Traps keep their rhythm in calm mode too: it is how they are read.
  const t = s.animT;
  const aspect = Math.max(1, fb.w / Math.max(1, fb.h));
  const nearX = Math.max(190, Math.ceil(190 * aspect) + 48);
  const near = (x: number, y: number) => Math.abs(x - hero.x) < nearX && Math.abs(y - hero.y) < 220;
  for (const trap of cave.traps) {
    for (const { x, y, z } of trap.plates) {
      if (!near(x, y)) continue;
      const down = trap.state !== "armed";
      const lift = down ? 0.12 : 0.7;
      const shade = down ? -16 : 10;
      fb.drawBox(cam, x + 1.5, y + 1.5, z, x + 10.5, y + 10.5, z + lift, fr + shade, fg + shade, fbl + shade);
      // The cracks that give it away.
      fb.drawBox(cam, x + 3, y + 5.6, z + lift, x + 8.5, y + 6.4, z + lift + 0.05, fr - 30, fg - 30, fbl - 30);
      fb.drawBox(cam, x + 6.6, y + 3, z + lift, x + 7.4, y + 6, z + lift + 0.05, fr - 30, fg - 30, fbl - 30);
    }
    if (trap.kind === "darts" && trap.lane.length) {
      const first = trap.lane[0], last = trap.lane[trap.lane.length - 1];
      if (!near((first.x + last.x) / 2, first.y)) continue;
      const z = first.z;
      const wallX = trap.side > 0 ? last.x + CAVE_TILE : first.x;
      const farX = trap.side > 0 ? first.x : last.x + CAVE_TILE;
      // Three dark slots in the wall at waist height.
      for (const dy of [3, 6, 9]) {
        fb.drawBox(cam, wallX - 0.4, first.y + dy - 0.8, z + 6, wallX + 0.4, first.y + dy + 0.8, z + 7.6, 24, 20, 20);
      }
      if (trap.state === "fuse") {
        const pulse = s.calm ? 1 : 0.6 + 0.4 * Math.sin(t * 0.5);
        fb.glowPaint = Math.round(170 * pulse);
        fb.drawBox(cam, Math.min(wallX, farX), first.y + 4.5, z + 0.05, Math.max(wallX, farX), first.y + 7.5, z + 0.2,
          255, 90, 70, false, 0.5 * pulse);
        fb.glowPaint = 0;
      } else if (trap.state === "firing") {
        const u = 1 - trap.timer / DART_FLIGHT;
        const span = Math.abs(farX - wallX), dir = trap.side > 0 ? -1 : 1;
        const lo = Math.min(wallX, farX), hi = Math.max(wallX, farX);
        fb.drawBox(cam, lo, first.y + 4.5, z + 0.05, hi, first.y + 7.5, z + 0.2, 200, 70, 55);
        for (const [i, dy] of [2.5, 6, 9.5].entries()) {
          const along = Math.min(span, (u * 1.5 - i * 0.15) * span);
          if (along <= 0) continue;
          const tip = wallX + dir * along, tail = tip - dir * Math.min(along, 12);
          // A pale streak behind, the shaft, and a bright head.
          fb.glowPaint = 120;
          fb.drawBox(cam, Math.min(tail, tip), first.y + dy - 0.3, z + 6.7, Math.max(tail, tip), first.y + dy + 0.3, z + 7.3, 255, 236, 200, false, 0.4);
          fb.glowPaint = 0;
          fb.drawBox(cam, Math.min(tip, tip - dir * 6), first.y + dy - 0.7, z + 6.3, Math.max(tip, tip - dir * 6), first.y + dy + 0.7, z + 7.7, 92, 70, 52);
          fb.drawBox(cam, Math.min(tip, tip - dir * 2), first.y + dy - 0.9, z + 6.1, Math.max(tip, tip - dir * 2), first.y + dy + 0.9, z + 7.9, 225, 225, 235);
        }
      }
      continue;
    }
    if (trap.kind === "spikes") {
      const rise = spikeRise(trap, t);
      for (const { x, y, z } of trap.lane) {
        if (!near(x, y)) continue;
        fb.drawBox(cam, x + 1, y + 1, z, x + 11, y + 11, z + 0.25, 46, 42, 44);
        if (rise <= 0) continue;
        const h = rise * 12;
        for (let i = 0; i < 9; i++) {
          const px = x + 2.5 + (i % 3) * 3.5, py = y + 2.5 + Math.floor(i / 3) * 3.5;
          fb.drawBox(cam, px - 0.6, py - 0.6, z, px + 0.6, py + 0.6, z + h, 150, 150, 160);
          fb.drawBox(cam, px - 0.3, py - 0.3, z + h, px + 0.3, py + 0.3, z + h + 1.2, 205, 205, 215);
        }
      }
      continue;
    }
    if (trap.kind === "boulder") drawTrapBoulder(f, cam, trap);
    else if (trap.kind === "blade" && near(trap.lane[0].x + 12, trap.lane[0].y)) drawTrapBlade(f, cam, trap, t);
    else if (trap.kind === "collapse" && near(trap.lane[0].x + 18, trap.lane[0].y)) drawTrapCollapse(f, cam, trap, [fr, fg, fbl]);
  }
}

/** The crescent, hung from its arm at the origin: along the arm is down, across it is X. */
const blade = new LowPoly(mulberry32(85), true);
for (const side of [-1, 1]) blade.tri([side * 6, 0, 1.5], [0, 0, -3.5], [0, 0, -0.6], { c: "#c4c8d2", vary: 0, finish: "metal" }, null, true);
const bladeMesh = { ...blade.build(), cz: 0, rad: 7 };

/** A beam across the stair, an iron arm, and a crescent blade at the end of it. */
export function drawTrapBlade(f: TrapsMapFrame, cam: Cam3D, trap: CaveTrap, t: number): void {
  const fb = f.fb;
  const first = trap.lane[0], last = trap.lane[trap.lane.length - 1];
  const swing = bladeSwing(trap, t);
  const top = first.z + BLADE_PIVOT;
  fb.drawBox(cam, first.x - 2, swing.y - 1.6, top, last.x + CAVE_TILE + 2, swing.y + 1.6, top + 3, 74, 56, 42);
  fb.drawRibbon(cam, swing.pivotX, swing.y, top, swing.x, swing.y, swing.z, 1.2, 70, 68, 72, 255);
  // Along the arm (d, away from the pivot) and across it (p), in the x–z plane.
  const dx = Math.sin(swing.angle), dz = -Math.cos(swing.angle);
  const px = Math.cos(swing.angle), pz = Math.sin(swing.angle);
  const at = (along: number, across: number): [number, number, number] =>
    [swing.x + dx * along + px * across, swing.y, swing.z + dz * along + pz * across];
  const tipA = at(-1.5, 6), tipB = at(-1.5, -6), belly = at(3.5, 0);
  fb.drawMeshPose(cam, bladeMesh, swing.x, swing.y, swing.z, 0, 0, -swing.angle);
  // The edge catches the light.
  fb.drawRibbon(cam, ...tipA, ...belly, 0.5, 236, 240, 248, 255);
  fb.drawRibbon(cam, ...belly, ...tipB, 0.5, 236, 240, 248, 255);
}

/**
 * Cracked flags: a jagged break across the patch while it holds; the flags
 * shaking loose once trodden on; rubble in the pit after.
 */
export function drawTrapCollapse(f: TrapsMapFrame, cam: Cam3D, trap: CaveTrap, [fr, fg, fbl]: readonly number[]): void {
  const fb = f.fb, s = f.sim;
  const { x, y, z } = trap.lane[0];
  if (trap.state === "spent") {
    for (const [i, cell] of trap.lane.entries()) {
      const bottom = cell.z - trap.drops[i];
      const h = hash2(cell.x, cell.y, 0x72756262);
      fb.drawBox(cam, cell.x + 2 + h * 3, cell.y + 2, bottom, cell.x + 7 + h * 3, cell.y + 6, bottom + 2.2, fr - 8, fg - 8, fbl - 8);
      fb.drawBox(cam, cell.x + 6, cell.y + 6 + h * 2, bottom, cell.x + 10, cell.y + 10, bottom + 1.6, fr - 22, fg - 22, fbl - 22);
    }
    return;
  }
  const lift = 0.06;
  const dark: [number, number, number] = [Math.max(0, fr - 45), Math.max(0, fg - 45), Math.max(0, fbl - 45)];
  // One crack wandering the length of the patch, and a few branches off it.
  const crack = [[1, 9], [7, 12], [13, 10], [19, 13], [25, 11], [31, 14], [35, 12]] as const;
  for (let i = 0; i + 1 < crack.length; i++) {
    const [ax, ay] = crack[i], [bx, by] = crack[i + 1];
    fb.drawRibbon(cam, x + ax, y + ay, z + lift, x + bx, y + by, z + lift, 0.7, ...dark, 255);
  }
  for (const [ax, ay, bx, by] of [[7, 12, 5, 19], [19, 13, 22, 4], [25, 11, 29, 20], [13, 10, 11, 3]] as const) {
    fb.drawRibbon(cam, x + ax, y + ay, z + lift, x + bx, y + by, z + lift, 0.5, ...dark, 255);
  }
  if (trap.state !== "fuse") return;
  // Trodden on: the flags rattle loose before they go.
  const shake = s.calm ? 0 : (((s.animT >> 1) & 1) ? 0.4 : -0.4);
  for (const cell of trap.lane) {
    fb.drawBox(cam, cell.x + 0.6 + shake, cell.y + 0.6, cell.z, cell.x + 11.4 + shake, cell.y + 11.4, cell.z + 0.5, fr + 6, fg + 6, fbl + 6);
  }
}

/** The boulder: dropping from the roof in the fuse, rolling down the stair, rubble where it broke. */
export function drawTrapBoulder(f: TrapsMapFrame, cam: Cam3D, trap: CaveTrap): void {
  const hero = f.sim.hero, fb = f.fb;
  if (trap.state === "fuse") {
    const start = trap.path[0];
    if (Math.abs(start.y - hero.y) > 260) return;
    const fall = trap.timer / BOULDER_FUSE;
    drawBoulderBall(f, cam, start.x, start.y, start.z + BOULDER_RADIUS + fall * fall * 46, 0, 0.4);
    return;
  }
  const ball = trap.roll;
  if (!ball || Math.abs(ball.y - hero.y) > 260) return;
  if (trap.state === "spent") {
    for (const [dx, dy, size] of [[-5, -2, 3], [4, 1, 4], [0, 5, 2.5], [-2, -6, 2], [6, -4, 2.5]] as const) {
      fb.drawBox(cam, ball.x + dx - size, ball.y + dy - size, ball.z, ball.x + dx + size, ball.y + dy + size, ball.z + size * 1.2, 118, 108, 98);
    }
    return;
  }
  const ahead = pointAlong(trap.path, ball.along + 4);
  drawBoulderBall(f, cam, ball.x, ball.y, ball.z + BOULDER_RADIUS, Math.atan2(ahead.x - ball.x, ahead.y - ball.y), ball.spin);
}

/**
 * A faceted stone ball of `BOULDER_RADIUS` centred at (x, y, z), heading
 * `heading` (0 = +Y) and turned `spin` radians about its axle. Alternate
 * bands are darker, so the roll shows.
 */
export function drawBoulderBall(f: TrapsMapFrame, cam: Cam3D, x: number, y: number, z: number, heading: number, spin: number): void {
  const fb = f.fb, r = BOULDER_RADIUS;
  const rings = 5, segments = 8;
  const ch = Math.cos(heading), sh = Math.sin(heading), cs = Math.cos(spin), ss = Math.sin(spin);
  // Unit sphere point (ring, segment) about a local axle along x, rolled, then turned to the heading.
  const at = (ring: number, segment: number): [number, number, number] => {
    const a = (ring / rings) * Math.PI, b = (segment / segments) * Math.PI * 2;
    const lx = Math.cos(a), ly = Math.sin(a) * Math.cos(b), lz = Math.sin(a) * Math.sin(b);
    const ry = ly * cs - lz * ss, rz = ly * ss + lz * cs;
    return [x + (lx * ch + ry * sh) * r, y + (-lx * sh + ry * ch) * r, z + rz * r];
  };
  for (let ring = 0; ring < rings; ring++) {
    for (let segment = 0; segment < segments; segment++) {
      const shade = (segment + ring) % 2 ? 0 : -18;
      const [cr, cg, cb] = [124 + shade, 114 + shade, 104 + shade];
      const a = at(ring, segment), b = at(ring + 1, segment), c = at(ring + 1, segment + 1), d = at(ring, segment + 1);
      fb.drawTri(cam, ...a, ...b, ...c, cr, cg, cb, true);
      fb.drawTri(cam, ...a, ...c, ...d, cr, cg, cb, true);
    }
  }
}

export function drawCaveMap(f: TrapsMapFrame, cave: NonNullable<LittleFireSim["cave"]>, embedded = false): void {
  const s = f.sim;
  const frameRect = hudFrame(s.hud, f.W, f.H);
  const layout = embedded ? s.sheetLayout() : null;
  if (!embedded) f.rect(0, 0, f.W, f.H, INK, 0.92);
  const top = layout ? layout.panel.y + 36 : frameRect.top.y + 30;
  const bottom = layout ? layout.panel.y + layout.panel.h - 32 : frameRect.bottom.y - 44;
  const left = layout ? layout.panel.x + 10 : frameRect.content.lx + 2;
  const right = layout ? layout.panel.x + layout.panel.w - 22 : frameRect.content.rx - 16;
  const cell = 3, scale = cell / CAVE_TILE;
  const regions = cave.regions;
  // Centre on the hero, scrolled by the 2D drag, kept within the cave bounds.
  const viewH = (bottom - top) / scale, viewW = (right - left) / scale;
  const southY = Math.min(...regions.map(r => r.origin - r.depth)) - 48;
  const northY = Math.max(...regions.map(r => r.origin + r.depth)) + 48;
  const centreY = northY - southY <= viewH ? (northY + southY) / 2
    : clamp(s.hero.y + s.caveMapPan / scale, southY + viewH / 2, northY - viewH / 2);
  const westX = Math.min(...regions.map(region => region.x - region.width)) - 80;
  const eastX = Math.max(...regions.map(region => region.x + region.width)) + 80;
  const centreX = eastX - westX <= viewW ? (eastX + westX) / 2
    : clamp(s.hero.x + s.caveMapPanX / scale, westX + viewW / 2, eastX - viewW / 2);
  const cx = Math.round((left + right) / 2), cy = Math.round((top + bottom) / 2);
  const sx = (wx: number) => Math.round(cx + (wx - centreX) * scale);
  const sy = (wy: number) => Math.round(cy - (wy - centreY) * scale);
  const seenAt = (x: number, y: number) => s.caveSeen.has(caveTileKey(x, y));

  const title = `${cave.style.name.toUpperCase()} · MAP`;
  if (layout) {
    const wide = layout.equip.x > layout.panel.x + 8;
    if (wide) {
      const availW = layout.equip.x - layout.panel.x - 16;
      f.textC(
        PixelPainter.clip(title, Math.max(1, Math.floor(availW / PixelPainter.advance()))),
        layout.panel.x + Math.round((layout.equip.x - layout.panel.x) / 2),
        layout.close.y + 8,
        "#c7e4ff",
      );
    }
  } else {
    f.textC(title, (left + right) / 2, frameRect.top.y + 14, "#c7e4ff");
  }
  const { floor, decks } = cave.world;
  const wet = caveMapWater(f, cave);
  f.clip(left, top, right - left, bottom - top, () => {
    const c0 = Math.floor((centreX - (cx - left) / scale) / CAVE_TILE) - 1;
    const c1 = Math.ceil((centreX + (right - cx) / scale) / CAVE_TILE) + 1;
    const r0 = Math.floor((centreY - (bottom - cy) / scale) / CAVE_TILE) - 1;
    const r1 = Math.ceil((centreY + (cy - top) / scale) / CAVE_TILE) + 1;
    const glimpsed = caveMapGlimpsed(f, cave, s.caveGlimpsed);
    for (let row = r0; row <= r1; row++) {
      const y = sy((row + 1) * CAVE_TILE);
      let runColor = "", runAlpha = 0, runStart = 0, runEnd = 0;
      const flush = () => {
        if (runColor) f.rect(runStart, y, runEnd - runStart, cell, runColor, runAlpha);
        runColor = "";
      };
      for (let column = c0; column <= c1; column++) {
        const key = caveCellKey(column, row);
        const tile = floor.get(key);
        let color = "", alpha = 1;
        if (tile) {
          const seen = s.caveSeen.has(key);
          if (seen || glimpsed.has(key)) {
            const deck = decks.get(key);
            const heroUnderDeck = !!deck && s.hero.z < deck.z - CAVE_STEP;
            color = deck && !heroUnderDeck ? CAVE_MAP_COLORS.deck
              : cave.tunnelTiles.has(key) ? CAVE_MAP_COLORS.tunnel
              : cave.overpassTiles.has(key) ? CAVE_MAP_COLORS.overpass
              : wet.has(key) && !(cave.sluice.drained && cave.sluice.lakeCells.has(key)) ? CAVE_MAP_COLORS.water
              : cave.mainPassage.has(key) ? CAVE_MAP_COLORS.stair
              : cave.built.has(key) ? CAVE_MAP_COLORS.crypt
              : tile.z - tile.base >= CAVE_STEP ? CAVE_MAP_COLORS.ledge
              : tile.z - tile.base <= -CAVE_STEP ? CAVE_MAP_COLORS.pit : CAVE_MAP_COLORS.floor;
            if (!seen) alpha = 0.3;
          }
        }
        const x = sx(column * CAVE_TILE);
        if (color === runColor && alpha === runAlpha) {
          runEnd = x + cell;
          continue;
        }
        flush();
        if (color) {
          runColor = color;
          runAlpha = alpha;
          runStart = x;
          runEnd = x + cell;
        }
      }
      flush();
    }
    // Figure-8 skybridges: gold overpass highlight over the lower chamber so crossings read clearly on the map.
    for (const sb of cave.skybridges) {
      const heroOnBridge = s.hero.z >= sb.bridgeZ - CAVE_STEP * 2;
      for (const key of sb.tiles) {
        const deck = decks.get(key);
        if (!deck) continue;
        const seen = s.caveSeen.has(key);
        if (!seen && !glimpsed.has(key)) continue;
        const color = seen && heroOnBridge ? "#ffd36b" : "#f5b963";
        const alpha = !seen ? 0.3 : heroOnBridge ? 0.9 : 0.48;
        f.rect(sx(deck.x), sy(deck.y + CAVE_TILE), cell, cell, color, alpha);
      }
    }
    // Closed gates (horizontal "ew" or vertical "ns").
    for (const gate of cave.gates) {
      if (s.isCaveGateOpen(gate)) continue;
      if (gate.axis === "ew") {
        f.rect(sx(gate.x - gate.halfSpan), sy(gate.y + CAVE_TILE), Math.max(4, Math.round(gate.halfSpan * 2 * scale)), 2, "#ff5a6e");
      } else {
        f.rect(sx(gate.x), sy(gate.y + gate.halfSpan), 2, Math.max(4, Math.round(gate.halfSpan * 2 * scale)), "#ff5a6e");
      }
    }
    for (const bucket of cave.scenery.springs.values()) {
      for (const spring of bucket) {
        if (seenAt(spring.x, spring.y)) f.circle(sx(spring.x), sy(spring.y), 2, spring.used ? "#5f6b78" : "#8fffe0");
      }
    }
    for (const ward of cave.wards) {
      if (!ward || !seenAt(ward.x, ward.y)) continue;
      const wx = sx(ward.x), wy = sy(ward.y);
      const color = ward.lit ? "#8fffe0" : "#fff2a0";
      f.px(wx, wy - 2, color);
      f.rect(wx - 1, wy - 1, 3, 1, color);
      f.rect(wx - 2, wy, 5, 1, color);
      f.rect(wx - 1, wy + 1, 3, 1, color);
      f.px(wx, wy + 2, color);
    }
    if (seenAt(cave.sluice.x, cave.sluice.y)) {
      f.strokeRect(sx(cave.sluice.x) - 2, sy(cave.sluice.y) - 2, 5, 5, cave.sluice.drained ? "#5f6b78" : "#3fa9ff");
    }
    if (seenAt(cave.chest.x, cave.chest.y)) f.rect(sx(cave.chest.x) - 2, sy(cave.chest.y) - 2, 5, 4, "#ffcf5a");
    const below = s.helheimAltarSpot;
    if (below && seenAt(below.x, below.y)) f.text("HELHEIM", sx(below.x) + 5, sy(below.y) - 2, "#c9b8ff");
    const gear = s.caveGearZone;
    if (gear && seenAt(gear.x, gear.y)) {
      const gx = sx(gear.x), gy = sy(gear.y);
      f.strokeRect(gx - 3, gy - 3, 7, 7, "#ffbe62");
      f.text("GEAR", gx + 5, gy - 2, "#ffbe62");
    }
    // Traps: a plate once it has gone off, spikes once seen, and where the boulder came to rest.
    for (const trap of cave.traps) {
      const at = trap.kind === "boulder" && trap.state === "spent" ? trap.roll! : (trap.plate ?? trap.lane[0]);
      if (!(trap.sprung || trap.kind === "spikes") || !seenAt(at.x, at.y)) continue;
      const tx = sx(at.x + (trap.kind === "boulder" ? 0 : 6)), ty = sy(at.y + (trap.kind === "boulder" ? 0 : 6));
      for (const d of [-1, 0, 1]) {
        f.px(tx + d, ty + d, "#ff7a5a");
        f.px(tx + d, ty - d, "#ff7a5a");
      }
    }
    // Chamber names, once the hero has reached them: beside the west wall, clear of the stairs.
    for (let i = 0; i <= cave.index; i++) {
      const r = regions[i], label = `${i + 1} ${r.name.toUpperCase()}`;
      const x = Math.max(left + 2, sx(r.x - r.width) - 4 - label.length * PixelPainter.advance());
      f.text(label, x, sy(r.origin) - 3, i === cave.index ? "#c7e4ff" : "#8b98bc");
    }
    const hx = sx(s.hero.x), hy = sy(s.hero.y);
    const pulse = !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
    f.circle(hx, hy, 3 + pulse, "#ffffff");
    f.circle(hx, hy, 1.8, HERO_SPECS[s.heroClass].accent);
  });
  f.strokeRect(left - 1, top - 1, right - left + 2, bottom - top + 2, "#3a4660");

  // Depth gauge: one notch per chamber, south at the bottom, the hero's lit.
  const gx = right + 6, gh = bottom - top;
  for (let i = 0; i < regions.length; i++) {
    const y = Math.round(bottom - (i + 0.5) * gh / regions.length);
    const color = i === cave.index ? "#ffffff" : i < cave.index ? "#8b98bc" : "#2a3248";
    f.rect(gx, y - 1, 6, 3, color);
  }
  if (!embedded) f.text(`${regions[cave.index].level}`, gx - 2, top - 10, "#8b98bc");

  // Legend in the routes' own light colours, then how to work it.
  const legend: [string, string][] = [
    ["STAIRS", CAVE_MAP_COLORS.stair], ["TUNNEL", CAVE_MAP_COLORS.tunnel], ["HIGH ROAD", CAVE_MAP_COLORS.overpass],
    ...(cave.skybridges.length > 0 ? [["BRIDGE", "#ffd36b"] as [string, string]] : []),
    ...(cave.index >= CRYPT_FROM - 1 ? [["CRYPT", CAVE_MAP_COLORS.crypt] as [string, string]] : []),
  ];
  const gap = 8;
  const widths = legend.map(([label]) => label.length * PixelPainter.advance());
  let lx = Math.round((left + right) / 2 - (widths.reduce((a, b) => a + b, 0) + gap * (legend.length - 1)) / 2);
  legend.forEach(([label, color], i) => {
    f.text(label, lx, bottom + 6, color);
    lx += widths[i] + gap;
  });
  if ((s.t >> 5) & 1 || s.calm) {
    const mapHint = s.controllerMode === "remote"
      ? "BACK TO CLOSE · SWIPE TO SCROLL"
      : s.controllerConnected
        ? "B TO CLOSE · L-STICK TO SCROLL"
        : s.inputMode === "pointer" ? "M TO CLOSE · W/S OR DRAG TO SCROLL" : "DRAG TO SCROLL · TAP TO CLOSE";
    f.textC(mapHint, (left + right) / 2, bottom + 18, "#ffffff");
  }
}

/** Water tiles of a cave, cached for the map. */
export function caveMapWater(f: TrapsMapFrame, cave: NonNullable<LittleFireSim["cave"]>): Set<number> {
  if (f.caveMapCache?.cave !== cave) {
    f.caveMapCache = {
      cave, water: new Set(cave.world.water.map(cell => caveTileKey(cell.x, cell.y))), glimpsedKey: "", glimpsed: new Set(),
    };
  }
  return f.caveMapCache.water;
}

/** Every tile of the side routes the hero has glimpsed, rebuilt only when that list grows. */
export function caveMapGlimpsed(f: TrapsMapFrame, cave: NonNullable<LittleFireSim["cave"]>, routes: ReadonlySet<string>): Set<number> {
  caveMapWater(f, cave);
  const cache = f.caveMapCache!;
  const key = [...routes].join();
  if (cache.glimpsedKey !== key) {
    cache.glimpsedKey = key;
    cache.glimpsed = new Set();
    for (const route of routes) {
      const band = Number(route.slice(1));
      const tiles = route[0] === "t" ? cave.tunnels[band]?.tiles
        : route[0] === "s" ? cave.skybridges[band]?.tiles
        : cave.overpasses[band]?.tiles;
      for (const tile of tiles ?? []) cache.glimpsed.add(tile);
    }
  }
  return cache.glimpsed;
}
