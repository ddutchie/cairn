/**
 * Headless seed-sweep validator for A Little Fire's cave graph & carver.
 * Runs 5,000 seeds over `planCaveGraph` (and optionally `buildCave` with `--full`)
 * to verify zero invariant violations and report topology variety & pacing metrics.
 *
 * Usage:
 *   npx tsx scripts/sweep-cave-graph.ts [--seeds=5000] [--full] [--full-seeds=200]
 */
import { planCaveGraph } from "../shared/arcade/little-fire/cave-graph";
import { planCaveGraphRewritten, validateRewriteGraph } from "../shared/arcade/little-fire/cave-graph-rewrite";
import { buildCave, caveTileKey, CAVE_TILE } from "../shared/arcade/little-fire/cave";
import { CAVE_STEP } from "../shared/arcade/little-fire/cave-relief";

const args = process.argv.slice(2);
const numArg = (name: string, fallback: number) => {
  const hit = args.find(a => a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  const raw = hit.slice(name.length + 3);
  const val = Number(raw);
  if (!Number.isInteger(val) || val < 1) {
    console.error(`Invalid --${name} value "${raw}": expected a finite positive integer.`);
    process.exit(1);
  }
  return val;
};
const totalSeeds = numArg("seeds", 5000);
const runFull = args.includes("--full");
const fullSeeds = numArg("full-seeds", 200);

let fallbackCount = 0;
let violations = 0;
const roomCounts = new Map<number, number>();
let withLoop = 0;
let withKeyLock = 0;
let withDrop = 0;
let withSkybridge = 0;
const dropSteps = new Map<number, number>();
const signatures = new Set<string>();
const firstViolationDetails: string[] = [];

for (let s = 1; s <= totalSeeds; s++) {
  const seed = (s * 2654435761) >>> 0;
  const raw = planCaveGraphRewritten(seed);
  if (raw) {
    const errs = validateRewriteGraph(raw);
    if (errs.length > 0) {
      violations++;
      if (firstViolationDetails.length < 5) firstViolationDetails.push(`seed=${seed} rewrite: ${errs.join(", ")}`);
    }
  } else {
    fallbackCount++;
  }

  const g = planCaveGraph(seed);
  roomCounts.set(g.rooms.length, (roomCounts.get(g.rooms.length) ?? 0) + 1);
  if (g.edges.some(e => e.shortcut || e.kind === "loop")) withLoop++;
  if (g.edges.some(e => e.lock && !e.openFromFar)) withKeyLock++;
  const drop = g.edges.find(e => e.oneWay || e.kind === "drop");
  if (g.edges.some(e => e.kind === "skybridge")) withSkybridge++;
  if (drop) {
    withDrop++;
    const dzSteps = g.rooms[drop.to].depth - g.rooms[drop.from].depth;
    dropSteps.set(dzSteps, (dropSteps.get(dzSteps) ?? 0) + 1);
  }

  // Downstream adapted invariants
  const sanctum = g.rooms[g.sanctumIndex];
  const bad: string[] = [];
  if (g.sanctumIndex !== g.rooms.length - 1) bad.push("sanctum not last");
  if (g.rooms[0].gx !== 0 || g.rooms[0].gy !== 0) bad.push("entry not (0,0)");
  if (g.rooms[0].role !== "entry") bad.push("room 0 not entry");
  if (g.rooms[1].role !== "combat") bad.push("room 1 not combat");
  if (sanctum.role !== "sanctum") bad.push("last room not sanctum");
  if (g.rooms.some(r => r.index !== g.sanctumIndex && r.depth >= sanctum.depth)) bad.push("sanctum not deepest");
  if (g.edges.some(e => {
    const a = g.rooms[e.from], b = g.rooms[e.to];
    if (e.kind === "skybridge") return Math.abs(a.gx - b.gx) + Math.abs(a.gy - b.gy) !== 2;
    return Math.abs(a.gx - b.gx) + Math.abs(a.gy - b.gy) !== 1 && g.archetype === "rewritten";
  })) bad.push("non-cardinal rewritten edge");
  if (bad.length > 0) {
    violations++;
    if (firstViolationDetails.length < 5) firstViolationDetails.push(`seed=${seed} adapted: ${bad.join(", ")}`);
  }

  const sig = g.rooms.map(r => `${r.gx},${r.gy}:${r.role[0]}`).join("|")
    + "##" + g.edges.map(e => `${e.from}-${e.to}:${e.kind ?? (e.shortcut ? "loop" : "main")}:${e.openFromFar ? "far" : e.lock ? "key" : ""}`).join("|");
  signatures.add(sig);
}

console.log(`=== Cave Graph Sweep (${totalSeeds} seeds) ===`);
console.log(`Invariant violations : ${violations}`);
console.log(`Fallback to legacy   : ${fallbackCount} (${((fallbackCount / totalSeeds) * 100).toFixed(2)}%)`);
console.log(`Unique signatures    : ${signatures.size}`);
console.log(`Room counts          : ${[...roomCounts.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k}:${v}`).join(", ")}`);
console.log(`With loop            : ${withLoop} (${((withLoop / totalSeeds) * 100).toFixed(1)}%)`);
console.log(`With keyLock         : ${withKeyLock} (${((withKeyLock / totalSeeds) * 100).toFixed(1)}%)`);
console.log(`With overlook drop   : ${withDrop} (${((withDrop / totalSeeds) * 100).toFixed(1)}%)`);
console.log(`With Figure-8 bridge : ${withSkybridge} (${((withSkybridge / totalSeeds) * 100).toFixed(1)}%)`);
console.log(`Drop depth deltas    : ${[...dropSteps.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k}step:${v}`).join(", ")}`);
if (firstViolationDetails.length) {
  console.error("Sample violations:\n  " + firstViolationDetails.join("\n  "));
}

