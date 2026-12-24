import { describe, expect, it } from "vitest";
import { NO_HUD } from "../pixel/hud";
import { DREAM } from "./bifrost";
import { caveTileKey } from "./cave";
import type { HuskBrain } from "./foes";
import { equipFor } from "./loadout";
import { playRealm } from "./realm-playthrough";
import { LittleFireSim } from "./sim";
import { buildRealm } from "./systems/realm-rooms";
import { ROOM_REALMS } from "./systems/realms";
import { BLAST_REACH, FLARE_LIMIT, type Muspelheim, SLAB_PERIOD, TIDE_PERIOD, VENT_MIN, VENT_SPARK_COST } from "./systems/realms/muspelheim";
import { CHANNEL_TICKS, FORGES, type Svartalfheim, VAULT_COST } from "./systems/realms/svartalfheim";

type RoomRealmId = keyof typeof ROOM_REALMS;
const IDS = Object.keys(ROOM_REALMS) as RoomRealmId[];
const OPENING_DAY: Record<RoomRealmId, number> = { svartalfheim: 7, muspelheim: 10 };

function newSim() {
  const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch" });
  sim.standaloneSeed = 17;
  return sim;
}

/** Just inside a realm, with a full lantern. */
function entered(id: RoomRealmId, day = 13) {
  const sim = newSim();
  sim.startGame("melee");
  sim.day = day;
  equipFor(sim, day, "par");
  sim.fire.fuel = 90;
  Object.assign(sim.hero, sim.realmSystem.root!);
  expect(sim.climbWorldTree()).toBe(true);
  Object.assign(sim.hero, { x: DREAM.x - 20, y: DREAM.y, z: 0 });
  for (let i = 0; i < 3; i++) sim.realmSystem.interact();
  const enter = {
    svartalfheim: () => sim.realmSystem.enterSvartalfheim(),
    muspelheim: () => sim.realmSystem.enterMuspelheim(),
  }[id];
  expect(enter()).toBe(true);
  return sim;
}

/** Stand the hero in room `i`, with every room before it won. */
function skipTo(sim: LittleFireSim, i: number) {
  const rooms = sim.realm!.rooms!;
  for (let room = 0; room < i; room++) {
    rooms.won[room] = true;
    rooms.reached = room;
  }
  const gate = rooms.gateOf(i - 1)!;
  Object.assign(sim.hero, { x: gate.x, y: rooms.rooms[i].y0 + 20 });
  sim.hero.z = sim.surfaceZ(sim.hero.x, sim.hero.y);
  sim.step();
  expect(rooms.reached).toBe(i);
}

/** Stand the hero before the keeper with everything won. */
function finish(sim: LittleFireSim) {
  const rooms = sim.realm!.rooms!;
  rooms.reached = rooms.rooms.length - 1;
  rooms.won.fill(true);
  sim.enemies.length = 0;
  Object.assign(sim.hero, rooms.at("K")[0]);
  sim.step();
  expect(sim.realm).toBeNull();
}

function killAll(sim: LittleFireSim) {
  for (const e of sim.enemies) e.hp = 0;
}

