/**
 * Where everything in the office goes. Pure and deterministic, so the sim can
 * hit-test exactly what the renderer draws.
 *
 * The office is one room for the whole workspace, seen from above at a slant
 * (voxel models stack upward on screen). The back wall carries the windows,
 * the clock and the "done this week" board; each project gets a desk on the
 * floor, its paper pile as tall as its open tasks and its book pile as tall as
 * its notes. Clicking a desk opens that project: its board, or its notes.
 */

import { clip } from "../pixel/font";
import type { OfficeCard, OfficeProject } from "./data";
import { CONTRACTOR } from "./data";
import { inRect, type Rect } from "../pixel/ui";
export { inRect, type Rect };

export interface Pt {
  x: number;
  y: number;
}

/** What a click opens. */
export interface Ref {
  type: "task" | "note";
  id: string;
}

// ── The floor ──────────────────────────────────────────────────────────

/** Back wall height (windows, clock, done board). */
export const WALL_H = 34;
export const CELL_W = 68;
/**
 * A desk's reach above and below its centre at k=1 (model scale 2): the tallest
 * pile above, the chair and name tag below. The tag is text, so it doesn't scale.
 */
export const DESK_UP = 34;
export const DESK_DOWN = 22;
export const TAG_H = 9;
export const deskHeight = (k: number) => Math.round((DESK_UP + DESK_DOWN) * k) + TAG_H;
/** Floor kept clear of desks under the back wall's props. */
export const BACK_GAP = 8;
/** Floor kept clear along the front for the planters and the robot's pad. */
export const FRONT_STRIP = 44;
/** Desk footprint on screen (voxel model at k=2). */
export const DESK_PX_W = 40;
export const DESK_PX_D = 18;
/** The sofa's footprint in voxels. */
export const SOFA_W = 46;
export const SOFA_D = 14;

export interface Desk {
  project: OfficeProject;
  /** Index into the office's projects. */
  index: number;
  /** Ground centre of the desk. */
  cx: number;
  cy: number;
  /** Click area: the desk, its piles and the name tag under it. */
  hit: Rect;
  /** Where its main worker sits (in front of the desk, facing it). */
  seat: Pt;
  /** Where a second worker stands, beside the desk. */
  side: Pt;
  /** Who sits here (null: nobody in progress), and who stands beside. */
  holder: string | null;
  visitor: string | null;
  /** Pile heights in voxels, from the counts. */
  paper: number;
  books: number;
}

export interface FloorLayout {
  w: number;
  h: number;
  /** Model scale: 2 normally, 3 when few desks leave room to show them larger. */
  zoom: number;
  desks: Desk[];
  page: number;
  pageCount: number;
  /** Desks a full page holds (the last page may hold fewer). */
  perPage: number;
  wall: Rect;
  doneBoard: Rect;
  /** The wall clock, hung above the bin. */
  clock: Pt;
  windows: Rect[];
  coffee: Pt;
  cooler: Pt;
  /** The paper bin: tossed balls score in it, misses land on the floor for the robot. */
  bin: Pt;
  /** The printer, right of the done board: new notes print here. */
  printer: Pt;
  /** The office cairn: a stack of stones on the front strip, between the robot's pad and the cooler. */
  cairn: Pt;
  /** The light switch on the back wall, left of the first window. */
  lightSwitch: Rect;
  /** Planters stand along the back wall, in front of the windows first. */
  plants: Pt[];
  /** A rug on the spare floor below the desks, when there is a lot of it. */
  rug: Rect | null;
  /** The sofa and lamp on that rug: `seats` are where people rest, `front` where they stand up to. */
  lounge: { sofa: Pt; lamp: Pt; seats: { at: Pt; front: Pt }[] } | null;
  /** Errand spots: where a worker stands to use each machine. */
  spots: Spot[];
  /** The manager's hidden sliding door in the left wall (only drawn open while he peeks). */
  manager: Rect;
  /** Woven floormats on the floorboards: his tap target, and the janitor closet's. */
  managerMat: Rect;
  janitorMat: Rect;
  /** The main entrance in the right wall: the day crew streams out at dusk and back in at dawn. */
  entry: Rect;
  /** Its woven EXIT mat on the floorboards. */
  entryMat: Rect;
}

/** Half the width of the cairn's raked-sand tray. */
export const CAIRN_TRAY = 17;

export type SpotKind = "coffee" | "cooler" | "printer" | "cairn";

