const BUCKET_SIZE = 120;

type Point = { x: number; y: number };

export function bucketCaveScenery<T extends Point>(items: readonly T[]): Map<number, T[]> {
  const buckets = new Map<number, T[]>();
  for (const item of items) {
    const row = Math.floor(item.y / BUCKET_SIZE);
    const bucket = buckets.get(row);
    if (bucket) bucket.push(item);
    else buckets.set(row, [item]);
  }
  return buckets;
}

/** The cavern runs northward. Read only the strips that overlap the camera's draw range. */
export function* nearbyCaveScenery<T extends Point>(buckets: ReadonlyMap<number, T[]>, y: number, range = 240): IterableIterator<T> {
  const first = Math.floor((y - range) / BUCKET_SIZE);
  const last = Math.floor((y + range) / BUCKET_SIZE);
  for (let row = first; row <= last; row++) {
    const bucket = buckets.get(row);
    if (bucket) yield* bucket;
  }
}

export const CAVE_DRIP_LAND_TICK = 30;

/** Each visible drip has its own repeat interval and offset. */
export function caveDripCycle(tick: number, phase: number): number {
  return (tick + phase) % (190 + (phase * 17) % 157);
}
