import type { LittleFireSim } from "./sim";

const profiles = {
  smith: { zoom: .18, lift: -12 },
  wayfarer: { zoom: .14, lift: -4 },
  keeper: { zoom: .16, lift: 9 },
  mystic: { zoom: .20, lift: -6 },
  peddler: { zoom: .18, lift: -5 },
  village: { zoom: .09, lift: 7 },
  ruins: { zoom: .06, lift: 10 },
  hearth: { zoom: .11, lift: -5 },
  arch: { zoom: .07, lift: -6 },
  openArch: { zoom: .13, lift: -9 },
  root: { zoom: .08, lift: -6 },
  openRoot: { zoom: .14, lift: -10 },
};

/** A shallow shoulder at the fire and at the edge keeps footwork from pumping the lens. */
export function arrivalWeight(distance: number) {
  const u = Math.max(0, Math.min(1, (165 - distance) / 161));
  return u * u * (3 - 2 * u);
}

/** An additive offset on the walking camera. Special shots blend over it. */
export class ArrivalCamera {
  zoom = 0;
  lift = 0;
  x = 0;
  y = 0;
  private quietUntil = 0;

  reset() {
    this.zoom = this.lift = this.x = this.y = this.quietUntil = 0;
  }

  step(s: LittleFireSim, dt: number, nearEnemy: boolean) {
    if (s.calm || s.state !== "play" || s.cave) {
      this.reset();
      return;
    }
    const h = s.hero;
    const danger = nearEnemy || h.hurtTimer > 0 || !!s.slow.focus ||
      s.foeShots.some(p => (p.tx - h.x) ** 2 + (p.ty - h.y) ** 2 < 120 ** 2);
    if (danger) this.quietUntil = s.t + 60;
    let zoom = 0, lift = 0, x = 0, y = 0;
    if (s.t >= this.quietUntil && !s.storyCard) {
      const consider = (cx: number, cy: number, profile: typeof profiles.smith, dx = 0, dy = 0) => {
        const d = Math.hypot(cx - h.x, cy - h.y);
        const w = arrivalWeight(d);
        if (profile.zoom * w <= zoom) return;
        zoom = profile.zoom * w;
        lift = profile.lift * w;
        // Keep the hero close to centre, even when approaching from above.
        x = (cx + dx - h.x) * .23 * w;
        y = (cy + dy - h.y - 14) * .23 * w;
      };
      for (const n of s.npcs) {
        consider(n.fireX, n.fireY, profiles[n.id], (n.x - n.fireX) * .5, (n.y - n.fireY) * .5);
      }
      consider(s.fire.x, s.fire.y, profiles.hearth);
      const village = s.village;
      if (village) consider(village.x, village.y, village.burned ? profiles.ruins : profiles.village);
      for (const mouth of s.caveEntrances) {
        const open = mouth === s.caveEntrance && s.phase === "day" && !s.hasAttemptedCave;
        consider(mouth.x, mouth.y, open ? profiles.openArch : profiles.arch);
      }
      const root = s.realmSystem.root;
      if (root) {
        const open = s.phase === "day" && s.realmSystem.rootOpen && !s.hasAttemptedCave;
        consider(root.x, root.y, open ? profiles.openRoot : profiles.root);
      }
      const b = s.rimNomad;
      if (b) {
        const home = village && !village.burned && Math.hypot(b.fireX - village.x, b.fireY - village.y) < 40;
        consider(b.fireX, b.fireY, home ? profiles.village : profiles.peddler, (b.x - b.fireX) * .5, (b.y - b.fireY) * .5);
      }
    }
    const k = 1 - Math.exp(-dt * (danger ? .42 : .065));
    this.zoom += (zoom - this.zoom) * k;
    this.lift += (lift - this.lift) * k;
    this.x += (x - this.x) * k;
    this.y += (y - this.y) * k;
  }
}
