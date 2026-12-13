/**
 * Cyclic Graph Rewriter for A Little Fire's 2D Cavern Planner.
 * Starts from a 6-room cardinal self-avoiding spine on a 5×4 macro grid
 * (gx ∈ [-2, 2], gy ∈ [0, 3]) and applies validated rewrite rules:
 *   - branch:       adds optional side_wing leaves (7–9 total rooms)
 *   - loop:         connects grid-adjacent rooms ≥2 BFS depths apart
 *   - keyLock:      locks a main edge with a key reachable without that edge
 *   - overlookLoop: locks a room with openFromFar + adds a one-way downward drop
 *                   from an adjacent shallower balcony room
 * Pure and deterministic per seed.
 */
import { mulberry32 } from "../pixel/terrain";

export type RewriteRole = "entry" | "combat" | "sanctuary" | "side_wing" | "sanctum";
export type RewriteEdgeKind = "main" | "branch" | "loop" | "drop" | "skybridge";

export interface GNode {
  id: number;
  gx: number;
  gy: number;
  role: RewriteRole;
  depth: number;
  keyId?: string;
  relief?: "balconies";
  overlooks?: number;
}

export interface GEdge {
  a: number;
  b: number;
  kind: RewriteEdgeKind;
  /** For `kind === "skybridge"`: the room ID this high bridge spans over without touching its lower floor. */
  over?: number;
  lock?: string;
  openFromFar?: boolean;
  oneWay?: boolean;
}

export interface RGraph {
  nodes: GNode[];
  edges: GEdge[];
  trace: string[];
}

type Rng = () => number;
type RuleName = "branch" | "loop" | "keyLock" | "overlookLoop" | "figureEight";

export const MIN_ROOMS = 7;
export const MAX_ROOMS = 9;
const GRID_MIN_X = -2;
const GRID_MAX_X = 2;
const GRID_MIN_Y = 0;
const GRID_MAX_Y = 3;

/** Rooms 0 (entry) and 1 (Open Sunken Chasm) are protected from overlook drops / locks. */
const PROTECTED = new Set([0, 1]);

