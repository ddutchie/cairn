/**
 * What the game sounds like from where the hero stands: placed cues with their
 * gain, pan and muffling, the ambience beds, distant calls and warnings, and the
 * room acoustics the hosts and renderer ask for. Sound draws from its own RNG,
 * so nothing here moves the seeded gameplay.
 */
import { type AcousticEcho, type AcousticProbe, type AcousticReflection, type AcousticSpace, isReflectiveImpact, MAX_ECHO_MS, remainingEchoDelay } from "../../pixel/acoustics";
import type { AmbienceLevels } from "../../pixel/ambience";
import { arcadeFx } from "../../pixel/fx-settings";
import { clamp } from "../../pixel/kinds";
import type { Helheim } from "./realms/helheim";
import type { Niflheim } from "./realms/niflheim";
import type { Muspelheim } from "./realms/muspelheim";
import { FOLEY } from "../foley";
import { cuePriority, TAKES, type LittleFireCue } from "../../pixel/sound";
import { CAVE_STEP } from "../cave-relief";
import { CAVE_TILE, caveTileKey, CRYPT_FROM } from "../cave";
import { nearbyCaveScenery } from "../cave-scenery";
import { FOES } from "../foes";
import type { Enemy } from "../sim";
import { nextAmbientCall, type AmbientCall } from "../soundscape";
import { isGusty, isRainy, isSnowy, SNOW_LINE } from "../weather";
import { CLEARING_R } from "./village";
import { localsAt } from "./residents";
import { actForDay } from "../acts";
import type { SimCtx } from "./ctx";
import { computeMusicLevels, type MusicLevels } from "./music";

/** A weapon reflection goes stale after this many sim ticks without a new measurement (about 350 ms). */
const REFLECTION_TICKS = 21;

export type SoundCtx = Pick<SimCtx,
  | "realm" | "cycleTick" | "armor" | "heroClass" | "trees" | "village" | "afterlife" | "animT" | "bridgeDeckAt" | "cave" | "cavePathOpen" | "cozyMode" | "currentZone" | "day" | "enemies" | "events"
  | "fire" | "hero" | "listener" | "isLocal" | "closedGateTiles" | "stage" | "isWater" | "npcUnlock" | "npcs" | "phase" | "rimNomad" | "riverCenterY" | "rocks"
  | "snowDepthAt" | "soundRand" | "state" | "surfaceZ" | "t" | "torches" | "villageDressing" | "villageHome" | "villageStage" | "weather" | "zoneAt">;

/**
 * What a ray-tracing renderer heard around the hero (the native Metal renderer's nativeHearing):
 * which spots of an n × n grid are cut off from the hero by rock, and the kind of space the rays
 * measured. Sound only: muffling and reverb, never gameplay. Older than a second is ignored.
 */
export interface TracedHearing {
  originX: number;
  originY: number;
  spacing: number;
  n: number;
  /** 1 where rock lies between the hero and that spot, row-major from the origin. */
  blocked: Uint8Array;
  space?: AcousticSpace;
  at: number;
}

export class SoundSystem {
  /** Set by renderers that can trace (see TracedHearing); otherwise the checks below are used. */
  traced?: TracedHearing;

  private freshTraced(): TracedHearing | undefined {
    const t = this.traced;
    return t && Date.now() - t.at < 1000 ? t : undefined;
  }

  constructor(private readonly ctx: SoundCtx) {}

  readonly soundCues: LittleFireCue[] = [];
  cueStats = { peak: 0, full: 0, distant: 0, last: "" };
  /** Debug: the last sounds played (only while the sound-cue overlay is on), newest last. */
  readonly debugLog: { event: string; x: number; y: number; gain: number; muffle: number; blocked: boolean; at: number }[] = [];

  private nextAmbientCallAt = 240;
  private previousCall?: AmbientCall;

  nextEnemyCall = 0;
  private readonly voiceTakes = new Map<string, number>();
  private lastCaller?: Enemy["kind"];

  soundAt(event: LittleFireCue["event"], source: { x: number; y: number; z?: number }, level = 1): void {
    const { x, y } = source;
    const distance = Math.hypot(x - this.ctx.listener.x, y - this.ctx.listener.y);
    if (distance >= 240) {
      this.cueStats.distant++;
      return;
    }
    // Reserve eight slots for gameplay and displace a low-priority cue
    // when a warning arrives after a full batch of combat hits.
    if (this.soundCues.length >= 48 || (event.startsWith("amb-") && this.soundCues.length >= 40)) {
      const priority = cuePriority(event);
      const victim = priority >= 2 ? this.soundCues.findIndex(c => cuePriority(c.event) < priority) : -1;
      this.cueStats.full++;
      this.cueStats.last = victim < 0 ? event : this.soundCues[victim].event;
      if (victim < 0) return;
      this.soundCues.splice(victim, 1);
    }
    if (event.startsWith("amb-wound-")) {
      if (this.ctx.animT < this.nextWound || this.ctx.animT < this.hushUntil) return;
      this.nextWound = this.ctx.animT + 21;
    }
    const blocked = this.soundObstructed(x, y);
    const warning = event.startsWith("foe-") && event.endsWith("-tell");
    // Special attacks such as a bat dive have their own timers.
    if (warning) {
      this.hushUntil = this.ctx.animT + 45;
      this.alert = undefined;
      this.nextEnemyCall = Math.max(this.nextEnemyCall, this.hushUntil);
    }
    const foe = event.startsWith("foe-");
    const falloff = 1 - distance / (foe ? 340 : 280);
    const gain = level * (warning ? Math.max(0.44, falloff * (blocked ? 0.64 : 1))
      : falloff * (blocked ? 0.45 : 1));
    // Air takes the top end off far sounds; rock in the way takes more.
    const muffle = clamp(distance / 240 * 0.45 + (blocked ? 0.5 : 0), 0, 1);
    const dx = clamp((x - this.ctx.listener.x) / 240, -1, 1);
    const dy = clamp((y - this.ctx.listener.y) / 240, -1, 1);
    const dz = source.z !== undefined ? clamp((source.z - this.ctx.listener.z) / 120, -1, 1) : 0;
    const cue: LittleFireCue = { event, x, y, gain, pan: this.soundPan(x, y), muffle, dx, dy, dz };
    if (event.startsWith("foe-ambient-") || event in FOLEY || event.startsWith("voice-")) {
      cue.take = this.voiceTakes.get(event) ?? 0;
      this.voiceTakes.set(event, (cue.take + 1) % TAKES);
    }
    this.soundCues.push(cue);
    this.cueStats.peak = Math.max(this.cueStats.peak, this.soundCues.length);
    if (arcadeFx().debugSounds) {
      this.debugLog.push({ event, x, y, gain, muffle, blocked, at: Date.now() });
      if (this.debugLog.length > 40) this.debugLog.shift();
    }
    if (isReflectiveImpact(event) && (arcadeFx().acoustics || arcadeFx().debug3d === "acoustics")) {
      this.impactProbe = {
        source: [x, y, (source.z ?? this.ctx.surfaceZ(x, y)) + 3],
        listener: [this.ctx.listener.x, this.ctx.listener.y, this.ctx.listener.z + 11],
        unitsPerMeter: 10,
        space: this.ctx.cave ?? this.ctx.listener,
        impact: { event, gain, at: Date.now() },
      };
    }
  }

