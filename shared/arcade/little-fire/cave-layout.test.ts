import { describe, expect, it } from "vitest";
import { buildCave, caveBodyAt, CAVE_DESCENT, CAVE_TILE, caveTileKey, CRYPT_FROM, OVERPASS_RISE } from "./cave";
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

  it("descends a chamber at a time down stairs of single treads", () => {
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const { floor } = cave.world;
      for (const [index, region] of cave.regions.entries()) {
        expect(region.level).toBe(-CAVE_DESCENT * index);
        expect(floor.get(caveTileKey(region.x, region.origin))?.base).toBe(region.level);
        const next = cave.regions[index + 1];
        if (!next) continue;
        // Down the passage centreline the floor only ever steps down, one tread at a time.
        let previous = region.level;
        const nextStart = 2 * next.origin - next.gateY;
        for (const point of region.passage) {
          if (point.y < region.gateY || point.y >= nextStart) continue;
          const cell = floor.get(caveTileKey(point.x, point.y));
          if (!cell) continue;
          expect(previous - cell.z, `seed ${seed} passage ${index}`).toBeGreaterThanOrEqual(0);
          expect(previous - cell.z, `seed ${seed} passage ${index}`).toBeLessThanOrEqual(3);
          previous = cell.z;
        }
        expect(previous, `seed ${seed} passage ${index} reaches the next level`).toBe(next.level);
      }
    }
  });

  it("braids the spine: side tunnels reach the next chamber without the main passage", () => {
    let loops = 0;
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const { floor } = cave.world;
      for (const tunnel of cave.tunnels) {
        if (!tunnel) continue;
        const next = cave.regions[tunnel.index + 1];
        const goal = caveTileKey(tunnel.end.x, tunnel.end.y);
        const start = caveTileKey(tunnel.start.x, tunnel.start.y);
        // Walk treads only, never setting foot on the main passage.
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
        expect(seen.has(goal), `seed ${seed}: tunnel ${tunnel.index} to ${next.name}`).toBe(true);
        loops++;
      }
      // Tunnels plus gallery links: at least four loops in every (eight-chamber) cave.
      expect(cave.tunnels.filter(Boolean).length, `seed ${seed}`).toBeGreaterThanOrEqual(2);
      expect(cave.tunnels.filter(Boolean).length + cave.galleryLinks.filter(Boolean).length, `seed ${seed}`).toBeGreaterThanOrEqual(4);
    }
    expect(loops).toBeGreaterThanOrEqual(SEEDS.length * 2);
  });

  it("lifts an overpass over the main passage on a bridge, with the passage still open below", () => {
    let bands = 0;
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const { floor, decks } = cave.world;
      const overpasses = cave.overpasses.filter(Boolean);
      expect(overpasses.length, `seed ${seed}`).toBeGreaterThanOrEqual(2);
      bands += overpasses.length;
      for (const [key, deck] of decks) {
        expect(cave.mainPassage.has(key), `seed ${seed}: deck over the main passage`).toBe(true);
        expect(deck.z - floor.get(key)!.z, `seed ${seed}: headroom`).toBeGreaterThanOrEqual(OVERPASS_RISE);
      }
      for (const overpass of overpasses) {
        if (!overpass) continue;
        // Over the top: never setting foot on the passage floor, only on the decks above it.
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
    // Most of the eleven stretches between chambers have a high road.
    expect(bands / SEEDS.length).toBeGreaterThan(3.5);
  });

  it("keeps a walker on its own level at a bridge: rails up top, open passage beneath", () => {
    const cave = buildCave(SEEDS[1]);
    const { floor, decks } = cave.world;
    // A deck whose north side opens over the passage, not onto the overpass's own stair.
    const [key, deck] = [...decks].find(([, d]) => !decks.has(caveTileKey(d.x, d.y + CAVE_TILE))
      && cave.mainPassage.has(caveTileKey(d.x, d.y + CAVE_TILE)))!;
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
    const [key, deck] = [...decks].find(([, d]) => decks.has(caveTileKey(d.x + CAVE_TILE, d.y)) && decks.has(caveTileKey(d.x - CAVE_TILE, d.y)))!;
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
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    sim.discoverCave();
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave!;
    expect(sim.caveSeen.has(caveTileKey(sim.hero.x, sim.hero.y))).toBe(true);
    expect([...sim.caveSeen].some(key => cave.world.floor.get(key)!.y > cave.regions[2].origin)).toBe(false);
    // Any glimpse of a side tunnel marks the whole tunnel.
    const band = cave.tunnels.findIndex(Boolean);
    const tile = cave.world.floor.get(cave.tunnels[band]!.tiles[10])!;
    cave.index = band;
    cave.cleared = true;
    Object.assign(sim.hero, { x: tile.x + 6, y: tile.y + 6, z: tile.z, hp: 999, maxHp: 999 });
    sim.enemies.length = 0;
    sim.step();
    expect(sim.caveGlimpsed.has(`t${band}`)).toBe(true);
    // M opens the map and the cave holds still; Escape closes it without leaving the cave.
    sim.setKey("KeyM", true);
    sim.setKey("KeyM", false);
    expect(sim.showMap).toBe(true);
    const at = { x: sim.hero.x, y: sim.hero.y };
    sim.setKey("KeyW", true);
    for (let i = 0; i < 20; i++) sim.step();
    expect({ x: sim.hero.x, y: sim.hero.y }).toEqual(at);
    sim.setKey("Escape", true);
    expect(sim.showMap).toBe(false);
    expect(sim.cave).not.toBeNull();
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

  it("builds the crypt square in dressed stone, with side vaults and collapses, while the raw cave wanders", () => {
    let vaults = 0, collapsed = 0;
    for (const seed of SEEDS) {
      const cave = buildCave(seed);
      const { floor } = cave.world;
      for (const key of cave.built) {
        const cell = floor.get(key)!;
        // Only the crypt stretch is built, and never a side way through the rock.
        const first = cave.regions[CRYPT_FROM];
        expect(cell.y, `seed ${seed}`).toBeGreaterThanOrEqual(2 * first.origin - first.gateY);
        expect(cave.tunnelTiles.has(key), `seed ${seed}: tunnel built`).toBe(false);
      }
      for (const [index, region] of cave.regions.entries()) {
        const room = cave.rooms[index];
        let hall = 0, dressed = 0;
        const edges = new Set<number>();
        for (const tile of room.floor.values()) {
          if (Math.abs(tile.x + 6) >= room.chamberWidth || Math.abs(tile.y + 6) >= room.chamberDepth) continue;
          hall++;
          if (cave.built.has(caveTileKey(tile.x + region.x, tile.y + region.origin))) dressed++;
          // The east wall of the middle of the hall: one straight line in the crypt.
          if (Math.abs(tile.y + 6) < room.chamberDepth * 0.8 && !room.floor.has(caveTileKey(tile.x + CAVE_TILE, tile.y))
            && tile.x > 0) edges.add(tile.x);
        }
        if (index < CRYPT_FROM) {
          expect(dressed, `seed ${seed} chamber ${index}`).toBe(0);
          // Raw cave wanders: the same wall steps in and out down the hall.
          if (index > 0) expect(edges.size, `seed ${seed} chamber ${index}: organic east wall`).toBeGreaterThanOrEqual(2);
          continue;
        }
        expect(dressed / hall, `seed ${seed} chamber ${index}`).toBeGreaterThan(0.8);
        collapsed += hall - dressed;
        expect(edges.size, `seed ${seed} chamber ${index}: straight east wall`).toBeLessThanOrEqual(2);
      }
      for (const vault of cave.cryptCells) {
        expect(cave.built.has(caveTileKey(vault.door.x, vault.door.y))).toBe(true);
        expect(cave.world.pots.some(pot => pot.x === vault.x && pot.y === vault.y)).toBe(true);
      }
      vaults += cave.cryptCells.length;
    }
    expect(vaults / SEEDS.length).toBeGreaterThan(2.5);
    expect(collapsed).toBeGreaterThan(SEEDS.length * 10);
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
    const cave = buildCave(11);
    const pot = cave.world.pots[0];
    const ward = cave.wards.find(w => w !== null)!;
    for (const prop of [cave.world.decor[0], ward, cave.sluice, pot]) expect(caveBodyAt(cave, prop.x, prop.y)).toBe(true);
    pot.broken = true;
    expect(caveBodyAt(cave, pot.x, pot.y)).toBe(false);
  });
});
