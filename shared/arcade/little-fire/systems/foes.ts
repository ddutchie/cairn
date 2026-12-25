/**
 * The shared foe loop: spawning, the per-tick walk (steering, separation,
 * wound-up strikes, fire attacks) and taking blows. Each kind's own behaviour
 * comes from its definition in `foes/`; this calls the hooks at fixed points.
 *
 * Determinism: this is the code that orders every foe hook and `rand()` draw,
 * so it was moved verbatim. Keep each draw where it is.
 */
import { woundCue } from "../foley";
import { clamp } from "../../pixel/kinds";
import type { LittleFireCue } from "../../pixel/sound";
import { caveTileKey } from "../cave";
import { FOE_MASS, FOES, STRIKE_REACH, STRIKE_WINDUP, type FoeCtx } from "../foes";
import type { FoeKind } from "../models";
import { recovering, STRIKE_TICKS } from "../foes/types";
import { SWIFT_FOES_SPEED } from "../oaths";
import { isSnowy, MIST_SPAWN } from "../weather";
import { CHAMPION_HP, CHAMPION_SCORE, HULKING_HP, SWIFT_SPEED, WARDED_TAKE, championName, rollChampion } from "../champions";
import { EMBER_HEART } from "../relics";
import { BLINK_COOLDOWN, BLINK_DIST, BURN_EVERY, FROST_R, FROST_SLOW } from "../skills";
import { CINDER_TRIAL_NIGHT } from "../night-waves";
import { GIANT_DAMAGE_MULT, GIANT_HP_MULT, GIANT_NIGHT } from "../acts";
import { caveBossFor } from "../cave-boss";
import { GUARDIAN_SURFACE_DAMAGE_MULT } from "../tuning";
import type { Enemy } from "../sim";
import { WOOD_DROP_TTL, WORLD_R } from "../tuning";
import { detourStep } from "../foe-detour";
import { ROCK_REACH, rockRadius, rocksNear } from "../rock-collision";
import { bySize, GROUP_BOSS_HP } from "../group";
import type { SimCtx } from "./ctx";

export type FoeSystemCtx = Pick<SimCtx,
  | "addScore" | "addScorch" | "animT" | "banner" | "bridgeWaypoint" | "burst" | "calm" | "canWalkTo" | "cave"
  | "foeWaypoint" | "lineIsClear" | "stage" | "cleared" | "crossesBridgeRail" | "damageToFire" | "damageToHero"
  | "day" | "deaths" | "endRun" | "enemies" | "events" | "fire" | "foesSlain" | "hasOath" | "hasSkill" | "hero" | "heroDown" | "players" | "shared" | "eachStanding" | "eachPlayer" | "turnToPrey" | "turnBack" | "relicLevel" | "heroClass" | "weapon" | "hitstop" | "realm"
  | "isCaveEntranceBlocked" | "isWater" | "knockHeroDown" | "launchFoeShot" | "moveTarget" | "nextId" | "particles" | "phase"
  | "pops" | "pushDrop" | "rand" | "riverCenterY" | "riverHalfWidth" | "riverSide" | "rocks" | "shake"
  | "caveEntrance" | "shockwaves" | "killShot" | "slowMotion" | "startCutaway" | "soundAt" | "state" | "stepCaveBoss" | "stepFoeShots" | "shieldFire" | "climbingGuardian" | "slayGuardian" | "strikeFire" | "surfaceZ" | "npcs"
  | "t" | "taskPool" | "tent" | "unlockForgedWeapon" | "waveBudget" | "weather">;

/** Neighbours must yield to a planted foe so warnings stay where they started. */
function holdsGround(e: Enemy): boolean {
  const def = FOES[e.kind];
  return !!(e.isBoss || e.nest || e.dormant || e.pinned || e.windup || e.fleeing ||
    recovering(e, def.tuning) || def.telling?.(e.brain as never));
}

/** Each kind of foe falls with its own sound. */
/** Kill-shot lengths in real ticks: a boss's (titans, cave bosses, the guardian) and a champion's. */
const KILL_SHOT_BOSS = 100;
const KILL_SHOT_CHAMPION = 75;

function foeDeathCue(e: { kind: FoeKind; isBoss?: boolean }): LittleFireCue["event"] {
  return e.isBoss ? "foe-death-titan" : FOES[e.kind].tuning.deathCue;
}

/** The narrow view of the sim each foe kind's hooks get. */
function foeContext(sys: FoeSystem, ctx: FoeSystemCtx): FoeCtx {
  return {
    get hero() { return ctx.hero; },
    get fire() { return ctx.fire; },
    get calm() { return ctx.calm; },
    get animT() { return ctx.animT; },
    get inCave() { return !!ctx.stage; },
    get t() { return ctx.t; },
    get day() { return ctx.day; },
    get heroClass() { return ctx.heroClass; },
    rand: () => ctx.rand(),
    particle: (p) => { ctx.particles.push(p); },
    shockwave: (w) => { ctx.shockwaves.push(w); },
    shake: (amount) => { if (!ctx.calm) ctx.shake = Math.max(ctx.shake, amount); },
    damageToHero: (damage, classMultiplier) => ctx.damageToHero(damage, classMultiplier),
    damageToFire: (damage) => ctx.damageToFire(damage),
    knockHeroDown: (x, y) => ctx.knockHeroDown(x, y),
    emit: (event) => { ctx.events.push(event); },
    endRun: (reason, focus) => ctx.endRun(reason, focus),
    banner: (text, color) => ctx.banner(text, color),
    unlockForgedWeapon: () => ctx.unlockForgedWeapon(),
    dropWood: (drop) => ctx.pushDrop({ id: ctx.nextId(), ...drop, ttl: WOOD_DROP_TTL }),
    bound: (v) => (ctx.stage ? v : clamp(v, -WORLD_R, WORLD_R)),
    open: (fromX, fromY, x, y) => !ctx.stage || ctx.lineIsClear(fromX, fromY, x, y),
    standable: (x, y) => !sys.isEnemyBlocked(x, y),
    surfaceZ: (x, y, z) => ctx.surfaceZ(x, y, z),
    strikeHero: (damage, shake) => sys.strikeHero(damage, shake),
    get heroDown() { return ctx.heroDown && ctx.state === "play"; },
    eachStanding: (work) => ctx.eachStanding(work),
    strikeFire: (damage, shake) => ctx.strikeFire(damage, shake),
    get enemies() { return ctx.enemies; },
    sighted: (x0, y0, x1, y1) => !ctx.stage || ctx.lineIsClear(x0, y0, x1, y1),
    campAt: (id) => ctx.npcs.find((n) => n.id === id),
    soundAt: (event, at) => ctx.soundAt(event, at),
    burst: (x, y, z, color, count) => ctx.burst(x, y, z, color, count),
    addScorch: (x, y, r, ttl) => ctx.addScorch(x, y, r, ttl),
    pop: (pop) => { ctx.pops.push(pop); },
  };
}

