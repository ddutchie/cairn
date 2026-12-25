/**
 * The edge of the map: Bram, the nomad who moves camp round the rim, and the
 * once-in-a-while events worth the walk out there.
 */
import { markBargain } from "./camp-moments";
import { hudFrame } from "../../pixel/hud";
import { actForDay, actWeather, isBossNight } from "../acts";
import { clamp } from "../../pixel/kinds";
import { tickerDuration } from "../../pixel/ui";
import { WORLD_SCALE as WS } from "../ground";
import type { FoeKind, NpcRole } from "../models";
import { isSnowy } from "../weather";
import type { EdgeEvent, EdgeEventKind, RimNomad, RimOfferKind } from "../sim";
import { MAX_TORCHES, WORLD_R } from "../tuning";
import type { SimCtx } from "./ctx";

/** An eight-point compass label for an offset (N is +y, as the rim's banners have it). */
export function compassDir(dx: number, dy: number): string {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(((Math.atan2(dx, dy) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI / 4)) % 8];
}

export type RimCtx = Pick<SimCtx,
  | "t" | "calm" | "addScore" | "babble" | "banner" | "boons" | "bridges" | "burst" | "canWalkTo" | "decorBlockers" | "edgeEvent"
  | "edgeEventsClaimed" | "events" | "fire" | "groundHeight" | "hero" | "heroDown" | "isWater" | "nextId" | "npcs" | "pops"
  | "rand" | "rimNomad" | "riverCenterY" | "riverHalfWidth" | "riverSide" | "rocks" | "state" | "syncUpgradeStats"
  | "torches" | "tradesMade" | "trees" | "villageHome" | "hud" | "W" | "H" | "keys" | "moveTarget" | "cancel"
  | "nomadTrade" | "caveEntrance" | "day" | "startCutaway" | "meteorShown" | "spawnAmbushPack" | "weather">;

export class RimSystem {
  constructor(private readonly ctx: RimCtx) {}

  lastEdgeKind: EdgeEventKind | null = null;

  prevNomadQuad = -1;

  static readonly EDGE_DEFS: Record<EdgeEventKind, { title: string; rewardLabel: string; accent: string }> = {
    meteor: { title: "FALLEN METEOR", rewardLabel: "FORGE BOON", accent: "#ff9e44" },
    waystone: { title: "MOSS WAYSTONE", rewardLabel: "STRIDE BOON", accent: "#a8e05f" },
    heartwood: { title: "HEARTWOOD SHRINE", rewardLabel: "HEARTH BOON", accent: "#ffb347" },
    lantern: { title: "GLOW LANTERN", rewardLabel: "WISP BOON", accent: "#2ee6c8" },
  };

