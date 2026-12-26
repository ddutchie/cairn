/**
 * What a Little Fire system may read and do on the sim. `LittleFireSim` builds
 * one `SimCtx` and hands it to every system it owns (see `penguins.ts`).
 *
 * Each system names the slice it uses with `Pick<SimCtx, ...>`, so its
 * dependencies are listed in one place and a test can pass a small fake.
 * Grow this interface when a system needs something new; don't hand a system
 * the whole sim.
 *
 * State members are live getters (the sim replaces arrays and objects on a
 * new run), and services are bound to the sim. Call `rand()` exactly where
 * the inline code did, or every seeded world changes.
 */
import type { PlayerNews } from "../player";
import type { ParticleSystem } from "./particles";
import type { LittleFireSim } from "../sim";
// The system classes, named directly: reaching them through LittleFireSim
// is circular for TypeScript 6 (the mobile app's compiler).
import type { CaveMode } from "./cave";
import type { FireSystem } from "./fire";
import type { FoeSystem } from "./foes";
import type { ProjectileSystem } from "./projectiles";
import type { RealmSystem } from "./realm";
import type { RimSystem } from "./rim";
import type { SoundSystem } from "./soundscape";
import type { StageSystem } from "./stage";
import type { TripSystem } from "./trips";
import type { WandererSystem } from "./wanderers";

export interface SimCtx {
  // Members take their types from the sim, so a signature can't drift.
  readonly hero: LittleFireSim["hero"];
  /** The hero on this device: where sounds are heard from. `hero` may be a friend while they act. */
  readonly listener: LittleFireSim["hero"];
  /** Who hears what happens at (x, y): the listener, or whoever is nearer where two share the screen and its speakers. */
  earAt(x: number, y: number): LittleFireSim["hero"];
  /** Who is in the run, and whose turn it is: see `LittleFireSim.asPlayer`. */
  readonly players: LittleFireSim["players"];
  /** The player being worked on. */
  readonly me: LittleFireSim["me"];
  readonly asPlayer: LittleFireSim["asPlayer"];
  readonly asNearest: LittleFireSim["asNearest"];
  /** Nobody is left standing (alone, the hero is out of health). */
  readonly allDown: LittleFireSim["allDown"];
  readonly placeHeroes: LittleFireSim["placeHeroes"];
  /** Ask the group first, or go at once alone: see `TripSystem.together`. */
  readonly together: TripSystem["together"];
  readonly shared: LittleFireSim["shared"];
  readonly isLocal: LittleFireSim["isLocal"];
  readonly hearthEmber: ParticleSystem["hearthEmber"];
  readonly hearthSmoke: ParticleSystem["hearthSmoke"];
  readonly campSmoke: ParticleSystem["campSmoke"];
  readonly campEmber: ParticleSystem["campEmber"];
  readonly torchEmber: ParticleSystem["torchEmber"];
  readonly drift: ParticleSystem["drift"];
  readonly shotSpark: ParticleSystem["shotSpark"];
  readonly leap: ParticleSystem["leap"];
  readonly tell: (news: PlayerNews) => void;
  readonly heroDown: LittleFireSim["heroDown"];
  readonly eachPlayer: LittleFireSim["eachPlayer"];
  readonly eachStanding: LittleFireSim["eachStanding"];
  readonly turnToNearest: LittleFireSim["turnToNearest"];
  readonly turnToPrey: LittleFireSim["turnToPrey"];
  readonly turnToOwner: LittleFireSim["turnToOwner"];
  readonly turnBack: LittleFireSim["turnBack"];
  readonly groupRelicLevel: LittleFireSim["groupRelicLevel"];
  readonly wakeFallen: LittleFireSim["wakeFallen"];
  readonly fire: LittleFireSim["fire"];
  readonly tent: LittleFireSim["tent"];
  enemies: LittleFireSim["enemies"];
  readonly npcs: LittleFireSim["npcs"];
  rimNomad: LittleFireSim["rimNomad"];
  phase: LittleFireSim["phase"];
  readonly gustWarn: number;
  weather: LittleFireSim["weather"];
  snowCover: LittleFireSim["snowCover"];
  readonly calm: LittleFireSim["calm"];
  readonly t: LittleFireSim["t"];
  readonly events: LittleFireSim["events"];
  readonly pops: LittleFireSim["pops"];
  readonly particles: LittleFireSim["particles"];

