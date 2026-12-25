/**
 * What a guest may ask the host to do for their hero. Each runs on the host as
 * that player, through the same method a button press on the host's own device
 * would use, so what is out of reach or cannot be paid for is refused there.
 */
import type { EquipmentId } from "../equipment";
import type { LittleFireSim } from "../sim";

/** `n` is the input the hero had taken when it was asked. */
export interface OrderMessage { n: number; name: string; args: unknown[] }

const isIndex = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= -1 && (v as number) < 16;

export const ORDERS = {
  enterCave: (sim: LittleFireSim) => { sim.enterCave(); },
  climb: (sim: LittleFireSim) => { sim.climbWorldTree(); },
  answer: (sim: LittleFireSim, yes: unknown) => { sim.trips.answer(yes === true); },
  turnBack: (sim: LittleFireSim) => { if (sim.cave) sim["openCaveExitConfirm"](); },
  lastWay: (sim: LittleFireSim) => { sim["takeLastWay"](); },
  feed: (sim: LittleFireSim) => { if (sim.canFeedFire) sim.feedFire(); },
  torch: (sim: LittleFireSim) => { if (sim.canPlaceTorch) sim.placeTorch(); },
  windbreak: (sim: LittleFireSim) => { if (sim.promptWindbreak) sim.buildWindbreak(); },
  boon: (sim: LittleFireSim) => { if (sim.nearbyEdgeEvent) sim.claimEdgeEvent(); },
  strike: (sim: LittleFireSim, x: unknown, y: unknown) => {
    if (Number.isFinite(x) && Number.isFinite(y)) sim.performAction(x as number, y as number);
    else sim.performAction();
  },
  trade: (sim: LittleFireSim, action: unknown) => {
    if (sim.nearbyNpc && (action === "upgrade" || action === "topup")) sim.tradeWithNpc(action, sim.nearbyNpc);
  },
  bargain: (sim: LittleFireSim) => { if (sim.nearbyRimNomad) sim.tradeWithRimNomad(sim.nearbyRimNomad); },
  reward: (sim: LittleFireSim, index: unknown) => { if (isIndex(index)) sim.chooseCaveReward(index); },
  equip: (sim: LittleFireSim, item: unknown) => { sim.equipItem(item as EquipmentId); },
  use: (sim: LittleFireSim) => { if (sim.realm) sim["realmSystem"].interact(); },
  share: (sim: LittleFireSim) => { if (sim.realm) sim["realmSystem"].returnShare(); },
  hel: (sim: LittleFireSim, choice: unknown) => {
    if (sim["realmSystem"].helBargainOpen && (choice === "wood" || choice === "fire" || choice === "keep")) sim["realmSystem"].chooseHelBargain(choice);
  },
  /** Done reading what holds the group. */
  ready: (sim: LittleFireSim) => { if (sim.storyCard && sim.storyCard.kind !== "lore") sim.dismissStoryCard(); },
  oath: (sim: LittleFireSim, index: unknown) => { if (isIndex(index)) sim.swearOath(index); },
};
export type OrderName = keyof typeof ORDERS;