export interface Spot {
  kind: SpotKind;
  at: Pt;
}

/** Voxel layers for `n` items: one per item up to 4, then one per two, capped. */
export const pileHeight = (n: number, cap = 10): number => (n <= 0 ? 0 : Math.min(cap, n <= 4 ? n : 4 + Math.ceil((n - 4) / 2)));

/**
 * Who works where. Each person sits at the project where they hold the most
 * cards in progress (ties: the earlier desk); a second person on the same
 * project stands beside it. Unassigned work in progress brings the contractor.
 */
export function staff(projects: readonly OfficeProject[]): { holder: string | null; visitor: string | null }[] {
  const count = new Map<string, number[]>();
  projects.forEach((p, i) => {
    for (const c of p.cards) {
      if (c.zone !== "doing" || !c.assignee) continue;
      const row = count.get(c.assignee) ?? projects.map(() => 0);
      row[i]++;
      count.set(c.assignee, row);
    }
  });
  const out = projects.map(() => ({ holder: null as string | null, visitor: null as string | null }));
  // Busiest people pick first so a desk goes to whoever is most on it.
  const people = [...count.entries()].sort((a, b) => Math.max(...b[1]) - Math.max(...a[1]) || a[0].localeCompare(b[0]));
  for (const [who, row] of people) {
    const order = row
      .map((n, i) => [n, i] as const)
      .filter(([n]) => n > 0)
      .sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (const [, i] of order) {
      if (!out[i].holder) {
        out[i].holder = who;
        break;
      }
      if (!out[i].visitor) {
        out[i].visitor = who;
        break;
      }
    }
  }
  projects.forEach((p, i) => {
    if (!out[i].holder && p.cards.some((c) => c.zone === "doing" && !c.assignee)) out[i].holder = CONTRACTOR;
  });
  // Ambient / backlog fallback when zero cards are in progress workspace-wide.
  if (projects.every((p) => !p.cards.some((c) => c.zone === "doing"))) {
    const backlogCount = new Map<string, number[]>();
    projects.forEach((p, i) => {
      for (const c of p.cards) {
        if (c.zone === "done" || !c.assignee) continue;
        const row = backlogCount.get(c.assignee) ?? projects.map(() => 0);
        row[i]++;
        backlogCount.set(c.assignee, row);
      }
    });
    const backlogPeople = [...backlogCount.entries()].sort((a, b) => Math.max(...b[1]) - Math.max(...a[1]) || a[0].localeCompare(b[0]));
    for (const [who, row] of backlogPeople) {
      const order = row
        .map((n, i) => [n, i] as const)
        .filter(([n]) => n > 0)
        .sort((a, b) => b[0] - a[0] || a[1] - b[1]);
      for (const [, i] of order) {
        if (!out[i].holder) {
          out[i].holder = who;
          break;
        }
        if (!out[i].visitor) {
          out[i].visitor = who;
          break;
        }
      }
    }
    const candidates = projects
      .map((p, i) => ({ i, weight: p.cards.length * 2 + p.notes.length }))
      .filter(({ i, weight }) => !out[i].holder && weight > 0)
      .sort((a, b) => b.weight - a.weight || a.i - b.i)
      .slice(0, 3);
    for (const { i } of candidates) out[i].holder = CONTRACTOR;
  }
  return out;
}

