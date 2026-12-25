import { describe, expect, it } from "vitest";
import { NO_HUD } from "../pixel/hud";
import { caveTileKey } from "./cave";
import type { HuskBrain } from "./foes";
import { playRealm } from "./realm-playthrough";
import { enterRealm, hearOut, type RoomRealmId, startOnDay } from "./realm-start";
import { LittleFireRenderer } from "./render";
import { LittleFireSim } from "./sim";
import { buildRealm } from "./systems/realm-rooms";
import { ROOM_REALMS } from "./systems/realms";
import { type Bifrost, CATCH_COST, DOUSE_TICKS, DRINK_TICKS, OPEN_TICKS, POST_COST, POST_COUNT, RIM_WARN, VOID_GUST_COST, WIND_PRIZE } from "./systems/realms/bifrost";
import { CRY_TICKS, HAND_WARN, type Jotunheim, SHUTTER_DRAIN_MULT, SHUTTER_LIGHT } from "./systems/realms/jotunheim";
import { BRITTLE_TICKS, GUST_PERIOD, ICE_HOLDS, ICE_OPEN, ICICLE_WARN, LOCK, NIFLHEIM_DRAIN, type Niflheim, SPRING_HEAT, THAW_TICKS } from "./systems/realms/niflheim";
import { CHAIN, GARMR_PRICE, GUTTER, GUTTER_PERIOD, type Helheim, RAISE_COST } from "./systems/realms/helheim";
import { BLAST_REACH, FLARE_LIMIT, type Muspelheim, SLAB_PERIOD, TIDE_PERIOD, VENT_MIN, VENT_SPARK_COST } from "./systems/realms/muspelheim";
import { CHANNEL_TICKS, FORGES, type Svartalfheim, VAULT_COST } from "./systems/realms/svartalfheim";

const IDS = Object.keys(ROOM_REALMS) as RoomRealmId[];
const OPENING_DAY: Record<RoomRealmId, number> = { svartalfheim: 7, muspelheim: 10, jotunheim: 7, niflheim: 5, helheim: 10, bifrost: 4 };

function newSim() {
  const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch" });
  sim.standaloneSeed = 17;
  return sim;
}

/** Just inside a realm, with a full lantern. */
function entered(id: RoomRealmId, day = 13) {
  const sim = newSim();
  startOnDay(sim, day);
  return enter(sim, id);
}