  /** Gameplay RNG (seeded). */
  readonly rand: () => number;
  /** Sound-only RNG: never affects play, so it can be drawn freely. */
  readonly soundRand: () => number;
  readonly nextId: () => number;
  readonly soundAt: SoundSystem["soundAt"];
  readonly burst: LittleFireSim["particleSystem"]["spawnBurst"];
  readonly dust: LittleFireSim["particleSystem"]["spawnDust"];
  readonly addScore: LittleFireSim["addScore"];
  readonly isWater: LittleFireSim["isWater"];
  readonly isEnemyBlocked: LittleFireSim["isEnemyBlocked"];
  readonly surfaceZ: LittleFireSim["surfaceZ"];
  readonly riverCenterY: LittleFireSim["riverCenterY"];
  readonly weapon: LittleFireSim["weapon"];
  readonly heroClass: LittleFireSim["heroClass"];
  readonly scorches: LittleFireSim["scorches"];
  shockwaves: LittleFireSim["shockwaves"];
  readonly drops: LittleFireSim["drops"];
  readonly heroChopDamage: LittleFireSim["heroChopDamage"];
  treesChopped: LittleFireSim["treesChopped"];
  trees: LittleFireSim["trees"];
  cycleTick: LittleFireSim["cycleTick"];
  caveAttempted: LittleFireSim["caveMode"]["caveAttempted"];
  /** Installed by CaveMode so surface ticks can prepare the next visit. */
  prepareCave?: () => void;
  readonly discoverCave: LittleFireSim["discoverCave"];
  day: LittleFireSim["day"];
  edgeEvent: LittleFireSim["edgeEvent"];
  readonly spawnEdgeEvent: LittleFireSim["spawnEdgeEvent"];
  readonly banner: LittleFireSim["banner"];
  readonly tellStory: LittleFireSim["tellStory"];
  bossSpawnedTonight: LittleFireSim["bossSpawnedTonight"];
  waveBudget: LittleFireSim["waveBudget"];
  spawnTimer: LittleFireSim["spawnTimer"];
  waveClearedTonight: LittleFireSim["waveClearedTonight"];
  readonly upgrades: LittleFireSim["upgrades"];
  readonly endRun: LittleFireSim["endRun"];
  readonly spawnWaveEnemy: LittleFireSim["spawnWaveEnemy"];
  readonly spawnBoss: LittleFireSim["spawnBoss"];
  readonly heroLevel: LittleFireSim["heroLevel"];
  nightsSurvived: LittleFireSim["nightsSurvived"];
  caveEntrance: LittleFireSim["caveEntrance"];
  readonly helheimAltarSpot: LittleFireSim["helheimAltarSpot"];
  readonly syncUpgradeStats: LittleFireSim["syncUpgradeStats"];
  selectedItem: LittleFireSim["selectedItem"];
  relics: LittleFireSim["relics"];
  readonly relicStats: LittleFireSim["relicStats"];
  readonly relicLevel: LittleFireSim["relicLevel"];
  readonly torches: LittleFireSim["torches"];
  readonly relocateRimNomad: LittleFireSim["relocateRimNomad"];
  readonly masteredClasses: LittleFireSim["masteredClasses"];
  readonly armor: LittleFireSim["armor"];
  readonly armorGuard: number;
  readonly gearBurst: LittleFireSim["gearBurst"];
  readonly caveSightBonus: number;
  readonly caveTrapDamageMult: number;
  readonly gearClaimDay: number;
  readonly ownedEquipment: LittleFireSim["ownedEquipment"];
  readonly claimCaveGear: LittleFireSim["claimCaveGear"];
  readonly state: LittleFireSim["state"];
  readonly nearbyNpc: LittleFireSim["nearbyNpc"];
  readonly nearbyRimNomad: LittleFireSim["nearbyRimNomad"];
  readonly nearbyEdgeEvent: LittleFireSim["nearbyEdgeEvent"];
  readonly canWalkTo: LittleFireSim["canWalkTo"];
  shake: LittleFireSim["shake"];
  readonly hud: LittleFireSim["hud"];
  readonly W: LittleFireSim["W"];
  readonly H: LittleFireSim["H"];
  npcTrade: LittleFireSim["npcTrade"];
  nomadTrade: LittleFireSim["nomadTrade"];
  readonly keys: LittleFireSim["keys"];
  moveTarget: LittleFireSim["moveTarget"];
  readonly cancel: LittleFireSim["cancel"];
  npcUnlock: LittleFireSim["npcUnlock"];
  cozyMode: LittleFireSim["cozyMode"];
  campTopUps: LittleFireSim["campTopUps"];
  tradesMade: LittleFireSim["tradesMade"];
  readonly unlockForgedWeapon: LittleFireSim["unlockForgedWeapon"];
  readonly heroAttackDamage: LittleFireSim["heroAttackDamage"];
  readonly boons: LittleFireSim["boons"];
  readonly setRimNomadSay: RimSystem["setRimNomadSay"];
  readonly projectiles: LittleFireSim["projectiles"];
  readonly currentZone: LittleFireSim["currentZone"];
  readonly groundHeight: LittleFireSim["groundHeight"];
  readonly riverHalfWidth: LittleFireSim["riverHalfWidth"];
  readonly bridges: LittleFireSim["bridges"];
  readonly riverSide: LittleFireSim["riverSide"];
  edgeEventsClaimed: LittleFireSim["edgeEventsClaimed"];
  readonly rocks: LittleFireSim["rocks"];
  readonly decorBlockers: LittleFireSim["decorBlockers"];
  readonly babble: WandererSystem["babble"];
  readonly penguins: LittleFireSim["penguins"];
  cozyPenguinId: LittleFireSim["cozyPenguinId"];
  showMap: LittleFireSim["showMap"];
  showSheet: LittleFireSim["showSheet"];
  dragOrigin: LittleFireSim["dragOrigin"];
  dragCurrent: LittleFireSim["dragCurrent"];
  dragMoved: LittleFireSim["dragMoved"];
  readonly cave: CaveMode["cave"];
  /** What the camps say of the hero's last trip to a realm (`RealmSystem.campTalk`). */
  readonly campTalk: RealmSystem["campTalk"];
  /** How that trip ended: a new object for each trip. */
  readonly lastTrip: RealmSystem["lastTrip"];
  /** A climb up the World Tree in progress (see `realm.ts`). */
  readonly realm: RealmSystem["realm"];
  /** Heimdall's horn thins tonight's raid, and his word rides the dusk ticker. */
  readonly hornTonight: boolean;
  /** Whether Niflheim's Rime Resin slows tonight's hearth burn by 25%. */
  readonly rimeResinTonight: boolean;
  /** What Svartalfheim's Dwarf-forged Grate leaves of a blow to the hearth (1 without it). */
  readonly grateMult: number;
  readonly duskWord: () => void;
  /** Ratatoskr's gossip for the dawn ticker, from day 4 onward. */
  readonly dawnGossip: () => string | null;
  readonly cavePathOpen: CaveMode["cavePathOpen"];
  readonly zoneAt: LittleFireSim["zoneAt"];
  readonly animT: LittleFireSim["animT"];
  healFxT: LittleFireSim["healFxT"];
  readonly bridgeDeckAt: LittleFireSim["bridgeDeckAt"];
  readonly snowDepthAt: LittleFireSim["snowDepthAt"];
  /** The tile ground underfoot, a cavern's or a realm's; null on the surface. */
  readonly stage: LittleFireSim["stage"];
  readonly lineIsClear: StageSystem["lineIsClear"];
  readonly solidAt: StageSystem["solidAt"];
  readonly stepTraps: StageSystem["stepTraps"];
  readonly resetRoutes: StageSystem["resetRoutes"];
  readonly foeWaypoint: StageSystem["foeWaypoint"];
  /** Tiles shut off by closed gates, and a stamp that changes when one may have opened. */
  readonly closedGateTiles: () => ReadonlySet<number>;
  readonly gateStamp: () => string;
  readonly breakCavePot: LittleFireSim["caveMode"]["breakCavePot"];
  readonly damageEnemy: LittleFireSim["damageEnemy"];
  readonly foeShots: LittleFireSim["foeShots"];
  readonly strikeFire: LittleFireSim["fireSystem"]["strikeFire"];
  readonly shieldFire: LittleFireSim["stormSystem"]["shieldFire"];
  readonly projects: LittleFireSim["projects"];
  readonly zoneCenters: LittleFireSim["zoneCenters"];
  readonly village: LittleFireSim["village"];
  readonly villageDressing: LittleFireSim["villageDressing"];
  readonly villageHome: LittleFireSim["villageSystem"]["home"];
  readonly villageStage: LittleFireSim["villageStage"];
  readonly villageRaidBearing: LittleFireSim["villageSystem"]["raidBearing"];
  readonly climbingGuardian: LittleFireSim["caveMode"]["climbingGuardian"];
  readonly slayGuardian: LittleFireSim["caveMode"]["slayGuardian"];
  readonly guardian: LittleFireSim["caveMode"]["guardian"];
  readonly windbreak: LittleFireSim["windbreak"];
  readonly strikeHero: LittleFireSim["strikeHero"];
  readonly hasSkill: LittleFireSim["hasSkill"];
  readonly hasOath: LittleFireSim["hasOath"];
  readonly seed: LittleFireSim["seed"];
  readonly stepHero: LittleFireSim["stepHero"];
  readonly stepProjectiles: ProjectileSystem["stepProjectiles"];
  readonly stepEnemies: LittleFireSim["stepEnemies"];
  readonly stepEnemyCall: LittleFireSim["soundSystem"]["stepEnemyCall"];
  readonly stepSoundscape: LittleFireSim["soundSystem"]["stepSoundscape"];
  readonly stepWarnings: LittleFireSim["soundSystem"]["stepWarnings"];
  readonly stepParticles: LittleFireSim["particleSystem"]["stepParticles"];
  readonly stepSkyBolts: () => void;
  readonly caveEntrances: LittleFireSim["caveEntrances"];
  readonly suspendSurface: LittleFireSim["suspendSurface"];
  readonly damageToHero: FireSystem["damageToHero"];
  readonly knockHeroDown: LittleFireSim["knockHeroDown"];
  readonly spawnAmbushPack: FoeSystem["spawnAmbushPack"];
  readonly spawnDuskInterceptor: FoeSystem["spawnDuskInterceptor"];
  readonly spawnCampRaider: FoeSystem["spawnCampRaider"];
  readonly fireLightRadius: number;
  readonly addScorch: LittleFireSim["addScorch"];
  readonly bridgeWaypoint: LittleFireSim["bridgeWaypoint"];
  readonly cleared: LittleFireSim["cleared"];
  readonly crossesBridgeRail: LittleFireSim["crossesBridgeRail"];
  readonly damageToFire: LittleFireSim["fireSystem"]["damageToFire"];
  readonly deaths: LittleFireSim["deaths"];
  foesSlain: LittleFireSim["foesSlain"];
  hitstop: LittleFireSim["hitstop"];
  readonly isCaveEntranceBlocked: LittleFireSim["isCaveEntranceBlocked"];
  readonly launchFoeShot: LittleFireSim["projectileSystem"]["launchFoeShot"];
  readonly pushDrop: LittleFireSim["pushDrop"];
  readonly killShot: LittleFireSim["killShot"];
  readonly startCutaway: LittleFireSim["startCutaway"];
  meteorShown: LittleFireSim["meteorShown"];
  readonly slowMotion: LittleFireSim["slow"]["start"];
  readonly slowActive: boolean;
  readonly stepCaveBoss: LittleFireSim["caveMode"]["stepCaveBoss"];
  readonly stepFoeShots: LittleFireSim["projectileSystem"]["stepFoeShots"];
  readonly taskPool: LittleFireSim["taskPool"];
  readonly afterlife: LittleFireSim["afterlife"];
}
