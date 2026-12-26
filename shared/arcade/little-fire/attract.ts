import { FirstSteps } from "./systems/first-steps";
import { Autopilot, setupNight } from "./autopilot";
import type { HeroClass } from "./models";
import { enterRealm, startOnDay, type RoomRealmId } from "./realm-start";
import { CYCLE_FRAMES, NIGHT_FRAC, LittleFireSim } from "./sim";
import { generateStandaloneWorld } from "./standalone-world";

export const IDLE_TICKS = 20 * 60;
const FADE = 30;
export const SCENE_TICKS = 24 * 60;
/** A day in the valley, or a trip on that day. */
interface Scene { day: number; trip?: "cave" | RoomRealmId }
// A quiet wood run, storm at dusk, a night raid and the Act II Titan, with a trip underground or up the World Tree between each.
export const SCENES: readonly Scene[] = [
  { day: 1 }, { day: 9, trip: "cave" }, { day: 8 }, { day: 13, trip: "muspelheim" },
  { day: 2 }, { day: 13, trip: "svartalfheim" }, { day: 6 }, { day: 13, trip: "bifrost" },
];

/** The guest set down where a scene opens. */
function open(guest: LittleFireSim, { day, trip }: Scene, cls: HeroClass): void {
  if (trip) {
    startOnDay(guest, day, cls);
    guest.storyCard = null;
    if (trip !== "cave") { enterRealm(guest, trip); return; }
    guest.discoverCave();
    if (guest.caveEntrance) Object.assign(guest.hero, guest.caveEntrance);
    guest.enterCave();
  } else if (day === 1) guest.startGame(cls);
  else {
    setupNight(guest, cls, day, true);
    // Cross dusk naturally so the clock initializes the real wave budget and boss.
    if (day !== 8) guest.cycleTick = Math.floor(CYCLE_FRAMES * NIGHT_FRAC) - 30;
  }
}

/** Only the renderer sees the guest. Save, score, sound and haptic bridges stay on the title. */
export class AttractMode {
  guest?: LittleFireSim;
  private idle = 0;
  private index = 0;
  private scene = SCENES[0];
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
      this.scene = SCENES[this.index % SCENES.length];
      const roster = host.availableClasses();
      const start = roster.indexOf(host.heroClass);
      const cls = roster[(Math.max(0, start) + this.index) % roster.length];
      const guest = new LittleFireSim({
        width: host.W, height: host.H, hud: host.hud, inputMode: host.inputMode,
        projects: generateStandaloneWorld(++this.index),
      });
      open(guest, this.scene, cls);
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
    // Fallen, or home from the trip it was to show.
    if (g.state !== "play" || (this.scene.trip && !g.cave && !g.realm)) this.elapsed = SCENE_TICKS;
  }
}
