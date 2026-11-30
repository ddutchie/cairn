import { mulberry32 } from "../pixel/terrain";

export const CAVE_TILE = 12;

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
  const rooms = Array.from({ length: 3 }, (_, index) => {
    const chamberWidth = [84, 108, 120][index] + Math.floor(roll() * 3) * CAVE_TILE;
    const chamberDepth = [72, 96, 84][index] + Math.floor(roll() * 3) * CAVE_TILE;
    const halfLength = chamberDepth + 60;
    const side = index === 1 ? -mirrored : mirrored;
    const spurLength = 48 + Math.floor(roll() * 3) * CAVE_TILE;
    const halfWidth = chamberWidth + Math.max(spurLength + 36, 120);
    const spurY = index === 0 ? 0 : index === 1 ? -36 : 24;
    const pocketX = chamberWidth + spurLength;
    const pocketY = spurY + (index === 1 ? -48 : 48);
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
      carve(-chamberWidth + inset, y, chamberWidth - inset, y + CAVE_TILE);
    }
    carve(-24, -halfLength, 24, -chamberDepth);
    carve(-24, chamberDepth, 24, halfLength);
    // A narrow spur turns into a pocket with a single way back out.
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
      { x: -chamberWidth + 18, y: -chamberDepth + 24 },
      { x: chamberWidth - 20, y: chamberDepth - 31 },
      { x: (pocketX + 17) * side, y: pocketY },
      { x: (pocketX - 11) * side, y: pocketY + 12 },
    ].map((pot, i) => ({ ...pot, healing: i === 2 ? 8 : 0, broken: false }));
    const decor = [
      { x: -12, y: -chamberDepth - 18 },
      // The final corridor needs a clear view of the reward chest.
      ...(index === 2 ? [] : [{ x: 12, y: chamberDepth + 18 }]),
      { x: -chamberWidth + 12, y: -10 },
      { x: chamberWidth - 12, y: 10 },
      { x: (pocketX + 16) * side, y: pocketY + 13 },
    ].filter(({ x, y }) => [-9, 9].every(dx => [-9, 9].every(dy => floor.has(caveTileKey(x + dx, y + dy)))));
    // Shallow wet ground is cosmetic and never removes a walkable tile.
    const water = [...floor.values()].filter(({ x, y }) => {
      const sideDistance = Math.abs(x) - (chamberWidth - 42);
      return sideDistance > 0 && Math.abs(y) < chamberDepth - 24
        && Math.sin(x * 0.045 + seed) + Math.cos(y * 0.035 - seed) > 0.35
        && Math.hypot(x, y) > 65;
    });
    const plants = water.filter(({ x, y }) => roll() < 0.34 && floor.has(caveTileKey(x + CAVE_TILE, y + CAVE_TILE)));
    return {
      stairStart: chamberWidth + 12, stairSide: side, water, plants, decor, halfWidth, halfLength, floor, pillars, pots,
      pocket: { x: pocketX * side, y: pocketY },
    };
  });
  const heavy = roll() < 0.5;
  const plated = roll() < 0.5;
  const vitality = roll() < 0.5;
  return {
    style: CAVE_STYLES[styleIndex] ?? CAVE_STYLES[0],
    rooms,
    rewards: [
      { name: heavy ? "Heavy edge" : "Long reach", effect: heavy ? "+20% power · shorter reach" : "+18% reach · less power",
        power: heavy ? 1.2 : 0.94, reach: heavy ? 0.88 : 1.18, guard: 1, speed: 1, health: 0, heal: 0 },
      { name: plated ? "Basalt lining" : "Silk lining", effect: plated ? "15% less damage · slower" : "+12% speed · less defense",
        power: 1, reach: 1, guard: plated ? 0.85 : 1.08, speed: plated ? 0.93 : 1.12, health: 0, heal: 0 },
      { name: vitality ? "Deepwell boon" : "Dawnlight boon", effect: vitality ? "+18 max HP" : "+18 extra HP at dawn",
        power: 1, reach: 1, guard: 1, speed: 1, health: vitality ? 18 : 0, heal: vitality ? 0 : 18 },
    ],
    mixedPack: roll() < 0.5,
  };
}
