/**
 * Cozy mode: sitting with a penguin by the fire while the clock and the fight
 * hold still, with only embers, fireflies and the odd hop.
 */
import type { Penguin } from "../systems/penguins";
import type { SimCtx } from "./ctx";

export type CozyCtx = Pick<SimCtx,
  | "calm" | "canWalkTo" | "cozyMode" | "cozyPenguinId" | "dragCurrent" | "dragMoved" | "dragOrigin" | "events"
  | "fire" | "groundHeight" | "hero" | "shared" | "keys" | "moveTarget" | "npcTrade" | "nomadTrade" | "npcUnlock" | "particles" | "penguins"
  | "pops" | "rand" | "showMap" | "showSheet" | "soundAt" | "soundRand" | "state" | "surfaceZ" | "t">;

export class CozySystem {
  constructor(private readonly ctx: CozyCtx) {}

  cozySavedHero: { x: number; y: number; z: number; yaw: number } | null = null;

  /** Friendly penguin warming up near the campfire within reach of the hero. */
  get nearbyCozyPenguin(): Penguin | null {
    // It holds the world still, so a group has no such break.
    if (this.ctx.shared || this.ctx.state !== "play" || !this.ctx.fire.lit || this.ctx.cozyMode) return null;
    let best: Penguin | null = null;
    let bestD = 44;
    for (const p of this.ctx.penguins) {
      if (Math.hypot(p.x - this.ctx.fire.x, p.y - this.ctx.fire.y) > 64) continue;
      const d = Math.hypot(p.x - this.ctx.hero.x, p.y - this.ctx.hero.y);
      if (d <= bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  /** Zoom into a calm, ambient fireside break beside the campfire and a penguin (pauses combat & clock). */
  enterCozyMode(p: Penguin): boolean {
    if (this.ctx.shared || this.ctx.state !== "play" || !this.ctx.fire.lit || this.ctx.npcUnlock || this.ctx.npcTrade || this.ctx.nomadTrade) return false;
    if (Math.hypot(p.x - this.ctx.fire.x, p.y - this.ctx.fire.y) > 68) return false;
    this.ctx.cozyMode = true;
    this.ctx.cozyPenguinId = p.id;
    this.ctx.soundAt("penguin-noot", p);
    this.ctx.showMap = false;
    this.ctx.showSheet = false;
    this.ctx.keys.clear();
    this.ctx.moveTarget = null;
    this.ctx.dragOrigin = null;
    this.ctx.dragCurrent = null;
    this.ctx.dragMoved = false;

    this.cozySavedHero = { x: this.ctx.hero.x, y: this.ctx.hero.y, z: this.ctx.hero.z, yaw: this.ctx.hero.yaw };

    // Settle the penguin right at the hearth facing the flames
    const pDist = Math.hypot(p.x - this.ctx.fire.x, p.y - this.ctx.fire.y);
    if (pDist > 34 || pDist < 20) {
      const pa = Math.atan2(p.y - this.ctx.fire.y, p.x - this.ctx.fire.x);
      p.x = this.ctx.fire.x + Math.cos(pa) * 26;
      p.y = this.ctx.fire.y + Math.sin(pa) * 26;
      p.z = this.ctx.surfaceZ(p.x, p.y);
    }
    p.state = "cozy";
    p.yaw = Math.atan2(this.ctx.fire.x - p.x, this.ctx.fire.y - p.y);
    p.hopTimer = 22;

    // Place hero beside the penguin around the fire pit, facing the flames
    const pAng = Math.atan2(p.y - this.ctx.fire.y, p.x - this.ctx.fire.x);
    let hx = this.ctx.fire.x + Math.cos(pAng + 0.92) * 28;
    let hy = this.ctx.fire.y + Math.sin(pAng + 0.92) * 28;
    for (const off of [0.92, -0.92, 1.25, -1.25, 0.68, -0.68]) {
      const cx = this.ctx.fire.x + Math.cos(pAng + off) * 28;
      const cy = this.ctx.fire.y + Math.sin(pAng + off) * 28;
      if (this.ctx.canWalkTo(cx, cy)) {
        hx = cx;
        hy = cy;
        break;
      }
    }
    this.ctx.hero.x = hx;
    this.ctx.hero.y = hy;
    this.ctx.hero.z = this.ctx.surfaceZ(hx, hy);
    this.ctx.hero.vx = 0;
    this.ctx.hero.vy = 0;
    this.ctx.hero.swingTimer = 0;
    this.ctx.hero.yaw = Math.atan2(this.ctx.fire.x - hx, this.ctx.fire.y - hy);

    this.ctx.events.push("select");
    this.ctx.pops.push({ text: "COZY BY THE FIRE", color: "#fff2a0", x: p.x, y: p.y, z: p.z + 20, life: 70 });
    return true;
  }

  /** Leave Cozy Mode and return seamlessly to the active run. */
  exitCozyMode(): boolean {
    if (!this.ctx.cozyMode) return false;
    this.ctx.cozyMode = false;
    if (this.cozySavedHero) {
      this.ctx.hero.x = this.cozySavedHero.x;
      this.ctx.hero.y = this.cozySavedHero.y;
      this.ctx.hero.z = this.cozySavedHero.z;
      this.ctx.hero.yaw = this.cozySavedHero.yaw;
      this.cozySavedHero = null;
    }
    const p = this.ctx.penguins.find((q) => q.id === this.ctx.cozyPenguinId);
    if (p) p.hopTimer = 14;
    this.ctx.cozyPenguinId = null;
    this.ctx.events.push("panel");
    return true;
  }

  /** Ambient campfire embers, fireflies, and cozy penguin hops during Cozy Mode (clock & combat paused). */
  stepCozyAmbient(): void {
    // The penguin beside you chirps and flaps now and then.
    const buddy = this.ctx.penguins.find(q => q.id === this.ctx.cozyPenguinId);
    if (buddy && this.ctx.soundRand() < 0.006) this.ctx.soundAt(this.ctx.soundRand() < 0.65 ? "penguin-chirp" : "penguin-flap", buddy);
    if (this.ctx.fire.lit && (this.ctx.t & 1) === 0) {
      this.ctx.particles.push({
        x: this.ctx.fire.x + (this.ctx.rand() - 0.5) * 7,
        y: this.ctx.fire.y + (this.ctx.rand() - 0.5) * 7,
        z: 4,
        vx: (this.ctx.rand() - 0.5) * 0.22,
        vy: (this.ctx.rand() - 0.5) * 0.22,
        vz: 0.6 + this.ctx.rand() * 0.5,
        size: this.ctx.fire.level >= 2 ? 3 : 2,
        color: this.ctx.rand() < 0.45 ? "#fff2a0" : this.ctx.rand() < 0.8 ? "#ff9e44" : "#ff5232",
        life: 26,
        maxLife: 26,
        kind: "ember",
      });
    }
    if (!this.ctx.calm && (this.ctx.t & 9) === 0) {
      const a = this.ctx.rand() * Math.PI * 2;
      const r = 22 + this.ctx.rand() * 88;
      const fx = this.ctx.fire.x + Math.cos(a) * r;
      const fy = this.ctx.fire.y + Math.sin(a) * r;
      this.ctx.particles.push({
        x: fx,
        y: fy,
        z: this.ctx.groundHeight(fx, fy) + 6 + this.ctx.rand() * 14,
        vx: (this.ctx.rand() - 0.5) * 0.25,
        vy: (this.ctx.rand() - 0.5) * 0.25,
        vz: (this.ctx.rand() - 0.5) * 0.16,
        size: 2,
        color: this.ctx.rand() < 0.5 ? "#ffe58a" : "#c8ff7a",
        life: 48,
        maxLife: 48,
        kind: "firefly",
      });
    }
    for (const p of this.ctx.penguins) {
      if (p.hopTimer > 0) p.hopTimer--;
      if (p.state === "cozy") {
        p.yaw = Math.atan2(this.ctx.fire.x - p.x, this.ctx.fire.y - p.y);
        if (p.hopTimer === 0 && this.ctx.rand() < 0.008) p.hopTimer = 18;
      }
    }
  }
}