  private soundDirY(x: number, y: number): number {
    const dx = x - this.ctx.listener.x, dy = y - this.ctx.listener.y;
    return clamp(dy / Math.max(22, Math.hypot(dx, dy)), -0.85, 0.85);
  }

  private soundPan(x: number, y: number): number {
    const dx = x - this.ctx.listener.x, dy = y - this.ctx.listener.y;
    return clamp(dx / Math.max(22, Math.hypot(dx, dy)), -0.85, 0.85);
  }

  private soundObstructed(x: number, y: number): boolean {
    const traced = this.freshTraced();
    if (traced) {
      const i = Math.floor((x - traced.originX) / traced.spacing), j = Math.floor((y - traced.originY) / traced.spacing);
      if (i >= 0 && j >= 0 && i < traced.n && j < traced.n) return traced.blocked[j * traced.n + i] === 1;
    }
    const { x: fromX, y: fromY } = this.ctx.listener;
    const dx = x - fromX, dy = y - fromY;
    const stage = this.ctx.stage;
    if (stage) {
      const steps = Math.ceil(Math.hypot(dx, dy) / (CAVE_TILE / 3));
      for (let i = 1; i < steps; i++) {
        const sx = fromX + dx * i / steps, sy = fromY + dy * i / steps;
        const key = caveTileKey(sx, sy);
        if (!stage.world.floor.has(key) || this.ctx.closedGateTiles().has(key)) return true;
      }
      return false;
    }
    const distance2 = dx * dx + dy * dy;
    if (distance2 < 256) return false;
    return this.ctx.rocks.some(rock => {
      if (rock.kind !== "crag" && rock.kind !== "ruin" && rock.kind !== "rock") return false;
      const t = ((rock.x - fromX) * dx + (rock.y - fromY) * dy) / distance2;
      if (t <= 0.1 || t >= 0.9) return false;
      const radius = (rock.kind === "crag" ? 14 : 9) * rock.scale;
      return Math.hypot(rock.x - fromX - dx * t, rock.y - fromY - dy * t) < radius;
    });
  }

  impactProbe?: AcousticProbe;

  impactEcho?: AcousticEcho;

  get acousticDebug(): { space: string; tick: number } {
    return { space: this.ctx.cave ? "cave" : "overworld", tick: this.ctx.t };
  }

  /** The last weapon reflection the renderer measured, stamped with the sim tick it was heard on. */
  private acousticSample?: { probe: AcousticProbe; reflection: AcousticReflection; tick: number };

  /** The impact still waiting to be measured, dropped once stale or from another space. */
  pendingImpactProbe(): AcousticProbe | undefined {
    const impact = this.impactProbe;
    if (impact?.impact && (impact.space !== (this.ctx.cave ?? this.ctx.listener) || Date.now() - impact.impact.at > MAX_ECHO_MS)) {
      this.impactProbe = undefined;
    }
    return this.impactProbe;
  }

  /** A reflection the renderer measured for `probe` against its geometry. */
  hearReflection(probe: AcousticProbe, reflection: AcousticReflection | undefined): void {
    if (probe.impact) {
      if (this.impactProbe === probe) this.impactProbe = undefined;
      if (reflection) {
        const echo = { ...probe.impact, reflection };
        if (remainingEchoDelay(echo) !== undefined) this.impactEcho = echo;
      }
      return;
    }
    const previous = this.weaponReflection;
    const tick = this.ctx.t;
    if (reflection) {
      const gain = previous ? previous.gain * 0.25 + reflection.gain * 0.75 : reflection.gain;
      this.acousticSample = { probe, reflection: { ...reflection, gain }, tick };
    } else if (previous && previous.gain > 0.028) {
      this.acousticSample = { probe, reflection: { ...previous, gain: previous.gain * 0.45 }, tick };
    } else {
      this.acousticSample = undefined;
    }
  }

