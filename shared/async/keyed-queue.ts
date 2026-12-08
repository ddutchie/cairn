/**
 * Runs tasks one at a time per key, in the order they were queued. A failed
 * task does not stop the ones behind it.
 */
export type KeyedQueue = <T>(key: string, run: () => Promise<T>) => Promise<T>;

export function createKeyedQueue(): KeyedQueue {
  const tails = new Map<string, Promise<unknown>>();
  return <T>(key: string, run: () => Promise<T>): Promise<T> => {
    const next = (tails.get(key) ?? Promise.resolve()).catch(() => undefined).then(run);
    tails.set(key, next);
    void next.catch(() => undefined).finally(() => { if (tails.get(key) === next) tails.delete(key); });
    return next;
  };
}
