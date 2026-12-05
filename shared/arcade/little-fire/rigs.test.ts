import { describe, expect, it } from "vitest";
import { buildRig, RigSpecError, resolveParents, type RigKit } from "../pixel/rig";
import { CharacterRigs } from "./character-rigs";
import { ARMOR, WEAPONS, type ArmorId, type WeaponId } from "./equipment";
import { FOES } from "./foes";
import { heroModel, type FoeKind, type HeroClass, type NpcRole } from "./models";

const rigs = new CharacterRigs();

/**
 * Problems with a kit's part meshes as closed, outward-facing shells. A closed
 * surface's face normals sum to zero (an open side leaves its missing faces'
 * normal behind), and outward winding encloses positive volume.
 */
function shellIssues(label: string, kit: RigKit): string[] {
  const out: string[] = [];
  kit.parts.forEach((part, i) => {
    let nx = 0, ny = 0, nz = 0, vol = 0, area = 0;
    for (const t of part.mesh.tris) {
      const ux = t.bx - t.ax, uy = t.by - t.ay, uz = t.bz - t.az;
      const vx = t.cx - t.ax, vy = t.cy - t.ay, vz = t.cz - t.az;
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      nx += cx; ny += cy; nz += cz;
      area += Math.hypot(cx, cy, cz);
      vol += t.ax * (t.by * t.cz - t.bz * t.cy) - t.ay * (t.bx * t.cz - t.bz * t.cx) + t.az * (t.bx * t.cy - t.by * t.cx);
    }
    if (!part.mesh.tris.length) return;
    if (Math.hypot(nx, ny, nz) > area * 1e-6 + 1e-6) out.push(`${label} part ${i} (${part.name}) is open: [${nx.toFixed(1)}, ${ny.toFixed(1)}, ${nz.toFixed(1)}]`);
    if (vol <= 0) out.push(`${label} part ${i} (${part.name}) winds inward`);
  });
  return out;
}

describe("every rig part is a closed, outward-facing mesh", () => {
  it("foes, heroes, keepers, the penguin and cave bosses", async () => {
    const found: string[] = [];
    for (const kind of Object.keys(FOES) as FoeKind[]) for (const cave of [false, true]) found.push(...shellIssues(`${kind}${cave ? " (cave)" : ""}`, rigs.foeRig(kind, cave).kit));
    for (const cls of ["range", "magic", "melee"] as HeroClass[]) found.push(...shellIssues(cls, rigs.heroRig(cls, "clothes", "standard")));
    for (const role of ["smith", "wayfarer", "keeper", "mystic", "peddler"] as NpcRole[]) found.push(...shellIssues(role, rigs.getNpcRig(role, "#ffb347")));
    found.push(...shellIssues("penguin", rigs.getPenguinRig()));
    const { buildCaveBossRig } = await import("./cave-boss-models");
    const { caveBossFor } = await import("./cave-boss");
    for (let i = 0; i < 15; i++) found.push(...shellIssues(`boss ${i}`, buildCaveBossRig(caveBossFor(i))));
    expect(found).toEqual([]);
  });
});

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

  it("every cave boss", async () => {
    const { buildCaveBossRig } = await import("./cave-boss-models");
    const { caveBossFor } = await import("./cave-boss");
    const found: string[] = [];
    for (let i = 0; i < 15; i++) for (const issue of buildCaveBossRig(caveBossFor(i)).issues) found.push(`boss ${i}: ${issue}`);
    expect(found).toEqual([]);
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
    const model = heroModel("melee");
    const specs = [
      { name: "torso" as const, parent: null, pivot: "bottom" as const },
      { name: "armL" as const, parent: "torso" as const, pivot: "top" as const },
    ];
    expect(buildRig(model, specs, () => 0, 1).issues).toEqual(['joint "armL" got no voxels']);
    expect(buildRig(model, [specs[0], { ...specs[1], optional: true }], () => 0, 1).issues).toEqual([]);
  });
});

describe("sockets", () => {
  it("holds the hero's weapon at the right hand, apart from the body", async () => {
    const { Debris, partTransforms, heldTransforms } = await import("../pixel/rig");
    const kit = rigs.heroRig("melee", "clothes", "standard");
    expect(kit.sockets?.handR.joint).toBe(kit.slot.foreArmR);
    expect(kit.held?.[0].mesh.tris.length).toBeGreaterThan(0);
    // The body is shared across weapons; only the held mesh differs.
    expect(rigs.heroRig("melee", "clothes", "forge").parts).toBe(kit.parts);
    expect(rigs.heroRig("melee", "clothes", "forge").held?.[0].mesh).not.toBe(kit.held?.[0].mesh);
    // The weapon follows the forearm: raise the arm and the weapon rises.
    const pose = { lift: 0, parts: kit.parts.map(() => ({ pitch: 0, roll: 0, yaw: 0 })) };
    const rest = heldTransforms(kit, partTransforms(kit, pose), kit.held!)[0].xf.t[2];
    pose.parts[kit.slot.armR!].pitch = -2;
    expect(heldTransforms(kit, partTransforms(kit, pose), kit.held!)[0].xf.t[2]).toBeGreaterThan(rest);
    // On death it breaks away as its own piece.
    const xf = [...partTransforms(kit, pose), ...heldTransforms(kit, partTransforms(kit, pose), kit.held!).map(h => h.xf)];
    const debris = new Debris(64, () => 0.5);
    debris.shatter(kit, xf, 0, 0, 0, 0, 0, 1);
    expect(debris.count).toBe(kit.parts.filter(p => p.mesh.tris.length).length + 1);
  });

  it("rejects a socket on a joint the rig lacks", async () => {
    const { withSockets, RigSpecError: E } = await import("../pixel/rig");
    expect(() => withSockets(rigs.foeRig("spitter").kit, { hand: { joint: "foreArmR", at: "pivot" } })).toThrow(E);
  });
});

