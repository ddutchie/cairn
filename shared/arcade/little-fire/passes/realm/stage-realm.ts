/**
 * A realm that stands on tile ground, sky to HUD: the cave's baked rock,
 * supports, pots and traps under the realm's lantern light, dressed with the
 * realm's own kit (`kit.ts`).
 */
import { textWidth } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { LowPoly } from "../../../pixel/lowpoly";
import { makeCam3D, type Cam3D, type Mesh3D, type RigPointLight } from "../../../pixel/raster3d";
import { drawMovingRig } from "../../../pixel/rig";
import { INK } from "../../../pixel/painter";
import { mulberry32 } from "../../../pixel/terrain";
import { STAGE_SHOT } from "../../trip-camera";
import { drawVoxelFlame } from "../../../pixel/voxels";
import { CAVE_TILE, caveTileKey } from "../../cave";
import { drawCaveChest } from "../../cave-chest-visual";
import { CAVE_CHUNK, caveTerrain } from "../../cave-chunks";
import type { RoomRealm } from "../../systems/realm-rooms";
import { drawCaveRewards, FOG_BACK } from "../cave/cave";
import { drawCaveTraps } from "../cave/traps-map";
import type { FrameCtx } from "../frame";
import { drawFriendsBelow, drawHeroSkillWisps, evaluateHero, friendLanterns } from "../hero";
import { drawActionButton, drawBossBar, drawHudHealth, drawRealmSheetButton, screenRows } from "../hud/hud";
import { buildNoLod, drawStageProps, drawStageTerrain, rgbHex } from "../stage";
import { drawStageFoes } from "../stage-foes";
import { drawUsables, drawUsePointer, type Usable } from "../usable";
import { poolTile, type RealmKit } from "./kit";
import {
  budgetRealmLights, gearLight, REALM_LIGHTS, drawBoundEmberHud, drawRealmFx, drawRealmOverlay, drawWarmMotes, lanternFlicker,
} from "./shared";
import { BIFROST_KIT } from "./bifrost";
import { getRatatoskrMesh } from "./dream-camp";
import { drawHelBargain, HELHEIM_KIT } from "./helheim";
import { JOTUNHEIM_KIT } from "./jotunheim";
import { MUSPELHEIM_KIT } from "./muspelheim";
import { NIFLHEIM_KIT } from "./niflheim";
import { SVARTALFHEIM_KIT } from "./svartalfheim";

export const REALM_KITS: Partial<Record<string, RealmKit>> = {
  svartalfheim: SVARTALFHEIM_KIT as unknown as RealmKit,
  muspelheim: MUSPELHEIM_KIT as unknown as RealmKit,
  jotunheim: JOTUNHEIM_KIT as unknown as RealmKit,
  niflheim: NIFLHEIM_KIT as unknown as RealmKit,
  helheim: HELHEIM_KIT as unknown as RealmKit,
  bifrost: BIFROST_KIT as unknown as RealmKit,
};

interface Dressing { x: number; y: number; z: number; mesh: Mesh3D; yaw: number }
const dressings = new WeakMap<RoomRealm, Dressing[]>();

/** What stands along the walls: worked out once from the plan, clear of anything that has a job there. */
function dressingOf(rooms: RoomRealm, kit: RealmKit): Dressing[] {
  let out = dressings.get(rooms);
  if (out) return out;
  out = [];
  const { floor } = rooms.stage.world;
  const near = (x: number, y: number) => rooms.gates.some(g => Math.abs(g.x - x) < g.half + 20 && Math.abs(g.y - y) < 20);
  for (const cell of floor.values()) {
    const x = cell.x + 6, y = cell.y + 6, column = Math.round(cell.x / CAVE_TILE), row = Math.round(cell.y / CAVE_TILE);
    if (near(x, y)) continue;
    const room = rooms.roomAt(y);
    const open = (dx: number, dy: number) => floor.has(caveTileKey(cell.x + dx * CAVE_TILE, cell.y + dy * CAVE_TILE));
    const roll = Math.abs(Math.imul(column * 73856093 ^ row * 19349663, 0x2c1b3c6d) >>> 8);
    if (!open(0, 1)) {
      const walls = kit.walls?.(room) ?? [];
      if (walls.length && ((column % 3) + 3) % 3 === 0) {
        out.push({ x, y: cell.y + CAVE_TILE - 1, z: cell.z, mesh: walls[(roll >> 3) % walls.length], yaw: 0 });
        continue;
      }
    }
    const side = !open(-1, 0) ? -1 : !open(1, 0) ? 1 : 0;
    const litter = side && kit.litter?.(room);
    if (litter && litter.length && roll % 5 < 2) {
      out.push({ x: x + side * 3.5, y, z: cell.z, mesh: litter[(roll >> 5) % litter.length], yaw: (roll % 628) / 100 });
    }
  }
  dressings.set(rooms, out);
  return out;
}