export function layoutFloor(projects: readonly OfficeProject[], w: number, h: number, page: number, extraPlants = 0): FloorLayout {
  w = Math.max(160, Math.floor(w));
  h = Math.max(150, Math.floor(h));
  const floorTop = WALL_H + 10;
  const left = 16;
  const right = w - 16;
  // Desks stand between the back wall's props and the front strip.
  const deskTop = floorTop + BACK_GAP;
  const frontStrip = Math.min(FRONT_STRIP, h - deskTop - deskHeight(1));
  const room = h - frontStrip - deskTop;
  // Bigger desks when the workspace is small enough to fit them.
  const fit = (z: number) => {
    const k = z / 2;
    const maxCols = Math.max(1, Math.floor((right - left) / (CELL_W * k)));
    const maxRows = Math.max(1, Math.floor(room / deskHeight(k)));
    return { z, k, maxCols, maxRows, per: maxCols * maxRows };
  };
  const big = fit(3);
  const g = room >= deskHeight(big.k) && projects.length <= big.per ? big : fit(2);
  const { k, maxCols, maxRows } = g;
  const perPage = g.per;
  const pageCount = Math.max(1, Math.ceil(projects.length / perPage));
  const pg = Math.min(Math.max(0, page), pageCount - 1);
  const list = projects.slice(pg * perPage, (pg + 1) * perPage);
  // As few rows as fit, spread over the floor and centred in it.
  const n = Math.max(1, list.length);
  const rows = Math.min(maxRows, Math.max(1, Math.ceil(n / maxCols)));
  const cols = Math.min(maxCols, Math.ceil(n / rows));
  const stepX = Math.floor((right - left) / cols);
  const tall = deskHeight(k);
  const stepY = Math.min(tall + Math.round(20 * k), Math.floor(room / rows));
  // A floor with plenty to spare keeps the desks near the wall and lays a rug in the room left below.
  const spare = room - rows * stepY;
  const lounge = spare >= 56;
  const y0 = deskTop + Math.max(0, Math.floor(spare * (lounge ? 0.2 : 0.5)));
  const rugY = y0 + rows * stepY + 6;
  const rugH = Math.min(70, h - frontStrip - rugY - 4);
  const rugW = Math.min(160, w - 64);
  const rug = lounge && rugH >= 30 ? { x: Math.floor((w - rugW) / 2), y: rugY, w: rugW, h: rugH } : null;
  // The sofa is as big as the people at this zoom; the cat keeps the rug's left end.
  const sofa = rug ? { x: rug.x + (rug.w >> 1), y: rug.y + 16 } : null;
  const loungeAt = sofa && {
    sofa,
    lamp: { x: sofa.x + Math.round((SOFA_W / 2) * k) + 9, y: sofa.y + 2 },
    seats: [-1, 1].map((d) => {
      const x = sofa.x + Math.round(d * 9.5 * k);
      return { at: { x, y: sofa.y + Math.round(2 * k) }, front: { x, y: sofa.y + Math.round((SOFA_D / 2) * k) + 8 } };
    }),
  };
  const crew = staff(projects);
  const desks: Desk[] = list.map((p, j) => {
    const i = pg * perPage + j;
    // A short last row sits in the middle, not to one side.
    const inRow = Math.floor(j / cols) === rows - 1 ? list.length - cols * (rows - 1) : cols;
    const cx = left + Math.floor(((cols - inRow) * stepX) / 2) + (j % cols) * stepX + Math.floor(stepX / 2);
    const cy = y0 + Math.floor(j / cols) * stepY + Math.max(0, Math.floor((stepY - tall) / 2)) + Math.round(DESK_UP * k);
    const dw = DESK_PX_W * k;
    return {
      project: p,
      index: i,
      cx,
      cy,
      hit: { x: cx - dw / 2 - 3, y: cy - 30 * k, w: dw + 6, h: 50 * k },
      seat: { x: cx, y: cy + Math.round(14 * k) },
      side: { x: cx + Math.round(dw / 2 + 7 * k), y: cy + Math.round(6 * k) },
      holder: crew[i].holder,
      visitor: crew[i].visitor,
      paper: pileHeight(p.cards.length),
      books: pileHeight(p.notes.length, 8),
    };
  });
  // The coffee machine and the water cooler stand in the bottom-right corner, on the front strip.
  const coffee = { x: right - 6, y: h - 13 };
  const cooler = { x: right - 30, y: h - 13 };
  // The done board carries DONE this week and the OVERDUE count.
  const doneBoard = { x: Math.floor(w / 2) - 31, y: 4, w: 62, h: 28 };
  // The paper bin stands against the wall, left of the done board; the printer right of it.
  const bin = { x: doneBoard.x - 12, y: floorTop + 2 };
  const printer = { x: doneBoard.x + doneBoard.w + 12, y: floorTop + 2 };
  const clock = { x: bin.x, y: 15 };
  const front = (x: number) => ({ x, y: h - 12 });
  // Centred in the free strip between the robot's pad (x ≤ 31) and the cooler's two talkers.
  const cairn = { x: Math.round((44 + cooler.x - 54) / 2), y: h - 13 };
  const spots: Spot[] = [
    { kind: "coffee", at: front(coffee.x - 12) },
    { kind: "cooler", at: front(cooler.x - 12) },
    { kind: "printer", at: { x: printer.x, y: printer.y + 6 } },
    // They stand at the sand garden's edge, not on the raked sand.
    { kind: "cairn", at: front(cairn.x - CAIRN_TRAY - 4) },
  ];
  // Windows fill the wall either side of the clock and the done board, smaller on a narrow wall.
  const windows: Rect[] = [];
  const fitWindows = (from: number, to: number) => {
    const span = to - from;
    // A phone's wall left of the clock is only ~20px: a narrow window still fits there.
    const ww = span >= 100 ? 30 : span >= 22 ? 22 : 16;
    const gap = ww === 30 ? 16 : ww === 22 ? 10 : 8;
    const n = Math.floor((span + gap) / (ww + gap));
    let x = from + Math.floor((span - (n * ww + (n - 1) * gap)) / 2);
    for (let i = 0; i < n; i++, x += ww + gap) windows.push({ x, y: 6, w: ww, h: 20 });
  };
  // Room for the clock as a small flip clock too (34px wide, hung a little left of the bin).
  // The light switch ends at x 8, the flip clock's housing starts at clock.x - 23.
  fitWindows(10, clock.x - 25);
  const leftWindows = windows.length;
  fitWindows(doneBoard.x + doneBoard.w + 6, w - 10);
  // Planters in front of the windows (the corner plant first), then in the gaps along the wall.
  // Never in front of the done board (a tall plant hides its numbers), and clear of the bin and printer.
  const slots: number[] = [];
  const free = (x: number) =>
    x > left - 4 &&
    x < right + 4 &&
    (x < doneBoard.x - 8 || x > doneBoard.x + doneBoard.w + 8) &&
    [bin.x, printer.x].every((a) => Math.abs(a - x) >= 18) &&
    slots.every((q) => Math.abs(q - x) >= 22);
  // Windows alternate sides, outermost first, so a few planters spread across the room.
  const lefts = windows.slice(0, leftWindows), rights = windows.slice(leftWindows).reverse();
  const order: Rect[] = [];
  for (let i = 0; i < Math.max(lefts.length, rights.length); i++) {
    if (lefts[i]) order.push(lefts[i]);
    if (rights[i]) order.push(rights[i]);
  }
  for (const win of order) {
    const x = Math.round(win.x + win.w / 2);
    if (free(x)) slots.push(x);
  }
  for (let x = left; x <= right; x += 9) if (free(x)) slots.push(x);
  const plants = slots.slice(0, 1 + Math.max(0, Math.min(6, Math.floor(extraPlants)))).map((x) => ({ x, y: floorTop - 2 }));
  const lightSwitch = { x: 3, y: 12, w: 5, h: 8 };
  // The manager's hidden sliding door halfway down the side wall, clear of
  // the desks (which start at `left`). When shut it is only a seam in the
  // wall; a woven mat on the floorboards marks the spot and is the tap
  // target. The janitor's closet gets the same treatment above the floor's
  // bottom edge (clear of the robot's pad), where he comes in after dark.
  const my = Math.max(WALL_H + 8, Math.round(h * 0.52) - 14);
  const manager = { x: 0, y: my, w: 10, h: 28 };
  const managerMat = { x: 8, y: my + 10, w: 16, h: 8 };
  // Clear of the closet door, which stands open at night, and of the robot on its pad.
  const janitorMat = { x: 9, y: Math.max(h - 62, my + 34), w: 16, h: 8 };
  // The main entrance in the right wall, mid-floor: desks never reach the
  // wall, so the doorway and its mat stay clear on any screen size.
  const entry = { x: w - 10, y: WALL_H + 44, w: 10, h: 30 };
  const entryMat = { x: w - 28, y: WALL_H + 55, w: 18, h: 8 };
  return { w, h, zoom: g.z, desks, page: pg, pageCount, perPage, wall: { x: 0, y: 0, w, h: WALL_H }, doneBoard, clock, windows, coffee, cooler, bin, printer, cairn, lightSwitch, plants, rug, lounge: loungeAt, spots, manager, managerMat, janitorMat, entry, entryMat };
}