  get weaponReflection(): AcousticReflection | undefined {
    const sample = this.acousticSample;
    if (this.ctx.state !== "play" || !sample || sample.probe.space !== (this.ctx.cave ?? this.ctx.listener) || this.ctx.t - sample.tick > REFLECTION_TICKS) return undefined;
    const [x, y, z] = sample.probe.listener;
    if (Math.hypot(x - this.ctx.listener.x, y - this.ctx.listener.y, z - this.ctx.listener.z - 11) > 18) return undefined;
    return sample.reflection;
  }

  /**
   * Ambient beds follow nearby fires and water, weather and enemy pressure.
   * Underground, the cave floor and encounter gates soften blocked sources.
   */
  /** The space the hero hears through: reverb on every world effect. */
  get acousticSpace(): AcousticSpace {
    const kind = this.ctx.realm?.kind;
    if (kind) return kind === "helheim" ? "crypt" : kind === "svartalfheim" ? "chamber" : "open";
    const cave = this.ctx.cave;
    // The boss chamber keeps its own room; elsewhere a traced measurement wins.
    const traced = this.freshTraced()?.space;
    if (traced && !(cave && cave.index === cave.regions.length - 1)) return traced;
    if (cave) return cave.index === cave.regions.length - 1 ? "chamber" : cave.index >= CRYPT_FROM ? "crypt" : "cave";
    return this.ctx.zoneAt(this.ctx.listener.x, this.ctx.listener.y) === "ruins" ? "ruins" : "open";
  }

  get ambience(): AmbienceLevels {
    const levels = this.ambienceBeds;
    // Let location and attack information through dense weather, then ease back
    // into the full bed. Leave directional sources and tension alone.
    if (this.ctx.state === "play" && !this.ctx.cave) {
      const warning = clamp((this.hushUntil - this.ctx.animT) / 20, 0, 1);
      const scale = (1 - Math.min(0.32, this.danger * 0.08)) * (1 - .25 * warning);
      for (const layer of ["wind", "rain", "blizzard", "snow", "night"] as const) {
        if (levels[layer]) levels[layer] *= scale;
      }
    }
    return { ...levels, space: this.acousticSpace };
  }

  /** Adaptive Nordic music targets for the hero's current situation. */
  get music(): MusicLevels {
    let bossActive = false;
    let bossEnraged = false;
    for (const e of this.ctx.enemies) {
      if ((e.isBoss || e.caveBoss || e.guardian) && e.hp > 0 && !e.dormant) {
        bossActive = true;
        if (e.hp < e.maxHp * 0.5) bossEnraged = true;
      }
    }
    const vh = this.ctx.villageHome;
    const inVillage = !this.ctx.cave && this.ctx.villageStage === "standing" && !!vh
      && Math.hypot(this.ctx.listener.x - vh.x, this.ctx.listener.y - vh.y) < 220;
    const caveSanctuary = !!this.ctx.cave && !!this.ctx.cave.regions[this.ctx.cave.index]?.sanctuary;
    return computeMusicLevels({
      state: this.ctx.state,
      phase: this.ctx.phase,
      act: actForDay(this.ctx.day)?.number ?? 5,
      cozyMode: this.ctx.cozyMode,
      inCave: !!this.ctx.cave,
      space: this.acousticSpace,
      afterlife: this.ctx.afterlife,
      danger: this.danger,
      bossActive,
      bossEnraged,
      winter: isSnowy(this.ctx.weather),
      inVillage,
      caveSanctuary,
    });
  }

  /**
   * How much danger is close: foes within reach weighted by how hard they hit,
   * more for a boss, and more when the hero is badly hurt. Drives the tension
   * drone and, past a point, the dread layer over it.
   */
  private get danger(): number {
    let d = 0;
    for (const e of this.ctx.enemies) {
      if (e.hp <= 0 || e.dormant || Math.hypot(e.x - this.ctx.listener.x, e.y - this.ctx.listener.y) >= 170) continue;
      d += e.isBoss ? 3 : FOES[e.kind].menace ?? 1;
    }
    if (d > 0 && this.ctx.listener.hp < this.ctx.listener.maxHp * 0.3) d += 1.5;
    return d;
  }

  /** Night insects, quiet in rain and gone in snow. */
  private get nightInsects(): number {
    const level = this.ctx.phase === "night" ? 0.8 : this.ctx.phase === "dusk" ? 0.35 : 0;
    return level * (isRainy(this.ctx.weather) ? 0.25 : isSnowy(this.ctx.weather) ? 0 : 1);
  }