if (runFull) {
  let buildErrors = 0;
  let shaftCount = 0;
  let viaductCount = 0;
  let dropCarvedCount = 0;
  let reachabilityFailures = 0;

  for (let s = 1; s <= fullSeeds; s++) {
    const seed = (s * 2654435761) >>> 0;
    try {
      const cave = buildCave(seed);
      if (cave.shaft) shaftCount++;
      if (cave.skylights.some(sk => sk.kind === "viaduct")) viaductCount++;
      if ("drops" in cave && Array.isArray((cave as { drops?: unknown[] }).drops) && (cave as { drops: unknown[] }).drops.length > 0) {
        dropCarvedCount++;
      }

      // Simulate draining the sluice (as the player does in the sanctuary) before checking full chest reachability
      for (const step of cave.sluice.stairs) {
        const c = cave.world.floor.get(caveTileKey(step.x, step.y));
        if (c) c.z = step.z;
      }

      // 3D BFS reachability from entry center to sanctum chest (allowing one-way drops!)
      const { floor, decks } = cave.world;
      const startRegion = cave.regions[0];
      const startKey = caveTileKey(startRegion.x, startRegion.origin);
      const startCell = floor.get(startKey);
      if (!startCell) {
        reachabilityFailures++;
        continue;
      }
      const dropMap = new Map<number, { landKey: number; landZ: number }[]>();
      const caveDrops = (cave as { drops?: { lipKey: number; landKey: number; landZ: number }[] }).drops ?? [];
      for (const d of caveDrops) {
        const list = dropMap.get(d.lipKey) ?? [];
        list.push({ landKey: d.landKey, landZ: d.landZ });
        dropMap.set(d.lipKey, list);
      }

      const seen = new Set<string>([`${startKey}:${startCell.z}`]);
      const queue: { x: number; y: number; z: number; key: number }[] = [{ x: startCell.x, y: startCell.y, z: startCell.z, key: startKey }];
      for (let i = 0; i < queue.length; i++) {
        const cur = queue[i];
        // Normal cardinal steps across floor + decks
        for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
          const nk = caveTileKey(cur.x + dx, cur.y + dy);
          for (const next of [decks.get(nk), floor.get(nk)]) {
            if (!next || Math.abs(next.z - cur.z) > CAVE_STEP) continue;
            const id = `${nk}:${next.z}`;
            if (!seen.has(id)) {
              seen.add(id);
              queue.push({ x: next.x, y: next.y, z: next.z, key: nk });
            }
          }
        }
        // One-way drops from lipKey -> landKey
        const dropsHere = dropMap.get(cur.key);
        if (dropsHere) {
          for (const d of dropsHere) {
            const landCell = floor.get(d.landKey);
            if (!landCell) continue;
            const id = `${d.landKey}:${landCell.z}`;
            if (!seen.has(id)) {
              seen.add(id);
              queue.push({ x: landCell.x, y: landCell.y, z: landCell.z, key: d.landKey });
            }
          }
        }
      }

      const chestKey = caveTileKey(cave.chest.x, cave.chest.y);
      const chestCell = floor.get(chestKey);
      if (!chestCell || !seen.has(`${chestKey}:${chestCell.z}`)) {
        reachabilityFailures++;
        if (firstViolationDetails.length < 10) {
          const reachedRegions = cave.regions.map((r, idx) => {
            const k = caveTileKey(r.x, r.origin);
            const c = decks.get(k) ?? floor.get(k);
            return `${idx}(${r.role[0]},d${r.depth},${c && seen.has(`${k}:${c.z}`) ? "OK" : "NO"})`;
          }).join(" ");
          firstViolationDetails.push(`seed=${seed} shaft=${cave.shaft?.index ?? -1} sluice=${cave.sluice.index} drops=${cave.drops.map(d => `${d.fromRegion}->${d.toRegion}(dz=${d.dz})`).join(",")} regions=[${reachedRegions}]`);
        }
      }
    } catch (err) {
      buildErrors++;
      if (firstViolationDetails.length < 10) {
        firstViolationDetails.push(`seed=${seed} buildCave threw: ${String(err)}`);
      }
    }
  }

  console.log(`\n=== Full buildCave Sweep (${fullSeeds} seeds) ===`);
  console.log(`buildCave errors     : ${buildErrors}`);
  console.log(`Chest unreachable    : ${reachabilityFailures}`);
  console.log(`With Great Shaft     : ${shaftCount} (${((shaftCount / fullSeeds) * 100).toFixed(1)}%)`);
  console.log(`With Sunken Viaduct  : ${viaductCount} (${((viaductCount / fullSeeds) * 100).toFixed(1)}%)`);
  console.log(`With Carved Drops    : ${dropCarvedCount} (${((dropCarvedCount / fullSeeds) * 100).toFixed(1)}%)`);
  if (firstViolationDetails.length) {
    console.error("Full-sweep failures:\n  " + firstViolationDetails.join("\n  "));
  }
  if (buildErrors > 0 || reachabilityFailures > 0) violations += buildErrors + reachabilityFailures;
}

if (violations > 0) {
  process.exit(1);
}