export class FoeSystem {
  /** Next task title a spawned foe carries (cycles through the task pool). */
  taskCursor = 0;

  /** What foe behaviours (`foes/`) may touch. */
  private readonly foeCtx: FoeCtx;

  constructor(private readonly ctx: FoeSystemCtx) {
    // Built here, not as a field initialiser: those run before `ctx` is assigned.
    this.foeCtx = foeContext(this, ctx);
  }

  damageEnemy(e: Enemy, dmg: number, kx: number, ky: number, fromHero = true, fromTurret = false): void {
    if (e.fleeing) return;
    let finalDmg = dmg;
    // Bosses resist passive camp turrets (wisps/torches) so the hero must fight them directly
    if (e.isBoss && fromTurret) finalDmg = Math.max(1, Math.round(finalDmg * 0.5));
    const def = FOES[e.kind], brain = e.brain as never;
    if (def.armor) finalDmg = def.armor(e, brain, finalDmg);
    if (e.caveDazed && e.caveDazed > 0) finalDmg = Math.round(finalDmg * 1.5);
    if (e.guard !== undefined && finalDmg > 0) finalDmg = Math.max(1, Math.round(finalDmg * e.guard));
    // A shaman's ward halves every blow until it fades.
    // (A blow armor already stopped stays stopped: a guarded bone pile takes none.)
    if (e.warded && e.warded > 0 && finalDmg > 0) finalDmg = Math.max(1, Math.round(finalDmg * 0.5));
    if (e.champion === "warded" && finalDmg > 0) finalDmg = Math.max(1, Math.round(finalDmg * WARDED_TAKE));

    e.hp -= finalDmg;
    if (finalDmg > 0) e.hitFlash = 8;
    // One reaction when a surviving foe crosses half health.
    if (!e.nest && e.hp > 0 && e.hp <= e.maxHp / 2 && e.hp + finalDmg > e.maxHp / 2) {
      this.ctx.soundAt(woundCue(e.kind), e, .66);
    }
    // The mesh faces negative Y locally and draws at PI - yaw.
    const impulse = Math.hypot(kx, ky);
    e.hitSide = impulse > 0 ? (ky * Math.sin(e.yaw) - kx * Math.cos(e.yaw)) / impulse : 0;

    if (fromHero) {
      e.aggroTimer = 150;
      def.struck?.(e, brain, this.foeCtx);
    }

    // Unstoppable boss states ignore knockback; regular ground knockback respects solid blockers
    const unstoppable = !!e.nest || !!def.unstoppable?.(e, brain);
    if (!unstoppable) {
      const kb = 5 / Math.sqrt(FOE_MASS[e.kind]);
      const fromX = e.x, fromY = e.y;
      // Off the valley's map (underground, or up the World Tree) nothing is clamped to its edge.
      const free = !!this.ctx.cave || !!this.ctx.realm;
      const nx = free ? e.x + kx * kb : clamp(e.x + kx * kb, -WORLD_R, WORLD_R);
      const ny = free ? e.y + ky * kb : clamp(e.y + ky * kb, -WORLD_R, WORLD_R);
      const open = (x: number, y: number) => def.flies
        ? this.foeCtx.open(e.x, e.y, x, y)
        : !this.isEnemyBlocked(x, y, false, e.z) && !this.ctx.crossesBridgeRail(e.x, e.y, x, y);
      if (open(nx, ny)) {
        e.x = nx;
        e.y = ny;
      } else if (open(nx, e.y)) {
        e.x = nx;
      } else if (open(e.x, ny)) {
        e.y = ny;
      }
      if (this.ctx.stage && !def.flies && (e.x !== fromX || e.y !== fromY)) {
        e.z = this.ctx.surfaceZ(e.x, e.y, e.z);
      }
    }

    const melee = fromHero && this.ctx.heroClass === "melee";
    const maul = melee && this.ctx.weapon === "deep";
    if (finalDmg > 0) {
      const cue = !fromHero ? "fire-impact" : maul ? "hit-maul" : melee ? "hit-blade" :
        this.ctx.heroClass === "magic" ? "hit-magic" : "hit-bow";
      // A single cleave can contact several bodies in one frame.
      if (!this.ctx.events.includes(cue)) this.ctx.events.push(cue);
      e.hitWeight = unstoppable ? 0 : maul ? 1.24 : !fromHero ? 0.58 : 1;
    } else if (fromHero) {
      this.ctx.pops.push({ text: "BLOCKED", color: "#c9bfa3", x: e.x, y: e.y, z: e.z + 18, life: 28 });
    }
    // A cleave takes the strongest contact once. Keep existing kill and boss impacts.
    if (melee && finalDmg > 0 && !this.ctx.calm) {
      this.ctx.shake = Math.max(this.ctx.shake, maul ? 1.15 : 0.45);
    }
    this.ctx.burst(e.x, e.y, e.z + 10, !finalDmg ? "#c9bfa3" : this.ctx.heroClass === "magic" ? "#2ee6c8" : "#ffb347", 8);

    def.wounded?.(e, brain, this.foeCtx);

    if (e.hp <= 0) {
      this.ctx.foesSlain++;
      if (e.guardian) this.ctx.slayGuardian();
      else if (e.isBoss || e.caveBoss) this.ctx.events.push("sting-victory");
      const kl = Math.hypot(kx, ky) || 1;
      if (e.nest) this.ctx.burst(e.x, e.y, e.z + 4, "#8a6a52", 18);
      else this.ctx.deaths.push({ id: e.id, kind: e.kind, kx: kx / kl, ky: ky / kl, boss: !!(e.isBoss || e.caveBoss || e.guardian) });
      if (this.ctx.deaths.length > 16) this.ctx.deaths.shift();
      if (!this.ctx.calm) {
        const impact = def.killImpact;
        this.ctx.hitstop = Math.max(this.ctx.hitstop, impact?.hitstop ?? 2);
        if (impact?.shake) this.ctx.shake = Math.max(this.ctx.shake, impact.shake);
        const others = this.ctx.enemies.some((o) => o !== e && o.hp > 0);
        // Tough foes fall in slow motion: a kind's own `killImpact.slowmo`, else bosses and champions.
        const shot = impact?.slowmo ?? (e.isBoss || e.caveBoss || e.guardian ? KILL_SHOT_BOSS : e.champion ? KILL_SHOT_CHAMPION : 0);
        const shotTaken = shot > 0 && this.ctx.killShot(e.x, e.y, e.z + 8, shot);
        // The night's last foe: a softer slow beat.
        if (!shotTaken && this.ctx.phase === "night" && this.ctx.waveBudget <= 0 && !others) this.ctx.slowMotion(48, 0.5, 0.3, { x: e.x, y: e.y, z: e.z + 8 });
      }
      // Each kind falls its own way (embers, stone dust, a violet burst); the default is a scorch.
      if (def.onDeath) def.onDeath(e, this.foeCtx);
      else this.ctx.addScorch(e.x, e.y, 14, 900);
      if (this.ctx.heroClass === "magic") this.ctx.addScorch(e.x, e.y, 24);
      if (this.ctx.heroClass === "melee" && !this.ctx.heroDown && this.ctx.hero.hp < this.ctx.hero.maxHp) {
        // Half in the caves, whose rooms send wave after wave: the fight should cost something.
        this.ctx.hero.hp = Math.min(this.ctx.hero.maxHp, this.ctx.hero.hp + (this.ctx.cave ? 2 : 4));
      }
      const pts = def.tuning.score * (e.champion ? CHAMPION_SCORE : 1);
      if (e.champion) this.championFell(e);
      this.ctx.addScore(pts);
      this.ctx.events.push("foe-fell");
      this.ctx.soundAt(foeDeathCue(e), e);
      if (def.slain?.(e, this.foeCtx)) {
        // Announced its own way.
      } else if (e.taskTitle) {
        this.ctx.cleared.push(e.taskTitle);
        this.ctx.pops.push({
          text: `CLEARED: ${e.taskTitle.slice(0, 14)}`,
          color: "#8dff9a",
          x: e.x,
          y: e.y,
          z: e.z + 24,
          life: 65,
        });
      } else {
        this.ctx.pops.push({
          text: `+${pts}`,
          color: "#fff2a0",
          x: e.x,
          y: e.y,
          z: e.z + 20,
          life: 45,
        });
      }
      if (def.loot) {
        def.loot(e, this.foeCtx);
      } else if (def.woodChance === "always" || this.ctx.rand() < (def.woodChance ?? 0.28)) {
        this.ctx.pushDrop({
          id: this.ctx.nextId(),
          x: e.x,
          y: e.y,
          z: this.ctx.surfaceZ(e.x, e.y) + 3,
          vx: (this.ctx.rand() - 0.5) * 1.2,
          vy: (this.ctx.rand() - 0.5) * 1.2,
          bob: 0,
          ttl: WOOD_DROP_TTL,
        });
      }
    }
  }