  private get ambienceBeds(): AmbienceLevels {
    if (this.ctx.state !== "play") {
      if (this.ctx.state === "title") {
        return this.ctx.afterlife
          ? { fire: 0.62, wind: 0.25, valhalla: 0.52 }
          : { fire: 0.55, wind: 0.25 };
      }
      return { wind: 0.25 };
    }
    const { realm, hero } = this.ctx;
    if (realm) {
      // Hosts fade their existing beds as the listener crosses into a new space.
      switch (realm.kind) {
        case "bifrost": return realm.crossed ? { wind: 0.62, mist: 0.25, valhalla: 0.16 } : { fire: 0.68, wind: 0.14 };
        case "niflheim": {
          const rooms = realm.rooms as Niflheim, warm = rooms.warm;
          return { snow: 0.6, wind: warm ? 0.18 : 0.64, river: warm ? 0.56 : 0,
            blizzard: !warm && rooms.here === 4 ? 0.42 + 0.4 * rooms.gust : 0 };
        }
        case "jotunheim": return { wind: 0.34, dread: realm.shuttered ? 0.15 : 0.48 };
        case "svartalfheim": return { cave: 0.56, fire: 0.35, ash: 0.3 };
        case "muspelheim": {
          let heat = 0, pan = 0;
          for (const p of (realm.rooms as Muspelheim).at("V")) {
            const dx = p.x - hero.x, level = clamp(1 - (Math.hypot(dx, p.y - hero.y) - 20) / 90, 0, 1);
            if (level > heat) { heat = level; pan = clamp(dx / 64, -1, 1); }
          }
          return { ash: 0.45, fire: realm.flareTicks ? 0.2 : 0.22 + heat * 0.65, firePan: pan };
        }
        case "helheim": return realm.helBargain ? { crypt: 0.08 } : { crypt: 0.48, mist: 0.28, dread: 0.5 * (1 - Math.min(1, (realm.rooms as Helheim).steady)) };
      }
    }
    if (!this.ctx.cave && this.ctx.cozyMode) {
      return {
        fire: 0.92, wind: 0.2, tension: 0, river: 0.22, night: this.nightInsects * 0.7,
        ...(isSnowy(this.ctx.weather) ? { snow: 0.45 } : {}),
        ...(this.ctx.afterlife ? { valhalla: 0.3 } : {}),
      };
    }
    if (!this.ctx.cave && this.ctx.npcUnlock) return { fire: 0.8, wind: 0.25, tension: 0, surf: 0 };
    const fire = { level: 0, pan: 0, dirY: 0, weight: 0 };
    const surf = { level: 0, pan: 0, dirY: 0, weight: 0 };
    const river = { level: 0, pan: 0, dirY: 0, weight: 0 };
    const mix = (bed: typeof fire, x: number, y: number, reach: number, gain: number) => {
      const proximity = clamp(1 - Math.hypot(x - this.ctx.listener.x, y - this.ctx.listener.y) / reach, 0, 1);
      if (proximity <= 0) return;
      const level = proximity * gain * (this.soundObstructed(x, y) ? 0.22 : 1);
      bed.level = Math.max(bed.level, level);
      bed.pan += this.soundPan(x, y) * level;
      bed.dirY += this.soundDirY(x, y) * level;
      bed.weight += level;
    };
    const pan = (bed: typeof fire) => bed.weight ? bed.pan / bed.weight : 0;
    const dirY = (bed: typeof fire) => bed.weight ? bed.dirY / bed.weight : 0;
    const danger = this.danger;
    const dread = clamp((danger - 2) * 0.18, 0, 0.85);
    const cave = this.ctx.cave;
    if (cave) {
      if (cave.style.prop === "brazier") {
        for (const brazier of nearbyCaveScenery(cave.scenery.decor, this.ctx.listener.x, this.ctx.listener.y, 85)) mix(fire, brazier.x, brazier.y, 85, 0.5);
      }
      for (const spring of cave.springs) mix(surf, spring.x, spring.y, 95, 0.25);
      for (const fall of cave.falls) mix(surf, fall.x, fall.y, 150, 0.8);
      const space = this.acousticSpace;
      const boss = space === "chamber" && this.ctx.enemies.some(e => e.isBoss && e.hp > 0);
      return {
        cave: space === "cave" ? 0.72 : 0.3,
        crypt: space === "cave" ? 0 : 0.75,
        boss: boss ? 0.85 : 0,
        tension: clamp(danger * 0.14, 0, 0.7),
        dread: boss ? Math.max(dread, 0.45) : dread,
        fire: fire.level, firePan: pan(fire), fireDirY: dirY(fire),
        surf: surf.level, surfPan: pan(surf), surfDirY: dirY(surf),
      };
    }
    if (this.ctx.fire.lit) mix(fire, this.ctx.fire.x, this.ctx.fire.y, 170, 0.35 + 0.65 * clamp(this.ctx.fire.fuel / this.ctx.fire.maxFuel, 0, 1));
    for (const npc of this.ctx.npcs) {
      const warmth = npc.level > 0 ? 0.45 + 0.35 * clamp(npc.stackFuel / npc.stackMax, 0, 1) : 0.45;
      mix(fire, npc.fireX, npc.fireY, 125, warmth);
    }
    if (this.ctx.rimNomad) mix(fire, this.ctx.rimNomad.fireX, this.ctx.rimNomad.fireY, 115, 0.6);
    for (const torch of this.ctx.torches) mix(fire, torch.x, torch.y, 85, 0.42);
    for (const x of [this.ctx.listener.x - 36, this.ctx.listener.x, this.ctx.listener.x + 36]) mix(river, x, this.ctx.riverCenterY(x), 95, 0.65);
    const wind = isGusty(this.ctx.weather) ? 1 : this.ctx.weather === "squall" ? 0.9 : this.ctx.weather === "breeze" ? 0.55 : this.ctx.weather === "snow" ? 0.45 : this.ctx.weather === "mist" ? 0.12 : 0.25;
    // At night the drone sits low on its own and climbs with each foe near; it falls back once they're gone.
    const tension = this.ctx.phase === "night" ? clamp(0.22 + danger * 0.14, 0, 1) : this.ctx.phase === "dusk" ? 0.12 : clamp(danger * 0.1, 0, 0.5);
    // Above the snow line rain falls as snow, so fade out the rain bed as the hero climbs past it.
    const rainScale = clamp((SNOW_LINE + 3 - this.ctx.listener.z) / 6, 0, 1);
    const zone = this.ctx.zoneAt(this.ctx.listener.x, this.ctx.listener.y);
    const blizzard = this.ctx.weather === "blizzard" ? 0.77 : 0;
    const snow = this.ctx.weather === "snow" ? 0.65 : this.ctx.weather === "blizzard" ? 0.35 : 0;
    const mist = this.ctx.weather === "mist" ? 0.72 : 0;
    const ash = this.ctx.weather === "ash" ? 0.68 : 0;
    const marsh = zone === "hollow" && !isSnowy(this.ctx.weather) ? 0.65 : 0;
    const valhalla = this.ctx.afterlife ? 0.65 : 0;
    return {
      fire: fire.level, firePan: pan(fire), fireDirY: dirY(fire), wind: blizzard ? wind * 0.45 : wind, tension, dread,
      river: river.level, riverPan: pan(river), riverDirY: dirY(river),
      rain: (this.ctx.weather === "storm" ? 1 : this.ctx.weather === "squall" ? 0.85 : 0) * rainScale,
      night: this.nightInsects * (danger ? .25 : 1),
      ...(blizzard ? { blizzard } : {}),
      ...(snow ? { snow } : {}),
      ...(mist ? { mist } : {}),
      ...(ash ? { ash } : {}),
      ...(marsh ? { marsh } : {}),
      ...(valhalla ? { valhalla } : {}),
    };
  }

