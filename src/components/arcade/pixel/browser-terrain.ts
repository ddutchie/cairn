import { TERRAIN_WORKER_SOURCE } from "@cairn/shared/arcade/little-fire/passes/terrain-worker-source";
import { createTerrainBackground, type TerrainBackground, type TerrainWorkResult } from "@cairn/shared/arcade/little-fire/passes/terrain-work";

const cleanup = typeof FinalizationRegistry === "function"
  ? new FinalizationRegistry<Worker>(worker => worker.terminate())
  : undefined;

/** The blob is self-contained, including in the offline WKWebView. */
export function createBrowserTerrainBackground(owner: object): TerrainBackground | undefined {
  if (typeof Worker === "undefined" || !cleanup) return undefined;
  const url = URL.createObjectURL(new Blob([TERRAIN_WORKER_SOURCE], { type: "text/javascript" }));
  try {
    const worker = new Worker(url);
    const background = createTerrainBackground(work => worker.postMessage(work));
    worker.onmessage = (event: MessageEvent<TerrainWorkResult | null>) => background.finish(event.data);
    const fail = () => { worker.terminate(); background.finish(null); };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    cleanup.register(owner, worker);
    return background;
  } catch {
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}