describe("hero arms", () => {
  it("stand clear of the torso on a shoulder, with the forearm and weapon moving out with them", async () => {
    const { partTransforms, heldTransforms } = await import("../pixel/rig");
    const kit = rigs.heroRig("melee", "clothes", "standard");
    const pose = { lift: 0, parts: kit.parts.map(() => ({ pitch: 0, roll: 0, yaw: 0 })) };
    const xf = partTransforms(kit, pose);
    const ti = kit.slot.torso!;
    // The torso at arm height only (its hem runs under the arms).
    const armBottom = (i: number) => Math.min(...kit.parts[i].mesh.tris.flatMap(t => [t.az, t.bz, t.cz])) + xf[i].t[2];
    const torsoX = (side: 1 | -1) => {
      const zMin = armBottom(kit.slot.armR!) + 0.01;
      return Math.max(...kit.parts[ti].mesh.tris.filter(t => (t.az + t.bz + t.cz) / 3 + xf[ti].t[2] > zMin).flatMap(t => [t.ax, t.bx, t.cx]).map(x => (x + xf[ti].t[0]) * side));
    };
    const armX = (name: "armL" | "armR", side: 1 | -1) => {
      const i = kit.slot[name]!;
      // The sleeve: leave out the shoulder block (the last cube, 12 tris), which reaches back to the torso on purpose.
      return Math.min(...kit.parts[i].mesh.tris.slice(0, -12).flatMap(t => [t.ax, t.bx, t.cx]).map(x => (x + xf[i].t[0]) * side));
    };
    expect(armX("armR", 1)).toBeGreaterThan(torsoX(1) + 0.5);
    expect(armX("armL", -1)).toBeGreaterThan(torsoX(-1) + 0.5);
    // The shoulder reaches past the sleeve's inner face toward the torso.
    const reach = (i: number, side: 1 | -1) => Math.min(...kit.parts[i].mesh.tris.slice(-12).flatMap(t => [t.ax, t.bx, t.cx]).map(x => (x + xf[i].t[0]) * side));
    expect(reach(kit.slot.armR!, 1)).toBeLessThan(armX("armR", 1));
    const weapon = heldTransforms(kit, xf, kit.held!)[0].xf.t;
    expect(weapon[0]).toBeCloseTo(3 * 1.35 + 0.7, 5);
  });
});

describe("cave bosses", () => {
  it("bend at the knee and elbow where their limbs are long enough", async () => {
    const { buildCaveBossRig } = await import("./cave-boss-models");
    const { caveBossFor } = await import("./cave-boss");
    // Every two-legged boss bends at all four; the four-legged Reavers keep their own legs.
    for (let i = 0; i < 15; i++) {
      const boss = caveBossFor(i);
      const kit = buildCaveBossRig(boss);
      for (const name of ["shinL", "shinR", "foreArmL", "foreArmR"] as const) {
        const j = kit.slot[name];
        if (boss.move === "ring") expect(j, `${boss.name} ${name}`).toBeUndefined();
        else expect(kit.parts[j!].mesh.tris.length, `${boss.name} ${name}`).toBeGreaterThan(0);
      }
    }
  });
});

describe("pose fades", () => {
  it("ease into a state, snap into one with blend 0, and ease out", async () => {
    const { fadePose, STATE_BLEND } = await import("../pixel/pose-fade");
    const who = {};
    const pose = (lift: number) => ({ lift, parts: [{ pitch: lift, roll: 0, yaw: 0 }] });
    expect(fadePose(who, null, pose(0), 0).lift).toBe(0);
    const easing = fadePose(who, "dazed", pose(10), 1);
    expect(easing.lift).toBe(0);
    expect(fadePose(who, "dazed", pose(10), 1 + STATE_BLEND / 2).lift).toBeGreaterThan(0);
    expect(fadePose(who, "dazed", pose(10), 1 + STATE_BLEND).lift).toBe(10);
    expect(fadePose(who, "attack", pose(-4), 20, 0).lift).toBe(-4);
    expect(fadePose(who, null, pose(0), 30).lift).toBe(-4);
    expect(fadePose(who, null, pose(0), 30 + STATE_BLEND).lift).toBe(0);
  });
});