describe.each(IDS)("the rooms of %s", id => {
  const built = buildRealm(ROOM_REALMS[id]);

  it("join up from the way in to the keeper, every mark within reach", () => {
    const { stage, marks, tall, low } = built;
    const start = marks.get("@")![0];
    const seen = new Set<number>([caveTileKey(start.x, start.y)]);
    const queue = [start];
    // Bridges are down once lowered: only true pools stay shut.
    const pits = new Set([...low, ...(marks.get("~") ?? []).map(at => caveTileKey(at.x, at.y))]);
    for (let at = queue.pop(); at; at = queue.pop()) {
      const here = stage.world.floor.get(caveTileKey(at.x, at.y))!;
      for (const [dx, dy] of [[12, 0], [-12, 0], [0, 12], [0, -12]]) {
        const key = caveTileKey(at.x + dx, at.y + dy), cell = stage.world.floor.get(key);
        if (!cell || seen.has(key) || pits.has(key) || tall.has(key) || stage.blocked.has(key)) continue;
        const bridge = (marks.get("=") ?? []).some(b => caveTileKey(b.x, b.y) === key || caveTileKey(b.x, b.y) === caveTileKey(at!.x, at!.y));
        if (!bridge && Math.abs(cell.z - here.z) > 6) continue;
        seen.add(key);
        queue.push({ x: at.x + dx, y: at.y + dy, z: cell.z });
      }
    }
    const reach = (at: { x: number; y: number }, wide: number) => [[0, 0], [wide, 0], [-wide, 0], [0, wide], [0, -wide], [0, -24]]
      .some(([dx, dy]) => seen.has(caveTileKey(at.x + dx, at.y + dy)));
    for (const [char, spots] of marks) {
      if ("~".includes(char)) continue;
      const wide = 12 * Math.max(1, ...(ROOM_REALMS[id].props?.[char]?.foot ?? []));
      for (const at of spots) expect(reach(at, wide), `${char} at ${at.x},${at.y} in ${built.rooms[built.roomAt(at.y)].name}`).toBe(true);
    }
    expect(marks.get("K")).toHaveLength(1);
    expect(marks.get("R")!.length).toBeGreaterThan(0);
  });

  it("hold at least fifteen foes of three kinds, and no two rooms alike", () => {
    const plan = ROOM_REALMS[id];
    const foes = Object.entries(plan.foes).flatMap(([char, spec]) => (built.marks.get(char) ?? []).map(() => spec));
    expect(foes.length).toBeGreaterThanOrEqual(15);
    expect(new Set(foes.map(f => f.kind + (f.breed ?? ""))).size).toBeGreaterThanOrEqual(3);
    expect(new Set(plan.rooms.map(room => room.rows.join("|"))).size).toBe(plan.rooms.length);
  });

  it("stay near the origin, where tile keys hold", () => {
    for (const cell of built.stage.world.floor.values()) {
      expect(Math.abs(cell.x)).toBeLessThan(2000);
      expect(cell.y).toBeLessThan(4000);
    }
  });

  it.each(["melee", "range", "magic", "keeper"] as const)("can be won by a %s, who loses blood and ember on the way", cls => {
    const sim = newSim();
    let ticks = 0, lost = 0, hp = 0;
    for (const _at of playRealm(sim, id, cls)) {
      sim.step();
      if (!sim.realm?.rooms) continue;
      ticks++;
      lost += Math.max(0, hp - sim.hero.hp);
      hp = sim.hero.hp;
    }
    expect(sim.realmSystem.lastTrip).toMatchObject({ destination: id, outcome: "heimdall" });
    expect(ticks).toBeGreaterThan(60 * 25);
    expect(lost).toBeGreaterThan(20);
    expect(sim.state).toBe("play");
  });

  it("can be won on the day it opens", () => {
    const sim = newSim();
    for (const _at of playRealm(sim, id, "melee", -1, OPENING_DAY[id])) sim.step();
    expect(sim.realmSystem.lastTrip).toMatchObject({ destination: id, outcome: "heimdall" });
  });

  it("are lost by a hero who only stands there, who wakes at a lit hearth", () => {
    const sim = entered(id);
    for (let i = 0; i < 60 * 200 && sim.realm; i++) sim.step();
    expect(sim.realm).toBeNull();
    expect(sim.state).toBe("play");
    expect(sim.fire.fuel).toBeGreaterThan(0);
    expect(sim.hero.hp).toBeGreaterThan(0);
  });

  it("let the hero turn back at the root with what the lantern holds, and no gift", () => {
    const sim = entered(id), rooms = sim.realm!.rooms!;
    sim.step();
    killAll(sim);
    rooms.won[0] = true;
    Object.assign(sim.hero, rooms.at("R")[0]);
    sim.step();
    killAll(sim);
    sim.step();
    expect(sim.realmSystem.prompt?.label).toMatch(/GO HOME/);
    const before = sim.fire.fuel, ember = sim.realm!.ember;
    expect(sim.realmSystem.interact()).toBe(true);
    sim.step();
    expect(sim.realm).toBeNull();
    expect(sim.stage).toBeNull();
    expect(sim.fire.fuel).toBeGreaterThan(before + ember * 0.5);
    expect(sim.realmSystem.lastTrip?.outcome).toBe("back");
  });

  it("keep the way on shut until the room is won", () => {
    const sim = entered(id), rooms = sim.realm!.rooms!, gate = rooms.gateOf(0)!;
    sim.step();
    expect(sim.enemies.length).toBeGreaterThan(0);
    expect(sim.canWalkTo(gate.x, gate.y, false)).toBe(false);
  });
});