  private attacking(foe: Enemy): boolean {
    const def = FOES[foe.kind];
    return !!(foe.windup || foe.struck || foe.aim || foe.caveAttack || def.telling?.(foe.brain as never)
      || (foe.isBoss && def.unstoppable?.(foe, foe.brain as never)));
  }

  stepEnemyCall(): void {
    if (this.ctx.state !== "play" || this.ctx.animT < this.nextEnemyCall) return;
    const previous = this.nextEnemyCall ? this.lastCaller : undefined;
    this.nextEnemyCall = this.ctx.animT + 24;
    let caller: Enemy | undefined;
    let callerDistance = 0;
    let best = Infinity;
    for (const foe of this.ctx.enemies) {
      if (foe.hp <= 0 || foe.dormant || foe.nest) continue;
      const distance = Math.hypot(foe.x - this.ctx.listener.x, foe.y - this.ctx.listener.y);
      if (distance >= 225) continue;
      const def = FOES[foe.kind];
      // Give the whole pack a beat of silence during a warning or strike.
      if (this.attacking(foe)) return;
      if (foe.hitFlash || def.busy?.(foe.brain as never)) continue;
      // Prefer a different voice within 45 units of the nearest candidate.
      const score = distance + (previous === foe.kind ? 45 : 0) + (distance >= 175 ? 50 : 0);
      if (score >= best) continue;
      caller = foe;
      callerDistance = distance;
      best = score;
    }
    if (!caller) return;
    const distant = callerDistance >= 175;
    const pause = distant ? 330 : previous === caller.kind ? 210 : 135;
    this.nextEnemyCall = this.ctx.animT + pause + (this.ctx.animT + caller.id * 17) % 83;
    this.lastCaller = caller.kind;
    const count = this.soundCues.length;
    this.soundAt(FOES[caller.kind].ambientCall, caller, distant ? .7 : 1);
    // A single intake after a call in the distance. Never answer a dropped cue.
    if (callerDistance >= 115 && this.soundCues.length > count && this.ctx.animT >= this.nextAlert) {
      this.alert = { source: caller, at: this.ctx.animT + 54 };
    }
  }

  /** The last lightning strike (animT and where), for the renderer's flash. Its thunder follows later. */
  lightning: { t: number; x: number; y: number } | null = null;
  private pendingThunder: { at: number; x: number; y: number } | null = null;
  /** Footstep echoes waiting to come back off the far walls of a big hall. */
  private stepEchoes: { at: number; event: LittleFireCue["event"]; gain: number; pan: number }[] = [];

  /** A strike the sim chose (storm nights): the flash now, thunder close behind. */
  strike(x: number, y: number): void {
    this.lightning = { t: this.ctx.animT, x, y };
    const d = Math.hypot(x - this.ctx.listener.x, y - this.ctx.listener.y);
    this.pendingThunder = { at: this.ctx.animT + 4 + Math.round(d * 0.08), x, y };
  }

  // All pacing uses the animation clock, including underground. Never use
  // gameplay randomness for sound selection.
  private nextCreak = 0;
  private nextGear = 0;
  private nextEffort = 0;
  private nextBreath = 0;
  private voiceUntil = 0;
  private nextPain = 0;
  private nextAlert = 0;
  private alert?: { source: Enemy; at: number };
  private lastHp?: number;
  private nextWork = 0;
  private reply?: { at: number; index: number };
  private nextMotion = 0;
  private hushUntil = 0;
  private wetUntil = 0;
  private warm?: boolean;
  private nextWound = 0;
  private readonly tracks = new WeakMap<Enemy, { x: number; y: number; at: number }>();

  resetRun(): void {
    this.nextWound = this.nextEnemyCall = this.nextCreak = this.nextGear = this.nextEffort = this.nextMotion = this.hushUntil = this.wetUntil = 0;
    this.nextHeartbeatAt = this.nextSputterAt = 0;
    this.lastCaller = undefined;
    this.nextBreath = this.nextWork = this.ctx.animT + 180;
    this.nextAmbientCallAt = this.ctx.animT + 240;
    this.warm = undefined;
    this.lastHp = undefined;
    this.alert = undefined;
    this.voiceUntil = this.nextPain = this.nextAlert = 0;
    this.reply = undefined;
    this.previousCall = undefined;
    this.voiceTakes.clear();
    this.cueStats = { peak: 0, full: 0, distant: 0, last: "" };
    this.stepEchoes.length = 0;
    this.pendingThunder = null;
  }

  exert(): void {
    if (!this.ctx.isLocal) return;
    const { animT, hero, heroClass } = this.ctx;
    if (animT < this.nextEffort || animT < this.hushUntil || animT < this.voiceUntil) return;
    this.voiceUntil = animT + 42;
    this.nextEffort = animT + 140 + Math.floor(this.ctx.soundRand() * 180);
    this.soundAt(`amb-effort-${heroClass}`, hero, .72);
  }

