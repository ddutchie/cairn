import type { Mesh3D } from "../pixel/raster3d";
import { buildRig, HUMANOID_PARTS, withSockets, type HumanoidSlots, type PartSpec, type RigKit, type V3 } from "../pixel/rig";
import type { ArmorId, WeaponId } from "./equipment";
import { FOES, foeTable } from "./foes";
import { BIPED_PARTS as HERO_PARTS } from "./foes/biped";
import { FOE_BREEDS, foeGlow, foeModel, foeShine, HERO_SHINE, heroGlow, heroModel, heroWeaponModel, NPC_SHINE, npcModel, penguinModel, type FoeBreed, type FoeBreedLook, type FoeKind, type HeroClass, type NpcRole } from "./models";

const PENGUIN_PARTS: PartSpec[] = [
  { name: "body", parent: -1, pivot: "bottom" },
  { name: "footL", parent: 0, pivot: "top" },
  { name: "footR", parent: 0, pivot: "top" },
  { name: "flipperL", parent: 0, pivot: "top" },
  { name: "flipperR", parent: 0, pivot: "top" },
];


/** The hero's grip, in rig mesh space: the centre of voxel (8, 3, 8) of the 11×11 model, padded by one, at scale 1.35. */
/** How far each hero arm stands out from the torso, in mesh units (about half a voxel). */
const HERO_ARM_CLEAR = 0.7;
/**
 * The weapon sits half a voxel outward of the hand: modelled in the sleeve's
 * own column, its side faces would share the forearm's planes and z-fight.
 * A tiny bias on Y/Z clears coplanar top/bottom/front/back faces (e.g. the bow).
 */
const HERO_WEAPON_OUT = 0.5 * 1.35;
const HERO_WEAPON_BIAS = 0.02;

/** A shoulder block on each arm's pivot, reaching back toward the torso to close the gap (`side` points inward). */
const HERO_SHOULDER = (side: 1 | -1) => ({ size: 1.3, at: [side * 0.45, 0, -0.5] as V3 });

const HERO_GRIP: V3 = [3 * 1.35, -2 * 1.35, 8.5 * 1.35];

export interface FoeRig { kit: RigKit; slots: Partial<HumanoidSlots>; quad: boolean; winged: boolean }

/** Rig scale per kind: the small foes sit a little larger than their voxel size so they read at night. */
/** The giant Titan that closes Act II stands this much taller than an ordinary one. */
export const GIANT_RIG_SCALE = 1.4;

export const FOE_RIG_SCALE: Record<FoeKind, number> = foeTable((_t, look) => look.rigScale);

const CAVE_WARM_KINDS = Object.keys(FOES) as FoeKind[];

/** Rig geometry and caches shared by the game renderer and previews. */
export class CharacterRigs {
  private readonly heroRigs = new Map<string, RigKit>();
  private readonly heroBodies = new Map<string, RigKit>();
  private readonly heroWeapons = new Map<string, Mesh3D>();
  private readonly surfaceFoeRigs = new Map<FoeKind, FoeRig>();
  private readonly caveFoeRigs = new Map<FoeKind, FoeRig>();
  private readonly giantFoeRigs = new Map<FoeKind, FoeRig>();
  private readonly giantCaveFoeRigs = new Map<FoeKind, FoeRig>();
  private readonly bredFoeRigs = new Map<string, FoeRig>();
  private nextCaveWarm = 0;
  private penguinRigKit: RigKit | null = null;
  private readonly npcRigs = new Map<string, RigKit>();

  /** Pre-build one uncached cavern foe rig per call to spread entry cost across the approach walk. */
  warmNextCaveFoeRig(): boolean {
    while (this.nextCaveWarm < CAVE_WARM_KINDS.length) {
      const kind = CAVE_WARM_KINDS[this.nextCaveWarm++];
      if (!this.caveFoeRigs.has(kind)) {
        this.foeRig(kind, true);
        return true;
      }
    }
    return false;
  }

  /** The hero: body per class and armour, its weapon a separate mesh held at the right hand. */
  heroRig(cls: HeroClass, armor: ArmorId, weapon: WeaponId): RigKit {
    const key = `${cls}:${armor}:${weapon}`;
    let k = this.heroRigs.get(key);
    if (!k) {
      k = { ...withSockets(this.heroBody(cls, armor), { handR: { joint: "foreArmR", at: [HERO_GRIP[0] + HERO_ARM_CLEAR + HERO_WEAPON_OUT, HERO_GRIP[1] + HERO_WEAPON_BIAS, HERO_GRIP[2] + HERO_WEAPON_BIAS] } }), held: [{ socket: "handR", mesh: this.heroWeapon(cls, weapon) }] };
      this.heroRigs.set(key, k);
    }
    return k;
  }

