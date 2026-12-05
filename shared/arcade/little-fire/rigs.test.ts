import { describe, expect, it } from "vitest";
import { buildRig, RigSpecError, resolveParents } from "../pixel/rig";
import { CharacterRigs } from "./character-rigs";
import { ARMOR, WEAPONS, type ArmorId, type WeaponId } from "./equipment";
import { FOES } from "./foes";
import { heroModel, type FoeKind, type HeroClass, type NpcRole } from "./models";

const rigs = new CharacterRigs();

describe("every shipped rig builds clean", () => {
  it("foes, above ground and below", () => {
    const found: string[] = [];
    for (const kind of Object.keys(FOES) as FoeKind[]) {
      for (const cave of [false, true]) for (const issue of rigs.foeRig(kind, cave).kit.issues) found.push(`${kind}${cave ? " (cave)" : ""}: ${issue}`);
    }
    expect(found).toEqual([]);
  });

  it("the hero in every class, armour and weapon", () => {
    for (const cls of ["range", "magic", "melee"] as HeroClass[]) {
      for (const armor of Object.keys(ARMOR) as ArmorId[]) {
        for (const weapon of Object.keys(WEAPONS) as WeaponId[]) {
          expect(rigs.heroRig(cls, armor, weapon).issues, `${cls}/${armor}/${weapon}`).toEqual([]);
        }
      }
    }
  });

  it("the camp keepers and the penguin", () => {
    for (const role of ["smith", "wayfarer", "keeper", "mystic", "peddler"] as NpcRole[]) {
      expect(rigs.getNpcRig(role, "#ffb347").issues, role).toEqual([]);
    }
    expect(rigs.getPenguinRig().issues).toEqual([]);
  });

  it("a foe's slots come from its own joints", () => {
    const bat = rigs.foeRig("bat");
    for (const [name, i] of Object.entries(bat.slots)) expect(bat.kit.parts[i!].name).toBe(name);
  });
});

describe("rig spec checks", () => {
  it("resolves parents by name and rejects bad order and duplicates", () => {
    expect(resolveParents([
      { name: "torso", parent: null, pivot: "bottom" },
      { name: "armL", parent: "torso", pivot: "top" },
      { name: "foreArmL", parent: "armL", pivot: "top" },
    ])).toEqual([-1, 0, 1]);
    expect(() => resolveParents([{ name: "armL", parent: "torso", pivot: "top" }])).toThrow(RigSpecError);
    expect(() => resolveParents([
      { name: "torso", parent: null, pivot: "bottom" },
      { name: "torso", parent: null, pivot: "bottom" },
    ])).toThrow(RigSpecError);
    expect(() => resolveParents([{ name: "torso", parent: 0, pivot: "bottom" }])).toThrow(RigSpecError);
  });

  it("reports an empty part unless it is optional", () => {
    const model = heroModel("melee", 0);
    const specs = [
      { name: "torso" as const, parent: null, pivot: "bottom" as const },
      { name: "armL" as const, parent: "torso" as const, pivot: "top" as const },
    ];
    expect(buildRig(model, specs, () => 0, 1).issues).toEqual(['joint "armL" got no voxels']);
    expect(buildRig(model, [specs[0], { ...specs[1], optional: true }], () => 0, 1).issues).toEqual([]);
  });
});