/** Into a realm from the valley, on a day not yet spent. */
function enter(sim: LittleFireSim, id: RoomRealmId) {
  expect(enterRealm(sim, id)).toBe(true);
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
  expect(hearOut(sim)).toBe(true);
  if (sim.realmSystem.helBargainOpen) sim.realmSystem.chooseHelBargain("fire");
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
    // Helheim is short and quiet on purpose. The Keeper comes after Valhalla, and may not be touched at all.
    expect(ticks).toBeGreaterThan(60 * (id === "helheim" ? 15 : 25));
    if (cls !== "keeper") expect(lost).toBeGreaterThan(id === "helheim" ? 10 : 20);
    expect(sim.state).toBe("play");
  });

  it("keeps every gate and bridge clear of what stands and what is used", () => {
    const rooms = entered(id).realm!.rooms!;
    for (const gate of rooms.gates) {
      const span = gate.char === "=" ? Math.max(...rooms.at("=").filter(at => rooms.roomAt(at.y) === gate.room).map(at => Math.abs(at.y - gate.y))) : 0;
      for (const [char, marks] of rooms.marks) {
        const prop = rooms.plan.props?.[char];
        // The giant asleep before the Cliff Stair's gate is there to be crept round.
        if (!prop || char === "G") continue;
        for (const at of marks) {
          if (Math.abs(at.y - gate.y) > span + 44) continue;
          expect(Math.abs(at.x - gate.x) - gate.half - (prop.foot?.[0] ?? 1) * 6, `${rooms.rooms[gate.room].name} ${char}`).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it("ends with the keeper, who waits for the hero to choose to go home", () => {
    const sim = entered(id), rooms = sim.realm!.rooms!;
    rooms.reached = rooms.rooms.length - 1;
    rooms.won.fill(true);
    sim.enemies.length = 0;
    const keeper = rooms.at("K")[0];
    Object.assign(sim.hero, { x: keeper.x, y: keeper.y - 30 });
    sim.step();
    expect(rooms.met).toBe(true);
    // A press in the heat of it does nothing yet.
    expect(sim.realmSystem.prompt).toBeNull();
    const ember = sim.realm!.ember, hp = sim.hero.hp;
    for (let i = 0; i < 60 * 30; i++) sim.step();
    expect(sim.realm!.ember).toBe(ember);
    expect(sim.hero.hp).toBeGreaterThanOrEqual(hp);
    expect(sim.storyCard).toBeNull();
    expect(sim.realmSystem.prompt?.can).toBe(true);
    expect(hearOut(sim)).toBe(true);
    if (id === "helheim") expect(sim.realmSystem.helBargainOpen).toBe(true);
    else expect(sim.realmSystem.lastTrip).toMatchObject({ destination: id, outcome: "heimdall" });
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

const svart = (sim: LittleFireSim) => sim.realm!.rooms as Svartalfheim;

describe("Svartalfheim's forges", () => {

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
    sim["damageEnemy"](husk, 100, 0, 0);
    const cold = husk.maxHp - husk.hp;
    husk.hp = husk.maxHp;
    realm.lit.add("F");
    sim.step();
    expect((husk.brain as HuskBrain).soft).toBeGreaterThan(0);
    const before = husk.hp;
    sim["damageEnemy"](husk, 100, 0, 0);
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

describe("Jötunheim's giants", () => {
  const jotun = (sim: LittleFireSim) => sim.realm!.rooms as Jotunheim;
  const put = (sim: LittleFireSim, x: number, y: number) => Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
  /** Beside the first sleeper, with nothing else about. */
  function bySleeper() {
    const sim = entered("jotunheim"), realm = jotun(sim), g = realm.sleepers.find(it => it.room === 1)!;
    skipTo(sim, 1);
    sim.enemies.length = 0;
    put(sim, g.x, g.y - 45);
    return { sim, realm, g };
  }

  it("shuts the lantern for less light and less burn", () => {
    const sim = entered("jotunheim"), realm = jotun(sim), open = realm.drain;
    sim.step();
    expect(sim.realmSystem.interact()).toBe(true);
    expect(sim.realmSystem.light).toBe(SHUTTER_LIGHT);
    expect(realm.drain).toBeLessThan(open * SHUTTER_DRAIN_MULT);
    sim.realmSystem.interact();
    expect(sim.realmSystem.light).toBeGreaterThan(SHUTTER_LIGHT);
  });

  it("sleep through a shut lantern, and wake to an open one", () => {
    const { sim, realm, g } = bySleeper();
    sim.realm!.shuttered = true;
    for (let i = 0; i < 300; i++) realm.step();
    expect(g.stir).toBe(0);
    sim.realm!.shuttered = false;
    for (let i = 0; i < 200 && !g.slams; i++) realm.step();
    expect(g.slams).toBeGreaterThan(0);
    expect(sim.realm!.giantWakes).toBe(1);
  });

  it("wake to a fight beside them", () => {
    const { sim, realm, g } = bySleeper();
    sim.realm!.shuttered = true;
    const foe = realm.spawn("l", { x: g.x + 20, y: g.y - 50, z: 0 }, 1);
    foe.maxHp = foe.hp = 9999;
    realm.step();
    for (let i = 0; i < 12 && !g.slams; i++) { foe.hp--; realm.step(); }
    expect(g.slams).toBeGreaterThan(0);
  });

  it("slam where the hero stood, and settle after three", () => {
    const { sim, realm, g } = bySleeper();
    while (!g.slams) realm.step();
    sim.realm!.shuttered = true;
    const ember = sim.realm!.ember, hp = sim.hero.hp;
    while (g.slams === 3) realm.step();
    expect(sim.hero.hp).toBeLessThan(hp);
    expect(sim.realm!.ember).toBeLessThan(ember);
    put(sim, 0, realm.rooms[1].y0 + 20);
    for (let i = 0; i < 400 && g.slams; i++) {
      // Out from under it each time it falls.
      if (g.t === 60) put(sim, sim.hero.x > 0 ? -50 : 50, realm.rooms[1].y0 + 40);
      sim.hero.hp = sim.hero.maxHp;
      realm.step();
    }
    expect(g.slams).toBe(0);
    expect(g.stir).toBeLessThan(0.5);
  });

  it("lose the wargs in the dark, and pay for catching one unaware", () => {
    const sim = entered("jotunheim"), realm = jotun(sim);
    sim.step();
    sim.enemies.length = 0;
    const warg = realm.spawn("g", { x: sim.hero.x, y: sim.hero.y + 90, z: 0 }, 0);
    realm.step();
    expect(warg.lost).toBe(false);
    sim.realm!.shuttered = true;
    realm.step();
    expect(warg.lost).toBe(true);
    const at = { x: warg.x, y: warg.y };
    for (let i = 0; i < 60; i++) sim.step();
    expect(Math.hypot(warg.x - at.x, warg.y - at.y)).toBeLessThan(30);
    expect(warg.guard).toBeGreaterThan(1);
  });

  it("are told of the hero by a crow left to watch, but not by one struck", () => {
    for (const struck of [false, true]) {
      const { sim, realm, g } = bySleeper();
      sim.realm!.shuttered = true;
      const crow = realm.spawn("c", { x: sim.hero.x, y: sim.hero.y - 20, z: 0 }, 1);
      for (let i = 0; i < CRY_TICKS + 2; i++) {
        crow.hitFlash = struck && i % 100 === 50 ? 5 : 0;
        realm.step();
      }
      expect(g.stir > 0.3).toBe(!struck);
    }
  });

  it("blow the hero back down the stair, unless a rock stands in the way", () => {
    const sim = entered("jotunheim"), realm = jotun(sim), room = realm.rooms[3];
    sim.realm!.shuttered = true;
    skipTo(sim, 3);
    sim.enemies.length = 0;
    const rock = realm.at("N").find(at => at.y > room.y0 && at.y < room.y1)!;
    for (const [x, held] of [[rock.x, true], [rock.x - 40, false]] as const) {
      put(sim, x, rock.y - 14);
      const y = sim.hero.y;
      for (sim.realm!.t = 0; sim.realm!.t < 330; sim.realm!.t++) realm.step();
      expect(sim.hero.y < y - 8).toBe(!held);
    }
  });

  it("the last one never leaves the hero on an island", () => {
    const sim = entered("jotunheim"), realm = jotun(sim), { y0, y1 } = realm.causeway;
    skipTo(sim, 4);
    put(sim, 0, y0 + 40);
    const reaches = () => {
      const start: [number, number] = [sim.hero.x, sim.hero.y], queue = [start], seen = new Set<string>();
      for (const [x, y] of queue) {
        if (y > y1 - 30) return true;
        for (const [dx, dy] of [[6, 0], [-6, 0], [0, 6], [0, -6]]) {
          const key = `${x + dx},${y + dy}`;
          if (seen.has(key) || y + dy < y0 || !sim.canWalkTo(x + dx, y + dy, false)) continue;
          seen.add(key);
          queue.push([x + dx, y + dy]);
        }
      }
      return false;
    };
    // Pacing from side to side as the hand comes down again and again.
    let blows = 0;
    for (let i = 0; i < 60 * 50; i++) {
      sim.enemies.length = 0;
      sim.hero.hp = sim.hero.maxHp;
      sim.realm!.ember = 30;
      const x = sim.hero.x + Math.sign(Math.sin(i / 47)) * 1.2, y = sim.hero.y + (Math.sin(i / 90) > -0.2 ? 0.5 : -0.4);
      if (y < y1 - 60 && sim.canWalkTo(x, y, false)) put(sim, x, y);
      realm.step();
      if (realm.chase.blows === blows) continue;
      blows = realm.chase.blows;
      expect(reaches()).toBe(true);
    }
    expect(blows).toBeGreaterThan(20);
  });

  it("the last one breaks the causeway, but never cuts it", () => {
    const sim = entered("jotunheim"), realm = jotun(sim), { y0, y1 } = realm.causeway;
    skipTo(sim, 4);
    put(sim, 0, y0 + 40);
    for (let i = 0; i < 60 * 40; i++) {
      sim.enemies.length = 0;
      sim.hero.hp = sim.hero.maxHp;
      sim.realm!.ember = 30;
      if (i % HAND_WARN === 0) {
        const y = y0 + 40 + (i / 2400) * (y1 - y0 - 90), x = [0, 30, -30].find(at => sim.canWalkTo(at, y, false));
        if (x !== undefined) put(sim, x, y);
      }
      realm.step();
    }
    expect(realm.chase.broken).toBeGreaterThan(12);
    // A route still runs from the near end to the far one.
    put(sim, 0, y0 + 20);
    let far = 0;
    const seen = new Set<string>(["0,0"]), queue: [number, number][] = [[0, 0]];
    for (const [i, j] of queue) {
      far = Math.max(far, y0 + 20 + j * 6);
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const key = `${i + di},${j + dj}`, x = (i + di) * 6, y = y0 + 20 + (j + dj) * 6;
        if (seen.has(key) || y > y1 - 14 || y < y0 || !sim.canWalkTo(x, y, false)) continue;
        seen.add(key);
        queue.push([i + di, j + dj]);
      }
    }
    expect(far).toBeGreaterThan(y1 - 30);
  });

  it("she gives the hearthstone, and keeps the fuel that fits", () => {
    const sim = entered("jotunheim");
    const held = sim.fire.maxFuel;
    finish(sim);
    expect(sim.storyCard?.title).toBe("THE GIANT'S HALL");
    expect(sim.realmSystem.hearthstoneLevel).toBe(1);
    expect(sim.fire.maxFuel).toBe(held + 15);
    // A level or a craft works the cap out again: the stone still counts.
    sim.syncUpgradeStats();
    expect(sim.fire.maxFuel).toBe(held + 15);
  });

  it("raises the hearthstone once more on a second clear, and keeps it in the save", () => {
    const sim = entered("jotunheim"), held = sim.fire.maxFuel;
    for (const [level, more, gift] of [[1, 15, "hearthstone"], [2, 25, "hearthstone"], [2, 25, undefined]] as const) {
      finish(sim);
      expect(sim.realmSystem.hearthstoneLevel).toBe(level);
      expect(sim.fire.maxFuel).toBe(held + more);
      expect(sim.realmSystem.lastTrip!.gift).toBe(gift);
      sim.storyCard = null;
      sim.allowCaveVisit();
      enter(sim, "jotunheim");
    }
    const saved = sim.realmSystem.save();
    sim.realmSystem.load(saved);
    expect(sim.realmSystem.hearthstoneLevel).toBe(2);
    // A run from before gifts had levels.
    sim.realmSystem.load({ hasHearthstone: true, hasGrate: true });
    expect([sim.realmSystem.hearthstoneLevel, sim.realmSystem.grateLevel]).toEqual([1, 1]);
  });
});

describe("what can be used", () => {
  it("is what the button offers, wherever the hero stands by it", () => {
    const sim = entered("svartalfheim"), realm = svart(sim);
    sim.enemies.length = 0;
    expect(realm.uses().length).toBe(6);
    for (const use of realm.uses()) {
      Object.assign(sim.hero, { x: use.at.x, y: use.at.y - 17 });
      expect(realm.useInReach?.at).toBe(use.at);
      expect(realm.prompt!.label).toBe(use.prompt().label);
    }
    Object.assign(sim.hero, { x: realm.at("R")[0].x, y: realm.at("R")[0].y });
    expect(realm.useInReach).toBeNull();
  });

  it("drops off the list once used", () => {
    const sim = entered("svartalfheim"), realm = svart(sim), [forge] = realm.at("F");
    Object.assign(sim.hero, { x: forge.x, y: forge.y - 17 });
    realm.prompt!.act();
    expect(realm.uses().some(use => use.at === forge)).toBe(false);
    expect(realm.useInReach).toBeNull();
  });
});

describe("Svartalfheim's usable things", () => {
  it("have no raised ground between them and the camera", () => {
    const realm = svart(entered("svartalfheim"));
    for (const char of "FBMNWC") for (const at of realm.at(char)) {
      const half = ((realm.plan.props![char].foot?.[0] ?? 1) - 1) / 2;
      for (let dx = -half; dx <= half; dx++) for (let dy = 1; dy <= 3; dy++) {
        const ground = realm.stage.world.floor.get(caveTileKey(at.x + dx * 12, at.y - dy * 12));
        if (ground) expect(ground.z - at.z, `${char} ${dx},${dy}`).toBeLessThan(6);
      }
    }
  });
});

describe("a tapped walk", () => {
  it("goes round a pillar it is pressed against", () => {
    const sim = entered("svartalfheim"), realm = svart(sim), forge = realm.at("B")[0];
    const pillar = [...realm.stage.scenery.pillars.values()].flat().find(p => realm.roomAt(p.y) === 1 && p.x < forge.x)!;
    for (let k = 0; k < 24; k++) {
      const a = k / 24 * Math.PI * 2, reach = pillar.radius + 0.7, goal = { x: pillar.x - Math.cos(a) * 34, y: pillar.y - Math.sin(a) * 34 };
      const from = { x: pillar.x + Math.cos(a) * reach, y: pillar.y + Math.sin(a) * reach };
      if (!sim.canWalkTo(from.x, from.y) || !sim.canWalkTo(goal.x, goal.y)) continue;
      Object.assign(sim.hero, from, { z: 0 });
      sim.moveTarget = goal;
      for (let i = 0; i < 120; i++) {
        sim.enemies.length = 0;
        sim.hero.hp = sim.hero.maxHp;
        sim.step();
      }
      expect(Math.hypot(sim.hero.x - goal.x, sim.hero.y - goal.y), `from ${k}`).toBeLessThan(8);
    }
  });
});

describe("a cracked floor", () => {
  it("never leaves the hero stuck in its edge, wherever they stood", () => {
    let dropped = 0;
    // Over and round the patch in the Bellows Shaft.
    for (let dx = -3; dx <= 39; dx += 4) for (let dy = -3; dy <= 27; dy += 4) {
      const sim = entered("svartalfheim"), stage = sim.realm!.rooms!.stage;
      const trap = stage.traps.find(t => t.kind === "collapse")!;
      const x = Math.min(...trap.lane.map(c => c.x)) + dx, y = Math.min(...trap.lane.map(c => c.y)) + dy;
      if (!sim.canWalkTo(x, y)) continue;
      Object.assign(sim.hero, { x, y, z: 0 });
      Object.assign(trap, { state: "armed" });
      for (let i = 0; i < 240 && trap.state !== "spent"; i++) {
        sim.enemies.length = 0;
        Object.assign(sim.hero, { x, y });
        sim["stageSystem"].stepTraps();
        sim.animT++;
      }
      if (trap.state !== "spent") continue;
      sim.hero.z = sim.surfaceZ(sim.hero.x, sim.hero.y);
      expect(sim.canWalkTo(sim.hero.x, sim.hero.y, false, sim.hero.z), `${dx},${dy}`).toBe(true);
      dropped++;
    }
    expect(dropped).toBeGreaterThan(20);
    // It enters Svartalfheim once per spot tried, about ninety times, so it needs longer than the default.
  }, 30_000);
});

describe("Niflheim's ice", () => {
  const frost = (sim: LittleFireSim) => sim.realm!.rooms as Niflheim;
  const put = (sim: LittleFireSim, x: number, y: number) => Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
  /** On the lake with nothing about, standing on a slab ringed by others. */
  function onLake() {
    const sim = entered("niflheim"), realm = frost(sim);
    skipTo(sim, 2);
    sim.enemies.length = 0;
    const slab = [...realm.ice.values()].find(at => realm.roomAt(at.y) === 2 && realm.springs.every(s => Math.hypot(s.x - at.x, s.y - at.y) > 90)
      && [[12, 0], [-12, 0], [0, 12], [0, -12]].every(([dx, dy]) => realm.iceAt(at.x + dx, at.y + dy)))!;
    put(sim, slab.x, slab.y);
    return { sim, realm, slab };
  }

  it("burns the lantern double, and a spring feeds it until the spring goes cold", () => {
    const { sim, realm } = onLake();
    expect(realm.drain).toBe(NIFLHEIM_DRAIN);
    const spring = realm.springs.find(at => realm.roomAt(at.y) === 2)!;
    put(sim, spring.x, spring.y);
    sim.realm!.ember = 10;
    sim.step();
    expect(realm.warm).toBe(true);
    expect(realm.drain).toBeLessThan(0);
    for (let i = 0; i < SPRING_HEAT; i++) sim.step();
    expect(realm.warm).toBe(false);
    expect(sim.realm!.ember).toBeGreaterThan(14);
    expect(sim.realm!.ember).toBeLessThan(20);
  });

  it("drops whoever stands still, sets them on firm ground, and skins over again", () => {
    const { sim, realm, slab } = onLake();
    const hp = sim.hero.hp, ember = sim.realm!.ember;
    for (let i = 0; i < ICE_HOLDS + 2 && !slab.open; i++) realm.step();
    expect(slab.open).toBeGreaterThan(0);
    expect(sim.canWalkTo(slab.x, slab.y, false)).toBe(false);
    expect(sim.canWalkTo(sim.hero.x, sim.hero.y, false)).toBe(true);
    expect(sim.hero.hp).toBeLessThan(hp);
    expect(sim.realm!.ember).toBeLessThan(ember);
    put(sim, 0, realm.rooms[2].y0 + 14);
    for (let i = 0; i < ICE_OPEN; i++) realm.step();
    expect(slab.open).toBe(0);
    expect(sim.canWalkTo(slab.x, slab.y, false)).toBe(true);
  });

  it("holds a hero who keeps moving", () => {
    const { sim, realm } = onLake();
    for (let i = 0; i < 10; i++) realm.step();
    expect(Math.max(...[...realm.ice.values()].map(at => at.crack))).toBeLessThan(0.2);
    expect(sim.hero.hp).toBe(sim.hero.maxHp);
  });

  it("keeps a thrall frozen until the light is close, then brittle for a while", () => {
    const { sim, realm } = onLake();
    const thrall = realm.spawn("t", { x: sim.hero.x, y: sim.hero.y + 130, z: 0 }, 2);
    realm.step();
    expect([thrall.lost, thrall.guard! < 1, realm.thawed(thrall)]).toEqual([true, true, 0]);
    put(sim, thrall.x, thrall.y - 40);
    for (let i = 0; i < THAW_TICKS + 1; i++) realm.step();
    expect(thrall.lost).toBe(false);
    expect(thrall.guard).toBeGreaterThan(1);
    // Off the ice, so nothing but time passes.
    put(sim, 0, realm.rooms[2].y0 + 14);
    Object.assign(thrall, { x: 0, y: realm.rooms[2].y0 + 10 });
    for (let i = 0; i < BRITTLE_TICKS; i++) realm.step();
    expect(thrall.guard).toBeUndefined();
  });

  it("drowns a thrall led onto it", () => {
    const { sim, realm, slab } = onLake();
    const thrall = realm.spawn("t", { ...slab }, 2);
    thrall.maxHp = thrall.hp = 500;
    for (let i = 0; i < THAW_TICKS + ICE_HOLDS && thrall.hp === 500; i++) {
      if (thrall.lost !== false) put(sim, slab.x, slab.y - 36);
      else put(sim, 0, realm.rooms[2].y0 + 14);
      realm.step();
    }
    expect(thrall.hp).toBeLessThan(400);
  });

  it("drops icicles on whoever lingers under them, once", () => {
    const sim = entered("niflheim"), realm = frost(sim);
    skipTo(sim, 3);
    sim.enemies.length = 0;
    const [spike] = realm.icicles;
    put(sim, spike.x, spike.y);
    const hp = sim.hero.hp;
    for (let i = 0; i < ICICLE_WARN; i++) realm.step();
    expect(spike.t).toBe(0);
    expect(sim.hero.hp).toBeLessThan(hp);
  });

  it("blows the hero east in the squall, but not behind a rock", () => {
    const sim = entered("niflheim"), realm = frost(sim);
    skipTo(sim, 4);
    sim.enemies.length = 0;
    const rock = realm.at("N").find(at => at.y > realm.rooms[4].y0 + 80)!;
    for (const [dx, held] of [[26, true], [-30, false]] as const) {
      put(sim, rock.x + dx, rock.y);
      const x = sim.hero.x;
      for (sim.realm!.t = 0; sim.realm!.t < GUST_PERIOD; sim.realm!.t++) realm.step();
      expect(sim.hero.x > x + 8).toBe(!held);
    }
  });

  it("traps the brood's head when it strikes sound ice, and it hides between strikes", () => {
    const sim = entered("niflheim"), realm = frost(sim), b = realm.brood;
    skipTo(sim, 5);
    expect(sim.enemies).not.toContain(realm.boss);
    const slab = [...realm.ice.values()].filter(at => realm.roomAt(at.y) === 5)
      .sort((p, q) => Math.hypot(p.x - realm.pool.x, p.y - realm.pool.y - 60) - Math.hypot(q.x - realm.pool.x, q.y - realm.pool.y - 60))[0];
    const until = (done: () => boolean) => { for (let i = 0; i < 600 && !done(); i++) { slab.crack = 0; realm.step(); } };
    until(() => b.phase === "rise");
    expect(sim.enemies).toContain(realm.boss);
    put(sim, slab.x, slab.y);
    until(() => b.phase === "rise" && b.t < LOCK);
    expect(realm.inStrike(slab.x, slab.y)).toBe(true);
    put(sim, 0, realm.rooms[5].y0 + 14);
    const hp = sim.hero.hp;
    until(() => b.phase === "trapped");
    expect(b.trapped).toBe(1);
    expect(realm.boss!.guard).toBeGreaterThan(1);
    expect(sim.hero.hp).toBe(hp);
    until(() => b.phase === "under");
    expect(sim.enemies).not.toContain(realm.boss);
    expect(realm.won[5]).toBe(false);
  });

  it("gives resin for tonight at Hvergelmir", () => {
    const sim = entered("niflheim");
    finish(sim);
    expect(sim.storyCard?.title).toBe("HVERGELMIR");
    expect(sim.realmSystem.rimeResinTonight).toBe(true);
    expect(sim.realmSystem.niflheimCleared).toBe(true);
  });
});

it("Svartalfheim's smith gives the grate", () => {
  const sim = entered("svartalfheim");
  finish(sim);
  expect(sim.storyCard?.title).toBe("THE MASTER SMITH");
  expect(sim.realmSystem.grateLevel).toBe(1);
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

describe("Helheim's own rule", () => {
  const realmOf = (sim: LittleFireSim) => sim.realm!.rooms as Helheim;
  const dead = (sim: LittleFireSim) => { sim.step(); return sim.enemies.find(e => e.breed === "draugr")!; };

  it("holds the dead still in the light, and lets them come when the lantern gutters", () => {
    const sim = entered("helheim"), realm = realmOf(sim), h = sim.hero;
    const e = dead(sim);
    sim.enemies.length = 0;
    sim.enemies.push(e);
    // Away from the candle: only the lantern holds it.
    const stand = () => { Object.assign(h, { x: realm.at("@")[0].x, y: realm.at("@")[0].y, hp: h.maxHp, attackCd: 99 }); };
    e.dormant = 0;
    e.hp = e.maxHp = 9999;
    sim.realm!.t = 0;
    stand();
    Object.assign(e, { x: h.x + 24, y: h.y + 14, z: sim.surfaceZ(h.x + 24, h.y + 14) });
    sim.step();
    expect(e.lost).toBe(true);
    const from = { x: e.x, y: e.y };
    for (let i = 0; i < 100; i++) { stand(); sim.step(); }
    expect(Math.hypot(e.x - from.x, e.y - from.y)).toBeLessThan(6);
    const bright = realm.sight(100);
    sim.realm!.t = GUTTER_PERIOD - GUTTER / 2;
    expect(realm.sight(100)).toBeLessThan(bright * 0.6);
    sim.step();
    expect(e.lost).toBe(false);
  });

  it("burns the dead with a lantern held high, for a price", () => {
    const sim = entered("helheim"), realm = realmOf(sim), e = dead(sim);
    Object.assign(e, { x: sim.hero.x + 20, y: sim.hero.y + 10, hp: 500, maxHp: 500 });
    const ember = sim.realm!.ember, light = realm.sight(100);
    expect(realm.prompt!.label).toContain("RAISE LANTERN");
    realm.prompt!.act();
    expect(ember - sim.realm!.ember).toBeCloseTo(RAISE_COST);
    expect(realm.sight(100)).toBeGreaterThan(light);
    expect(e.hp).toBeLessThan(500);
  });

  it("leaves the one in the hero's coat alone until it is struck, and gives the pack back after", () => {
    const sim = entered("helheim"), realm = realmOf(sim);
    skipTo(sim, 1);
    const bearer = realm.bearer!, from = { x: bearer.x, y: bearer.y };
    for (const e of sim.enemies) if (e !== bearer) e.hp = 0;
    for (let i = 0; i < 400; i++) { sim.hero.hp = sim.hero.maxHp; for (const e of sim.enemies) if (e !== bearer) e.hp = 0; sim.step(); }
    expect({ x: bearer.x, y: bearer.y }).toEqual(from);
    // The way on never waited for it.
    expect(realm.won[1]).toBe(true);
    expect(realm.pack).toBe(false);
    bearer.hp = 0;
    sim.step();
    expect(realm.pack).toBe(true);
  });

  it("ferries whoever stands aboard, and lets nobody cross without it", () => {
    const sim = entered("helheim"), realm = realmOf(sim), f = realm.ferry, h = sim.hero;
    skipTo(sim, 2);
    sim.enemies.length = 0;
    expect(sim.canWalkTo(f.x, f.south, false)).toBe(false);
    const bell = realm.at("B").find(at => at.y < f.south)!;
    Object.assign(h, { x: bell.x, y: bell.y - 14 });
    expect(realm.prompt!.label).toBe("RING FOR THE FERRY");
    realm.prompt!.act();
    for (let i = 0; i < 400 && f.y !== f.south; i++) { sim.enemies.length = 0; sim.step(); }
    expect(f.y).toBe(f.south);
    Object.assign(h, { x: f.x, y: f.south, z: sim.surfaceZ(f.x, f.south) });
    for (let i = 0; i < 400 && f.y !== f.north; i++) { sim.enemies.length = 0; h.hp = h.maxHp; sim.step(); }
    expect(h.y).toBeGreaterThan(f.north - 14);
  });

  it("holds Garmr to his chain, and lets him be fed", () => {
    const sim = entered("helheim"), realm = realmOf(sim);
    skipTo(sim, 3);
    const boss = realm.boss!, [post] = realm.at("X");
    for (let i = 0; i < 500; i++) {
      sim.hero.hp = sim.hero.maxHp;
      boss.hp = boss.maxHp;
      sim.step();
      expect(Math.hypot(boss.x - post.x, boss.y - post.y)).toBeLessThan(CHAIN + 1);
    }
    sim.realm!.ember = 20;
    Object.assign(sim.hero, { x: post.x, y: realm.rooms[3].y0 + 40 });
    expect(realm.prompt!.label).toContain(`-${GARMR_PRICE}`);
    realm.prompt!.act();
    for (let i = 0; i < 60; i++) sim.step();
    expect(realm.fed && realm.won[3]).toBe(true);
    expect(sim.enemies).not.toContain(boss);
  });

  it("lets Hel's offer turn on whether the pack came along", () => {
    for (const pack of [true, false]) {
      const sim = entered("helheim"), realm = realmOf(sim);
      realm.pack = pack;
      skipTo(sim, 4);
      expect(sim.realm!.pact).toBe(pack ? "wood" : "fire");
      expect(sim.realmSystem.helOffer("wood").wood).toBe(pack ? 4 : 0);
      expect(sim.realmSystem.helOffer("fire").cost).toBe(pack ? 8 : 4);
    }
  });
});

describe("Helheim's river", () => {
  it("doesn't hold the way on for the dead left on the other bank", () => {
    const sim = entered("helheim");
    skipTo(sim, 2);
    const realm = sim.realm!.rooms as Helheim, f = realm.ferry;
    const south = sim.enemies.filter(e => e.y < f.south);
    expect(south.length).toBeGreaterThan(0);
    for (const e of sim.enemies) if (!south.includes(e)) e.hp = 0;
    for (let i = 0; i < 3; i++) sim.step();
    expect(realm.won[2]).toBe(false);
    Object.assign(sim.hero, { x: f.x, y: f.north + 50 });
    for (let i = 0; i < 3; i++) sim.step();
    expect(realm.won[2]).toBe(true);
    expect(south.some(e => e.hp > 0)).toBe(true);
  });
});

describe("Ratatoskr in the realms", () => {
  it.each(IDS)("waits at a way out in %s, talks once it is won, and runs on", id => {
    const sim = entered(id), realm = sim.realm!.rooms!, m = realm.messenger;
    let met = 0;
    realm.rooms.forEach((room, i) => {
      if (!room.plan.gossip) return;
      met++;
      for (const line of room.plan.gossip) expect(line.length).toBeLessThanOrEqual(36);
      if (i) skipTo(sim, i);
      else sim.step();
      killAll(sim);
      sim.enemies.length = 0;
      realm.won[i] = true;
      realm.openGate(realm.gateOf(i));
      const hero = { x: 0, y: 0 };
      m.step(realm, hero);
      expect(m.mood).toBe("wait");
      expect(sim.canWalkTo(m.x, m.y, false)).toBe(true);
      expect(realm.roomAt(m.y)).toBe(i);
      Object.assign(hero, { x: m.x, y: m.y - 40 });
      m.step(realm, hero);
      expect(m.lines(realm)).toEqual(room.plan.gossip);
      realm.gateOf(i)!.lift = 1;
      for (let t = 0; t < 400; t++) m.step(realm, hero);
      expect(m.mood).toBe("gone");
      expect(m.lines(realm)).toEqual([]);
    });
    expect(met).toBeGreaterThanOrEqual(2);
  });
});

describe("The Bifröst's light", () => {
  const bridge = (sim: LittleFireSim) => sim.realm!.rooms as Bifrost;
  /** Past the room's foes, with none left to interfere. */
  function quiet(sim: LittleFireSim, room: number) {
    if (room) skipTo(sim, room);
    else sim.step();
    killAll(sim);
    sim.step();
    return bridge(sim);
  }

  it("keeps a post for every run, and its warmth holds the ember", () => {
    const sim = entered("bifrost", 4), realm = quiet(sim, 0), r = sim.realm!, [post] = realm.posts;
    expect(realm.posts).toHaveLength(POST_COUNT);
    Object.assign(sim.hero, { x: post.x + 14, y: post.y, z: post.z });
    const ember = r.ember;
    expect(sim.realmSystem.interact()).toBe(true);
    expect(r.ember).toBeCloseTo(ember - POST_COST);
    expect(sim.realmSystem.litPosts).toEqual([true, false, false, false, false]);
    realm.cinders.length = 0;
    const held = r.ember;
    for (let i = 0; i < 120; i++) sim.step();
    expect(r.ember).toBeCloseTo(held);
  });

  it("is drunk by a snuffer until it is struck", () => {
    const sim = entered("bifrost", 4), realm = quiet(sim, 0), r = sim.realm!;
    realm.cinders.length = 0;
    const e = realm.spawn("n", { x: sim.hero.x + 6, y: sim.hero.y, z: 0 }, 0);
    e.hp = e.maxHp = 9999;
    sim.hero.attackCd = 9999;
    const ember = r.ember;
    for (let i = 0; i < 90; i++) sim.step();
    expect(realm.latched(e)).toBe(true);
    expect(ember - r.ember).toBeGreaterThan(1.5);
    e.hitFlash = 4;
    sim.step();
    expect(realm.latched(e)).toBe(false);
  });

  it("loses a post to a snuffer left alone with it", () => {
    const sim = entered("bifrost", 4), realm = quiet(sim, 0), [post] = realm.posts;
    realm.lit[0] = true;
    let e = realm.spawn("n", post, 0);
    if (e.id % 2 === 0) e = realm.spawn("n", post, 0);
    for (let i = 0; i < DOUSE_TICKS + 200 && realm.lit[0]; i++) sim.step();
    expect(realm.lit[0]).toBe(false);
  });

  it("catches a hero who steps off it, on the last pier, for some ember", () => {
    const sim = entered("bifrost", 4), realm = quiet(sim, 0), r = sim.realm!;
    const pier = { x: sim.hero.x, y: sim.hero.y };
    sim.step();
    const ember = r.ember, lane = realm.at("m")[0];
    Object.assign(sim.hero, { x: lane.x - 200, y: lane.y });
    sim.step();
    expect(ember - r.ember).toBeGreaterThanOrEqual(CATCH_COST);
    expect(Math.hypot(sim.hero.x - pier.x, sim.hero.y - pier.y)).toBeLessThan(20);
  });

  it("pays a hero who outruns the wind, once, and charges one who doesn't", () => {
    for (const fast of [true, false]) {
      const sim = entered("bifrost", 4), realm = quiet(sim, 2), r = sim.realm!, fork = realm.rooms[2], gate = realm.gateOf(2)!;
      realm.cinders.length = 0;
      r.ember = 15;
      Object.assign(sim.hero, { x: gate.x - 90, y: fork.y0 + 100 });
      sim.hero.z = sim.surfaceZ(sim.hero.x, sim.hero.y);
      sim.step();
      expect(realm.windRun).toBeGreaterThan(0);
      if (fast) Object.assign(sim.hero, { x: gate.x, y: fork.y1 - 30 });
      for (let i = 0; i < 200 && realm.windRun; i++) sim.step();
      expect(realm.windRun).toBe(0);
      if (fast) expect(r.ember).toBeGreaterThan(15 + WIND_PRIZE - 0.5);
      else expect(r.ember).toBeLessThan(15 - VOID_GUST_COST);
      expect(realm.windRun).toBe(0);
    }
  });

  it("carries a hero over the broken span on a shard", () => {
    const sim = entered("bifrost", 4), realm = quiet(sim, 4), [shard] = realm.shards, r = sim.realm!;
    realm.cinders.length = 0;
    Object.assign(sim.hero, { x: shard.x, y: shard.y });
    const x = sim.hero.x, ember = r.ember;
    let far = 0;
    for (let i = 0; i < 200; i++) {
      sim.step();
      far = Math.max(far, Math.abs(sim.hero.x - x));
      expect(realm.shardUnder(sim.hero.x, sim.hero.y)).toBe(shard);
    }
    expect(far).toBeGreaterThan(20);
    expect(ember - r.ember).toBeLessThan(CATCH_COST);
  });

  it("loses the arena's edge in the dark, and gets it back with a post", () => {
    const sim = entered("bifrost", 4), realm = quiet(sim, 4);
    skipTo(sim, 5);
    const boss = realm.boss!, [rim] = realm.at("r"), [pyre, other] = realm.at("U");
    for (const e of sim.enemies) if (e !== boss) e.hp = 0;
    boss.hp = boss.maxHp = 1e6;
    sim.hero.maxHp = sim.hero.hp = 1e6;
    for (let i = 0; i < RIM_WARN * 2 + 5; i++) sim.step();
    expect(realm.rimOut).toBe(true);
    expect(sim.canWalkTo(rim.x, rim.y, false)).toBe(false);
    expect(boss.guard).toBeLessThan(1);
    sim.realm!.ember = 30;
    Object.assign(sim.hero, { x: pyre.x, y: pyre.y - 14 });
    expect(sim.realmSystem.interact()).toBe(true);
    sim.step();
    expect(realm.rimOut).toBe(false);
    expect(sim.canWalkTo(rim.x, rim.y, false)).toBe(true);
    // Both at once burn it open, and then it drinks them dark.
    Object.assign(sim.hero, { x: other.x, y: other.y - 14 });
    realm.pyres[0] = DRINK_TICKS;
    expect(sim.realmSystem.interact()).toBe(true);
    sim.step();
    expect(boss.guard).toBeGreaterThan(1);
    for (let i = 0; i < OPEN_TICKS + 2; i++) sim.step();
    expect(boss.guard).toBeLessThan(1);
    expect(realm.pyres).toEqual([0, 0]);
  });

  it("weighs every post still lit at Heimdall's gate", () => {
    const sim = entered("bifrost", 4), realm = bridge(sim);
    realm.lit.fill(true);
    sim.realm!.ember = 7;
    finish(sim);
    expect(sim.realmSystem.gift).toMatchObject({ day: 4, tier: 3 });
  });
});

describe.each(IDS)("in %s, the valley's own business stays in the valley:", id => {
  it.each(["gamepad", "remote"] as const)("an attack from a %s never feeds the hearth", mode => {
    const sim = entered(id);
    sim.setControllerConnected(mode);
    sim.hero.wood = 9;
    // The rooms start at the valley fire's own coordinates.
    Object.assign(sim.hero, { x: sim.fire.x + 6, y: sim.fire.y + 30 });
    const { fuel } = sim.fire, torches = sim.torches.length;
    expect(sim.canFeedFire).toBe(false);
    sim.setKey("Space", true);
    sim.setKey("Space", false);
    expect(sim.fire.fuel).toBe(fuel);
    expect(sim.hero.wood).toBe(9);
    expect(sim.torches.length).toBe(torches);
  });

  it("opens the character sheet by key and by its button, on the pages that mean something there", () => {
    const sim = entered(id);
    sim.setKey("KeyC", true);
    expect(sim.showSheet).toBe(true);
    const at = sim.animT, layout = sim.sheetLayout();
    expect([layout.camp, layout.map]).toEqual([null, null]);
    for (let i = 0; i < 5; i++) {
      sim.step();
      sim.setKey("Tab", true);
      expect(["hero", "equipment", "graphics"]).toContain(sim.sheetTab);
    }
    expect(sim.animT).toBe(at);
    sim.setKey("KeyM", true);
    expect(sim.showMap).toBe(false);
    sim.setKey("KeyC", true);
    expect(sim.showSheet).toBe(false);
    const button = sim.realmSheetButtonRect();
    sim.down(button.x + 2, button.y + 2);
    expect(sim.showSheet).toBe(true);
    sim.setKey("KeyG", true);
    expect(sim.sheetTab).toBe("graphics");
    sim.setKey("KeyG", true);
    expect(sim.showSheet).toBe(false);
  });

  it("looks the same whatever the valley's weather and hour", () => {
    const look = (weather: string) => {
      const sim = entered(id);
      sim.weather = weather as typeof sim.weather;
      sim.cycleTick = weather === "clear" ? 600 : 4200;
      const fb = { fogR: 9, fogG: 9, fogB: 9 } as { mist?: unknown; giGain?: number; bloomWide?: number; glowFloor?: number };
      const grades: unknown[] = [];
      const r = Object.create(LittleFireRenderer.prototype, {
        sim: { value: sim }, fb: { value: fb }, post: { value: { setGrade: (_: unknown, g: unknown) => grades.push(g) } },
      });
      r.configurePost(9, 9, 9);
      return [fb, grades];
    };
    expect(look("mist")).toEqual(look("clear"));
  });

  it("lets a keeper's sky bolts fade, and a hurt hero's heart be heard", () => {
    const sim = newSim();
    startOnDay(sim, 13, "keeper");
    enter(sim, id);
    sim.performAction(sim.hero.x, sim.hero.y + 60);
    const [bolt] = sim.skyBolts;
    expect(bolt).toBeTruthy();
    let beats = 0;
    for (let i = 0; i < 120; i++) {
      sim.hero.hp = sim.hero.maxHp * 0.2;
      sim.step();
      beats += sim.events.filter(e => e === "heartbeat").length;
      sim.events.length = 0;
    }
    expect(sim.skyBolts).not.toContain(bolt);
    expect(beats).toBeGreaterThan(0);
  });
});

describe("What the review turned up", () => {
  it("never lets the hands cut the causeway where rocks already narrow it", () => {
    for (let k = 0; k < 24; k++) {
      const sim = entered("jotunheim"), realm = sim.realm!.rooms as Jotunheim, { y0, y1 } = realm.causeway;
      realm.reached = 4;
      const y = y0 + 40 + (k % 12) * ((y1 - y0 - 110) / 12);
      const x = [0, 12, -12, 24, -24, 36, -36].find(at => sim.canWalkTo(at, y, false, sim.surfaceZ(at, y)))!;
      Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
      const hands = realm as unknown as { breakAt(x: number, y: number): void };
      for (let blow = 0; blow < 25; blow++) hands.breakAt(((blow * 37 + k * 11) % 81) - 40, Math.max(y0 + 40, Math.min(y1 - 52, y + 38)));
      // Walk it in small steps, rocks and all.
      const seen = new Set([`${x},${y}`]), queue = [[x, y]];
      let across = false;
      for (const [px, py] of queue) {
        if (py > y1 - 34) { across = true; break; }
        for (const [dx, dy] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) {
          const nx = px + dx, ny = py + dy, at = `${nx},${ny}`, tile = sim.stage!.world.floor.get(caveTileKey(nx, ny));
          if (seen.has(at) || ny < y0 || !tile || !sim.canWalkTo(nx, ny, false, tile.z)) continue;
          seen.add(at);
          queue.push([nx, ny]);
        }
      }
      expect(across, `trial ${k}`).toBe(true);
    }
  });

  it("feeding Garmr leaves the pack bearer worth killing", () => {
    const sim = entered("helheim"), realm = sim.realm!.rooms as Helheim;
    skipTo(sim, 1);
    const foes = (realm as unknown as { foes: Map<unknown, unknown> }).foes;
    expect(foes.has(realm.bearer)).toBe(true);
    realm.boss = sim.spawnWaveEnemy("brute");
    foes.set(realm.boss, 3);
    (realm as unknown as { feed(): void }).feed();
    expect(foes.has(realm.boss)).toBe(false);
    expect(foes.has(realm.bearer)).toBe(true);
  });

  it("asks a whole ember of the hearth before the way down to Helheim opens", () => {
    for (const [fuel, open] of [[36, false], [44, false], [45, true]] as const) {
      const sim = newSim();
      startOnDay(sim, 13);
      sim.fire.lit = true;
      sim.fire.fuel = fuel;
      expect(sim.realmSystem.enterHelheim()).toBe(open);
      if (!open) expect(sim.fire.fuel).toBe(fuel);
    }
  });

  it("drops the Muspel Coal in on the valley's clock", () => {
    const sim = entered("muspelheim");
    for (let i = 0; i < 300; i++) { sim.hero.hp = sim.hero.maxHp; sim.realm!.ember = 5; sim.step(); }
    finish(sim);
    expect(sim.realmSystem.coalAt).toBeLessThanOrEqual(sim.t);
  });
});
