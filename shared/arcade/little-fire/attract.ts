import { Autopilot } from "./autopilot";
import { LittleFireSim } from "./sim";
import { generateStandaloneWorld } from "./standalone-world";

export const IDLE_TICKS = 20 * 60;
const FADE = 30;

/** Only the renderer sees the guest. Save, score, sound and haptic bridges stay on the title. */
export class AttractMode {
  guest?: LittleFireSim;
  private idle = 0;
  private index = 0;
  private bot = new Autopilot();

  wake(): boolean {
    const active = !!this.guest;
    this.idle = 0;
    this.guest = undefined;
    return active;
  }

  get fade(): number {
    return Math.max(0, 1 - Math.abs(this.idle - IDLE_TICKS) / FADE);
  }

  step(host: LittleFireSim): void {
    if (host.state !== "title" || host.titleFocus !== "class" || host.showSettings ||
        host.confirmNewRun || host.previewingSave || host.frozen) {
      this.wake();
      return;
    }
    this.idle++;
    if (this.idle === IDLE_TICKS) {
      const guest = new LittleFireSim({
        width: host.W, height: host.H, hud: host.hud, inputMode: host.inputMode,
        projects: generateStandaloneWorld(++this.index),
      });
      guest.startGame(host.heroClass);
      // Distinguish guest terrain and pending worker results from ordinary run revisions.
      guest.worldVersion = 1_000_000 + this.index;
      this.guest = guest;
      this.bot = new Autopilot();
    }
    const g = this.guest;
    if (!g) return;
    g.calm = host.calm;
    this.bot.tick(g);
    g.step();
    g.events.length = 0;
    g.soundCues.length = 0;
    if (g.state !== "play") this.wake();
  }
}