  private dressStep(wet: boolean, bridge = false): void {
    if (!this.ctx.isLocal) return;
    const { hero, armor, heroClass, animT } = this.ctx;
    if (wet) this.wetUntil = animT + 55;
    if (bridge && animT >= this.nextCreak && animT >= this.hushUntil) {
      this.soundAt("amb-bridge", hero, .78);
      this.nextCreak = animT + 52 + Math.floor(this.ctx.soundRand() * 44);
      return;
    }
    if (animT < this.nextGear || animT < this.hushUntil) return;
    this.nextGear = animT + 21 + Math.floor(this.ctx.soundRand() * 23);
    if (!wet && animT < this.wetUntil) this.soundAt("amb-wet-boot", hero, .55);
    else if (this.ctx.soundRand() < .35) this.soundAt(`amb-kit-${heroClass}`, hero, .42);
    else this.soundAt(`amb-gear-${armor}`, hero, armor === "hearthplate" ? .54 : .39);
  }

  /** One moving source per interval for the entire pack. Reject teleports,
   * stationary actors and stale samples, and leave wind-ups clear. */
  private movingFoe(): void {
    const { animT, enemies, hero } = this.ctx;
    if (animT < this.nextMotion || animT < this.hushUntil) return;
    this.nextMotion = animT + 12;
    let nearest: Enemy | undefined, best = 105;
    for (const e of enemies) {
      if (e.hp <= 0 || e.dormant || e.nest) continue;
      const d = Math.hypot(e.x - hero.x, e.y - hero.y);
      if (d > 110) continue;
      if (e.windup || e.aim || e.caveAttack || FOES[e.kind].telling?.(e.brain as never)) return;
      const prev = this.tracks.get(e);
      if (!prev) {
        this.tracks.set(e, { x: e.x, y: e.y, at: animT });
        continue;
      }
      const moved = Math.hypot(e.x - prev.x, e.y - prev.y);
      const age = animT - prev.at;
      prev.x = e.x;
      prev.y = e.y;
      prev.at = animT;
      if (age > 50 || moved < 2 || moved > 55 || d >= best || e.hitFlash) continue;
      best = d;
      nearest = e;
    }
    if (!nearest) return;
    this.nextMotion = animT + (nearest.kind === "titan" ? 42 : 19 + Math.floor(this.ctx.soundRand() * 12));
    this.soundAt(`amb-move-${nearest.kind}`, nearest, nearest.kind === "titan" ? .94 : .6);
  }

  private heroReaction(): void {
    const { hero, heroClass, animT, events, enemies } = this.ctx;
    const injured = (this.lastHp === undefined || hero.hp < this.lastHp) && events.includes("hero-hurt");
    this.lastHp = hero.hp;
    if (this.alert && (injured || hero.hp <= 0 || animT < this.hushUntil || animT < this.voiceUntil)) {
      this.alert = undefined;
    }
    if (hero.hp <= 0 || animT < this.hushUntil || animT < this.voiceUntil) return;
    if (injured && animT >= this.nextPain) {
      this.soundAt(`amb-pain-${heroClass}`, hero, .78);
      this.nextPain = animT + 100;
      this.voiceUntil = animT + 54;
    }
    if (!this.alert || animT < this.alert.at) return;
    const { source, at } = this.alert;
    this.alert = undefined;
    if (animT > at + 6 || !enemies.includes(source) || source.hp <= 0 || source.dormant || this.ctx.cozyMode) return;
    if (enemies.some(e => e.hp > 0 && !e.dormant && Math.hypot(e.x - hero.x, e.y - hero.y) < 225 && this.attacking(e))) return;
    const distance = Math.hypot(source.x - hero.x, source.y - hero.y);
    if (distance < 75 || distance >= 240 || this.danger > 1) return;
    this.soundAt(`amb-alert-${heroClass}`, hero, .56);
    this.nextAlert = animT + 900;
    this.voiceUntil = animT + 42;
  }

  private nearbyLife(): void {
    const { animT, hero, cave, fire, weather, phase, village, rimNomad } = this.ctx;
    if (cave || phase === "night" || animT < this.hushUntil) this.reply = undefined;
    if (animT < this.hushUntil) return;
    const near = (p: { x: number; y: number }) => Math.hypot(hero.x - p.x, hero.y - p.y);
    const warm = !cave && fire.lit && near(fire) < 42;
    if (animT >= this.nextBreath && animT >= this.voiceUntil && !this.alert && hero.hp > 0) {
      const breath = warm && this.warm === false ? "amb-breath-warm"
        : hero.hp < hero.maxHp * .35 ? "amb-breath-tired"
        : !warm && !cave && isSnowy(weather) ? "amb-breath-cold" : null;
      if (breath) {
        this.soundAt(breath, hero, .58);
        this.voiceUntil = animT + 57;
        this.nextBreath = animT + 340 + Math.floor(this.ctx.soundRand() * 240);
      }
    }
    this.warm = warm;
    const speaking = this.ctx.npcs.some(n => n.sayTimer > 0 && near(n) < 85)
      || !!(rimNomad && rimNomad.sayTimer > 0 && near(rimNomad) < 85);
    if (speaking || this.danger) this.reply = undefined;
    if (this.reply && animT >= this.reply.at) {
      const reply = village && localsAt(village, this.ctx.cycleTick, this.ctx.villageDressing).find(r => r.index === this.reply?.index);
      if (reply && near(reply) < 100) this.soundAt(this.ctx.soundRand() < .34 ? `voice-${reply.role}-cheer` : `voice-${reply.role}-hum`, reply, .43);
      this.reply = undefined;
    }
    if (cave || animT < this.nextWork) return;
    this.nextWork = animT + 90;
    if (this.danger || phase === "night" || speaking) return;
    const npc = this.ctx.npcs.find(n => n.sayTimer <= 0 && near(n) < 85);
    const house = village?.cottages.find(c => near(c) < 75);
    const locals = village && (village.burned || near(village) < 225) ? localsAt(village, this.ctx.cycleTick, this.ctx.villageDressing)
      .filter(r => near(r) < 92).sort((a, b) => near(a) - near(b)) : [];
    const [speaker, other] = locals;
    if (speaker && (!house || this.ctx.soundRand() < .78)) {
      if (speaker.working) this.soundAt(`amb-work-${speaker.role}`, speaker, .69);
      else {
        this.soundAt(other ? `voice-${speaker.role}-ask` : `voice-${speaker.role}-hum`, speaker, .51);
        if (other) this.reply = { at: animT + 50 + Math.floor(this.ctx.soundRand() * 20), index: other.index };
      }
    } else if (npc && phase === "day") {
      const cold = isSnowy(weather) || isRainy(weather);
      const roll = this.ctx.soundRand();
      if (cold && roll < .1) this.soundAt("amb-cough", npc, .5);
      else if (cold && roll < .32) this.soundAt(`voice-${npc.id}-sigh`, npc, .52);
      else if (!cold && roll < .22) this.soundAt(`voice-${npc.id}-hum`, npc, .49);
      else this.soundAt(`amb-work-${npc.id}`, npc, .75);
    } else if (rimNomad && rimNomad.sayTimer <= 0 && near(rimNomad) < 85) this.soundAt("amb-work-nomad", rimNomad, .7);
    else if (house) {
      if (village?.burned) this.soundAt("amb-ruin", house, .55);
      else if (isRainy(weather)) this.soundAt("amb-rain-roof", house, .55);
      else this.soundAt("amb-door", house, .55);
    } else return;
    this.nextWork = animT + 270 + Math.floor(this.ctx.soundRand() * 330);
  }

