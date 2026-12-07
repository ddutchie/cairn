import type { CaveGrowth } from "./cave-habitats";
import { bucketCaveScenery, nearbyCaveScenery } from "./cave-scenery";
import { collapseRuin } from "./cave-ruins";
import { CAVE_STEP, CHAMBER_NAMES, COMBAT_CHAMBERS, chamberRelief, type ChamberKind } from "./cave-relief";
import { hash2, mulberry32 } from "../pixel/terrain";
import { placeCaveTraps } from "./cave-traps";

export const CAVE_TILE = 12;
const NECK_HALF_WIDTH = 2 * CAVE_TILE;
const NECK_LENGTH = 5 * CAVE_TILE;
/** How far each chamber sits below the one before it: the cavern runs down into the earth. */
export const CAVE_DESCENT = 12;
/** A chamber's base floor level. */
export const caveLevel = (index: number) => -CAVE_DESCENT * index;
/** How far an overpass ledge rises above the chamber it climbs out of. */
export const OVERPASS_RISE = 18;

/** Chambers that hold a ruined courtyard. */
const RUIN_ROOMS = [4, 6, 7];
/**
 * The first chamber of the built crypt: it and every chamber after it are
 * dressed stone, down to the sanctum. The traps live on the crypt's stairs
 * and halls, so this is also where they start.
 */
export const CRYPT_FROM = 4;

/** A wall light. No tint is an amber lantern; violet marks a side tunnel, blue a high road. */
export type CaveLamp = { x: number; y: number; z: number; tint?: "violet" | "blue" };

