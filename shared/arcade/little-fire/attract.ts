import { FirstSteps } from "./systems/first-steps";
import { Autopilot, setupNight } from "./autopilot";
import { CYCLE_FRAMES, NIGHT_FRAC, LittleFireSim } from "./sim";
import { generateStandaloneWorld } from "./standalone-world";

export const IDLE_TICKS = 20 * 60;
const FADE = 30;
export const SCENE_TICKS = 24 * 60;
// A quiet wood run, storm at dusk, a night raid, and the Act II Titan.
const DAYS = [1, 8, 2, 6] as const;

/** Only the renderer sees the guest. Save, score, sound and haptic bridges stay on the title. */
export class AttractMode {
  guest?: LittleFireSim;
  private idle = 0;
  private index = 0;
  private elapsed = 0;
  private bot = new Autopilot();

  wake(): boolean {
    const active = !!this.guest;
    this.idle = 0;
    this.guest = undefined;
    return active;
  }

  get fade(): number {
    const distance = this.guest ? Math.min(this.elapsed, SCENE_TICKS - this.elapsed) : IDLE_TICKS - this.idle;
    return Math.max(0, 1 - distance / FADE);
  }

  step(host: LittleFireSim): void {
    if (host.state !== "title" || host.felag?.open || host.titleFocus !== "class" || host.showSettings ||
        host.confirmNewRun || host.frozen) {
      this.wake();
      return;
    }
    if (!this.guest && ++this.idle < IDLE_TICKS) return;
    if (!this.guest || ++this.elapsed >= SCENE_TICKS) {
      this.elapsed = 0;
      const day = DAYS[this.index % DAYS.length];
      const roster = host.availableClasses();
      const start = roster.indexOf(host.heroClass);
      const cls = roster[(Math.max(0, start) + this.index) % roster.length];
      const guest = new LittleFireSim({
        width: host.W, height: host.H, hud: host.hud, inputMode: host.inputMode,
        projects: generateStandaloneWorld(++this.index),
      });
      if (day === 1) guest.startGame(cls);
      else {
        setupNight(guest, cls, day, true);
        // Cross dusk naturally so the clock initializes the real wave budget and boss.
        if (day !== 8) guest.cycleTick = Math.floor(CYCLE_FRAMES * NIGHT_FRAC) - 30;
      }
      guest.firstSteps = new FirstSteps(false);
      // Distinguish guest terrain and pending worker results from ordinary run revisions.
      guest.worldVersion = 1_000_000 + this.index;
      this.guest = guest;
      this.bot = new Autopilot();
    }
    const g = this.guest;
    g.calm = host.calm;
    this.bot.tick(g);
    g.step();
    g.events.length = 0;
    g.soundCues.length = 0;
    if (g.state !== "play") this.elapsed = SCENE_TICKS;
  }
}
