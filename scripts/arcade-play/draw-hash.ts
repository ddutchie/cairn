/**
 * Hashes what an arcade renderer draws: every 2D painter call, the framebuffer
 * and the GPU draw records. Shared by `fingerprint.ts` and `realms.ts`.
 */
import type { PixelBackend } from "@cairn/shared/arcade/pixel/painter";

/** The framebuffer fields the GPU path records instead of rasterizing. */
interface GpuFb {
  buf32: Uint32Array;
  gpuOnly: boolean;
  record: unknown[] | null;
  gpuRecordArr: unknown[];
  gpuBlooms: unknown; gpuOverlays: unknown; gpuBillboards: unknown; gpuSpot: unknown;
  gpuGrass?: Float32Array; gpuGrassCount: number; gpuGrassWind: unknown;
  gpuStatic?: { version: number; records: unknown[] };
}

/** One running hash. `onFrame` runs before each draw, so a script can advance its pinned clock. */
export function drawHasher(onFrame: () => void) {
  let sh = 0x811c9dc5;
  const text = (str: string) => {
    for (let i = 0; i < str.length; i++) sh = Math.imul(sh ^ str.charCodeAt(i), 0x01000193) >>> 0;
  };
  const f64 = new Float64Array(1), f64bits = new Uint32Array(f64.buffer);
  const mixVal = (v: unknown, depth = 0): void => {
    if (typeof v === "number") {
      f64[0] = v;
      sh = Math.imul(sh ^ f64bits[0], 0x01000193) >>> 0;
      sh = Math.imul(sh ^ f64bits[1], 0x01000193) >>> 0;
    } else if (typeof v === "string") text(v);
    else if (typeof v === "boolean") mixVal(v ? 1 : 0);
    else if (v && typeof v === "object" && depth <= 4) {
      if (ArrayBuffer.isView(v)) {
        const a = v as unknown as ArrayLike<number>;
        for (let i = 0; i < a.length; i += 3) mixVal(a[i]);
      } else for (const k in v) mixVal((v as Record<string, unknown>)[k], depth + 1);
    }
  };
  /** A surface that hashes every painter call and its arguments. */
  const tracing = {
    createSurface(width: number, height: number) {
      const base: Record<string, unknown> = {
        W: width, H: height, resize() {}, snapshot: () => 1, toImage: () => null,
        clipRect(x: number, y: number, w: number, hh: number, fn: () => void) { text(`clip${x},${y},${w},${hh}`); fn(); },
      };
      return new Proxy(base, {
        get: (t, k: string) => (k in t ? t[k] : (...a: unknown[]) => {
          // Class instances (the framebuffer, images) are hashed on their own or
          // are backend handles, so a call records only their class name.
          text(k + JSON.stringify(a, (_k, v) => (ArrayBuffer.isView(v) ? (v as Uint8Array).length
            : v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) !== Object.prototype ? (v as object).constructor.name : v)));
        }),
      });
    },
    makeImage: () => ({}),
    makeAtlas: (model: unknown) => ({ model, image: {}, shadow: {} }),
  } as unknown as PixelBackend<unknown, number>;

  const draws: Record<string, number> = {};
  const staticHashed = new WeakMap<object, number>();
  let gpuFrames = 0;
  /** Draw one frame in GPU-record mode and hash the framebuffer, every 4th frame's GPU records too (or this one's, with `allRecords`). */
  const drawScreen = (name: string, ren: { draw(alpha?: number): unknown }, allRecords = false) => {
    onFrame();
    const fb = (ren as unknown as { fb?: GpuFb }).fb;
    if (fb) {
      fb.gpuOnly = true;
      fb.record = fb.gpuRecordArr;
      fb.record.length = 0;
    }
    ren.draw(0);
    if (fb) {
      for (let k = 0; k < fb.buf32.length; k += 5) sh = Math.imul(sh ^ fb.buf32[k], 0x01000193) >>> 0;
      if (gpuFrames++ % 4 === 0 || allRecords) {
        mixVal(fb.record); mixVal(fb.gpuBlooms); mixVal(fb.gpuOverlays); mixVal(fb.gpuBillboards);
        // Every third blade, all six of its fields (x, y, z, scale, yaw, isReed).
        const grass = fb.gpuGrass;
        if (grass) for (let b = 0; b < fb.gpuGrassCount; b += 3) for (let k = b * 6; k < b * 6 + 6; k++) mixVal(grass[k]);
        mixVal(fb.gpuGrassCount); mixVal(fb.gpuGrassWind);
        mixVal(fb.gpuStatic?.version); mixVal(fb.gpuStatic?.records.length); mixVal(fb.gpuSpot);
        // Static terrain is uploaded once per version, so its records are hashed once per version too.
        const stat = fb.gpuStatic;
        if (stat && staticHashed.get(fb) !== stat.version) {
          staticHashed.set(fb, stat.version);
          for (const rec of stat.records) mixVal(rec);
        }
      }
    }
    draws[name] = (draws[name] ?? 0) + 1;
  };

  /** The hash so far, and start over. */
  const take = () => {
    const out = sh.toString(16);
    sh = 0x811c9dc5;
    return out;
  };
  return { text, mixVal, tracing, drawScreen, draws, take };
}
