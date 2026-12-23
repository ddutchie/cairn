/**
 * The cavern's whole frame, mirroring the cave mode of the sim: camera, floor
 * and walls, scenery, foes and boss, hero, effects, then its HUD.
 */
import { drawEquipmentIcon, drawRelicIcon } from "../hud/gear-icons";
import { ADVANCE, textWidth } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import { PixelPainter } from "../../../pixel/painter";
import { clamp } from "../../../pixel/kinds";
import { assignShadows, budgetLights, edgeFade } from "../../../pixel/light-budget";
import { type Cam3D, makeCam3D, type Mesh3D, type RigPointLight } from "../../../pixel/raster3d";
import { LowPoly } from "../../../pixel/lowpoly";
import { drawMovingRig, drawRig, humanoidPose, posePart } from "../../../pixel/rig";
import { hash2, mulberry32, rgb } from "../../../pixel/terrain";
import { drawVoxelFlame } from "../../../pixel/voxels";
import { CAVE_TILE, caveTileKey, CRYPT_FROM } from "../../cave";
import { buildCaveBossRig } from "../../cave-boss-models";
import { drawCaveBoss, drawCaveImpact, drawCaveTelegraph } from "../../cave-boss-visual";
import { drawCaveChest } from "../../cave-chest-visual";
import { CAVE_CHUNK, buildSluiceWaterMesh, caveTerrain } from "../../cave-chunks";
import { drawCaveBurrow, drawCaveCascade, drawCaveGrowth } from "../../cave-habitats";
import { CAVE_STEP } from "../../cave-relief";
import { drawCaveRuin } from "../../cave-ruin-models";
import { CAVE_DRIP_LAND_TICK, caveDripCycle, nearbyCaveScenery } from "../../cave-scenery";
import { gearAffixLine, gearBase, isWeapon, legendaryPerk, RARITY_COLOR } from "../../equipment";
import { titanBrain } from "../../foes";
import { getForestMeshes } from "../../models";
import { MAX_RELICS, RELIC_BY_ID, relicColor, relicLine } from "../../relics";
import { FOES } from "../../foes";
import type { LittleFireSim } from "../../sim";
import { evaluateFoe, foeTint, shatterFoe } from "../foes";
import type { FrameCtx } from "../frame";
import { appendSkyBoltLights, drawSkyBolts, skyBoltFlash } from "../projectiles";
import { drawHearingDebug, drawSlamRings } from "../fx";
import { HEAL_FX_TICKS, drawHealGlow, drawHeroSkillWisps, drawKnockdownStars, evaluateHero } from "../hero";
import { drawActionButton, drawBossBar, drawHudHealth } from "../hud/hud";
import { drawDebugOverlays, recordDebugLights } from "../hud/debug";
import { drawEnemyHealthBars } from "../hud/overlays";
import { drawGameOver } from "../hud/panels";
import { CAVE_IMPACT_TICKS, LiveFoe } from "../shared";
import { drawCaveTraps } from "./traps-map";

/**
 * The chest reveal's staging, relative to the chest: where the hero stands
 * (`heroBack` south of it), the camera eye and its target, the rig yaw that
 * faces the camera, and the held cube's height and colour.
 */
const CHEST_STAGE = {
  heroBack: 20, eyeBack: 150, eyeUp: 74, lookBack: 26, lookUp: 6, faceCamera: 0, cubeUp: 27, cube: [83, 216, 248], cubeTop: [205, 252, 255],
} as const;
// Gear cards are taller, and the cache has room to stage the hero beside it.
const GEAR_CHEST_STAGE = { heroSide: 20, heroBack: 12, eyeBack: 105, eyeUp: 61, lookBack: 24, lookUp: 2 } as const;
/**
 * Cave light selection, in world units: the view centre sits `ahead` of the
 * hero; scenery lights are read within `scan` rows and kept while their pool
 * comes within `view` of that centre; every cut-off fades over `fade`.
 */
const CAVE_LIGHT = { ahead: 25, scan: 300, view: 150, fade: 40, gpuGlows: 11, cpuGlows: 4 } as const;
const sluiceWaterCache = new WeakMap<object, ReturnType<typeof buildSluiceWaterMesh>>();
function rgbHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Box-built cave props keep all faces at distance instead of dropping walls/necks in LowPoly's area LOD. */
function buildNoLod(lp: LowPoly): Mesh3D {
  const m = lp.build();
  m.lod = undefined;
  return m;
}

const potIntactMesh: Mesh3D = (() => {
  const lp = new LowPoly(mulberry32(701), true);
  lp.box(0, 0, 0, 7, 7, 2, { c: rgbHex(118, 72, 53), vary: 0 });
  lp.box(0, 0, 2, 11, 10, 4, { c: rgbHex(160, 102, 74), vary: 0 });
  lp.box(0, 0, 6, 12, 11, 2, { c: rgbHex(128, 70, 50), vary: 0 });
  lp.box(0, 0, 8, 10, 9, 2, { c: rgbHex(168, 108, 78), vary: 0 });
  lp.box(0, 0, 10, 5, 5, 2, { c: rgbHex(150, 95, 69), vary: 0 });
  lp.box(0, 0, 12, 7, 7, 1, { c: rgbHex(190, 128, 86), vary: 0 });
  return buildNoLod(lp);
})();

const potBrokenMesh: Mesh3D = (() => {
  const lp = new LowPoly(mulberry32(702), true);
  lp.box(0, 0, 0, 7, 7, 2.5, { c: rgbHex(116, 70, 52), vary: 0 });
  lp.box(-5.25, -0.5, 0, 3.5, 3, 1, { c: rgbHex(140, 88, 66), vary: 0 });
  lp.box(5.25, 2.5, 0, 3.5, 3, 1.5, { c: rgbHex(158, 100, 74), vary: 0 });
  lp.box(0.5, 5.25, 0, 3, 2.5, 0.8, { c: rgbHex(150, 95, 70), vary: 0 });
  lp.box(2.5, -5.75, 0, 3, 2.5, 1, { c: rgbHex(132, 82, 62), vary: 0 });
  return buildNoLod(lp);
})();

/** Pale bone-and-obsidian Helheim doorway altar in the deepest cavern chamber (Act IV). */
const helheimAltarMesh: Mesh3D = (() => {
  const lp = new LowPoly(mulberry32(705), true);
  const darkStone = { c: "#262430", top: "#383246", topAt: 0.6, vary: 0.06 };
  const bone = { c: "#9c94a8", top: "#c8c0d4", topAt: 0.6, vary: 0.06 };
  lp.box(0, 0, 0, 18, 12, 2.5, darkStone);
  for (const side of [-1, 1]) {
    lp.column(side * 6.5, 0, 2.5, 2.2, 1.5, 17, 6, bone);
  }
  lp.box(0, 0, 19, 17, 4.5, 3.2, darkStone);
  lp.blob(0, 0, 23, 3.5, 2.6, 2.2, bone, 0, 0.18);
  return buildNoLod(lp);
})();

const pillarMeshes = new Map<string, Mesh3D>();
function getPillarMesh(radius: number, wr: number, wg: number, wb: number): Mesh3D {
  const key = `${radius}|${wr}|${wg}|${wb}`;
  let mesh = pillarMeshes.get(key);
  if (!mesh) {
    const lp = new LowPoly(mulberry32(703), true);
    lp.box(0, 0, 0, radius * 2, radius * 2, 4, { c: rgbHex(wr + 7, wg + 7, wb + 7), vary: 0 });
    for (let z = 4; z < 28; z += 8) {
      const r = radius - 2 - Math.floor(z / 9);
      lp.box(0, 0, z, r * 2, r * 2, 8, { c: rgbHex(wr + z, wg + z, wb + z), vary: 0 });
    }
    mesh = buildNoLod(lp);
    if (pillarMeshes.size < 64) pillarMeshes.set(key, mesh);
  }
  return mesh;
}

const skylightSpireMeshes = new WeakMap<object, Mesh3D | null>();
function getSkylightSpireMesh(
  sky: NonNullable<LittleFireSim["cave"]>["skylights"][number],
  wr: number, wg: number, wb: number,
): Mesh3D | null {
  if (skylightSpireMeshes.has(sky)) return skylightSpireMeshes.get(sky)!;
  const lp = new LowPoly(mulberry32(704), true);
  let hasBoxes = false;
  const totalH = (sky.upperZ - sky.lowerZ) + 38;
  const tiers = 6;
  const stepH = totalH / tiers;
  for (const [idx, sp] of sky.spires.entries()) {
    if (sp.kind === "crystal") continue;
    hasBoxes = true;
    const lx = sp.x - sky.x, ly = sp.y - sky.y;
    for (let ti = 0; ti < tiers; ti++) {
      const z0 = ti * stepH;
      const h = stepH + 0.4;
      const frac = ti / (tiers - 1);
      const rad = sp.r * (1.15 - frac * 0.42 + (ti === 2 ? 0.16 : 0));
      const ox = Math.sin(ti * 1.7 + idx * 2.1) * 1.1;
      const oy = Math.cos(ti * 1.3 + idx * 1.7) * 1.1;
      const shade = Math.round(ti * 6);
      const col = sp.kind === "root"
        ? rgbHex(68 + shade, 56 + shade, 42 + shade)
        : rgbHex(wr + 10 + shade, wg + 10 + shade, wb + 10 + shade);
      lp.box(lx + ox, ly + oy, z0, rad * 2, rad * 2, h, { c: col, vary: 0 });
    }
    if (sp.kind !== "root") {
      lp.box(lx, ly, sky.upperZ - sky.lowerZ - 1, sp.r * 1.9, sp.r * 1.9, 3.5, { c: rgbHex(wr + 28, wg + 32, wb + 22), vary: 0 });
    }
  }
  const mesh = hasBoxes ? buildNoLod(lp) : null;
  skylightSpireMeshes.set(sky, mesh);
  return mesh;
}

function getSluiceWaterMesh(sluice: Parameters<typeof buildSluiceWaterMesh>[0]) {
  let cached = sluiceWaterCache.get(sluice);
  if (cached === undefined) {
    cached = buildSluiceWaterMesh(sluice);
    sluiceWaterCache.set(sluice, cached);
  }
  return cached;
}

/** Each cave route's light, shared by its wall lights and the cave map (see `CaveLamp`). */
const LAMP_FLAME = { amber: [255, 190, 96], violet: [214, 128, 255], blue: [168, 214, 255] } as const;
const LAMP_LIGHT = {
  amber: { r: 1, g: 0.62, b: 0.3, intensity: 0.95 },
  violet: { r: 0.72, g: 0.36, b: 1, intensity: 0.9 },
  blue: { r: 0.5, g: 0.78, b: 1, intensity: 0.95 },
} as const;