/** The far floor under a realm, baked in one piece round the hero and again when they cross into the next 60 units. */
const seas = new WeakMap<RealmKit, Map<string, Mesh3D>>();
function seaMesh(kit: RealmKit, gx: number, gy: number): Mesh3D {
  let made = seas.get(kit);
  if (!made) seas.set(kit, made = new Map());
  const key = `${gx},${gy}`;
  let mesh = made.get(key);
  if (!mesh) {
    const lp = new LowPoly(mulberry32(1), true), [r, g, b] = kit.sea!.rgb;
    for (let i = -5; i < 5; i++) for (let j = -2; j < 6; j++) {
      const x = i * 60, y = j * 60, k = 0.94 + 0.06 * Math.sin((gx + x) * 0.05 + (gy + y) * 0.031);
      const style = { c: rgbHex(r * k, g * k, b * k), vary: 0 };
      lp.tri([x, y, 0], [x + 60, y, 0], [x + 60, y + 60, 0], style, [0, 0, -1]);
      lp.tri([x, y, 0], [x + 60, y + 60, 0], [x, y + 60, 0], style, [0, 0, -1]);
    }
    mesh = buildNoLod(lp);
    if (made.size > 24) made.clear();
    made.set(key, mesh);
  }
  return mesh;
}

interface PoolTile { x: number; y: number; z: number; rgb: readonly [number, number, number]; ice: boolean }
/** A chunk of water or ice: baked into one mesh once its tiles have held still for a moment. */
interface PoolChunk { x: number; y: number; stamp: number; still: number; mesh: Mesh3D | null; tiles: PoolTile[]; ice: boolean }
const POOL_CHUNK = CAVE_TILE * 6, POOL_SETTLE = 20;
const poolChunks = new WeakMap<RoomRealm, Map<string, PoolChunk>>();

function bakePool(chunk: PoolChunk): Mesh3D {
  const lp = new LowPoly(mulberry32(1), true), h = CAVE_TILE / 2;
  for (const { x, y, z, rgb: [r, g, b] } of chunk.tiles) {
    const px = x - chunk.x, py = y - chunk.y, style = { c: rgbHex(r, g, b), vary: 0, finish: chunk.ice ? "ice" as const : undefined };
    lp.tri([px - h, py - h, z], [px + h, py - h, z], [px + h, py + h, z], style, [0, 0, -1]);
    lp.tri([px - h, py - h, z], [px + h, py + h, z], [px - h, py + h, z], style, [0, 0, -1]);
  }
  return buildNoLod(lp);
}