  /** Spawn a random daytime event on the outer rim of the forest. */
  spawnEdgeEvent(kind?: EdgeEventKind): EdgeEvent | null {
    const kinds: EdgeEventKind[] = ["meteor", "waystone", "heartwood", "lantern"];
    let chosen = kind;
    if (!chosen) {
      const pool = this.lastEdgeKind ? kinds.filter((k) => k !== this.lastEdgeKind) : kinds;
      chosen = pool[Math.floor(this.ctx.rand() * pool.length) % pool.length];
    }
    this.lastEdgeKind = chosen;
    let ex = 0, ey = 460 * WS, found = false;
    for (let tries = 0; tries < 28; tries++) {
      const a = this.ctx.rand() * Math.PI * 2;
      const r = (410 + this.ctx.rand() * 105) * WS;
      const cx = clamp(Math.round(Math.cos(a) * r), -WORLD_R + 36, WORLD_R - 36);
      const cy = clamp(Math.round(Math.sin(a) * r), -WORLD_R + 36, WORLD_R - 36);
      if (Math.hypot(cx, cy) < 350 * WS) continue;
      if (this.ctx.isWater(cx, cy)) continue;
      if (Math.abs(cy - this.ctx.riverCenterY(cx)) < this.ctx.riverHalfWidth(cx) + 22) continue;
      if (this.ctx.bridges.some((b) => Math.hypot(cx - b.x, cy - b.y) < 42)) continue;
      if (this.ctx.npcs.some((n) => Math.hypot(cx - n.fireX, cy - n.fireY) < 48)) continue;
      if (!this.ctx.canWalkTo(cx, cy)) continue;
      ex = cx; ey = cy; found = true;
      break;
    }
    if (!found && !this.ctx.canWalkTo(ex, ey)) {
      ex = 0; ey = -this.ctx.riverSide * 440 * WS;
    }
    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const ang = (Math.atan2(ex, ey) + Math.PI * 2) % (Math.PI * 2);
    const dirLabel = dirs[Math.round(ang / (Math.PI / 4)) % 8];
    const def = RimSystem.EDGE_DEFS[chosen];
    const ev: EdgeEvent = {
      id: this.ctx.nextId(),
      kind: chosen,
      title: def.title,
      rewardLabel: def.rewardLabel,
      dirLabel,
      x: ex,
      y: ey,
      z: this.ctx.groundHeight(ex, ey),
      accent: def.accent,
      claimed: false,
    };
    this.ctx.edgeEvent = ev;
    // From Day 3 on, outer-rim events are guarded by a small dormant ambush pack.
    if (this.ctx.day >= 3) {
      const kinds: FoeKind[] = this.ctx.day >= 10
        ? (isSnowy(this.ctx.weather) ? ["lurker", "lurker"] : ["lurker", "stalker"])
        : this.ctx.day >= 7 ? ["stalker", "spitter"]
        : this.ctx.day >= 5 ? ["stalker", "imp"]
        : ["stalker"];
      this.ctx.spawnAmbushPack(ex, ey, kinds);
    }
    this.ctx.banner(`${def.title} SPOTTED TO THE ${dirLabel}!`, def.accent);
    // The run's first meteor is shown coming down; later ones only get the banner.
    if (chosen === "meteor" && !this.ctx.meteorShown && this.ctx.startCutaway("meteor", ex, ey, ev.z)) this.ctx.meteorShown = true;
    return ev;
  }

  /** Daytime map-edge event within interaction range. */
  get nearbyEdgeEvent(): EdgeEvent | null {
    const ev = this.ctx.edgeEvent;
    if (this.ctx.state !== "play" || this.ctx.heroDown || !ev || ev.claimed) return null;
    return Math.hypot(this.ctx.hero.x - ev.x, this.ctx.hero.y - ev.y) <= 54 ? ev : null;
  }

  /** Claim a daytime edge event, unlocking a boon and advancing/overforging its paired craft. */
  claimEdgeEvent(ev: EdgeEvent | null = this.nearbyEdgeEvent): boolean {
    if (this.ctx.state !== "play" || !ev || ev.claimed) return false;
    ev.claimed = true;
    this.ctx.edgeEvent = null;
    this.ctx.edgeEventsClaimed++;
    this.ctx.addScore(180);
    this.ctx.events.push("boon");

    const roleMap: Record<EdgeEventKind, NpcRole> = {
      meteor: "smith",
      waystone: "wayfarer",
      heartwood: "keeper",
      lantern: "mystic",
    };
    if (ev.kind === "meteor") this.ctx.boons.meteor = Math.min(3, this.ctx.boons.meteor + 1);
    else if (ev.kind === "waystone") this.ctx.boons.waystone = Math.min(3, this.ctx.boons.waystone + 1);
    else if (ev.kind === "heartwood") this.ctx.boons.heartwood = Math.min(3, this.ctx.boons.heartwood + 1);
    else this.ctx.boons.lantern = Math.min(3, this.ctx.boons.lantern + 1);

    const npc = this.ctx.npcs.find((n) => n.id === roleMap[ev.kind]);
    if (npc) {
      if (npc.level >= npc.maxLevel && npc.maxLevel < 5) npc.maxLevel++;
      if (npc.level < npc.maxLevel) npc.level++;
      npc.stackFuel = npc.stackMax;
    }
    this.ctx.syncUpgradeStats();
    if (ev.kind === "waystone") this.ctx.hero.hp = Math.min(this.ctx.hero.maxHp, this.ctx.hero.hp + 20);
    if (ev.kind === "heartwood") this.ctx.fire.fuel = Math.min(this.ctx.fire.maxFuel, this.ctx.fire.fuel + 25);

    this.ctx.pops.push({ text: `${ev.rewardLabel}!`, color: ev.accent, x: ev.x, y: ev.y, z: ev.z + 24, life: 70 });
    this.ctx.banner(`${ev.title} CLAIMED · ${ev.rewardLabel} + ${npc?.name ?? "CAMP"} LV${npc?.level ?? 1}`, ev.accent);
    this.ctx.burst(ev.x, ev.y, ev.z + 10, ev.accent, 18);
    return true;
  }

