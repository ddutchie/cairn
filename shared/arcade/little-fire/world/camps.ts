/**
 * Wanderer camps: the biome quadrants are shuffled, each zone gets a centre and
 * a fire, and its NPC carries lore from the workspace's notes.
 */
import type { ArcadeProject } from "../../pixel/arcade-data";
import { WORLD_SCALE as WS } from "../ground";
import type { NpcRole } from "../models";
import type { WorldDraft } from "./generate";
import type { Terrain } from "./terrain";

type BiomeKey = "cavern" | "crags" | "ruins" | "hollow";
type QuadSlot = { x: number; y: number; quad: "NW" | "NE" | "SW" | "SE"; side: "farW" | "farE" | "nearW" | "nearE" };

/** The four Wanderer camps, one per biome; where each lands is shuffled per world. */
const CAMPS: {
  id: NpcRole;
  name: string;
  title: string;
  zone: BiomeKey;
  zoneLabel: string;
  dy: number;
  upgradeLabel: string;
  baseCost: number;
  maxLevel: number;
  defaultSay: string;
  fallbackAccent: string;
}[] = [
  {
    id: "smith",
    name: "TORIN",
    title: "CAVERN SMITH",
    zone: "cavern",
    zoneLabel: "GLOOMSTONE CAVERN",
    dy: 14,
    upgradeLabel: "FORGE WEAPON (+ATK & CHOP)",
    baseCost: 3,
    maxLevel: 3,
    defaultSay: "SPARE TIMBER FOR MY FORGE FIRE? I'LL HONE YOUR EDGE.",
    fallbackAccent: "#ff9e44",
  },
  {
    id: "wayfarer",
    name: "LYRA",
    title: "CRAG WAYFARER",
    zone: "crags",
    zoneLabel: "AMBER CRAGS",
    dy: 14,
    upgradeLabel: "TRAIL BOOTS (+SPD & HEAL)",
    baseCost: 3,
    maxLevel: 3,
    defaultSay: "THE TREES GROW SCARCE NEAR CAMP. TAKE THESE BOOTS FOR WOOD.",
    fallbackAccent: "#a8e05f",
  },
  {
    id: "keeper",
    name: "ORIN",
    title: "RUIN KEEPER",
    zone: "ruins",
    zoneLabel: "ANCIENT RUINS",
    dy: 15,
    upgradeLabel: "PITCH RESIN (+MAX FIRE)",
    baseCost: 3,
    maxLevel: 3,
    defaultSay: "OLD RESIN MAKES A LITTLE FIRE BURN LONG THROUGH THE NIGHT.",
    fallbackAccent: "#ffb347",
  },
  {
    id: "mystic",
    name: "VELA",
    title: "HOLLOW MYSTIC",
    zone: "hollow",
    zoneLabel: "PEAT HOLLOW",
    dy: 15,
    upgradeLabel: "EMBER WISP (FIRE GUARD)",
    baseCost: 4,
    maxLevel: 3,
    defaultSay: "FEED MY LITTLE FLAME AND AN EMBER WISP WILL GUARD YOURS.",
    fallbackAccent: "#2ee6c8",
  },
];

/** Returns the camp slots (roads run to them) and the biome order (outcrops follow it). */
export function placeCamps(terrain: Terrain, draft: WorldDraft, projects: ArcadeProject[], rand: () => number) {
    const j = (mag: number) => Math.round((rand() * 2 - 1) * mag);
    const farSideY = (cx: number, baseMag: number) => {
      const rcy = terrain.riverCenterY(cx);
      const hw = terrain.riverHalfWidth(cx);
      return terrain.riverSide > 0
        ? Math.max(Math.round((baseMag + j(18)) * WS), Math.round(rcy + hw + 92 * WS))
        : Math.min(Math.round((-baseMag + j(18)) * WS), Math.round(rcy - hw - 92 * WS));
    };
    const nearSideY = (cx: number, baseMag: number) => {
      const rcy = terrain.riverCenterY(cx);
      const hw = terrain.riverHalfWidth(cx);
      return terrain.riverSide > 0
        ? Math.min(Math.round((-baseMag + j(20)) * WS), Math.round(rcy - hw - 96 * WS))
        : Math.max(Math.round((baseMag + j(20)) * WS), Math.round(rcy + hw + 96 * WS));
    };
    const farWX = Math.round((-210 + j(24)) * WS);
    const farEX = Math.round((220 + j(24)) * WS);
    const nearWX = Math.round((-215 + j(24)) * WS);
    const nearEX = Math.round((210 + j(24)) * WS);
    const quadSlots: QuadSlot[] = [
      { x: farWX, y: farSideY(farWX, 300), quad: terrain.riverSide > 0 ? "NW" : "SW", side: "farW" },
      { x: farEX, y: farSideY(farEX, 305), quad: terrain.riverSide > 0 ? "NE" : "SE", side: "farE" },
      { x: nearWX, y: nearSideY(nearWX, 185), quad: terrain.riverSide > 0 ? "SW" : "NW", side: "nearW" },
      { x: nearEX, y: nearSideY(nearEX, 180), quad: terrain.riverSide > 0 ? "SE" : "NE", side: "nearE" },
    ];
    const biomeOrder: BiomeKey[] = ["cavern", "crags", "ruins", "hollow"];
    for (let i = biomeOrder.length - 1; i > 0; i--) {
      const k = Math.floor(rand() * (i + 1));
      const tmp = biomeOrder[i];
      biomeOrder[i] = biomeOrder[k];
      biomeOrder[k] = tmp;
    }
    const slotByBiome = {} as Record<BiomeKey, QuadSlot>;
    biomeOrder.forEach((b, i) => {
      const sl = quadSlots[i];
      slotByBiome[b] = sl;
      terrain.zoneCenters[b] = { x: sl.x, y: sl.y + (b === "cavern" || b === "crags" ? Math.sign(sl.y || 1) * 12 : 0) };
      terrain.biomeQuadrants[b] = sl.quad;
    });

    const allNotes = projects.flatMap((p) => p.notes.map((n) => ({ title: n.title, accent: p.accent, projectId: p.id })));
    CAMPS.forEach((c, idx) => {
      const fire = slotByBiome[c.zone];
      const fireX = fire.x, fireY = fire.y;
      const dx = fire.x < 0 ? -16 : 16;
      const proj = projects[idx % projects.length];
      const projNote = proj?.notes[0];
      const note = projNote ? { title: projNote.title, accent: proj.accent } : allNotes[idx % Math.max(1, allNotes.length)];
      const x = fireX + dx;
      const y = fireY + c.dy;
      draft.npcs.push({
        id: c.id,
        name: c.name,
        title: c.title,
        zone: c.zone,
        zoneLabel: c.zoneLabel,
        x,
        y,
        z: terrain.groundHeight(x, y),
        yaw: Math.atan2(fireX - x, fireY - y),
        fireX,
        fireY,
        fireZ: terrain.groundHeight(fireX, fireY),
        fireRadius: 115,
        accent: proj?.accent ?? note?.accent ?? c.fallbackAccent,
        noteTitle: note?.title ?? c.zoneLabel,
        upgradeLabel: c.upgradeLabel,
        level: 0,
        maxLevel: c.maxLevel,
        stackFuel: 0,
        stackMax: 100,
        baseCost: c.baseCost,
        discovered: false,
        say: note?.title ? `${note.title}: ${c.defaultSay}` : c.defaultSay,
        sayTimer: 0,
        sayDuration: 180,
      });
    });
    return { quadSlots, biomeOrder };
}

export type { BiomeKey, QuadSlot };