function drawPools(f: FrameCtx, cam: Cam3D, rooms: RoomRealm, kit: RealmKit): void {
  const { fb, focus: hero, pull, sim: { animT, calm } } = f, t = calm ? 0 : animT;
  const lights = fb.lights;
  fb.setLights(null);
  if (kit.sea) {
    const { glow, z } = kit.sea;
    fb.glowPaint = glow;
    const gx = Math.floor(hero.x / 60) * 60, gy = Math.floor(hero.y / 60) * 60;
    fb.drawMesh(cam, seaMesh(kit, gx, gy), gx, gy, z, 0, 1, 1);
  }
  let chunks = poolChunks.get(rooms);
  if (!chunks) poolChunks.set(rooms, chunks = new Map());
  const seen = new Set<PoolChunk>();
  for (const char of kit.poolChars ?? "~=") for (const at of rooms.at(char)) {
    if (Math.abs(at.y - hero.y) > 230 * pull || Math.abs(at.x - hero.x) > 210 * pull) continue;
    const room = rooms.roomAt(at.y), pool = kit.pool(rooms, room, t, char, at);
    if (!pool) continue;
    const lift = pool.z ?? 3;
    if (pool.surface) {
      const ice = pool.surface === "ice", column = Math.floor(at.x / POOL_CHUNK), row = Math.floor(at.y / POOL_CHUNK);
      const key = `${column},${row},${ice ? 1 : 0}`;
      let chunk = chunks.get(key);
      if (!chunk) chunks.set(key, chunk = { x: (column + 0.5) * POOL_CHUNK, y: (row + 0.5) * POOL_CHUNK, stamp: 0, still: 0, mesh: null, tiles: [], ice });
      if (!seen.has(chunk)) { seen.add(chunk); chunk.tiles.length = 0; }
      chunk.tiles.push({ x: at.x, y: at.y, z: at.z + lift, rgb: pool.rgb, ice });
      continue;
    }
    const wave = 0.9 + 0.1 * Math.sin(at.x * 0.13 + at.y * 0.09 + t * 0.05) + 0.06 * Math.sin(at.x * 0.31 - t * 0.09);
    // Slow darker rafts drift across it, so it never reads as one flat sheet.
    const raft = Math.sin(at.x * 0.21 + t * 0.011) * Math.sin(at.y * 0.17 - t * 0.008 + at.x * 0.05) > 0.45 ? 0.74 : 1;
    const [r, g, b] = pool.rgb.map(c => Math.min(255, pool.still ? c : c * wave * raft));
    fb.glowPaint = pool.glow;
    const z = at.z + lift, x0 = at.x - 6, x1 = at.x + 6, y0 = at.y - 6, y1 = at.y + 6;
    fb.drawTri(cam, x0, y0, z, x1, y0, z, x1, y1, z, r, g, b, false);
    fb.drawTri(cam, x0, y0, z, x1, y1, z, x0, y1, z, r, g, b, false);
  }
  fb.glowPaint = 0;
  fb.setLights(lights);
  for (const chunk of seen) {
    let stamp = chunk.tiles.length;
    for (const { x, y, z, rgb: [r, g, b] } of chunk.tiles) stamp = Math.imul(stamp ^ (r * 4 | 0) ^ (g * 4 | 0) << 10 ^ (b * 4 | 0) << 20 ^ (z * 8 | 0) ^ x * 31 ^ y * 17, 16777619);
    if (stamp !== chunk.stamp) { chunk.stamp = stamp; chunk.still = 0; chunk.mesh = null; } else chunk.still++;
    if (!chunk.mesh && chunk.still >= POOL_SETTLE) chunk.mesh = bakePool(chunk);
    // Ice keeps a little light of its own, so the floor reads beyond the lantern.
    const emit = chunk.ice ? 0.24 : 0, spec = chunk.ice ? 0 : 1.15, shin = chunk.ice ? 0 : 14;
    if (chunk.mesh) fb.drawMesh(cam, chunk.mesh, chunk.x, chunk.y, 0, 0, 1, 1, emit, spec, shin);
    else for (const { x, y, z, rgb: [r, g, b] } of chunk.tiles) {
      const peak = Math.max(r, g, b, 1);
      const hue = Math.round((r / peak) * 15) << 8 | Math.round((g / peak) * 15) << 4 | Math.round((b / peak) * 15);
      fb.drawMesh(cam, poolTile(hue, chunk.ice), x, y, z, 0, 1, peak / 255, emit, spec, shin);
    }
  }
}

const isNear = ({ focus, pull }: FrameCtx, x: number, y: number, pad = 0) =>
  Math.abs(x - focus.x) < 200 * pull + pad && y > focus.y - 130 * pull - pad && y < focus.y + 215 * pull + pad;