/**
 * A walk that goes around desks instead of through them, for every walker in
 * the office. Breadth-first search on a coarse grid over the room, `blocks`
 * as inflated footprints rebuilt from the placed rectangles on every trip,
 * with no corner-cutting; straight when the line is clear. Returns waypoints
 * in floor coords, ending at (or beside, when blocked) `b`.
 */
export function routeFree(a: Pt, b: Pt, blocks: Rect[], w: number, h: number, cell = 10): Pt[] {
  const clear = (x: number, y: number) => !blocks.some((r) => x >= r.x - 5 && x < r.x + r.w + 5 && y >= r.y - 5 && y < r.y + r.h + 5);
  const nx = Math.max(1, Math.ceil(w / cell)), ny = Math.max(1, Math.ceil(h / cell));
  const gx = (x: number) => Math.max(0, Math.min(nx - 1, Math.floor(x / cell)));
  const gy = (y: number) => Math.max(0, Math.min(ny - 1, Math.floor(y / cell)));
  const cellBlocked = (ix: number, iy: number) => !clear(ix * cell + cell / 2, iy * cell + cell / 2);
  // Snap a blocked endpoint to the nearest free cell (the robot tidies from beside the desk).
  const snap = (ix: number, iy: number): [number, number] => {
    if (!cellBlocked(ix, iy)) return [ix, iy];
    const gx = ix * cell + cell / 2, gy = iy * cell + cell / 2;
    for (let r = 1; r < 8; r++) {
      let best: [number, number] | null = null;
      let bd = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = ix + dx, y = iy + dy;
          if (x < 0 || y < 0 || x >= nx || y >= ny || cellBlocked(x, y)) continue;
          const dd = Math.hypot(x * cell + cell / 2 - gx, y * cell + cell / 2 - gy);
          if (dd < bd) {
            bd = dd;
            best = [x, y];
          }
        }
      }
      if (best) return best;
    }
    return [ix, iy];
  };
  const [sx, sy] = snap(gx(a.x), gy(a.y));
  const [tx, ty] = snap(gx(b.x), gy(b.y));
  // Stop on the exact point when it is clear; otherwise stop beside it (pickup needs no contact).
  const goal: Pt = clear(b.x, b.y) ? { x: b.x, y: b.y } : { x: tx * cell + cell / 2, y: ty * cell + cell / 2 };
  const seesClear = (from: Pt, to: Pt): boolean => {
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    for (let d = 1; d < dist; d += 1) {
      const f = d / dist;
      if (!clear(from.x + (to.x - from.x) * f, from.y + (to.y - from.y) * f)) return false;
    }
    return true;
  };
  if (seesClear({ x: a.x, y: a.y }, goal)) return [{ x: Math.round(goal.x), y: Math.round(goal.y) }];
  const key = (x: number, y: number) => y * nx + x;
  const prev = new Map<number, number>();
  const seen = new Set<number>([key(sx, sy)]);
  const queue: [number, number][] = [[sx, sy]];
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  while (queue.length) {
    const [cx, cy] = queue.shift()!;
    if (cx === tx && cy === ty) break;
    for (const [dx, dy] of DIRS) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= nx || y >= ny || seen.has(key(x, y)) || cellBlocked(x, y)) continue;
      // No cutting corners through a blocked cell.
      if (dx !== 0 && dy !== 0 && (cellBlocked(cx + dx, cy) || cellBlocked(cx, cy + dy))) continue;
      seen.add(key(x, y));
      prev.set(key(x, y), key(cx, cy));
      queue.push([x, y]);
    }
  }
  if (!seen.has(key(tx, ty))) {
    // Unreachable goal (sealed behind furniture): stop at the explored cell
    // nearest to it instead of cutting a straight line through the blockage.
    let bx = sx, by = sy;
    let bd = Math.hypot(tx - sx, ty - sy);
    for (const k of seen) {
      const ix = k % nx, iy = Math.floor(k / nx);
      const dd = Math.hypot(tx - ix, ty - iy);
      if (dd < bd) {
        bd = dd;
        bx = ix;
        by = iy;
      }
    }
    const back: [number, number][] = [[bx, by]];
    for (let k = key(bx, by); k !== key(sx, sy); k = prev.get(k)!) back.push([k % nx, Math.floor(k / nx)]);
    back.reverse();
    return back.map(([ix, iy]) => ({ x: Math.round(ix * cell + cell / 2), y: Math.round(iy * cell + cell / 2) }));
  }
  const cells: [number, number][] = [[tx, ty]];
  for (let k = key(tx, ty); k !== key(sx, sy); k = prev.get(k)!) cells.push([k % nx, Math.floor(k / nx)]);
  cells.reverse();
  // String-pulling: from each anchor, jump to the furthest cell centre (or
  // the goal) with a verified-clear line, so every emitted leg is checked.
  const pts = cells.map(([ix, iy]) => ({ x: ix * cell + cell / 2, y: iy * cell + cell / 2 }));
  const chain = [...pts, goal];
  const out: Pt[] = [];
  let anchor = { x: a.x, y: a.y };
  let i = 0;
  while (i < chain.length) {
    let j = chain.length - 1;
    while (j > i && !seesClear(anchor, chain[j])) j--;
    const p = chain[j];
    out.push({ x: Math.round(p.x), y: Math.round(p.y) });
    anchor = { x: p.x, y: p.y };
    i = j + 1;
  }
  return out;
}

