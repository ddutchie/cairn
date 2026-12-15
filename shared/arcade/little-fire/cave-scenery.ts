const BUCKET_SIZE = 120;
const BUCKET_SPAN = 4096;
const BUCKET_BIAS = 2048;

type Point = { x: number; y: number };

function bucketKey(bx: number, by: number): number {
  return (by + BUCKET_BIAS) * BUCKET_SPAN + (bx + BUCKET_BIAS);
}

/** 2D spatial hash for cavern props and lights so wide East/West layouts cull cleanly. */
export function bucketCaveScenery<T extends Point>(items: readonly T[]): Map<number, T[]> {
  const buckets = new Map<number, T[]>();
  for (const item of items) {
    const key = bucketKey(Math.floor(item.x / BUCKET_SIZE), Math.floor(item.y / BUCKET_SIZE));
    const bucket = buckets.get(key);
    if (bucket) bucket.push(item);
    else buckets.set(key, [item]);
  }
  return buckets;
}

const EMPTY: readonly never[] = [];

/** Yield scenery items in the 2D bucket square overlapping `(x ± range, y ± range)`. */
export function nearbyCaveScenery<T extends Point>(buckets: ReadonlyMap<number, T[]>, x: number, y: number, range = 240): Iterable<T> {
  if (!buckets.size) return EMPTY;
  const minBx = Math.floor((x - range) / BUCKET_SIZE);
  const maxBx = Math.floor((x + range) / BUCKET_SIZE);
  const minBy = Math.floor((y - range) / BUCKET_SIZE);
  const maxBy = Math.floor((y + range) / BUCKET_SIZE);
  // Most collision checks touch one bucket. Let the caller iterate its
  // array directly instead of constructing a generator for each prop type.
  if (minBx === maxBx && minBy === maxBy) return buckets.get(bucketKey(minBx, minBy)) ?? EMPTY;
  return scanBuckets(buckets, minBx, maxBx, minBy, maxBy);
}

function scanBuckets<T>(buckets: ReadonlyMap<number, T[]>, minBx: number, maxBx: number, minBy: number, maxBy: number): T[] {
  const out: T[] = [];
  for (let by = minBy; by <= maxBy; by++) {
    const row = (by + BUCKET_BIAS) * BUCKET_SPAN + BUCKET_BIAS;
    for (let bx = minBx; bx <= maxBx; bx++) {
      const bucket = buckets.get(row + bx);
      if (bucket) {
        for (let i = 0; i < bucket.length; i++) out.push(bucket[i]);
      }
    }
  }
  return out;
}

export const CAVE_DRIP_LAND_TICK = 30;

/** Each visible drip has its own repeat interval and offset. */
export function caveDripCycle(tick: number, phase: number): number {
  return (tick + phase) % (190 + (phase * 17) % 157);
}