/** The hero's close-up while their sheet shows it, otherwise the realm's own camera. */
export function aimRealm(f: FrameCtx): Cam3D {
  const s = f.sim, { fb, focus: { x, y, z }, pull, camW } = f, { eyeY, eyeZ, lookY } = STAGE_SHOT;
  const gear = s.showSheet && s.sheetLayout().portrait ? f.gearShot() : null;
  return gear ? makeCam3D(gear.eye, gear.target, fb.w, fb.h, 50, 5, 380)
    : makeCam3D({ x, y: y + eyeY * pull, z: z + eyeZ * pull }, { x, y: y + lookY * pull, z }, camW, fb.h, 50, 8, fogEnd(f));
}
const fogEnd = ({ sim, pull }: FrameCtx) => (REALM_KITS[sim.realm!.kind]?.fogEnd ?? 440) + FOG_BACK * (pull - 1);

export function drawStageRealm(f: FrameCtx): void {
  // `focus`: what the camera follows, which everything near it is drawn around.
  const s = f.sim, { fb, focus, pull } = f, hero = s.hero;
  const realm = s.realm!, stage = realm.stage!, rooms = realm.rooms, kit = REALM_KITS[realm.kind];
  const prof = fb.prof;
  prof?.begin("setup");
  const gear = s.showSheet && s.sheetLayout().portrait, cam = aimRealm(f);
  f.cam = f.lastCam = cam;
  f.stepFlashes();
  f.stepCaveBlows();
  fb.gpuGrassCount = 0;
  fb.heatHaze = null;
  fb.waterScale = 2.2;
  const [fr, fg, fbl] = kit?.fog ?? stage.style.floor.map(c => c >> 2);
  fb.fogR = fr; fb.fogG = fg; fb.fogB = fbl;
  fb.fogStart = 235 + FOG_BACK * (pull - 1); fb.fogEnd = fogEnd(f);
  fb.skyClouds = fb.skyRainbow = fb.skyAurora = 0;
  f.configurePost(fb.fogR, fb.fogG, fb.fogB);
  fb.clearSky(fr >> 1, fg >> 1, fbl >> 1, fb.fogR, fb.fogG, fb.fogB, 0.35);

  const emberK = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);
  const sin = Math.sin(hero.yaw), cos = Math.cos(hero.yaw);
  const lantern = { x: hero.x + sin * 1.5 + cos * 5.6, y: hero.y + cos * 1.5 - sin * 5.6, z: hero.z + 8.8 };
  const heroLight: RigPointLight = {
    x: lantern.x + cos * 3.5, y: lantern.y - sin * 3.5, z: lantern.z + 2.2,
    r: 1, g: 0.7 + 0.1 * emberK, b: 0.42, intensity: (0.8 + 0.6 * emberK) * lanternFlicker(s.animT, s.calm),
    range: Math.max(40, s.realmSystem.light), shadow: 1, shadowHole: 3,
  };
  const inView = (x: number, y: number, pad = 0) => isNear(f, x, y, pad);
  // Every mark's look, once: its light joins the budget and its mesh is drawn below.
  const props: { at: { x: number; y: number; z: number }; char: string; look: NonNullable<ReturnType<RealmKit["prop"]>> }[] = [];
  const extras: RigPointLight[] = [];
  if (rooms && kit) {
    for (const [char, marks] of rooms.marks) {
      marks.forEach((at, i) => {
        if (!inView(at.x, at.y, 60)) return;
        const look = kit.prop(rooms, char, at, i, s.animT);
        if (!look) return;
        props.push({ at, char, look });
        const l = look.light;
        if (l) extras.push({ x: at.x, y: at.y + (l.dy ?? 0), z: at.z + l.z, r: l.rgb[0], g: l.rgb[1], b: l.rgb[2], intensity: l.power, range: l.range });
      });
    }
    for (const c of rooms.cinders) if (inView(c.x, c.y)) extras.push({ x: c.x, y: c.y, z: c.z + 6, r: 1, g: 0.6, b: 0.25, intensity: 0.7, range: 34 });
    const keeper = kit.keeper && rooms.at("K")[0];
    if (keeper) {
      const [r, g, b] = kit.keeper!.light;
      extras.push({ x: keeper.x, y: keeper.y - 12, z: keeper.z + 24, r, g, b, intensity: 1.3, range: 150 });
    }
    extras.push(...kit.lights?.(rooms, s.animT) ?? []);
  }
  const usable = realmUsables(f);
  const points = budgetRealmLights(heroLight, extras, focus.y, fb.gpuOnly, friendLanterns(s, heroLight.intensity, heroLight.range));
  if (gear) points.push(gearLight(hero));
  f.flashes.appendTo(points, fb.gpuOnly ? REALM_LIGHTS.gpu + 1 : REALM_LIGHTS.cpu);
  const [ar, ag, ab] = kit?.ambient ?? [0.26, 0.27, 0.31], [gr, gg, gb] = kit?.ground ?? [0.14, 0.15, 0.18], [sr, sg, sb] = kit?.sun ?? [0.14, 0.14, 0.16];
  fb.setLights({
    ambientR: ar, ambientG: ag, ambientB: ab, groundR: gr, groundG: gg, groundB: gb,
    sunDirX: 0.3, sunDirY: 0.3, sunDirZ: 0.9, sunR: sr, sunG: sg, sunB: sb, points,
  });
  prof?.end("setup");

  prof?.begin("terrain");
  const aspect = Math.max(1, fb.w / Math.max(1, fb.h));
  const view = { x: focus.x, y: focus.y, halfX: Math.max(170, Math.ceil(175 * aspect) + CAVE_CHUNK) * pull, halfY: 210 * pull };
  const terrain = caveTerrain(stage, s.seed);
  const hiddenOverhead = drawStageTerrain(f, cam, stage, terrain, view);
  if (rooms && kit) drawPools(f, cam, rooms, kit);
  prof?.end("terrain");
  prof?.begin("props");
  drawStageProps(f, cam, stage, terrain, view, hiddenOverhead);
  drawCaveTraps(f, cam, stage);
  if (rooms && kit) {
    for (const d of dressingOf(rooms, kit)) if (inView(d.x, d.y)) fb.drawMesh(cam, d.mesh, d.x, d.y, d.z, d.yaw, 1, 1);
    for (const { at, look } of props) {
      if (!inView(at.x, at.y, 30)) continue;
      fb.glowPaint = look.glow ?? 0;
      fb.drawMesh(cam, look.mesh, at.x + (look.dx ?? 0), at.y + (look.dy ?? 0), at.z + (look.dz ?? 0), look.yaw ?? 0, look.scale ?? 1, look.tint ?? 1);
      fb.glowPaint = 0;
      if (look.flame) {
        drawVoxelFlame(fb, cam, {
          x: at.x, y: at.y + (look.flame.dy ?? 0), baseZ: at.z + look.flame.z, size: look.flame.size, heat: 1, glowK: 1.1,
          daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false,
        });
      }
    }
    drawGates(f, cam, rooms, kit, inView);
    if (kit.keeper) {
      const at = rooms.at("K")[0];
      if (at && inView(at.x, at.y, 40)) {
        // They look at whoever comes, without turning their back on the hall, and breathe.
        const look = clamp(Math.atan2(hero.x - at.x, Math.max(1, at.y - hero.y)), -0.6, 0.6) * clamp((190 - Math.hypot(hero.x - at.x, hero.y - at.y)) / 60, 0, 1);
        fb.drawMesh(cam, kit.keeper.mesh, at.x, at.y, at.z, look, s.calm ? 1 : 1 + Math.sin(s.animT * 0.045) * 0.012, 1.15);
      }
    }
    drawUsables(f, cam, usable);
    kit.ground2?.(f, cam, rooms);
    // The vault's chest: open once its gear is claimed.
    const chest = rooms.at("C")[0];
    if (chest && inView(chest.x, chest.y)) drawCaveChest(fb, cam, chest.x, chest.y, s.gearClaimDay === s.day || s.caveGearOpen ? 1 : 0, chest.z);
    drawCinders(f, cam, rooms);
    const m = rooms.messenger;
    if (m.mood !== "gone" && inView(m.x, m.y)) {
      const hop = s.calm ? 0 : m.mood === "run" ? Math.abs(Math.sin(m.t * 0.32)) * 5 : m.mood === "talk" ? Math.abs(Math.sin(m.t * 0.16)) * 1.4 : 0;
      // Lit a little from within, so he shows beyond the lantern.
      fb.glowPaint = 60;
      fb.drawMesh(cam, getRatatoskrMesh(), m.x, m.y, m.z + hop, m.yaw + (s.calm ? 0 : Math.sin(s.animT * 0.16) * 0.08), 1.5, 1.15);
      fb.glowPaint = 0;
    }
  }
  prof?.end("props");

  prof?.begin("actors");
  // Foes a realm draws itself burst with its own sparks in `drawRealmFx`.
  // The sheet's close portrait leaves them out: one in reach would fill it.
  if (!gear) s.deaths.push(...drawStageFoes(f, cam, stage, rooms && kit?.foe && (e => kit.foe!(f, cam, rooms, e))));
  const look = evaluateHero(f);
  const hx = hero.x + look.lungeX, hy = hero.y + look.lungeY, hz = hero.z + look.zOff;
  drawMovingRig(hero, fb, cam, look.kit, look.pose, hx, hy, hz, -hero.yaw + Math.PI, 1.3, 1, look.pitch);
  drawHeroSkillWisps(f, cam, hx, hy, hz);
  if (realm.ember > 0) {
    drawVoxelFlame(fb, cam, {
      x: lantern.x, y: lantern.y, baseZ: lantern.z - 0.9, size: 0.14 + 0.16 * emberK, heat: 0.5 + 0.4 * emberK,
      glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: false, smoke: false,
    });
  }
  if (!gear) drawFriendsBelow(f, cam, realm.ember > 0);
  if (rooms?.warm) drawWarmMotes(fb, cam, hero.x, hero.y, hero.z, s.animT, s.calm, 255, 168, 72);
  if (rooms && kit) kit.extra?.(f, cam, rooms, extras);
  drawRealmFx(f, kit?.spark.color ?? "#ffa85c", kit?.spark.flash ?? [1, 0.62, 0.24]);
  prof?.end("actors");

  prof?.begin("post");
  if (!f.tryGpuPost()) { f.applyPost(); f.blitFB(fb); }
  prof?.end("post");
}