// ── A desk, opened: the project's board or its notes ──────────────────

export type DeskTab = "board" | "notes";

export interface Sticky extends Rect {
  card: OfficeCard;
}

export interface BoardColumnBox extends Rect {
  name: string;
  count: number;
  done: boolean;
  stickies: Sticky[];
  /** Cards that didn't fit, shown as "+N". */
  more: number;
}

export interface NoteRow extends Rect {
  ref: Ref;
  title: string;
  pinned: boolean;
}

export interface DeskView {
  area: Rect;
  columns: BoardColumnBox[];
  /** Columns past the right edge (narrow screens). */
  hiddenColumns: number;
  notes: NoteRow[];
  notesPage: number;
  notesPages: number;
}

export const STICKY_H = 12;
export const COL_HEAD = 13;
const COL_GAP = 5;
export const NOTE_ROW_H = 11;
const NOTE_COL_W = 128;

export function layoutDesk(p: OfficeProject, area: Rect, notesPage: number, doneCount = p.doneThisWeek): DeskView {
  // Board: one column per board column (done columns show the week's count, not cards).
  const cols = p.columns.length ? p.columns : [{ id: "", name: "OPEN", zone: "backlog" as const }];
  const minW = 44;
  const fits = Math.max(1, Math.min(cols.length, Math.floor((area.w + COL_GAP) / (minW + COL_GAP))));
  const cw = Math.floor((area.w - COL_GAP * (fits - 1)) / fits);
  const columns: BoardColumnBox[] = cols.slice(0, fits).map((c, i) => {
    const x = area.x + i * (cw + COL_GAP);
    const done = c.zone === "done";
    const cards = done ? [] : p.cards.filter((k) => !c.id || k.columnId === c.id);
    const room = Math.max(0, Math.floor((area.h - COL_HEAD - 6) / (STICKY_H + 2)));
    const shown = cards.length > room ? Math.max(0, room - 1) : cards.length;
    return {
      x,
      y: area.y,
      w: cw,
      h: area.h,
      name: c.name,
      count: done ? doneCount : cards.length,
      done,
      stickies: cards.slice(0, shown).map((card, k) => ({ card, x: x + 3, y: area.y + COL_HEAD + 3 + k * (STICKY_H + 2), w: cw - 6, h: STICKY_H })),
      more: cards.length - shown,
    };
  });
  // Notes: rows in as many columns as fit, paged.
  const ncols = Math.max(1, Math.floor((area.w + 8) / (NOTE_COL_W + 8)));
  const nrows = Math.max(1, Math.floor((area.h - 16) / NOTE_ROW_H));
  const per = ncols * nrows;
  const notesPages = Math.max(1, Math.ceil(p.notes.length / per));
  const np = Math.min(Math.max(0, notesPage), notesPages - 1);
  const colW = Math.floor((area.w - 8 * (ncols - 1)) / ncols);
  const notes: NoteRow[] = p.notes.slice(np * per, (np + 1) * per).map((n, i) => ({
    x: area.x + Math.floor(i / nrows) * (colW + 8),
    y: area.y + 4 + (i % nrows) * NOTE_ROW_H,
    w: colW,
    h: NOTE_ROW_H - 1,
    ref: { type: "note", id: n.id },
    title: n.title,
    pinned: n.pinned,
  }));
  return { area, columns, hiddenColumns: cols.length - fits, notes, notesPage: np, notesPages };
}