  /** Nomadic outer-rim Peddler within interaction range (54 units of Bram or their lantern fire). */
  get nearbyRimNomad(): RimNomad | null {
    const nm = this.ctx.rimNomad;
    if (this.ctx.state !== "play" || this.ctx.heroDown || !nm) return null;
    const d = Math.min(Math.hypot(this.ctx.hero.x - nm.x, this.ctx.hero.y - nm.y), Math.hypot(this.ctx.hero.x - nm.fireX, this.ctx.hero.y - nm.fireY));
    return d <= 54 ? nm : null;
  }

  static readonly RIM_OFFERS: Record<RimOfferKind, { label: string; cost: number; pitch: string }> = {
    "stoke-all": { label: "STOKE ALL CAMPS", cost: 5, pitch: "SPARE A BUNDLE? I'LL BANK EVERY CAMP'S FIRE AT ONCE!" },
    relic: { label: "RARE RIM BOON", cost: 6, pitch: "DEEP-WOOD RELIC FOR 6 WOOD — NO UPKEEP NEEDED." },
    torches: { label: "RIM WARD + HEAL", cost: 4, pitch: "WARD YOUR TORCHES & MEND YOUR WOUNDS IN ONE BARGAIN." },
    "hearth-surge": { label: "HEARTH SURGE", cost: 4, pitch: "PRIME HEARTWOOD TO TOP YOUR MAIN FIRE & MEND YOU WHOLE." },
  };

