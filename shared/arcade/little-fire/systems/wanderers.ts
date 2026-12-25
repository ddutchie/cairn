/**
 * The wanderers camped round the clearing and the wisps they keep: chatter,
 * trading and camp upgrades, and the babble voices that speak their lines.
 */
import { CampMoments } from "./camp-moments";
import { arcadeFx } from "../../pixel/fx-settings";
import { hudFrame } from "../../pixel/hud";
import { clamp } from "../../pixel/kinds";
import { tickerDuration } from "../../pixel/ui";
import { babblePlan, type BabbleStep, type Utterance, type VoiceName } from "../../pixel/voices";
import { WEAPONS } from "../equipment";
import { FOES } from "../foes";
import { SOLAR_EMBER_DMG } from "../relics";
import type { NpcTradeAction, WandererCamp } from "../sim";
import { CYCLE_FRAMES, NPC_TOPUP_COST, NPC_TOPUP_GAIN } from "../tuning";
import type { SimCtx } from "./ctx";

export type WandererCtx = Pick<SimCtx,
  | "H" | "W" | "addScore" | "banner" | "boons" | "burst" | "calm" | "campTopUps" | "cancel" | "cozyMode"
  | "campTalk" | "currentZone" | "lastTrip" | "edgeEvent" | "enemies" | "events" | "fire" | "groundHeight" | "hero" | "listener" | "heroDown" | "isLocal" | "eachStanding" | "turnToNearest" | "turnBack" | "groupRelicLevel" | "heroAttackDamage"
  | "heroChopDamage" | "heroClass" | "hud" | "keys" | "moveTarget" | "nextId" | "npcTrade" | "npcUnlock" | "npcs"
  | "particles" | "phase" | "pops" | "projectiles" | "rand" | "rimNomad" | "setRimNomadSay" | "soundAt"
  | "soundRand" | "state" | "syncUpgradeStats" | "t" | "torches" | "tradesMade" | "unlockForgedWeapon" | "heroClass" | "hasSkill" | "relicLevel" | "fireLightRadius" | "day"
  | "upgrades" | "weather">;

export class WandererSystem {
  constructor(private readonly ctx: WandererCtx) {}

  moments = new CampMoments();
  wispCd = 0;
  /** The trip each camp has already had its say about. */
  private readonly heard = new Map<WandererCamp, object>();

  /** Who is babbling right now (one line per speaker), and what is left to say. */
  babbles: { who: object; voice: VoiceName; at: { x: number; y: number }; plan: BabbleStep[]; question: boolean; next: number }[] = [];

  /** A speaker voices a short utterance (a hum or a grunt) where they stand. */
  private voice(voice: VoiceName, at: { x: number; y: number }, u: Utterance): void {
    this.ctx.soundAt(`voice-${voice}-${u}`, at);
  }

  /** Start a speaker babbling `text` (replacing what they were saying); only within earshot. */
  babble(who: object, voice: VoiceName, at: { x: number; y: number }, text: string, delay = 0): void {
    this.babbles = this.babbles.filter(b => b.who !== who);
    if (Math.hypot(at.x - this.ctx.listener.x, at.y - this.ctx.listener.y) > 150) return;
    this.babbles.push({ who, voice, at, plan: babblePlan(text, arcadeFx().audioStyle === "original" ? 14 : 5), question: text.trimEnd().endsWith("?"), next: this.ctx.t + delay });
  }

  /** Let recorded syllables finish before the next one, with a breath between words. */
  stepBabble(): void {
    for (let i = this.babbles.length - 1; i >= 0; i--) {
      const b = this.babbles[i];
      if (this.ctx.t < b.next) continue;
      const step = b.plan.shift();
      if (!step) {
        this.babbles.splice(i, 1);
        continue;
      }
      const recorded = arcadeFx().audioStyle !== "original";
      if (step === "pause") {
        b.next = this.ctx.t + (recorded ? 4 + Math.floor(this.ctx.soundRand() * 6) : 4);
        continue;
      }
      this.voice(b.voice, b.at, b.question && !b.plan.length ? "ask" : step);
      const beat = !recorded ? 5 : b.voice === "peddler" ? 8 : b.voice === "nomad" || b.voice === "keeper" ? 12 : 10;
      b.next = this.ctx.t + beat + Math.floor(this.ctx.soundRand() * 3);
    }
  }