describe("Svartalfheim's forges", () => {
  const svart = (sim: LittleFireSim) => sim.realm!.rooms as Svartalfheim;

  it("cost ember, heat the grates, mend the hero and open the gate once the room is quiet", () => {
    const sim = entered("svartalfheim"), realm = svart(sim), [forge] = realm.at("F");
    sim.step();
    Object.assign(sim.hero, { x: forge.x, y: forge.y - 17, hp: 40 });
    expect(realm.onHotGrate(realm.at("H").at(-1)!.x, realm.at("H").at(-1)!.y)).toBe(false);
    const ember = sim.realm!.ember;
    expect(sim.realmSystem.interact()).toBe(true);
    expect(sim.realm!.ember).toBeCloseTo(ember - FORGES[0].cost, 1);
    expect(sim.hero.hp).toBeGreaterThan(40);
    expect(realm.onHotGrate(realm.at("H").at(-1)!.x, realm.at("H").at(-1)!.y)).toBe(true);
    sim.step();
    expect(realm.gateOf(0)!.open).toBe(false);
    for (let i = 0; i < 90; i++) { killAll(sim); sim.step(); }
    expect(realm.won[0]).toBe(true);
    expect(realm.gateOf(0)!.lift).toBe(1);
    expect(sim.canWalkTo(realm.gateOf(0)!.x, realm.gateOf(0)!.y, false)).toBe(true);
  });

  it("soften a husk's plate over a hot grate", () => {
    const sim = entered("svartalfheim"), realm = svart(sim), grate = realm.at("H").at(-1)!;
    const husk = realm.spawn("h", grate, 0);
    sim.damageEnemy(husk, 100, 0, 0);
    const cold = husk.maxHp - husk.hp;
    husk.hp = husk.maxHp;
    realm.lit.add("F");
    sim.step();
    expect((husk.brain as HuskBrain).soft).toBeGreaterThan(0);
    const before = husk.hp;
    sim.damageEnemy(husk, 100, 0, 0);
    expect(before - husk.hp).toBeGreaterThan(cold * 3);
  });

  it("let one twin forge open the last gate, and never both", () => {
    const sim = entered("svartalfheim"), realm = svart(sim);
    skipTo(sim, 3);
    const [rune] = realm.at("N"), [gate] = realm.at("M");
    Object.assign(sim.hero, { x: rune.x, y: rune.y - 17 });
    const foes = sim.enemies.length;
    expect(sim.realmSystem.interact()).toBe(true);
    expect(realm.lit.has("N")).toBe(true);
    expect(sim.enemies.length).toBe(foes + 2);
    Object.assign(sim.hero, { x: gate.x, y: gate.y - 17 });
    expect(sim.realmSystem.interact()).toBe(false);
  });

  it("bring the bridge down over the slag, and not before", () => {
    const sim = entered("svartalfheim"), realm = svart(sim);
    skipTo(sim, 2);
    const [plank] = realm.at("="), [winch] = realm.at("W");
    expect(sim.canWalkTo(plank.x, plank.y, false)).toBe(false);
    Object.assign(sim.hero, { x: winch.x, y: winch.y - 17, z: 0 });
    expect(sim.realmSystem.interact()).toBe(true);
    for (let i = 0; i < 60; i++) { killAll(sim); sim.step(); }
    expect(sim.canWalkTo(plank.x, plank.y, false)).toBe(true);
    expect(sim.surfaceZ(plank.x, plank.y)).toBe(0);
  });

  it("sell the vault's gear once a day, for ember", () => {
    const sim = entered("svartalfheim"), realm = svart(sim);
    skipTo(sim, 2);
    const door = realm.gateOf(2, "+")!, [chest] = realm.at("C");
    Object.assign(sim.hero, { x: door.x + 14, y: door.y });
    const ember = sim.realm!.ember;
    expect(sim.realmSystem.interact()).toBe(true);
    expect(sim.realm!.ember).toBeCloseTo(ember - VAULT_COST, 1);
    for (let i = 0; i < 60; i++) { killAll(sim); sim.step(); }
    Object.assign(sim.hero, { x: chest.x + 12, y: chest.y });
    sim.step();
    expect(sim.caveGearOpen).toBe(true);
    sim.chooseCaveReward(0);
    sim.step();
    expect(sim.caveGearOpen).toBe(false);
    expect(sim.realm?.rooms).toBe(realm);
  });

  it("make the Unfinished shrug off blows until it stands over a running channel", () => {
    const sim = entered("svartalfheim"), realm = svart(sim);
    skipTo(sim, 4);
    const boss = realm.boss!, [valve] = realm.at("U");
    sim.step();
    expect(boss.guard).toBeLessThan(0.5);
    realm.channels[0] = CHANNEL_TICKS;
    Object.assign(boss, { x: valve.x, y: valve.y });
    sim.step();
    expect(realm.bossSoft).toBe(true);
    expect(boss.guard).toBeGreaterThan(1);
  });
});