  stepSoundscape(): void {
    if (this.ctx.state === "play") {
      this.heroReaction();
      this.movingFoe();
      this.nearbyLife();
    }
    const th = this.pendingThunder;
    if (th && this.ctx.animT >= th.at) {
      this.pendingThunder = null;
      this.soundAt("amb-thunder", th);
    }
    while (this.stepEchoes.length && this.ctx.animT >= this.stepEchoes[0].at) {
      const echo = this.stepEchoes.shift()!;
      if (this.soundCues.length < 48) {
        this.soundCues.push({ event: echo.event, x: this.ctx.listener.x, y: this.ctx.listener.y, gain: echo.gain, pan: echo.pan, muffle: 0.7 });
      }
    }
    if (this.ctx.state !== "play" || this.ctx.animT < this.nextAmbientCallAt) return;
    const zone = this.ctx.cave ? this.ctx.currentZone : this.ctx.zoneAt(this.ctx.listener.x, this.ctx.listener.y);
    const { hero, fire } = this.ctx;
    const riverY = this.ctx.cave ? Infinity : this.ctx.riverCenterY(hero.x);
    // Leave room for combat tells and the existing low-fuel sputter.
    const quietSurface = !this.ctx.cave && this.danger === 0;
    const pick = nextAmbientCall({
      space: this.acousticSpace,
      phase: this.ctx.phase,
      weather: this.ctx.weather,
      wooded: zone === "woods" || zone === "hollow",
      nearHearth: quietSurface && fire.lit && fire.fuel > fire.maxFuel * 0.2
        && Math.hypot(hero.x - fire.x, hero.y - fire.y) < 85,
      nearRiver: quietSurface && Math.abs(hero.y - riverY) < 70,
    }, this.ctx.soundRand, this.previousCall);
    this.previousCall = pick.call;
    this.nextAmbientCallAt = this.ctx.animT + pick.wait;
    if (!pick.call) return;
    if (pick.call === "amb-ember-pop") return this.soundAt(pick.call, fire);
    if (pick.call === "amb-river-ripple" || pick.call === "amb-ice") {
      const x = hero.x + Math.cos(pick.angle) * 32;
      return this.soundAt(pick.call, { x, y: this.ctx.riverCenterY(x) });
    }
    const wildlife = pick.call.startsWith("amb-bird") || pick.call === "amb-owl" || pick.call === "amb-evening-song" || pick.call === "amb-woodpecker";
    if (wildlife && !quietSurface) return;
    if (!this.ctx.cave && this.ctx.afterlife && wildlife) return this.soundAt("amb-valhalla", hero);
    if (pick.call !== "amb-thunder" && !this.ctx.cave && (zone === "crags" || zone === "ruins") && this.ctx.soundRand() < .42) {
      const rock = this.ctx.rocks.find(r => (r.kind === "crag" || r.kind === "ruin" || r.kind === "rock")
        && Math.hypot(hero.x - r.x, hero.y - r.y) < 120);
      if (rock) return this.soundAt(zone === "crags" ? "amb-scree" : "amb-ruin", rock);
    }
    const at = {
      x: this.ctx.listener.x + Math.cos(pick.angle) * pick.distance,
      y: this.ctx.listener.y + Math.sin(pick.angle) * pick.distance,
    };
    if (wildlife || pick.call === "amb-leaves" || pick.call === "amb-branch-creak" || pick.call === "amb-wind-gust") {
      const tree = this.ctx.trees.find(t => t.hp > 0 && Math.hypot(t.x - at.x, t.y - at.y) < 60);
      if (tree) return this.soundAt(isSnowy(this.ctx.weather) && !wildlife ? "amb-snow-slip" : pick.call, tree);
    }
    if (pick.call === "amb-cave-drip" && this.ctx.cave) {
      const { scenery, sluice } = this.ctx.cave;
      let range = CAVE_TILE * 4;
      let nearest;
      for (const pool of nearbyCaveScenery(scenery.water, hero.x, hero.y, range)) {
        if (sluice.drained && sluice.lakeCells.has(caveTileKey(pool.x, pool.y))) continue;
        const distance = Math.hypot(pool.x - hero.x, pool.y - hero.y);
        if (distance > range) continue;
        nearest = pool;
        range = distance;
      }
      if (nearest) this.soundAt(pick.call, nearest);
      return;
    }
    // Lightning first, thunder after: the gap grows with distance like the real one (scaled down).
    if (pick.call === "amb-thunder" && !this.ctx.cave) {
      this.lightning = { t: this.ctx.animT, ...at };
      this.pendingThunder = { at: this.ctx.animT + Math.round(pick.distance * 0.25), ...at };
      return;
    }
    this.soundAt(pick.call, at);
  }