export type CaveFrame = Pick<FrameCtx,
  | "H" | "W" | "viewScale" | "aoAt" | "applyPost" | "band" | "bannerBar" | "bevelButton" | "bevelPanel" | "blitFB" | "cam"
  | "caveBossRigs" | "caveCamLevel" | "caveCamRoom" | "caveOverlook" | "caveEscape" | "caveEscapeAt" | "caveChunks" | "caveImpacts" | "caveMapCache"
  | "chestRevealTarget" | "chestRevealStart" | "circle" | "clearings" | "clip" | "configurePost" | "cozyBlend"
  | "cx" | "cy" | "debris" | "debrisTick" | "decals" | "detailFocus" | "drawCompass" | "fb" | "heroMove" | "lastWalk"
  | "fireflies" | "flashes" | "fog" | "gearShot" | "heightAt" | "heightFn" | "heroMove" | "lastCam" | "lastWakeSteps"
  | "lastWalk" | "line" | "liveFoes" | "pill" | "pitBaseZ" | "probeWeaponAcoustics" | "propR2" | "px" | "rect"
  | "rigs" | "sim" | "speechBubble" | "splatTick" | "stepCaveBlows" | "stepFlashes" | "strokeRect" | "sunExposure"
  | "text" | "textC" | "tickerText" | "hudImage" | "toScreen2D" | "tryGpuPost" | "weather" | "wxLights">;

function gearRevealSpot(cave: NonNullable<LittleFireSim["cave"]>, chest: { x: number; y: number }, z: number) {
  const { heroSide, heroBack } = GEAR_CHEST_STAGE;
  for (const back of [heroBack, 0, -heroBack]) {
    for (const side of [-heroSide, heroSide]) {
      const x = chest.x + side, y = chest.y - back, key = caveTileKey(x, y);
      const cell = cave.world.floor.get(key);
      if (cell && !cave.blocked.has(key) && Math.abs(cell.z - z) <= CAVE_STEP) return { x, y, z: cell.z };
    }
  }
  return null;
}