/** What this room holds to use, as drawn: a mark's own prop, or a side gate's frame. */
function realmUsables(f: FrameCtx): Usable[] {
  const s = f.sim, realm = s.realm!, { rooms } = realm, kit = REALM_KITS[realm.kind];
  const near = rooms?.useInReach, usable: Usable[] = [], canUse = !!near?.prompt().can;
  for (const use of rooms?.uses() ?? []) {
    if (rooms!.met || rooms!.roomAt(use.at.y) !== rooms!.here || !isNear(f, use.at.x, use.at.y)) continue;
    const { at } = use;
    let look: ReturnType<RealmKit["prop"]> = null;
    for (const [char, marks] of rooms!.marks) {
      const i = marks.indexOf(at);
      if (i >= 0) { look = kit?.prop(rooms!, char, at, i, s.animT) ?? null; break; }
    }
    const mesh = look?.mesh ?? kit?.sideGate?.frame;
    if (!mesh) continue;
    usable.push({ near: near?.at === at, can: canUse, spot: {
      mesh, x: at.x + (look?.dx ?? 0), y: at.y + (look?.dy ?? 0), z: at.z + (look?.dz ?? 0), yaw: look?.yaw ?? 0, scale: look?.scale ?? 1,
    } });
  }
  return usable;
}

