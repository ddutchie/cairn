/**
 * The little fire and its wards: stoking it, planting torches, how far its light
 * reaches, and what the Hearth Ward takes off the blows that land on it and on
 * the hero. The fire and torches stay on the sim.
 */
import { clamp } from "../../pixel/kinds";
import { SURVIVE_NIGHTS } from "../night-waves";
import { FIRE_FEED_RANGE, FIRE_MAX, FIRE_START, MAX_TORCHES, TORCH_COST, WOOD_FUEL, WORLD_R } from "../tuning";
import { HEARTH_IRON_BLOCK, HEARTH_IRON_REACH } from "../relics";
import { HEARTH_SHIELD_BLOCK, HEARTH_SHIELD_R } from "../skills";
import type { SimCtx } from "./ctx";

export type FireCtx = Pick<SimCtx,
  | "addScore" | "armorGuard" | "burst" | "calm" | "canWalkTo" | "cave" | "relicLevel" | "relicStats" | "endRun" | "events" | "fire"
  | "grateMult" | "hasOath" | "hasSkill" | "hero" | "heroDown" | "eachStanding" | "heroClass" | "phase"
  | "nearbyEdgeEvent" | "nearbyNpc" | "nearbyRimNomad" | "nextId" | "nightsSurvived" | "particles" | "pops"
  | "rand" | "shake" | "soundAt" | "state" | "surfaceZ" | "torches">;

export class FireSystem {
  constructor(private readonly ctx: FireCtx) {}

  get hearthWard(): number {
    return this.ctx.nightsSurvived >= SURVIVE_NIGHTS ? 0.20 : 0;
  }

  /** The Warden's hearth shield: up while they stand by the fire. */
  get hearthShieldUp(): boolean {
    return this.ctx.heroClass === "melee" && !this.ctx.cave && this.heroFireDist <= HEARTH_SHIELD_R * HEARTH_IRON_REACH[this.ctx.relicLevel("hearth-iron")] &&
      this.ctx.hasSkill("hearth-shield");
  }

  damageToFire(damage: number): number {
    // In a group, whoever stands there as Warden shields it.
    let shield = 0;
    this.ctx.eachStanding(() => {
      if (this.hearthShieldUp) shield = Math.max(HEARTH_SHIELD_BLOCK, HEARTH_IRON_BLOCK[this.ctx.relicLevel("hearth-iron")]);
    });
    return Math.max(1, Math.round(damage * (1 - this.hearthWard) * (1 - shield) * this.ctx.grateMult));
  }

  damageToHero(damage: number, classMultiplier: number): number {
    return Math.max(1, Math.round(damage * classMultiplier * (1 - this.ctx.armorGuard) * this.ctx.relicStats.guard));
  }

  /** Distance from hero to the main campfire. */
  get heroFireDist(): number {
    return Math.hypot(this.ctx.hero.x - this.ctx.fire.x, this.ctx.hero.y - this.ctx.fire.y);
  }

  /** Can the player stoke / light the main fire right now? */
  get canFeedFire(): boolean {
    // Cold Hearth (a Valhalla oath): the fire takes no wood after dark.
    if (this.ctx.hasOath("cold-hearth") && this.ctx.phase === "night") return false;
    // Fuel burns in fractions. A second press at capacity must not spend
    // another log for a rounded "+0 FIRE" or award points.
    const { lit, fuel, maxFuel } = this.ctx.fire;
    if (lit && Math.round(maxFuel - fuel) < 1) return false;
    return this.ctx.state === "play" && !this.ctx.heroDown && this.ctx.hero.wood > 0 && this.heroFireDist <= FIRE_FEED_RANGE;
  }

  get canPlaceTorch(): boolean {
    return (
      this.ctx.state === "play" && !this.ctx.heroDown &&
      !this.ctx.hasOath("no-torches") && !this.ctx.hasOath("lantern-bearer") &&
      this.ctx.hero.wood >= TORCH_COST &&
      this.ctx.torches.length < MAX_TORCHES &&
      !this.ctx.nearbyNpc &&
      !this.ctx.nearbyRimNomad &&
      !this.ctx.nearbyEdgeEvent &&
      !this.canFeedFire &&
      this.heroFireDist > 92 &&
      this.ctx.canWalkTo(this.ctx.hero.x, this.ctx.hero.y)
    );
  }