  /**
   * The night's mix: imps from the first night, then brutes (more each night),
   * bats and stalkers from night 2, spitters from 3, shamans from 4. Crawlers
   * live only in the caverns.
   */
  private rollWaveKind(): FoeKind {
    const day = this.ctx.day;
    if (day < 2) return "imp";
    const weights: [FoeKind, number][] = [
      ["brute", Math.min(0.29, 0.12 + day * 0.015)],
      ["bat", 0.2],
      ["spitter", day >= 3 ? 0.12 : 0],
      ["shaman", day >= 4 ? 0.06 : 0],
      // Act II's burned village sends ember thieves; a few keep coming after.
      ["thief", day >= 4 && day <= 6 ? 0.1 : day > 6 ? 0.04 : 0],
      // Act IV's snow hides lurkers.
      ["lurker", day >= 10 && isSnowy(this.ctx.weather) ? 0.14 : 0],
    ];
    let roll = this.ctx.rand();
    for (const [kind, weight] of weights) {
      if (roll < weight) return kind;
      roll -= weight;
    }
    // What's left splits between stalkers and imps, imps keeping 28%.
    return roll < 0.72 - weights.reduce((sum, [, w]) => sum + w, 0) ? "stalker" : "imp";
  }

  spawnWaveEnemy(forcedKind?: FoeKind, angleHint?: number, plain = false): Enemy {
    const kind: FoeKind = forcedKind ?? this.rollWaveKind();
    const def = FOES[kind], tune = def.tuning;
    const flying = !!def.flies;

    let x = 0, y = 240;
    for (let tries = 0; tries < 12; tries++) {
      const a = angleHint !== undefined ? angleHint + (this.ctx.rand() - 0.5) * 0.65 : this.ctx.rand() * Math.PI * 2;
      // Mist hides the dark: raiders come out of it closer to the fire.
      const r = (flying ? 225 + this.ctx.rand() * 65 : 210 + this.ctx.rand() * 80) * (this.ctx.weather === "mist" ? MIST_SPAWN : 1);
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
      if (flying) break;
      if (this.ctx.isWater(x, y)) {
        y = this.ctx.riverCenterY(x) - this.ctx.riverSide * (this.ctx.riverHalfWidth(x) + 18);
      }
      if (!this.isEnemyBlocked(x, y)) break;
    }

    const threat = Math.min(this.ctx.day, CINDER_TRIAL_NIGHT + 5);
    const maxHp = tune.hp[0] + threat * tune.hp[1];
    const lateSpd = Math.max(0, threat - 4) * 0.014;
    const speed = (tune.speed + lateSpd) * (this.ctx.hasOath("swift-foes") ? SWIFT_FOES_SPEED : 1);
    const dayDmgMult = 1 + (threat - 1) * 0.05;
    const damage = Math.round(tune.damage * dayDmgMult);

    // Plain spawns (a champion's brood) carry no task card, nor use one up.
    const task = !plain && !this.ctx.stage && this.ctx.taskPool.length > 0 ? this.ctx.taskPool[this.taskCursor++ % this.ctx.taskPool.length] : undefined;
    const id = this.ctx.nextId();
    const altitude = def.flies ?? 0;
    const foe: Enemy = {
      id,
      kind,
      x,
      y,
      z: this.ctx.surfaceZ(x, y) + altitude,
      vx: 0,
      vy: 0,
      yaw: Math.atan2(-x, -y),
      hp: maxHp,
      maxHp,
      speed,
      damage,
      hitFlash: 0,
      taskTitle: def.carriesTask === false ? undefined : task?.title,
      accent: def.accent ?? task?.accent ?? "#ff4d6d",
      brain: def.brain?.(id),
      // Spitters and shamans hold their first act a moment after they arrive.
      attackCd: def.firstAttackDelay ?? 0,
      cave: this.ctx.cave ? true : undefined,
    };
    // Champions walk the surface only (a cavern or a realm places its own), and never from a champion's brood.
    const trait = plain || this.ctx.stage ? null : rollChampion(kind, this.ctx.day, () => this.ctx.rand());
    if (trait) {
      foe.champion = trait;
      foe.giant = true;
      foe.maxHp = foe.hp = Math.round(maxHp * CHAMPION_HP * (trait === "hulking" ? HULKING_HP : 1));
      if (trait === "swift") foe.speed *= SWIFT_SPEED;
      foe.accent = "#ffd27a";
      foe.taskTitle = undefined;
      // Hand its task card back, so the next raider carries it instead.
      if (task) this.taskCursor--;
    }
    this.ctx.enemies.push(foe);
    return foe;
  }

