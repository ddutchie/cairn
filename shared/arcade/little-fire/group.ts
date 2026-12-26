/** The numbers that change with how many play together. One player is today's game exactly. */

/** Values by group size: one, two, three. */
type BySize = readonly [number, number, number];

/** Raiders in a night's wave. */
export const GROUP_RAIDERS: BySize = [1, 1.5, 1.9];
/** How many more raiders may be alive at once. */
export const GROUP_CROWD: BySize = [0, 3, 5];
export const GROUP_BOSS_HP: BySize = [1, 1.7, 2.3];
/** Health of the foes in a cave or realm: a room holds the same number for any group. */
export const GROUP_FOE_HP: BySize = [1, 1.4, 1.75];
export const GROUP_BURN: BySize = [1, 1.15, 1.3];

export function bySize(values: BySize, players: number): number {
  return values[Math.min(3, Math.max(1, players)) - 1];
}

/** How close a friend stands to lift a fallen hero, and for how many ticks. */
export const LIFT_REACH = 26;
export const LIFT_TICKS = 180;
/** Ticks a fallen hero can be lifted for; after that they wake by the fire at dawn. */
export const FALLEN_TICKS = 1800;
/** The share of their health a lifted hero, and one woken at dawn, gets up with. */
export const LIFT_HP = 0.4;
/** The longest a card at dawn holds the world for a group. */
export const GROUP_PAUSE = 1200;
/** A foe turns to another hero only when they are this much nearer than the one it hunts. */
export const PREY_SWITCH = 0.7;

/** Heroes nearer each other than this ease apart, by at most this much a tick each: slower than a walk, so nobody can block a passage. */
export const ELBOW_ROOM = 11;
export const GIVE_WAY = 0.7;

/** The names heroes go by in a group, and the colour each is marked with. */
export const GROUP_LOOKS = [
  { name: "YRSA", color: "#ffd27a" },
  { name: "KETIL", color: "#8fd0ff" },
  { name: "RUNA", color: "#d9a6ff" },
] as const;

/** A trip needs everyone's yes. Ticks they have to answer, ticks to the door once they have, and ticks before a refused caller may ask again. */
export const ASK_TICKS = 1200;
export const GATHER_TICKS = 300;
export const ASK_AGAIN_TICKS = 1800;
/** How long a hero nobody is holding thinks it over. */
export const MIND_TICKS = 60;