describe("Muspelheim's heat", () => {
  const musp = (sim: LittleFireSim) => sim.realm!.rooms as Muspelheim;

  it("rises on its own, faster by a vent, and vents only at the full price", () => {
    const sim = entered("muspelheim"), realm = musp(sim), r = sim.realm!;
    r.ember = 9;
    expect(sim.realmSystem.interact()).toBe(false);
    r.ember = VENT_MIN;
    expect(sim.realmSystem.interact()).toBe(true);
    expect(r.ember).toBe(VENT_MIN - VENT_SPARK_COST);
    const away = realm.drain;
    expect(away).toBeLessThan(0);
    Object.assign(sim.hero, realm.at("V")[0]);
    expect(realm.drain).toBeLessThan(away * 4);
  });

  it("bursts a lantern left full, and Ratatoskr hears of it", () => {
    const sim = entered("muspelheim");
    sim.realm!.ember = 30;
    for (let i = 0; i < FLARE_LIMIT + 3; i++) sim.realmSystem.step();
    expect(sim.storyCard?.title).toBe("THE LANTERN BURST");
    expect(sim.realmSystem.lastTrip).toMatchObject({ cause: "flare", gained: 0 });
    const back = newSim();
    back.startGame("melee");
    back.realmSystem.load(sim.realmSystem.save());
    back.day = sim.day + 1;
    expect(back.realmSystem.dawnGossip()).toContain("MUSPELHEIM");
  });

  it("is a weapon when vented", () => {
    const sim = entered("muspelheim"), realm = musp(sim);
    sim.step();
    const foe = realm.spawn("i", { x: sim.hero.x + 30, y: sim.hero.y, z: 0 }, 0);
    const far = realm.spawn("i", { x: sim.hero.x, y: sim.hero.y + BLAST_REACH + 30, z: 0 }, 0);
    sim.realmSystem.interact();
    expect(foe.hp).toBeLessThan(foe.maxHp);
    expect(far.hp).toBe(far.maxHp);
  });

  it("brings lava over the low ground on a beat, leaving one half of the slabs dry", () => {
    const sim = entered("muspelheim"), realm = musp(sim), r = sim.realm!;
    const crust = realm.at("w")[0], west = realm.at("S")[0], east = realm.at("S").find(at => at.x > 0)!;
    let wet = 0;
    for (r.t = 0; r.t < TIDE_PERIOD; r.t++) if (realm.tideIn("w", crust) === 0) wet++;
    expect(wet / TIDE_PERIOD).toBeGreaterThan(0.2);
    expect(wet / TIDE_PERIOD).toBeLessThan(0.5);
    for (r.t = 0; r.t < SLAB_PERIOD; r.t++) expect(realm.tideIn("S", west) + realm.tideIn("S", east)).toBeGreaterThan(0);
    r.t = TIDE_PERIOD - 60;
    Object.assign(sim.hero, crust);
    const hp = sim.hero.hp;
    for (let i = 0; i < 30; i++) { realm.step(); r.t++; }
    expect(sim.hero.hp).toBeLessThan(hp);
  });

  it("sets off a cinder brute that falls close by, unless the hero steps away", () => {
    for (const [away, hurt] of [[0, true], [60, false]] as const) {
      const sim = entered("muspelheim"), realm = musp(sim);
      sim.step();
      sim.enemies.length = 0;
      const brute = realm.spawn("h", { x: sim.hero.x, y: sim.hero.y + 6 + away, z: 0 }, 0), hp = sim.hero.hp;
      brute.hp = 0;
      for (let i = 0; i < 60; i++) { realm.step(); sim.realm!.t++; }
      expect(sim.hero.hp < hp).toBe(hurt);
    }
  });

  it("has Surtr stick his blade three times, and yield when it is cooled", () => {
    const sim = entered("muspelheim"), realm = musp(sim), su = realm.surtr;
    skipTo(sim, 4);
    killAll(sim);
    for (let i = 0; i < 60 * 60 && su.phase !== "done"; i++) {
      killAll(sim);
      sim.hero.hp = sim.hero.maxHp;
      sim.realm!.ember = 15;
      Object.assign(sim.hero, { y: realm.court.y0 + 70 });
      if (su.phase === "stuck") {
        Object.assign(sim.hero, { x: su.cuts[0].x + 20 });
        expect(realm.prompt?.hint).toBe("INTO THE BLADE!");
        sim.realmSystem.interact();
      }
      sim.step();
    }
    expect(su.passed).toBe(3);
    expect(su.phase).toBe("done");
  });

  it("pays the coal once, capped by the hearth, for a clean arrival", () => {
    const sim = entered("muspelheim");
    sim.fire.fuel = sim.fire.maxFuel - 2;
    sim.realm!.ember = 15;
    finish(sim);
    expect(sim.storyCard?.title).toBe("SURTR'S GATE");
    expect(sim.realmSystem.muspelCoalUsed).toBe(true);
    expect(sim.realmSystem.lastTrip).toMatchObject({ destination: "muspelheim", gained: 2, gift: "coal" });
  });

  it("is heard from the vent's side, and not at home", () => {
    const sim = entered("muspelheim"), vent = musp(sim).at("V").at(-1)!;
    Object.assign(sim.hero, { x: vent.x + 12, y: vent.y });
    expect(sim.ambience.firePan).toBeLessThan(0);
    sim.hero.x -= 24;
    expect(sim.ambience.firePan).toBeGreaterThan(0);
    finish(sim);
    expect(sim.ambience.ash ?? 0).toBe(0);
  });
});

it("Svartalfheim's smith gives the grate", () => {
  const sim = entered("svartalfheim");
  finish(sim);
  expect(sim.storyCard?.title).toBe("THE MASTER SMITH");
  expect(sim.realmSystem.hasGrate).toBe(true);
  expect(sim.realmSystem.svartalfheimCleared).toBe(true);
});

it("a blink never carries a Mystic through a shut gate", () => {
  const sim = entered("svartalfheim"), rooms = sim.realm!.rooms!, gate = rooms.gateOf(0)!;
  sim.heroClass = "magic";
  sim.hasSkill = () => true;
  sim.step();
  killAll(sim);
  const [foe] = [rooms.spawn("i", { x: gate.x, y: gate.y - 34, z: 0 }, 0)];
  Object.assign(sim.hero, { x: gate.x, y: gate.y - 16, blinkCd: 0 });
  (sim as unknown as { strikeHero(damage: number): void }).strikeHero(5);
  expect(foe.hp).toBeGreaterThan(0);
  expect(sim.hero.y).toBeLessThan(gate.y);
});