  /** A champion's fall: its name, an extra log, and a brooding one's two imps. */
  private championFell(e: Enemy): void {
    this.ctx.pops.push({ text: `${championName(e.kind, e.champion!)} FALLS`, color: "#ffd27a", x: e.x, y: e.y, z: e.z + 32, life: 70 });
    this.ctx.pushDrop({
      id: this.ctx.nextId(), x: e.x, y: e.y, z: this.ctx.surfaceZ(e.x, e.y) + 3,
      vx: 0.8, vy: -0.6, bob: 3, ttl: WOOD_DROP_TTL,
    });
    if (e.champion !== "brooding") return;
    for (const side of [-1, 1]) {
      const imp = this.spawnWaveEnemy("imp", undefined, true);
      const x = e.x + side * 10, y = e.y;
      Object.assign(imp, this.ctx.canWalkTo(x, y) ? { x, y } : { x: e.x, y: e.y }, { aggroTimer: 120 });
      imp.z = this.ctx.surfaceZ(imp.x, imp.y);
    }
    this.ctx.burst(e.x, e.y, e.z + 8, "#ff8a3d", 14);
  }

  /** Spawn a small daytime ambush pack around `(cx, cy)` that waits dormant until the hero steps close. */
  spawnAmbushPack(cx: number, cy: number, kinds: readonly FoeKind[], dormantTicks = 99999): Enemy[] {
    const out: Enemy[] = [];
    for (let i = 0; i < kinds.length; i++) {
      const kind = kinds[i];
      const foe = this.spawnWaveEnemy(kind, undefined, true);
      let px = cx, py = cy;
      const baseAngle = (i / Math.max(1, kinds.length)) * Math.PI * 2 + this.ctx.rand() * 0.9;
      for (let tries = 0; tries < 10; tries++) {
        const a = baseAngle + tries * 0.6;
        const r = 20 + (tries % 3) * 8 + this.ctx.rand() * 6;
        const tx = clamp(cx + Math.cos(a) * r, -WORLD_R + 24, WORLD_R - 24);
        const ty = clamp(cy + Math.sin(a) * r, -WORLD_R + 24, WORLD_R - 24);
        if (!this.ctx.isWater(tx, ty) && !this.isEnemyBlocked(tx, ty)) {
          px = tx;
          py = ty;
          break;
        }
      }
      foe.x = px;
      foe.y = py;
      foe.z = this.ctx.surfaceZ(px, py) + (FOES[kind].flies ?? 0);
      foe.yaw = Math.atan2(cx - px, cy - py);
      foe.dormant = dormantTicks;
      foe.aggroTimer = 0;
      out.push(foe);
    }
    return out;
  }

  /** Spawn a fast dusk interceptor between a far-flung hero and the fire. */
  spawnDuskInterceptor(): Enemy {
    const kind: FoeKind = (this.ctx.day & 1) === 0 ? "bat" : "stalker";
    const foe = this.spawnWaveEnemy(kind, undefined, true);
    const { hero, fire } = this.ctx;
    const dx = fire.x - hero.x, dy = fire.y - hero.y, d = Math.hypot(dx, dy) || 1;
    const dist = Math.min(95, d * 0.45);
    const tx = clamp(hero.x + (dx / d) * dist, -WORLD_R + 24, WORLD_R - 24);
    const ty = clamp(hero.y + (dy / d) * dist, -WORLD_R + 24, WORLD_R - 24);
    if (FOES[kind].flies || (!this.ctx.isWater(tx, ty) && !this.isEnemyBlocked(tx, ty))) {
      foe.x = tx;
      foe.y = ty;
    }
    foe.z = this.ctx.surfaceZ(foe.x, foe.y) + (FOES[kind].flies ?? 0);
    foe.yaw = Math.atan2(hero.x - foe.x, hero.y - foe.y);
    foe.aggroTimer = 180;
    return foe;
  }

  /** Spawn an Ember Thief aimed at an outer wanderer camp's wood stack. */
  spawnCampRaider(campId: string, fireX: number, fireY: number): Enemy {
    const foe = this.spawnWaveEnemy("thief", undefined, true);
    const outAngle = Math.atan2(fireY, fireX) + (this.ctx.rand() - 0.5) * 1.4;
    let px = fireX + Math.cos(outAngle) * 72;
    let py = fireY + Math.sin(outAngle) * 72;
    for (let tries = 0; tries < 8; tries++) {
      const a = outAngle + tries * 0.7;
      const tx = clamp(fireX + Math.cos(a) * 74, -WORLD_R + 24, WORLD_R - 24);
      const ty = clamp(fireY + Math.sin(a) * 74, -WORLD_R + 24, WORLD_R - 24);
      if (!this.ctx.isWater(tx, ty) && !this.isEnemyBlocked(tx, ty)) {
        px = tx;
        py = ty;
        break;
      }
    }
    foe.x = px;
    foe.y = py;
    foe.z = this.ctx.surfaceZ(px, py);
    foe.yaw = Math.atan2(fireX - px, fireY - py);
    if (foe.brain) (foe.brain as { campId?: string }).campId = campId;
    return foe;
  }

