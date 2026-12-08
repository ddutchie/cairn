import type { TodayDayBlock } from "../../shared/today/brief";

/**
 * Rows for the Today day strip. Meetings that overlap go on separate rows, one
 * under another, so a clash is visible instead of one block hiding another.
 * Free blocks always sit on row 0: they only fill time with no meeting, so they
 * never overlap one.
 *
 * Greedy interval partitioning: each meeting (by start time) takes the first
 * row whose last meeting has ended, which uses the fewest rows possible.
 */
export interface LaneLayout {
  /** Row per block, same order as the input. */
  lane: number[];
  /** Number of rows (at least 1). */
  lanes: number;
  /** For each block, the indexes of the meetings it overlaps (empty for free blocks). */
  clashes: number[][];
  /** Meetings that overlap at least one other. */
  clashCount: number;
}

export function layoutDayLanes(blocks: readonly Pick<TodayDayBlock, "kind" | "start" | "end">[]): LaneLayout {
  const lane = blocks.map(() => 0);
  const clashes: number[][] = blocks.map(() => []);
  const meetings = blocks
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => b.kind === "meeting")
    .sort((x, y) => x.b.start - y.b.start || x.b.end - y.b.end);

  const laneEnds: number[] = [];
  for (const { b, i } of meetings) {
    let row = laneEnds.findIndex((end) => end <= b.start);
    if (row === -1) row = laneEnds.length;
    laneEnds[row] = b.end;
    lane[i] = row;
  }

  for (let a = 0; a < meetings.length; a++) {
    for (let c = a + 1; c < meetings.length && meetings[c].b.start < meetings[a].b.end; c++) {
      if (meetings[c].b.end <= meetings[a].b.start) continue;
      clashes[meetings[a].i].push(meetings[c].i);
      clashes[meetings[c].i].push(meetings[a].i);
    }
  }

  return {
    lane,
    lanes: Math.max(1, laneEnds.length),
    clashes,
    clashCount: clashes.filter((c) => c.length > 0).length,
  };
}