/** Tile columns and rows stay well inside ±2048 (a cavern is ~100 tiles wide, ~900 long). */
export const KEY_SPAN = 4096;
export const KEY_BIAS = 2048;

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
    { name: "RUINED COURT", width: 180, depth: 192 },
    { name: "QUIET GROTTO", width: 144, depth: 168, sanctuary: true },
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
    // One lake a run, in the sanctuary before the crypt: its sluice must not cut off a trapped stair.
    const springKind = sanctuary ? (index < CRYPT_FROM ? "lake" : "fountain") : "seep";
    const chamberWidth = width + Math.floor(roll() * 3) * CAVE_TILE;
    const chamberDepth = depth + Math.floor(roll() * 3) * CAVE_TILE;
    const halfLength = chamberDepth + NECK_LENGTH;
    const side = index % 2 ? -mirrored : mirrored;
    const spurLength = 72 + Math.floor(roll() * 5) * CAVE_TILE;
    // Every third chamber between the first and the last: two secret walls a run.
    const hasSecret = index > 0 && index < layouts.length - 1 && (index + (seed >>> 0)) % 3 === 1;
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
    // A crypt hall is laid out square: straight walls and a chamfer at each corner.
    // A natural chamber's walls wander: each side swells and pinches on two
    // waves of its own, up to two tiles in and one out, so no two rows match.
    const crypt = index >= CRYPT_FROM;
    const wobble = (y: number, wall: number) => {
      const phase = hash2(index, wall, seed ^ 0x6f726761) * Math.PI * 2;
      const wave = 1.25 * Math.sin(y / 47 + phase) + 0.85 * Math.sin(y / 19 + phase * 2.3) + 0.35;
      return Math.max(-1, Math.min(2, Math.round(wave))) * CAVE_TILE;
    };
    for (let y = -chamberDepth; y < chamberDepth; y += CAVE_TILE) {
      const edge = Math.abs(y + CAVE_TILE / 2) / chamberDepth;
      if (crypt) {
        const inset = edge > 0.93 ? CAVE_TILE : 0;
        carve(-chamberWidth + inset, y, chamberWidth - inset, y + CAVE_TILE);
        continue;
      }
      // A rounded hall: wide through the middle, curving in to the passage
      // mouths, never narrower than the neck. Its middle stretch wanders.
      const round = chamberWidth * (1 - Math.pow(1 - Math.min(1, edge) ** 4, 0.25));
      const wander = edge < 0.7 ? 1 : 0;
      const halfAt = (wall: number) => Math.max(2 * NECK_HALF_WIDTH,
        Math.floor((chamberWidth - round - wander * wobble(y, wall)) / CAVE_TILE) * CAVE_TILE);
      carve(-halfAt(-1), y, halfAt(1), y + CAVE_TILE);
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
    // Every side way reaches three tiles into the hall, past the deepest pinch of its wall.
    carveSide(chamberWidth - 36, spurY - 12, pocketX + 12, spurY + 12);
    carveSide(pocketX - 12, Math.min(spurY, pocketY) - 12, pocketX + 12, Math.max(spurY, pocketY) + 12);
    carveSide(pocketX - 24, pocketY - 24, pocketX + 36, pocketY + 24);
    // A second winding side passage makes the chamber part of a wider cave.
    carveSide(-chamberWidth - 72, -48, -chamberWidth + 36, -12);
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
    // A pot that would hang over a curve of the wall slides toward the middle of the hall until it stands on floor.
    const settle = (pot: { x: number; y: number }) => {
      const onFloor = (x: number, y: number) => [-6, 6].every(dx => [-6, 6].every(dy => floor.has(caveTileKey(x + dx, y + dy))));
      for (let step = 0; step < 12; step++) {
        const x = pot.x * (1 - step / 12), y = pot.y * (1 - step / 24);
        if (onFloor(x, y)) return { x: Math.round(x), y: Math.round(y) };
      }
      return pot;
    };
    const pots = [
      { x: -chamberWidth + 54, y: -chamberDepth + 24 },
      { x: chamberWidth - 54, y: chamberDepth - 31 },
      // The spring pocket's pots sit in its lower corners, clear of the lane
      // through it (the ward stone and the gallery exit share its middle).
      { x: (pocketX + 28) * side, y: pocketY - 17 },
      { x: (pocketX - 16) * side, y: pocketY - 17 },
    ].map((pot, i) => ({ ...settle(pot), healing: i === 2 ? 8 : 0, broken: false }));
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
      carveSide(chamberWidth - 36, spurY - 48, pocketX, spurY - 24);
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
      chamberWidth, chamberDepth,
      kind, relief, springKind, lake, secrets, stairStart: chamberWidth + 12, stairSide: side, water, plants, decor, halfWidth, halfLength, floor,
      pillars: standing, pots, plaza,
      pocket: { x: pocketX * side, y: pocketY },
    };
  });
  /**
   * Every floor cell: its height `z`, and `base`, the level of the chamber or
   * stair it belongs to. Relative heights (ledges, pits, water, wall tops)
   * are measured from `base`.
   */
  const floor = new Map<number, { x: number; y: number; z: number; base: number }>();
  /** Tiles of the main passages, so tests can prove the other routes stand on their own. */
  const mainPassage = new Set<number>();
  /**
   * Wall lights. Each route has its own colour, so one can be told from
   * another at a glance and on the cave map: amber lanterns down the main
   * stairs (and in the crypt), violet glow-caps through the side tunnels, and
   * pale blue lamps along the high roads.
   */
  const lamps: CaveLamp[] = [];
  const lakeIndex = rooms.findIndex(room => room.springKind === "lake");
  let offset = 0;
  let centerX = 0;
  const regions = rooms.map((room, index) => {
    const origin = offset;
    const x = centerX;
    const level = caveLevel(index);
    for (const tile of room.floor.values()) {
      const px = tile.x + x, py = tile.y + origin;
      const lake = room.lake.has(caveTileKey(tile.x, tile.y));
      const shore = !lake && [[0, 12], [12, 0], [0, -12], [-12, 0]]
        .some(([dx, dy]) => room.lake.has(caveTileKey(tile.x + dx, tile.y + dy)));
      const raised = room.relief.get(`${tile.x},${tile.y}`);
      floor.set(caveTileKey(px, py), {
        x: px, y: py, z: level + (lake ? -8 : shore ? -3 : raised ?? caveHeight(room, tile.x + CAVE_TILE / 2)), base: level,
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
      let lastTread = level;
      for (let row = 0; row < rows; row++) {
        const y = gateY + row * CAVE_TILE;
        const before = walkX;
        if (row > 1) {
          const toward = Math.sign(nextX - walkX);
          const required = Math.abs(nextX - walkX) / CAVE_TILE;
          const direction = required >= rows - row || roll() < 0.67 ? toward : roll() < 0.5 ? -1 : 1;
          walkX += direction * CAVE_TILE;
        }
        // The passage is a long stair down to the next chamber: level at both
        // mouths, a tread every few rows in between.
        const descent = Math.max(0, Math.min(1, (row - 2) / (rows - 5)));
        const z = level - Math.round(CAVE_DESCENT * descent / 3) * 3;
        // Width breathes along the way: a wide landing at every tread, narrow
        // throats and broader stretches between, and the full width at both mouths.
        const mouth = row < 3 || row >= rows - 3;
        const stretch = hash2(row, index, seed ^ 0x77696465);
        const half = mouth || z !== lastTread ? 24 : stretch < 0.3 ? 12 : stretch > 0.75 ? 36 : 24;
        for (let left = Math.min(before, walkX) - half; left < Math.max(before, walkX) + half; left += CAVE_TILE) {
          floor.set(caveTileKey(left, y), { x: left, y, z, base: z });
          mainPassage.add(caveTileKey(left, y));
        }
        if (z !== lastTread) {
          const side = lamps.length % 2 ? 1 : -1;
          lamps.push({ x: side < 0 ? Math.min(before, walkX) - half + 2 : Math.max(before, walkX) + half - 2, y: y + 6, z: z + 15 });
          lastTread = z;
        }
        passage.push({ x: walkX, y: y + 6 });
      }
      centerX = nextX;
      offset = gateY + gap + next.halfLength;
      passage.push({ x: centerX, y: offset - 60 });
    }
    return { x, origin, gateY, passage, level, ...layouts[index], kind: room.kind, pack: Math.floor(roll() * 3) };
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
      if (!floor.has(key)) floor.set(key, { x, y, z, base: z });
    };
    const carveLeg = (x: number, y: number, z: number) => {
      for (let row = y - CAVE_TILE; row < y + CAVE_TILE; row += CAVE_TILE) {
        for (let col = Math.min(x, outerX) - NECK_HALF_WIDTH; col < Math.max(x, outerX) + NECK_HALF_WIDTH; col += CAVE_TILE) {
          addTile(col, row, z);
        }
      }
    };
    const startZ = region.level + caveHeight(room, room.pocket.x);
    carveLeg(start.x, start.y, startZ);
    for (let y = start.y; y < end.y + CAVE_TILE; y += CAVE_TILE) {
      const z = Math.max(next.level, startZ - 3 * ((y - start.y) / CAVE_TILE));
      for (let x = outerX - NECK_HALF_WIDTH; x < outerX + NECK_HALF_WIDTH; x += CAVE_TILE) {
        addTile(x, y, z);
      }
    }
    carveLeg(end.x, end.y, next.level);
    return { x: outerX, start, end };
  });
  // Side tunnels: a narrow second way down from a chamber's far corner to the
  // next chamber, with a grotto partway along. They skip the sluice band (the
  // flooded stair is the only crossing) and bands that already have a gallery.
  const tunnelRoll = mulberry32(seed ^ 0x74756e6c);
  const wings: { x: number; y: number; z: number }[] = [];
  const tunnelTiles = new Set<number>();
  const tunnels = regions.map((region, index) => {
    const next = regions[index + 1];
    if (!next || index === 0 || galleryLinks[index] || index === lakeIndex) return null;
    const room = rooms[index], nextRoom = rooms[index + 1];
    // Opposite the way the main passage swings, so the two routes part.
    const swing = Math.sign(next.x - region.x) || (tunnelRoll() < 0.5 ? -1 : 1);
    const side = -swing;
    const startX = region.x + side * (room.chamberWidth - 48);
    const endX = next.x + side * (nextRoom.chamberWidth - 48);
    const startY = region.origin + room.chamberDepth - 18;
    const endY = next.origin - nextRoom.chamberDepth + 18;
    // Carved as a dry run first: a tunnel that would brush the main passage
    // merges into it rather than making a second way, so it is dropped.
    const carved = new Map<number, { x: number; y: number; z: number; base: number }>();
    const glows: CaveLamp[] = [];
    const cell = (x: number, y: number, z: number) => {
      const key = caveTileKey(x, y);
      if (!floor.has(key) && !carved.has(key)) carved.set(key, { x, y, z, base: z });
    };
    // Up out of the chamber through its north wall.
    for (let y = startY; y < region.gateY + CAVE_TILE; y += CAVE_TILE) {
      for (let x = startX - 12; x < startX + 12; x += CAVE_TILE) cell(x, y, region.level);
    }
    // Across the gap: a meandering stair, level through the grotto halfway down.
    const rows = Math.round((endY - region.gateY - CAVE_TILE) / CAVE_TILE);
    const wingRow = Math.floor(rows * (0.4 + tunnelRoll() * 0.2));
    const wingHalf = 3;
    const drop = next.level - region.level;
    const zAt = (row: number) => {
      const before = Math.max(0, Math.min(1, row / Math.max(1, wingRow - wingHalf)));
      const after = Math.max(0, Math.min(1, (row - wingRow - wingHalf) / Math.max(1, rows - wingRow - wingHalf - 2)));
      return region.level + Math.round(drop * (before + after) / 2 / 3) * 3;
    };
    let walkX = startX, wingX = startX;
    for (let row = 0; row < rows; row++) {
      const y = region.gateY + CAVE_TILE + row * CAVE_TILE;
      const before = walkX;
      const toward = Math.sign(endX - walkX);
      const required = Math.abs(endX - walkX) / CAVE_TILE;
      // Rows still free to drift in: the grotto holds the line straight.
      const free = rows - row - 2 - (row < wingRow - wingHalf ? 2 * wingHalf + 1 : 0);
      if (row > 1) walkX += (required >= free || tunnelRoll() < 0.6 ? toward : tunnelRoll() < 0.5 ? -1 : 1) * CAVE_TILE;
      if (Math.abs(row - wingRow) <= wingHalf) walkX = before;
      if (row === wingRow) wingX = walkX;
      const z = zAt(row);
      for (let x = Math.min(before, walkX) - 12; x < Math.max(before, walkX) + 12; x += CAVE_TILE) cell(x, y, z);
      // Glow-caps every few rows on alternating walls, clear of the grotto's own sconces.
      if (row % 4 === 2 && Math.abs(row - wingRow) > wingHalf + 1) {
        const west = (row >> 2) % 2 === 0;
        glows.push({ x: west ? Math.min(before, walkX) - 10 : Math.max(before, walkX) + 10, y: y + 6, z: z + 12, tint: "violet" });
      }
    }
    // The grotto: a flat hall the tunnel runs through.
    const wingY = region.gateY + CAVE_TILE + wingRow * CAVE_TILE;
    const wingZ = zAt(wingRow);
    for (let y = wingY - wingHalf * CAVE_TILE; y <= wingY + wingHalf * CAVE_TILE; y += CAVE_TILE) {
      for (let x = wingX - 36; x < wingX + 36; x += CAVE_TILE) {
        cell(x, y, wingZ);
      }
    }
    // Down into the next chamber through its south wall.
    // From the last tread row, so the stair always meets the mouth.
    for (let y = region.gateY + rows * CAVE_TILE; y <= endY; y += CAVE_TILE) {
      for (let x = Math.min(walkX, endX) - 12; x < Math.max(walkX, endX) + 12; x += CAVE_TILE) cell(x, y, next.level);
    }
    for (const tile of carved.values()) {
      for (let dy = -CAVE_TILE; dy <= CAVE_TILE; dy += CAVE_TILE) {
        for (let dx = -CAVE_TILE; dx <= CAVE_TILE; dx += CAVE_TILE) {
          if (mainPassage.has(caveTileKey(tile.x + dx, tile.y + dy))) return null;
        }
      }
    }
    for (const [key, tile] of carved) {
      floor.set(key, tile);
      tunnelTiles.add(key);
    }
    lamps.push(...glows);
    wings.push({ x: wingX, y: wingY, z: wingZ });
    // A sconce on each wall, so the grotto reads from the stair.
    lamps.push({ x: wingX - 34, y: wingY + 6, z: wingZ + 15, tint: "violet" }, { x: wingX + 34, y: wingY + 6, z: wingZ + 15, tint: "violet" });
    return { x: startX, index, start: { x: startX, y: startY }, end: { x: endX, y: endY }, tiles: [...carved.keys()] };
  });
  // High overpasses: a stair climbs out of a chamber's corner to a ledge
  // OVERPASS_RISE above the floor, crosses the main passage on a rock bridge
  // and steps down into the next chamber's far corner. Under the bridge the
  // passage keeps its floor: those tiles get a deck as well, a second level.
  const decks = new Map<number, { x: number; y: number; z: number; base: number }>();
  const overpassTiles = new Set<number>();
  const overpasses = regions.map((region, index) => {
    const next = regions[index + 1];
    if (!next || index === lakeIndex) return null;
    const room = rooms[index], nextRoom = rooms[index + 1];
    const swing = Math.sign(next.x - region.x) || 1;
    // Starts on the side the main passage swings toward, ends on the side it swings
    // away from, so the passage has to pass between the two legs: under the bridge.
    const startX = region.x + swing * (room.chamberWidth - 48);
    const startY = region.origin + room.chamberDepth - 18;
    const endY = next.origin - nextRoom.chamberDepth + 18;
    const gapStart = region.gateY + CAVE_TILE, gapEnd = 2 * next.origin - next.gateY;
    const top = region.level + OVERPASS_RISE;
    const rows = Math.round((endY - gapStart) / CAVE_TILE);
    const rowY = (row: number) => gapStart + row * CAVE_TILE;
    const inGap = (y: number) => y >= gapStart && y < gapEnd;
    for (const inset of [48, 96, 72]) {
      const endX = next.x - swing * (nextRoom.chamberWidth - inset);
      if (swing * (startX - endX) < 48) continue;
      for (let bridgeRow = 6; bridgeRow + 13 <= rows; bridgeRow++) {
        const plan = planOverpass(startX, endX, bridgeRow);
        if (!plan) continue;
        for (const [key, cell] of plan.carved) {
          floor.set(key, cell);
          overpassTiles.add(key);
        }
        for (const [key, deck] of plan.decks) decks.set(key, deck);
        // Lanterns at both bridge heads and at the top of the climb.
        const bridgeY = rowY(bridgeRow);
        const deckXs = [...plan.decks.values()].map(deck => deck.x);
        const west = Math.min(...deckXs) - CAVE_TILE / 2, east = Math.max(...deckXs) + CAVE_TILE * 1.5;
        lamps.push({ x: west, y: bridgeY + 2, z: top + 15, tint: "blue" }, { x: east, y: bridgeY + 2, z: top + 15, tint: "blue" },
          { x: startX - swing * 10, y: rowY(5) + 6, z: top + 15, tint: "blue" });
        // Down the far leg, a blue lamp every third tread while it is cut through rock (not on chamber floor).
        for (let row = bridgeRow + 4; row < rows - 1 && inGap(rowY(row)); row += 3) {
          const z = Math.max(next.level, top - 3 * (row - bridgeRow - 1));
          lamps.push({ x: endX + swing * 10, y: rowY(row) + 6, z: z + 15, tint: "blue" });
        }
        return { x: startX, index, start: { x: startX, y: startY }, end: { x: endX, y: endY }, bridgeY, top,
          tiles: [...plan.carved.keys(), ...plan.decks.keys()] };
      }
    }
    return null;

    /** A dry run of one layout: the new tiles and decks, or null if it touches another route or doesn't connect. */
    function planOverpass(startX: number, endX: number, bridgeRow: number) {
      const carved = new Map<number, { x: number; y: number; z: number; base: number }>();
      const planned = new Map<number, { x: number; y: number; z: number; base: number }>();
      const add = (x: number, y: number, z: number, bridge = false) => {
        const key = caveTileKey(x, y);
        if (carved.has(key) || planned.has(key)) return true;
        const existing = floor.get(key);
        if (!existing) {
          carved.set(key, { x, y, z, base: z });
          return true;
        }
        // Inside a chamber the legs walk its own floor; in the gap only the bridge may pass over the passage.
        if (!inGap(y)) return true;
        if (bridge && mainPassage.has(key) && z - existing.z >= OVERPASS_RISE) {
          planned.set(key, { x, y, z, base: z });
          return true;
        }
        return false;
      };
      const strip = (from: number, to: number, y: number, z: number, bridge = false) => {
        for (let x = Math.min(from, to) - 12; x < Math.max(from, to) + 12; x += CAVE_TILE) {
          if (!add(x, y, z, bridge)) return false;
        }
        return true;
      };
      for (let y = startY; y < gapStart; y += CAVE_TILE) if (!strip(startX, startX, y, region.level)) return null;
      for (let row = 0; row < bridgeRow; row++) {
        if (!strip(startX, startX, rowY(row), Math.min(top, region.level + 3 * (row + 1)))) return null;
      }
      for (let row = bridgeRow; row < bridgeRow + 2; row++) if (!strip(startX, endX, rowY(row), top, true)) return null;
      for (let row = bridgeRow + 2; row < rows; row++) {
        if (!strip(endX, endX, rowY(row), Math.max(next.level, top - 3 * (row - bridgeRow - 1)))) return null;
      }
      for (let y = rowY(rows); y <= endY; y += CAVE_TILE) if (!strip(endX, endX, y, next.level)) return null;
      if (!planned.size) return null;
      // Kept apart from every other route: rock between it and a tunnel or gallery,
      // and nowhere it meets the main passage at a walkable step.
      for (const cell of carved.values()) {
        for (let dy = -CAVE_TILE; dy <= CAVE_TILE; dy += CAVE_TILE) {
          for (let dx = -CAVE_TILE; dx <= CAVE_TILE; dx += CAVE_TILE) {
            const key = caveTileKey(cell.x + dx, cell.y + dy);
            const other = floor.get(key);
            if (!other || carved.has(key) || !inGap(other.y)) continue;
            if (!mainPassage.has(key)) return null;
            if ((dx === 0 || dy === 0) && Math.abs(other.z - cell.z) <= CAVE_STEP) return null;
          }
        }
      }
      // Walk it: start corner to end corner over the new tiles, the decks and the two chambers' floors.
      const surfaces = (key: number): { node: number; cell: { z: number; x: number; y: number } }[] => {
        const out: { node: number; cell: { z: number; x: number; y: number } }[] = [];
        const ground = carved.get(key) ?? floor.get(key);
        if (ground && (carved.has(key) || !inGap(ground.y))) out.push({ node: key, cell: ground });
        const deck = planned.get(key);
        if (deck) out.push({ node: -key - 1, cell: deck });
        return out;
      };
      const startKey = caveTileKey(startX, startY), goal = caveTileKey(endX, endY);
      const queue = surfaces(startKey);
      const seen = new Set(queue.map(item => item.node));
      for (let i = 0; i < queue.length; i++) {
        const { node, cell } = queue[i];
        if (node === goal) return { carved, decks: planned };
        for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
          for (const item of surfaces(caveTileKey(cell.x + dx, cell.y + dy))) {
            if (seen.has(item.node) || Math.abs(item.cell.z - cell.z) > CAVE_STEP) continue;
            seen.add(item.node);
            queue.push(item);
          }
        }
      }
      return null;
    }
  });
  // The crypt: from CRYPT_FROM down, the chambers, their necks, the stairs
  // between them and the overpasses are built stone. The side ways (spurs,
  // springs, galleries, tunnels) stay natural cave, and so do a few patches
  // along the walls where the cave has broken back in.
  const built = new Set<number>();
  const cellPots: { x: number; y: number; healing: number; broken: boolean }[] = [];
  /** Side vaults off the crypt stairs: the doorway tile and the vault's far end. */
  const cryptCells: { door: { x: number; y: number }; x: number; y: number; z: number; index: number }[] = [];
  const cryptRoll = mulberry32(seed ^ 0x63727970);
  const vaultTiles = new Set<number>();
  for (const [index, region] of regions.entries()) {
    if (index < CRYPT_FROM) continue;
    const room = rooms[index];
    for (const tile of room.floor.values()) {
      const inHall = Math.abs(tile.x + 6) < room.chamberWidth && Math.abs(tile.y + 6) < room.chamberDepth;
      const inNeck = Math.abs(tile.x + 6) < NECK_HALF_WIDTH;
      if (inHall || inNeck) built.add(caveTileKey(tile.x + region.x, tile.y + region.origin));
    }
    const next = regions[index + 1];
    if (!next) continue;
    const gapStart = region.gateY, gapEnd = 2 * next.origin - next.gateY;
    for (const key of mainPassage) {
      const cell = floor.get(key)!;
      if (cell.y >= gapStart && cell.y < gapEnd) built.add(key);
    }
    for (const key of overpassTiles) {
      const cell = floor.get(key)!;
      if (cell.y >= gapStart && cell.y < gapEnd) built.add(key);
    }
    // Side cells: a small vault off the stair, through a one-tile doorway, with a pot inside.
    const rows = new Map<number, number[]>();
    for (const key of mainPassage) {
      const cell = floor.get(key)!;
      if (cell.y < gapStart + 4 * CAVE_TILE || cell.y >= gapEnd - 4 * CAVE_TILE) continue;
      const xs = rows.get(cell.y) ?? [];
      xs.push(cell.x);
      rows.set(cell.y, xs);
    }
    let cells = 0;
    for (const y of [...rows.keys()].sort((a, b) => a - b)) {
      if (cells >= 2 || cryptRoll() > 0.4) continue;
      const side = cryptRoll() < 0.5 ? -1 : 1;
      const xs = rows.get(y)!;
      const edge = side > 0 ? Math.max(...xs) : Math.min(...xs);
      const z = floor.get(caveTileKey(edge, y))!.z;
      const door = { x: edge + side * CAVE_TILE, y };
      const vault: { x: number; y: number }[] = [];
      for (let dx = 2; dx <= 4; dx++) for (const dy of [0, CAVE_TILE]) vault.push({ x: edge + side * dx * CAVE_TILE, y: y + dy });
      const mine = new Set([door, ...vault].map(cell => caveTileKey(cell.x, cell.y)));
      // Solid rock all round, but for the doorway onto the stair.
      const clear = [door, ...vault].every(cell => {
        for (let dy = -CAVE_TILE; dy <= CAVE_TILE; dy += CAVE_TILE) {
          for (let dx = -CAVE_TILE; dx <= CAVE_TILE; dx += CAVE_TILE) {
            const key = caveTileKey(cell.x + dx, cell.y + dy);
            if (mine.has(key) || !floor.has(key)) continue;
            if (cell === door && mainPassage.has(key) && floor.get(key)!.z === z && dy === 0) continue;
            if (cell === door && mainPassage.has(key) && dx !== 0 && dy !== 0) continue;
            return false;
          }
        }
        return true;
      });
      if (!clear) continue;
      for (const cell of [door, ...vault]) {
        const key = caveTileKey(cell.x, cell.y);
        floor.set(key, { ...cell, z, base: z });
        built.add(key);
        vaultTiles.add(key);
      }
      const far = edge + side * 4 * CAVE_TILE + 6;
      cellPots.push({ x: far, y: y + 12, healing: cells % 2 ? 0 : 12, broken: false });
      cryptCells.push({ door, x: far, y: y + 12, z, index });
      lamps.push({ x: far + side * 4, y: y + 18, z: z + 13 });
      cells++;
    }
  }
  // Crypt halls are lit: lanterns down both side walls and either side of the north door.
  for (const [index, region] of regions.entries()) {
    if (index < CRYPT_FROM) continue;
    const room = rooms[index];
    const edge = room.chamberWidth - 4;
    const spots = [-0.5, 0, 0.5].flatMap(f => [-1, 1].map(side => ({ x: region.x + side * edge, y: region.origin + f * room.chamberDepth })));
    spots.push(...[-1, 1].map(side => ({ x: region.x + side * 40, y: region.origin + room.chamberDepth - 4 })));
    for (const spot of spots) {
      const cell = floor.get(caveTileKey(spot.x, spot.y));
      if (cell) lamps.push({ x: spot.x, y: spot.y, z: cell.z + 16 });
    }
  }
  // Collapses: blobs of the hall's edge where rock has fallen in and the walls are raw cave again.
  for (const key of [...built]) {
    if (vaultTiles.has(key)) continue;
    const cell = floor.get(key)!;
    const blob = hash2(Math.floor(cell.x / 48), Math.floor(cell.y / 48), seed ^ 0x636f6c6c);
    if (blob < 0.82) continue;
    let nearWall = false;
    for (let dy = -2 * CAVE_TILE; dy <= 2 * CAVE_TILE && !nearWall; dy += CAVE_TILE) {
      for (let dx = -2 * CAVE_TILE; dx <= 2 * CAVE_TILE && !nearWall; dx += CAVE_TILE) {
        nearWall = !floor.has(caveTileKey(cell.x + dx, cell.y + dy));
      }
    }
    if (nearWall) built.delete(key);
  }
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
      if (z === undefined || z > region.level || plazaTiles.has(key(cell.x, cell.y))) return false;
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
    decks,
    secrets: rooms.flatMap((room, index) => place(room.secrets, index)),
    pillars: rooms.flatMap((room, index) => place(room.pillars, index)),
    pots: [
      ...rooms.flatMap((room, index) => place(room.pots, index)),
      ...cellPots,
      // A cache in each grotto: one pot holds a draught of healing.
      ...wings.flatMap((wing, i) => [
        { x: wing.x - 26, y: wing.y + 26, healing: i % 2 ? 0 : 16, broken: false },
        { x: wing.x + 26, y: wing.y + 26, healing: i % 2 ? 16 : 0, broken: false },
      ]),
    ],
    decor: rooms.flatMap((room, index) => place(index === lakeIndex
      ? room.decor.filter(prop => prop.y < room.halfLength - NECK_LENGTH)
      : room.decor, index)),
    water: rooms.flatMap((room, index) => place(room.water, index)),
    plants: rooms.flatMap((room, index) => place(room.plants, index)),
    halfWidth: Math.max(...rooms.map((room, index) => room.halfWidth + Math.abs(regions[index].x)),
      ...galleryLinks.map(link => link ? Math.abs(link.x) + NECK_HALF_WIDTH : 0),
      ...[...floor.values()].map(cell => Math.abs(cell.x) + CAVE_TILE)),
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
    flood(lake.x - CAVE_TILE, y, lake.level - 6);
    flood(lake.x, y, lake.level - 6);
  }
  const stairs = [-4, -8, -12, -8, -4].map(z => lake.level + z).flatMap((z, row) =>
    Array.from({ length: 2 * NECK_HALF_WIDTH / CAVE_TILE }, (_, column) => ({
      x: lake.x - NECK_HALF_WIDTH + column * CAVE_TILE, y: crossingY + row * CAVE_TILE, z,
    })));
  for (const step of stairs) flood(step.x, step.y, lake.level - 14);
  const sluice = {
    index: lakeIndex, x: lake.x - 34, y: crossingY - 18, drained: false,
    lakeCells: drainedCells, crossingY, stairs,
  };
  const minnows = world.water.filter(({ x, y }) => Math.abs(x + 7 * y + seed) % 11 === 0)
    .map(({ x, y }) => ({ x: x + 6, y: y + 6, phase: hash2(x, y, seed) * Math.PI * 2 }));
  const wetTiles = new Set(world.water.map(({ x, y }) => caveTileKey(x, y)));
  const growth: { x: number; y: number; z: number; kind: CaveGrowth; variant: number; scale: number }[] = [...world.floor.values()].flatMap(cell => {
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
  const level = (cell: { x: number; y: number; z: number; base: number }) => [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]
    .every(([dx, dy]) => floor.get(caveTileKey(cell.x + dx, cell.y + dy))?.z === cell.z);
  const crystals = [...floor.values()].flatMap(cell => {
    const roll = hash2(cell.x, cell.y, seed ^ 0x63727973);
    const perch = cell.z - cell.base >= 12 || cell.z - cell.base <= -12;
    if (!(perch ? roll < 0.07 : roll < 0.004) || wetTiles.has(caveTileKey(cell.x, cell.y)) ||
      plazaTiles.has(caveTileKey(cell.x, cell.y)) || !level(cell)) return [];
    // Routes stay clear: nothing grows across a tunnel or overpass, or up through a bridge.
    const key = caveTileKey(cell.x, cell.y);
    if (tunnelTiles.has(key) || overpassTiles.has(key) || decks.has(key)) return [];
    // A solid cluster fills its tile. Spring pockets are raised, so clusters
    // favour them, but a pocket is already crowded with its pots, prop and ward
    // stone, and its way in is a lane two tiles wide: a cluster in either can
    // seal the ward away. So none grow near a spring or ward, and elsewhere a
    // solid one needs floor all round it.
    const scale = 0.5 + roll * 6;
    if ([...springs, ...wards].some(point => point && Math.hypot(cell.x + 6 - point.x, cell.y + 6 - point.y) < 42)) return [];
    if (scale >= CRYSTAL_SOLID && ![-1, 0, 1].every(dy => [-1, 0, 1].every(dx =>
      floor.has(caveTileKey(cell.x + dx * CAVE_TILE, cell.y + dy * CAVE_TILE))))) return [];
    return [{ x: cell.x + 6, y: cell.y + 6, z: cell.z, scale, yaw: roll * 90 }];
  });
  // Each grotto glows: crystal clusters in its back corners light the way through.
  for (const [i, wing] of wings.entries()) {
    crystals.push({ x: wing.x - 28, y: wing.y - 28, z: wing.z, scale: 0.85, yaw: i * 37 });
    crystals.push({ x: wing.x + 29, y: wing.y - 26, z: wing.z, scale: 0.65, yaw: i * 53 + 20 });
  }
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
  // A column fills ±4 round its centre, which can sit on a tile corner: 7 reaches
  // the four tile centres round a corner (about 6.3 away), so no route runs through it.
  for (const ruin of ruins) if (ruin.kind === "column" || ruin.kind === "fountain") block(ruin.x, ruin.y, ruin.kind === "column" ? 7 : 11);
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
  // Traps on the crypt stairs, in the vault doorways and in the halls, clear of props, pots, pools and courtyards.
  const traps = placeCaveTraps({
    seed, from: CRYPT_FROM, key: caveTileKey, regions, floor, decks, mainPassage, built,
    occupied: key => blocked.has(key) || potTiles.has(key) || wetTiles.has(key) || plazaTiles.has(key),
    doors: cryptCells,
    halls: regions.flatMap((region, index) => index >= CRYPT_FROM && index < regions.length - 1
      ? [{ index, x: region.x, y: region.origin, width: rooms[index].chamberWidth, depth: rooms[index].chamberDepth }] : []),
  });
  // Floor clutter at the foot of the walls: stalagmites and scree in raw rock,
  // bones among them and in the crypt. It is cosmetic and kept to wall tiles
  // off every route, trap, stair and prop, so nothing a walker uses is covered.
  const trapTiles = new Set(traps.flatMap(trap => [...trap.plates, ...trap.lane, ...trap.path, ...(trap.plate ? [trap.plate] : [])])
    .map(cell => caveTileKey(cell.x, cell.y)));
  const stairTiles = new Set(sluice.stairs.map(step => caveTileKey(step.x, step.y)));
  const landmarks = [...springs, ...wards.filter(ward => ward !== null), sluice, ...world.decor, ...ruins, ...world.pots];
  for (const cell of world.floor.values()) {
    const { x, y, z } = cell;
    const key = caveTileKey(x, y);
    if (wetTiles.has(key) || plazaTiles.has(key) || tunnelTiles.has(key) || overpassTiles.has(key) || decks.has(key) ||
      mainPassage.has(key) || blocked.has(key) || potTiles.has(key) || trapTiles.has(key) || stairTiles.has(key)) continue;
    if (y > world.halfLength - 72) continue;
    // Against a wall, on a tile level with the floor beside it.
    const sides = [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]].map(([dx, dy]) => world.floor.get(caveTileKey(x + dx, y + dy)));
    const wall = sides.findIndex(side => !side);
    if (sides.some(side => side && Math.abs(side.z - z) > 4)) continue;
    const roll = hash2(x, y, seed ^ 0x636c7574);
    const patch = hash2(Math.floor(x / 48), Math.floor(y / 48), seed ^ 0x72756262);
    // Open floor gets only a little low scree, which a walker steps over.
    if (wall < 0) {
      if (roll > 0.05 * patch || landmarks.some(point => Math.hypot(x + 6 - point.x, y + 6 - point.y) < 18)) continue;
      growth.push({ x: x + 6, y: y + 6, z, kind: "scree", variant: Math.floor(roll * 997) % 3, scale: 0.6 + patch * 0.4 });
      continue;
    }
    if (roll > 0.22 + patch * 0.34) continue;
    if (landmarks.some(point => Math.hypot(x + 6 - point.x, y + 6 - point.y) < 18)) continue;
    const crypt = built.has(key);
    const pick = hash2(y, x, seed ^ 0x6b696e64);
    const kind: CaveGrowth = crypt ? (pick < 0.55 ? "bones" : "scree")
      : pick < 0.08 ? "bones" : pick < 0.55 ? "stalagmite" : "scree";
    // Pushed toward the wall it leans on.
    const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]][wall];
    growth.push({
      x: x + 6 + dx * 2.5, y: y + 6 + dy * 2.5, z, kind,
      variant: Math.floor(roll * 97) % 3, scale: kind === "stalagmite" ? 0.7 + patch * 0.5 : 0.8 + roll * 1.5,
    });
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
    lamps: bucketCaveScenery(lamps),
  };
  const chest = { x: regions[regions.length - 1].x, y: world.halfLength - 18 };
  return {
    style: CAVE_STYLES[styleIndex] ?? CAVE_STYLES[0],
    rooms, regions, galleryLinks, tunnels, wings, overpasses, mainPassage, tunnelTiles, overpassTiles, built, cryptCells, world, blocked, potTiles, springs, falls, minnows, ruins, wards, chest, sluice, scenery, traps,
    /** Tiles a tapped route steps round: pressure plates, and cracked flags until they give way. */
    trapAvoid: new Set(traps.flatMap(trap => [...trap.plates, ...(trap.kind === "collapse" ? trap.lane : [])]
      .map(cell => caveTileKey(cell.x, cell.y)))),
    /** Floors given way so far: part of the route and chunk stamps. */
    collapses: 0,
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