export function drawCave(f: CaveFrame): void {
  const s = f.sim, fb = f.fb, hero = s.hero;
  const room = s.caveRoom!;
  const cave = s.cave!;
  const { scenery, sluice } = cave;
  const prof = fb.prof;
  prof?.begin("setup");
  // Scale horizontal draw/cull reach with viewport aspect ratio so 16:9 desktop/TV never pops chunks at the edges.
  const aspect = Math.max(1, fb.w / Math.max(1, fb.h));
  // Over the Great Shaft the camera pulls up and back and leans out over the drop, so the floor below shows
  // from the rim; it eases back in as the hero ramps down (`caveOverlook`, 0 on the floor, 1 on the rim).
  const shaft = cave.shaft;
  const overShaft = !!shaft && Math.abs(hero.x - shaft.x) < shaft.halfWidth + 24 && Math.abs(hero.y - shaft.y) < shaft.halfDepth + 24;
  const overlookTarget = overShaft ? clamp((hero.z - shaft!.floor) / ((shaft!.top - shaft!.floor) * 0.5), 0, 1) : 0;
  if (f.caveCamRoom !== room || s.calm) f.caveOverlook = overlookTarget;
  else f.caveOverlook += (overlookTarget - f.caveOverlook) * 0.05;
  const overlook = f.caveOverlook;
  const viewHalfX = Math.max(170, Math.ceil(175 * aspect) + CAVE_CHUNK) + Math.round(70 * overlook);
  const viewHalfY = 210 + Math.round(120 * overlook);
  const sceneryRange = Math.max(240, viewHalfX + 24);
  const { drained, hidden, stamp, input: chunkInput } = caveTerrain(cave, s.seed);

  const cache = s.caveGearChest;
  const gearReveal = s.caveGearOpen && s.state === "play" ? cache : null;
  const reveal = gearReveal ?? (s.caveChestOpen && s.state === "play" ? cave.chest : null);
  if (f.chestRevealTarget !== reveal) {
    f.chestRevealTarget = reveal;
    f.chestRevealStart = s.animT;
  }
  const { x: chestX, y: chestY } = cave.chest;
  const elapsed = s.animT - f.chestRevealStart;
  const ease = (t: number) => {
    const progress = clamp(t, 0, 1);
    return progress * progress * (3 - 2 * progress);
  };
  const zoom = reveal ? (s.calm ? 1 : ease(elapsed / 26)) : 0;
  const opening = reveal ? (s.calm ? 1 : ease((elapsed - 6) / 22)) : 0;
  const blend = (from: number, to: number) => from + (to - from) * zoom;
  // The camera rides the floor level down the cavern, eased so a stair or a
  // ledge glides rather than jolts.
  // A shaft's ledge walls are based at its rim, so on the ramp the camera follows the hero's own height.
  const floorLevel = overShaft ? hero.z : s.caveBaseAt(hero.x, hero.y, hero.z);
  if (f.caveCamRoom !== room || s.calm) f.caveCamLevel = floorLevel;
  else f.caveCamLevel += (floorLevel - f.caveCamLevel) * 0.08;
  f.caveCamRoom = room;
  const level = f.caveCamLevel;
  const chestLevel = s.surfaceZ(chestX, chestY);
  const cacheLevel = cache ? s.surfaceZ(cache.x, cache.y, cache.z) : chestLevel;
  const stage = gearReveal ? GEAR_CHEST_STAGE : CHEST_STAGE;
  const revealX = reveal?.x ?? chestX, revealY = reveal?.y ?? chestY;
  const revealZ = gearReveal ? cacheLevel : chestLevel;
  const gearSpot = gearReveal ? gearRevealSpot(cave, gearReveal, revealZ) : null;
  const stageX = gearSpot?.x ?? revealX - (gearReveal ? GEAR_CHEST_STAGE.heroSide : 0);
  const stageY = gearSpot?.y ?? revealY - stage.heroBack;
  const stageZ = gearSpot?.z ?? revealZ;
  const stageCenterX = (stageX + revealX) / 2;
  // The exit reveal looks straight up the alcove from the hall. The cache
  // uses a closer shot to keep the hero and lid above the taller gear cards.
  // A kill shot leans toward where the foe fell and comes in closer (`SlowMotion.push`).
  // A cutaway (a boss revealed) looks over at it, then back.
  const shot = s.slow.focus, push = s.calm ? 0 : s.slow.push;
  const cut = s.cutaway, ck = s.cutawayBlend;
  const leanX = shot ? hero.x + (shot.x - hero.x) * 0.5 * push : hero.x;
  const leanY = shot ? hero.y + (shot.y - hero.y) * 0.5 * push : hero.y;
  const shaftX = shaft ? leanX + (shaft.x - leanX) * 0.35 * overlook : leanX;
  const shaftY = shaft ? leanY + (shaft.y - leanY) * 0.35 * overlook : leanY;
  // The guardian's escape: the camera slides over to follow it as it runs and burrows, and back once it is gone.
  const escape = s.guardianEscape;
  if (escape) Object.assign(f.caveEscapeAt, { x: escape.x, y: escape.y });
  if (s.calm) f.caveEscape = 0;
  else f.caveEscape += ((escape ? 1 : 0) - f.caveEscape) * (escape ? 0.07 : 0.1);
  const ek = f.caveEscape * f.caveEscape * (3 - 2 * f.caveEscape);
  const followX = shaftX + (f.caveEscapeAt.x - shaftX) * ek;
  const followY = shaftY + (f.caveEscapeAt.y - shaftY) * ek;
  const lookX = cut ? followX + (cut.x - followX) * ck : followX;
  const lookY = cut ? followY + (cut.y - followY) * ck : followY;
  const lookZ = shaft ? level - (level - shaft.floor) * 0.6 * overlook : level;
  // Center chunk, prop, and light culling on the camera focus (lookX, lookY) so boss cutaways never float over unloaded chunks!
  const inView = (x: number, y: number, pad = 16) =>
    Math.abs(x - lookX) <= viewHalfX + pad && Math.abs(y - lookY) <= viewHalfY + pad;
  const nearby = <T extends { x: number; y: number }>(buckets: ReadonlyMap<number, T[]>) =>
    nearbyCaveScenery(buckets, lookX, lookY, sceneryRange);
  const closer = 1 - 0.28 * push;
  const gear = s.showSheet && (s.sheetTab === "hero" || s.sheetTab === "equipment") ? f.gearShot() : null;
  const cam = gear ? makeCam3D(gear.eye, gear.target, fb.w, fb.h, 50, 5, 380) : makeCam3D(
    { x: blend(lookX, stageCenterX), y: blend(lookY - 105 * closer - 25 * overlook, revealY - stage.eyeBack),
      z: blend(level + 155 * closer + 40 * overlook, revealZ + stage.eyeUp) },
    { x: blend(lookX, stageCenterX), y: blend(lookY + 22, revealY - stage.lookBack), z: blend(lookZ, revealZ + stage.lookUp) },
    fb.w, fb.h, 50, 8, 440 + 160 * overlook,
  );
  f.lastCam = cam;
  f.stepFlashes();
  f.stepCaveBlows();
  fb.gpuGrassCount = 0;
  const { style } = cave;
  const [fr, fg, fbBlue] = style.floor;
  const [wr, wg, wb] = style.wall;
  const [tr, tg, tb] = style.trim;
  fb.fogR = (fr >> 2) + 2; fb.fogG = (fg >> 2) + 9; fb.fogB = (fbBlue >> 2) + 17;
  fb.fogStart = 235 + 140 * overlook; fb.fogEnd = 440 + 160 * overlook;
  // The cave camera is close: outdoor-sized ripples read as huge swells on its pools.
  fb.waterScale = 2.2;
  // Lights are chosen by how close their pool comes to the middle of the view,
  // a little ahead of the hero, and fade out before they lose a slot.
  const focusY = lookY + CAVE_LIGHT.ahead;
  const reach = (p: RigPointLight) => Math.hypot(p.x - lookX, p.y - focusY) - p.range;
  const lightItems = <T extends { x: number; y: number }>(buckets: ReadonlyMap<number, T[]>) =>
    [...nearbyCaveScenery(buckets, lookX, lookY, Math.max(CAVE_LIGHT.scan, viewHalfX + 60))];
  const glows: RigPointLight[] = [
    ...cave.skylights.filter(sky => Math.abs(sky.x - lookX) < viewHalfX + 90 && Math.abs(sky.y - lookY) < viewHalfY + 90)
      .flatMap(sky => sky.kind === "shaft" ? [
        { x: sky.x, y: sky.y, z: sky.lowerZ + 16, r: 1.0, g: 0.72, b: 0.45, intensity: 0.95, range: 120 },
        { x: sky.x, y: sky.y, z: sky.upperZ + 10, r: 1.0, g: 0.68, b: 0.36, intensity: 1.0, range: 110 },
      ] : [
        { x: sky.x, y: sky.y, z: sky.lowerZ + 22, r: 0.96, g: 0.95, b: 0.82, intensity: 1.75, range: 145 },
        { x: sky.x, y: sky.y, z: sky.upperZ + 10, r: 1.0, g: 0.68, b: 0.36, intensity: 1.15, range: 115 },
      ]),
    ...lightItems(scenery.springs).filter(spring => spring.kind !== "seep")
      .map(({ x, y, used }) => ({ x, y, z: s.surfaceZ(x, y) + 24, r: 0.35, g: 0.85, b: 0.75, intensity: used ? 0.75 : 1.55, range: 115 })),
    ...lightItems(scenery.growth).filter(item => item.kind === "fungi" && item.variant === 2)
      .map(({ x, y, z }) => ({ x, y, z: z + 9, r: 0.28, g: 0.82, b: 0.72, intensity: 0.7, range: 54 })),
    // Crystal clusters light their ledge or pit.
    ...lightItems(scenery.crystals).map(({ x, y, z }) => ({ x, y, z: z + 10, r: 0.42, g: 0.8, b: 1, intensity: 1.05, range: 78 })),
    ...lightItems(scenery.lamps).map(({ x, y, z, tint }) => ({ x, y, z, ...LAMP_LIGHT[tint ?? "amber"], range: 70 })),
    ...lightItems(scenery.decor).map(({ x, y }) => ({
      x, y, z: s.surfaceZ(x, y) + 22, r: tr / 255, g: tg / 255, b: tb / 255,
      intensity: 1.25, range: 105,
    })),
  ];
  // A boss always lights its chamber, swelling as a blow gathers.
  const bosses: RigPointLight[] = [];
  for (const e of s.enemies) {
    if (!e.caveBoss || e.hp <= 0) continue;
    const near = edgeFade(Math.abs(e.y - hero.y), 260, CAVE_LIGHT.fade);
    if (near <= 0) continue;
    const [br, bg, bb] = rgb(e.caveBoss.color);
    const gather = e.caveAttack ? 1 - e.caveAttack.remaining / e.caveAttack.duration : 0;
    const pulse = s.calm ? 0 : Math.sin(s.animT * 0.09) * 0.12;
    bosses.push({ x: e.x, y: e.y, z: e.z + 30, r: br / 255, g: bg / 255, b: bb / 255, intensity: (1.1 + pulse + gather * 1.1) * near, range: 150 + gather * 40 });
  }
  // A heal lights the floor round the hero green as it fades.
  const healAge = s.animT - s.healFxT;
  if (healAge >= 0 && healAge < HEAL_FX_TICKS) {
    bosses.push({ x: hero.x, y: hero.y, z: hero.z + 12, r: 0.45, g: 1, b: 0.55, intensity: 1.4 * (1 - healAge / HEAL_FX_TICKS), range: 70 });
  }
  // Besides the torch, shadow slots go to the nearest pools wide enough to throw
  // a readable shadow. Chosen from every candidate, before the light budget, so
  // that a light entering the budget can't take a shadow away at full strength.
  const fromHero = (p: RigPointLight) => Math.hypot(p.x - hero.x, p.y - hero.y) - p.range * 0.5;
  assignShadows([...glows, ...bosses], [...bosses, ...glows.filter(p => p.range >= 70)], fb.shadowSlots - 1, fromHero, CAVE_LIGHT.fade);
  // The software renderer pays for every light on every lit triangle, so it
  // keeps fewer than the GPU's sixteen slots (which also hold the torch, a boss,
  // the chest cube and two flashes).
  const slots = fb.gpuOnly ? CAVE_LIGHT.gpuGlows : CAVE_LIGHT.cpuGlows;
  const chosen = budgetLights(glows, slots, reach, CAVE_LIGHT.fade, CAVE_LIGHT.view);
  // The light shafts only follow the first four lights: the torch and three glows.
  const ranked = chosen.map(reach).sort((a, b) => a - b);
  for (const p of chosen) p.shaft = edgeFade(reach(p), ranked[3] ?? CAVE_LIGHT.view, CAVE_LIGHT.fade);
  chosen.sort((a, b) => reach(a) - reach(b));
  // Hip cave lantern: hung from the hero's belt on the free (right) hip, clear of
  // both the weapon hand and the hero's torso so shadows fall naturally away from it.
  const fwdX = Math.sin(hero.yaw), fwdY = Math.cos(hero.yaw);
  const rightX = Math.cos(hero.yaw), rightY = -Math.sin(hero.yaw);
  const lanternBob = s.calm ? 0 : Math.sin(hero.walkPhase * 2) * 0.45;
  const lanternSway = s.calm ? 0 : Math.sin(s.animT * 0.1) * 0.35;
  const heroDownK = hero.knockdownTimer > 0 ? Math.min(1, hero.knockdownTimer / 18) : 0;
  const lanternX = hero.x + fwdX * 1.5 + rightX * (5.6 + lanternSway);
  const lanternY = hero.y + fwdY * 1.5 + rightY * (5.6 + lanternSway);
  const lanternZ = hero.z + 8.8 + lanternBob - 5.2 * heroDownK;
  const torch: RigPointLight = {
    // The light sits a few units out from the lantern itself: far enough that the whole hero is
    // outside the shadow hole (so it casts one whole shadow), close enough that nobody notices.
    x: lanternX + rightX * 3.7,
    y: lanternY + rightY * 3.7,
    z: lanternZ + 2.2,
    // The hole only clears the lantern's own frame: the hero stays fully outside it (the
    // nearest point of the body is ~6 away), so the hero never casts a broken shadow.
    r: 1, g: 0.75, b: 0.49, intensity: 0.99, range: 118 + s.caveSightBonus * 12, shadow: 1, shadowHole: 3,
  };
  const points = [torch, ...chosen];
  if (gear) points.push({ x: hero.x + 3, y: hero.y - 4, z: hero.z + 24,
    r: 0.48, g: 0.69, b: 1, intensity: 0.95, range: 48 });
  // The cube the hero holds up at the chest lights the alcove.
  if (reveal && opening > 0.05) {
    const [cr, cg, cb] = CHEST_STAGE.cube;
    points.push({ x: stageX, y: stageY, z: stageZ + CHEST_STAGE.cubeUp, r: cr / 255, g: cg / 255, b: cb / 255,
      intensity: 1.6 * opening, range: 90 });
  }
  points.push(...bosses);
  f.flashes.appendTo(points, fb.gpuOnly ? 16 : 8);
  appendSkyBoltLights(s, points, fb.gpuOnly ? 16 : 8);
  recordDebugLights(points);
  const bfl = skyBoltFlash(s) * 0.28;
  fb.setLights({
    ambientR: 0.20 + bfl * 1.0, ambientG: 0.265 + bfl * 0.9, ambientB: 0.36 + bfl * 0.65,
    groundR: 0.13, groundG: 0.17, groundB: 0.235,
    sunDirX: 0.3, sunDirY: 0.3, sunDirZ: 0.9,
    sunR: 0.09, sunG: 0.10, sunB: 0.14,
    points,
  });
  f.configurePost(fb.fogR, fb.fogG, fb.fogB);
  // Set both fog layers from the chamber floor, including stacked overlooks.
  fb.mist = {
    r: fb.fogR, g: fb.fogG, b: fb.fogB, top: level - 1, depth: 7 + 80 * overlook,
    amount: 0.38 + 0.04 * overlook, near: 120, patch: 0.3, lightGain: 0.7,
    volTop: level - 1, volAmount: 0.32 + 0.08 * overlook,
    haze: 0.46, density: 1.22, shafts: 1.12, glow: 1.6, clearings: f.clearings,
  };
  fb.clearSky(fr >> 3, fg >> 3, fbBlue >> 3, fb.fogR, fb.fogG, fb.fogB, 0.35);
  // Natural daylight beam pouring through the nearest visible ceiling skylight into a stacked chamber.
  // Set after clearSky, which resets gpuSpot, so native frame packing still receives it.
  const activeSky = cave.skylights.find(sky => sky.kind !== "shaft" && Math.abs(sky.x - lookX) < viewHalfX + 40 && Math.abs(sky.y - lookY) < viewHalfY + 40);
  if (activeSky) {
    fb.gpuSpot = {
      x: activeSky.x, y: activeSky.y - 8, z: activeSky.upperZ + 86,
      dx: 0, dy: 0.1, dz: -0.995,
      cosHalf: Math.cos(0.46),
      r: 0.98, g: 0.94, b: 0.78,
      range: 150,
    };
  }

  prof?.end("setup");
  prof?.begin("terrain");
  const tile = CAVE_TILE;
  const left = Math.floor((lookX - viewHalfX) / CAVE_CHUNK);
  const right = Math.floor((lookX + viewHalfX) / CAVE_CHUNK);
  const near = Math.floor((lookY - viewHalfY) / CAVE_CHUNK);
  const far = Math.floor((lookY + viewHalfY) / CAVE_CHUNK);
  // Under a bridge (or just past one, where the steep camera still looks
  // through it), the nearby decks are left out so the hero stays in view.
  let underDeck = false;
  for (let dy = -2; dy <= 0 && !underDeck; dy++) {
    for (let dx = -1; dx <= 1 && !underDeck; dx++) {
      const deck = room.decks.get(caveTileKey(hero.x + dx * tile, hero.y + dy * tile));
      underDeck = !!deck && deck.z > hero.z + CAVE_STEP;
    }
  }
  fb.overheadDeckCutaway = underDeck && !reveal;
  // Nearest chunks to the camera focus first (so boss cutaways load cleanly too).
  const focusColumn = Math.floor(lookX / CAVE_CHUNK), focusRow = Math.floor(lookY / CAVE_CHUNK);
  const order: [number, number, number][] = [];
  for (let row = near; row <= far; row++) {
    for (let column = left; column <= right; column++) {
      order.push([column, row, Math.max(Math.abs(column - focusColumn), Math.abs(row - focusRow))]);
    }
  }
  order.sort((a, b) => a[2] - b[2]);
  f.caveChunks.beginFrame();
  for (const [column, row, ring] of order) {
    {
      const chunk = f.caveChunks.get(room, stamp, chunkInput, column, row, ring <= 1);
      if (!chunk) continue;
      // Where Metal's ray-traced camera cutaway shader (`nativeCutEdge`) is running, leave overhead bridge decks
      // intact so it fades a window around the hero without popping chunks. On WebGL (`gpuOnly`), stipple-fade
      // nearby overhead decks like overworld trees; on CPU, omit them.
      const nearDeck = !fb.shaderCutaway && underDeck && Math.abs(chunk.x - hero.x) < 76 && Math.abs(chunk.y - hero.y) < 76;
      for (const { mesh, emit, spec, shin, deck } of chunk.layers) {
        if (deck && nearDeck && !fb.gpuOnly) continue;
        const fadeDeck = deck && nearDeck && fb.gpuOnly;
        if (fadeDeck) fb.stipple = true;
        fb.drawMesh(cam, mesh, chunk.x, chunk.y, 0, 0, 1, 1, emit, spec, shin);
        if (fadeDeck) fb.stipple = false;
      }
    }
  }
  prof?.end("terrain");
  prof?.begin("props");
  // Cave props reuse the 6 props-* profiler slots (unused underground):
  // trees=skylights, scatter=water/springs, decor=decor/lamps/crystals,
  // rocks=pillars/pots/ruins/secrets/wards, grass=sluice/gates/drops/traps/chests, drops=ambience.
  prof?.begin("props-trees");
  // Natural double-volume chasm & viaduct architecture: organic rock/root/crystal columns,
  // suspended iron braziers, ceiling root clusters, and long swaying hanging vines.
  for (const sky of cave.skylights) {
    if (!inView(sky.x, sky.y, 70)) continue;
    const t = s.calm ? 0 : s.animT;
    const rimZ = sky.upperZ + 44;

    // 1. Organic double-volume spires rising naturally from the sunken floor past the upper bridges
    const spireMesh = getSkylightSpireMesh(sky, wr, wg, wb);
    if (spireMesh) fb.drawMesh(cam, spireMesh, sky.x, sky.y, sky.lowerZ, 0, 1, 1);
    for (const [idx, sp] of sky.spires.entries()) {
      const { x: cx, y: cy, kind } = sp;
      if (kind === "crystal") {
        fb.drawMesh(cam, getForestMeshes().crystalCluster, cx, cy, sky.lowerZ, idx * 1.4 + 0.5, 1.18, 2.75, 0.55);
      } else if (kind === "root") {
        drawCaveGrowth(fb, cam, "roots", cx, cy, sky.upperZ + 10, idx % 3, 0.9, idx * 1.1);
      }
    }

    // 2. Suspended wrought-iron brazier hanging from the ceiling opening into the double-height void
    if (sky.kind === "chasm" || sky.kind === "shaft") {
      const swayX = Math.sin(t * 0.018 + sky.x * 0.01) * 1.4;
      const swayY = Math.cos(t * 0.014 + sky.y * 0.01) * 0.9;
      const chX = sky.x + swayX, chY = sky.y + swayY, chZ = sky.upperZ + 2;
      fb.drawRibbon(cam, sky.x, sky.y, sky.upperZ + 56, chX, chY, chZ + 4, 1.3, 48, 44, 46, 255);
      fb.drawBox(cam, chX - 5.0, chY - 5.0, chZ, chX + 5.0, chY + 5.0, chZ + 2.4, 52, 45, 44);
      fb.drawBox(cam, chX - 3.6, chY - 3.6, chZ - 1.6, chX + 3.6, chY + 3.6, chZ, 42, 36, 36);
      fb.glowPaint = 215;
      fb.drawBox(cam, chX - 3.0, chY - 3.0, chZ + 2.4, chX + 3.0, chY + 3.0, chZ + 3.4, 255, 152, 68);
      fb.glowPaint = 0;
      drawVoxelFlame(fb, cam, { x: chX, y: chY, baseZ: chZ + 3.0, size: 0.36, heat: 0.85, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: false, smoke: false });
    }

    // 3. Ceiling skylight vegetation: draped root clusters + subtle earthy hanging tendrils
    //    positioned along the northern rim of the skylight so they frame the depth without crossing the camera.
    for (let i = 0; i < 4; i++) {
      const a = 0.25 + (i / 3) * (Math.PI - 0.5); // northern arc only (sin(a) > 0)
      const rx = sky.x + Math.cos(a) * (sky.radius - 4);
      const ry = sky.y + Math.sin(a) * (sky.radius - 4);
      drawCaveGrowth(fb, cam, "roots", rx, ry, rimZ, i % 3, 1.05 + (i % 2) * 0.2, a);
    }
    for (let i = 0; i < 4; i++) {
      const a = 0.35 + (i / 3) * (Math.PI - 0.7);
      const rad = sky.radius - 6 - (i % 2) * 4;
      const vx = sky.x + Math.cos(a) * rad;
      const vy = sky.y + Math.sin(a) * rad;
      const vineSway = Math.sin(t * 0.022 + i * 1.4 + sky.x * 0.01) * 1.6;
      const topZ = sky.upperZ + 44;
      const tipZ = sky.lowerZ + 14 + (i % 2) * 8;
      const segs = 3;
      for (let sg = 0; sg < segs; sg++) {
        const f0 = sg / segs, f1 = (sg + 1) / segs;
        const z0 = topZ + (tipZ - topZ) * f0;
        const z1 = topZ + (tipZ - topZ) * f1;
        const ox0 = vineSway * f0 * f0, ox1 = vineSway * f1 * f1;
        fb.drawRibbon(cam, vx + ox0, vy, z0, vx + ox1, vy, z1, 0.65 - f0 * 0.2, 44, 62, 38, 210);
      }
    }
  }
  prof?.end("props-trees");
  prof?.begin("props-scatter");
  const hiddenOverhead = (z: number) => !fb.shaderCutaway && underDeck && z > hero.z + CAVE_STEP;
  for (const { x, y, phase } of nearby(scenery.minnows)) {
    if (drained(x, y)) continue;
    if (!inView(x, y, -10)) continue;
    const time = phase + (s.calm ? 0 : s.animT * 0.028);
    const px = x + 3 * Math.cos(time), py = y + 3 * Math.sin(time);
    const base = s.caveBaseAt(x, y);
    const level = s.surfaceZ(x, y) < base - 3 ? base - 4 : s.surfaceZ(x, y) + 0.2;
    fb.drawBox(cam, px - 1.5, py - 0.7, level + 0.1, px + 1.5, py + 0.7, level + 0.8, 93, 164, 141, false, 0.25);
  }
  for (const { x, y, z: fallZ, width } of nearby(scenery.falls)) {
    if (!inView(x, y, 0)) continue;
    drawCaveCascade(fb, cam, x, y, fallZ ?? s.surfaceZ(x, y), width, s.calm ? 0 : s.animT);
  }
  for (const { x, y, used, kind } of nearby(scenery.springs)) {
    if (!inView(x, y, 0)) continue;
    const z = s.surfaceZ(x, y);
    if (kind === "fountain") {
      drawCaveRuin(fb, cam, { x, y, kind }, z, s.calm ? 0 : s.animT, false);
    } else if (kind === "seep") {
      fb.drawBox(cam, x - 9, y - 8, z, x + 9, y + 8, z + 2, wr, wg, wb);
      fb.drawBox(cam, x - 6, y - 5, z + 2, x + 6, y + 5, z + 3, 53, 126, 116, false, used ? 0 : 0.65);
    }
    if (!used) {
      const sway = s.calm ? 0 : Math.sin(s.animT * 0.06) * 3;
      for (const side of [-1, 1]) {
        fb.drawBox(cam, x + side * 9 + sway, y - 2, z + 9, x + side * 9 + sway + 1.5, y, z + 11, 132, 235, 163, false, 1);
      }
    }
  }
  prof?.end("props-scatter");
  prof?.begin("props-decor");
  for (const { x, y, z: propZ } of nearby(scenery.decor)) {
    if (!inView(x, y, 20)) continue;
    const baseZ = propZ ?? s.surfaceZ(x, y);
    if (hiddenOverhead(baseZ)) continue;
    const box = (dx: number, dy: number, z: number, width: number, depth: number, height: number,
      r: number, g: number, b: number) => {
      fb.drawBox(cam, x + dx, y + dy, baseZ + z, x + dx + width, y + dy + depth, baseZ + z + height, r, g, b);
    };
    if (style.prop === "ice") {
      fb.drawMesh(cam, getForestMeshes().crystalCluster, x, y, baseZ, 0.4, 0.82, 1.3);
      box(-8, -6, 0, 16, 13, 1, 80, 139, 173);
    } else if (style.prop === "brazier") {
      box(-4, -4, 0, 8, 8, 10, wr, wg, wb);
      box(-6, -6, 10, 12, 12, 4, 116, 76, 53);
      const flicker = s.calm ? 0 : ((s.t + Math.round(x)) >> 3) & 1;
      fb.glowPaint = 235;
      box(-3, -3, 14, 6, 6, 5 + flicker * 3, tr, tg, tb);
      box(-1, -2, 16, 3, 3, 5, 255, 217, 127);
      fb.glowPaint = 0;
    } else if (style.prop === "roots") {
      box(-7, -6, 0, 14, 12, 2, 69, 105, 57);
      box(-4, -3, 2, 8, 5, 9, 91, 70, 50);
      box(-6, -4, 10, 12, 7, 4, tr, tg, tb);
      box(4, 3, 1, 5, 5, 5, 122, 159, 82);
    } else {
      box(-8, -6, 0, 16, 12, 3, wr, wg, wb);
      box(-5, -4, 3, 10, 8, 13, wr + 24, wg + 24, wb + 24);
      box(-2, -5, 8, 4, 1, 5, tr, tg, tb);
      box(-7, -5, 16, 14, 10, 3, wr, wg, wb);
    }
  }
  // Stair lanterns: an iron bracket on the wall and a flame.
  // Wall lights: a lantern on an iron bracket, or in the side tunnels a
  // glow-cap (a pale stalk and a domed violet cap).
  for (const { x, y, z, tint } of nearby(scenery.lamps)) {
    if (!inView(x, y, 10) || hiddenOverhead(z - 12)) continue;
    const [fr, fg, fbl] = LAMP_FLAME[tint ?? "amber"];
    const flicker = s.calm ? 0 : ((s.t + Math.round(y)) >> 3) & 1;
    if (tint === "violet") {
      fb.drawBox(cam, x - 0.6, y - 0.6, z - 5, x + 0.6, y + 0.6, z - 1, 170, 150, 190);
      fb.glowPaint = 200;
      fb.drawBox(cam, x - 1.8, y - 1.8, z - 1, x + 1.8, y + 1.8, z + 0.5 + flicker * 0.5, fr, fg, fbl, false, 1);
      fb.glowPaint = 0;
      continue;
    }
    fb.drawBox(cam, x - 1.5, y - 1.5, z - 4, x + 1.5, y + 1.5, z - 1, 58, 48, 44);
    if (tint === "blue") {
      fb.glowPaint = 230;
      fb.drawBox(cam, x - 1, y - 1, z - 1, x + 1, y + 1, z + 1.5 + flicker, fr, fg, fbl, false, 1);
      fb.glowPaint = 0;
      continue;
    }
    // An amber lantern burns with the same voxel fire as the campfire, small.
    drawVoxelFlame(fb, cam, { x, y, baseZ: z - 1.4, size: 0.26, heat: 0.7, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: false, smoke: false });
  }
  for (const { x, y, z, scale, yaw } of nearby(scenery.crystals)) {
    if (!inView(x, y, 10) || hiddenOverhead(z)) continue;
    fb.drawMesh(cam, getForestMeshes().crystalCluster, x, y, z, yaw, scale, 1.3, 0.55);
  }
  prof?.end("props-decor");
  prof?.begin("props-rocks");
  // Cracked stone supports break up the sight lines across each chamber.
  for (const pillar of nearby(scenery.pillars)) {
    const { x, y, radius, z: pillarZ } = pillar;
    if (!inView(x, y, 20)) continue;
    const base = pillarZ ?? s.surfaceZ(x, y);
    if (hiddenOverhead(base)) continue;
    fb.drawMesh(cam, getPillarMesh(radius, wr, wg, wb), x, y, base, 0, 1, 1);
  }
  for (const pot of nearby(scenery.pots)) {
    const { x, y, z: potFixedZ } = pot;
    if (hidden(x, y)) continue;
    if (!inView(x, y, 20)) continue;
    const potZ = potFixedZ ?? s.surfaceZ(x, y);
    if (hiddenOverhead(potZ)) continue;
    fb.drawMesh(cam, pot.broken ? potBrokenMesh : potIntactMesh, x, y, potZ, 0, 1, 1);
  }
  for (const ruin of nearby(scenery.ruins)) {
    if (!inView(ruin.x, ruin.y, 10)) continue;
    drawCaveRuin(fb, cam, ruin, s.surfaceZ(ruin.x, ruin.y), s.calm ? 0 : s.animT);
    if (ruin.edge && ruin.kind !== "arch" && hash2(ruin.x, ruin.y, s.seed) > 0.49) {
      const x = ruin.x - 8, y = ruin.y + 8;
      drawCaveGrowth(fb, cam, "reeds", x, y, s.surfaceZ(x, y) + 0.2, 1, 0.8);
    }
  }
  for (const wall of nearby(scenery.secrets)) {
    const { x, y, hits } = wall;
    if (!inView(x, y, 10)) continue;
    const z = s.surfaceZ(x, y);
    if (hits) {
      fb.drawBox(cam, x - 4, y - 12, z, x + 4, y + 12, z + 25, wr + 9, wg + 8, wb + 7);
      const approachX = x - wall.direction * 7;
      fb.drawBox(cam, approachX - 2, y - 8, z, approachX + 2, y - 4, z + 4, wr + 12, wg + 9, wb + 7);
      fb.drawBox(cam, approachX - 4, y + 4, z, approachX, y + 8, z + 3, wr + 16, wg + 12, wb + 9);
      for (const face of [-1, 1]) {
        const edgeX = x + face * 4.1;
        fb.drawRibbon(cam, edgeX, y - 4, z + 22, edgeX, y + 3, z + 16, 2.4, 18, 15, 16, 255);
        fb.drawRibbon(cam, edgeX, y + 3, z + 16, edgeX, y - 2, z + 9, 2.4, 18, 15, 16, 255);
        fb.drawRibbon(cam, edgeX, y - 2, z + 9, edgeX, y + 4, z + 3, 2, 18, 15, 16, 255);
        fb.drawRibbon(cam, edgeX, y + 3, z + 16, edgeX, y + 9, z + 12, 1.5, 18, 15, 16, 255);
      }
    } else {
      fb.drawBox(cam, x - 5, y - 10, z, x + 2, y - 4, z + 3, wr, wg, wb);
      fb.drawBox(cam, x - 3, y + 4, z, x + 4, y + 9, z + 2, wr, wg, wb);
    }
  }
  for (const ward of nearby(scenery.wards)) {
    if (!ward || Math.hypot(ward.x - hero.x, ward.y - hero.y) > 180) continue;
    const { x, y } = ward;
    const z = s.surfaceZ(x, y);
    fb.drawBox(cam, x - 9, y - 7, z, x + 9, y + 7, z + 3, wr, wg, wb);
    fb.drawBox(cam, x - 4, y - 3, z + 3, x + 4, y + 3, z + 22, 98, 143, 132);
    fb.drawBox(cam, x - 2, y - 3.5, z + 11, x + 2, y - 3, z + 19,
      151, 237, 204, false, ward.lit ? 0.9 : 0.35);
  }
  prof?.end("props-rocks");
  prof?.begin("props-grass");
  if (Math.hypot(sluice.x - hero.x, sluice.y - hero.y) < 220) {
    const { x, y } = sluice;
    const z = s.surfaceZ(x, y);
    const p = sluice.drained ? ease(sluice.drainProgress) : 0;
    const handleY = y - 6 + 12 * p;
    fb.drawBox(cam, x - 8, y - 6, z, x + 8, y + 6, z + 4, wr, wg, wb);
    fb.drawRibbon(cam, x, y, z + 3, x, handleY, z + 14, 2, 148, 107, 62, 255);
    fb.drawBox(cam, x - 4, handleY - 1.5, z + 13, x + 4, handleY + 1.5, z + 16, 223, 177, 97);
    if (sluice.drained) {
      for (const step of sluice.stairs) {
        fb.drawBox(cam, step.x, step.y, step.z - 0.25, step.x + tile, step.y + tile, step.z + 0.15, 92, 103, 100);
      }
      // Receding water surface using the cave water shader (`spec: 1.15, shin: 14`) sinking down through the lake & steps.
      if (sluice.drainProgress < 1) {
        const waterZ = sluice.level - 0.8 - 13.5 * p;
        const ripple = s.calm ? 0 : Math.sin(s.animT * 0.22) * 0.35;
        const water = getSluiceWaterMesh(sluice);
        if (water) fb.drawMesh(cam, water.mesh, water.ox, water.oy, waterZ + ripple, 0, 1, 1, 0, 1.15, 14);
      }
    }
  }
  // Draw far-side gate levers (gold-capped lever post) and one-way overlook drop ledges (parapet + glowing chevron rim).
  for (const gate of cave.gates) {
    if (!gate.lever || !inView(gate.lever.x, gate.lever.y, 20)) continue;
    const { x, y, z } = gate.lever;
    const pulled = !!gate.unbarred;
    const handleY = y - 5 + (pulled ? 10 : 0);
    fb.drawBox(cam, x - 6, y - 5, z, x + 6, y + 5, z + 3.5, wr, wg, wb);
    fb.drawRibbon(cam, x, y, z + 3, x, handleY, z + 13, 2, 148, 107, 62, 255);
    fb.drawBox(cam, x - 3.5, handleY - 1.5, z + 12, x + 3.5, handleY + 1.5, z + 15, pulled ? 140 : 245, pulled ? 210 : 195, pulled ? 170 : 95, false, pulled ? 0.2 : 0.65);
  }
  for (const drop of cave.drops) {
    if (!inView(drop.lipX, drop.lipY, 24)) continue;
    const pulse = s.calm ? 0.6 : 0.45 + 0.35 * Math.sin(s.animT * 0.12);
    const z = drop.lipZ;
    // Flanking parapet bollards + glowing cyan edge marker at the drop lip
    if (drop.dir === "N" || drop.dir === "S") {
      const edgeY = drop.lipY + (drop.dir === "N" ? 5 : -5);
      fb.drawBox(cam, drop.lipX - 18, edgeY - 2, z, drop.lipX - 12, edgeY + 2, z + 7, wr + 10, wg + 10, wb + 10);
      fb.drawBox(cam, drop.lipX + 12, edgeY - 2, z, drop.lipX + 18, edgeY + 2, z + 7, wr + 10, wg + 10, wb + 10);
      fb.glowPaint = Math.round(160 * pulse);
      fb.drawBox(cam, drop.lipX - 8, edgeY - 1.2, z + 0.2, drop.lipX + 8, edgeY + 1.2, z + 1.4, 120, 224, 255, true, pulse);
      fb.glowPaint = 0;
    } else {
      const edgeX = drop.lipX + (drop.dir === "E" ? 5 : -5);
      fb.drawBox(cam, edgeX - 2, drop.lipY - 18, z, edgeX + 2, drop.lipY - 12, z + 7, wr + 10, wg + 10, wb + 10);
      fb.drawBox(cam, edgeX - 2, drop.lipY + 12, z, edgeX + 2, drop.lipY + 18, z + 7, wr + 10, wg + 10, wb + 10);
      fb.glowPaint = Math.round(160 * pulse);
      fb.drawBox(cam, edgeX - 1.2, drop.lipY - 8, z + 0.2, edgeX + 1.2, drop.lipY + 8, z + 1.4, 120, 224, 255, true, pulse);
      fb.glowPaint = 0;
    }
  }
  drawCaveTraps(f, cam, cave);
  for (const gate of cave.gates) {
    if (!inView(gate.x, gate.y, 10)) continue;
    const unlocked = s.isCaveGateOpen(gate);
    const gap = gate.halfSpan;
    const g = gate.axis === "ew" ? s.surfaceZ(gate.x, gate.y - 3) : s.surfaceZ(gate.x - 3, gate.y);
    if (gate.axis === "ew") {
      if (gate.crypt) drawCryptDoorway(f, cam, gate.x, gate.y, g, gap, style);
      else {
        fb.drawBox(cam, gate.x - gap - 2, gate.y, g - 3, gate.x - gap, gate.y + 6, g + 28, wr, wg, wb);
        fb.drawBox(cam, gate.x + gap, gate.y, g - 3, gate.x + gap + 2, gate.y + 6, g + 28, wr, wg, wb);
        fb.drawBox(cam, gate.x - gap, gate.y, g + 24, gate.x + gap, gate.y + 6, g + 30, wr, wg, wb);
      }
      if (!unlocked) {
        fb.drawBox(cam, gate.x - gap, gate.y, g, gate.x + gap, gate.y + 4, g + 24, wr - 15, wg - 15, wb - 15);
        if (gate.openFromFar && !gate.unbarred) {
          fb.drawBox(cam, gate.x - gap + 2, gate.y - 0.8, g + 10, gate.x + gap - 2, gate.y + 4.8, g + 13.5, 165, 58, 66);
        } else if (gate.lock && !s.hasCaveKey(gate.lock)) {
          fb.glowPaint = 180;
          fb.drawBox(cam, gate.x - 4, gate.y - 1, g + 9, gate.x + 4, gate.y + 5, g + 17, 255, 211, 107, true, 0.8);
          fb.glowPaint = 0;
        }
      }
    } else {
      // East-West doorway ("ns" barrier line): stone jambs north & south, lintel overhead, and barrier slab when locked.
      fb.drawBox(cam, gate.x, gate.y - gap - 2, g - 3, gate.x + 6, gate.y - gap, g + 28, wr, wg, wb);
      fb.drawBox(cam, gate.x, gate.y + gap, g - 3, gate.x + 6, gate.y + gap + 2, g + 28, wr, wg, wb);
      fb.drawBox(cam, gate.x, gate.y - gap, g + 24, gate.x + 6, gate.y + gap, g + 30, wr, wg, wb);
      if (!unlocked) {
        fb.drawBox(cam, gate.x, gate.y - gap, g, gate.x + 4, gate.y + gap, g + 24, wr - 15, wg - 15, wb - 15);
        if (gate.openFromFar && !gate.unbarred) {
          fb.drawBox(cam, gate.x - 0.8, gate.y - gap + 2, g + 10, gate.x + 4.8, gate.y + gap - 2, g + 13.5, 165, 58, 66);
        } else if (gate.lock && !s.hasCaveKey(gate.lock)) {
          fb.glowPaint = 180;
          fb.drawBox(cam, gate.x - 1, gate.y - 4, g + 9, gate.x + 5, gate.y + 4, g + 17, 255, 211, 107, true, 0.8);
          fb.glowPaint = 0;
        }
      }
    }
  }
  const open = s.cavePathOpen;
  for (const [index, region] of cave.regions.entries()) {
    const final = index === cave.regions.length - 1;
    const crypt = index >= CRYPT_FROM;
    const mouthY = region.origin - cave.rooms[index].chamberDepth - 6;
    if (crypt && Math.abs(mouthY - hero.y) < 200 && Math.abs(region.x - hero.x) < 180) {
      drawCryptDoorway(f, cam, region.x, mouthY, s.surfaceZ(region.x, mouthY + 9), 24, style);
    }
    if (final) {
      const y = region.gateY;
      if (Math.abs(y - hero.y) <= 200 && Math.abs(region.x - hero.x) <= 180) {
        const g = s.surfaceZ(region.x, y - 3);
        const unlocked = index < cave.index || (index === cave.index && open);
        if (crypt && cave.built.has(caveTileKey(region.x, y - 3))) drawCryptDoorway(f, cam, region.x, y, g, 12, style);
        else {
          fb.drawBox(cam, region.x - 26, y, g - 3, region.x - 12, y + 6, g + 28, wr, wg, wb);
          fb.drawBox(cam, region.x + 12, y, g - 3, region.x + 26, y + 6, g + 28, wr, wg, wb);
          fb.drawBox(cam, region.x - 12, y, g + 24, region.x + 12, y + 6, g + 30, wr, wg, wb);
        }
        if (!unlocked) fb.drawBox(cam, region.x - 12, y, g, region.x + 12, y + 4, g + 24, wr - 15, wg - 15, wb - 15);
        if (unlocked) {
          const openingExit = reveal === cave.chest;
          drawCaveChest(fb, cam, chestX, chestY, openingExit ? opening : 0, chestLevel);
          if (!openingExit && !s.calm) drawChestGlints(f, cam, chestX, chestY, chestLevel);
        }
      }
    }
  }
  if (cache && Math.hypot(cache.x - hero.x, cache.y - hero.y) < 215) {
    const available = s.caveGearZone !== null;
    drawCaveChest(fb, cam, cache.x, cache.y, gearReveal ? opening : available ? 0 : 1, cacheLevel);
    if (!s.calm && available && !gearReveal) drawChestGlints(f, cam, cache.x, cache.y, cacheLevel);
  }
  const helAltar = s.helheimAltarSpot;
  if (helAltar && Math.hypot(helAltar.x - hero.x, helAltar.y - hero.y) < 240) {
    fb.drawMesh(cam, helheimAltarMesh, helAltar.x, helAltar.y, helAltar.z, 0, 1, 1.15);
    const g = fb.glowPaint;
    fb.glowPaint = 210;
    fb.drawBox(cam, helAltar.x - 4, helAltar.y - 1.2, helAltar.z + 3, helAltar.x + 4, helAltar.y + 1.2, helAltar.z + 18, 155, 138, 220, false, 1);
    fb.glowPaint = g;
  }
  prof?.end("props-grass");
  prof?.begin("props-drops");
  if (!s.calm) drawCaveAmbience(f, cam, cave, drained);
  prof?.end("props-drops");
  prof?.end("props");
  prof?.begin("actors");
  const onFloor = (x: number, y: number) => room.floor.has(caveTileKey(x, y));
  const ground = (x: number, y: number) => s.surfaceZ(x, y);
  for (const e of s.enemies) {
    if (e.caveAttack && e.hp > 0) {
      drawCaveTelegraph(fb, cam, e.caveAttack, e.accent, onFloor, ground);
    }
  }
  for (const impact of f.caveImpacts) {
    drawCaveImpact(fb, cam, impact.attack, impact.color, (s.animT - impact.start) / CAVE_IMPACT_TICKS, onFloor, ground);
  }
  const caveSeen = new Map<number, LiveFoe>();
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    const phase = s.animT * 0.2 + e.id;
    if (e.caveBoss) {
      let rig = f.caveBossRigs.get(e.accent);
      if (!rig) {
        rig = buildCaveBossRig(e.caveBoss);
        f.caveBossRigs.set(e.accent, rig);
      }
      const yaw = -e.yaw + Math.PI;
      const xf = drawCaveBoss(fb, cam, rig, e.caveBoss, e.x, e.y, e.z, yaw, phase, e.caveAttack, titanBrain(e)!.slamRecover, e.hitFlash,
        { ground, time: s.animT, enraged: titanBrain(e)!.enraged, calm: s.calm, dazed: (e.caveDazed ?? 0) > 0 });
      caveSeen.set(e.id, { kind: e.kind, cave: true, kit: rig, x: e.x, y: e.y, z: e.z, yaw, xf });
      continue;
    }
    if (e.nest) {
      const pulse = s.calm ? 0.5 : clamp(1 - e.nest.timer / 60, 0, 1);
      drawCaveBurrow(fb, cam, e.x, e.y, e.z, pulse, e.hitFlash);
      continue;
    }
    const rig = f.rigs.foeRig(e.kind, !!e.cave);
    // Sleepers hold still and sit darker until they stir.
    const asleep = (e.dormant ?? 0) > 0;
    const look = evaluateFoe(f, e, rig, { asleep });
    const yaw = -e.yaw + Math.PI;
    const drawZ = FOES[e.kind].climb ? Math.max(e.z, s.surfaceZ(e.x, e.y, e.z)) : e.z;
    const tint = foeTint(e, look.glow, Math.hypot(e.x - hero.x, e.y - hero.y), 1, true);
    const xf = drawMovingRig(e, fb, cam, rig.kit, look.pose, e.x, e.y, drawZ, yaw, tint, 1, look.pitch, 0, look.squash);
    caveSeen.set(e.id, { kind: e.kind, cave: !!e.cave, x: e.x, y: e.y, z: drawZ, yaw, xf });
  }
  // Cavern kills shatter too, in the crystal breed's colours.
  for (const d of s.deaths) {
    const was = f.liveFoes.get(d.id) ?? caveSeen.get(d.id);
    if (!was?.xf) continue;
    shatterFoe(f, was, d);
    const flash = FOES[d.kind].look.deathFlash ?? { dz: 10, rgb: [0.55, 0.8, 1.0] as const, power: 1.1, size: 20, radius: 105 };
    if (!s.calm) f.flashes.add(was.x, was.y, was.z + flash.dz, ...flash.rgb, flash.power, flash.size, flash.radius);
  }
  s.deaths.length = 0;
  f.liveFoes = caveSeen;
  {
    // On `fxT`, so pieces drift by fractions of a tick through slow motion instead of jumping.
    const { steps } = f.debrisTick.tick(s.fxT, s.worldVersion);
    for (let left = steps; left > 1e-6; left -= 1) f.debris.step((x, y) => s.surfaceZ(x, y), Math.min(1, left));
    f.debris.draw(fb, cam);
  }
  if (reveal) {
    drawChestPresent(f, cam, stageX, stageY, stageZ, opening);
  } else {
    const look = evaluateHero(f);
    drawMovingRig(hero, fb, cam, look.kit, look.pose, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff, -hero.yaw + Math.PI, 1.3, 1, look.pitch);
    drawHeroSkillWisps(f, cam, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff);
    drawHealGlow(f, cam);
    // Hip lantern hung from the belt on the hero's free (right) side: clip, base, cap, and voxel flame.
    const hipX = hero.x + fwdX * 1.2 + rightX * 4.2;
    const hipY = hero.y + fwdY * 1.2 + rightY * 4.2;
    const hipZ = hero.z + 10.6 - 6.0 * look.down;
    fb.drawRibbon(cam, hipX, hipY, hipZ, lanternX, lanternY, lanternZ + 2.0, 0.45, 68, 56, 50, 255);
    fb.drawBox(cam, lanternX - 1.1, lanternY - 1.1, lanternZ - 1.5, lanternX + 1.1, lanternY + 1.1, lanternZ - 0.8, 58, 48, 44);
    fb.drawBox(cam, lanternX - 1.2, lanternY - 1.2, lanternZ + 1.6, lanternX + 1.2, lanternY + 1.2, lanternZ + 2.3, 58, 48, 44);
    drawVoxelFlame(fb, cam, { x: lanternX, y: lanternY, baseZ: lanternZ - 0.9, size: 0.2, heat: 0.75, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: false, smoke: false });
  }
  for (const p of s.projectiles) {
    fb.drawRibbon(cam, p.x - p.vx * 2, p.y - p.vy * 2, p.z - p.vz * 2,
      p.x, p.y, p.z, 2, 130, 239, 223, 235);
  }
  drawSkyBolts(fb, cam, s);
  for (const p of s.particles) {
    const [r, g, b] = rgb(p.color);
    if (p.kind === "smoke") {
      // Dust: a stippled puff that swells as it thins out.
      const age = 1 - p.life / Math.max(1, p.maxLife);
      const hs = p.size * (0.6 + age * 0.9);
      fb.stipple = true;
      fb.drawBox(cam, p.x - hs, p.y - hs, p.z - hs * 0.6, p.x + hs, p.y + hs, p.z + hs * 0.6, r, g, b);
      fb.stipple = false;
      continue;
    }
    const size = Math.max(0.6, p.size * 0.45);
    fb.drawBox(cam, p.x - size, p.y - size, p.z - size, p.x + size, p.y + size, p.z + size, r, g, b);
  }
  drawSlamRings(f, cam);
  drawHearingDebug(f, cam);
  prof?.end("actors");
  f.probeWeaponAcoustics();
  prof?.begin("post");
  if (f.tryGpuPost()) {
    prof?.end("post");
  } else {
    f.applyPost();
    prof?.end("post");
    prof?.begin("blit");
    f.blitFB(fb);
    prof?.end("blit");
  }
  if (s.showSheet) return;
  prof?.begin("world-overlay");
  for (const p of s.pops) {
    const point = f.toScreen2D(cam, p.x, p.y, p.z);
    if (point) f.textC(p.text, point.x, point.y, p.color);
  }
  drawEnemyHealthBars(f, cam);
  drawKnockdownStars(f, cam);
  drawDebugOverlays(f, cam);
  prof?.end("world-overlay");
  prof?.begin("hud");
  const hud = hudFrame(s.hud, f.W, f.H);
  if (reveal) {
    drawCaveRewards(f);
    prof?.end("hud");
    return;
  }
  const { lx, rx, y: top } = hud.top;
  const accent = "#a8eaff";
  f.band(0, top + 24, 0.65);
  f.circle(lx + 3, top + 3, 3, accent);
  f.text(`${style.name.toUpperCase()} · ${cave.index + 1}/${cave.rooms.length}`, lx + 9, top + 1, accent);
  drawHudHealth(f, rx, top + 10);
  const ward = cave.wards[cave.index];
  const curRegion = cave.regions[cave.index];
  const chestAhead = open && cave.index === cave.regions.length - 1;
  const dirLabel = (tx: number, ty: number) => {
    const dx = tx - hero.x, dy = ty - hero.y;
    const ns = Math.abs(dy) > 30 ? (dy > 0 ? "N" : "S") : "";
    const ew = Math.abs(dx) > 30 ? (dx > 0 ? "E" : "W") : "";
    return ns + ew || (dx < 0 ? "W" : "E");
  };
  const nextEdge = cave.edges.find(e => e.from === cave.index && !e.shortcut);
  const nextDir = nextEdge ? ` (${nextEdge.dir})` : "";
  const lockedMainGate = cave.gates.find(g => g.regionIndex === cave.index && g.lock && !g.openFromFar && !s.hasCaveKey(g.lock));
  const barredExitHere = cave.gates.find(g => g.toRegion === cave.index && g.openFromFar && !g.unbarred);
  const keyRoom = lockedMainGate?.lock ? cave.regions.find(r => r.keyId === lockedMainGate.lock) : undefined;
  const objective = cave.cleared && cave.index === sluice.index
    ? (open ? `CROSS THE STEPS${nextDir}` : `DRAIN THE FLOODED PASSAGE (${dirLabel(sluice.x, sluice.y)})`)
    : chestAhead ? "CHEST AHEAD"
    : open && barredExitHere ? `UNBAR THE GATE (${dirLabel(barredExitHere.x, barredExitHere.y)})`
    : open && lockedMainGate ? `GATE SEALED · FIND KEY${keyRoom ? ` (${dirLabel(keyRoom.x, keyRoom.origin)})` : ""}`
    : open ? `PATH OPEN${nextDir}` : cave.cleared && ward
    ? `FIND WARDSTONE (${dirLabel(ward.x, ward.y)})`
    : curRegion.objective === "keybearer" ? "SLAY THE KEYBEARER"
    : curRegion.objective === "anchor" ? "SHATTER THE BURROW"
    : "CLEAR THE ENCOUNTER";
  f.text(objective, lx, top + 10, chestAhead || (open && (lockedMainGate || barredExitHere)) ? "#ffd58c" : open ? "#8dff9a" : "#fff2a0");

  for (let i = 0; i < cave.rooms.length; i++) {
    const x = lx + Math.round(i * (rx - lx) / cave.rooms.length);
    const right = lx + Math.round((i + 1) * (rx - lx) / cave.rooms.length);
    const color = i < cave.index || (i === cave.index && open) ? "#8dff9a" : i === cave.index ? accent : "#151c2e";
    f.rect(x, top + 18, right - x - 2, 2, color);
  }
  drawBossBar(f, hud, top + 29, "CAVERN BOSS");
  if (s.state === "over") {
    drawGameOver(f);
  } else if (s.caveExitConfirm) {
    drawCaveExitConfirm(f);
  } else if (!s.showSheet && !s.showSettings) {
    const kbE = s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "X" : s.inputMode === "pointer" ? "E" : null;
    if (s.controllerMode === "remote") {
      const mb = s.mapButtonRect();
      f.pill({ x: mb.x, y: mb.y, w: 48, h: mb.h }, "PLAY MENU", { active: s.showSheet, fg: "#fff2a0", border: "#ffb347" });
    } else {
      const exitLabel = s.controllerMode === "gamepad" ? "MENU" : s.inputMode === "pointer" ? "G MENU" : "EXIT";
      const heroLabel = s.controllerMode === "gamepad" ? "Y HERO" : s.inputMode === "pointer" ? "C HERO" : "HERO";
      const mapLabel = s.controllerMode === "gamepad" ? "VIEW MAP" : s.inputMode === "pointer" ? "M MAP" : "MAP";
      f.pill(s.caveExitButtonRect(), exitLabel, { fg: "#f4e9ff", border: "#b198c4" });
      f.pill(s.sheetButtonRect(), heroLabel, { fg: "#fff2a0", border: "#ffb347" });
      drawActionButton(f);
      f.pill(s.mapButtonRect(), mapLabel, { active: s.showMap, fg: "#c7e4ff", border: "#c7e4ff" });
    }
    if (s.canEnterHelheimFromCave) {
      f.bevelButton(s.feedButtonRect(), "DESCEND TO HELHEIM", {
        shape: "chamfer", bg: "#281e3c", accent: "#9b8ac4", fg: "#f0e8ff", keyBadge: kbE, pulse: !s.calm && ((s.t >> 4) & 1) === 1, depth: 3,
      });
    } else if (s.canDrainCaveLake) {
      f.bevelButton(s.feedButtonRect(), "DRAIN FLOODED PASSAGE", {
        shape: "chamfer", bg: "#204664", accent: "#74e8ff", fg: "#fff2a0", keyBadge: kbE, pulse: !s.calm && ((s.t >> 4) & 1) === 1, depth: 3,
      });
    } else if (s.nearbyGateLever) {
      f.bevelButton(s.feedButtonRect(), "UNBAR GATE", {
        shape: "chamfer", bg: "#4a3c1c", accent: "#ffd36b", fg: "#fff2a0", keyBadge: kbE, pulse: !s.calm && ((s.t >> 4) & 1) === 1, depth: 3,
      });
    } else if (s.nearbyCaveDrop) {
      f.bevelButton(s.feedButtonRect(), "DROP DOWN", {
        shape: "chamfer", bg: "#1c3f58", accent: "#74e8ff", fg: "#e8fbff", keyBadge: kbE, pulse: !s.calm && ((s.t >> 4) & 1) === 1, depth: 3,
      });
    } else if (s.nearbyCrackedWall) {
      f.bevelButton(s.feedButtonRect(), "BREAK CRACKED WALL", {
        shape: "chamfer", bg: "#5a3820", accent: "#ffb347", fg: "#fff2a0", keyBadge: kbE, depth: 3,
      });
    } else if (s.nearbyBarredGate) {
      f.bevelButton(s.feedButtonRect(), "BARRED FROM OTHER SIDE", {
        shape: "chamfer", bg: "#3a252a", accent: "#d97a86", fg: "#f4d4d8", depth: 2,
      });
    } else if (s.nearbyKeyLockedGate) {
      f.bevelButton(s.feedButtonRect(), "SEALED · KEY REQUIRED", {
        shape: "chamfer", bg: "#4a3c1c", accent: "#ffd36b", fg: "#fff2a0", depth: 2,
      });
    }
  }
  prof?.end("hud");
}