  /** Relocate Bram the Rim Peddler to a walkable outer-rim camp (zero upkeep, one daily trade). */
  relocateRimNomad(forceOffer?: RimOfferKind): RimNomad {
    const quads: readonly [number, number][] = [[-1, 1], [1, 1], [-1, -1], [1, -1]];
    const quadPool = [0, 1, 2, 3].filter((i) => i !== this.prevNomadQuad);
    const qIdx = quadPool[Math.floor(this.ctx.rand() * quadPool.length) % quadPool.length];
    this.prevNomadQuad = qIdx;

    // Clear previous nomad before probing walkability so yesterday's spot doesn't self-block.
    this.ctx.rimNomad = null;
    const validSpot = (fx: number, fy: number): { fx: number; fy: number; nx: number; ny: number } | null => {
      if (Math.abs(fx) > WORLD_R - 64 || Math.abs(fy) > WORLD_R - 64) return null;
      if (this.ctx.isWater(fx, fy)) return null;
      if (Math.abs(fy - this.ctx.riverCenterY(fx)) < this.ctx.riverHalfWidth(fx) + 34) return null;
      if (this.ctx.bridges.some((b) => Math.hypot(fx - b.x, fy - b.y) < 56)) return null;
      if (this.ctx.npcs.some((n) => Math.hypot(fx - n.fireX, fy - n.fireY) < 100)) return null;
      if (this.ctx.trees.some((t) => Math.hypot(fx - t.x, fy - t.y) < 24)) return null;
      if (this.ctx.rocks.some((rk) => rk.kind !== "flower" && Math.hypot(fx - rk.x, fy - rk.y) < 26)) return null;
      if (this.ctx.decorBlockers.some((d) => Math.hypot(fx - d.x, fy - d.y) < 20)) return null;
      const nx = fx + (fx < 0 ? 16 : -16);
      const ny = fy + 14;
      if (Math.abs(ny - this.ctx.riverCenterY(nx)) < this.ctx.riverHalfWidth(nx) + 22) return null;
      if (!this.ctx.canWalkTo(fx, fy) || !this.ctx.canWalkTo(nx, ny)) return null;
      return { fx, fy, nx, ny };
    };

    let spot: { fx: number; fy: number; nx: number; ny: number } | null = null;
    const [sx, sy] = quads[qIdx];
    // Through Act I, Bram keeps his fire in the middle of the village.
    const home = this.ctx.villageHome;
    if (home) {
      for (const [ox, oy] of [[16, 14], [-16, 14], [16, -14], [-16, -14]]) {
        if (this.ctx.canWalkTo(home.x, home.y) && this.ctx.canWalkTo(home.x + ox, home.y + oy)) {
          spot = { fx: home.x, fy: home.y, nx: home.x + ox, ny: home.y + oy };
          break;
        }
      }
    }
    for (let tries = 0; tries < 40 && !spot; tries++) {
      const a = Math.atan2(sy * (0.28 + this.ctx.rand() * 0.65), sx * (0.28 + this.ctx.rand() * 0.65));
      const r = 720 + this.ctx.rand() * 140;
      const candidate = validSpot(clamp(Math.round(Math.cos(a) * r), -WORLD_R + 68, WORLD_R - 68), clamp(Math.round(Math.sin(a) * r), -WORLD_R + 68, WORLD_R - 68));
      if (candidate) { spot = candidate; break; }
    }
    if (!spot) {
      outer: for (let qi = 0; qi < quads.length; qi++) {
        const [qx, qy] = quads[(qIdx + qi) % quads.length];
        for (let tries = 0; tries < 36; tries++) {
          const r = 680 + this.ctx.rand() * 180;
          const a = Math.atan2(qy * (0.25 + this.ctx.rand() * 0.7), qx * (0.25 + this.ctx.rand() * 0.7));
          const candidate = validSpot(clamp(Math.round(Math.cos(a) * r), -WORLD_R + 68, WORLD_R - 68), clamp(Math.round(Math.sin(a) * r), -WORLD_R + 68, WORLD_R - 68));
          if (candidate) { spot = candidate; this.prevNomadQuad = (qIdx + qi) % quads.length; break outer; }
        }
      }
    }
    const fx = spot ? spot.fx : sx * 760;
    const fy = spot ? spot.fy : sy * 760;
    const nx = spot ? spot.nx : fx + (fx < 0 ? 16 : -16);
    const ny = spot ? spot.ny : fy + 14;

    const eligible: RimOfferKind[] = ["torches", "hearth-surge"];
    if (this.ctx.npcs.some((n) => n.level > 0)) eligible.push("stoke-all");
    if ((Object.values(this.ctx.boons) as number[]).some((v) => v < 3)) eligible.push("relic");
    const offerKind = forceOffer ?? eligible[Math.floor(this.ctx.rand() * eligible.length) % eligible.length];
    const offerDef = RimSystem.RIM_OFFERS[offerKind];

    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const ang = (Math.atan2(fx, fy) + Math.PI * 2) % (Math.PI * 2);
    const dirLabel = dirs[Math.round(ang / (Math.PI / 4)) % 8];
    const say = `BRAM HERE! ${offerDef.pitch}`;
    const nomad: RimNomad = {
      name: "BRAM",
      title: "RIM PEDDLER",
      x: nx,
      y: ny,
      z: this.ctx.groundHeight(nx, ny),
      yaw: Math.atan2(fx - nx, fy - ny),
      fireX: fx,
      fireY: fy,
      fireZ: this.ctx.groundHeight(fx, fy),
      fireRadius: 105,
      accent: "#c98bff",
      dirLabel,
      offerKind,
      offerLabel: offerDef.label,
      offerCost: offerDef.cost,
      tradedToday: false,
      discovered: false,
      say,
      sayTimer: 0,
      sayDuration: tickerDuration(say, 120, 200),
    };
    this.ctx.rimNomad = nomad;
    return nomad;
  }

  setRimNomadSay(nomad: RimNomad, text: string, minFrames = 190): void {
    nomad.say = text;
    nomad.sayDuration = tickerDuration(text, 120, minFrames);
    nomad.sayTimer = nomad.sayDuration;
    this.ctx.babble(nomad, "nomad", { x: nomad.x, y: nomad.y }, text);
  }

  /** Complete Bram's daily zero-upkeep outer-rim trade. */
  /** Bram's trade panel: one offer a day, framed by the same camera as the camps' panels. */
  nomadTradeLayout() {
    const { bottom } = hudFrame(this.ctx.hud, this.ctx.W, this.ctx.H);
    const w = Math.min(220, bottom.rx - bottom.lx);
    const h = 99;
    const x = Math.round(bottom.cx - w / 2), y = bottom.y - h - 3;
    const buttonW = Math.floor((w - 24) / 2);
    return {
      panel: { x, y, w, h },
      trade: { x: x + 9, y: y + 50, w: buttonW, h: 23 },
      news: { x: x + w - 9 - buttonW, y: y + 50, w: buttonW, h: 23 },
      close: { x: x + 9, y: y + 79, w: w - 18, h: 14 },
    };
  }