/** What is written on the things in the realm. */
export function drawRealmLabels(f: FrameCtx): void {
  const s = f.sim, { cam } = f, { rooms } = s.realm!, prof = f.fb.prof;
  prof?.begin("world-overlay");
  const own = s.joined && s.couch!.side === 1;
  if (!own) drawRealmOverlay(f);
  drawUsePointer(f, cam, realmUsables(f));
  if (rooms && !own) {
    const m = rooms.messenger, lines = m.lines(rooms), at = lines.length ? f.toScreen2D(cam, m.x, m.y, m.z) : null;
    // Kept whole on a narrow screen, however near the edge he sits.
    const half = Math.max(0, ...lines.map(line => textWidth(line))) / 2 + 3;
    if (at) {
      const x = Math.round(clamp(at.x, half, f.W - half)), tall = lines.length * 8;
      // Under him when he sits nearer than the hero, so it never covers the hero.
      const under = m.y < s.hero.y - 6;
      const y = Math.round(under ? at.y + 9 : Math.max(hudFrame(s.hud, f.W, f.H).top.y + 50, at.y - tall - 32));
      f.rect(x - half, y - 3, half * 2, tall + 4, "#1c1420");
      f.rect(Math.round(clamp(at.x, 4, f.W - 4)) - 1, under ? y - 6 : y + tall + 1, 3, 3, "#1c1420");
      lines.forEach((line, i) => f.textC(line, x, y + i * 8, "#ffc08a"));
    }
  }
  prof?.end("world-overlay");
}

