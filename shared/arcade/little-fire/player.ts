/**
 * One player in a run: their hero's body, and everything that goes with that
 * hero rather than with the valley. The sim keeps a list of these (a solo run is
 * a list of one) and works on one at a time (`LittleFireSim.asPlayer`).
 *
 * What the group shares stays on the sim: the fire, the camps' upgrades, boons,
 * oaths, score. So does what belongs to this device alone, such as open menus,
 * held keys and the finger on the screen.
 */
import type { ArmorId, EquipmentId, GearRoll, WeaponId } from "./equipment";
import { GROUP_LOOKS } from "./group";
import type { HeroClass, NpcRole } from "./models";
import type { OwnedRelic, RelicId } from "./relics";
import type { LittleFireSim, StoryCard, TerrainZone } from "./sim";
import type { GearSlot } from "./systems/sheet";

/** Default wood carry capacity before Trail Pack upgrades. */
export const BASE_MAX_WOOD = 8;

/** Where a hero stands, their health and wood, and the timers of what they are doing. */
export interface HeroBody {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  yaw: number;
  hp: number;
  maxHp: number;
  wood: number;
  maxWood: number;
  walkPhase: number;
  attackCd: number;
  swingTimer: number;
  forgedSwing: boolean;
  hurtTimer: number;
  knockdownTimer: number;
  /** The knockdown's full length: the pose falls over its first 8 ticks (`knockdownPose`). */
  knockdownFrom: number;
  knockVx: number;
  knockVy: number;
  knockGrace: number;
  /** Ember blink: ticks until the Mystic can blink again. */
  blinkCd: number;
  /** Remaining ticks of active dash burst. */
  dashTimer: number;
  /** Ticks until the hero can dash again. */
  dashCd: number;
  dashVx: number;
  dashVy: number;
}

export function newHeroBody(x: number, y: number, z: number, maxHp: number): HeroBody {
  return {
    x, y, z, vx: 0, vy: 0, yaw: Math.PI, hp: maxHp, maxHp, wood: 2, maxWood: BASE_MAX_WOOD,
    walkPhase: 0, attackCd: 0, swingTimer: 0, forgedSwing: false,
    hurtTimer: 0, knockdownTimer: 0, knockdownFrom: 45, knockVx: 0, knockVy: 0, knockGrace: 0,
    blinkCd: 0, dashTimer: 0, dashCd: 0, dashVx: 0, dashVy: 0,
  };
}

/** A hop off a cave ledge in progress. */
export interface DropHop {
  fromX: number; fromY: number; fromZ: number;
  toX: number; toY: number; toZ: number;
  t: number; dur: number; toRegion: number;
}

/** What one hero has seen and been offered on the trip under way: everyone gets their own pick from a chest. */
export interface TripFinds {
  /** The chest's relics (`relics.ts`), drawn on entering. */
  chestOffer: RelicId[];
  gearChoices: GearRoll[];
  /** A relic taken with three carried: waiting for the one to give up. */
  pendingRelic: RelicId | null;
  /** The last chest is spent, and the hero stayed below: for the way down beside it, or for their friends. */
  chestTaken: boolean;
  chestSounded: boolean;
  gearSounded: boolean;
  /** The cave tile and reach the map was last revealed from. */
  sightKey: number;
  sightRadius: number;
}

export const newFinds = (): TripFinds => ({
  chestOffer: [], gearChoices: [], pendingRelic: null, chestTaken: false, chestSounded: false, gearSounded: false, sightKey: -1, sightRadius: -1,
});

/** What one player alone is shown: a card to read, or what a camp's upgrade gave them. */
export type PlayerNews = { card: StoryCard } | { unlock: NpcRole; reward: string };

export class Player {
  constructor(public heroClass: HeroClass, public body: HeroBody, readonly id = 0) {}

  get name(): string { return GROUP_LOOKS[this.id % 3].name; }
  get color(): string { return GROUP_LOOKS[this.id % 3].color; }
  /** What plays this hero when nobody does (the autopilot). Runs as this player each valley tick. */
  mind?: { tick(sim: LittleFireSim): void };
  /** Ticks since this hero fell in a group, waiting for a friend; 0 while standing. */
  fallen = 0;
  /** Ticks a friend has been lifting them. */
  lift = 0;

  weapon: WeaponId = "standard";
  armor: ArmorId = "clothes";
  hasForgedWeapon = false;
  gearRolls: Partial<Record<EquipmentId, GearRoll>> = {};
  /** The day a cavern cache last gave gear. */
  gearClaimDay = 0;
  /** Outfits an older save already owned. */
  legacyArmor: ArmorId[] = [];
  /** The cave relics carried (`relics.ts`), up to three. */
  relics: OwnedRelic[] = [];
  /** Arrows loosed this run, for the rope arrow (every `ROPE_EVERY`th). */
  skillShots = 0;

  /** The hero sheet's selected item, and the GEAR tab's selected slot. */
  selectedItem: EquipmentId = "standard";
  gearSlot: GearSlot = "weapon";
  /** How many class skills the hero sheet has shown since they came; fewer than the act's marks the newest NEW. */
  skillsSeen = 1;
  /** Whether the hero sheet has shown the newly forged weapon. */
  weaponSeen = false;

  /** Act IV / blizzard winter chill (0..1): builds far from fires, melts near hearth, camps, or torches. */
  chill = 0;
  currentZone: TerrainZone = "clearing";
  /** `animT` when the hero last drank from a healing pot: the renderer plays the heal glow from it. */
  healFxT = -999;

  dropHop: DropHop | null = null;
  finds = newFinds();

  /** Where a tap sent the hero. */
  moveTarget: { x: number; y: number } | null = null;
  /** Which way a player on another device is steering (up to length 1). This device's own player steers by its keys, stick and finger. */
  readonly steer = { x: 0, y: 0, drag: true };
  /** The player's own device, when it is another than this one: their input arrives with `tick`, and news only they should see goes to `tell`. */
  remote?: { tick: () => void; tell: (news: PlayerNews) => void };
}