  /** What Bram last told the hero in the open panel; cleared when it closes. */
  nomadNews: string | null = null;
  private newsTurn = 0;

  /**
   * Free news from the road: one useful line per press, cycling through
   * what is true right now (the cavern, the next Titan, tomorrow's storm, a
   * camp running low, the village).
   */
  nomadNewsLines(): string[] {
    const lines: string[] = [];
    const { day, fire } = this.ctx;
    const dir = (x: number, y: number) => compassDir(x - fire.x, y - fire.y);
    const cave = this.ctx.caveEntrance;
    if (cave) lines.push(`THE CAVERN MOUTH LIES ${dir(cave.x, cave.y)} OF YOUR FIRE.`);
    let boss = day;
    while (!isBossNight(boss)) boss++;
    lines.push(boss === day ? "A TITAN COMES TONIGHT. STACK YOUR WOOD." : `A TITAN COMES ON NIGHT ${boss}.`);
    const tomorrow = actWeather(day + 1);
    if (tomorrow === "storm") lines.push("A STORM TOMORROW. A WINDBREAK SAVES FUEL.");
    else if (tomorrow === "blizzard") lines.push("A BLIZZARD TOMORROW. BUILD A WINDBREAK.");
    else if (tomorrow === "snow") lines.push("SNOW TOMORROW. THE FIRE WILL BURN HUNGRY.");
    else if (tomorrow === "mist") lines.push("MIST TOMORROW. FOES COME OUT OF IT CLOSE.");
    const low = this.ctx.npcs.find(n => n.level > 0 && n.stackFuel < n.stackMax * 0.35);
    if (low) lines.push(`${low.name}'S STACK BURNS LOW, ${dir(low.fireX, low.fireY)}.`);
    const idle = this.ctx.npcs.find(n => n.level === 0);
    if (idle) lines.push(`${idle.name} WAITS ${dir(idle.fireX, idle.fireY)}. BRING WOOD.`);
    const act = actForDay(day)?.number ?? 5;
    if (act === 1) lines.push("THEY SAY THE VILLAGE IS SAFE. I WONDER.");
    else if (act === 2) lines.push("RAIDERS COME FROM THE RUINS. MIND THAT SIDE.");
    else if (act === 3) lines.push("SOMETHING OLD STIRS UNDER THE CAVERN.");
    else lines.push("PLANT TORCHES ALONG YOUR PATH. THE COLD BITES FAR FROM FIRE.");
    if (day >= 3 && this.ctx.edgeEvent && !this.ctx.edgeEvent.claimed) {
      lines.push("MIND THE RIM BEACONS. BEASTS WATCH THEM BY DAY.");
    }
    if (day >= 5 && this.ctx.npcs.some(n => n.level > 0)) {
      lines.push("A TORCH BY A WANDERER'S FIRE ZAPS THIEVES THAT COME CLOSE.");
    }
    return lines;
  }

  /** The panel's NEWS button: the next line, free. */
  askNomadNews(): void {
    const lines = this.nomadNewsLines();
    this.nomadNews = lines[this.newsTurn++ % lines.length];
    this.ctx.events.push("panel");
  }

  /** Whether the day's bargain can be struck now. */
  nomadTradeReady(nomad: RimNomad): boolean {
    return !nomad.tradedToday && this.ctx.hero.wood >= nomad.offerCost;
  }

  openNomadTrade(nomad: RimNomad): void {
    nomad.discovered = true;
    this.ctx.nomadTrade = nomad;
    this.nomadNews = null;
    this.ctx.keys.clear();
    this.ctx.moveTarget = null;
    this.ctx.cancel();
    this.ctx.events.push("panel");
    if (!nomad.tradedToday) this.setRimNomadSay(nomad, this.ctx.villageHome ? "WELCOME TO THE VILLAGE! SIT BY MY FIRE A WHILE." : "STILL BREATHING, FRIEND? SO AM I.", 150);
  }