function drawGates(f: FrameCtx, cam: Cam3D, rooms: RoomRealm, kit: RealmKit, inView: (x: number, y: number, pad?: number) => boolean): void {
  const { fb } = f;
  for (const gate of rooms.gates) {
    if (!inView(gate.x, gate.y, 40)) continue;
    if (gate.char === "=") {
      if (!kit.bridge) continue;
      // It comes down from the rock over the pool, one row of tiles at a time.
      const rows = new Map<number, true>();
      for (const at of rooms.at("=")) if (rooms.roomAt(at.y) === gate.room) rows.set(at.y, true);
      const z = gate.z + 6 + (1 - gate.lift) * 46;
      if (gate.open) for (const y of rows.keys()) fb.drawMesh(cam, kit.bridge, gate.x, y, z, 0, 1, 1);
      continue;
    }
    const { frame, bars } = gate.char === "+" && kit.sideGate || kit.gate;
    if (gate.char === "+" && !kit.sideGate) continue;
    fb.drawMesh(cam, frame, gate.x, gate.y, gate.z, 0, 1, 1);
    if (gate.lift < 1) fb.drawMesh(cam, bars, gate.x, gate.y, gate.z + gate.lift * 32, 0, 1, 1);
  }
}

function drawCinders(f: FrameCtx, cam: Cam3D, rooms: RoomRealm): void {
  const { fb, sim: s } = f, was = fb.glowPaint;
  fb.glowPaint = 235;
  for (const c of rooms.cinders) {
    const bob = s.calm ? 0 : Math.sin(c.t * 0.12 + c.x) * 1.2, r = 1.7 + (s.calm ? 0 : Math.sin(c.t * 0.3) * 0.3), z = c.z + 5 + bob;
    fb.drawBox(cam, c.x - r, c.y - r, z - r, c.x + r, c.y + r, z + r, 255, 156, 58, false, 1);
    fb.drawBox(cam, c.x - r * 0.5, c.y - r * 0.5, z + r, c.x + r * 0.5, c.y + r * 0.5, z + r * 2, 255, 226, 140, false, 1);
  }
  fb.glowPaint = was;
}

