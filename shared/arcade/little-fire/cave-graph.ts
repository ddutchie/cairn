/**
 * 2D Cavern Graph Planner: generates multi-directional dungeon topologies
 * (Forked Descent, Switchback, Central Hub, Braided Gauntlet) instead of a
 * fixed North-only spine. Pure and deterministic per seed.
 */
import { mulberry32 } from "../pixel/terrain";
import { planCaveGraphRewritten, type RewriteEdgeKind } from "./cave-graph-rewrite";

export type CaveArchetype = "forked" | "switchback" | "hub" | "braided" | "rewritten";
export type CardinalDir = "N" | "S" | "E" | "W";
export type RoomRole = "entry" | "combat" | "sanctuary" | "side_wing" | "sanctum";
export type RoomShape = "natural" | "crypt" | "ring" | "l_hall" | "colonnade" | "fan";

/** How a chamber's forward exit(s) open (varied per run; never 4x wardstones). */
export type RoomObjective =
  | "none"        // Entry, sanctuary, or open crossroads
  | "clear"       // Defeat the chamber's foes; no toggle chore
  | "wardstone"   // At most 1 per cave: light a guarded wardstone
  | "sluice"      // 0-1 per cave: drain the flooded crossing
  | "anchor"      // Shatter the glowing burrow/crystal seal in the room
  | "keybearer";  // Defeat the chamber's marked champion foe

export type SideWingReward = "spring" | "cache" | "shrine" | "shortcut";

export interface GraphRoom {
  index: number;
  /** Macro grid coordinates (each unit ≈ 528 world units). */
  gx: number;
  gy: number;
  /** BFS depth from entry (drives elevation descent and encounter scaling). */
  depth: number;
  role: RoomRole;
  shape: RoomShape;
  crypt: boolean;
  sanctuary: boolean;
  optional: boolean;
  objective: RoomObjective;
  /** Reward archetype if this is an optional side wing. */
  reward?: SideWingReward;
  /** Optional cross-room key id held by this room (forces `keybearer` on combat rooms). */
  keyId?: string;
  /** Optional forced relief preset (e.g. `"balconies"` for an overlook-drop host). */
  forcedRelief?: "balconies";
  /** Target room index overlooked by this room's one-way drop ledge. */
  overlooks?: number;
  /** Half-width and half-depth base sizes before tile jitter. */
  width: number;
  depthSize: number;
  name: string;
}

export interface GraphEdge {
  from: number;
  to: number;
  /** Primary direction from `from` to `to`. */
  dir: CardinalDir;
  /** Semantic edge kind from the graph rewriter. */
  kind?: RewriteEdgeKind;
  /** For `kind === "skybridge"`: room index spanned over orthogonally without touching its lower floor. */
  over?: number;
  /** True if this edge is gated by `from`'s objective/clear state. */
  gated: boolean;
  /** True if this edge is a secondary loop / shortcut (kept open for flanking). */
  shortcut: boolean;
  /** Optional lock id (opened by matching room `keyId` or by far-side lever if `openFromFar`). */
  lock?: string;
  /** True if this locked door is barred from `from` and opened permanently via a lever in `to`. */
  openFromFar?: boolean;
  /** True if this edge is a one-way downward drop from `from` to `to`. */
  oneWay?: boolean;
}

export interface CaveGraph {
  archetype: CaveArchetype;
  rooms: GraphRoom[];
  edges: GraphEdge[];
  /** Index of the lake/sluice room, or -1 if this seed has no sluice. */
  sluiceIndex: number;
  /** Index of the final boss sanctum (always the last room and northernmost). */
  sanctumIndex: number;
}

const ARCHETYPES: readonly CaveArchetype[] = ["forked", "switchback", "hub", "braided"];

