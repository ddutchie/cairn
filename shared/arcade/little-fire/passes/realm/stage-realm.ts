/**
 * A realm that stands on tile ground, sky to HUD: the cave's baked rock,
 * supports, pots and traps under the realm's lantern light.
 */
import { textWidth } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { makeCam3D, type RigPointLight } from "../../../pixel/raster3d";
import { drawMovingRig } from "../../../pixel/rig";
import { drawVoxelFlame } from "../../../pixel/voxels";
import { CAVE_CHUNK, caveTerrain } from "../../cave-chunks";
import { drawCaveTraps } from "../cave/traps-map";
import type { FrameCtx } from "../frame";
import { drawHeroSkillWisps, evaluateHero } from "../hero";
import { drawActionButton, drawHudHealth } from "../hud/hud";
import { drawStageProps, drawStageTerrain } from "../stage";
import { budgetRealmLights, drawBoundEmberHud, drawRealmFoe, drawRealmFx, drawRealmOverlay, lanternFlicker } from "./shared";

export function drawStageRealm(f: FrameCtx): void {
  const s = f.sim, fb = f.fb, hero = s.hero;
  const realm = s.realm!, stage = realm.stage!;
  const prof = fb.prof;
  prof?.begin("setup");
  const cam = makeCam3D(
    { x: hero.x, y: hero.y - 105, z: hero.z + 155 }, { x: hero.x, y: hero.y + 22, z: hero.z }, fb.w, fb.h, 50, 8, 440,
  );
  f.cam = f.lastCam = cam;
  f.stepFlashes();
  fb.gpuGrassCount = 0;
  fb.heatHaze = null;
  fb.mist = null;
  fb.waterScale = 2.2;
  const [fr, fg, fbl] = stage.style.floor;
  fb.fogR = fr >> 2; fb.fogG = fg >> 2; fb.fogB = fbl >> 2;
  fb.fogStart = 235; fb.fogEnd = 440;
  fb.skyClouds = fb.skyRainbow = fb.skyAurora = 0;
  f.configurePost(fb.fogR, fb.fogG, fb.fogB);
  fb.clearSky(fr >> 3, fg >> 3, fbl >> 3, fb.fogR, fb.fogG, fb.fogB, 0.35);

  const emberK = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);
  const sin = Math.sin(hero.yaw), cos = Math.cos(hero.yaw);
  const lantern = { x: hero.x + sin * 1.5 + cos * 5.6, y: hero.y + cos * 1.5 - sin * 5.6, z: hero.z + 8.8 };
  const heroLight: RigPointLight = {
    x: lantern.x + cos * 3.5, y: lantern.y - sin * 3.5, z: lantern.z + 2.2,
    r: 1, g: 0.7 + 0.1 * emberK, b: 0.42, intensity: (0.8 + 0.6 * emberK) * lanternFlicker(s.animT, s.calm),
    range: Math.max(40, s.realmSystem.light), shadow: 1, shadowHole: 3,
  };
  const points = budgetRealmLights(heroLight, [], hero.y, fb.gpuOnly);
  f.flashes.appendTo(points, fb.gpuOnly ? 16 : 8);
  fb.setLights({
    ambientR: 0.26, ambientG: 0.27, ambientB: 0.31, groundR: 0.14, groundG: 0.15, groundB: 0.18,
    sunDirX: 0.3, sunDirY: 0.3, sunDirZ: 0.9, sunR: 0.14, sunG: 0.14, sunB: 0.16, points,
  });
  prof?.end("setup");

  prof?.begin("terrain");
  const aspect = Math.max(1, fb.w / Math.max(1, fb.h));
  const view = { x: hero.x, y: hero.y, halfX: Math.max(170, Math.ceil(175 * aspect) + CAVE_CHUNK), halfY: 210 };
  const terrain = caveTerrain(stage, s.seed);
  const hiddenOverhead = drawStageTerrain(f, cam, stage, terrain, view);
  prof?.end("terrain");
  prof?.begin("props");
  drawStageProps(f, cam, stage, terrain, view, hiddenOverhead);
  drawCaveTraps(f, cam, stage);
  prof?.end("props");

  prof?.begin("actors");
  for (const e of s.enemies) if (e.hp > 0) drawRealmFoe(f, e);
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
  drawRealmFx(f, "#ffa85c", [1, 0.62, 0.24]);
  prof?.end("actors");

  prof?.begin("post");
  if (!f.tryGpuPost()) { f.applyPost(); f.blitFB(fb); }
  prof?.end("post");
  prof?.begin("world-overlay");
  drawRealmOverlay(f);
  prof?.end("world-overlay");
  prof?.begin("hud");
  drawStageHud(f, realm.kind.toUpperCase(), "#ffb347", emberK);
  prof?.end("hud");
}

function drawStageHud(f: FrameCtx, name: string, accent: string, emberK: number): void {
  const s = f.sim, hud = hudFrame(s.hud, f.W, f.H);
  const { lx, rx, y: top } = hud.top;
  f.band(0, top + 26, 0.65);
  f.circle(lx + 3, top + 3, 3, accent);
  f.text(name, lx + 9, top + 1, accent);
  drawHudHealth(f, rx, top + 10);
  drawBoundEmberHud(f, rx, top + 1);
  const color = emberK < 0.25 ? "#ff6b4a" : "#ffb347";
  const label = `EMBER ${Math.ceil(s.realm!.ember)}`;
  f.text(label, lx, top + 10, color);
  const bx = lx + textWidth(label) + 6, bw = Math.max(20, rx - 40 - bx);
  f.rect(bx, top + 11, bw, 4, "#241a18");
  f.rect(bx, top + 11, Math.round(bw * emberK), 4, color);
  if (s.bannerTimer > 0) {
    f.bannerBar(top + 34, s.bannerText, s.bannerColor, 0.6, 38, hud.content.cx, {
      elapsed: Math.max(0, s.bannerDuration - s.bannerTimer), calm: s.calm, lx: hud.content.lx, rx: hud.content.rx,
    });
  }
  if (s.controllerMode !== "remote") drawActionButton(f);
}
