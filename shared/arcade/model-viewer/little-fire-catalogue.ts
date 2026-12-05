import { caveBossFor, planCaveBossAttack } from "../little-fire/cave-boss";
import { drawCaveBoss, drawCaveImpact, drawCaveTelegraph } from "../little-fire/cave-boss-visual";
import { buildCaveBossRig } from "../little-fire/cave-boss-models";
import { ruinMeshes } from "../little-fire/cave-ruin-models";
import { CharacterRigs, FOE_RIG_SCALE } from "../little-fire/character-rigs";
import { foePreview } from "./little-fire-foes";
import { heroPreview } from "./little-fire-hero";
import { FOES } from "../little-fire/foes";
import { getFlora } from "../pixel/flora";
import { meshFromModel } from "../pixel/raster3d";
import type { Model } from "../pixel/models";
import {
  buildBridgeMesh,
  buildFirePitMesh,
  buildTentMesh,
  foeModel,
  getForestMeshes,
  getMountainRanges,
  heroModel,
  LOG_MODEL,
  npcModel,
  penguinModel,
  type FoeKind,
  type HeroClass,
  type NpcRole,
} from "../little-fire/models";

import type { CatalogueEntry } from "./catalogue";

/** Every inspectable model, grouped: heroes, NPCs, foes & critters, then set dressing. */
export function littleFireCatalogue(): CatalogueEntry[] {
  const out: CatalogueEntry[] = [];
  const vox = (group: string, name: string, m: Model, sc: number): void => {
    out.push({ game: "little-fire", id: `${group}-${name}`, group, name, mesh: meshFromModel(m, sc, sc, true) });
  };
  (["range", "magic", "melee"] as HeroClass[]).forEach((cls) => {
    for (const p of [0, 1, 2] as const) vox("HERO", `${cls.toUpperCase()} · POSE ${p}`, heroModel(cls, p), 1.35);
  });
  const npcAccents: Record<NpcRole, string> = {
    smith: "#ff9e44",
    wayfarer: "#a8e05f",
    keeper: "#ffb347",
    mystic: "#2ee6c8",
    peddler: "#c98bff",
  };
  (Object.keys(npcAccents) as NpcRole[]).forEach((role) => vox("NPC", role.toUpperCase(), npcModel(role, npcAccents[role]), 1.35));
  const rigs = new CharacterRigs();
  // The hero's rig, every class, in each weapon: the weapon rides the hand socket.
  (["range", "magic", "melee"] as HeroClass[]).forEach((cls) => {
    for (const weapon of ["standard", "forge"] as const) {
      out.push({ game: "little-fire", id: `HERO RIG-${cls}-${weapon}`, group: "HERO RIG", name: `${cls.toUpperCase()} · ${weapon.toUpperCase()}`,
        mesh: rigs.heroRig(cls, "clothes", weapon).parts[0].mesh, preview: heroPreview(rigs, cls, "clothes", weapon) });
    }
  });
  const foe = (group: string, kind: FoeKind, cave: boolean): void => {
    vox(group, kind.toUpperCase(), foeModel(kind, cave), FOE_RIG_SCALE[kind]);
    out[out.length - 1].preview = foePreview(rigs, kind, cave);
  };
  (Object.keys(FOES) as FoeKind[]).forEach((kind) => {
    foe("FOE", kind, false);
    if (kind !== "titan") foe("CAVE FOE", kind, true);
  });
  for (let index = 0; index < 15; index++) {
    const profile = caveBossFor(index);
    const rig = buildCaveBossRig(profile);
    out.push({ game: "little-fire", id: `little-fire/boss/${index}`, group: "CAVE BOSS", name: profile.name.toUpperCase(), mesh: rig.parts[0].mesh, preview: { color: profile.color, draw(fb, cam, elapsed) {
      const cycleLength = 18 + profile.windup + profile.recovery + 28;
      const tick = elapsed % cycleLength;
      const attack = planCaveBossAttack(profile, Math.floor(elapsed / cycleLength), 0, 0, 0, 45);
      const windingUp = tick >= 18 && tick < 18 + attack.duration;
      const impact = tick - 18 - attack.duration;
      attack.remaining = windingUp ? attack.duration - (tick - 18) : 0;
      fb.drawBox(cam, -120, -115, -4, 120, 120, 0, 43, 49, 64);
      fb.drawBox(cam, -3, 42, 0, 3, 48, 7, 225, 229, 243);
      if (windingUp) drawCaveTelegraph(fb, cam, attack, profile.color, () => true);
      else if (impact >= 0 && impact < 24) drawCaveImpact(fb, cam, attack, profile.color, impact / 24, () => true);
      const travel = attack.shape === "line" && impact >= 0 ? Math.min(32, (impact + 1) * 6) : 0;
      const recovery = impact >= 0 ? Math.max(0, profile.recovery - impact) : 0;
      drawCaveBoss(fb, cam, rig, profile, 0, travel, 0, Math.PI, tick * 0.16, windingUp ? attack : undefined, recovery, 0, { time: elapsed });
      return `${attack.shape.toUpperCase()} · ${windingUp ? "WINDUP" : impact < 0 ? "READY" : recovery ? "RECOVERY" : "READY"}`;
    } } });
  }
  vox("CRITTER", "PENGUIN", penguinModel(), 1.1);
  vox("PROP", "FIREWOOD LOG", LOG_MODEL, 1);
  out.push({ game: "little-fire", id: "", group: "PROP", name: "FIRE PIT · LIT", mesh: buildFirePitMesh(true) });
  out.push({ game: "little-fire", id: "", group: "PROP", name: "FIRE PIT · COLD", mesh: buildFirePitMesh(false) });
  out.push({ game: "little-fire", id: "", group: "PROP", name: "TENT", mesh: buildTentMesh() });
  out.push({ game: "little-fire", id: "", group: "PROP", name: "BRIDGE", mesh: buildBridgeMesh() });
  const forest = getForestMeshes();
  forest.oakTrees.forEach((mesh, i) => out.push({ game: "little-fire", id: "", group: "TREE", name: `OAK ${i}`, mesh }));
  forest.birchTrees.forEach((mesh, i) => out.push({ game: "little-fire", id: "", group: "TREE", name: `BIRCH ${i}`, mesh }));
  out.push({ game: "little-fire", id: "", group: "TREE", name: "STUMP", mesh: forest.stump });
  out.push({ game: "little-fire", id: "", group: "TREE", name: "SAPLING", mesh: forest.sapling });
  const flora = getFlora();
  flora.pine.forEach((mesh, i) => out.push({ game: "little-fire", id: "", group: "TREE", name: `PINE ${i}`, mesh }));
  flora.broadleaf.forEach((mesh, i) => out.push({ game: "little-fire", id: "", group: "TREE", name: `BROADLEAF ${i}`, mesh }));
  flora.willow.forEach((mesh, i) => out.push({ game: "little-fire", id: "", group: "TREE", name: `WILLOW ${i}`, mesh }));
  flora.charred.forEach((mesh, i) => out.push({ game: "little-fire", id: "", group: "TREE", name: `CHARRED ${i}`, mesh }));
  out.push({ game: "little-fire", id: "", group: "ROCK", name: "CAVERN ARCH", mesh: forest.cavernArch });
  out.push({ game: "little-fire", id: "", group: "ROCK", name: "CRYSTALS", mesh: forest.crystalCluster });
  out.push({ game: "little-fire", id: "", group: "ROCK", name: "AMBER CRAG", mesh: forest.amberCrag });
  out.push({ game: "little-fire", id: "", group: "ROCK", name: "RUIN PILLAR", mesh: forest.ruinPillar });
  out.push({ game: "little-fire", id: "", group: "ROCK", name: "RUNESTONE", mesh: forest.runestone });
  out.push({ game: "little-fire", id: "", group: "ROCK", name: "RUIN FOUNTAIN", mesh: ruinMeshes.fountain });
  out.push({ game: "little-fire", id: "", group: "ROCK", name: "RUIN COLUMN", mesh: ruinMeshes.column });
  out.push({ game: "little-fire", id: "", group: "ROCK", name: "RUIN ARCH", mesh: ruinMeshes.arch });
  out.push({ game: "little-fire", id: "", group: "ROCK", name: "RUIN RUBBLE", mesh: ruinMeshes.rubble });
  forest.rocks.forEach((mesh, i) => out.push({ game: "little-fire", id: "", group: "ROCK", name: `BOULDER ${i}`, mesh }));
  forest.flowers.forEach((mesh, i) => out.push({ game: "little-fire", id: "", group: "FLORA", name: `FLOWERS ${i}`, mesh }));
  getMountainRanges().forEach((mesh, i) => out.push({ game: "little-fire", id: "", group: "RANGE", name: `ALPINE RANGE ${i}`, mesh }));
  return out.map((entry) => ({ ...entry, id: entry.id || `little-fire/${entry.group}/${entry.name}` }));
}