function drawCaveExitConfirm(f: CaveFrame): void {
  const s = f.sim;
  const layout = s.caveExitConfirmLayout();
  const { panel, stay, exit } = layout;
  const center = panel.x + Math.round(panel.w / 2);
  const fit = (line: string) => PixelPainter.clip(line, Math.max(1, Math.floor((panel.w - 16) / ADVANCE)));
  f.bevelPanel(panel, { bg: "#182136", border: "#b198c4" });
  f.textC("EXIT CAVERN?", center, panel.y + 8, "#fff2a0");
  f.textC(fit("THE CAVERN SEALS UNTIL DAWN"), center, panel.y + 20, "#a8d7ff");
  f.bevelButton(stay, "STAY", {
    shape: "chamfer",
    bg: s.caveExitFocus === "stay" ? "#2e4866" : "#21304a",
    accent: s.caveExitFocus === "stay" ? "#fff2a0" : "#6ea6f0",
    fg: "#ffffff",
    depth: 2,
  });
  f.bevelButton(exit, "EXIT CAVE", {
    shape: "chamfer",
    bg: s.caveExitFocus === "exit" ? "#6c2438" : "#3a2230",
    accent: s.caveExitFocus === "exit" ? "#ff5e8a" : "#b198c4",
    fg: "#ffffff",
    depth: 2,
  });
  const hint = s.controllerMode === "remote"
    ? "SWIPE · OK CONFIRM · BACK CANCEL"
    : s.controllerConnected
      ? "L-STICK · A CONFIRM · B CANCEL"
      : s.inputMode === "touch"
        ? "TAP TO CHOOSE"
        : "ARROWS · ENTER CONFIRM · ESC CANCEL";
  f.textC(fit(hint), center, panel.y + panel.h - 16, "#8b98bc");
}