  private nextHeartbeatAt = 0;

  private nextSputterAt = 0;

  /**
   * Warnings you hear before you see: a heartbeat under 30% health that
   * quickens as it falls, and the campfire sputtering when it runs low.
   */
  stepWarnings(): void {
    if (this.ctx.state !== "play" || this.ctx.cozyMode) return;
    const hero = this.ctx.hero;
    const health = hero.hp / hero.maxHp;
    if (hero.hp > 0 && health < 0.3 && this.ctx.animT >= this.nextHeartbeatAt) {
      this.ctx.events.push("heartbeat");
      this.nextHeartbeatAt = this.ctx.animT + Math.round(40 + 100 * health);
    }
    const fire = this.ctx.fire;
    if (!this.ctx.cave && !this.ctx.realm && fire.lit && fire.fuel > 0 && fire.fuel < fire.maxFuel * 0.2 && this.ctx.animT >= this.nextSputterAt) {
      this.soundAt("fire-sputter", fire);
      this.nextSputterAt = this.ctx.animT + 150 + Math.round(this.ctx.soundRand() * 110);
    }
  }

  /**
   * In a wide hall a footstep comes back off the far walls: a faint, dull
   * repeat a beat later, later and louder the more open floor there is round
   * the hero. Narrow passages and side tunnels stay dry.
   */
  private echoStep(cave: NonNullable<SoundCtx["cave"]>, h: { x: number; y: number }): void {
    let open = 0;
    const reach = 5;
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        if (cave.world.floor.has(caveTileKey(h.x + dx * CAVE_TILE, h.y + dy * CAVE_TILE))) open++;
      }
    }
    const openness = open / ((2 * reach + 1) ** 2);
    if (openness < 0.55 || this.stepEchoes.length >= 4) return;
    const k = (openness - 0.55) / 0.45;
    const side = this.ctx.soundRand() < 0.5 ? -1 : 1;
    this.stepEchoes.push({
      at: this.ctx.animT + Math.round(7 + k * 9), event: "step-stone",
      gain: 0.12 + 0.18 * k, pan: side * (0.25 + 0.3 * this.ctx.soundRand()),
    });
  }

  stepSound(): "water" | "snow" | undefined {
    const h = this.ctx.hero;
    const r = this.ctx.realm;
    if (r) {
      switch (r.kind) {
        case "niflheim":
          this.soundAt((r.rooms as Niflheim).warm ? "step-water" : (r.rooms as Niflheim).iceAt(h.x, h.y) ? "step-stone" : "step-snow", h);
          return;
        case "bifrost": this.soundAt(r.crossed ? "step-stone" : "step-wood", h); return;
        case "jotunheim": this.soundAt("step-gravel", h, r.shuttered ? 0.5 : 1); return;
        case "muspelheim": this.soundAt("step-gravel", h); return;
        case "svartalfheim": this.soundAt("step-stone", h); return;
        case "helheim": this.soundAt("step-dirt", h, 0.55); return;
      }
    }
    const cave = this.ctx.cave;
    if (cave) {
      const key = caveTileKey(h.x, h.y);
      const deck = cave.world.decks.get(key);
      let wet = false;
      if (deck && h.z >= deck.z - CAVE_STEP) {
        this.soundAt("step-wood", h, 1.35);
        this.dressStep(false, true);
        return;
      }
      if (!(cave.sluice.drained && cave.sluice.lakeCells.has(key))) {
        for (const cell of nearbyCaveScenery(cave.scenery.water, h.x, h.y, CAVE_TILE)) {
          if (caveTileKey(cell.x, cell.y) === key) { wet = true; break; }
        }
      }
      this.soundAt(wet ? "step-water" : "step-stone", h);
      this.dressStep(wet);
      if (!wet) this.echoStep(cave, h);
      return wet ? "water" : undefined;
    } else if (this.ctx.bridgeDeckAt(h.x, h.y).onBridge) {
      this.soundAt("step-wood", h, 1.35);
      this.dressStep(false, true);
    } else {
      const zone = this.ctx.zoneAt(h.x, h.y);
      const wet = this.ctx.isWater(h.x, h.y);
      const snow = !wet && this.ctx.snowDepthAt(h.x, h.y) > .35;
      const v = this.ctx.village;
      const paved = v && Math.hypot(h.x - v.x, h.y - v.y) < CLEARING_R &&
        this.ctx.villageDressing?.paving.some(p => Math.abs(h.x - p.x) <= p.hx && Math.abs(h.y - p.y) <= p.hy);
      this.soundAt(wet ? "step-water" : snow ? "step-snow"
        : paved || zone === "ruins" ? "step-stone" : zone === "crags" ? "step-gravel"
        : zone === "woods" || zone === "hollow" ? "step-grass" : "step-dirt", h);
      this.dressStep(wet);
      return wet ? "water" : snow ? "snow" : undefined;
    }
    return undefined;
  }
}
