import { describe, expect, it } from "vitest";
import { buildRig, heldTransforms, meshShellIssues, partTransforms, RigSpecError, resolveParents, type RigKit, type Xf } from "../pixel/rig";
import type { Tri3D } from "../pixel/raster3d";
import { CharacterRigs } from "./character-rigs";
import { ARMOR_IDS, WEAPON_IDS } from "./equipment";
import { FOES } from "./foes";
import { HERO_SPECS, heroModel, type FoeKind, type HeroClass, type NpcRole } from "./models";

const rigs = new CharacterRigs();

describe("every rig part is a closed, outward-facing mesh", () => {
  it("foes, heroes, keepers, the penguin and cave bosses", async () => {
    const found: string[] = [];
    for (const kind of Object.keys(FOES) as FoeKind[]) for (const cave of [false, true]) found.push(...meshShellIssues(`${kind}${cave ? " (cave)" : ""}`, rigs.foeRig(kind, cave).kit));
    for (const cls of Object.keys(HERO_SPECS) as HeroClass[]) found.push(...meshShellIssues(cls, rigs.heroRig(cls, "clothes", "standard")));
    for (const role of ["smith", "wayfarer", "keeper", "mystic", "peddler"] as NpcRole[]) found.push(...meshShellIssues(role, rigs.getNpcRig(role, "#ffb347")));
    found.push(...meshShellIssues("penguin", rigs.getPenguinRig()));
    const { buildCaveBossRig } = await import("./cave-boss-models");
    const { caveBossFor } = await import("./cave-boss");
    for (let i = 0; i < 15; i++) found.push(...meshShellIssues(`boss ${i}`, buildCaveBossRig(caveBossFor(i))));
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
    for (const cls of Object.keys(HERO_SPECS) as HeroClass[]) {
      for (const armor of ARMOR_IDS) {
        for (const weapon of WEAPON_IDS) {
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

describe("held weapons", () => {
  it("share no face with the hand that holds them (no z-fighting)", () => {
    // Each axis-aligned face, placed: the axis it faces along, which way, its plane, and its extent on the other two axes.
    type Face = { axis: number; dir: number; at: number; lo: number[]; hi: number[] };
    const faces = (tris: Tri3D[], x: Xf): Face[] => {
      const out: Face[] = [];
      const p = (a: number, b: number, c: number) => [0, 1, 2].map((i) => x.r[i * 3] * a + x.r[i * 3 + 1] * b + x.r[i * 3 + 2] * c + x.t[i]);
      for (const t of tris) {
        const v = [p(t.ax, t.ay, t.az), p(t.bx, t.by, t.bz), p(t.cx, t.cy, t.cz)];
        const u = [0, 1, 2].map((i) => v[1][i] - v[0][i]), w = [0, 1, 2].map((i) => v[2][i] - v[0][i]);
        const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        const len = Math.hypot(n[0], n[1], n[2]);
        const axis = n.findIndex((c) => Math.abs(c) > len * 0.999);
        if (axis < 0) continue;
        const others = [0, 1, 2].filter((i) => i !== axis);
        out.push({ axis, dir: Math.sign(n[axis]), at: v[0][axis],
          lo: others.map((i) => Math.min(v[0][i], v[1][i], v[2][i])), hi: others.map((i) => Math.max(v[0][i], v[1][i], v[2][i])) });
      }
      return out;
    };
    const fights = (a: Face, b: Face) => a.axis === b.axis && a.dir === b.dir && Math.abs(a.at - b.at) < 0.01
      && [0, 1].every((i) => Math.min(a.hi[i], b.hi[i]) - Math.max(a.lo[i], b.lo[i]) > 0.01);
    for (const cls of Object.keys(HERO_SPECS) as HeroClass[]) for (const weapon of WEAPON_IDS) {
      const kit = rigs.heroRig(cls, "clothes", weapon);
      // Zero pose keeps foreArmR axis-aligned so every hand face is checked (foreArmR and its held weapon move rigidly together).
      const pose = { lift: 0, parts: kit.parts.map(() => ({ pitch: 0, roll: 0, yaw: 0 })) };
      const xf = partTransforms(kit, pose);
      const handTris = kit.parts[kit.slot.foreArmR!].mesh.tris;
      const hand = faces(handTris, xf[kit.slot.foreArmR!]);
      expect(hand.length, `${cls}/${weapon} hand faces`).toBe(handTris.length);
      const held = heldTransforms(kit, xf, kit.held!)[0];
      const clash = faces(held.mesh.tris, held.xf).filter((f) => hand.some((h) => fights(f, h)));
      expect(clash.length, `${cls}/${weapon}`).toBe(0);
    }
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
  it("keeps both edges of the Mystic's brim on the head joint", () => {
    const kit = rigs.heroRig("magic", "clothes", "standard");
    const head = kit.parts[kit.slot.head!].mesh.tris;
    const xs = head.flatMap(t => [t.ax, t.bx, t.cx]);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(7 * 1.35);
  });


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
    expect(weapon[0]).toBeCloseTo(3 * 1.35 + 0.7 + 0.5 * 1.35, 5); // grip + arm clearance + half a voxel off the sleeve
  });
});

describe("cave bosses", () => {
  it("bend at the knee and elbow where their limbs are long enough", async () => {
    const { buildCaveBossRig } = await import("./cave-boss-models");
    const { caveBossFor } = await import("./cave-boss");
    // Every two-legged boss bends at all four, but the Hexer's staff arm stays whole (the staff is one piece);
    // the four-legged Reavers keep their own legs.
    for (let i = 0; i < 15; i++) {
      const boss = caveBossFor(i);
      const kit = buildCaveBossRig(boss);
      for (const name of ["shinL", "shinR", "foreArmL", "foreArmR"] as const) {
        const j = kit.slot[name];
        if (boss.move === "ring") expect(j, `${boss.name} ${name}`).toBeUndefined();
        else if (boss.move === "mark" && name === "foreArmR") expect(kit.parts[j!].mesh.tris.length, `${boss.name} staff arm`).toBe(0);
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

it("keeps all seven household outfits connected to their rigs", async () => {
  const { HOUSEHOLDS } = await import("./systems/residents");
  const rigs = new CharacterRigs();
  for (const [i, person] of HOUSEHOLDS.entries()) {
    const kit = rigs.getNpcRig(person.role, person.accent, i);
    expect(kit.issues, person.name).toEqual([]);
  }
});

it("shines what is metal and leaves cloth and hide matte", () => {
  const shiny = (kit: RigKit) => kit.parts.flatMap(p => p.mesh.tris).filter(t => t.finish).length;
  const blade = (kit: RigKit) => kit.held![0].mesh.tris.filter(t => t.finish).length;
  expect(shiny(rigs.heroRig("melee", "hearthplate", "standard"))).toBeGreaterThan(20);
  expect(shiny(rigs.heroRig("melee", "clothes", "standard"))).toBe(0);
  expect(blade(rigs.heroRig("melee", "clothes", "standard"))).toBeGreaterThan(0);
  // The husk's plate, in its own colours, the cave's and a realm's.
  for (const kit of [rigs.foeRig("husk"), rigs.foeRig("husk", true), rigs.foeRig("husk", false, false, "forge")]) expect(shiny(kit.kit)).toBeGreaterThan(20);
  expect(shiny(rigs.foeRig("stalker").kit)).toBe(0);
});