/**
 * Small motion that makes a cavern feel lived in: drops falling into still
 * water with a ripple, spores drifting up from glowing fungi, and a bat
 * colony wheeling under the roof of the current chamber. All derived from
 * `animT`, so it costs no sim state.
 */
export function drawCaveAmbience(f: CaveFrame, cam: Cam3D, cave: NonNullable<LittleFireSim["cave"]>, drained: (x: number, y: number) => boolean): void {
  const s = f.sim, fb = f.fb, hero = s.hero, t = s.animT;
  for (const { x, y, phase } of nearbyCaveScenery(cave.scenery.drips, hero.x, hero.y, 170)) {
    if (Math.abs(x - hero.x) > 160 || drained(x, y)) continue;
    const base = s.caveBaseAt(x, y);
    const level = s.surfaceZ(x, y) < base - 3 ? base - 4 : s.surfaceZ(x, y) + 0.2;
    const cycle = caveDripCycle(t, phase);
    if (cycle < CAVE_DRIP_LAND_TICK) {
      const k = cycle / CAVE_DRIP_LAND_TICK;
      const z = level + 70 * (1 - k * k);
      fb.glowPaint = 170;
      fb.drawBox(cam, x - 0.5, y - 0.5, z, x + 0.5, y + 0.5, z + 1.6, 170, 228, 226);
      fb.glowPaint = 0;
    } else if (cycle < 70) {
      const k = (cycle - CAVE_DRIP_LAND_TICK) / 40, r = 1.5 + k * 8, w = 0.6;
      const mix = (a: number, b: number) => Math.round(a + (b - a) * k);
      const cr = mix(150, 40), cg = mix(214, 96), cb = mix(208, 108), z = level + 0.3;
      fb.drawBox(cam, x - r, y - r, z, x + r, y - r + w, z + 0.1, cr, cg, cb, true);
      fb.drawBox(cam, x - r, y + r - w, z, x + r, y + r, z + 0.1, cr, cg, cb, true);
      fb.drawBox(cam, x - r, y - r, z, x - r + w, y + r, z + 0.1, cr, cg, cb, true);
      fb.drawBox(cam, x + r - w, y - r, z, x + r, y + r, z + 0.1, cr, cg, cb, true);
    }
  }
  let spores = 0;
  fb.glowPaint = 210;
  for (const item of nearbyCaveScenery(cave.scenery.growth, hero.x, hero.y, 130)) {
    if (item.kind !== "fungi" || spores >= 10 || Math.hypot(item.x - hero.x, item.y - hero.y) > 130) continue;
    spores++;
    const seed = (item.x * 7 + item.y * 13) & 255;
    const life = (t * 0.6 + seed) % 160;
    const px = item.x + Math.sin(life * 0.06 + seed) * 3, py = item.y + Math.cos(life * 0.05 + seed) * 2;
    const pz = item.z + 5 + life * 0.22;
    const fade = 1 - life / 160;
    fb.drawBox(cam, px - 0.4, py - 0.4, pz, px + 0.4, py + 0.4, pz + 0.8,
      Math.round(80 + 90 * fade), Math.round(150 + 90 * fade), Math.round(140 + 80 * fade));
  }
  fb.glowPaint = 0;
  // The colony circles the chamber the hero is in, high above the fight.
  const region = cave.regions[cave.index];
  if (Math.abs(region.origin - hero.y) < 260) {
    for (let i = 0; i < 5; i++) {
      const a = t * (0.012 + i * 0.002) + i * 1.3;
      const r = 40 + ((i * 23) % 45);
      const bx = region.x + Math.cos(a) * r, by = region.origin + Math.sin(a) * r * 0.7, bz = 50 + (i % 3) * 6;
      const flap = Math.sin(t * 0.5 + i * 2) * 2.2;
      const hx = -Math.sin(a) * 2, hy = Math.cos(a) * 2;
      fb.drawBox(cam, bx - 0.8, by - 0.8, bz - 0.6, bx + 0.8, by + 0.8, bz + 0.6, 26, 21, 30);
      for (const side of [-1, 1]) {
        const wx = bx + hy * side * 2.6, wy = by - hx * side * 2.6;
        fb.drawTri(cam, bx + hx, by + hy, bz, bx - hx, by - hy, bz, wx, wy, bz + flap, 34, 27, 38, true);
      }
    }
  }
}

