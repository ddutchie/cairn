/**
 * The day and night cycle: moving through its phases, the weather and snow that
 * come with them, and each night's waves and boss. The clock's state stays on
 * the sim, which the renderer, saves and a cave expedition all read.
 */
import { TRAILCOAT_DAY } from "../equipment";
import { bySize, GROUP_BURN, GROUP_CROWD, GROUP_RAIDERS } from "../group";
import { CINDER_TRIAL_NIGHT, raidersForNight, SURVIVE_NIGHTS } from "../night-waves";
import type { DayPhase } from "../sim";
import { isGusty, isRainy, isSnowy, weatherBurn, weatherForDay } from "../weather";
import { dawnLine, GUARDIAN_NIGHT, hasBossTonight, nightBanner } from "../acts";
import { caveBossFor } from "../cave-boss";
import { BURN_DAY, BURN_NIGHT, CYCLE_FRAMES, DUSK_FRAC, NIGHT_FRAC } from "../tuning";
import { DARK_NIGHTS_RAIDERS, HUNGRY_FIRE_BURN } from "../oaths";
import { AURORA_RAIDERS } from "../tuning";
import { auroraTonight } from "../weather";
import { SLOW_COAL } from "../relics";
import { HORN_RAIDERS, RIME_RESIN_BURN } from "./realm";
import type { SimCtx } from "./ctx";

export type ClockCtx = Pick<SimCtx,
  | "addScore" | "banner" | "tellStory" | "bossSpawnedTonight" | "burst" | "caveAttempted" | "caveEntrance" | "relicLevel" | "relicStats"
  | "cycleTick" | "day" | "deaths" | "hasOath" | "prepareCave" | "discoverCave" | "edgeEvent" | "endRun" | "enemies" | "events" | "fire" | "fireLightRadius" | "hero" | "players" | "eachPlayer" | "eachStanding" | "groupRelicLevel" | "wakeFallen"
  | "heroClass" | "heroLevel" | "masteredClasses" | "nightsSurvived" | "npcs" | "particles" | "phase" | "rand"
  | "relocateRimNomad" | "selectedItem" | "shockwaves" | "slowActive" | "snowCover" | "spawnBoss" | "spawnCampRaider" | "spawnDuskInterceptor" | "spawnEdgeEvent"
  | "spawnTimer" | "spawnWaveEnemy" | "syncUpgradeStats" | "t" | "torches" | "upgrades" | "waveBudget"
  | "waveClearedTonight" | "weather" | "windbreak" | "guardian" | "villageRaidBearing" | "seed" | "hornTonight" | "rimeResinTonight" | "duskWord" | "dawnGossip">;

export class ClockSystem {
  private campRaidTonight = false;

  constructor(private readonly ctx: ClockCtx) {}

  /** Tonight's raiders, a third more under the Dark Nights oath. */
  private raiders(): number {
    let n = raidersForNight(this.ctx.day);
    if (auroraTonight(this.ctx.seed, this.ctx.day, this.ctx.weather)) n = Math.max(1, Math.round(n * AURORA_RAIDERS));
    if (this.ctx.hasOath("dark-nights")) n = Math.round(n * DARK_NIGHTS_RAIDERS);
    if (this.ctx.hornTonight) n = Math.max(1, Math.round(n * HORN_RAIDERS));
    const size = this.ctx.players.length;
    if (size > 1) return Math.round(n * bySize(GROUP_RAIDERS, size));
    return this.ctx.heroClass === "keeper" ? n * 2 : n;
  }

  /** Jump the clock to a phase (debug inspection). */
  setPhase(p: DayPhase): void {
    this.ctx.phase = p;
    this.ctx.cycleTick = p === "day" ? 0 : p === "dusk" ? Math.floor(CYCLE_FRAMES * (DUSK_FRAC + NIGHT_FRAC) / 2) : Math.floor(CYCLE_FRAMES * (NIGHT_FRAC + 0.94) / 2);
    this.ctx.events.push(p === "night" ? "sting-night" : p === "dusk" ? "sting-dusk" : "sting-dawn");
  }

