import type { CaveGrowth } from "./cave-habitats";
import { bucketCaveScenery } from "./cave-scenery";
import { collapseRuin } from "./cave-ruins";
import { hash2, mulberry32 } from "../pixel/terrain";

export const CAVE_TILE = 12;
const NECK_HALF_WIDTH = 2 * CAVE_TILE;
const NECK_LENGTH = 5 * CAVE_TILE;

export function caveTileKey(x: number, y: number): string {
  return `${Math.floor(x / CAVE_TILE)},${Math.floor(y / CAVE_TILE)}`;
}

export function caveHeight(room: { stairStart: number; stairSide: number }, x: number): number {
  const steps = Math.floor((x * room.stairSide - room.stairStart) / CAVE_TILE);
  return Math.max(0, Math.min(4, steps)) * 3;
}

export const CAVE_STYLES = [
  { name: "Frost Grotto", floor: [42, 60, 78], wall: [68, 91, 111], trim: [131, 192, 211], prop: "ice" },
  { name: "Ember Vault", floor: [62, 40, 38], wall: [87, 54, 51], trim: [231, 139, 70], prop: "brazier" },
  { name: "Moss Hollow", floor: [47, 61, 47], wall: [67, 84, 62], trim: [153, 202, 111], prop: "roots" },
  { name: "Buried Shrine", floor: [61, 51, 66], wall: [88, 72, 94], trim: [203, 160, 214], prop: "relic" },
] as const;