/**
 * The hero at the opened chest: standing in front of it, facing the camera,
 * both arms raised to hold a glowing cube overhead. `lift` (0..1) raises the
 * arms and the cube as the lid opens.
 */
export function drawChestPresent(f: CaveFrame, cam: Cam3D, x: number, y: number, z: number, lift: number): void {
  const s = f.sim, fb = f.fb;
  const kit = f.rigs.heroRig(s.heroClass, s.armor, s.weapon);
  const pose = humanoidPose(kit.parts.length, kit.slot, 0, 0, -1, 0);
  const raise = -2.9 * lift;
  for (const [slot, roll] of [["armL", 0.32], ["armR", -0.32]] as const) {
    const part = posePart(kit, pose, slot);
    if (part) Object.assign(part, { pitch: raise, roll: roll * lift });
  }
  const head = posePart(kit, pose, "head");
  if (head) head.pitch = -0.25 * lift;
  drawRig(fb, cam, kit, pose, x, y, z, CHEST_STAGE.faceCamera, 1.3, 1);
  if (lift <= 0.05) return;
  // The cube: turning slowly, bobbing a little, and glowing.
  const spin = s.calm ? 0.6 : s.animT * 0.05;
  const bob = s.calm ? 0 : Math.sin(s.animT * 0.09) * 0.6;
  const cz = z + CHEST_STAGE.cubeUp * lift + bob, half = 3.2 * Math.min(1, lift * 1.4);
  const corners = [0, 1, 2, 3].map(i => {
    const a = spin + i * Math.PI / 2;
    return [x + Math.cos(a) * half * Math.SQRT2, y + Math.sin(a) * half * Math.SQRT2] as const;
  });
  // Unlit, like the portal stones: the cave's warm torchlight would turn it gold.
  const lights = fb.lights;
  fb.setLights(null);
  fb.glowPaint = 230;
  const [r, g, b] = CHEST_STAGE.cube;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % 4];
    const shade = i % 2 ? 0.82 : 1;
    const [sr, sg, sb] = [r * shade, g * shade, b * shade];
    fb.drawTri(cam, ax, ay, cz - half, bx, by, cz - half, bx, by, cz + half, sr, sg, sb, true);
    fb.drawTri(cam, ax, ay, cz - half, bx, by, cz + half, ax, ay, cz + half, sr, sg, sb, true);
  }
  const [[ax, ay], [bx, by], [qx, qy], [dx, dy]] = corners;
  const [tr, tg, tb] = CHEST_STAGE.cubeTop;
  fb.drawTri(cam, ax, ay, cz + half, bx, by, cz + half, qx, qy, cz + half, tr, tg, tb, true);
  fb.drawTri(cam, ax, ay, cz + half, qx, qy, cz + half, dx, dy, cz + half, tr, tg, tb, true);
  fb.glowPaint = 0;
  fb.setLights(lights);
}