  /** Cycle day -> dusk -> night for inspection. */
  cyclePhase(): void {
    this.setPhase(this.ctx.phase === "day" ? "dusk" : this.ctx.phase === "dusk" ? "night" : "day");
  }

  /** Night 9 with the guardian alive: it is coming up out of the cavern. */
  private get guardianRising(): boolean {
    return this.ctx.day === GUARDIAN_NIGHT && !this.ctx.guardian?.defeated;
  }

  private get guardianName(): string {
    const g = this.ctx.guardian;
    return g ? caveBossFor(g.seed).name.toUpperCase() : "CAVERN GUARDIAN";
  }

  stepClock(): void {
    this.ctx.cycleTick++;
    const f = this.ctx.cycleTick / CYCLE_FRAMES;
    const nextPhase: DayPhase = f < DUSK_FRAC ? "day" : f < NIGHT_FRAC ? "dusk" : "night";

    if (this.ctx.cycleTick === 300 && !this.ctx.caveAttempted) {
      this.ctx.discoverCave();
    }

    this.ctx.prepareCave?.();

    if (this.ctx.day >= 2 && this.ctx.cycleTick === 650 && !this.ctx.edgeEvent) {
      this.ctx.spawnEdgeEvent();
    }

    if (nextPhase !== this.ctx.phase) {
      this.ctx.phase = nextPhase;
      this.ctx.events.push(nextPhase === "night" ? "sting-night" : nextPhase === "dusk" ? "sting-dusk" : "sting-dawn");
      if (nextPhase === "dusk") {
        let caughtOut = false;
        this.ctx.eachStanding(() => {
          const distFromFire = Math.hypot(this.ctx.hero.x - this.ctx.fire.x, this.ctx.hero.y - this.ctx.fire.y);
          if (this.ctx.day < 2 || distFromFire <= Math.max(150, this.ctx.fireLightRadius + 40)) return;
          caughtOut = true;
          this.ctx.spawnDuskInterceptor();
        });
        if (this.guardianRising) this.ctx.banner(`DUSK · THE ${this.guardianName} IS CLIMBING OUT`, "#ff6b4a");
        else if (caughtOut) this.ctx.banner("DUSK AMBUSH · RUN FOR THE FIRE!", "#ff9e44");
        else if (isGusty(this.ctx.weather)) this.ctx.banner(`DUSK · A ${this.ctx.weather === "blizzard" ? "BLIZZARD" : "STORM"} IS COMING · BUILD A WINDBREAK`, "#8fb8ff");
        else this.ctx.banner("DUSK FALLS · HEAD BACK & STOKE THE FIRE", "#ffb347");
        this.ctx.duskWord();
      } else if (nextPhase === "night") {
        this.ctx.edgeEvent = null;
        this.ctx.bossSpawnedTonight = false;
        this.campRaidTonight = false;
        if (!this.ctx.fire.lit) {
          this.ctx.fire.lit = true;
          this.ctx.fire.fuel = 28;
        }
        this.ctx.waveBudget = this.raiders();
        this.ctx.spawnTimer = 25;
        this.ctx.waveClearedTonight = false;
        const aurora = !this.guardianRising && auroraTonight(this.ctx.seed, this.ctx.day, this.ctx.weather);
        this.ctx.banner(this.guardianRising ? `NIGHT ${this.ctx.day} · THE ${this.guardianName} COMES FOR THE FIRE`
          : aurora ? `${nightBanner(this.ctx.day, !!this.ctx.guardian?.defeated)} · THE NORTHERN LIGHTS: A CALMER NIGHT`
          : nightBanner(this.ctx.day, !!this.ctx.guardian?.defeated), aurora ? "#8dffc8" : "#ff4d6d");
      }
    }

    // Accumulate snow during snowfall; rain washes it away quickly, sun melts it slowly
    if (isSnowy(this.ctx.weather)) {
      this.ctx.snowCover = Math.min(1, this.ctx.snowCover + 1 / 900);
    } else if (isRainy(this.ctx.weather)) {
      this.ctx.snowCover = Math.max(0, this.ctx.snowCover - 1 / 420);
    } else if (this.ctx.snowCover > 0) {
      this.ctx.snowCover = Math.max(0, this.ctx.snowCover - (this.ctx.phase === "day" ? 1 / 1800 : 1 / 3600));
    }

    // Fire fuel burn (scales up each day as nights grow colder + weather squalls/snow; reduced by Hearthkeeper pitch resin)
    if (this.ctx.fire.lit) {
      const burnMult = Math.max(0.45, 1 - this.ctx.upgrades.hearth * 0.16);
      const dayChill = Math.min(2.15, 1 + (this.ctx.day - 1) * 0.10);
      const weatherMult = weatherBurn(this.ctx.weather, !!this.ctx.windbreak);
      const oath = this.ctx.hasOath("hungry-fire") ? HUNGRY_FIRE_BURN : 1;
      const coal = SLOW_COAL[this.ctx.groupRelicLevel("slow-coal")];
      const resin = this.ctx.rimeResinTonight ? RIME_RESIN_BURN : 1;
      const rate = (this.ctx.phase === "night" ? BURN_NIGHT : BURN_DAY) * dayChill * weatherMult * burnMult * oath * coal * resin * bySize(GROUP_BURN, this.ctx.players.length);
      this.ctx.fire.fuel = Math.max(0, this.ctx.fire.fuel - rate);
      this.ctx.fire.level = this.ctx.fire.fuel >= 85 ? 3 : this.ctx.fire.fuel >= 45 ? 2 : 1;
      if (this.ctx.fire.stoked > 0) this.ctx.fire.stoked--;
      const fire = this.ctx.fire;
      fire.lowFuel = fire.fuel < (fire.lowFuel ? 30 : 25);
      if (this.ctx.fire.hitNotice > 0) this.ctx.fire.hitNotice--;
      if (this.ctx.fire.hurtTimer > 0) this.ctx.fire.hurtTimer--;

      if ((this.ctx.t & 1) === 0) {
        this.ctx.particles.push({
          x: this.ctx.fire.x + (this.ctx.rand() - 0.5) * 7,
          y: this.ctx.fire.y + (this.ctx.rand() - 0.5) * 7,
          z: 4,
          vx: (this.ctx.rand() - 0.5) * 0.25,
          vy: (this.ctx.rand() - 0.5) * 0.25,
          vz: 0.65 + this.ctx.rand() * 0.55,
          size: this.ctx.fire.level >= 2 ? 3 : 2,
          color: this.ctx.rand() < 0.45 ? "#fff2a0" : this.ctx.rand() < 0.8 ? "#ff9e44" : "#ff5232",
          life: 22,
          maxLife: 22,
          kind: "ember", hearth: true,
        });
      }

      // Steam when rain or snow hits the fire, smoke when it burns low
      const steamy = isRainy(this.ctx.weather) || (isSnowy(this.ctx.weather) && (this.ctx.t & 15) === 0);
      if ((steamy || this.ctx.fire.fuel < 20) && (this.ctx.t & 7) === 0) {
        this.ctx.particles.push({
          x: this.ctx.fire.x + (this.ctx.rand() - 0.5) * 10,
          y: this.ctx.fire.y + (this.ctx.rand() - 0.5) * 10,
          z: 10,
          vx: (this.ctx.rand() - 0.5) * 0.2,
          vy: (this.ctx.rand() - 0.5) * 0.2,
          vz: 0.7 + this.ctx.rand() * 0.4,
          size: 3,
          color: steamy ? "#c8d8ea" : "#5a5a62",
          life: 60,
          maxLife: 60,
          kind: "smoke", hearth: true,
        });
      }

      if (this.ctx.fire.fuel <= 0) {
        this.ctx.endRun("THE LITTLE FIRE WENT OUT", "fire");
        return;
      }
    }

    if (this.ctx.phase === "night" && this.ctx.waveBudget > 0) {
      if (--this.ctx.spawnTimer <= 0) {
        const active = this.ctx.enemies.reduce((count, e) => count + Number(e.hp > 0 && !e.isBoss), 0);
        const keeper = this.ctx.heroClass === "keeper";
        const capacity = (keeper ? 11 : 5) + Math.min(3, Math.floor(this.ctx.day / 3)) + bySize(GROUP_CROWD, this.ctx.players.length) - active;
        if (capacity <= 0) {
          this.ctx.spawnTimer = keeper ? 14 : 24;
        } else {
          const rolled = keeper ? 4 + Number(this.ctx.rand() < 0.5)
            : this.ctx.day <= 2 ? 1 + Number(this.ctx.rand() < 0.45) : 2 + Number(this.ctx.day >= 6 && this.ctx.rand() < 0.42);
          const pack = Math.min(this.ctx.waveBudget, rolled, capacity);
          const bearing = this.ctx.villageRaidBearing() ?? this.ctx.rand() * Math.PI * 2;
          if (this.ctx.waveBudget === this.raiders()) this.ctx.events.push("sting-wave");
          for (let k = 0; k < pack; k++) this.ctx.spawnWaveEnemy(undefined, bearing);
          this.ctx.waveBudget -= pack;
          // A bigger wave comes faster, so it still fits in the night.
          const baseCd = Math.round(Math.max(111, 168 - this.ctx.day * 5) / bySize(GROUP_RAIDERS, this.ctx.players.length));
          this.ctx.spawnTimer = keeper ? Math.round(baseCd * 0.55) : baseCd;
          if (!this.ctx.bossSpawnedTonight && hasBossTonight(this.ctx.day, !!this.ctx.guardian?.defeated) && this.ctx.waveBudget <= Math.floor(this.raiders() * 0.79)) {
            this.ctx.bossSpawnedTonight = true;
            const boss = this.ctx.spawnBoss();
            this.ctx.spawnWaveEnemy("imp", Math.atan2(boss.y, boss.x) + 0.45);
            if (keeper) {
              // Twin Titan for Hearth Keeper (ordinary Titan even on guardian nights, placed on valid ground opposite the first).
              this.ctx.spawnBoss({ allowGuardian: false, preferAngle: Math.atan2(-boss.y, -boss.x) });
              this.ctx.banner("TWIN TITANS APPROACH!", "#ffe066");
            }
            this.ctx.spawnTimer += keeper ? 95 : 145;
          } else if (!this.campRaidTonight && this.ctx.day >= 5 && !hasBossTonight(this.ctx.day, !!this.ctx.guardian?.defeated) && this.ctx.waveBudget <= Math.floor(this.raiders() * 0.65)) {
            const target = this.ctx.npcs.find((n) => n.discovered && n.level > 0 && n.stackFuel > 15);
            if (target) {
              this.campRaidTonight = true;
              this.ctx.spawnCampRaider(target.id, target.fireX, target.fireY);
              this.ctx.banner(`EMBER THIEF AT ${target.name}'S CAMP!`, "#ff9a3d");
            }
          }
        }
      }
    }

    if (this.ctx.phase === "night" && this.ctx.waveBudget <= 0 && !this.ctx.waveClearedTonight && !this.ctx.enemies.some(e => e.hp > 0)) {
      this.ctx.waveClearedTonight = true;
      this.ctx.events.push("sting-cleared");
    }

    // Let an active kill-shot or night-end slow motion finish before dawn clears the field and opens an act card.
    if (this.ctx.cycleTick >= CYCLE_FRAMES && this.ctx.slowActive) {
      this.ctx.cycleTick = CYCLE_FRAMES - 1;
      return;
    }

    if (this.ctx.cycleTick >= CYCLE_FRAMES) {
      this.ctx.cycleTick = 0;
      this.ctx.phase = "day";
      const oldLevel = this.ctx.heroLevel;
      this.ctx.nightsSurvived++;
      this.ctx.day++;
      this.ctx.caveEntrance = null;
      this.ctx.caveAttempted = false;
      this.ctx.discoverCave(false);
      if (this.ctx.heroLevel !== oldLevel) this.ctx.syncUpgradeStats();

      this.ctx.addScore(150 * this.ctx.nightsSurvived + Math.round(this.ctx.fire.fuel));
      this.ctx.wakeFallen();
      this.ctx.eachPlayer(() => { this.ctx.hero.hp = Math.min(this.ctx.hero.maxHp, this.ctx.hero.hp + 35 + this.ctx.relicStats.heal); });

      for (const e of this.ctx.enemies) {
        this.ctx.burst(e.x, e.y, e.z + 8, "#fff2a0", 6);
        if (e.hp > 0 && !e.nest) {
          this.ctx.deaths.push({ id: e.id, kind: e.kind, kx: 0, ky: 0, boss: !!(e.isBoss || e.caveBoss || e.guardian) });
          if (this.ctx.deaths.length > 16) this.ctx.deaths.shift();
        }
      }
      this.ctx.enemies = [];
      this.ctx.shockwaves = [];
      this.ctx.bossSpawnedTonight = false;
      // Age portable Camp Torches at dawn (each burns for 2 nights)
      for (let i = this.ctx.torches.length - 1; i >= 0; i--) {
        if (--this.ctx.torches[i].nightsLeft <= 0) this.ctx.torches.splice(i, 1);
      }

      // Roll daily weather (4-day cycle: clear -> breeze -> snow -> squall, storms later) & move Bram to a fresh outer quadrant
      this.ctx.weather = weatherForDay(this.ctx.day);
      this.ctx.relocateRimNomad();

      // The day's line of the run's story follows the dawn news; open mornings carry Ratatoskr's gossip.
      const story = dawnLine(this.ctx.day, !!this.ctx.guardian?.defeated) ?? this.ctx.dawnGossip();
      // It gets its own line under the banner, so a later event banner cannot cut it off.
      if (story) this.ctx.tellStory(story);
      if (this.ctx.nightsSurvived === SURVIVE_NIGHTS) {
        this.ctx.events.push("win", "sting-victory");
        this.ctx.banner("SIX NIGHTS · HEARTH WARD UNLOCKED! (+500)", "#8dff9a");
        this.ctx.addScore(500);
      } else if (this.ctx.nightsSurvived === CINDER_TRIAL_NIGHT) {
        this.ctx.masteredClasses.add(this.ctx.heroClass);
        this.ctx.events.push("win", "sting-victory");
        this.ctx.banner("TWELVE NIGHTS · THE CINDER TRIAL IS OVER! (+1000)", "#ffe49e");
        this.ctx.addScore(1000);
      } else if (this.ctx.nightsSurvived === 1) {
        this.ctx.events.push("sting-level");
        this.ctx.banner("DAWN · HERO LEVEL 2", "#ffe49e");
      } else if (this.ctx.day === TRAILCOAT_DAY) {
        this.ctx.events.push("sting-level");
        this.ctx.banner("TRAILCOAT UNLOCKED IN HERO", "#ffe49e");
      } else if (this.ctx.heroLevel !== oldLevel) {
        this.ctx.events.push("sting-level");
        this.ctx.banner(`DAWN · HERO LEVEL ${this.ctx.heroLevel}`, "#ffe49e");
      } else {
        this.ctx.events.push("sting-dawn");
        const wNote =
          this.ctx.weather === "blizzard"
            ? " · BLIZZARD (BUILD A WINDBREAK)"
            : this.ctx.weather === "mist"
            ? " · MIST (FOES COME CLOSE)"
            : this.ctx.weather === "storm"
            ? " · STORM (BUILD A WINDBREAK)"
            : this.ctx.weather === "squall"
            ? " · RAIN SQUALL (+BURN)"
            : this.ctx.weather === "snow"
              ? " · SNOWFALL (+CHILL)"
              : this.ctx.weather === "breeze"
                ? " · AUTUMN WIND"
                : "";
        const wCol = isSnowy(this.ctx.weather) ? "#d6ecff" : isRainy(this.ctx.weather) ? "#8fb8ff" : "#a8f4e8";
        this.ctx.banner(`DAWN · DAY ${this.ctx.day}${wNote}`, wCol);
      }
    }
  }
}