  private heroBody(cls: HeroClass, armor: ArmorId): RigKit {
    const key = `${cls}:${armor}`;
    let k = this.heroBodies.get(key);
    if (!k) {
      // Voxel coords: 11×11×16 centred on x = 5, the right arm at x ≥ 8. Knees and elbows bend;
      // the weapon is held at the right hand (`heroWeapon`), not part of the arm.
      const heroParts: PartSpec[] = [
        // The arms are the torso's outer columns: stand them a little clear so they don't clip it as they swing.
        ...HERO_PARTS.map((part, i): PartSpec =>
          i === 4 ? { ...part, pivot: [-3.7, 0, 12.6], shift: [-HERO_ARM_CLEAR, 0, 0], cap: HERO_SHOULDER(1) }
            : i === 5 ? { ...part, shift: [HERO_ARM_CLEAR, 0, 0], cap: HERO_SHOULDER(-1) } : part),
        { name: "foreArmL", parent: "armL", pivot: "top", cap: 1 },
        { name: "shinL", parent: "legL", pivot: "top", cap: 1 },
        { name: "shinR", parent: "legR", pivot: "top", cap: 1 },
        { name: "foreArmR", parent: "armR", pivot: "top", cap: 1 },
      ];
      k = buildRig(heroModel(cls, armor, "standard", false), heroParts, (x, _y, z) => {
        if (z >= 10) return 3; // Wide hats turn with the head.
        if (x >= 8 && z >= 5) return z < 7 ? 9 : 5;
        if (z < 4) return (x < 5 ? 1 : 2) + (z < 2 ? 6 : 0);
        if (x <= 2 && z >= 5) return z < 7 ? 6 : 4;
        return 0;
      }, 1.35, true, heroGlow(cls), HERO_SHINE);
      this.heroBodies.set(key, k);
    }
    return k;
  }

  private heroWeapon(cls: HeroClass, weapon: WeaponId): Mesh3D {
    const key = `${cls}:${weapon}`;
    let m = this.heroWeapons.get(key);
    if (!m) {
      // Re-centred on the grip, so it sits in the hand wherever the socket is.
      m = buildRig(heroWeaponModel(cls, weapon), [{ name: "root", parent: null, pivot: HERO_GRIP }], () => 0, 1.35, true, heroGlow(cls), HERO_SHINE).parts[0].mesh;
      this.heroWeapons.set(key, m);
    }
    return m;
  }

  /** A foe's part rig; `cave` gives the pale, crystal-lit cavern breed, `giant` Act II's giant Titan. */
  foeRig(kind: FoeKind, cave = false, giant = false, breed?: FoeBreed): FoeRig {
    if (breed) {
      const key = `${kind}:${breed}`;
      let bred = this.bredFoeRigs.get(key);
      if (!bred) this.bredFoeRigs.set(key, bred = this.buildFoeRig(kind, false, giant ? GIANT_RIG_SCALE : 1, breed));
      return bred;
    }
    const cache = giant ? (cave ? this.giantCaveFoeRigs : this.giantFoeRigs) : (cave ? this.caveFoeRigs : this.surfaceFoeRigs);
    let r = cache.get(kind);
    if (!r) {
      r = this.buildFoeRig(kind, cave, giant ? GIANT_RIG_SCALE : 1);
      cache.set(kind, r);
    }
    return r;
  }

  private buildFoeRig(kind: FoeKind, cave: boolean, scale: number, breed?: FoeBreed): FoeRig {
    const look: FoeBreedLook | undefined = breed && FOE_BREEDS[breed];
    const spec = FOES[kind].rig;
    const kit = buildRig(foeModel(kind, cave, breed), spec.parts, spec.classify,
      FOE_RIG_SCALE[kind] * scale * (look?.scale ?? 1), true, foeGlow(kind, cave, breed), foeShine(kind, cave, breed));
    return { kit, slots: kit.slot, quad: spec.gait === "quad", winged: spec.gait === "winged" };
  }

  getPenguinRig(): RigKit {
    if (!this.penguinRigKit) {
      this.penguinRigKit = buildRig(penguinModel(), PENGUIN_PARTS, (x, _y, z) => {
        if (z < 2) return x < 4 ? 1 : 2;
        if (z >= 3 && z <= 7 && (x <= 1 || x >= 7)) return x <= 1 ? 3 : 4;
        return 0;
      }, 1.1);
    }
    return this.penguinRigKit;
  }

  getNpcRig(role: NpcRole, accent: string, household = -1): RigKit {
    const key = `${role}:${accent}:${household}`;
    let kit = this.npcRigs.get(key);
    if (!kit) {
      // Prop held at (x=8, y=3, z=4..12) rides with armR; boots z<4, cloak arms at x<=2 or x>=8.
      kit = buildRig(npcModel(role, accent, household), HUMANOID_PARTS, (x, _y, z) => {
        if (x >= 8 && z >= 4 && z <= 12) return 5;
        if (z < 4) return x < 5 ? 1 : 2;
        if (z >= 10) return 3;
        if (x <= 2) return 4;
        return 0;
      }, 1.35, true, undefined, NPC_SHINE);
      this.npcRigs.set(key, kit);
    }
    return kit;
  }
}
