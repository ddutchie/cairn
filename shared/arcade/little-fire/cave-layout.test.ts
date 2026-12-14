import { describe, expect, it } from "vitest";
import { buildCave, caveBodyAt, CAVE_TILE, caveTileKey, OVERPASS_RISE, SHAFT_DROP } from "./cave";
import { planCaveGraphRewritten, reach, type RGraph, validateRewriteGraph } from "./cave-graph-rewrite";
import { CaveFlow, DECK_NODE, onCliffLip } from "./cave-nav";
import { CAVE_STEP } from "./cave-relief";
import { LittleFireSim } from "./sim";

const SEEDS = Array.from({ length: 16 }, (_, i) => i * 7919 + 3);

describe("cavern layout", () => {
  it("only pools water where it can't run off, never on a ledge or a lone tile", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const { floor } = cave.world;
      const lake = cave.sluice.lakeCells;
      const wet = new Set(cave.world.water.map(cell => caveTileKey(cell.x, cell.y)));
      for (const cell of cave.world.water) {
        const key = caveTileKey(cell.x, cell.y);
        if (lake.has(key)) continue;
        const z = floor.get(key)!.z;
        expect(z, `seed ${seed} ${cell.x},${cell.y}`).toBeLessThanOrEqual(floor.get(key)!.base);
        for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
          const n = floor.get(caveTileKey(cell.x + dx, cell.y + dy));
          if (n) expect(n.z, `seed ${seed}: water spills off ${cell.x},${cell.y}`).toBeGreaterThanOrEqual(z);
        }
        const pooled = [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]
          .filter(([dx, dy]) => wet.has(caveTileKey(cell.x + dx, cell.y + dy))).length;
        expect(pooled, `seed ${seed}: lone puddle at ${cell.x},${cell.y}`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it("sets every ruined courtyard down whole, level and dry", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const wet = new Set(cave.world.water.map(cell => caveTileKey(cell.x, cell.y)));
      expect(cave.ruins.length % 20, `seed ${seed}`).toBe(0);
      expect(cave.ruins.length, `seed ${seed}`).toBeGreaterThan(0);
      for (const ruin of cave.ruins) {
        const level = cave.world.floor.get(caveTileKey(ruin.x, ruin.y))!.z;
        for (const [dx, dy] of [[-11, -11], [11, -11], [-11, 11], [11, 11], [0, 0]]) {
          const key = caveTileKey(ruin.x + dx, ruin.y + dy);
          expect(cave.world.floor.get(key)?.z, `seed ${seed}`).toBe(level);
          expect(wet.has(key), `seed ${seed}: water under a courtyard stone`).toBe(false);
        }
      }
    }
  });

  it("builds a 2D multi-directional graph with varied archetypes, room shapes, and at most one wardstone", () => {
    const topologies = new Set<string>();
    const shapes = new Set<string>();
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      topologies.add(cave.graph.rooms.map(r => `${r.gx},${r.gy}`).join("|"));
      for (const r of cave.regions) shapes.add(r.shape);
      // Every cave has East/West travel (not always North!)
      expect(cave.edges.some(e => e.dir === "E" || e.dir === "W"), `seed ${seed}: needs E/W edge`).toBe(true);
      // At most 1 wardstone per cave (breaks the repetitive 4x wardstone loop)
      expect(cave.wards.filter(Boolean).length, `seed ${seed}: at most 1 wardstone`).toBeLessThanOrEqual(1);
      // True 2D footprint (aspect ratio well below the old 5.5:1 vertical noodle)
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const c of cave.world.floor.values()) {
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.y > maxY) maxY = c.y;
      }
      expect((maxY - minY) / Math.max(1, maxX - minX), `seed ${seed}: 2D aspect ratio`).toBeLessThan(2.5);
      // Every chamber, side wing, and the chest are reachable over treads from entry (once sluice is drained)
      for (const step of cave.sluice.stairs) {
        const cell = cave.world.floor.get(caveTileKey(step.x, step.y));
        if (cell) cell.z = step.z;
      }
      const flow = new CaveFlow();
      const entry = cave.regions[0];
      flow.build(cave.world.floor, entry.x, entry.origin, 10_000, () => true, cave.world.decks);
      for (const r of cave.regions) {
        const key = caveTileKey(r.x, r.origin);
        // For ring chambers, center is a rock island; check a floor tile inside the ring
        const checkKey = cave.world.floor.has(key) ? key : caveTileKey(r.x + 60, r.origin);
        expect(flow.dist.has(checkKey), `seed ${seed}: chamber ${r.name} reachable`).toBe(true);
      }
      expect(flow.dist.has(caveTileKey(cave.chest.x, cave.chest.y)), `seed ${seed}: chest reachable`).toBe(true);
    }
    expect(topologies.size).toBeGreaterThanOrEqual(10);
    expect(shapes.size).toBeGreaterThanOrEqual(4);
  });

  it("braids the dungeon: flanking shortcut tunnels and overlook drops cycle chambers without the main passage", () => {
    let loops = 0;
    let drops = 0;
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const { floor } = cave.world;
      drops += cave.drops.length;
      for (const tunnel of cave.tunnels) {
        if (!tunnel) continue;
        const start = caveTileKey(tunnel.start.x, tunnel.start.y);
        const goal = caveTileKey(tunnel.end.x, tunnel.end.y);
        const seen = new Set([start]);
        const queue = [floor.get(start)!];
        for (let i = 0; i < queue.length && !seen.has(goal); i++) {
          const cell = queue[i];
          for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
            const key = caveTileKey(cell.x + dx, cell.y + dy);
            const n = floor.get(key);
            if (!n || seen.has(key) || cave.mainPassage.has(key) || Math.abs(n.z - cell.z) > 6) continue;
            seen.add(key);
            queue.push(n);
          }
        }
        expect(seen.has(goal), `seed ${seed}: tunnel ${tunnel.index}`).toBe(true);
        loops++;
      }
    }
    expect(loops).toBeGreaterThanOrEqual(1);
    expect(loops + drops).toBeGreaterThanOrEqual(SEEDS.length);
  });

  it("lifts overpasses over north-south main passages on rock bridges, with the passage still open below", () => {
    let bands = 0;
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const { floor, decks } = cave.world;
      const overpasses = cave.overpasses.filter(Boolean);
      bands += overpasses.length;
      for (const [key, deck] of decks) {
        expect(deck.z - floor.get(key)!.z, `seed ${seed}: headroom`).toBeGreaterThanOrEqual(OVERPASS_RISE);
      }
      // Every cave has a stacked two-story chamber with a natural-light skylight opening
      expect(cave.skylights.length, `seed ${seed}: skylight`).toBeGreaterThanOrEqual(1);
      // Sluice lever always stands on open floor (never on a curved chamber wall)
      expect(floor.has(caveTileKey(cave.sluice.x, cave.sluice.y)), `seed ${seed}: sluice on floor`).toBe(true);
      for (const overpass of overpasses) {
        if (!overpass) continue;
        const startKey = caveTileKey(overpass.start.x, overpass.start.y), goal = caveTileKey(overpass.end.x, overpass.end.y);
        const seen = new Set([startKey]);
        const queue = [floor.get(startKey)!];
        for (let i = 0; i < queue.length && !seen.has(goal); i++) {
          const cell = queue[i];
          for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
            const key = caveTileKey(cell.x + dx, cell.y + dy);
            const node = decks.get(key) ?? (cave.mainPassage.has(key) ? undefined : floor.get(key));
            const id = decks.has(key) ? key + DECK_NODE : key;
            if (!node || seen.has(id) || Math.abs(node.z - cell.z) > CAVE_STEP) continue;
            seen.add(id);
            queue.push(node);
          }
        }
        expect(seen.has(goal), `seed ${seed}: overpass ${overpass.index}`).toBe(true);
      }
    }
    expect(bands).toBeGreaterThanOrEqual(4);
  });

  it("keeps a walker on its own level at a bridge: rails up top, open passage beneath", () => {
    const cave = buildCave(SEEDS[1]);
    const { floor, decks } = cave.world;
    // A deck whose north side opens over the passage below (an overpass bridge, not an N/S causeway).
    const [key, deck] = [...decks].find(([, d]) => {
      const north = floor.get(caveTileKey(d.x, d.y + CAVE_TILE));
      return !decks.has(caveTileKey(d.x, d.y + CAVE_TILE)) && !!north && north.z < d.z - CAVE_STEP;
    })!;
    const below = floor.get(key)!;
    // The deck's open north edge is a lip up top; down on the passage nothing is there.
    expect(onCliffLip(floor, deck.x + 6, deck.y + CAVE_TILE - 1, decks, deck.z)).toBe(true);
    expect(onCliffLip(floor, deck.x + 6, deck.y + CAVE_TILE - 1, decks, below.z)).toBe(false);
    // A route from the deck to the passage just north of it goes the long way round, not over the side.
    const flow = new CaveFlow();
    const north = floor.get(caveTileKey(deck.x, deck.y + CAVE_TILE))!;
    flow.build(floor, north.x + 6, north.y + 6, 200, () => true, decks, north.z);
    expect(flow.dist.get(key)).toBe(1);
    expect(flow.dist.get(key + DECK_NODE) ?? Infinity).toBeGreaterThan(4);
  });

  it("walks the hero under a bridge and across it, each on its own level", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    sim.discoverCave();
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave!;
    const { floor, decks } = cave.world;
    const [key, deck] = [...decks].find(([, d]) => {
      const north = floor.get(caveTileKey(d.x, d.y + CAVE_TILE));
      const south = floor.get(caveTileKey(d.x, d.y - CAVE_TILE));
      return !decks.has(caveTileKey(d.x, d.y + CAVE_TILE))
        && decks.has(caveTileKey(d.x + CAVE_TILE, d.y)) && decks.has(caveTileKey(d.x - CAVE_TILE, d.y))
        && !!north && north.z < d.z - CAVE_STEP && !!south && south.z < d.z - CAVE_STEP;
    })!;
    const walk = (code: string, ticks: number) => {
      sim.setKey(code, true);
      for (let i = 0; i < ticks; i++) {
        sim.enemies.length = 0;
        sim.step();
      }
      sim.setKey(code, false);
    };
    const open = () => {
      cave.index = cave.regions.findIndex(region => region.gateY > deck.y + 60);
      cave.cleared = true;
    };
    // Underneath: the hero keeps to the passage floor as it walks north beneath the deck.
    open();
    const below = floor.get(key)!;
    Object.assign(sim.hero, { x: deck.x + 6, y: deck.y - 6, z: floor.get(caveTileKey(deck.x, deck.y - CAVE_TILE))?.z ?? below.z, hp: 999, maxHp: 999 });
    walk("KeyW", 4);
    expect(sim.hero.z).toBeLessThan(deck.z - CAVE_STEP);
    // On top: the hero stays on the deck and the rail stops it stepping off the north side.
    open();
    Object.assign(sim.hero, { x: deck.x + 6, y: deck.y + 6, z: deck.z });
    walk("KeyW", 30);
    expect(sim.hero.z).toBe(deck.z);
    expect(decks.has(caveTileKey(sim.hero.x, sim.hero.y))).toBe(true);
  });

  it("maps what the hero has seen, glimpses the side routes, and holds still while the map is open", () => {
    let sim: LittleFireSim | null = null;
    for (let s = 1; s <= 40; s++) {
      const candidate = new LittleFireSim({ width: 233, height: 320 });
      candidate.startGame("melee");
      candidate.seed = s * 997;
      candidate.discoverCave();
      Object.assign(candidate.hero, candidate.caveEntrance);
      if (candidate.enterCave() && candidate.cave!.tunnels.some(Boolean)) {
        sim = candidate;
        break;
      }
    }
    expect(sim).not.toBeNull();
    const cave = sim!.cave!;
    expect(sim!.caveSeen.has(caveTileKey(sim!.hero.x, sim!.hero.y))).toBe(true);
    expect([...sim!.caveSeen].some(key => cave.world.floor.get(key)!.y > cave.regions[2].origin)).toBe(false);
    // Any glimpse of a side tunnel marks the whole tunnel.
    const band = cave.tunnels.findIndex(Boolean);
    const tile = cave.world.floor.get(cave.tunnels[band]!.tiles[10])!;
    cave.index = band;
    cave.cleared = true;
    Object.assign(sim!.hero, { x: tile.x + 6, y: tile.y + 6, z: tile.z, hp: 999, maxHp: 999 });
    sim!.enemies.length = 0;
    sim!.step();
    expect(sim!.caveGlimpsed.has(`t${band}`)).toBe(true);
    // M opens the map and the cave holds still; Escape closes it without leaving the cave.
    sim!.setKey("KeyM", true);
    sim!.setKey("KeyM", false);
    expect(sim!.showMap).toBe(true);
    const at = { x: sim!.hero.x, y: sim!.hero.y };
    sim!.setKey("KeyW", true);
    for (let i = 0; i < 20; i++) sim!.step();
    expect({ x: sim!.hero.x, y: sim!.hero.y }).toEqual(at);
    sim!.setKey("Escape", true);
    expect(sim!.showMap).toBe(false);
    expect(sim!.cave).not.toBeNull();
  });

  it("lights each route in its own colour: violet down the tunnels, blue along the high roads", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed, seed % 4);
      const lamps = [...cave.scenery.lamps.values()].flat();
      const near = (keys: Iterable<number>, lamp: { x: number; y: number }) => [...keys].some(key => {
        const tile = cave.world.floor.get(key) ?? cave.world.decks.get(key);
        return !!tile && Math.abs(tile.x + 6 - lamp.x) < 40 && Math.abs(tile.y + 6 - lamp.y) < 14;
      });
      const violet = lamps.filter(lamp => lamp.tint === "violet"), blue = lamps.filter(lamp => lamp.tint === "blue");
      const tunnels = cave.tunnels.filter(tunnel => tunnel !== null), overpasses = cave.overpasses.filter(overpass => overpass !== null);
      expect(violet.length, `seed ${seed}`).toBeGreaterThanOrEqual(tunnels.length * 4);
      expect(blue.length, `seed ${seed}`).toBeGreaterThanOrEqual(overpasses.length * 4);
      expect(violet.every(lamp => near(cave.tunnelTiles, lamp)), `seed ${seed}`).toBe(true);
      expect(blue.every(lamp => overpasses.some(overpass => near(overpass.tiles, lamp))), `seed ${seed}`).toBe(true);
      // The main stairs keep their amber lanterns.
      expect(lamps.some(lamp => !lamp.tint && near(cave.mainPassage, lamp)), `seed ${seed}`).toBe(true);
    }
  });

  it("builds crypt chambers in dressed stone, with side vaults and collapses, while raw caves stay natural", () => {
    let vaults = 0, collapsed = 0;
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      for (const key of cave.built) {
        expect(cave.tunnelTiles.has(key), `seed ${seed}: tunnel built`).toBe(false);
      }
      for (const [index, region] of cave.regions.entries()) {
        const room = cave.rooms[index];
        let hall = 0, dressed = 0;
        for (const tile of room.floor.values()) {
          if (Math.abs(tile.x + 6) >= room.chamberWidth || Math.abs(tile.y + 6) >= room.chamberDepth) continue;
          hall++;
          if (cave.built.has(caveTileKey(tile.x + region.x, tile.y + region.origin))) dressed++;
        }
        if (!region.crypt) {
          expect(dressed, `seed ${seed} chamber ${index}`).toBe(0);
          continue;
        }
        expect(dressed / hall, `seed ${seed} chamber ${index}`).toBeGreaterThan(0.75);
        collapsed += hall - dressed;
      }
      for (const vault of cave.cryptCells) {
        expect(cave.built.has(caveTileKey(vault.door.x, vault.door.y))).toBe(true);
        expect(cave.world.pots.some(pot => pot.x === vault.x && pot.y === vault.y)).toBe(true);
      }
      vaults += cave.cryptCells.length;
    }
    expect(vaults).toBeGreaterThan(0);
    expect(collapsed).toBeGreaterThan(SEEDS.length * 5);
  });

  it("stands every pot, pillar, brazier and courtyard stone on floor, curved walls or not", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      for (const prop of [...cave.world.pots, ...cave.world.pillars, ...cave.ruins, ...cave.world.decor]) {
        for (const [dx, dy] of [[-4, -4], [4, -4], [-4, 4], [4, 4]]) {
          expect(cave.world.floor.has(caveTileKey(prop.x + dx, prop.y + dy)), `seed ${seed} ${prop.x},${prop.y}`).toBe(true);
        }
      }
    }
  });

  it("keeps routes out of every tile a courtyard column stands on, even on a tile corner", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed, seed % 4);
      for (const ruin of cave.ruins.filter(ruin => ruin.kind === "column")) {
        for (const [dx, dy] of [[-4, -4], [3.9, -4], [-4, 3.9], [3.9, 3.9]]) {
          const key = caveTileKey(ruin.x + dx, ruin.y + dy);
          if (cave.world.floor.has(key)) expect(cave.blocked.has(key), `seed ${seed} column ${ruin.x},${ruin.y}`).toBe(true);
        }
      }
    }
  });

  // A ward stone gates its chamber, so the hero must be able to walk up to it
  // without breaking a pot. One once sat in a spring pocket plugged by crystals.
  it("leaves every ward stone in reach from the main passage", () => {
    // 32 caves here; a 1,600-cave sweep found none sealed once the fix went in.
    for (let seed = 1; seed <= 32; seed++) {
      const cave = buildCave(seed * 7919, seed % 4);
      const open = (c: number, r: number) => {
        const key = caveTileKey(c * CAVE_TILE, r * CAVE_TILE);
        return !cave.blocked.has(key) && !cave.potTiles.has(key);
      };
      cave.regions.forEach((region, index) => {
        const ward = cave.wards[index];
        if (!ward) return;
        const flow = new CaveFlow();
        const gate = region.passage[region.passage.length - 1];
        flow.build(cave.world.floor, gate.x, gate.y, 10_000, open, cave.world.decks);
        // The hero isn't held to tile centres: from a tile beside the stone's footprint it steps within lighting range.
        const near = [...flow.dist.keys()].some(key => {
          const cell = cave.world.floor.get(key);
          return !!cell && Math.hypot(cell.x + 6 - ward.x, cell.y + 6 - ward.y) < 20;
        });
        expect(near, `seed ${seed * 7919} chamber ${index} ward ${ward.x},${ward.y}`).toBe(true);
      });
    }
  }, 15_000);

  it("makes braziers, ward stones, pots and the sluice lever solid", () => {
    const cave = SEEDS.map(s => buildCave(s)).find(c => c.wards.some(Boolean))!;
    const pot = cave.world.pots[0];
    const ward = cave.wards.find(w => w !== null)!;
    for (const prop of [cave.world.decor[0], ward, cave.sluice, pot]) expect(caveBodyAt(cave, prop.x, prop.y)).toBe(true);
    pot.broken = true;
    expect(caveBodyAt(cave, pot.x, pot.y)).toBe(false);
  });

  it("spawns real ambush foes when the hero approaches a grotto or wardstone pocket", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    sim.discoverCave();
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave!;
    const zone = cave.sideZones.find(z => z.kind === "grotto" || z.kind === "ward_pocket")!;
    expect(zone).toBeDefined();
    sim.enemies.length = 0;
    Object.assign(sim.hero, { x: zone.x, y: zone.y, z: zone.z, hp: 999, maxHp: 999 });
    sim.step();
    expect(sim.enemies.length).toBeGreaterThan(0);
  });

  it("carves open-air sunken chasms and monotonic cliffside stairs reachable across 50 seeds", () => {
    let viaductCount = 0;
    for (let seed = 1; seed <= 50; seed++) {
      const cave = buildCave(seed * 997, seed % 4);
      const r1 = cave.regions[1];
      const { floor, decks } = cave.world;
      // Multiple skylights (open chasm + optional deep viaduct) with organic double-volume spires
      expect(cave.skylights.length, `seed ${seed}: skylights`).toBeGreaterThanOrEqual(2);
      if (cave.skylights.some(s => s.kind === "viaduct")) viaductCount++;
      expect(cave.skylights.some(s => s.kind === "chasm" && s.spires.length >= 2), `seed ${seed}: chasm spires`).toBe(true);
      // Chamber 1 interior must be genuinely open air (not a closed box with a tiny hole)
      let interior = 0, openAir = 0;
      const lowerZ = r1.level - 27;
      for (const cell of floor.values()) {
        if (Math.abs(cell.x + 6 - r1.x) >= r1.width - 24 || Math.abs(cell.y + 6 - r1.origin) >= r1.depth - 24) continue;
        interior++;
        if (cell.z === lowerZ && !decks.has(caveTileKey(cell.x, cell.y))) openAir++;
      }
      expect(openAir / Math.max(1, interior), `seed ${seed}: open double-volume ratio`).toBeGreaterThan(0.32);

      // Walkable 3D BFS (strictly |Δz| <= 3 per tile) from Room 0 down the open-air cliffside stairs to Lower Chasm!
      const startKey = caveTileKey(0, 0);
      const start = floor.get(startKey)!;
      const visited = new Set<string>([`${startKey}:${start.z}`]);
      const queue: { x: number; y: number; z: number }[] = [{ x: start.x, y: start.y, z: start.z }];
      let reachedLowerChasm = false;
      for (let i = 0; i < queue.length; i++) {
        const cur = queue[i];
        if (cur.z === lowerZ && Math.abs(cur.x + 6 - r1.x) < r1.width - 24 && Math.abs(cur.y + 6 - r1.origin) < r1.depth - 24) {
          reachedLowerChasm = true;
          break;
        }
        for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
          const nk = caveTileKey(cur.x + dx, cur.y + dy);
          for (const surf of [floor.get(nk), decks.get(nk)]) {
            if (!surf || Math.abs(surf.z - cur.z) > 3) continue;
            const id = `${nk}:${surf.z}`;
            if (visited.has(id)) continue;
            visited.add(id);
            queue.push({ x: surf.x, y: surf.y, z: surf.z });
          }
        }
      }
      const bx = Math.round(r1.x / CAVE_TILE) * CAVE_TILE;
      const by = Math.round(r1.origin / CAVE_TILE) * CAVE_TILE;
      const sx = bx - 5 * CAVE_TILE, sy = by - 7 * CAVE_TILE;
      const kTop = caveTileKey(sx, sy), kBridge = caveTileKey(sx, sy - CAVE_TILE), kMid = caveTileKey(bx, sy - CAVE_TILE);
      expect(
        reachedLowerChasm,
        `seed ${seed}: top=${floor.get(kTop)?.z}/${decks.get(kTop)?.z} visTop=${visited.has(`${kTop}:${r1.level}`)} bridge=${floor.get(kBridge)?.z}/${decks.get(kBridge)?.z} visBr=${visited.has(`${kBridge}:${r1.level}`)} mid=${floor.get(kMid)?.z}/${decks.get(kMid)?.z} visMid=${visited.has(`${kMid}:${r1.level}`)}`,
      ).toBe(true);
    }
    expect(viaductCount).toBeGreaterThanOrEqual(30);
  }, 20_000);

  // The Great Shaft: a fight room sunk a long way below its rim, whose ledge ramps from the way in down to the
  // floor and the way out. It has to be walkable, deep, and open to the floor from the rim.
  it("sinks one fight room into a deep shaft whose ledge ramps from its rim down to its floor", () => {
    let shaftCount = 0;
    for (let seed = 1; seed <= 50; seed++) {
      const cave = buildCave(seed * 997, seed % 4);
      const shaft = cave.shaft;
      if (!shaft) continue;
      shaftCount++;
      const { floor } = cave.world;
      const region = cave.regions[shaft.index];
      expect(region.top, `seed ${seed}: rim`).toBe(shaft.top);
      expect(shaft.top - shaft.floor, `seed ${seed}: drop`).toBeGreaterThanOrEqual(48);
      expect(shaft.top - shaft.floor).toBeLessThanOrEqual(SHAFT_DROP);
      // Everything past the shaft sits below its floor; the rooms before it sit above its rim.
      const sanctum = cave.regions[cave.regions.length - 1];
      expect(sanctum.level, `seed ${seed}: sanctum below the shaft`).toBeLessThan(shaft.floor);
      // Walk from the rim's top landing (a ring tile at the rim) to the shaft floor's middle, a tread at a time,
      // round solid props.
      const rim = [...shaft.ring].map(k => floor.get(k)!).find(c => c.z === shaft.top)!;
      const goal = floor.get(caveTileKey(shaft.x, shaft.y))!;
      expect(goal.z, `seed ${seed}: open floor at the middle`).toBe(shaft!.floor);
      const seen = new Set([caveTileKey(rim.x, rim.y)]);
      const queue = [rim];
      let reached = false;
      for (let i = 0; i < queue.length && !reached; i++) {
        const cur = queue[i];
        for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
          const key = caveTileKey(cur.x + dx, cur.y + dy);
          const next = floor.get(key);
          if (!next || seen.has(key) || cave.blocked.has(key) || Math.abs(next.z - cur.z) > CAVE_STEP) continue;
          seen.add(key);
          if (next === goal) reached = true;
          queue.push(next);
        }
      }
      expect(reached, `seed ${seed}: rim to floor`).toBe(true);
      // Most of the shaft is open drop: the floor tiles far outnumber the ledge.
      const inside = [...floor.values()].filter(c => Math.abs(c.x + 6 - shaft!.x) < shaft!.halfWidth
        && Math.abs(c.y + 6 - shaft!.y) < shaft!.halfDepth);
      const deep = inside.filter(c => c.z === shaft!.floor).length;
      expect(deep / inside.length, `seed ${seed}: open floor share`).toBeGreaterThan(0.4);
    }
    expect(shaftCount).toBeGreaterThanOrEqual(10);
  }, 20_000);

  it("carves one-way overlook drops and far-side gate levers that open barred doors", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    sim.seed = 42;
    sim.discoverCave();
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave!;
    expect(cave.drops.length).toBeGreaterThanOrEqual(1);
    const drop = cave.drops[0];
    expect(drop.dz).toBeGreaterThan(CAVE_STEP);
    // Stand on the rim lip: tapping off-floor rock (raycast -> null) must NOT trigger the drop.
    Object.assign(sim.hero, { x: drop.lipX, y: drop.lipY, z: drop.lipZ, hp: 999, maxHp: 999 });
    sim.enemies.length = 0;
    expect(sim.nearbyCaveDrop).not.toBeNull();
    sim.raycast = () => null;
    sim.down(120, 160);
    sim.up();
    expect(sim["caveMode"].dropHop).toBeNull();
    sim.raycast = null;
    expect(sim.performAction()).toBe(true);
    for (let i = 0; i < 32; i++) sim.step();
    expect(Math.hypot(sim.hero.x - drop.landX, sim.hero.y - drop.landY)).toBeLessThan(8);
    expect(Math.abs(sim.hero.z - drop.landZ)).toBeLessThanOrEqual(CAVE_STEP);
    // Landing on the lower side of the seam must never re-offer DROP.
    expect(sim.nearbyCaveDrop).toBeNull();
    // Pull the far-side lever inside the dropped-into room to unbar its gate
    const barred = cave.gates.find(g => g.openFromFar && g.toRegion === drop.toRegion);
    expect(barred).toBeDefined();
    expect(barred!.lever).toBeDefined();
    expect(sim.isCaveGateOpen(barred!)).toBe(false);
    // Approaching from the near (`fromRegion`) side shows BARRED and cannot unbar.
    const nearDx = barred!.dir === "E" ? -16 : barred!.dir === "W" ? 16 : 0;
    const nearDy = barred!.dir === "N" ? -16 : barred!.dir === "S" ? 16 : 0;
    Object.assign(sim.hero, { x: barred!.x + nearDx, y: barred!.y + nearDy, z: barred!.z });
    expect(sim.nearbyBarredGate).toBe(barred);
    expect(sim.nearbyGateLever).toBeNull();
    // Approaching from the far (`toRegion`) side directly at the gate offers UNBAR GATE and opens it!
    Object.assign(sim.hero, { x: barred!.x - nearDx, y: barred!.y - nearDy, z: barred!.z });
    expect(sim.nearbyBarredGate).toBeNull();
    expect(sim.nearbyGateLever).toBe(barred);
    expect(sim.performAction()).toBe(true);
    expect(sim.isCaveGateOpen(barred!)).toBe(true);
  });

  it("rejects drop softlocks where the return path needs an uncollected key, and keeps valid drops usable", () => {
    // Unsafe layout: overlook wing (6) holds key6, and the only walking path back from vault (7)
    // crosses the key6-locked main edge 3->4. Dropping before clearing room 6 would softlock.
    const unsafe: RGraph = {
      nodes: [
        { id: 0, gx: 0, gy: 0, role: "entry", depth: 0 },
        { id: 1, gx: 0, gy: 1, role: "combat", depth: 1 },
        { id: 2, gx: 0, gy: 2, role: "sanctuary", depth: 2 },
        { id: 3, gx: 1, gy: 2, role: "combat", depth: 3 },
        { id: 4, gx: 1, gy: 3, role: "combat", depth: 4 },
        { id: 5, gx: 0, gy: 3, role: "sanctum", depth: 6 },
        { id: 6, gx: 2, gy: 2, role: "side_wing", depth: 4, keyId: "key6", relief: "balconies", overlooks: 7 },
        { id: 7, gx: 2, gy: 3, role: "side_wing", depth: 5 },
      ],
      edges: [
        { a: 0, b: 1, kind: "main" },
        { a: 1, b: 2, kind: "main" },
        { a: 2, b: 3, kind: "main" },
        { a: 3, b: 4, kind: "main", lock: "key6" },
        { a: 4, b: 5, kind: "main" },
        { a: 3, b: 6, kind: "branch" },
        { a: 4, b: 7, kind: "branch", lock: "door4_7", openFromFar: true },
        { a: 6, b: 7, kind: "drop", oneWay: true },
      ],
      trace: [],
    };
    expect(validateRewriteGraph(unsafe)).toContain("drop-softlock@6->7");

    // Seed 7 and a sweep of seeds must only commit graphs whose drops return to entry with zero pre-collected keys.
    for (let seed = 1; seed <= 30; seed++) {
      const g = planCaveGraphRewritten(seed);
      expect(g, `seed ${seed}`).not.toBeNull();
      expect(validateRewriteGraph(g!), `seed ${seed}`).toEqual([]);
      for (const e of g!.edges) {
        if (e.kind === "drop") expect(reach(g!, e.b, false).has(0), `seed ${seed} drop ${e.a}->${e.b}`).toBe(true);
      }
      // A room with a wardstone must never also have a key-locked or far-barred outgoing gate.
      const cave = buildCave(seed);
      for (const [idx, ward] of cave.wards.entries()) {
        if (!ward) continue;
        const lockedOut = cave.gates.filter(gt => gt.regionIndex === idx && (gt.lock || gt.openFromFar));
        expect(lockedOut, `seed ${seed} room ${idx} wardstone + lock conflict`).toEqual([]);
      }
    }
  });

  it("carves both center-span and perimeter-catwalk Figure-8 skybridges with continuous high decks", () => {
    let spans = 0, catwalks = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const cave = buildCave(seed);
      for (const sb of cave.skybridges) {
        if (sb.style === "span") spans++;
        else catwalks++;
        const over = cave.regions[sb.overRegion];
        expect(sb.bridgeZ - over.level, `seed ${seed} skybridge clearance`).toBeGreaterThanOrEqual(27);
        const midKey = caveTileKey(sb.x, sb.y);
        const midTile = cave.world.decks.get(midKey) ?? cave.world.floor.get(midKey);
        expect(midTile?.z, `seed ${seed} ${sb.style} midpoint z`).toBe(sb.bridgeZ);
        const deckCount = sb.tiles.filter(k => cave.world.decks.has(k)).length;
        expect(deckCount, `seed ${seed} ${sb.style} deck tiles`).toBeGreaterThanOrEqual(12);
      }
    }
    expect(spans).toBeGreaterThan(0);
    expect(catwalks).toBeGreaterThan(0);
  });
});