  /** Spawn the bosslike Cinder Titan with telegraphed Ground Slam, Cinder Charge & knockdown. */
  spawnBoss(opts?: { allowGuardian?: boolean; preferAngle?: number }): Enemy {
    let x = 0, y = 250;
    let placed = false;
    if (opts?.preferAngle !== undefined) {
      const offsets = [0, 0.3, -0.3, 0.6, -0.6, 1.0, -1.0, 1.5, -1.5, Math.PI];
      for (const off of offsets) {
        const a = opts.preferAngle + off;
        const r = 235 + this.ctx.rand() * 45;
        const cx = Math.cos(a) * r;
        let cy = Math.sin(a) * r;
        if (this.ctx.isWater(cx, cy)) {
          cy = this.ctx.riverCenterY(cx) - this.ctx.riverSide * (this.ctx.riverHalfWidth(cx) + 22);
        }
        if (!this.ctx.isWater(cx, cy) && !this.isEnemyBlocked(cx, cy)) {
          x = cx;
          y = cy;
          placed = true;
          break;
        }
      }
    }
    if (!placed) {
      for (let tries = 0; tries < 12; tries++) {
        const a = this.ctx.rand() * Math.PI * 2;
        const r = 235 + this.ctx.rand() * 45;
        x = Math.cos(a) * r;
        y = Math.sin(a) * r;
        if (this.ctx.isWater(x, y)) {
          y = this.ctx.riverCenterY(x) - this.ctx.riverSide * (this.ctx.riverHalfWidth(x) + 22);
        }
        if (!this.isEnemyBlocked(x, y)) break;
      }
    }
    const climbing = opts?.allowGuardian !== false && !this.ctx.stage ? this.ctx.climbingGuardian() : null;
    const mouth = !this.ctx.cave && climbing ? this.ctx.caveEntrance : null;
    if (mouth) {
      // Place it on walkable ground in front of the mouth so the reveal matches its route.
      const near = [18, 26, 34].flatMap(r => [0, -0.8, 0.8, -1.6, 1.6].map(a => ({
        x: mouth.x + Math.sin(a) * r,
        y: mouth.y - Math.cos(a) * r,
      }))).find(p => !this.isEnemyBlocked(p.x, p.y) && !this.ctx.isWater(p.x, p.y));
      if (near) ({ x, y } = near);
    }
    const threat = Math.min(this.ctx.day, CINDER_TRIAL_NIGHT + 5);
    // The giant Titan that closes Act II is a size up on the night's ordinary one.
    const giant = !this.ctx.stage && this.ctx.day === GIANT_NIGHT;
    const maxHp = Math.round((230 + threat * 39) * (giant ? GIANT_HP_MULT : 1) * bySize(GROUP_BOSS_HP, this.ctx.players.length));
    const speed = (0.82 + Math.max(0, threat - 4) * 0.018) * (this.ctx.hasOath("swift-foes") ? SWIFT_FOES_SPEED : 1);
    const damage = Math.round(18 * (1 + (threat - 1) * 0.05) * (giant ? GIANT_DAMAGE_MULT : 1));
    const task = !this.ctx.stage && this.ctx.taskPool.length > 0 ? this.ctx.taskPool[this.taskCursor++ % this.ctx.taskPool.length] : undefined;
    const id = this.ctx.nextId();
    const boss: Enemy = {
      id,
      kind: "titan",
      x,
      y,
      z: this.ctx.surfaceZ(x, y),
      vx: 0,
      vy: 0,
      yaw: Math.atan2(-x, -y),
      hp: maxHp,
      maxHp,
      speed,
      damage,
      hitFlash: 0,
      attackCd: 0,
      taskTitle: task?.title,
      accent: "#ff5a2a",
      isBoss: true,
      brain: FOES.titan.brain!(id),
      giant: giant || undefined,
    };
    // Night 9: the cavern guardian climbs out with the wounds it carries, and hits harder than a Titan.
    if (climbing) {
      const look = caveBossFor(climbing.seed);
      Object.assign(boss, {
        hp: climbing.hp, maxHp: climbing.maxHp, guardian: true, title: look.name.toUpperCase(), accent: look.color,
        damage: Math.round(damage * GUARDIAN_SURFACE_DAMAGE_MULT), taskTitle: undefined,
      });
    }
    this.ctx.enemies.push(boss);
    this.ctx.events.push("sting-boss");
    if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 3.5);
    // The camera goes to see it arrive (the cavern places its bosses itself, then sends the camera).
    if (!this.ctx.stage && this.ctx.day <= CINDER_TRIAL_NIGHT) {
      this.ctx.startCutaway("boss", boss.x, boss.y, boss.z + 10, { foeId: boss.id });
    }
    if (climbing) this.ctx.banner(`THE ${boss.title} CLIMBS OUT!`, boss.accent);
    else this.ctx.banner(
      task?.title ? `BOSS: CINDER TITAN · ${task.title.slice(0, 18).toUpperCase()}` : "BOSS: CINDER TITAN APPROACHES!",
      "#ff5a2a",
    );
    return boss;
  }


  /** Steer around a body ahead on the final approach, before separation has to push.
   * Keep a forward component so the back rank can still reach the fire. */
  private campTurn(e: Enemy, angle: number): number {
    const ux = Math.cos(angle), uy = Math.sin(angle);
    let nearest = 26, turn = 0;
    for (const other of this.ctx.enemies) {
      if (other === e || other.hp <= 0 || other.fleeing || FOES[other.kind].flies) continue;
      const dx = other.x - e.x, dy = other.y - e.y;
      const ahead = dx * ux + dy * uy;
      if (ahead < 1 || ahead >= nearest) continue;
      const side = ux * dy - uy * dx;
      if (Math.abs(side) >= 15) continue;
      nearest = ahead;
      const sign = Math.abs(side) < 1 ? (e.id & 1 ? 1 : -1) : -Math.sign(side);
      turn = sign * Math.min(1, (26 - ahead) / 10) * (1 - Math.abs(side) / 15);
    }
    return turn;
  }

  isEnemyBlocked(x: number, y: number, climber = false, z?: number): boolean {
    if (this.ctx.stage) return !this.ctx.canWalkTo(x, y, climber, z);
    if (this.ctx.isWater(x, y)) return true;
    if (Math.hypot(x - this.ctx.tent.x, y - this.ctx.tent.y) < 19) return true;
    for (const r of rocksNear(this.ctx.rocks, x, y)) {
      if (Math.abs(r.x - x) > ROCK_REACH || Math.abs(r.y - y) > ROCK_REACH) continue;
      if (Math.hypot(x - r.x, y - r.y) < rockRadius(r)) return true;
    }
    if (this.ctx.isCaveEntranceBlocked(x, y)) return true;
    return false;
  }

  knockHeroDown(x: number, y: number, duration = 45): void {
    const hero = this.ctx.hero;
    if (hero.knockGrace > 0) return;
    this.ctx.soundAt("body-fall", hero);
    const distance = Math.hypot(hero.x - x, hero.y - y);
    const dx = distance > 0.1 ? (hero.x - x) / distance : 0;
    const dy = distance > 0.1 ? (hero.y - y) / distance : -1;
    hero.knockdownTimer = duration;
    hero.knockdownFrom = duration;
    hero.knockGrace = 150;
    hero.knockVx = dx * 3.4;
    hero.knockVy = dy * 3.4;
    hero.yaw = Math.atan2(-dx, -dy);
    this.ctx.moveTarget = null;
    this.ctx.pops.push({ text: "KNOCKED DOWN!", color: "#ff7242", x: hero.x, y: hero.y, z: hero.z + 28, life: 55 });
  }

  stepEnemies(): void {
    this.stepWave();
    this.ctx.turnBack();
  }

  /** Any standing Mystic's frost slows what comes near them. */
  private inFrost(e: Enemy): boolean {
    let cold = false;
    this.ctx.eachStanding(() => {
      const { hero } = this.ctx;
      cold ||= this.ctx.heroClass === "magic" && this.ctx.hasSkill("frost-ward") && Math.hypot(hero.x - e.x, hero.y - e.y) <= FROST_R;
    });
    return cold;
  }

  private stepWave(): void {
    const stage = this.ctx.stage;
    const frostWard = !this.ctx.shared && this.ctx.heroClass === "magic" && this.ctx.hasSkill("frost-ward");
    this.ctx.stepFoeShots();
    // A glob that ends the run, the cavern expedition or the climb leaves a different wave in `enemies`.
    if (this.ctx.state !== "play" || stage !== this.ctx.stage) return;
    for (let i = this.ctx.enemies.length - 1; i >= 0; i--) {
      const e = this.ctx.enemies[i];
      if (e.hp <= 0) {
        this.ctx.enemies.splice(i, 1);
        continue;
      }
      this.ctx.turnToPrey(e);
      if (e.hitFlash > 0) e.hitFlash--;
      if (e.struck) e.struck--;
      if (e.burn && this.stepBurn(e)) continue;
      if (e.pinned && e.pinned > 0) e.pinned--;
      if (e.chilled) e.chilled--;
      // The guardian's escape is scripted by the cavern (`CaveMode.stepGuardian`).
      if (e.fleeing) continue;
      if (e.attackCd > 0) e.attackCd--;
      if (e.aggroTimer && e.aggroTimer > 0) e.aggroTimer--;
      if (e.warded && e.warded > 0) e.warded--;
      const def = FOES[e.kind], brain = e.brain as never;
      def.tick?.(brain, this.ctx.t);

      const dHero = Math.hypot(this.ctx.hero.x - e.x, this.ctx.hero.y - e.y);
      const dFire = stage ? Infinity : Math.hypot(this.ctx.fire.x - e.x, this.ctx.fire.y - e.y);

      if (e.nest) {
        // A burrow wakes when the hero comes into the room and keeps two imps out at most.
        if (dHero < 200 && --e.nest.timer <= 0) {
          e.nest.timer = 260;
          const brood = this.ctx.enemies.filter(o => o.parentId === e.id && o.hp > 0).length;
          if (brood < 2) {
            const imp = this.spawnWaveEnemy("imp");
            const a = this.ctx.rand() * Math.PI * 2;
            const x = e.x + Math.cos(a) * 10, y = e.y + Math.sin(a) * 10;
            Object.assign(imp, this.ctx.canWalkTo(x, y) ? { x, y } : { x: e.x, y: e.y }, { parentId: e.id, aggroTimer: 120 });
            imp.z = this.ctx.surfaceZ(imp.x, imp.y);
            this.ctx.burst(e.x, e.y, e.z + 6, "#c98a5a", 7);
          }
        }
        continue;
      }
      if (e.dormant) {
        if (--e.dormant > 0 && dHero > 84 && (e.aggroTimer ?? 0) <= 0) continue;
        e.dormant = 0;
        e.aggroTimer = 90;
        this.ctx.pops.push({ text: "!", color: "#ffd58c", x: e.x, y: e.y, z: e.z + 18, life: 30 });
      }

      if (e.lost) continue;

      // A wound-up strike plants the foe until it lands.
      if (e.windup) {
        e.yaw = Math.atan2((e.aim?.x ?? this.ctx.hero.x) - e.x, (e.aim?.y ?? this.ctx.hero.y) - e.y);
        if (--e.windup > 0) continue;
        e.windup = 0;
        e.struck = STRIKE_TICKS;
        e.struckShot = !!e.aim;
        if (e.aim) {
          this.ctx.launchFoeShot(e, e.aim);
          e.aim = undefined;
          e.attackCd = 120;
        } else {
          e.attackCd = 45;
          this.ctx.soundAt("foe-melee-strike", e);
          if (dHero <= STRIKE_REACH[e.kind] && this.ctx.hero.hurtTimer <= 0 && this.strikeHero(e.damage)) return;
        }
        continue;
      }
      // A kind's own reaction (the stalker's crouch, then spring).
      if (recovering(e, def.tuning)) continue;
      if (def.react?.(e, brain, this.foeCtx)) continue;

      // A kind that moves its own way (the bat's swoops) does so here.
      if (!e.caveBoss) {
        const acted = def.act?.(e, brain, this.foeCtx, dHero, dFire);
        if (acted === "end") return;
        if (acted === "done") continue;
      }

      if (e.caveBoss && this.ctx.stepCaveBoss(e, dHero)) {
        if (this.ctx.stage !== stage || this.ctx.hero.hp <= 0) return;
        continue;
      }

      // ── Archetype Target Selection ──
      const chosen = def.target?.(e, brain, this.foeCtx, dHero, dFire);
      if (chosen === "hold") continue;
      let targetHero = chosen ?? false;

      targetHero ||= !!stage;
      let tx = targetHero ? this.ctx.hero.x : this.ctx.fire.x;
      let ty = targetHero ? this.ctx.hero.y : this.ctx.fire.y;

      // Kinds that fight from a distance hold a band of range: close in, back off, or plant and act.
      // A ranged foe below a collapsed floor must take the ramp before trying to keep its distance.
      const collapsedAt = (x: number, y: number) => {
        const key = caveTileKey(x, y);
        return stage?.traps.some(trap => trap.kind === "collapse" && trap.state === "spent" &&
          trap.lane.some(cell => caveTileKey(cell.x, cell.y) === key));
      };
      const hasCollapse = !!stage?.collapses && !!def.holdRange;
      const climbingOut = hasCollapse && e.z < this.ctx.hero.z && collapsedAt(e.x, e.y);
      const held = climbingOut ? undefined : def.holdRange?.(e, brain, this.foeCtx, tx, ty, targetHero);
      if (held === "plant") {
        e.z = this.ctx.surfaceZ(e.x, e.y, e.z);
        continue;
      }
      const backOff = !!held;
      if (held) {
        tx = held.x;
        ty = held.y;
      }
      const climber = !!def.climb && !!stage;

      let waypoint = held && !held.travels ? null : stage
        ? (def.flies ? null : this.ctx.foeWaypoint(e.x, e.y, climber, e.z))
        : this.ctx.bridgeWaypoint(e.x, e.y, tx, ty, true);
      let detour: ReturnType<typeof detourStep> = null;
      // The stage's own routes know its walls; out in the valley a stuck foe looks for its own.
      if (!stage && !def.flies && !e.pinned && !(held && !held.travels)) {
        detour = detourStep(e, waypoint?.x ?? tx, waypoint?.y ?? ty, !!waypoint, (x, y) => !this.isEnemyBlocked(x, y),
          (ax, ay, bx, by) => !this.isEnemyBlocked((ax + bx) / 2, (ay + by) / 2) && !this.ctx.crossesBridgeRail(ax, ay, bx, by));
        waypoint = detour ?? waypoint;
      }
      if (waypoint) {
        tx = waypoint.x;
        ty = waypoint.y;
      }

      const dx = tx - e.x, dy = ty - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      e.yaw = Math.atan2(dx, dy);

      // The kind's lunge, charge or rage.
      let moveSpeed = def.speed ? def.speed(e, brain, e.speed) : e.speed;
      // A rope arrow holds it; the Mystic's frost ward slows it.
      if (e.pinned) moveSpeed = 0;
      else if (e.chilled || (!def.flies && (frostWard ? dHero <= FROST_R : this.ctx.shared && this.inFrost(e)))) moveSpeed *= FROST_SLOW;

      const blocked = (bx: number, by: number) => this.isEnemyBlocked(bx, by, climber, e.z) ||
        (hasCollapse && backOff && !!collapsedAt(bx, by));
      // Bridge mouths and collapsed ramps are transit points: keep going past melee range.
      if (dist > (waypoint || climbingOut ? 1 : 18)) {
        if (waypoint) moveSpeed = Math.min(moveSpeed, dist);
        const prevX = e.x, prevY = e.y;
        let baseAng = Math.atan2(dy, dx);
        if (def.heading) baseAng = def.heading(e, brain, baseAng, !!waypoint, dist);
        if (!targetHero && !waypoint && !backOff && !def.holdRange && !e.isBoss && !def.flies &&
            dist > 22 && dist <= 52 && moveSpeed > 0) {
          const turn = this.campTurn(e, baseAng);
          baseAng += turn;
          e.yaw -= turn;
        }
        const ux = Math.cos(baseAng), uy = Math.sin(baseAng);
        const nx = e.x + ux * moveSpeed;
        const ny = e.y + uy * moveSpeed;
        const lookDist = Math.min(dist - (waypoint ? 1 : 12), Math.max(moveSpeed * 2, 10));
        const directBlocked =
          blocked(nx, ny) ||
          (lookDist > moveSpeed && blocked(e.x + ux * lookDist, e.y + uy * lookDist));

        if (e.steerTimer && e.steerTimer > 0) {
          e.steerTimer--;
          if (!directBlocked && (waypoint || !blocked(e.x + ux * 16, e.y + uy * 16))) {
            e.steerTimer = 0;
          }
        }

        if (detour) {
          // Already checked step by step: skirting would only lead it off its way.
          const step = Math.min(moveSpeed, dist);
          e.x += (dx / dist) * step;
          e.y += (dy / dist) * step;
        } else if (!directBlocked && !(e.steerTimer && e.steerTimer > 0) && !this.ctx.crossesBridgeRail(prevX, prevY, nx, ny)) {
          e.x = nx;
          e.y = ny;
        } else {
          // Pick a consistent skirt direction around rocks/tent so enemies never oscillate in pockets
          if (!e.steerDir || !(e.steerTimer && e.steerTimer > 0)) {
            const probe = 16;
            const leftOpen = !blocked(e.x + Math.cos(baseAng + 0.85) * probe, e.y + Math.sin(baseAng + 0.85) * probe);
            const rightOpen = !blocked(e.x + Math.cos(baseAng - 0.85) * probe, e.y + Math.sin(baseAng - 0.85) * probe);
            if (leftOpen !== rightOpen) e.steerDir = leftOpen ? 1 : -1;
            else e.steerDir = (e.id & 1) === 0 ? 1 : -1;
            e.steerTimer = 26;
          }
          const dir = e.steerDir;
          const angles = [0.55 * dir, 0.95 * dir, 1.35 * dir, 1.75 * dir, 2.15 * dir, -0.85 * dir, -1.55 * dir, -2.15 * dir];
          let stepped = false;
          for (const off of angles) {
            const sx = e.x + Math.cos(baseAng + off) * moveSpeed;
            const sy = e.y + Math.sin(baseAng + off) * moveSpeed;
            if (!blocked(sx, sy) && !this.ctx.crossesBridgeRail(e.x, e.y, sx, sy)) {
              e.x = sx;
              e.y = sy;
              e.yaw = Math.atan2(sx - prevX, sy - prevY);
              stepped = true;
              break;
            }
          }
          if (!stepped) {
            if (!blocked(nx, e.y) && !this.ctx.crossesBridgeRail(e.x, e.y, nx, e.y)) e.x = nx;
            else if (!blocked(e.x, ny) && !this.ctx.crossesBridgeRail(e.x, e.y, e.x, ny)) e.y = ny;
            else if (blocked(e.x, e.y)) {
              // If knocked into a stone/tent radius, gently nudge back out toward open ground
              for (let k = 0; k < 8; k++) {
                const a = (k / 8) * Math.PI * 2;
                const ex = e.x + Math.cos(a) * Math.max(2.5, moveSpeed * 2);
                const ey = e.y + Math.sin(a) * Math.max(2.5, moveSpeed * 2);
                if (!blocked(ex, ey) && !this.ctx.crossesBridgeRail(e.x, e.y, ex, ey)) { e.x = ex; e.y = ey; break; }
              }
            }
          }
        }

        const moved = Math.hypot(e.x - prevX, e.y - prevY);
        if (moved < moveSpeed * 0.25) {
          e.stuckTicks = (e.stuckTicks ?? 0) + 1;
          if (e.stuckTicks >= 16) {
            e.steerDir = e.steerDir === 1 ? -1 : 1;
            e.steerTimer = 34;
            e.stuckTicks = 0;
          }
        } else {
          e.stuckTicks = 0;
        }
      }
      if (climber) {
        // A climber scales a wall rather than stepping it: ease up or down the face.
        def.climb!(e, brain, this.ctx.surfaceZ(e.x, e.y, e.z));
      } else {
        e.z = this.ctx.surfaceZ(e.x, e.y, e.z);
      }

      if (dFire <= 22 && e.attackCd === 0 && this.ctx.fire.hurtTimer === 0) {
        e.attackCd = 54;
        this.ctx.fire.hurtTimer = 18;
        const bite = e.damage * (def.fireBite ?? 0.78);
        // A brute tears at a storm windbreak before it can reach the fire.
        const shielded = e.kind === "brute" && this.ctx.shieldFire(bite);
        if (!shielded && this.ctx.strikeFire(bite, 3)) return;
      }

      if (dHero <= 20 && e.attackCd === 0 && this.ctx.hero.hurtTimer <= 0) {
        // Every melee foe winds up first (the renderer draws its reach on the ground).
        def.beginMelee?.(brain);
        e.aim = undefined;
        e.windup = e.windupMax = STRIKE_WINDUP[e.kind];
        this.ctx.soundAt("foe-melee-tell", e);
        if (!e.windup) {
          e.struck = STRIKE_TICKS;
          e.struckShot = false;
          e.attackCd = 45;
          if (this.strikeHero(e.damage)) return;
        }
      }
    }

    // Soft pairwise separation so ground foes spread into arcs instead of stacking on one pixel
    const len = this.ctx.enemies.length;
    for (let i = 0; i < len; i++) {
      const a = this.ctx.enemies[i];
      if (a.hp <= 0 || FOES[a.kind].flies || FOES[a.kind].braced?.(a.brain as never)) continue;
      const fixed = holdsGround(a);
      for (let j = i + 1; j < len; j++) {
        const b = this.ctx.enemies[j];
        if (b.hp <= 0 || FOES[b.kind].flies || FOES[b.kind].braced?.(b.brain as never)) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const minSep = a.isBoss || b.isBoss ? 22 : 15;
        const d2 = dx * dx + dy * dy;
        if (d2 >= minSep * minSep) continue;
        const d = Math.sqrt(d2) || 0.01;
        const push = Math.min(1.1, (minSep - d) * 0.14);
        const ux = d > 0.05 ? dx / d : Math.cos(a.id + b.id);
        const uy = d > 0.05 ? dy / d : Math.sin(a.id + b.id);
        const ax = a.x - ux * push, ay = a.y - uy * push;
        const bx = b.x + ux * push, by = b.y + uy * push;
        if (!fixed && !this.isEnemyBlocked(ax, ay) && !this.ctx.crossesBridgeRail(a.x, a.y, ax, ay)) { a.x = ax; a.y = ay; }
        if (!holdsGround(b) && !this.isEnemyBlocked(bx, by) && !this.ctx.crossesBridgeRail(b.x, b.y, bx, by)) { b.x = bx; b.y = by; }
      }
    }
  }

  /** Fire arrows: the burn bites every `BURN_EVERY` ticks. True when it killed the foe. */
  private stepBurn(e: Enemy): boolean {
    const burn = e.burn!;
    if (--burn.t <= 0) { e.burn = undefined; return false; }
    if (!this.ctx.calm && (burn.t & 3) === 0) {
      const a = (e.id * 2.4 + burn.t * 0.9) % (Math.PI * 2);
      this.ctx.particles.push({
        x: e.x + Math.cos(a) * 4, y: e.y + Math.sin(a) * 4, z: e.z + 8 + (burn.t % 7),
        vx: 0, vy: 0, vz: 0.5, size: 2, color: "#ff8a3d", life: 16, maxLife: 16, kind: "ember",
      });
    }
    if (burn.t % BURN_EVERY !== 0) return false;
    this.damageEnemy(e, burn.dmg, 0, 0, false);
    return e.hp <= 0;
  }

  /** Ember blink: the Mystic blinks clear of a blow, away from the nearest foe. True when it did. */
  private emberBlink(): boolean {
    const hero = this.ctx.hero;
    if (this.ctx.heroClass !== "magic" || hero.blinkCd > 0 || !this.ctx.hasSkill("ember-blink")) return false;
    let near: Enemy | null = null, nearD = Infinity;
    for (const e of this.ctx.enemies) {
      const d = Math.hypot(e.x - hero.x, e.y - hero.y);
      if (e.hp > 0 && d < nearD) { near = e; nearD = d; }
    }
    const away = near ? Math.atan2(hero.y - near.y, hero.x - near.x) : hero.yaw;
    for (const turn of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8]) {
      for (const dist of [BLINK_DIST, BLINK_DIST * 0.6]) {
        const x = hero.x + Math.cos(away + turn) * dist, y = hero.y + Math.sin(away + turn) * dist;
        if (!this.ctx.cave && Math.hypot(x, y) > WORLD_R - 10) continue;
        // Never through a shut gate or the rock.
        if (!this.ctx.canWalkTo(x, y, false, hero.z) || !this.ctx.lineIsClear(hero.x, hero.y, x, y)) continue;
        this.ctx.burst(hero.x, hero.y, hero.z + 8, "#ffad58", 10);
        Object.assign(hero, { x, y, z: this.ctx.surfaceZ(x, y, hero.z), blinkCd: Math.round(BLINK_COOLDOWN * EMBER_HEART[this.ctx.relicLevel("ember-heart")]), hurtTimer: 14 });
        this.ctx.moveTarget = null;
        this.ctx.burst(x, y, hero.z + 8, "#ffad58", 10);
        this.ctx.events.push("fire-magic");
        this.ctx.pops.push({ text: "BLINK!", color: "#ffad58", x, y, z: hero.z + 24, life: 34 });
        return true;
      }
    }
    return false;
  }

  /** A foe's blow lands on the hero. True when it ends the run. */
  strikeHero(damage: number, shake = 2.5): boolean {
    if (this.emberBlink()) return false;
    const taken = this.ctx.damageToHero(damage, this.ctx.heroClass === "melee" ? 0.75 : 1);
    this.ctx.hero.hp = Math.max(0, this.ctx.hero.hp - taken);
    this.ctx.hero.hurtTimer = 14;
    this.ctx.events.push("hero-hurt");
    if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, shake);
    this.ctx.pops.push({ text: `-${taken} HP`, color: "#ff4d6d", x: this.ctx.hero.x, y: this.ctx.hero.y, z: this.ctx.hero.z + 22, life: 40 });
    if (this.ctx.hero.hp > 0) return false;
    this.ctx.endRun("FALLEN IN THE DARK WOODS", "hero");
    // In a group they only go down, while a friend still stands.
    return !this.ctx.heroDown || this.ctx.state !== "play";
  }
}