  /** Nearest Wanderer NPC camp within interaction range (54 units of the NPC or their fire). */
  get nearbyNpc(): WandererCamp | null {
    if (this.ctx.state !== "play" || this.ctx.heroDown) return null;
    let best: WandererCamp | null = null;
    let bestD = 54;
    for (const n of this.ctx.npcs) {
      const d = Math.min(
        Math.hypot(this.ctx.hero.x - n.x, this.ctx.hero.y - n.y),
        Math.hypot(this.ctx.hero.x - n.fireX, this.ctx.hero.y - n.fireY),
      );
      if (d <= bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  /** Wood cost for the next upgrade level at an NPC camp. */
  npcUpgradeCost(npc: WandererCamp): number {
    return npc.baseCost + npc.level * 2;
  }

  npcTradeOptions(npc: WandererCamp) {
    const cost = this.npcUpgradeCost(npc);
    const canUpgrade = npc.level < npc.maxLevel;
    const canTopUp = npc.level > 0 && npc.stackFuel < npc.stackMax * 0.95;
    return {
      upgrade: { cost, available: canUpgrade, enabled: canUpgrade && this.ctx.hero.wood >= cost },
      topup: {
        cost: NPC_TOPUP_COST,
        gain: Math.min(NPC_TOPUP_GAIN, npc.stackMax - npc.stackFuel),
        available: canTopUp,
        enabled: canTopUp && this.ctx.hero.wood >= NPC_TOPUP_COST,
      },
    };
  }

  npcTradeLayout() {
    const { bottom } = hudFrame(this.ctx.hud, this.ctx.W, this.ctx.H);
    const w = Math.min(220, bottom.rx - bottom.lx);
    const h = 99;
    const x = Math.round(bottom.cx - w / 2), y = bottom.y - h - 3;
    const buttonW = Math.floor((w - 24) / 2);
    return {
      panel: { x, y, w, h },
      upgrade: { x: x + 9, y: y + 50, w: buttonW, h: 23 },
      topup: { x: x + w - 9 - buttonW, y: y + 50, w: buttonW, h: 23 },
      close: { x: x + 9, y: y + 79, w: w - 18, h: 14 },
    };
  }

  openNpcTrade(npc: WandererCamp): void {
    this.ctx.npcTrade = npc;
    this.voice(npc.id, npc, npc.level ? "hum" : "ask");
    this.ctx.keys.clear();
    this.ctx.moveTarget = null;
    this.ctx.cancel();
    this.ctx.events.push("panel");
  }

  setNpcSay(npc: WandererCamp, text: string, minFrames = 180, delay = 0): void {
    npc.say = text;
    npc.sayDuration = tickerDuration(text, 120, minFrames);
    npc.sayTimer = npc.sayDuration;
    this.babble(npc, npc.id, { x: npc.x, y: npc.y }, text, delay);
  }

  /** Spend wood on the specified camp action. */
  tradeWithNpc(action: NpcTradeAction, npc: WandererCamp | null = this.nearbyNpc, { showUnlock = true } = {}): boolean {
    if (this.ctx.state !== "play" || !npc) return false;
    // The panels are this device's; a friend trading leaves them be.
    const { isLocal } = this.ctx;
    if (isLocal && (this.ctx.npcUnlock || this.ctx.cozyMode)) return false;
    const options = this.npcTradeOptions(npc);
    const offer = options[action];
    if (!offer.enabled) return false;
    const wasOpen = isLocal && this.ctx.npcTrade === npc;
    npc.discovered = true;
    if (isLocal) this.ctx.npcTrade = null;
    this.ctx.hero.wood -= offer.cost;

    if (action === "topup") {
      const { gain } = options.topup;
      npc.stackFuel += gain;
      this.ctx.campTopUps++;
      this.ctx.addScore(35);
      this.ctx.events.push("torch-plant");
      this.voice(npc.id, npc, "huh");
      this.setNpcSay(npc, `GOOD TIMBER! THAT KEEPS LV${npc.level} BURNING BRIGHT.`, 180, 12);
      this.ctx.pops.push({
        text: `TOP UP +${Math.round(gain / npc.stackMax * 100)}%`,
        color: npc.accent,
        x: npc.x,
        y: npc.y,
        z: npc.z + 24,
        life: 55,
      });
      this.ctx.burst(npc.fireX, npc.fireY, npc.fireZ + 8, npc.accent, 10);
      if (wasOpen) {
        const next = this.npcTradeOptions(npc);
        if (next.topup.enabled || next.upgrade.enabled) this.ctx.npcTrade = npc;
      }
      return true;
    }

    npc.level++;
    if (!this.ctx.calm) this.moments.upgrade(npc, this.ctx.t);
    npc.stackFuel = npc.stackMax;
    this.ctx.tradesMade++;
    this.ctx.addScore(80 * npc.level);
    this.ctx.events.push("trade");
    this.ctx.syncUpgradeStats();

    let reward: string;
    if (npc.id === "smith") {
      const forged = this.ctx.unlockForgedWeapon();
      this.setNpcSay(npc, forged ? "I FORGED YOU A NEW WEAPON. TRY IT FROM YOUR HERO SHEET." : `TIER ${npc.level} EDGE FORGED! KEEP MY HEARTH FED.`, 180);
      reward = forged ? `${WEAPONS[this.ctx.heroClass].forge.name.toUpperCase()} UNLOCKED` : `${this.ctx.heroAttackDamage} ATK · ${this.ctx.heroChopDamage} CHOP`;
    } else if (npc.id === "wayfarer") {
      this.ctx.hero.hp = this.ctx.hero.maxHp;
      this.setNpcSay(npc, "THESE BOOTS WILL CARRY YOU FARTHER. KEEP MY STACK FED!", 180);
      reward = `${this.ctx.hero.maxWood} WOOD CAPACITY · ${this.ctx.hero.maxHp} MAX HP`;
    } else if (npc.id === "keeper") {
      this.ctx.fire.fuel = Math.min(this.ctx.fire.maxFuel, this.ctx.fire.fuel + 30);
      this.setNpcSay(npc, "THIS RESIN WILL KEEP YOUR HEARTH BURNING LONGER.", 180);
      reward = `${this.ctx.fire.maxFuel} MAX FIRE FUEL`;
    } else {
      this.setNpcSay(npc, "ANOTHER SPARK TO WATCH OVER YOUR HEARTH.", 180);
      reward = `${this.ctx.upgrades.wisp} CAMPFIRE ${this.ctx.upgrades.wisp === 1 ? "WISP" : "WISPS"}`;
    }

    this.ctx.pops.push({
      text: `${npc.upgradeLabel.split(" (")[0]} LV${npc.level}!`,
      color: npc.accent,
      x: npc.x,
      y: npc.y,
      z: npc.z + 24,
      life: 65,
    });
    this.ctx.burst(npc.fireX, npc.fireY, npc.fireZ + 8, npc.accent, 14);
    if (showUnlock && isLocal) {
      this.voice(npc.id, npc, "cheer");
      this.ctx.npcUnlock = { npc, reward };
      this.ctx.keys.clear();
      this.ctx.moveTarget = null;
      this.ctx.cancel();
    }
    return true;
  }

  /** Everyone resting by the fire at (x, y) mends a little. */
  private mendAt(x: number, y: number): void {
    this.ctx.eachStanding(() => {
      const { hero } = this.ctx;
      if (hero.hp < hero.maxHp && Math.hypot(hero.x - x, hero.y - y) < 64) hero.hp = Math.min(hero.maxHp, hero.hp + 1);
    });
  }

  stepNpcsAndWisps(): void {
    this.moments.step(this.ctx, this.babbles.length > 0);
    const fadeMult = Math.max(0.55, 1 - this.ctx.boons.heartwood * 0.12);
    const lanternDmgMult = 1 + this.ctx.boons.lantern * 0.15;
    for (const n of this.ctx.npcs) {
      if (n.sayTimer > 0) n.sayTimer--;
      this.ctx.turnToNearest(n.fireX, n.fireY);
      const d = Math.hypot(this.ctx.hero.x - n.fireX, this.ctx.hero.y - n.fireY);
      if (n.level > 0) {
        const drain = (100 / (CYCLE_FRAMES * 2.8)) * (1 + (n.level - 1) * 0.28) * fadeMult;
        n.stackFuel = Math.max(0, n.stackFuel - drain);
        if (n.stackFuel <= 0) {
          n.level = Math.max(0, n.level - 1);
          n.stackFuel = n.level > 0 ? 65 : 0;
          this.ctx.syncUpgradeStats();
          this.voice(n.id, n, "sigh");
          this.setNpcSay(
            n,
            n.level > 0 ? `WOOD STACK SPENT! CRAFT DROPPED TO LV${n.level}.` : "MY WOOD STACK RAN DRY! BRING WOOD TO REFORGE.",
            200, 24,
          );
          this.ctx.banner(`${n.name}'S CRAFT FADED${n.level > 0 ? ` TO LV${n.level}` : "!"}`, "#ff9e44");
          this.ctx.pops.push({ text: n.level > 0 ? `FADED LV${n.level}` : "CRAFT FADED", color: "#ff9e44", x: n.x, y: n.y, z: n.z + 24, life: 60 });
        } else if (n.stackFuel < 32 && (this.ctx.t & 15) === 0 && d < 280) {
          this.ctx.particles.push({
            x: n.fireX + (this.ctx.rand() - 0.5) * 4,
            y: n.fireY + (this.ctx.rand() - 0.5) * 4,
            z: n.fireZ + 8,
            vx: (this.ctx.rand() - 0.5) * 0.15,
            vy: (this.ctx.rand() - 0.5) * 0.15,
            vz: 0.55 + this.ctx.rand() * 0.25,
            size: 2,
            color: "#8b98bc",
            life: 32,
            maxLife: 32,
            kind: "smoke",
          });
        }
      }
      if (d < 85 && !n.discovered) {
        n.discovered = true;
        const cost = this.npcUpgradeCost(n);
        if (n.noteTitle && n.noteTitle !== n.zoneLabel) {
          this.setNpcSay(n, `${n.noteTitle}: BRING ${cost} WOOD!`, 220);
        } else {
          this.setNpcSay(n, n.say, 220);
        }
        this.ctx.addScore(50);
      } else if (d < 85 && n.sayTimer <= 0 && !this.ctx.npcTrade && this.ctx.lastTrip && this.heard.get(n) !== this.ctx.lastTrip) {
        this.heard.set(n, this.ctx.lastTrip);
        const talk = this.ctx.campTalk(this.ctx.npcs.indexOf(n));
        if (talk) this.setNpcSay(n, talk, 220);
      }
      if (d < 64) {
        // NPC turns to face the hero when you visit their camp
        n.yaw = Math.atan2(this.ctx.hero.x - n.x, this.ctx.hero.y - n.y);
        // Warm rest by a wanderer's fire slowly mends HP
        if ((this.ctx.t & 15) === 0) this.mendAt(n.fireX, n.fireY);
      }
      // Ambient flame sparks from the NPC's little fire
      if ((this.ctx.t & 7) === 0 && d < 280) {
        this.ctx.particles.push({
          x: n.fireX + (this.ctx.rand() - 0.5) * 5,
          y: n.fireY + (this.ctx.rand() - 0.5) * 5,
          z: n.fireZ + 3,
          vx: (this.ctx.rand() - 0.5) * 0.2,
          vy: (this.ctx.rand() - 0.5) * 0.2,
          vz: 0.55 + this.ctx.rand() * 0.45,
          size: 2,
          color: this.ctx.rand() < 0.5 ? n.accent : "#ffb347",
          life: 20,
          maxLife: 20,
          kind: "ember",
        });
      }
    }

    if (this.ctx.rimNomad) {
      const nm = this.ctx.rimNomad;
      if (nm.sayTimer > 0) nm.sayTimer--;
      this.ctx.turnToNearest(nm.fireX, nm.fireY);
      const nd = Math.hypot(this.ctx.hero.x - nm.fireX, this.ctx.hero.y - nm.fireY);
      if (nd < 95 && !nm.discovered) {
        nm.discovered = true;
        this.ctx.setRimNomadSay(nm, nm.say, 220);
        this.ctx.addScore(60);
      }
      if (nd < 64) {
        nm.yaw = Math.atan2(this.ctx.hero.x - nm.x, this.ctx.hero.y - nm.y);
        if ((this.ctx.t & 15) === 0) this.mendAt(nm.fireX, nm.fireY);
      }
      if ((this.ctx.t & 7) === 0 && nd < 280) {
        this.ctx.particles.push({
          x: nm.fireX + (this.ctx.rand() - 0.5) * 5,
          y: nm.fireY + (this.ctx.rand() - 0.5) * 5,
          z: nm.fireZ + 3,
          vx: (this.ctx.rand() - 0.5) * 0.2,
          vy: (this.ctx.rand() - 0.5) * 0.2,
          vz: 0.55 + this.ctx.rand() * 0.45,
          size: 2,
          color: this.ctx.rand() < 0.5 ? nm.accent : "#ffe066",
          life: 20,
          maxLife: 20,
          kind: "ember",
        });
      }
    }

    this.ctx.turnBack();

    if (this.ctx.edgeEvent && !this.ctx.edgeEvent.claimed && !this.ctx.calm && (this.ctx.t & 7) === 0 && Math.hypot(this.ctx.hero.x - this.ctx.edgeEvent.x, this.ctx.hero.y - this.ctx.edgeEvent.y) < 300) {
      const ev = this.ctx.edgeEvent;
      this.ctx.particles.push({
        x: ev.x + (this.ctx.rand() - 0.5) * 8,
        y: ev.y + (this.ctx.rand() - 0.5) * 8,
        z: ev.z + 10,
        vx: (this.ctx.rand() - 0.5) * 0.25,
        vy: (this.ctx.rand() - 0.5) * 0.25,
        vz: 0.7 + this.ctx.rand() * 0.4,
        size: 2,
        color: ev.accent,
        life: 22,
        maxLife: 22,
        kind: "spark",
      });
    }

    // Hearth Keeper Act II skill (Living Hearth): the campfire itself smites foes inside its light.
    if (this.ctx.heroClass === "keeper" && this.ctx.hasSkill("living-hearth") && this.ctx.fire.lit && this.ctx.fire.fuel > 0 && (this.ctx.t % 28) === 0) {
      const solarMult = SOLAR_EMBER_DMG[this.ctx.groupRelicLevel("solar-ember")];
      const foe = this.ctx.enemies.find((e) => e.hp > 0 && Math.hypot(e.x - this.ctx.fire.x, e.y - this.ctx.fire.y) <= this.ctx.fireLightRadius + 18);
      if (foe) {
        const dx = foe.x - this.ctx.fire.x, dy = foe.y - this.ctx.fire.y, dist = Math.hypot(dx, dy) || 1;
        const startZ = 14, targetZ = foe.z + (FOES[foe.kind].flies ? 5 : 8);
        const vz = clamp((targetZ - startZ) / Math.max(4, dist / 5.8), -2.2, 2.2);
        this.ctx.projectiles.push({
          id: this.ctx.nextId(), cls: "magic", x: this.ctx.fire.x, y: this.ctx.fire.y, z: startZ,
          vx: (dx / dist) * 5.8, vy: (dy / dist) * 5.8, vz,
          damage: Math.round((14 + this.ctx.day * 2) * solarMult),
          splash: 18, life: 42, color: "#ffe066",
        });
      }
    }

    // Portable Camp Torches burn brightly and zap approaching enemies within 85 units
    for (const tc of this.ctx.torches) {
      if (tc.cd > 0) tc.cd--;
      if ((this.ctx.t & 5) === 0 && Math.hypot(this.ctx.hero.x - tc.x, this.ctx.hero.y - tc.y) < 260) {
        this.ctx.particles.push({
          x: tc.x + (this.ctx.rand() - 0.5) * 4,
          y: tc.y + (this.ctx.rand() - 0.5) * 4,
          z: tc.z + 9,
          vx: (this.ctx.rand() - 0.5) * 0.25,
          vy: (this.ctx.rand() - 0.5) * 0.25,
          vz: 0.65 + this.ctx.rand() * 0.45,
          size: 2,
          color: "#ffb347",
          life: 18,
          maxLife: 18,
          kind: "ember",
        });
      }
      if (tc.cd === 0) {
        const foe = this.ctx.enemies.find((e) => e.hp > 0 && Math.hypot(e.x - tc.x, e.y - tc.y) <= 85);
        if (foe) {
          tc.cd = 54;
          const dx = foe.x - tc.x, dy = foe.y - tc.y;
          const dist = Math.hypot(dx, dy) || 1;
          const startZ = tc.z + 11;
          const targetZ = foe.z + (FOES[foe.kind].flies ? 5 : 8);
          const vz = clamp((targetZ - startZ) / Math.max(4, dist / 5.0), -2.2, 2.2);
          this.ctx.projectiles.push({
            id: this.ctx.nextId(),
            cls: "magic",
            x: tc.x,
            y: tc.y,
            z: startZ,
            vx: (dx / dist) * 5.0,
            vy: (dy / dist) * 5.0,
            vz,
            damage: Math.round(11 * lanternDmgMult * SOLAR_EMBER_DMG[this.ctx.groupRelicLevel("solar-ember")]),
            splash: 0,
            life: 24,
            color: "#ffb347",
            fromWisp: true,
          });
        }
      }
    }

    // Ambient forest fireflies (at dusk/night) & drifting autumn leaves (in breeze/squall)
    if (!this.ctx.calm && (this.ctx.t & 7) === 0) {
      if (this.ctx.phase !== "day" || this.ctx.currentZone === "hollow") {
        const a = this.ctx.rand() * Math.PI * 2;
        const r = 20 + this.ctx.rand() * 110;
        const fx = this.ctx.hero.x + Math.cos(a) * r;
        const fy = this.ctx.hero.y + Math.sin(a) * r;
        this.ctx.particles.push({
          x: fx,
          y: fy,
          z: this.ctx.groundHeight(fx, fy) + 6 + this.ctx.rand() * 12,
          vx: (this.ctx.rand() - 0.5) * 0.35,
          vy: (this.ctx.rand() - 0.5) * 0.35,
          vz: (this.ctx.rand() - 0.5) * 0.2,
          size: 2,
          color: this.ctx.currentZone === "hollow" ? "#2ee6c8" : "#c8ff7a",
          life: 36,
          maxLife: 36,
          kind: "firefly",
        });
      } else if (this.ctx.weather !== "clear") {
        const lx = this.ctx.hero.x + (this.ctx.rand() - 0.5) * 160;
        const ly = this.ctx.hero.y + (this.ctx.rand() - 0.5) * 160;
        this.ctx.particles.push({
          x: lx,
          y: ly,
          z: this.ctx.groundHeight(lx, ly) + 28,
          vx: -0.6 - this.ctx.rand() * 0.5,
          vy: -0.3,
          vz: -0.55,
          size: 2,
          color: this.ctx.rand() < 0.5 ? "#d9823b" : "#c4512d",
          life: 38,
          maxLife: 38,
          kind: "leaf",
        });
      }
    }

    // Orbiting Ember Wisps around the main campfire (traded from Vela the Hollow Mystic)
    if (this.ctx.upgrades.wisp > 0 && this.ctx.fire.lit) {
      if (this.wispCd > 0) this.wispCd--;
      if (this.wispCd === 0) {
        const target = this.ctx.enemies.find((e) => e.hp > 0 && Math.hypot(e.x - this.ctx.fire.x, e.y - this.ctx.fire.y) <= 145);
        if (target) {
          this.wispCd = Math.max(22, 48 - this.ctx.upgrades.wisp * 6 - this.ctx.boons.lantern * 3);
          const a = this.ctx.t * 0.06;
          const wx = this.ctx.fire.x + Math.cos(a) * 28;
          const wy = this.ctx.fire.y + Math.sin(a) * 28;
          const dx = target.x - wx, dy = target.y - wy;
          const dist = Math.hypot(dx, dy) || 1;
          const targetZ = target.z + (FOES[target.kind].flies ? 5 : 8);
          const vz = clamp((targetZ - 14) / Math.max(4, dist / 5.2), -2.2, 2.2);
          this.ctx.projectiles.push({
            id: this.ctx.nextId(),
            cls: "magic",
            x: wx,
            y: wy,
            z: 14,
            vx: (dx / dist) * 5.2,
            vy: (dy / dist) * 5.2,
            vz,
            damage: Math.round((10 + this.ctx.upgrades.wisp * 3) * lanternDmgMult),
            splash: 20,
            life: 36,
            color: "#2ee6c8",
            fromWisp: true,
          });
        }
      }
    }
  }
}