const SIDE_WING_NAMES: Record<SideWingReward, readonly string[]> = {
  spring: ["HIDDEN SPRING", "MOSS WELL", "STILL GROTTO"],
  cache: ["SMUGGLER'S VAULT", "SUNKEN CACHE", "BONE HOARD"],
  shrine: ["EMBER SHRINE", "FORGOTTEN ALTAR", "RUNE ALCOVE"],
  shortcut: ["BACK PASSAGE", "OLD GALLERY", "SLUICE WAY"],
};

const COMBAT_SHAPES_NATURAL: readonly RoomShape[] = ["natural", "ring", "l_hall", "fan"];
const COMBAT_SHAPES_CRYPT: readonly RoomShape[] = ["crypt", "colonnade", "ring", "l_hall"];

/**
 * Plan a 2D cave room graph for `seed`.
 * Uses the cyclic graph rewriter (7–9 rooms on a 5×4 grid, cardinal-adjacent edges,
 * lock-and-key loops, and overlook drop ledges), falling back to the 4 hand-authored
 * archetypes if a seed ever fails rewriting.
 */
export function planCaveGraph(seed: number): CaveGraph {
  const roll = mulberry32(seed ^ 0x67726170);
  const rewritten = planCaveGraphRewritten(seed);
  if (rewritten) {
    // Stable sort putting `sanctum` at the last index while preserving rooms 0 and 1.
    const ordered = [...rewritten.nodes].sort(
      (a, b) => Number(a.role === "sanctum") - Number(b.role === "sanctum") || a.id - b.id,
    );
    const idMap = new Map(ordered.map((n, i) => [n.id, i]));
    const sanctuary = ordered.find(n => n.role === "sanctuary");
    const sanctuaryDepth = sanctuary?.depth ?? 3;
    const rewardPool: readonly SideWingReward[] = ["cache", "shrine", "spring"];

    let lastShape: RoomShape | null = null;
    const pickShape = (role: RoomRole, crypt: boolean): RoomShape => {
      if (role === "entry" || role === "sanctuary") return crypt ? "crypt" : "natural";
      if (role === "sanctum") return "crypt";
      const pool = crypt ? COMBAT_SHAPES_CRYPT : COMBAT_SHAPES_NATURAL;
      const filtered = pool.filter(s => s !== lastShape);
      const chosen = filtered[Math.floor(roll() * filtered.length)] ?? pool[0];
      lastShape = chosen;
      return chosen;
    };

    const combatIndices = ordered.map((n, i) => (n.role === "combat" ? i : -1)).filter(i => i >= 0);
    const objectiveDeck: RoomObjective[] = ["clear", "keybearer", "anchor", "wardstone"];
    for (let i = objectiveDeck.length - 1; i > 0; i--) {
      const j = Math.floor(roll() * (i + 1));
      [objectiveDeck[i], objectiveDeck[j]] = [objectiveDeck[j], objectiveDeck[i]];
    }
    const lockedFrom = new Set(
      rewritten.edges
        .filter(e => e.lock || e.openFromFar)
        .map(e => idMap.get(e.a)!),
    );
    const combatObjectives = new Map<number, RoomObjective>();
    combatIndices.forEach((roomIdx, k) => {
      if (k === 0 && objectiveDeck[0] === "wardstone") {
        [objectiveDeck[0], objectiveDeck[1]] = [objectiveDeck[1], objectiveDeck[0]];
      }
      let obj = objectiveDeck[k % objectiveDeck.length];
      // Never pair a wardstone with a key-locked or far-barred outgoing gate: lighting the
      // wardstone must always open the room's gate immediately.
      if (obj === "wardstone" && lockedFrom.has(roomIdx)) obj = "clear";
      combatObjectives.set(roomIdx, obj);
    });

    const sluiceIndex = ordered.findIndex(n => n.role === "sanctuary");
    const sanctumIndex = ordered.length - 1;

    const rooms: GraphRoom[] = ordered.map((n, index) => {
      const crypt = n.role === "sanctum" || n.depth > sanctuaryDepth;
      const shape = n.relief === "balconies"
        ? (crypt ? "crypt" : "natural")
        : pickShape(n.role, crypt);
      const reward: SideWingReward | undefined = n.role === "side_wing"
        ? rewardPool[Math.floor(roll() * rewardPool.length)]
        : undefined;
      const objective: RoomObjective = n.role === "combat"
        ? (n.keyId ? "keybearer" : (combatObjectives.get(index) ?? "clear"))
        : n.role === "sanctuary" && index === sluiceIndex
          ? "sluice"
          : n.role === "entry"
            ? "clear"
            : "none";
      const width = n.role === "entry" ? 96 : n.role === "sanctum" ? 180 : n.role === "side_wing" ? 132 : n.role === "sanctuary" ? 144 : 168;
      const depthSize = n.role === "entry" ? 120 : n.role === "sanctum" ? 204 : n.role === "side_wing" ? 132 : n.role === "sanctuary" ? 144 : (crypt ? 168 : 156);
      const name = n.role === "entry"
        ? "LANTERN DESCENT"
        : n.role === "sanctuary"
          ? "SPRING BASIN"
          : n.role === "sanctum"
            ? "GUARDIAN'S SANCTUM"
            : reward
              ? SIDE_WING_NAMES[reward][Math.floor(roll() * SIDE_WING_NAMES[reward].length)]
              : `CHAMBER ${index}`;
      return {
        index,
        gx: n.gx,
        gy: n.gy,
        depth: n.depth,
        role: n.role,
        shape,
        crypt,
        sanctuary: n.role === "sanctuary",
        optional: n.role === "side_wing",
        objective,
        reward,
        keyId: n.keyId,
        forcedRelief: n.relief,
        overlooks: n.overlooks !== undefined ? idMap.get(n.overlooks) : undefined,
        width,
        depthSize,
        name,
      };
    });

    const edges: GraphEdge[] = rewritten.edges.map(e => {
      const from = idMap.get(e.a)!;
      const to = idMap.get(e.b)!;
      const a = rooms[from], b = rooms[to];
      const dx = b.gx - a.gx, dy = b.gy - a.gy;
      const dir: CardinalDir = Math.abs(dy) >= Math.abs(dx) ? (dy >= 0 ? "N" : "S") : (dx >= 0 ? "E" : "W");
      return {
        from,
        to,
        dir,
        kind: e.kind,
        over: e.over !== undefined ? idMap.get(e.over) : undefined,
        gated: e.kind === "main" || !!e.lock,
        shortcut: e.kind === "loop",
        lock: e.lock,
        openFromFar: e.openFromFar,
        oneWay: e.oneWay,
      };
    });

    return { archetype: "rewritten", rooms, edges, sluiceIndex, sanctumIndex };
  }

  const mirror = roll() < 0.5 ? -1 : 1;
  const archetype = ARCHETYPES[Math.floor(roll() * ARCHETYPES.length)];

  type DraftNode = {
    gx: number;
    gy: number;
    role: RoomRole;
    crypt: boolean;
    optional: boolean;
    reward?: SideWingReward;
    width?: number;
    depthSize?: number;
    name?: string;
  };
  type DraftEdge = { from: number; to: number; gated: boolean; shortcut: boolean };

  let nodes: DraftNode[] = [];
  let rawEdges: DraftEdge[] = [];

  if (archetype === "forked") {
    // Entry(0) -> Hub(1) -> West Wing(2) & East Wing(3) -> Deep Crypt(4) -> Crypt Turn(5) -> Sanctum(6)
    // Plus optional Side Vault(7) off Deep Crypt(4)
    nodes = [
      { gx: 0, gy: 0, role: "entry", crypt: false, optional: false, width: 96, depthSize: 120, name: "LANTERN DESCENT" },
      { gx: 0, gy: 1, role: "combat", crypt: false, optional: false, width: 168, depthSize: 144 },
      { gx: -1 * mirror, gy: 1, role: "sanctuary", crypt: false, optional: false, width: 144, depthSize: 144, name: "SPRING BASIN" },
      { gx: 1 * mirror, gy: 1, role: "side_wing", crypt: false, optional: true, reward: "cache", width: 132, depthSize: 132 },
      { gx: -1 * mirror, gy: 2, role: "combat", crypt: true, optional: false, width: 168, depthSize: 168 },
      { gx: 0, gy: 2, role: "combat", crypt: true, optional: false, width: 168, depthSize: 168 },
      { gx: 1 * mirror, gy: 2, role: "side_wing", crypt: true, optional: true, reward: "shrine", width: 132, depthSize: 132 },
      { gx: 0, gy: 3, role: "sanctum", crypt: true, optional: false, width: 180, depthSize: 204, name: "GUARDIAN'S SANCTUM" },
    ];
    rawEdges = [
      { from: 0, to: 1, gated: true, shortcut: false },
      { from: 1, to: 2, gated: true, shortcut: false },
      { from: 1, to: 3, gated: false, shortcut: false }, // Open optional wing from the hub!
      { from: 2, to: 4, gated: true, shortcut: false },
      { from: 3, to: 6, gated: false, shortcut: true },  // Open loop connecting East wings!
      { from: 4, to: 5, gated: true, shortcut: false },
      { from: 5, to: 6, gated: false, shortcut: false },
      { from: 5, to: 7, gated: true, shortcut: false },
    ];
  } else if (archetype === "switchback") {
    // Serpentine Z-bend: Entry(0) -> N(1) -> E(2) -> N(3, Crypt) -> W(4, Crypt) -> W(5, Sanctuary) -> N(7, Sanctum)
    // With optional side wing(6) east of 3!
    nodes = [
      { gx: 0, gy: 0, role: "entry", crypt: false, optional: false, width: 96, depthSize: 120, name: "LANTERN DESCENT" },
      { gx: 0, gy: 1, role: "combat", crypt: false, optional: false, width: 168, depthSize: 144 },
      { gx: 1 * mirror, gy: 1, role: "sanctuary", crypt: false, optional: false, width: 144, depthSize: 144, name: "SPRING BASIN" },
      { gx: 1 * mirror, gy: 2, role: "combat", crypt: true, optional: false, width: 168, depthSize: 168 },
      { gx: 0, gy: 2, role: "combat", crypt: true, optional: false, width: 168, depthSize: 168 },
      { gx: -1 * mirror, gy: 2, role: "side_wing", crypt: true, optional: true, reward: "shrine", width: 132, depthSize: 132 },
      { gx: -1 * mirror, gy: 1, role: "side_wing", crypt: false, optional: true, reward: "cache", width: 132, depthSize: 132 },
      { gx: 0, gy: 3, role: "sanctum", crypt: true, optional: false, width: 180, depthSize: 204, name: "GUARDIAN'S SANCTUM" },
    ];
    rawEdges = [
      { from: 0, to: 1, gated: true, shortcut: false },
      { from: 1, to: 2, gated: true, shortcut: false },
      { from: 1, to: 6, gated: false, shortcut: false }, // Optional West wing off Room 1
      { from: 2, to: 3, gated: true, shortcut: false },
      { from: 3, to: 4, gated: true, shortcut: false },
      { from: 4, to: 5, gated: false, shortcut: false }, // Optional West crypt shrine
      { from: 6, to: 5, gated: false, shortcut: true },  // Open back-passage shortcut!
      { from: 4, to: 7, gated: true, shortcut: false },
    ];
  } else if (archetype === "hub") {
    // Central Hub: Entry(0) -> Grand Hub(1) with West Wing(2), East Wing(3), and North Crypt(4) -> East/West(5) -> Sanctum(7)
    nodes = [
      { gx: 0, gy: 0, role: "entry", crypt: false, optional: false, width: 96, depthSize: 120, name: "LANTERN DESCENT" },
      { gx: 0, gy: 1, role: "combat", crypt: false, optional: false, width: 180, depthSize: 156 },
      { gx: -1 * mirror, gy: 1, role: "side_wing", crypt: false, optional: true, reward: "spring", width: 132, depthSize: 132 },
      { gx: 1 * mirror, gy: 1, role: "side_wing", crypt: false, optional: true, reward: "cache", width: 132, depthSize: 132 },
      { gx: 0, gy: 2, role: "sanctuary", crypt: false, optional: false, width: 144, depthSize: 144, name: "SPRING BASIN" },
      { gx: 1 * mirror, gy: 2, role: "combat", crypt: true, optional: false, width: 168, depthSize: 168 },
      { gx: 1 * mirror, gy: 3, role: "combat", crypt: true, optional: false, width: 168, depthSize: 168 },
      { gx: 0, gy: 3, role: "sanctum", crypt: true, optional: false, width: 180, depthSize: 204, name: "GUARDIAN'S SANCTUM" },
    ];
    rawEdges = [
      { from: 0, to: 1, gated: true, shortcut: false },
      { from: 1, to: 2, gated: false, shortcut: false }, // West spring wing
      { from: 1, to: 3, gated: false, shortcut: false }, // East cache wing
      { from: 1, to: 4, gated: true, shortcut: false },  // Main north way
      { from: 3, to: 5, gated: false, shortcut: true },  // Flanking loop from East wing to Crypt!
      { from: 4, to: 5, gated: true, shortcut: false },
      { from: 5, to: 6, gated: true, shortcut: false },
      { from: 6, to: 7, gated: true, shortcut: false },
    ];
  } else {
    // "braided": All cardinal-adjacent rooms (zero long L-pipes!) with a west flanking loop + east crypt climb
    nodes = [
      { gx: 0, gy: 0, role: "entry", crypt: false, optional: false, width: 96, depthSize: 120, name: "LANTERN DESCENT" },
      { gx: 0, gy: 1, role: "combat", crypt: false, optional: false, width: 168, depthSize: 156 },
      { gx: -1 * mirror, gy: 1, role: "side_wing", crypt: false, optional: true, reward: "cache", width: 132, depthSize: 132 },
      { gx: 0, gy: 2, role: "sanctuary", crypt: false, optional: false, width: 144, depthSize: 144, name: "SPRING BASIN" },
      { gx: 1 * mirror, gy: 2, role: "combat", crypt: true, optional: false, width: 168, depthSize: 168 },
      { gx: -1 * mirror, gy: 2, role: "side_wing", crypt: true, optional: true, reward: "shrine", width: 132, depthSize: 132 },
      { gx: 1 * mirror, gy: 3, role: "combat", crypt: true, optional: false, width: 168, depthSize: 168 },
      { gx: 0, gy: 3, role: "sanctum", crypt: true, optional: false, width: 180, depthSize: 204, name: "GUARDIAN'S SANCTUM" },
    ];
    rawEdges = [
      { from: 0, to: 1, gated: true, shortcut: false },
      { from: 1, to: 2, gated: false, shortcut: false },
      { from: 1, to: 3, gated: true, shortcut: false },
      { from: 2, to: 5, gated: false, shortcut: true },  // Short cardinal flanking tunnel!
      { from: 5, to: 3, gated: false, shortcut: false }, // Loops back into Spring Basin!
      { from: 3, to: 4, gated: true, shortcut: false },
      { from: 4, to: 6, gated: true, shortcut: false },
      { from: 6, to: 7, gated: true, shortcut: false },
    ];
  }

  // Compute BFS depths from entry (index 0) along non-shortcut edges first, then all edges.
  const depths = new Array<number>(nodes.length).fill(Infinity);
  depths[0] = 0;
  const q = [0];
  for (let i = 0; i < q.length; i++) {
    const u = q[i];
    for (const e of rawEdges) {
      const v = e.from === u ? e.to : e.to === u ? e.from : -1;
      if (v >= 0 && depths[v] === Infinity) {
        depths[v] = depths[u] + 1;
        q.push(v);
      }
    }
  }
  // Sanctum always sits at the deepest level so it feels like the bottom of the cavern.
  const sanctumIndex = nodes.length - 1;
  const maxNonBoss = Math.max(...depths.slice(0, -1));
  depths[sanctumIndex] = Math.max(depths[sanctumIndex], maxNonBoss + 1);

  // Pick room shapes without repeating back-to-back.
  let lastShape: RoomShape | null = null;
  const pickShape = (role: RoomRole, crypt: boolean): RoomShape => {
    if (role === "entry" || role === "sanctuary") return crypt ? "crypt" : "natural";
    if (role === "sanctum") return "crypt";
    const pool = crypt ? COMBAT_SHAPES_CRYPT : COMBAT_SHAPES_NATURAL;
    const filtered = pool.filter(s => s !== lastShape);
    const chosen = filtered[Math.floor(roll() * filtered.length)] ?? pool[0];
    lastShape = chosen;
    return chosen;
  };

  // Objective deck for combat rooms: at most 1 wardstone per cave, mixed with clear / anchor / keybearer!
  const combatIndices = nodes.map((n, i) => (n.role === "combat" ? i : -1)).filter(i => i >= 0);
  const objectiveDeck: RoomObjective[] = ["clear", "keybearer", "anchor", "wardstone"];
  for (let i = objectiveDeck.length - 1; i > 0; i--) {
    const j = Math.floor(roll() * (i + 1));
    [objectiveDeck[i], objectiveDeck[j]] = [objectiveDeck[j], objectiveDeck[i]];
  }
  const combatObjectives = new Map<number, RoomObjective>();
  combatIndices.forEach((roomIdx, k) => {
    // First fight stays clean (clear, anchor, or keybearer — never a tedious wardstone right out of the gate)
    if (k === 0 && objectiveDeck[0] === "wardstone") {
      [objectiveDeck[0], objectiveDeck[1]] = [objectiveDeck[1], objectiveDeck[0]];
    }
    combatObjectives.set(roomIdx, objectiveDeck[k % objectiveDeck.length]);
  });

  const sluiceIndex = nodes.findIndex(n => n.role === "sanctuary");

  const rooms: GraphRoom[] = nodes.map((n, index) => {
    const shape = pickShape(n.role, n.crypt);
    const objective: RoomObjective = n.role === "combat"
      ? (combatObjectives.get(index) ?? "clear")
      : n.role === "sanctuary" && index === sluiceIndex
        ? "sluice"
        : n.role === "entry"
          ? "clear"
          : "none";
    const reward = n.reward;
    const name = n.name
      ?? (reward ? SIDE_WING_NAMES[reward][Math.floor(roll() * SIDE_WING_NAMES[reward].length)] : `CHAMBER ${index}`);
    return {
      index,
      gx: n.gx,
      gy: n.gy,
      depth: depths[index],
      role: n.role,
      shape,
      crypt: n.crypt,
      sanctuary: n.role === "sanctuary",
      optional: n.optional,
      objective,
      reward,
      width: n.width ?? 156,
      depthSize: n.depthSize ?? 168,
      name,
    };
  });

  const edges: GraphEdge[] = rawEdges.map(e => {
    const a = rooms[e.from], b = rooms[e.to];
    const dx = b.gx - a.gx, dy = b.gy - a.gy;
    const dir: CardinalDir = Math.abs(dy) >= Math.abs(dx) ? (dy >= 0 ? "N" : "S") : (dx >= 0 ? "E" : "W");
    return { ...e, dir };
  });

  return { archetype, rooms, edges, sluiceIndex, sanctumIndex };
}