  /** The panel's trade button: strikes the bargain and closes the panel. */
  confirmNomadTrade(): boolean {
    const nomad = this.ctx.nomadTrade;
    if (!nomad || !this.nomadTradeReady(nomad)) return false;
    this.ctx.nomadTrade = null;
    return this.tradeWithRimNomad(nomad);
  }

  tradeWithRimNomad(nomad: RimNomad | null = this.nearbyRimNomad): boolean {
    if (this.ctx.state !== "play" || !nomad) return false;
    nomad.discovered = true;
    if (nomad.tradedToday) {
      this.setRimNomadSay(nomad, "ONE BARGAIN PER DAY — SEEK MY LANTERN AGAIN AT DAWN!", 180);
      this.ctx.pops.push({ text: "TRADED TODAY", color: "#c98bff", x: nomad.x, y: nomad.y, z: nomad.z + 22, life: 45 });
      return false;
    }
    if (this.ctx.hero.wood < nomad.offerCost) {
      this.setRimNomadSay(nomad, `BRING ${nomad.offerCost} WOOD FOR ${nomad.offerLabel} — NO UPKEEP, ONE CLEAN TRADE.`, 190);
      this.ctx.pops.push({ text: `NEED ${nomad.offerCost} WOOD`, color: "#ffb347", x: nomad.x, y: nomad.y, z: nomad.z + 22, life: 45 });
      return false;
    }

    this.ctx.hero.wood -= nomad.offerCost;
    nomad.tradedToday = true;
    if (!this.ctx.calm) markBargain(nomad, this.ctx.t);
    this.ctx.tradesMade++;
    this.ctx.events.push("trade");

    if (nomad.offerKind === "stoke-all") {
      for (const n of this.ctx.npcs) {
        if (n.level > 0) n.stackFuel = n.stackMax;
      }
      this.ctx.fire.fuel = Math.min(this.ctx.fire.maxFuel, this.ctx.fire.fuel + 12);
      this.ctx.addScore(140);
      this.setRimNomadSay(nomad, "ALL CAMP STACKS BRIMMING & FRESH EMBERS SENT HOME!", 190);
    } else if (nomad.offerKind === "torches") {
      for (const tc of this.ctx.torches) tc.nightsLeft = Math.max(tc.nightsLeft, 3);
      if (this.ctx.torches.length < MAX_TORCHES + 1) {
        this.ctx.torches.push({ id: this.ctx.nextId(), x: nomad.fireX, y: nomad.fireY - 22, z: this.ctx.groundHeight(nomad.fireX, nomad.fireY - 22), nightsLeft: 3, cd: 0 });
      }
      this.ctx.hero.hp = this.ctx.hero.maxHp;
      this.ctx.addScore(130);
      this.setRimNomadSay(nomad, "RIM WARD LIT & TRAVEL PACK MENDED — SAFE TRAILS BACK!", 190);
    } else if (nomad.offerKind === "relic") {
      const keys = ["meteor", "waystone", "heartwood", "lantern"] as const;
      let pick: (typeof keys)[number] = keys[0];
      for (const k of keys) if (this.ctx.boons[k] < this.ctx.boons[pick]) pick = k;
      this.ctx.boons[pick] = Math.min(3, this.ctx.boons[pick] + 1);
      this.ctx.syncUpgradeStats();
      this.ctx.addScore(180);
      this.setRimNomadSay(nomad, `THIS ${pick.toUpperCase()} RELIC WILL OUTLAST ANY WINTER GALE.`, 190);
    } else {
      this.ctx.fire.fuel = this.ctx.fire.maxFuel;
      this.ctx.hero.hp = this.ctx.hero.maxHp;
      for (const n of this.ctx.npcs) {
        if (n.level > 0) n.stackFuel = Math.min(n.stackMax, n.stackFuel + 35);
      }
      this.ctx.addScore(130);
      this.setRimNomadSay(nomad, "YOUR MAIN HEARTH BLAZES AT PEAK HEAT — PACKS WARMED TOO!", 190);
    }

    this.ctx.pops.push({ text: `${nomad.offerLabel}!`, color: nomad.accent, x: nomad.x, y: nomad.y, z: nomad.z + 24, life: 65 });
    this.ctx.banner(`BRAM · ${nomad.offerLabel} COMPLETE`, nomad.accent);
    this.ctx.burst(nomad.fireX, nomad.fireY, nomad.fireZ + 10, nomad.accent, 16);
    return true;
  }
}
