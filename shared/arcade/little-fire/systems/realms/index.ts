/** The World Tree's realms built of rooms, and who guards them. */
import type { CaveBossProfile } from "../../cave-boss";
import type { RealmPlan } from "../realm-rooms";
import { BIFROST, GREAT_SNUFFER } from "./bifrost";
import { GARMR, HELHEIM } from "./helheim";
import { JOTUN, JOTUNHEIM } from "./jotunheim";
import { MUSPELHEIM, SURTR } from "./muspelheim";
import { BROOD, NIFLHEIM } from "./niflheim";
import { SVARTALFHEIM, UNFINISHED } from "./svartalfheim";

export const ROOM_REALMS = { svartalfheim: SVARTALFHEIM, muspelheim: MUSPELHEIM, jotunheim: JOTUNHEIM, niflheim: NIFLHEIM, helheim: HELHEIM, bifrost: BIFROST } satisfies Record<string, RealmPlan>;

export const REALM_BOSSES: readonly CaveBossProfile[] = [UNFINISHED, SURTR, JOTUN, BROOD, GARMR, GREAT_SNUFFER];