export function buildCave(seed: number, styleIndex = (seed >>> 0) % CAVE_STYLES.length) {
  const roll = mulberry32(seed ^ 0x526f636b);
  const mirrored = roll() < 0.5 ? -1 : 1;
  const layouts = [
    { name: "LANTERN DESCENT", width: 96, depth: 120 },
    { name: "FLOODED GALLERY", width: 180, depth: 144 },
    { name: "SPRING BASIN", width: 144, depth: 156, sanctuary: true },
    { name: "MOSS TERRACES", width: 156, depth: 192 },
    { name: "CRYSTAL FIELDS", width: 192, depth: 168 },
    { name: "UNDERGROUND OASIS", width: 168, depth: 180, sanctuary: true },
    { name: "BLACKWATER HALL", width: 192, depth: 192 },
    { name: "RUINED COURT", width: 180, depth: 192 },
    { name: "QUIET GROTTO", width: 144, depth: 168, sanctuary: true },
    { name: "DROWNED ARCHES", width: 180, depth: 204 },
    { name: "THE LOWER VAULT", width: 156, depth: 192 },
    { name: "GUARDIAN'S SANCTUM", width: 180, depth: 216 },
  ];
  const rooms = layouts.map(({ width, depth, sanctuary }, index) => {
    const springKind = sanctuary ? ((index + seed) % 2 === 0 ? "lake" : "fountain") : "seep";
    const chamberWidth = width + Math.floor(roll() * 3) * CAVE_TILE;
    const chamberDepth = depth + Math.floor(roll() * 3) * CAVE_TILE;
    const halfLength = chamberDepth + NECK_LENGTH;
    const side = index % 2 ? -mirrored : mirrored;
    const spurLength = 72 + Math.floor(roll() * 5) * CAVE_TILE;
    const hasSecret = index > 0 && index < layouts.length - 1 && (index + seed) % 4 === 1;
    const halfWidth = chamberWidth + Math.max(spurLength + 36, hasSecret ? 228 : 120);
    const spurY = index === 0 ? 0 : (Math.floor(roll() * 5) - 2) * CAVE_TILE;
    const pocketX = chamberWidth + spurLength;
    const pocketY = spurY + (roll() < 0.5 ? -1 : 1) * (48 + Math.floor(roll() * 4) * CAVE_TILE);
    const floor = new Map<string, { x: number; y: number }>();
    const carve = (left: number, bottom: number, right: number, top: number) => {
      for (let y = bottom; y < top; y += CAVE_TILE) {
        for (let x = left; x < right; x += CAVE_TILE) floor.set(caveTileKey(x, y), { x, y });
      }
    };
    const carveSide = (left: number, bottom: number, right: number, top: number) => {
      if (side > 0) carve(left, bottom, right, top);
      else carve(-right, bottom, -left, top);
    };
    // Stagger the chamber edge in tile-sized shelves, preserving the open
    // centre for combat and the entrances at either end.
    for (let y = -chamberDepth; y < chamberDepth; y += CAVE_TILE) {
      const edge = Math.abs(y + CAVE_TILE / 2) / chamberDepth;
      const inset = edge > 0.8 ? 2 * CAVE_TILE : edge > 0.6 ? CAVE_TILE : 0;
      const edgeCut = edge > 0.45 && Math.sin(y / 36 + index) > 0.3 ? CAVE_TILE : 0;
      carve(-chamberWidth + inset + (side < 0 ? edgeCut : 0), y,
        chamberWidth - inset - (side > 0 ? edgeCut : 0), y + CAVE_TILE);
    }
    carve(-NECK_HALF_WIDTH, -halfLength, NECK_HALF_WIDTH, -chamberDepth);
    carve(-NECK_HALF_WIDTH, chamberDepth, NECK_HALF_WIDTH, halfLength);
    // Side galleries climb toward a spring and loop back into the cavern.
    carveSide(chamberWidth, spurY - 12, pocketX + 12, spurY + 12);
    carveSide(pocketX - 12, Math.min(spurY, pocketY) - 12, pocketX + 12, Math.max(spurY, pocketY) + 12);
    carveSide(pocketX - 24, pocketY - 24, pocketX + 36, pocketY + 24);
    // A second winding side passage makes the chamber part of a wider cave.
    carveSide(-chamberWidth - 72, -48, -chamberWidth, -12);
    carveSide(-chamberWidth - 96, -84, -chamberWidth - 48, -24);
    carveSide(-chamberWidth - 120, -108, -chamberWidth - 48, -60);

    const pillar = (x: number, y: number, radius: number) => ({ x: x * mirrored, y, radius });
    const pillars = index === 0 ? [pillar(-38, 2, 10)] : index === 1
      ? [pillar(-43, -24, 14), pillar(43, 22, 14), pillar(-47, 53, 10)]
      : [pillar(-62, 15, 12), pillar(62, 15, 12)];
    const pots = [
      { x: -chamberWidth + 42, y: -chamberDepth + 24 },
      { x: chamberWidth - 42, y: chamberDepth - 31 },
      { x: (pocketX + 17) * side, y: pocketY },
      { x: (pocketX - 11) * side, y: pocketY + 12 },
    ].map((pot, i) => ({ ...pot, healing: i === 2 ? 8 : 0, broken: false }));
    const secrets = [];
    if (hasSecret) {
      // The alcove touches the existing gallery only at this narrow throat.
      carveSide(-chamberWidth - 180, -96, -chamberWidth - 120, -72);
      carveSide(-chamberWidth - 228, -120, -chamberWidth - 168, -48);
      secrets.push({ x: (-chamberWidth - 138) * side, y: -84, direction: -side, hits: 2 });
      pots.push({ x: (-chamberWidth - 204) * side, y: -84, healing: 32, broken: false });
    }
    const decor = [
      { x: -12, y: -chamberDepth - 18 },
      // The final corridor needs a clear view of the reward chest.
      ...(index === layouts.length - 1 ? [] : [{ x: 12, y: chamberDepth + 18 }]),
      { x: -chamberWidth + 12, y: -10 },
      { x: chamberWidth - 12, y: 10 },
      { x: (pocketX + 16) * side, y: pocketY + 13 },
    ].filter(({ x, y }) => [-9, 9].every(dx => [-9, 9].every(dy => floor.has(caveTileKey(x + dx, y + dy)))));
    if (index > 0) {
      // An outer gallery loops back into the main chamber.
      carveSide(chamberWidth - 24, spurY - 48, pocketX, spurY - 24);
      carveSide(pocketX - 24, spurY - 48, pocketX, spurY + 12);
    }
    // Shallow wet ground is cosmetic and never removes a walkable tile.
    const water = [...floor.values()].filter(({ x, y }) => {
      const bank = 45 + Math.round(14 * Math.sin(y * 0.072 + seed + Math.sign(x) * 1.7));
      const sideDistance = Math.abs(x) - (chamberWidth - bank);
      return sideDistance > 0 && Math.abs(y) < chamberDepth - 24
        && Math.sin(x * 0.045 + seed) + Math.cos(y * 0.035 - seed) > 0.35
        && Math.hypot(x, y) > 65;
    });
    // Keep the room-layout random stream independent of wet-bank dressing.
    const plants = water.filter(({ x, y }) => hash2(x, y, seed + index) < 0.28 &&
      floor.has(caveTileKey(x + CAVE_TILE, y + CAVE_TILE)));
    const lake = new Set<string>();
    if (springKind === "lake") {
      for (const cell of floor.values()) {
        const dx = cell.x + CAVE_TILE / 2, dy = cell.y + CAVE_TILE / 2;
        const radius = (dx / 58) ** 2 + (dy / 44) ** 2;
        if (radius >= 1 + Math.sin(dx * 0.14 + seed) * 0.18) continue;
        water.push(cell);
        lake.add(caveTileKey(cell.x, cell.y));
        if (radius > 0.42 && hash2(cell.x, cell.y, seed + index) < 0.4) plants.push(cell);
      }
    }
    return {
      springKind, lake, secrets, stairStart: chamberWidth + 12, stairSide: side, water, plants, decor, halfWidth, halfLength, floor, pillars, pots,
      pocket: { x: pocketX * side, y: pocketY },
    };
  });
  const floor = new Map<string, { x: number; y: number; z: number }>();
  const lakeIndex = rooms.findIndex(room => room.springKind === "lake");
  let offset = 0;
  let centerX = 0;
  const regions = rooms.map((room, index) => {
    const origin = offset;
    const x = centerX;
    for (const tile of room.floor.values()) {
      const px = tile.x + x, py = tile.y + origin;
      const lake = room.lake.has(caveTileKey(tile.x, tile.y));
      const shore = !lake && [[0, 12], [12, 0], [0, -12], [-12, 0]]
        .some(([dx, dy]) => room.lake.has(caveTileKey(tile.x + dx, tile.y + dy)));
      floor.set(caveTileKey(px, py), { x: px, y: py, z: lake ? -8 : shore ? -3 : caveHeight(room, tile.x + CAVE_TILE / 2) });
    }
    const gateY = origin + room.halfLength;
    const next = rooms[index + 1];
    const passage: { x: number; y: number }[] = [];
    if (next) {
      const gap = 240 + Math.floor(roll() * 5) * 24;
      const nextX = Math.max(-288, Math.min(288, x + (roll() < 0.5 ? -1 : 1) * (120 + 24 * Math.floor(roll() * 4))));
      let walkX = x;
      const rows = gap / CAVE_TILE;
      passage.push({ x, y: gateY - 18 });
      for (let row = 0; row < rows; row++) {
        const y = gateY + row * CAVE_TILE;
        const before = walkX;
        if (row > 1) {
          const toward = Math.sign(nextX - walkX);
          const required = Math.abs(nextX - walkX) / CAVE_TILE;
          const direction = required >= rows - row || roll() < 0.67 ? toward : roll() < 0.5 ? -1 : 1;
          walkX += direction * CAVE_TILE;
        }
        for (let left = Math.min(before, walkX) - 24; left < Math.max(before, walkX) + 24; left += CAVE_TILE) {
          floor.set(caveTileKey(left, y), { x: left, y, z: 0 });
        }
        passage.push({ x: walkX, y: y + 6 });
      }
      // Some tunnels split around a raised rock island and meet again.
      if (index % 3 !== 1) {
        const side = nextX >= x ? -1 : 1;
        const first = 4, last = rows - 3;
        for (let row = first; row <= last; row++) {
          const point = passage[row + 1];
          const previous = passage[row];
          const y = point.y - CAVE_TILE / 2;
          const lateral = side * 84;
          const joinsMain = row === first || row === last;
          const inner = joinsMain ? 0 : lateral;
          const left = Math.min(point.x, previous.x) + Math.min(lateral, inner) - 12;
          const right = Math.max(point.x, previous.x) + Math.max(lateral, inner) + 12;
          const z = Math.min(row - first, last - row, 3) * 3;
          for (let bank = left; bank < right; bank += CAVE_TILE) {
            const key = caveTileKey(bank, y);
            if (!floor.has(key)) floor.set(key, { x: bank, y, z });
          }
        }
      }
      centerX = nextX;
      offset = gateY + gap + next.halfLength;
      passage.push({ x: centerX, y: offset - 60 });
    }
    return { x, origin, gateY, passage, ...layouts[index], pack: Math.floor(roll() * 3) };
  });
  const place = <T extends { x: number; y: number }>(items: T[], index: number) =>
    items.map(item => ({ ...item, x: item.x + regions[index].x, y: item.y + regions[index].origin }));
  const world = {
    floor,
    secrets: rooms.flatMap((room, index) => place(room.secrets, index)),
    pillars: rooms.flatMap((room, index) => place(room.pillars, index)),
    pots: rooms.flatMap((room, index) => place(room.pots, index)),
    decor: rooms.flatMap((room, index) => place(index === lakeIndex
      ? room.decor.filter(prop => prop.y < room.halfLength - NECK_LENGTH)
      : room.decor, index)),
    water: rooms.flatMap((room, index) => place(room.water, index)),
    plants: rooms.flatMap((room, index) => place(room.plants, index)),
    halfWidth: Math.max(...rooms.map((room, index) => room.halfWidth + Math.abs(regions[index].x))),
    halfLength: regions[regions.length - 1].gateY,
  };
  const springs = rooms.slice(0, -1).map((room, index) => ({
    x: regions[index].x + (layouts[index].sanctuary ? 0 : room.pocket.x),
    y: regions[index].origin + (layouts[index].sanctuary ? 0 : room.pocket.y),
    kind: room.springKind, used: false,
  }));
  const falls = rooms.flatMap((room, index) => {
    const landmarks = [...room.pots, ...room.decor, ...room.pillars];
    const inlet = room.water.filter(cell => Math.abs(cell.x) > 60 && landmarks.every(prop =>
      Math.hypot(prop.x - cell.x - 6, prop.y - cell.y - 10) > 22))
      .reduce<(typeof room.water)[number] | undefined>(
      (best, cell) => !best || cell.y > best.y ? cell : best, undefined,
    );
    return inlet ? [{ x: inlet.x + 6 + regions[index].x, y: inlet.y + regions[index].origin + 10,
      width: 0.85 + 0.32 * hash2(inlet.x, inlet.y, seed + index) }] : [];
  });
  const ruinRoll = mulberry32(seed ^ 0x7275696e);
  const ruins = [7, 9, 10, 11].flatMap(index => {
    const region = regions[index];
    return collapseRuin(region.x - rooms[index].stairSide * 90, region.origin - 75, ruinRoll);
  });
  const wards = regions.map((region, index) => {
    if (index === 0 || index === regions.length - 1 || index % 3 === 2) return null;
    const { x, y } = rooms[index].pocket;
    return { x: region.x + x, y: region.origin + y + CAVE_TILE, lit: false };
  });
  const lake = regions[lakeIndex];
  const lakeCells = place(rooms[lakeIndex].water.filter(cell => rooms[lakeIndex].lake.has(caveTileKey(cell.x, cell.y))), lakeIndex);
  const drainedCells = new Set(lakeCells.map(cell => caveTileKey(cell.x, cell.y)));
  const flood = (x: number, y: number, bed: number) => {
    const key = caveTileKey(x, y);
    if (drainedCells.has(key)) return;
    const cell = floor.get(key)!;
    cell.z = bed;
    world.water.push(cell);
    drainedCells.add(key);
  };
  // The lake feeds a narrow channel into the north tunnel. The tunnel's rock
  // walls enclose all five flooded treads, including the edges.
  const crossingY = lake.gateY - NECK_LENGTH;
  for (let y = lake.origin; y < crossingY; y += CAVE_TILE) {
    flood(lake.x - CAVE_TILE, y, -6);
    flood(lake.x, y, -6);
  }
  const stairs = [-4, -8, -12, -8, -4].flatMap((z, row) =>
    Array.from({ length: 2 * NECK_HALF_WIDTH / CAVE_TILE }, (_, column) => ({
      x: lake.x - NECK_HALF_WIDTH + column * CAVE_TILE, y: crossingY + row * CAVE_TILE, z,
    })));
  for (const step of stairs) flood(step.x, step.y, -14);
  const sluice = {
    index: lakeIndex, x: lake.x - 34, y: crossingY - 18, drained: false,
    lakeCells: drainedCells, crossingY, stairs,
  };
  const minnows = world.water.filter(({ x, y }) => Math.abs(x + 7 * y + seed) % 11 === 0)
    .map(({ x, y }) => ({ x: x + 6, y: y + 6, phase: hash2(x, y, seed) * Math.PI * 2 }));
  const wetTiles = new Set(world.water.map(({ x, y }) => caveTileKey(x, y)));
  const growth = [...world.floor.values()].flatMap(cell => {
    const { x, y, z } = cell;
    const key = caveTileKey(x, y);
    if (wetTiles.has(key) || ![[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]
      .some(([dx, dy]) => wetTiles.has(caveTileKey(x + dx, y + dy)))) return [];
    // Leave stairs, pressure points and the clear center of every gallery open.
    if (sluice.stairs.some(step => caveTileKey(step.x, step.y) === key)) return [];
    const patch = hash2(Math.floor(x / 36), Math.floor(y / 36), seed ^ 0x6d6f7373);
    const detail = hash2(x, y, seed ^ 0x72656564);
    if (patch < 0.35 || detail < 0.26) return [];
    const kind: CaveGrowth = patch > 0.63 ? "fungi" : "reeds";
    return [{ x: x + 6, y: y + 6, z, kind, variant: Math.min(2, Math.floor(detail * 3)), scale: 0.75 + detail * 0.45 }];
  });
  const scenery = {
    growth: bucketCaveScenery(growth),
    water: bucketCaveScenery(world.water),
    plants: bucketCaveScenery(world.plants),
    decor: bucketCaveScenery(world.decor),
    pillars: bucketCaveScenery(world.pillars),
    pots: bucketCaveScenery(world.pots),
    secrets: bucketCaveScenery(world.secrets),
    springs: bucketCaveScenery(springs),
    falls: bucketCaveScenery(falls),
    minnows: bucketCaveScenery(minnows),
    ruins: bucketCaveScenery(ruins),
    wards: bucketCaveScenery(wards.filter(ward => ward !== null)),
  };
  const chest = { x: regions[regions.length - 1].x, y: world.halfLength - 18 };
  const heavy = roll() < 0.5;
  const plated = roll() < 0.5;
  const vitality = roll() < 0.5;
  return {
    style: CAVE_STYLES[styleIndex] ?? CAVE_STYLES[0],
    rooms, regions, world, springs, falls, minnows, ruins, wards, chest, sluice, scenery,
    rewards: [
      { name: heavy ? "Heavy edge" : "Long reach", effect: heavy ? "+20% power · shorter reach" : "+18% reach · less power",
        power: heavy ? 1.2 : 0.94, reach: heavy ? 0.88 : 1.18, guard: 1, speed: 1, health: 0, heal: 0 },
      { name: plated ? "Basalt lining" : "Silk lining", effect: plated ? "15% less damage · slower" : "+12% speed · less defense",
        power: 1, reach: 1, guard: plated ? 0.85 : 1.08, speed: plated ? 0.93 : 1.12, health: 0, heal: 0 },
      { name: vitality ? "Deepwell boon" : "Dawnlight boon", effect: vitality ? "+18 max HP" : "+18 extra HP at dawn",
        power: 1, reach: 1, guard: 1, speed: 1, health: vitality ? 18 : 0, heal: vitality ? 0 : 18 },
    ],
  };
}