/**
 * The chest's cards: three relics to choose from (one taken again rises to
 * level II), or, with three carried and a new one taken, the three to give
 * up for it and a fourth to leave it in the chest.
 */
export function drawCaveRewards(f: CaveFrame): void {
  const s = f.sim;
  const cards = s.caveRewardRects();
  if (!cards.length) return;
  const { x, y, w } = cards[0];
  if (s.caveGearOpen) {
    drawGearRewards(f, cards);
    return;
  }
  const pending = s.pendingRelic;
  const fit = (text: string) => PixelPainter.clip(text, Math.floor((w - 10) / ADVANCE));
  f.bevelPanel({ x: x - 8, y: y - 24, w: w + 16, h: cards.length * 27 + 26 + (s.controllerConnected ? 10 : 0) }, { bg: "#182136", border: pending ? "#ff5e8a" : "#d9b078" });
  f.textC(fit(pending ? `GIVE ONE UP FOR ${RELIC_BY_ID[pending].name}` : `CHOOSE A RELIC · ${s.relics.length}/${MAX_RELICS} CARRIED`), x + w / 2, y - 15, pending ? "#ff9eb4" : "#ffd58c");
  const focus = Math.min(s.caveRewardFocus, cards.length - 1);
  cards.forEach((rect, i) => {
    f.bevelPanel(rect, i === focus ? { bg: "#3a4664", border: "#ffb347" } : { bg: "#2b354c", border: "#657495" });
    if (pending && i === MAX_RELICS) {
      f.text(`${i + 1}  LEAVE IT IN THE CHEST`, rect.x + 5, rect.y + 4, "#c7d4e6");
      f.text("KEEP WHAT YOU CARRY", rect.x + 5, rect.y + 13, "#8b98bc");
      return;
    }
    const id = pending ? s.relics[i].id : s.chestOffer[i];
    const level = s.relicLevel(id);
    const relic = RELIC_BY_ID[id];
    // An offer already carried shows what level II brings; a carried one, what it does now.
    const tag = pending ? (level === 2 ? "II" : "") : level ? "TO II" : relic.kind === "cursed" ? "CURSED" : "";
    drawRelicIcon(f, id, rect.x + 11, rect.y + Math.round(rect.h / 2));
    const titleWidth = rect.w - 28 - (tag ? textWidth(tag) + 4 : 0);
    f.text(PixelPainter.clip(`${i + 1}  ${relic.name}`, Math.floor(titleWidth / ADVANCE)), rect.x + 21, rect.y + 4, relicColor(id));
    if (tag) f.text(tag, rect.x + rect.w - 5 - textWidth(tag), rect.y + 4, level ? "#fff2a0" : "#ff5e8a");
    const line = pending ? relic.lines[level === 2 ? 1 : 0] : relicLine(id, s.relics);
    f.text(PixelPainter.clip(line, Math.floor((rect.w - 26) / ADVANCE)), rect.x + 21, rect.y + 13, "#c7d4e6");
  });
  if (s.controllerConnected) {
    const hint = s.controllerMode === "remote" ? "SWIPE · OK TAKE" : pending ? "UP/DOWN · A GIVE UP · B KEEP" : "UP/DOWN · A TAKE";
    const last = cards[cards.length - 1];
    f.textC(fit(hint), x + w / 2, last.y + last.h + 4, "#8b98bc");
  }
}

