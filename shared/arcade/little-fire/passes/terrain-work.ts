import type { BakedGround } from "../ground";
import type { Village } from "../systems/village";
import type { Terrain } from "../world/terrain";
import type { CachedLandCell, LandMaterial } from "./land-mesh";

export interface TerrainShape {
  seed: number;
  terrain: Pick<Terrain, "roads" | "riverBaseY" | "riverSlope" | "riverPhase1" | "riverPhase2" | "riverAmp1" | "riverAmp2" | "zoneCenters">;
  village: Village | null;
  fireX: number;
  fireY: number;
}

export interface TerrainWork {
  world: number;
  materialKey: string;
  material: LandMaterial;
  snapshot?: TerrainShape & { ground: Pick<BakedGround, "data" | "corner"> };
  cells: { x: number; y: number; shape: number; key: number }[];
}

export interface TerrainWorkResult {
  world: number;
  materialKey: string;
  cells: CachedLandCell[];
}

export interface TerrainBackground {
  submit(work: TerrainWork): boolean;
  take(): TerrainWorkResult | null;
  readonly busy: boolean;
  readonly failed: boolean;
}

/** One job in flight per renderer. Results are adopted at the start of a frame. */
export function createTerrainBackground(send: (work: TerrainWork) => void) {
  let busy = false, failed = false, result: TerrainWorkResult | null = null;
  return {
    get busy() { return busy; },
    get failed() { return failed; },
    submit(work: TerrainWork): boolean {
      if (busy || failed) return false;
      busy = true;
      try { send(work); return true; }
      catch { this.finish(null); return false; }
    },
    finish(value: TerrainWorkResult | null) {
      busy = false;
      if (!value) failed = true;
      result = value;
    },
    take() {
      const value = result;
      result = null;
      return value;
    },
  };
}