// ── The week wall (calendar mode) ────────────────────────────────────

export interface WeekPin extends Rect {
  ref: Ref;
  /** The title as it fits the card: two lines when the day has room. */
  lines: string[];
  title: string;
  accent: string;
  priority: "low" | "medium" | "high" | "urgent";
}

export interface WeekCol {
  key: string;
  label: string;
  isToday: boolean;
  isWeekend: boolean;
  rect: Rect;
  head: Rect;
  pins: WeekPin[];
  more: number;
}

export interface WeekTray {
  rect: Rect;
  pins: WeekPin[];
  more: number;
}

export interface WeekView {
  area: Rect;
  cols: WeekCol[];
  tray: WeekTray;
  narrow: boolean;
  dayOffset: number;
  dayCount: number;
}

export const WEEK_PIN_H = 10;
/** What a second line of title adds. */
export const WEEK_PIN_LINE = 7;

/** A week card's title: clear of the priority strip on its left and the project dot on its right. */
function pinLines(title: string, w: number, max: number): string[] {
  const chars = Math.max(1, Math.floor((w - 9) / 4));
  if (title.length <= chars || max < 2) return [clip(title, chars)];
  // Break between words where there is one; the second line runs under the dot.
  const cut = title.lastIndexOf(" ", chars);
  const at = cut > 0 ? cut : chars;
  return [title.slice(0, at), clip(title.slice(at).trimStart(), Math.max(1, Math.floor((w - 6) / 4)))];
}