const DIRS: readonly [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const inGrid = (x: number, y: number): boolean =>
  x >= GRID_MIN_X && x <= GRID_MAX_X && y >= GRID_MIN_Y && y <= GRID_MAX_Y;

const cellAt = (g: RGraph, x: number, y: number): GNode | undefined =>
  g.nodes.find(n => n.gx === x && n.gy === y);

const freeNbrs = (g: RGraph, n: GNode): [number, number][] =>
  DIRS.map(([dx, dy]) => [n.gx + dx, n.gy + dy] as [number, number])
    .filter(([x, y]) => inGrid(x, y) && !cellAt(g, x, y));

const hasEdge = (g: RGraph, a: number, b: number): boolean =>
  g.edges.some(e =>
    (e.a === a && e.b === b)
    || (e.a === b && e.b === a)
    // A skybridge between `e.a` and `e.b` over `e.over` occupies the shared walls `(e.a, e.over)` and `(e.b, e.over)`.
    || (e.kind === "skybridge" && e.over !== undefined && (
      (e.over === a && (e.a === b || e.b === b))
      || (e.over === b && (e.a === a || e.b === a))
    )),
  );

const degree = (g: RGraph, id: number): number =>
  g.edges.filter(e => e.a === id || e.b === id).length;

const manh = (a: GNode, b: GNode): number =>
  Math.abs(a.gx - b.gx) + Math.abs(a.gy - b.gy);

const pick = <T>(rng: Rng, arr: readonly T[]): T =>
  arr[Math.floor(rng() * arr.length)];

const okHost = (n: GNode): boolean =>
  !PROTECTED.has(n.id) && n.role !== "sanctum" && n.role !== "sanctuary";

function assignDepth(g: RGraph): void {
  const d = new Map<number, number>([[0, 0]]);
  const q = [0];
  for (let i = 0; i < q.length; i++) {
    const u = q[i];
    for (const e of g.edges) {
      if (e.kind === "drop") continue;
      const v = e.a === u ? e.b : e.b === u ? e.a : -1;
      if (v >= 0 && !d.has(v)) {
        d.set(v, d.get(u)! + 1);
        q.push(v);
      }
    }
  }
  let max = 0;
  for (const n of g.nodes) {
    if (n.role !== "sanctum") {
      n.depth = d.get(n.id) ?? 99;
      if (n.depth > max) max = n.depth;
    }
  }
  const sanctum = g.nodes.find(n => n.role === "sanctum");
  if (sanctum) sanctum.depth = max + 1;
}

/**
 * Progression fixpoint from `start` with an optional pre-seeded key set.
 * When `allKeys` is true, grants all keys upfront; otherwise starts from `initialKeys`
 * and collects keys as rooms are visited.
 */
export function reach(g: RGraph, start: number, allKeys = false, initialKeys?: ReadonlySet<string>): Set<number> {
  const seen = new Set<number>([start]);
  const keys = new Set<string>(initialKeys);
  if (allKeys) {
    for (const e of g.edges) if (e.lock) keys.add(e.lock);
    for (const n of g.nodes) if (n.keyId) keys.add(n.keyId);
  }
  for (let changed = true; changed;) {
    changed = false;
    for (const id of [...seen]) {
      const k = g.nodes[id]?.keyId;
      if (k && !keys.has(k)) {
        keys.add(k);
        changed = true;
      }
    }
    for (const e of g.edges) {
      for (const [f, t] of [[e.a, e.b], [e.b, e.a]] as const) {
        if (!seen.has(f) || seen.has(t)) continue;
        const fwd = f === e.a;
        if (e.oneWay && !fwd) continue;
        if (e.lock && !keys.has(e.lock)) {
          if (e.openFromFar && !fwd) {
            keys.add(e.lock);
          } else {
            continue;
          }
        }
        seen.add(t);
        changed = true;
      }
    }
  }
  return seen;
}

export function validateRewriteGraph(g: RGraph): string[] {
  const issues: string[] = [];
  if (g.nodes.length > MAX_ROOMS) issues.push("too many rooms");
  if (new Set(g.nodes.map(n => `${n.gx},${n.gy}`)).size !== g.nodes.length) issues.push("overlap");
  if (g.edges.some(e => e.kind !== "skybridge" && manh(g.nodes[e.a], g.nodes[e.b]) !== 1)) issues.push("non-cardinal edge");
  for (const e of g.edges) {
    if (e.kind !== "skybridge") continue;
    const a = g.nodes[e.a], b = g.nodes[e.b], over = e.over !== undefined ? g.nodes[e.over] : undefined;
    if (!over || manh(a, over) !== 1 || manh(b, over) !== 1 || manh(a, b) !== 2) {
      issues.push("invalid skybridge geometry");
      break;
    }
    if ((a.gx !== b.gx && a.gy !== b.gy) || over.role === "sanctum" || over.role === "entry") {
      issues.push("invalid skybridge alignment");
      break;
    }
  }
  const s = g.nodes.find(n => n.role === "sanctum");
  if (!s) {
    issues.push("missing sanctum");
  } else {
    if (degree(g, s.id) !== 1) issues.push("sanctum degree");
    if (s.gy !== GRID_MAX_Y) issues.push("sanctum not north");
    if (g.nodes.some(n => n.role !== "sanctum" && n.depth >= s.depth)) issues.push("sanctum not deepest");
  }
  if (g.edges.some(e => e.kind === "drop" && g.nodes[e.a].depth >= g.nodes[e.b].depth)) {
    issues.push("drop not downward");
  }
  if (g.edges.some(e => e.lock && e.kind === "main" && g.nodes[e.a].role === "sanctuary")) {
    issues.push("sluice neck locked");
  }
  if (reach(g, 0).size !== g.nodes.length) issues.push("unsolvable");
  for (const n of g.nodes) {
    if (!reach(g, n.id, true).has(0)) {
      issues.push(`softlock@${n.id}`);
      break;
    }
  }
  // Verify every one-way drop can return to entry with ZERO pre-collected keys (so dropping before
  // clearing the overlook room or any optional key wing can never softlock the player).
  for (const e of g.edges) {
    if (e.kind !== "drop") continue;
    if (!reach(g, e.b, false).has(0)) {
      issues.push(`drop-softlock@${e.a}->${e.b}`);
      break;
    }
  }
  return issues;
}

function buildSpine(rng: Rng): RGraph | null {
  // Entry(0) -> Chasm(1) -> Sanctuary/Sluice(2) -> Deep Crypt(3) -> Deep Crypt(4) -> Sanctum(5)
  // Always step North from Entry(0,0) into Chasm(0,1) so the entry throat opens straight ahead.
  const roles: RewriteRole[] = ["entry", "combat", "sanctuary", "combat", "combat", "sanctum"];
  for (let attempt = 0; attempt < 60; attempt++) {
    const path: [number, number][] = [[0, 0], [0, 1]];
    while (path.length < 6) {
      const [x, y] = path[path.length - 1];
      const opts = DIRS
        .map(([dx, dy]) => [x + dx, y + dy, dy > 0 ? 3 : dy === 0 ? 2 : 0.3] as [number, number, number])
        .filter(([nx, ny]) => inGrid(nx, ny) && !path.some(p => p[0] === nx && p[1] === ny));
      if (!opts.length) break;
      let r = rng() * opts.reduce((acc, o) => acc + o[2], 0);
      let chosen = opts[0];
      for (const o of opts) {
        r -= o[2];
        if (r <= 0) {
          chosen = o;
          break;
        }
      }
      path.push([chosen[0], chosen[1]]);
    }
    if (path.length < 6 || path[5][1] !== GRID_MAX_Y) continue;
    const mirror = rng() < 0.5 ? -1 : 1;
    const g: RGraph = {
      nodes: path.map(([x, y], i) => ({
        id: i,
        gx: x * mirror,
        gy: y,
        role: roles[i],
        depth: 0,
      })),
      edges: [],
      trace: [],
    };
    for (let i = 0; i < 5; i++) {
      g.edges.push({ a: i, b: i + 1, kind: "main" });
    }
    assignDepth(g);
    return g;
  }
  return null;
}

type OverlookCandidate =
  | { vault: false; L: GEdge; v: GNode; w: GNode }
  | { vault: true; p: GNode; at: [number, number]; w: GNode };

const RULES: Record<RuleName, (g: RGraph, rng: Rng) => boolean> = {
  branch(g, rng) {
    if (g.nodes.length >= MAX_ROOMS) return false;
    const candidates = g.nodes.filter(n => n.role !== "sanctum" && degree(g, n.id) < 3 && freeNbrs(g, n).length > 0);
    if (!candidates.length) return false;
    const parent = pick(rng, candidates);
    const [x, y] = pick(rng, freeNbrs(g, parent));
    const id = g.nodes.length;
    g.nodes.push({ id, gx: x, gy: y, role: "side_wing", depth: 0 });
    g.edges.push({ a: parent.id, b: id, kind: "branch" });
    return true;
  },

  loop(g, rng) {
    if (g.edges.filter(e => e.kind === "loop").length >= 2) return false;
    const pairs: [GNode, GNode][] = [];
    for (const a of g.nodes) {
      for (const b of g.nodes) {
        if (
          a.id < b.id
          && manh(a, b) === 1
          && !hasEdge(g, a.id, b.id)
          && a.role !== "sanctum"
          && b.role !== "sanctum"
          && Math.abs(a.depth - b.depth) >= 2
        ) {
          pairs.push([a, b]);
        }
      }
    }
    if (!pairs.length) return false;
    const [a, b] = pick(rng, pairs);
    g.edges.push({ a: a.id, b: b.id, kind: "loop" });
    return true;
  },

  keyLock(g, rng) {
    if (g.nodes.filter(n => n.keyId).length >= 2) return false;
    const candidates = g.edges.filter(
      e => e.kind === "main" && !e.lock && e.a !== 0 && g.nodes[e.a].role !== "sanctuary",
    );
    if (!candidates.length) return false;
    const edge = pick(rng, candidates);
    const reachableWithout = reach({ ...g, edges: g.edges.filter(x => x !== edge) }, 0);
    const rooms = g.nodes.filter(
      n => reachableWithout.has(n.id) && n.id !== 0 && !n.keyId && n.role !== "sanctuary" && n.role !== "sanctum",
    );
    if (!rooms.length) return false;
    const wings = rooms.filter(n => n.role === "side_wing");
    const holder = pick(rng, wings.length ? wings : rooms);
    holder.keyId = `key${holder.id}`;
    edge.lock = holder.keyId;
    return true;
  },

  overlookLoop(g, rng) {
    if (g.edges.some(e => e.kind === "drop")) return false;
    const candidates: OverlookCandidate[] = [];
    // Mode 1: lock an existing room's incoming edge with openFromFar and drop in from a shallower neighbor
    for (const L of g.edges) {
      if ((L.kind !== "main" && L.kind !== "branch") || L.lock || g.nodes[L.a].role === "sanctuary") continue;
      const v = g.nodes[L.b];
      if (!okHost(v)) continue;
      for (const w of g.nodes) {
        if (
          okHost(w)
          && w.id !== L.a
          && w.id !== v.id
          && manh(w, v) === 1
          && !hasEdge(g, w.id, v.id)
          && w.depth < v.depth
          && !w.relief
        ) {
          candidates.push({ vault: false, L, v, w });
        }
      }
    }
    // Mode 2: spawn a new locked side_wing vault overlooked by an existing room w (w.depth <= p.depth < v.depth)
    if (g.nodes.length < MAX_ROOMS) {
      for (const p of g.nodes) {
        if (PROTECTED.has(p.id) || p.role === "sanctum" || degree(g, p.id) >= 3) continue;
        for (const [x, y] of freeNbrs(g, p)) {
          for (const w of g.nodes) {
            if (
              okHost(w)
              && w.id !== p.id
              && Math.abs(w.gx - x) + Math.abs(w.gy - y) === 1
              && w.depth <= p.depth
              && !w.relief
            ) {
              candidates.push({ vault: true, p, at: [x, y], w });
            }
          }
        }
      }
    }
    if (!candidates.length) return false;
    const chosen = pick(rng, candidates);
    if (chosen.vault) {
      const v: GNode = {
        id: g.nodes.length,
        gx: chosen.at[0],
        gy: chosen.at[1],
        role: "side_wing",
        depth: 0,
      };
      g.nodes.push(v);
      g.edges.push({ a: chosen.p.id, b: v.id, kind: "branch", lock: `door${chosen.p.id}_${v.id}`, openFromFar: true });
      g.edges.push({ a: chosen.w.id, b: v.id, kind: "drop", oneWay: true });
      chosen.w.relief = "balconies";
      chosen.w.overlooks = v.id;
      return true;
    }
    chosen.L.lock = `door${chosen.L.a}_${chosen.L.b}`;
    chosen.L.openFromFar = true;
    g.edges.push({ a: chosen.w.id, b: chosen.v.id, kind: "drop", oneWay: true });
    chosen.w.relief = "balconies";
    chosen.w.overlooks = chosen.v.id;
    return true;
  },

  /**
   * True Figure-8 Skybridge Crossing: picks a room `over` whose existing connections run purely
   * along one axis (N/S or E/W), and spans a high skybridge orthogonally across `over` between
   * an existing room `a` on one side and either an existing room or a newly budded side wing `b`
   * on the opposite side — with ZERO connection between the bridge and `over`'s lower floor.
   */
  figureEight(g, rng) {
    if (g.edges.some(e => e.kind === "skybridge")) return false;
    type Cand = { over: GNode; a: GNode; bExisting?: GNode; bPos?: [number, number] };
    const cands: Cand[] = [];
    for (const over of g.nodes) {
      if (over.id === 0 || over.id === 1 || over.role === "sanctum" || over.relief) continue;
      const incident = g.edges.filter(e => e.a === over.id || e.b === over.id);
      if (incident.some(e => e.kind === "drop" || e.kind === "skybridge")) continue;
      // Check whether all incident edges of `over` lie on a single axis (purely N/S or purely E/W).
      const hasNS = incident.some(e => {
        const o = g.nodes[e.a === over.id ? e.b : e.a];
        return o.gy !== over.gy;
      });
      const hasEW = incident.some(e => {
        const o = g.nodes[e.a === over.id ? e.b : e.a];
        return o.gx !== over.gx;
      });
      if (hasNS === hasEW) continue; // need strictly one lower axis so the bridge crosses cleanly orthogonally
      const bridgeOffsets: [number, number][] = hasNS ? [[-1, 0], [1, 0]] : [[0, -1], [0, 1]];
      const [dx1, dy1] = bridgeOffsets[0];
      const [dx2, dy2] = bridgeOffsets[1];
      const x1 = over.gx + dx1, y1 = over.gy + dy1;
      const x2 = over.gx + dx2, y2 = over.gy + dy2;
      if (!inGrid(x1, y1) || !inGrid(x2, y2)) continue;
      const n1 = cellAt(g, x1, y1);
      const n2 = cellAt(g, x2, y2);
      // Prefer connecting two existing rooms (true Figure-8 loop!), else bud a new high wing across `over`.
      if (n1 && n2 && n1.role !== "sanctum" && n2.role !== "sanctum" && !hasEdge(g, n1.id, n2.id)) {
        cands.push({ over, a: n1, bExisting: n2 });
      } else if (g.nodes.length < MAX_ROOMS) {
        if (n1 && !n2 && n1.role !== "sanctum") cands.push({ over, a: n1, bPos: [x2, y2] });
        if (n2 && !n1 && n2.role !== "sanctum") cands.push({ over, a: n2, bPos: [x1, y1] });
      }
    }
    if (!cands.length) return false;
    // Prefer two-existing-room Figure-8 loops over dead-end skybridge wings when available
    const loops = cands.filter(c => c.bExisting !== undefined);
    const chosen = pick(rng, loops.length ? loops : cands);
    let bId: number;
    if (chosen.bExisting) {
      bId = chosen.bExisting.id;
    } else {
      bId = g.nodes.length;
      g.nodes.push({ id: bId, gx: chosen.bPos![0], gy: chosen.bPos![1], role: "side_wing", depth: 0 });
    }
    g.edges.push({ a: chosen.a.id, b: bId, kind: "skybridge", over: chosen.over.id });
    return true;
  },
};

function cloneGraph(g: RGraph): RGraph {
  return {
    nodes: g.nodes.map(n => ({ ...n })),
    edges: g.edges.map(e => ({ ...e })),
    trace: [...g.trace],
  };
}

function tryRule(g: RGraph, name: RuleName, rng: Rng): RGraph | null {
  const c = cloneGraph(g);
  assignDepth(c);
  if (!RULES[name](c, rng)) return null;
  assignDepth(c);
  if (validateRewriteGraph(c).length > 0) return null;
  c.trace.push(name);
  return c;
}

const hasCoreFeatures = (g: RGraph, requireDrop: boolean): boolean =>
  g.nodes.length >= MIN_ROOMS
  && g.nodes.length <= MAX_ROOMS
  && g.edges.some(e => e.kind === "loop" || e.kind === "drop")
  && (!requireDrop || g.edges.some(e => e.kind === "drop"));

export function planGraphRewriteAttempt(
  seed: number,
  attempt = 0,
  options: { requireDrop?: boolean; overlookFirstRate?: number; extraBranchChance?: number } = {},
): RGraph | null {
  const { requireDrop = true, overlookFirstRate = 0.85, extraBranchChance = 0.55 } = options;
  const rng = mulberry32(((seed ^ 0xc0ffee) + attempt * 7919) >>> 0);
  let g = buildSpine(rng);
  if (!g) return null;

  // Ensure at least one side wing exists early so keyLock / figureEight / loop have richer targets
  for (let t = 0; t < 6 && !g.nodes.some(n => n.role === "side_wing"); t++) {
    g = tryRule(g, "branch", rng) ?? g;
  }

  // Try adding a Figure-8 Skybridge Crossing early before orthogonal walls are taken by loops/branches
  for (let t = 0; t < 6; t++) {
    const next = tryRule(g, "figureEight", rng);
    if (next) {
      g = next;
      break;
    }
  }

  const rest: RuleName[] = rng() < 0.5 ? ["keyLock", "loop"] : ["loop", "keyLock"];
  const order: RuleName[] = rng() < overlookFirstRate
    ? ["overlookLoop", ...rest]
    : [...rest, "overlookLoop"];

  for (const name of order) {
    for (let t = 0; t < 8; t++) {
      const next = tryRule(g, name, rng);
      if (next) {
        g = next;
        break;
      }
    }
  }

  // Second chance for a Figure-8 Skybridge Crossing after overlookLoop / branches created new adjacent wings
  if (!g.edges.some(e => e.kind === "skybridge")) {
    for (let t = 0; t < 4; t++) {
      const next = tryRule(g, "figureEight", rng);
      if (next) {
        g = next;
        break;
      }
    }
  }

  // Top up to MIN_ROOMS, then optionally add 1–2 extra wings up to MAX_ROOMS (7–9 rooms)
  for (let t = 0; t < 24 && g.nodes.length < MIN_ROOMS; t++) {
    g = tryRule(g, "branch", rng) ?? g;
  }
  while (g.nodes.length < MAX_ROOMS && rng() < extraBranchChance) {
    const next = tryRule(g, "branch", rng);
    if (!next) break;
    g = next;
  }
  // One extra loop opportunity after late branches
  if (g.edges.filter(e => e.kind === "loop").length === 0) {
    for (let t = 0; t < 4; t++) {
      const next = tryRule(g, "loop", rng);
      if (next) {
        g = next;
        break;
      }
    }
  }

  return hasCoreFeatures(g, requireDrop) && validateRewriteGraph(g).length === 0 ? g : null;
}

/**
 * Deterministic entry point: prefers graphs with an overlookLoop drop (attempts 0..5),
 * then falls back to drop-free rewritten graphs (attempts 6..11) so valid graphs are
 * guaranteed across virtually all seeds while keeping high overlook-drop frequency.
 */
export function planCaveGraphRewritten(seed: number): RGraph | null {
  const steps = rewriteSteps(seed);
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

/** Failed graph attempts are independent and can run on separate ticks. */
export function* rewriteSteps(seed: number): Generator<void, RGraph | null> {
  for (let a = 0; a < 12; a++) {
    const g = planGraphRewriteAttempt(seed, a, { requireDrop: a < 6 });
    if (g) return g;
    yield;
  }
  return null;
}
