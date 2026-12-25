/**
 * Story ticker, runestone reading, act-opening cards, and Valhalla dawn cards.
 */
import type { ScrollView } from "../../pixel/scroll-view";
import { tickerDuration } from "../../pixel/ui";
import { actCard, actForDay, epilogueCard, FINAL_NIGHT, storySoFar } from "../acts";
import type { HeroClass } from "../models";
import { inValhalla } from "../oaths";
import { actSkill } from "../skills";
import type { Cutaway } from "./cutaway";
import { compassDir } from "./rim";
import type { RockProp, StoryCard } from "../sim";

/** How near the runestone the hero must stand to read it. */
const RUNESTONE_READ_RANGE = 26;

export interface StoryCtx {
  readonly W: number;
  readonly t: number;
  readonly day: number;
  readonly state: string;
  readonly cave: unknown;
  readonly hero: { x: number; y: number };
  readonly heroClass: HeroClass;
  readonly fire: { x: number; y: number };
  readonly rocks: RockProp[];
  readonly guardian: { defeated?: boolean; slainDay?: number } | null;
  readonly village: { x: number; y: number; cottages: { name: string }[] } | null;
  readonly villageStage: string;
  readonly caveEntrance: { x: number; y: number; z: number } | null;
  readonly valhallaRun: boolean;
  readonly oathDay: number;
  readonly treesChopped: number;
  readonly foesSlain: number;
  readonly tradesMade: number;
  readonly storyScroll: ScrollView;
  readonly keys: Set<string>;
  readonly events: string[];
  storyText: string;
  storyDuration: number;
  storyTimer: number;
  storyCard: StoryCard | null;
  storyScrollHit: { x: number; y: number; w: number; h: number } | null;
  storyCardAt: number;
  storyLinesRead: number;
  bannerTimer: number;
  valhallaReached: boolean;
  valhallaAfterCard: boolean;
  oathsAfterCard: boolean;
  moveTarget: { x: number; y: number } | null;
  guardianName(): string;
  surfaceZ(x: number, y: number): number;
  startCutaway(kind: Cutaway["kind"], x: number, y: number, z: number, details?: Pick<Cutaway, "card" | "foeId">): boolean;
  offerOaths(): void;
  cancel(): void;
}

export class StorySystem {
  constructor(private readonly ctx: StoryCtx) {}

  /** Shows a line of the run's story on its own row, under the banner. */
  tellStory(text: string): void {
    this.ctx.storyText = text;
    this.ctx.storyDuration = tickerDuration(text, Math.max(120, this.ctx.W - 16), 220);
    this.ctx.storyTimer = this.ctx.storyDuration;
  }

  /** The runestone by camp, when the hero stands close enough to read it. */
  get nearbyRunestone(): RockProp | null {
    if (this.ctx.state !== "play" || this.ctx.cave) return null;
    const stone = this.ctx.rocks.find(r => r.kind === "runestone");
    if (!stone) return null;
    return Math.hypot(this.ctx.hero.x - stone.x, this.ctx.hero.y - stone.y) <= RUNESTONE_READ_RANGE ? stone : null;
  }

  storyLines(): string[] {
    const g = this.ctx.guardian;
    return storySoFar(this.ctx.day, {
      // Older saves did not keep the day it fell: tell every dawn as after it, as they did.
      guardianSlainDay: g?.defeated ? g.slainDay ?? 0 : undefined,
      cottage: this.ctx.village?.cottages[0]?.name,
      valhallaRun: this.ctx.valhallaRun,
      oathDay: this.ctx.oathDay,
    });
  }

  /** Whether the runestone holds a line the player has not read yet (the renderer lights its carvings). */
  get runestoneUnread(): boolean {
    return this.ctx.state === "play" && !this.ctx.cave && this.storyLines().length > this.ctx.storyLinesRead;
  }

