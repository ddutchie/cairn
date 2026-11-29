import { mulberry32 } from "../pixel/terrain";

export function buildCave(seed: number) {
  const roll = mulberry32(seed ^ 0x526f636b);
  const mirrored = roll() < 0.5 ? -1 : 1;
  const rooms = Array.from({ length: 3 }, (_, index) => {
    const halfWidth = [62, 84, 94][index] + Math.floor(roll() * 3) * 5;
    const halfLength = [84, 110, 92][index] + Math.floor(roll() * 3) * 5;
    const offset = Math.round((roll() - 0.5) * 40);
    const pillar = (x: number, y: number, radius: number) => ({ x: x * mirrored, y, radius });
    const pillars = index === 0 ? [pillar(-36, 2, 9)] : index === 1
      ? [pillar(-40, -24, 13), pillar(40, 22, 13), pillar(-42, 53, 10)]
      : [pillar(-57, 15, 10), pillar(57, 15, 10)];
    const pots = [-1, 1, -1, 1].map((side, i) => ({
      x: side * (halfWidth - 15 - Math.round(roll() * 9)),
      y: -halfLength + 32 + i * Math.round((halfLength * 2 - 52) / 4),
      healing: i === index ? 8 : 0,
      broken: false,
    }));
    return { halfWidth, halfLength, offset, pillars, pots };
  });
  const heavy = roll() < 0.5;
  const plated = roll() < 0.5;
  const vitality = roll() < 0.5;
  return {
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