function drawGearRewards(f: CaveFrame, cards: ReturnType<LittleFireSim["caveRewardRects"]>): void {
  const s = f.sim;
  const { x, y, w } = cards[0], last = cards[cards.length - 1];
  const center = x + w / 2;
  const fit = (line: string, space: number) => PixelPainter.clip(line, Math.max(1, Math.floor(space / ADVANCE)));
  f.bevelPanel({ x: x - 8, y: y - 23, w: w + 16, h: last.y + last.h - y + 38 },
    { bg: "#182136", border: "#d9b078" });
  f.textC(s.caveGearOffer.some(roll => roll.id === "rimeweave") ? "WINTER SHRINE" : "GEAR CACHE", center, y - 15, "#ffd58c");
  cards.forEach((rect, i) => {
    const roll = s.caveGearOffer[i];
    const color = roll ? RARITY_COLOR[roll.rarity] : "#a7b6d8";
    const focus = i === s.caveRewardFocus;
    f.bevelPanel(rect, { bg: focus ? "#3a4664" : "#2b354c", border: focus ? "#fff2a0" : color });
    if (!roll) {
      f.textC("LEAVE BOTH", center, rect.y + 15, color);
      return;
    }
    const item = gearBase(s.heroClass, roll.id);
    drawEquipmentIcon(f, s.heroClass, roll.id, rect.x + 11, rect.y + 12);
    const tx = rect.x + 21;
    const rarity = roll.rarity.toUpperCase();
    const tagW = textWidth(rarity);
    f.text(fit(`${i + 1} ${item.name.toUpperCase()}`, w - 29 - tagW), tx, rect.y + 4, color);
    f.text(rarity, rect.x + w - 5 - tagW, rect.y + 4, color);
    f.text(fit(item.effect.toUpperCase(), w - 26), tx, rect.y + 12, "#c7d4e6");
    const stats = isWeapon(roll.id) ? `ATK ${s.heroAttackDamage} > ${s.attackDamageFor(roll.id, roll)}`
      : `GUARD ${Math.round(s.guardFor(s.armor) * 100)} > ${Math.round(s.guardFor(roll.id, roll) * 100)}%`;
    f.text(fit(gearAffixLine(roll), w - 26), tx, rect.y + 20, "#fff2a0");
    const current = s.gearRolls[roll.id];
    const perk = legendaryPerk(s.heroClass, roll.id);
    const existing = current ? ` · REPLACE ${current.rarity.toUpperCase()}` : "";
    const comparison = roll.rarity === "legendary" ? `${perk}${current ? " · REPLACES ROLL" : ""}` : stats + existing;
    f.text(fit(comparison, w - 26), tx, rect.y + 28, "#a7b6d8");
  });
  const hint = s.controllerMode === "remote" ? "SWIPE · OK TAKE · BACK LEAVE"
    : s.controllerConnected ? "UP/DOWN · A TAKE · B LEAVE"
    : s.inputMode === "touch" ? "TAP A CARD TO CHOOSE" : "1/2 TAKE · ESC LEAVE";
  f.textC(fit(hint, w), center, last.y + last.h + 5, "#a7b6d8");
}

/**
 * A crypt doorway across a gate line at (x, y): dressed jambs on plinths
 * with capitals, and a lintel with a keystone in the cave's trim colour.
 */
function drawCryptDoorway(f: CaveFrame, cam: Cam3D, x: number, y: number, g: number, gap: number,
  style: { wall: readonly number[]; trim: readonly number[] }): void {
  const fb = f.fb;
  const [wr, wg, wb] = style.wall, [tr, tg, tb] = style.trim;
  const sr = wr * 0.8 + tr * 0.2 + 18, sg = wg * 0.8 + tg * 0.2 + 18, sb = wb * 0.8 + tb * 0.2 + 18;
  for (const side of [-1, 1]) {
    const inner = x + side * gap, outer = x + side * 30;
    const x0 = Math.min(inner, outer), x1 = Math.max(inner, outer);
    fb.drawBox(cam, x0 - 1, y - 1, g - 3, x1 + 1, y + 7, g + 3, sr * 0.7, sg * 0.7, sb * 0.7);
    fb.drawBox(cam, x0, y, g + 3, x1, y + 6, g + 26, sr, sg, sb);
    fb.drawBox(cam, x0 - 1, y - 1, g + 24, x1 + 1, y + 7, g + 27, sr + 14, sg + 14, sb + 14);
  }
  fb.drawBox(cam, x - gap - 6, y - 1, g + 27, x + gap + 6, y + 7, g + 33, sr + 6, sg + 6, sb + 6);
  fb.drawBox(cam, x - 3, y - 1.5, g + 26, x + 3, y + 7.5, g + 34, tr * 0.6 + sr * 0.5, tg * 0.6 + sg * 0.5, tb * 0.6 + sb * 0.5);
}

/**
 * Treasure glints: small four-pointed twinkles over the closed chest, each on
 * its own beat, brighter as the hero comes up the alcove.
 */
function drawChestGlints(f: CaveFrame, cam: Cam3D, x: number, y: number, z: number): void {
  const s = f.sim, fb = f.fb;
  const near = 1 - Math.min(1, Math.max(0, (Math.hypot(s.hero.x - x, s.hero.y - y) - 40) / 160));
  if (near <= 0) return;
  fb.glowPaint = 240;
  for (let i = 0; i < 4; i++) {
    const cycle = (s.animT + i * 37) % 90;
    if (cycle >= 22) continue;
    const k = Math.sin((cycle / 22) * Math.PI) * near;
    const gx = x + Math.sin(i * 2.4) * 7, gy = y + Math.cos(i * 1.7) * 3, gz = z + 9 + (i % 3) * 3;
    const arm = 0.6 + 2.2 * k, w = 0.35;
    const g = Math.round(200 + 55 * k);
    fb.drawBox(cam, gx - arm, gy - w, gz - w, gx + arm, gy + w, gz + w, 255, g, Math.round(150 + 60 * k), false, 1);
    fb.drawBox(cam, gx - w, gy - w, gz - arm, gx + w, gy + w, gz + arm, 255, g, Math.round(150 + 60 * k), false, 1);
  }
  fb.glowPaint = 0;
}
