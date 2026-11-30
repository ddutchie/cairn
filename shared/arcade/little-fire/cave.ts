import type { CaveGrowth } from "./cave-habitats";
import { bucketCaveScenery, nearbyCaveScenery } from "./cave-scenery";
import { collapseRuin } from "./cave-ruins";
import { CHAMBER_NAMES, COMBAT_CHAMBERS, chamberRelief, type ChamberKind } from "./cave-relief";
import { hash2, mulberry32 } from "../pixel/terrain";

export const CAVE_TILE = 12;
const NECK_HALF_WIDTH = 2 * CAVE_TILE;
const NECK_LENGTH = 5 * CAVE_TILE;
/** Chambers that hold a ruined courtyard. */
const RUIN_ROOMS = [7, 9, 10, 11];

/** Tile columns and rows stay well inside ±2048 (a cavern is ~100 tiles wide, ~900 long). */
const KEY_SPAN = 4096;
const KEY_BIAS = 2048;

/** Numeric tile key: no string allocation on the per-frame collision and render paths. */
export function caveTileKey(x: number, y: number): number {
  return caveCellKey(Math.floor(x / CAVE_TILE), Math.floor(y / CAVE_TILE));
}

export function caveCellKey(column: number, row: number): number {
  return (row + KEY_BIAS) * KEY_SPAN + column + KEY_BIAS;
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
  const layouts: { name: string; width: number; depth: number; sanctuary?: boolean }[] = [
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
  // Combat chambers draw their shape from a shuffled deck on their own random
  // stream, so the rest of the layout (passages, props) keeps its seed.
  const reliefRoll = mulberry32(seed ^ 0x72656c66);
  const deck = [...COMBAT_CHAMBERS];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(reliefRoll() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  let dealt = 0;
  const kinds = layouts.map(({ sanctuary }, index): ChamberKind | null => {
    if (index === 0 || sanctuary || index === layouts.length - 1) return null;
    // The first fight stays readable: no rifts or balconies yet.
    if (index === 1) {
      const kind = (["craters", "hall", "terraces"] as const)[Math.floor(reliefRoll() * 3)];
      // Deal the opener's shape last so the deeper rooms show the other five first.
      deck.splice(deck.indexOf(kind), 1);
      deck.push(kind);
      return kind;
    }
    return deck[dealt++ % deck.length];
  });
  for (const [index, kind] of kinds.entries()) {
    if (!kind) continue;
    const names = CHAMBER_NAMES[kind];
    layouts[index].name = names[Math.floor(reliefRoll() * names.length)];
  }
  const rooms = layouts.map(({ width, depth, sanctuary }, index) => {
    const springKind = sanctuary ? ((index + seed) % 2 === 0 ? "lake" : "fountain") : "seep";
    const chamberWidth = width + Math.floor(roll() * 3) * CAVE_TILE;
    const chamberDepth = depth + Math.floor(roll() * 3) * CAVE_TILE;
    const halfLength = chamberDepth + NECK_LENGTH;
    const side = index % 2 ? -mirrored : mirrored;
    const spurLength = 72 + Math.floor(roll() * 5) * CAVE_TILE;
    const hasSecret = index > 0 && index < layouts.length - 1 && ((index + seed) & 3) === 1;
    const halfWidth = chamberWidth + Math.max(spurLength + 36, hasSecret ? 228 : 120);
    const spurY = index === 0 ? 0 : (Math.floor(roll() * 5) - 2) * CAVE_TILE;
    const pocketX = chamberWidth + spurLength;
    const pocketY = spurY + (roll() < 0.5 ? -1 : 1) * (48 + Math.floor(roll() * 4) * CAVE_TILE);
    const floor = new Map<number, { x: number; y: number }>();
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
    // Height features only reshape tiles with two tiles of chamber on every
    // side and clear of the neck mouths, so edge routes stay at floor level.
    const chamber = new Set(floor.keys());
    // A ruined courtyard is built, not found: its footprint is kept level
    // before the relief is shaped, so the terraces and pits work round it.
    const plaza = RUIN_ROOMS.includes(index) ? { x: -side * 84, y: -112 } : null;
    const interior = (x: number, y: number) => {
      if (plaza && x + 6 > plaza.x - 78 && x + 6 < plaza.x + 78 && y + 6 > plaza.y - 30 && y + 6 < plaza.y + 102) return false;
      if (Math.abs(x + 6) < 42 && Math.abs(y + 6) > chamberDepth - 54) return false;
      for (let dy = -24; dy <= 24; dy += CAVE_TILE) {
        for (let dx = -24; dx <= 24; dx += CAVE_TILE) if (!chamber.has(caveTileKey(x + dx, y + dy))) return false;
      }
      return true;
    };
    const kind = kinds[index];
    const reliefKind = kind ?? (index === layouts.length - 1 ? "sanctum" : null);
    const relief = reliefKind
      ? chamberRelief(reliefKind, chamberWidth, chamberDepth, reliefRoll, [...floor.values()], interior)
      : new Map<string, number>();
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
    // A pillar on a ramp, ledge lip or land bridge would plug the only way across.
    const level = (x: number, y: number) => relief.get(`${Math.floor(x / CAVE_TILE) * CAVE_TILE},${Math.floor(y / CAVE_TILE) * CAVE_TILE}`) ?? 0;
    const standing = pillars.filter(({ x, y, radius }) => {
      for (let dy = -radius - 12; dy <= radius + 12; dy += CAVE_TILE / 2) {
        for (let dx = -radius - 12; dx <= radius + 12; dx += CAVE_TILE / 2) if (level(x + dx, y + dy) !== 0) return false;
      }
      return true;
    });
    const pots = [
      { x: -chamberWidth + 42, y: -chamberDepth + 24 },
      { x: chamberWidth - 42, y: chamberDepth - 31 },
      // The spring pocket's pots sit in its lower corners, clear of the lane
      // through it (the ward stone and the gallery exit share its middle).
      { x: (pocketX + 28) * side, y: pocketY - 17 },
      { x: (pocketX - 16) * side, y: pocketY - 17 },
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
      { x: (pocketX + 26) * side, y: pocketY + 14 },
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
    const lake = new Set<number>();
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
      kind, relief, springKind, lake, secrets, stairStart: chamberWidth + 12, stairSide: side, water, plants, decor, halfWidth, halfLength, floor,
      pillars: standing, pots, plaza,
      pocket: { x: pocketX * side, y: pocketY },
    };
  });
  const floor = new Map<number, { x: number; y: number; z: number }>();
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
      const raised = room.relief.get(`${tile.x},${tile.y}`);
      floor.set(caveTileKey(px, py), {
        x: px, y: py, z: lake ? -8 : shore ? -3 : raised ?? caveHeight(room, tile.x + CAVE_TILE / 2),
      });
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
      centerX = nextX;
      offset = gateY + gap + next.halfLength;
      passage.push({ x: centerX, y: offset - 60 });
    }
    return { x, origin, gateY, passage, ...layouts[index], kind: room.kind, pack: Math.floor(roll() * 3) };
  });
  const galleryLinks = regions.map((region, index) => {
    const next = regions[index + 1];
    if (!next || index % 3 !== 1) return null;
    const room = rooms[index];
    const side = room.stairSide;
    const start = { x: region.x + room.pocket.x, y: region.origin + room.pocket.y };
    const end = { x: next.x, y: next.origin - 24 };
    // Keep this route beyond both chambers' outer galleries until it can join
    // the next region's side entrance. Each end has its own chamber approach.
    const outerX = side * (Math.max(side * region.x + room.halfWidth,
      side * next.x + rooms[index + 1].halfWidth) + 3 * CAVE_TILE);
    const addTile = (x: number, y: number, z: number) => {
      const key = caveTileKey(x, y);
      if (!floor.has(key)) floor.set(key, { x, y, z });
    };
    const carveLeg = (x: number, y: number, z: number) => {
      for (let row = y - CAVE_TILE; row < y + CAVE_TILE; row += CAVE_TILE) {
        for (let col = Math.min(x, outerX) - NECK_HALF_WIDTH; col < Math.max(x, outerX) + NECK_HALF_WIDTH; col += CAVE_TILE) {
          addTile(col, row, z);
        }
      }
    };
    const startZ = caveHeight(room, room.pocket.x);
    carveLeg(start.x, start.y, startZ);
    for (let y = start.y; y < end.y + CAVE_TILE; y += CAVE_TILE) {
      const z = Math.max(0, startZ - 3 * ((y - start.y) / CAVE_TILE));
      for (let x = outerX - NECK_HALF_WIDTH; x < outerX + NECK_HALF_WIDTH; x += CAVE_TILE) {
        addTile(x, y, z);
      }
    }
    carveLeg(end.x, end.y, 0);
    return { x: outerX, start, end };
  });
  // Ruined courtyards: each one is set down whole on level, dry ground, or
  // not at all, so a plaza never breaks up over a ledge or into the water.
  const ruinRoll = mulberry32(seed ^ 0x7275696e);
  const plazaTiles = new Set<number>();
  const ruins = RUIN_ROOMS.flatMap(index => {
    const room = rooms[index], region = regions[index];
    const landmarks = [...room.pots, ...room.decor, ...room.pillars.map(p => ({ x: p.x, y: p.y })), room.pocket];
    const fits = (cx: number, cy: number) => {
      // Footprint: five 24-unit stones across, four deep, from cy - 12 to cy + 84.
      const left = cx - 60, right = cx + 60, bottom = cy - 12, top = cy + 84;
      let level: number | undefined;
      for (let y = bottom; y <= top; y += CAVE_TILE) {
        for (let x = left; x <= right; x += CAVE_TILE) {
          const cell = floor.get(caveTileKey(x + region.x, y + region.origin));
          if (!cell || room.lake.has(caveTileKey(x, y))) return false;
          level ??= cell.z;
          if (cell.z !== level) return false;
        }
      }
      return landmarks.every(({ x, y }) => x < left - 10 || x > right + 10 || y < bottom - 10 || y > top + 10);
    };
    const sides = [-room.stairSide, room.stairSide];
    const spot = [...(room.plaza ? [room.plaza] : []),
      ...sides.flatMap(side => [90, 66].flatMap(x => [-75, -40, -5, 30, -100].map(y => ({ x: side * x, y }))))]
      .find(({ x, y }) => fits(x, y));
    if (!spot) return [];
    for (let y = spot.y - 12; y <= spot.y + 84; y += CAVE_TILE) {
      for (let x = spot.x - 60; x <= spot.x + 60; x += CAVE_TILE) plazaTiles.add(caveTileKey(x + region.x, y + region.origin));
    }
    return collapseRuin(spot.x + region.x, spot.y + region.origin, ruinRoll);
  });
  // Standing water settles where it can't run off: at or below the chamber
  // floor, with no lower neighbour, in pools of more than one tile, and never
  // across a courtyard. The lakes keep their own shores.
  for (const [index, room] of rooms.entries()) {
    const region = regions[index];
    const key = (x: number, y: number) => caveTileKey(x + region.x, y + region.origin);
    const zAt = (x: number, y: number) => floor.get(key(x, y))?.z;
    const settles = (cell: { x: number; y: number }) => {
      if (room.lake.has(caveTileKey(cell.x, cell.y))) return true;
      const z = zAt(cell.x, cell.y);
      if (z === undefined || z > 0 || plazaTiles.has(key(cell.x, cell.y))) return false;
      for (let dy = -CAVE_TILE; dy <= CAVE_TILE; dy += CAVE_TILE) {
        for (let dx = -CAVE_TILE; dx <= CAVE_TILE; dx += CAVE_TILE) if ((zAt(cell.x + dx, cell.y + dy) ?? z) < z) return false;
      }
      return true;
    };
    let wet = room.water.filter(settles);
    // Trim stray tiles until every pool holds together (each tile touches two others).
    for (let pass = 0; pass < 8; pass++) {
      const pooled = new Set(wet.map(cell => caveTileKey(cell.x, cell.y)));
      const next = wet.filter(cell => room.lake.has(caveTileKey(cell.x, cell.y)) ||
        [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]].filter(([dx, dy]) => pooled.has(caveTileKey(cell.x + dx, cell.y + dy))).length >= 2);
      if (next.length === wet.length) break;
      wet = next;
    }
    const kept = new Set(wet.map(cell => caveTileKey(cell.x, cell.y)));
    room.water.splice(0, room.water.length, ...wet);
    const plants = room.plants.filter(cell => kept.has(caveTileKey(cell.x, cell.y)));
    room.plants.splice(0, room.plants.length, ...plants);
  }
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
    halfWidth: Math.max(...rooms.map((room, index) => room.halfWidth + Math.abs(regions[index].x)),
      ...galleryLinks.map(link => link ? Math.abs(link.x) + NECK_HALF_WIDTH : 0)),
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
    if (wetTiles.has(key) || plazaTiles.has(key) || ![[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]
      .some(([dx, dy]) => wetTiles.has(caveTileKey(x + dx, y + dy)))) return [];
    // Leave stairs, pressure points and the clear center of every gallery open.
    if (sluice.stairs.some(step => caveTileKey(step.x, step.y) === key)) return [];
    const patch = hash2(Math.floor(x / 36), Math.floor(y / 36), seed ^ 0x6d6f7373);
    const detail = hash2(x, y, seed ^ 0x72656564);
    if (patch < 0.35 || detail < 0.26) return [];
    const kind: CaveGrowth = patch > 0.63 ? "fungi" : "reeds";
    return [{ x: x + 6, y: y + 6, z, kind, variant: Math.min(2, Math.floor(detail * 3)), scale: 0.75 + detail * 0.45 }];
  });
  // Glowing crystal clusters crown ledges and line the pits, so height carries
  // its own light. Only on level ground away from a lip.
  const level = (cell: { x: number; y: number; z: number }) => [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]
    .every(([dx, dy]) => floor.get(caveTileKey(cell.x + dx, cell.y + dy))?.z === cell.z);
  const crystals = [...floor.values()].flatMap(cell => {
    const roll = hash2(cell.x, cell.y, seed ^ 0x63727973);
    const perch = cell.z >= 12 || cell.z <= -12;
    if (!(perch ? roll < 0.07 : roll < 0.004) || wetTiles.has(caveTileKey(cell.x, cell.y)) ||
      plazaTiles.has(caveTileKey(cell.x, cell.y)) || !level(cell)) return [];
    return [{ x: cell.x + 6, y: cell.y + 6, z: cell.z, scale: 0.5 + roll * 6, yaw: roll * 90 }];
  });
  // Drip points over still water: the renderer times a falling drop and its ripple.
  const drips = world.water.filter(({ x, y }) => hash2(x, y, seed ^ 0x64726970) < 0.05)
    .map(({ x, y }) => ({ x: x + 6, y: y + 6, phase: Math.floor(hash2(y, x, seed) * 240) }));
  // Tiles a solid prop fills, for routing (collision itself stays per point).
  const blocked = new Set<number>();
  const block = (x: number, y: number, radius: number) => {
    for (let dy = -radius; dy <= radius; dy += CAVE_TILE / 2) {
      for (let dx = -radius; dx <= radius; dx += CAVE_TILE / 2) {
        const key = caveTileKey(x + dx, y + dy);
        const cell = floor.get(key);
        if (cell && Math.hypot(cell.x + 6 - x, cell.y + 6 - y) < radius) blocked.add(key);
      }
    }
  };
  for (const pillar of world.pillars) block(pillar.x, pillar.y, pillar.radius + 2);
  for (const ruin of ruins) if (ruin.kind === "column" || ruin.kind === "fountain") block(ruin.x, ruin.y, ruin.kind === "column" ? 6 : 11);
  for (const spring of springs) if (spring.kind === "fountain") block(spring.x, spring.y, 11);
  for (const prop of world.decor) block(prop.x, prop.y, DECOR_HALF + 2);
  for (const ward of wards) if (ward) block(ward.x, ward.y, WARD_HALF + 2);
  block(sluice.x, sluice.y, WARD_HALF + 2);
  for (const crystal of crystals) if (crystal.scale >= CRYSTAL_SOLID) block(crystal.x, crystal.y, crystal.scale * CRYSTAL_RADIUS + 2);
  // Pots block their tile only until they break, so routing checks them live.
  const potTiles = new Map<number, (typeof world.pots)[number]>();
  for (const pot of world.pots) {
    for (const [dx, dy] of [[-5, -5], [5, -5], [-5, 5], [5, 5]]) potTiles.set(caveTileKey(pot.x + dx, pot.y + dy), pot);
  }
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
    crystals: bucketCaveScenery(crystals),
    drips: bucketCaveScenery(drips),
  };
  const chest = { x: regions[regions.length - 1].x, y: world.halfLength - 18 };
  const heavy = roll() < 0.5;
  const plated = roll() < 0.5;
  const vitality = roll() < 0.5;
  return {
    style: CAVE_STYLES[styleIndex] ?? CAVE_STYLES[0],
    rooms, regions, galleryLinks, world, blocked, potTiles, springs, falls, minnows, ruins, wards, chest, sluice, scenery,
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

/** Half-extents of the cavern furniture a walker bumps into (drawn in render.ts at these sizes). */
const DECOR_HALF = 7;
const WARD_HALF = 8;
/** Crystal clusters this large or larger are solid, out to this radius per unit of scale. */
const CRYSTAL_SOLID = 0.6;
const CRYSTAL_RADIUS = 3.5;

/**
 * Whether (x, y) falls inside a solid piece of cavern furniture: a brazier or
 * shrine, an unbroken pot, a ward stone, the sluice lever or a crystal cluster.
 * Shots fly past these; only walkers collide.
 */
export function caveBodyAt(cave: ReturnType<typeof buildCave>, x: number, y: number): boolean {
  const { scenery, sluice } = cave;
  for (const prop of nearbyCaveScenery(scenery.decor, y, 10)) {
    if (Math.abs(x - prop.x) < DECOR_HALF && Math.abs(y - prop.y) < DECOR_HALF - 1) return true;
  }
  for (const ward of nearbyCaveScenery(scenery.wards, y, 10)) {
    if (Math.abs(x - ward.x) < WARD_HALF && Math.abs(y - ward.y) < WARD_HALF - 2) return true;
  }
  if (Math.abs(x - sluice.x) < WARD_HALF && Math.abs(y - sluice.y) < WARD_HALF - 2) return true;
  for (const pot of nearbyCaveScenery(scenery.pots, y, 10)) {
    if (!pot.broken && Math.hypot(x - pot.x, y - pot.y) < 5.5) return true;
  }
  for (const crystal of nearbyCaveScenery(scenery.crystals, y, 10)) {
    if (crystal.scale >= CRYSTAL_SOLID && Math.hypot(x - crystal.x, y - crystal.y) < crystal.scale * CRYSTAL_RADIUS) return true;
  }
  return false;
}
