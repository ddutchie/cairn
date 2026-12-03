import { Terrain } from "../world/terrain";
import { createRenderHeightSampler } from "../world/render-height";
import { villageGroundAt } from "../systems/village";
import { createLandCellBuilder, createLandMaterial } from "./land-mesh";
import type { TerrainWork, TerrainWorkResult } from "./terrain-work";

function initialize(snapshot: NonNullable<TerrainWork["snapshot"]>) {
  const terrain = Object.assign(new Terrain(snapshot.seed), snapshot.terrain);
  return {
    ground: snapshot.ground,
    height: createRenderHeightSampler(terrain.createGroundSampler()),
    dirt: (x: number, y: number) => terrain.isDirtPath(x, y) ||
      villageGroundAt(snapshot.village, snapshot.fireX, snapshot.fireY, x, y),
    riverCenterY: (x: number) => terrain.riverCenterY(x),
    riverHalfWidth: (x: number) => terrain.riverHalfWidth(x),
  };
}

let world = -1;
let surface: ReturnType<typeof initialize> | undefined;
function build(work: TerrainWork): TerrainWorkResult {
  if (work.snapshot) {
    surface = initialize(work.snapshot);
    world = work.world;
  }
  if (!surface || world !== work.world) throw Error("Terrain snapshot is unavailable");
  const material = createLandMaterial(surface.ground.data, work.material, surface.dirt);
  const cell = createLandCellBuilder(surface.ground, material, surface.height, surface.riverCenterY, surface.riverHalfWidth, null);
  return {
    world, materialKey: work.materialKey,
    cells: work.cells.map(({ x, y, shape, key }) => cell(x, y, shape, key)),
  };
}

const worker = globalThis as typeof globalThis & {
  onmessage?: (event: { data: TerrainWork }) => void;
  postMessage?: (result: TerrainWorkResult | null) => void;
  buildTerrainJSON?: (request: string) => string;
};
if (typeof worker.postMessage === "function") {
  worker.onmessage = event => {
    try { worker.postMessage?.(build(event.data)); }
    catch { worker.postMessage?.(null); }
  };
}
worker.buildTerrainJSON = request => JSON.stringify(build(JSON.parse(request)));
