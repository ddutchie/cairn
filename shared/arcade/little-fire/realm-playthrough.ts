/** Shared by the route tests and the offline video recorder. Advance one sim tick per yield. */
import { caveBotStep } from "./autopilot";
import { BotPace } from "./bot-pace";
import { branchSpot, DREAM, REALM_BRANCHES, type RealmBranchId } from "./dream-camp";
import { equipFor } from "./loadout";
import type { HeroClass } from "./models";
import { RoomBot, type Side } from "./realm-bot";
import type { LittleFireSim } from "./sim";
import { HELHEIM_DAY } from "./systems/realm";

export function* playRealm(s: LittleFireSim, id: RealmBranchId | "helheim", hero: HeroClass = "melee", side: Side = -1, day = id === "helheim" ? HELHEIM_DAY : 13) {
  s.startGame(hero);
  s.day = day;
  // A realm is fought, so the hero goes in with the gear of the day.
  equipFor(s, day, "par");
  s.fire.fuel = 90;
  const rs = s.realmSystem;
  if (id === "helheim") {
    s.discoverCave();
    Object.assign(s.hero, s.caveEntrance!);
    yield "mouth";
    if (!s.enterCave()) throw Error("Cave closed");
    for (let i = 0; i < 36000 && s.cave && !s.canEnterHelheimFromCave; i++) {
      s.hero.hp = s.hero.maxHp; // The cave has its own tests.
      if (s.caveGearOpen) s.chooseCaveReward(0);
      else if (s.cave.cleared && s.helheimAltarSpot) s.moveTarget = s.helheimAltarSpot;
      else caveBotStep(s);
      yield "cave";
    }
    yield "altar";
    if (!s.enterHelheimFromCave()) throw Error("Could not descend");
    const bot = new RoomBot(side), pace = new BotPace();
    for (let i = 0; i < 60 * 240 && s.realm && !rs.helBargainOpen; i++) {
      pace.begin(s);
      bot.step(s);
      pace.end(s);
      yield "travel";
    }
    if (!s.realm) return;
    yield "bargain";
    if (!(["wood", "fire", "keep"] as const).some(choice => rs.chooseHelBargain(choice))) throw Error("Hel unreachable");
    return;
  }
  Object.assign(s.hero, rs.root!, { y: rs.root!.y - 20 });
  s.hero.z = s.surfaceZ(s.hero.x, s.hero.y);
  yield "root";
  if (!s.climbWorldTree()) throw Error("Root closed");
  function move(x: number, y: number) {
    const dx = x - s.hero.x, dy = y - s.hero.y;
    s.setKey("KeyD", dx > 1.5);
    s.setKey("KeyA", dx < -1.5);
    s.setKey("KeyW", dy > 1.5);
    s.setKey("KeyS", dy < -1.5);
  }
  /** Towards a spot, stepping sideways for a moment when a trunk or stone stops the hero. */
  let last = { x: 0, y: 0 }, around = 0;
  function walk(x: number, y: number) {
    const h = s.hero;
    if (Math.hypot(h.x - last.x, h.y - last.y) < 0.2) around = 14;
    last = { x: h.x, y: h.y };
    if (around-- > 0) move(h.x + (y - h.y), h.y - (x - h.x));
    else move(x, y);
  }
  for (let i = 0; i < 200 && !rs.atHearth; i++) {
    walk(DREAM.x, DREAM.y);
    yield "camp";
  }
  const shares = id === "muspelheim" ? 1 : 3;
  for (let n = 0; n < shares; n++) {
    if (!rs.interact()) throw Error("Hearth unavailable");
    move(s.hero.x, s.hero.y);
    yield "take";
  }
  const arch = branchSpot(REALM_BRANCHES.find(b => b.id === id)!);
  for (let i = 0; i < 400 && rs.nearBranch?.id !== id; i++) {
    walk(arch.x, arch.y);
    yield "approach";
  }
  if (rs.nearBranch?.id !== id) throw Error("Wrong arch");
  move(s.hero.x, s.hero.y);
  yield "arch";
  if (!rs.interact()) throw Error("Branch closed");
  const bot = new RoomBot(side), pace = new BotPace();
  move(s.hero.x, s.hero.y);
  for (let i = 0; i < 60 * 240 && s.realm; i++) {
    pace.begin(s);
    bot.step(s);
    pace.end(s);
    yield "travel";
  }
}
