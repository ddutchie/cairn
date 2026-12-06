/** Model discovery for the shared arcade inspector. Export a Model from a game's
 * models module (including inside a record or array) to include it automatically. */
import * as angler from "../angler/models";
import * as astroMiner from "../astro-miner/models";
import * as basecamp from "../basecamp/models";
import * as breakout from "../breakout/models";
import * as inboxZero from "../inbox-zero/models";
import * as littleFire from "../little-fire/models";
import * as powderRun from "../powder-run/models";
import * as taskForce from "../task-force/models";
import * as tideglass from "../tideglass/models";
import * as wayfinder from "../wayfinder/models";
import * as workspace from "../workspace/models";
import { meshFromModel, type Cam3D, type Framebuffer3D, type Mesh3D } from "../pixel/raster3d";
import type { Model } from "../pixel/models";
import { littleFireCatalogue } from "./little-fire-catalogue";

export interface CatalogueEntry {
  game: string;
  id: string;
  group: string;
  name: string;
  mesh: Mesh3D;
  preview?: {
    color: string;
    draw: (fb: Framebuffer3D, cam: Cam3D, tick: number) => string;
    /** What the camera centres on and frames (a rig's bounding sphere); scenes without one get the wide preview shot. */
    focus?: () => { z: number; rad: number };
    /** The named moves of its loop, in order, so the viewer can hold one. */
    moves?: () => { name: string; ticks: number }[];
  };
}

const modules: Record<string, object> = {
  "little-fire": littleFire, breakout, angler, "astro-miner": astroMiner,
  basecamp, "inbox-zero": inboxZero, "powder-run": powderRun,
  "task-force": taskForce, tideglass, wayfinder, workspace,
};

function isModel(value: unknown): value is Model {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<Model>;
  return typeof item.w === "number" && typeof item.d === "number" && typeof item.h === "number"
    && Array.isArray(item.layers) && item.layers[0] instanceof Uint8Array;
}

export function buildCatalogue(): CatalogueEntry[] {
  const entries = littleFireCatalogue();
  for (const [game, module] of Object.entries(modules)) {
    const visit = (value: unknown, path: string[], depth: number): void => {
      if (isModel(value)) {
        const id = `${game}/${path.join("/")}`;
        entries.push({ game, id, group: path[0].replace(/_MODELS?$/, "").replace(/_/g, " "),
          name: path.slice(1).join(" ").replace(/_/g, " ") || path[0].replace(/_MODEL$/, "").replace(/_/g, " "),
          mesh: meshFromModel(value, 1, 1, true) });
      } else if (depth > 0 && value && typeof value === "object" && !(value instanceof Uint8Array)) {
        for (const [key, child] of Object.entries(value)) visit(child, [...path, key], depth - 1);
      }
    };
    for (const [name, value] of Object.entries(module)) visit(value, [name], 3);
  }
  return entries;
}