/** Seven day cork boards across the top two thirds (or 3 on narrow phones), the red overdue tray along the bottom. */
export function layoutWeek(
  days: { key: string; label: string; isToday: boolean; isWeekend: boolean; cards: { ref: Ref; title: string; accent: string; priority: WeekPin["priority"] }[] }[],
  overdue: { ref: Ref; title: string; accent: string; priority: WeekPin["priority"] }[],
  area: Rect,
  dayOffset = 0,
): WeekView {
  const gap = 4;
  const trayH = Math.max(30, Math.round(area.h * 0.24));
  const topH = area.h - trayH - gap;
  const narrow = area.w < 280;
  const dayCount = narrow ? Math.min(3, days.length) : days.length;
  const offset = narrow ? Math.max(0, Math.min(Math.max(0, days.length - dayCount), dayOffset)) : 0;
  const visible = days.slice(offset, offset + dayCount);
  const cw = Math.floor((area.w - gap * Math.max(0, visible.length - 1)) / Math.max(1, visible.length));
  const cols: WeekCol[] = visible.map((d, i) => {
    const x = area.x + i * (cw + gap);
    const rect = { x, y: area.y, w: cw, h: topH };
    const head = { x, y: area.y, w: cw, h: 11 };
    const room = Math.max(0, Math.floor((topH - 11 - 4) / (WEEK_PIN_H + 2)));
    const shown = d.cards.slice(0, Math.max(0, room - (d.cards.length > room ? 1 : 0)));
    // Long titles take a second line, unless that would push cards off the day.
    const roomy = shown.length === d.cards.length && shown.length * (WEEK_PIN_H + WEEK_PIN_LINE + 2) <= topH - 11 - 4;
    let py = area.y + 11 + 2;
    const pins = shown.map((c) => {
      const lines = pinLines(c.title, cw - 4, roomy ? 2 : 1);
      const pin = { ...c, lines, x: x + 2, y: py, w: cw - 4, h: WEEK_PIN_H + (lines.length - 1) * WEEK_PIN_LINE };
      py += pin.h + 2;
      return pin;
    });
    return {
      ...d,
      rect,
      head,
      pins,
      more: d.cards.length - shown.length,
    };
  });
  const tray = { x: area.x, y: area.y + topH + gap, w: area.w, h: trayH };
  const perRow = Math.max(1, Math.floor((tray.w - 8) / 76));
  const pinW = Math.floor((tray.w - 8 - (perRow - 1) * gap) / perRow);
  const rows = Math.max(1, Math.floor((tray.h - 14) / (WEEK_PIN_H + 2)));
  const cap = Math.max(0, perRow * rows - (overdue.length > perRow * rows ? 1 : 0));
  const shown = overdue.slice(0, cap);
  return {
    area,
    cols,
    narrow,
    dayOffset: offset,
    dayCount,
    tray: {
      rect: tray,
      pins: shown.map((c, k) => {
        const r = Math.floor(k / perRow), q = k % perRow;
        return { ...c, lines: pinLines(c.title, pinW, 1), x: tray.x + 4 + q * (pinW + gap), y: tray.y + 12 + r * (WEEK_PIN_H + 2), w: pinW, h: WEEK_PIN_H };
      }),
      more: overdue.length - shown.length,
    },
  };
}