  /** Opens the story so far, read off the runestone; the world holds still until it closes. */
  readRunestone(fromTap = false): boolean {
    if (this.ctx.storyCard || this.ctx.state !== "play" || this.ctx.cave) return false;
    if (!fromTap && !this.nearbyRunestone) return false;
    const lines = this.storyLines();
    this.ctx.storyLinesRead = lines.length;
    this.ctx.events.push("rune-read");
    this.openStoryCard({
      kind: "lore",
      title: "THE RUNESTONE · THE STORY SO FAR",
      accent: "#a8f4e8",
      lines: lines.length ? lines : ["THE STONE IS BLANK. YOUR STORY HAS ONLY BEGUN."],
      costs: [`DAY ${this.ctx.day}`],
    });
    return true;
  }

  openStoryCard(outcome: StoryCard): void {
    this.ctx.storyCard = outcome;
    this.ctx.storyScroll.reset();
    this.ctx.storyScrollHit = null;
    this.ctx.storyCardAt = this.ctx.t;
    this.ctx.keys.clear();
    this.ctx.moveTarget = null;
    this.ctx.cancel();
  }

  /** At dawn on an act's first day, its card opens the act; Act I's opens a new run from the title screen. */
  openActCard(): void {
    const s = this.ctx;
    const act = actForDay(s.day);
    if (!act || act.firstDay !== s.day) return;
    const v = s.village;
    const card = actCard(act, {
      guardian: act.number === 3 ? s.guardianName() : undefined,
      villageDir: v ? compassDir(v.x - s.fire.x, v.y - s.fire.y) : undefined,
      skill: actSkill(s.heroClass, act.number) ?? undefined,
      guardianSlain: !!s.guardian?.defeated,
    });
    if (!card) return;
    s.bannerTimer = 0;
    const entrance = s.caveEntrance;
    const filmed = act.number === 2 && v && s.villageStage === "burning"
      ? s.startCutaway("village", v.x, v.y - 22, s.surfaceZ(v.x, v.y) + 4, { card })
      : act.number === 3 && entrance && !s.guardian?.defeated
        ? s.startCutaway("cavern", entrance.x, entrance.y, entrance.z + 9, { card })
        : false;
    if (!filmed) this.openStoryCard(card);
    s.events.push("sting-act");
  }

  /** Dawn in Valhalla: the card on the first morning, then three oaths each dawn. */
  openValhallaDawn(showCutaway = true): void {
    const s = this.ctx;
    if (!inValhalla(s.day) && !s.valhallaRun) return;
    if (inValhalla(s.day)) s.valhallaReached = true;
    if (s.day === FINAL_NIGHT + 1) {
      // The run's ending first; the VALHALLA card follows when it closes.
      s.bannerTimer = 0;
      const card = epilogueCard({
        trees: s.treesChopped, foes: s.foesSlain, trades: s.tradesMade,
        guardianSlain: !!s.guardian?.defeated,
      });
      if (!showCutaway || !s.startCutaway("dawn", s.fire.x, s.fire.y, s.surfaceZ(s.fire.x, s.fire.y) + 10, { card })) this.openStoryCard(card);
      s.events.push("sting-victory");
      s.valhallaAfterCard = true;
      return;
    }
    s.offerOaths();
  }

  /** The first morning in Valhalla, after the epilogue: the oaths follow it. */
  openValhallaCard(): void {
    this.openStoryCard({
      kind: "act", title: "VALHALLA", accent: "#ffe49e",
      lines: ["THE LONG WINTER BREAKS. THE CINDER TRIAL IS WON, AND THE CLASS MASTERED. YOU ARE THE KEEPER NOW."],
      costs: ["THE FIRE BURNS ON, AND THE DARK KEEPS COMING", "EACH DAWN, SWEAR AN OATH FOR MORE SCORE", "A TITAN EVERY THIRD NIGHT"],
    });
    this.ctx.events.push("sting-valhalla");
    this.ctx.oathsAfterCard = true;
  }
}
