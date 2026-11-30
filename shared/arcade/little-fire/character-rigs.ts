import { buildRig, HUMANOID_PARTS, HUMANOID_SLOTS, QUAD_PARTS, type HumanoidSlots, type PartSpec, type RigKit } from "../pixel/rig";
import type { ArmorId, WeaponId } from "./equipment";
import { foeGlow, foeModel, heroModel, npcModel, penguinModel, type FoeKind, type HeroClass, type NpcRole } from "./models";

const BAT_PARTS: PartSpec[] = [
  { name: "body", parent: -1, pivot: "bottom" },
  { name: "wingL", parent: 0, pivot: [-2.0, 0, 5.8] },
  { name: "wingR", parent: 0, pivot: [2.0, 0, 5.8] },
];

const PENGUIN_PARTS: PartSpec[] = [
  { name: "body", parent: -1, pivot: "bottom" },
  { name: "footL", parent: 0, pivot: "top" },
  { name: "footR", parent: 0, pivot: "top" },
  { name: "flipperL", parent: 0, pivot: "top" },
  { name: "flipperR", parent: 0, pivot: "top" },
];

const HERO_PARTS = [
  ...HUMANOID_PARTS.slice(0, 5),
  { name: "armR", parent: 0, pivot: { top: 13 } },
];
const HERO_SLOTS: Partial<HumanoidSlots> = HUMANOID_SLOTS;

export interface FoeRig { kit: RigKit; slots: Partial<HumanoidSlots>; quad: boolean; winged: boolean }

/** Rig scale per kind: the small foes sit a little larger than their voxel size so they read at night. */
export const FOE_RIG_SCALE: Record<FoeKind, number> = {
  titan: 1.85, brute: 1.6, stalker: 1.45, bat: 1.5, imp: 1.4, spitter: 1.4, crawler: 1.4, shaman: 1.4,
};

/** Rig geometry and caches shared by the game renderer and previews. */
export class CharacterRigs {
  private readonly heroRigs = new Map<string, RigKit>();
  private readonly foeRigs = new Map<string, FoeRig>();
  private penguinRigKit: RigKit | null = null;
  private readonly npcRigs = new Map<string, RigKit>();

  heroRig(cls: HeroClass, armor: ArmorId, weapon: WeaponId): RigKit {
    const key = `${cls}:${armor}:${weapon}`;
    let k = this.heroRigs.get(key);
    if (!k) {
      // Voxel coords: 11×11×16 centred on x = 5; the weapon sits at x ≥ 8 (right hand).
      const heroParts = HERO_PARTS.map((part, i): PartSpec =>
        i === 4 ? { ...part, pivot: [-3.7, 0, 12.6] } : part);
      k = buildRig(heroModel(cls, 0, armor, weapon), heroParts, (x, _y, z) => {
        if (x >= 8 && z >= 5) return 5;
        if (z < 4) return x < 5 ? 1 : 2;
        if (z >= 10) return 3;
        if (x <= 2 && z >= 5) return 4;
        return 0;
      }, 1.35);
      this.heroRigs.set(key, k);
    }
    return k;
  }

  /** A foe's part rig; `cave` gives the pale, crystal-lit cavern breed. */
  foeRig(kind: FoeKind, cave = false): FoeRig {
    const key = cave ? `${kind}:cave` : kind;
    let r = this.foeRigs.get(key);
    if (!r) {
      const sc = FOE_RIG_SCALE[kind];
      const model = foeModel(kind, cave), glow = foeGlow(kind, cave);
      if (kind === "bat") {
        // Winged flying Dusk Bat: body + left/right flapping wings hinged at shoulders.
        const kit = buildRig(model, BAT_PARTS, (x) => {
          if (x <= 4) return 1;
          if (x >= 8) return 2;
          return 0;
        }, sc, true, false, glow);
        r = { kit, slots: HERO_SLOTS, quad: false, winged: true };
      } else if (kind === "stalker") {
        // Four-legged wolf (slice 25): legs by quarter, muzzle and ears the head, the tail behind.
        const kit = buildRig(model, QUAD_PARTS, (x, y, z) => {
          if (z < 4) return y < 8 ? (x < 4 ? 1 : 2) : x < 4 ? 3 : 4;
          if ((y <= 3 && z >= 5) || z >= 9) return 5;
          if (y >= 13) return 6;
          return 0;
        }, sc, true, false, glow);
        r = { kit, slots: HERO_SLOTS, quad: true, winged: false };
      } else if (kind === "crawler") {
        // Splayed legs by quarter, the head forward, the stinger tail behind.
        const kit = buildRig(model, QUAD_PARTS, (x, y, z) => {
          if (z < 3 && Math.abs(x - 6) >= 4) return y < 7 ? (x < 6 ? 1 : 2) : x < 6 ? 3 : 4;
          if (y <= 2) return 5;
          if (y >= 12) return 6;
          return 0;
        }, sc, true, false, glow);
        r = { kit, slots: HERO_SLOTS, quad: true, winged: false };
      } else {
        // Per kind: centre column, leg height, head height, arm column (|dx|), voxel models in models.ts.
        const [c, legZ, headZ, armDx] = kind === "titan" ? [7, 4, 14, 4] : kind === "brute" ? [6, 3, 11, 4]
          : kind === "spitter" ? [5, 2, 8, 0] : kind === "shaman" ? [4, 3, 10, 3] : [4, 2, 7, 3];
        const kit = buildRig(model, HERO_PARTS, (x, _y, z) => {
          if (armDx && Math.abs(x - c) >= armDx && (kind !== "imp" || (z >= 3 && z <= 6))) return x < c ? 4 : 5;
          if (z < legZ) return x < c ? 1 : 2;
          if (z >= headZ) return 3;
          return 0;
        }, sc, true, false, glow);
        r = { kit, slots: HERO_SLOTS, quad: false, winged: false };
      }
      this.foeRigs.set(key, r);
    }
    return r;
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

  getNpcRig(role: NpcRole, accent: string): RigKit {
    const key = `${role}:${accent}`;
    let kit = this.npcRigs.get(key);
    if (!kit) {
      // Prop held at (x=8, y=3, z=4..12) rides with armR; boots z<4, cloak arms at x<=2 or x>=8.
      kit = buildRig(npcModel(role, accent), HUMANOID_PARTS, (x, _y, z) => {
        if (x >= 8 && z >= 4 && z <= 12) return 5;
        if (z < 4) return x < 5 ? 1 : 2;
        if (z >= 10) return 3;
        if (x <= 2) return 4;
        return 0;
      }, 1.35);
      this.npcRigs.set(key, kit);
    }
    return kit;
  }
}
