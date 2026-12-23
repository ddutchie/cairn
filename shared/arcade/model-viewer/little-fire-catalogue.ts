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
  buildLogMesh,
  npcModel,
  penguinModel,
  type FoeKind,
  type HeroClass,
  type NpcRole,
} from "../little-fire/models";
import { getCoalKeepsakeMesh, getFrostKeepsakeMesh, getGrateKeepsakeMesh, getStoneKeepsakeMesh } from "../little-fire/passes/realm/keepsakes";
import { getGateMesh, getHeimdallMesh, getPostMesh, getRatatoskrMesh, getSnufferMesh, getDoorMesh, getBranchArchMesh, getShardMesh } from "../little-fire/passes/realm/bifrost";
import { getHelHallMesh, getHelMesh } from "../little-fire/passes/realm/helheim";
import { getGiantessMesh, getGiantMesh, getHallMesh } from "../little-fire/passes/realm/jotunheim";
import { getSurtrGateMesh, getSurtrMesh, getVentMesh } from "../little-fire/passes/realm/muspelheim";
import { getHvergelmirMesh, getWraithMesh, getSpringMesh } from "../little-fire/passes/realm/niflheim";
import { getAnvilMesh, getForgeMesh, getSmithMesh, getGateFrameMesh, getGateBarsMesh } from "../little-fire/passes/realm/svartalfheim";

import type { CatalogueEntry } from "./catalogue";

export const npcAccents: Record<NpcRole, string> = {
  smith: "#ff9e44",
  wayfarer: "#a8e05f",
  keeper: "#ffb347",
  mystic: "#2ee6c8",
  peddler: "#c98bff",
};

/** Every inspectable model, grouped: heroes, NPCs, foes & critters, then set dressing. */
export function littleFireCatalogue(): CatalogueEntry[] {
  const out: CatalogueEntry[] = [];
  const vox = (group: string, name: string, m: Model, sc: number): void => {
    out.push({ game: "little-fire", id: `${group}-${name}`, group, name, mesh: meshFromModel(m, sc, sc, true) });
  };
  (Object.keys(npcAccents) as NpcRole[]).forEach((role) => vox("NPC", role.toUpperCase(), npcModel(role, npcAccents[role]), 1.35));
  const rigs = new CharacterRigs();
  // The hero's rig (the game draws no static hero), every class, in each weapon: the weapon rides the hand socket.
  (["range", "magic", "melee", "keeper"] as HeroClass[]).forEach((cls) => {
    for (const weapon of ["standard", "forge"] as const) {
      out.push({ game: "little-fire", id: `HERO-${cls}-${weapon}`, group: "HERO", name: `${cls.toUpperCase()} · ${weapon.toUpperCase()}`,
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
  out.push({ game: "little-fire", id: "PROP-FIREWOOD LOG", group: "PROP", name: "FIREWOOD LOG", mesh: buildLogMesh() });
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
  // World Tree & Norse realms characters, creatures, and landmarks
  out.push({ game: "little-fire", id: "", group: "REALM", name: "HEIMDALL", mesh: getHeimdallMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM", name: "RATATOSKR", mesh: getRatatoskrMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM", name: "SNUFFER", mesh: getSnufferMesh(false) });
  out.push({ game: "little-fire", id: "", group: "REALM", name: "FROST WRAITH", mesh: getWraithMesh(false) });
  out.push({ game: "little-fire", id: "", group: "REALM", name: "SLEEPING GIANT", mesh: getGiantMesh(false) });
  out.push({ game: "little-fire", id: "", group: "REALM", name: "WAKING GIANT", mesh: getGiantMesh(true) });
  out.push({ game: "little-fire", id: "", group: "REALM", name: "GIANTESS", mesh: getGiantessMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM", name: "MASTER SMITH", mesh: getSmithMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM", name: "SURTR", mesh: getSurtrMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM", name: "HEL", mesh: getHelMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "VALLEY DOOR", mesh: getDoorMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "NIFLHEIM ARCH", mesh: getBranchArchMesh("niflheim") });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "JOTUNHEIM ARCH", mesh: getBranchArchMesh("jotunheim") });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "SVARTALFHEIM ARCH", mesh: getBranchArchMesh("svartalfheim") });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "MUSPELHEIM ARCH", mesh: getBranchArchMesh("muspelheim") });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "BRIDGE SHARD", mesh: getShardMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "SNUFFER STRUCK", mesh: getSnufferMesh(true) });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "HOT SPRING", mesh: getSpringMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "WRAITH STRUCK", mesh: getWraithMesh(true) });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "GATE FRAME", mesh: getGateFrameMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "GATE BARS", mesh: getGateBarsMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "LAVA VENT", mesh: getVentMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "MUSPEL COAL", mesh: getCoalKeepsakeMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "RIME RESIN", mesh: getFrostKeepsakeMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "HEARTHSTONE", mesh: getStoneKeepsakeMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "IRON GRATE", mesh: getGrateKeepsakeMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "RUNE POST", mesh: getPostMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "HEIMDALL GATE", mesh: getGateMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "HVERGELMIR", mesh: getHvergelmirMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "GIANT HALL", mesh: getHallMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "DWARF FORGE", mesh: getForgeMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "DWARF ANVIL", mesh: getAnvilMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "SURTR GATE", mesh: getSurtrGateMesh() });
  out.push({ game: "little-fire", id: "", group: "REALM PROP", name: "HEL HALL", mesh: getHelHallMesh() });
  return out.map((entry) => ({ ...entry, id: entry.id || `little-fire/${entry.group}/${entry.name}` }));
}