export function drawRealmHud(f: FrameCtx): void {
  const s = f.sim, realm = s.realm!, rooms = realm.rooms, hud = hudFrame(s.hud, f.W, f.H), kit = REALM_KITS[realm.kind];
  const emberK = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);
  const { lx, rx, y: top } = hud.top;
  const accent = kit?.accent ?? "#ffb347";
  // A choice takes the player's screen, but not the rows two of them share.
  const choice = s.caveGearOpen ? drawCaveRewards : s.realmSystem.helBargainOpen ? drawHelBargain : null;
  if (choice && !s.joined) { choice(f); return; }
  const { own, all, farX, news } = screenRows(f, hud);
  if (own) {
    f.text(s.local.name, lx, top + 10, s.local.color);
    drawHudHealth(f, rx, top + 10);
  } else {
    f.rect(0, 0, all, top + 30, INK, 0.65);
    f.circle(lx + 3, top + 3, 3, accent);
    f.text(rooms ? rooms.rooms[rooms.here].name : realm.kind.toUpperCase(), lx + 9, top + 1, accent);
    drawHudHealth(f, rx, top + 10);
    drawBoundEmberHud(f, rx, top + 1);
    const status = rooms && kit?.status?.(rooms);
    const color = kit?.gauge?.color(emberK) ?? (emberK < 0.25 ? "#ff6b4a" : "#ffb347");
    const label = `${kit?.gauge?.label ?? "EMBER"} ${Math.ceil(realm.ember)}${rooms?.warm ? " · WARM" : ""}`;
    f.text(label, lx, top + 10, color);
    const bx = lx + textWidth(label) + 6, bw = Math.max(20, rx - 40 - bx);
    f.rect(bx, top + 11, bw, 4, "#241a18");
    f.rect(bx, top + 11, Math.round(bw * emberK), 4, color);
    let below = top + 34;
    if (rooms) {
      // One pip a room: won, here, still to come.
      const n = rooms.rooms.length, gap = 3, w = Math.floor((farX - lx - gap * (n - 1)) / n);
      for (let i = 0; i < n; i++) {
        f.rect(lx + i * (w + gap), top + 21, w, 2, rooms.won[i] ? "#ffd58c" : i === rooms.here ? accent : "#3a3036");
      }
      if (status) f.textC(status.text, news.cx, top + 25, status.color);
      if (drawBossBar(f, { ...hud, content: news }, below, rooms.boss?.caveBoss?.name.toUpperCase() ?? "")) below += 24;
    }
    if (s.bannerTimer > 0) {
      f.bannerBar(below, s.bannerText, s.bannerColor, 0.6, 38, news.cx, {
        elapsed: Math.max(0, s.bannerDuration - s.bannerTimer), calm: s.calm, lx: news.lx, rx: news.rx, across: all,
      });
    }
  }
  if (s.joined && (s.showSheet || s.showSettings)) return;
  if (choice) { choice(f); return; }
  const prompt = s.realmSystem.prompt;
  if (prompt && !s.showSheet && !s.showSettings) {
    const rect = s.feedButtonRect();
    if (rooms?.met) drawFarewell(f, rooms, accent, rect);
    if (prompt.hint) f.textC(prompt.hint, hud.content.cx, rect.y - 14, "#ffd58c");
    const key = s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "X" : s.inputMode === "pointer" ? "E" : null;
    f.bevelButton(rect, prompt.label, {
      shape: "chamfer", bg: prompt.can ? "#5a3218" : "#2a2020", accent: prompt.can ? accent : "#6b5848",
      fg: prompt.can ? "#fff0c8" : "#9b8878", keyBadge: prompt.can ? key : null, disabled: !prompt.can, depth: 3,
    });
  }
  else if (rooms?.met && !s.showSheet && !s.showSettings) drawFarewell(f, rooms, accent, s.feedButtonRect());
  if (!rooms?.met) {
    drawRealmSheetButton(f);
    if (s.controllerMode !== "remote") drawActionButton(f);
  }
}

/** What the realm's keeper says, over the button that ends the visit and clear of them both. */
function drawFarewell(f: FrameCtx, rooms: RoomRealm, accent: string, button: { x: number; y: number; w: number }): void {
  const { name, lines } = rooms.plan.farewell, tall = 12 + lines.length * 9;
  const half = Math.max(textWidth(name), ...lines.map(line => textWidth(line))) / 2 + 6;
  const cx = Math.max(half + 2, Math.round(button.x + button.w / 2)), y = button.y - 6 - tall;
  f.rect(cx - half, y - 3, half * 2, tall + 2, "#1c1420");
  f.textC(name, cx, y, accent);
  lines.forEach((line, i) => f.textC(line, cx, y + 11 + i * 9, "#fff0c8"));
}