  /** Plant a portable Camp Torch for 2 wood (illuminates dark woods & zaps nearby night foes for 2 nights). */
  placeTorch(): boolean {
    if (!this.canPlaceTorch) return false;
    const fx = clamp(this.ctx.hero.x + Math.sin(this.ctx.hero.yaw) * 10, -WORLD_R, WORLD_R);
    const fy = clamp(this.ctx.hero.y + Math.cos(this.ctx.hero.yaw) * 10, -WORLD_R, WORLD_R);
    const tx = this.ctx.canWalkTo(fx, fy) ? fx : this.ctx.hero.x;
    const ty = this.ctx.canWalkTo(fx, fy) ? fy : this.ctx.hero.y;
    const tz = this.ctx.surfaceZ(tx, ty);
    this.ctx.hero.wood -= TORCH_COST;
    this.ctx.torches.push({
      id: this.ctx.nextId(),
      x: tx,
      y: ty,
      z: tz,
      nightsLeft: 2 + this.ctx.relicLevel("tallow"),
      cd: 0,
    });
    this.ctx.addScore(45);
    this.ctx.events.push("feed");
    this.ctx.pops.push({
      text: "TORCH PLACED!",
      color: "#ffb347",
      x: tx,
      y: ty,
      z: tz + 20,
      life: 55,
    });
    this.ctx.burst(tx, ty, tz + 10, "#ffb347", 10);
    return true;
  }

  /** Light or feed the main fire with 1 wood. */
  feedFire(): boolean {
    if (!this.canFeedFire) return false;
    this.ctx.hero.wood--;
    const wasLit = this.ctx.fire.lit;
    const before = this.ctx.fire.fuel;
    this.ctx.fire.lit = true;
    this.ctx.fire.fuel = clamp((wasLit ? this.ctx.fire.fuel : FIRE_START - WOOD_FUEL) + WOOD_FUEL, 0, this.ctx.fire.maxFuel);
    this.ctx.fire.level = this.ctx.fire.fuel >= 85 ? 3 : this.ctx.fire.fuel >= 45 ? 2 : 1;
    this.ctx.fire.stoked = 25;
    this.ctx.fire.lowFuel = this.ctx.fire.fuel < 25;
    this.ctx.addScore(wasLit ? 15 : 40);
    this.ctx.soundAt(wasLit ? "amb-log" : "world-fire-light", this.ctx.fire);
    this.ctx.events.push("feed");
    this.ctx.pops.push({
      text: wasLit ? `+${Math.round(this.ctx.fire.fuel - before)} FIRE` : "FIRE LIT!",
      color: "#ffb347",
      x: this.ctx.fire.x,
      y: this.ctx.fire.y,
      z: 18,
      life: 55,
    });
    for (let i = 0; i < 12; i++) {
      const a = this.ctx.rand() * Math.PI * 2;
      const sp = 0.4 + this.ctx.rand() * 1.2;
      this.ctx.particles.push({
        x: this.ctx.fire.x + (this.ctx.rand() - 0.5) * 8,
        y: this.ctx.fire.y + (this.ctx.rand() - 0.5) * 8,
        z: 6 + this.ctx.rand() * 6,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        vz: 1.0 + this.ctx.rand() * 1.4,
        size: 2,
        color: i % 2 ? "#ffb347" : "#fff2a0",
        life: 32,
        maxLife: 32,
        kind: "ember", hearth: true,
      });
    }
    return true;
  }

  /** Current light radius of the main campfire (scales with fuel and hearth upgrades). */
  get fireLightRadius(): number {
    if (!this.ctx.fire.lit || this.ctx.fire.fuel <= 0) return 48;
    const k = clamp(this.ctx.fire.fuel / FIRE_MAX, 0.15, 1.4);
    return 115 + k * 185;
  }

  /** A blow on the fire eats its fuel. True when it puts the fire out. */
  strikeFire(damage: number, shake = 0): boolean {
    const fireDamage = this.damageToFire(damage);
    // Refresh one HUD cue independently of combat invulnerability.
    this.ctx.fire.hitNotice = 60;
    this.ctx.eachStanding(() => {
      if (!this.hearthShieldUp) return;
      const { hero } = this.ctx;
      this.ctx.burst((hero.x + this.ctx.fire.x) / 2, (hero.y + this.ctx.fire.y) / 2, hero.z + 12, "#ffd58c", 8);
    });
    this.ctx.fire.fuel = Math.max(0, this.ctx.fire.fuel - fireDamage);
    this.ctx.events.push("hearth-hit");
    if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, shake);
    this.ctx.pops.push({ text: `-${fireDamage} FIRE`, color: "#ff4d6d", x: this.ctx.fire.x, y: this.ctx.fire.y, z: 20, life: 45 });
    if (this.ctx.fire.fuel > 0) return false;
    this.ctx.endRun("THE LITTLE FIRE WAS EXTINGUISHED", "fire");
    return true;
  }
}
