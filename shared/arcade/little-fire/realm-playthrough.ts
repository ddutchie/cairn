/** Shared by the route tests and the offline video recorder. Advance one sim tick per yield. */
import { caveBotStep } from "./autopilot";
import { bTrail, branchSpot, bridgePoint, DREAM, HOLES, REALM_BRANCHES, type RealmBranchId } from "./bifrost";
import { equipFor } from "./loadout";
import { hCenterX, hTrail } from "./helheim";
import { GIANTS, jTrail, jCenterX } from "./jotunheim";
import type { HeroClass } from "./models";
import { mCenterX, mTrail } from "./muspelheim";
import { nCenterX, nTrail } from "./niflheim";
import type { Side, Trail } from "./realm-trail";
import { RoomBot } from "./realm-bot";
import type { LittleFireSim } from "./sim";
import { HELHEIM_DAY } from "./systems/realm";
import { ROOM_REALMS } from "./systems/realms";

export function* playRealm(s: LittleFireSim, id: RealmBranchId | "helheim", hero: HeroClass = "melee", side: Side = -1, day = id === "helheim" ? HELHEIM_DAY : 13) {
  s.startGame(hero);
  s.day = day;
  // A realm of rooms is fought, so the hero goes in with the gear of the day.
  if (id in ROOM_REALMS) equipFor(s, day, "par");
  s.fire.fuel = 90;
  const rs = s.realmSystem;
  const trails: Partial<Record<typeof id, Trail>> = { muspelheim: mTrail, helheim: hTrail, niflheim: nTrail, jotunheim: jTrail, bifrost: bTrail };
  const trail = trails[id];
  function steer(y: number, x: number) {
    if (!trail || y < trail.start - 45 || y > trail.end + 28) return x;
    return trail.mid(y, side);
  }
  if (id === "helheim") {
    s.hero.maxHp = s.hero.hp = 5000; // Isolate traversal from combat balance.
    s.discoverCave();
    Object.assign(s.hero, s.caveEntrance!);
    yield "mouth";
    if (!s.enterCave()) throw Error("Cave closed");
    for (let i = 0; i < 36000 && s.cave && !s.canEnterHelheimFromCave; i++) {
      if (s.caveGearOpen) s.chooseCaveReward(0);
      else if (s.cave.cleared && s.helheimAltarSpot) s.moveTarget = s.helheimAltarSpot;
      else caveBotStep(s);
      yield "cave";
    }
    yield "altar";
    if (!s.enterHelheimFromCave()) throw Error("Could not descend");
    s.setKey("KeyW", true);
    for (let i = 0; i < 1200 && !rs.helBargainOpen; i++) {
      const dx = steer(s.hero.y + 6, hCenterX(s.hero.y + 6)) - s.hero.x;
      s.setKey("KeyA", dx < -1.5);
      s.setKey("KeyD", dx > 1.5);
      yield "descent";
    }
    yield "bargain";
    if (!rs.chooseHelBargain(side === -1 ? "wood" : "fire")) throw Error("Hel unreachable");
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
  for (let i = 0; i < 60 && s.hero.x < DREAM.x - 2; i++) {
    move(DREAM.x, DREAM.y);
    yield "camp";
  }
  const shares = id === "muspelheim" ? 1 : 3;
  for (let n = 0; n < shares; n++) {
    if (!rs.interact()) throw Error("Hearth unavailable");
    move(s.hero.x, s.hero.y);
    yield "take";
  }
  const arch = branchSpot(REALM_BRANCHES.find(b => b.id === id)!);
  for (let i = 0; i < 120 && rs.nearBranch?.id !== id; i++) {
    move(arch.x, arch.y);
    yield "approach";
  }
  if (rs.nearBranch?.id !== id) throw Error("Wrong arch");
  move(s.hero.x, s.hero.y);
  yield "arch";
  if (id !== "bifrost" && !rs.interact()) throw Error("Branch closed");
  if (s.realm?.rooms) {
    // A realm of rooms is played, not walked: the bot fights its way through.
    const bot = new RoomBot(side);
    move(s.hero.x, s.hero.y);
    for (let i = 0; i < 60 * 240 && s.realm; i++) {
      bot.step(s);
      yield "travel";
    }
    return;
  }
  if (id === "jotunheim") rs.interact();
  for (let i = 0; i < 2600 && s.realm; i++) {
    const y = s.hero.y, ahead = y + 6;
    let x: number;
    switch (id) {
      case "bifrost": {
        const gap = HOLES.find(h => y >= h.y0 - 32 && y <= h.y1 + 5);
        x = bridgePoint(ahead).x + (gap ? gap.lo < -6 ? 8 : -8 : 0);
        break;
      }
      case "muspelheim":
        if (s.realm.ember > 27) rs.interact();
        x = mCenterX(ahead);
        break;
      case "jotunheim": {
        const g = GIANTS.find(g => Math.abs(y - g.y) < 81);
        x = jCenterX(ahead) - (g ? Math.sign(g.lat) * 30 : 0);
        break;
      }
      case "niflheim": x = nCenterX(ahead); break;
      default: throw Error(`No route through ${id}`);
    }
    move(steer(ahead, x), ahead);
    yield "travel";
  }
}
