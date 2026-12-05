/**
 * Animated previews of every foe kind, built from its definition in `FOES` and
 * posed by the game's own foe pass. Each plays the shared moves (idle, walk,
 * wind-up, strike), then the kind's own `showcase`, then a flinch and death,
 * naming the move as it plays.
 */
import { FOES } from "../little-fire/foes";
import { STRIKE_TICKS, type FoeMove } from "../little-fire/foes/types";
import { CharacterRigs, type FoeRig } from "../little-fire/character-rigs";
import type { FoeKind } from "../little-fire/models";
import { evaluateFoe } from "../little-fire/passes/foes";
import { DEATH_STYLE } from "../little-fire/passes/shared";
import type { Enemy } from "../little-fire/sim";
import type { Cam3D, Framebuffer3D } from "../pixel/raster3d";
import { Debris, drawRig, partTransforms } from "../pixel/rig";
import { mulberry32 } from "../pixel/terrain";
import type { CatalogueEntry } from "./catalogue";

const DEATH = 70;

/** The moves a kind's preview plays, in order; death follows them. */
export function foeMoves(kind: FoeKind): FoeMove<unknown>[] {
  const def = FOES[kind];
  const windup = def.tuning.windup;
  const moves: FoeMove<unknown>[] = [
    { name: "IDLE", ticks: 50, at: () => {} },
    { name: "WALK", ticks: 80, moving: true, at: () => {} },
  ];
  if (windup > 0) {
    // Slowed so the tell reads; the strike that follows plays at game speed.
    const ticks = Math.max(30, windup * 2);
    moves.push({ name: "WIND-UP", ticks, at: (e, _b, u) => {
      e.windupMax = ticks;
      e.windup = Math.max(1, Math.round(ticks * (1 - u)));
      if (def.anim?.shoots) e.aim = { x: 0, y: 60, atFire: false };
    } });
  }
  moves.push({ name: def.anim?.shoots ? "SHOOT" : "STRIKE", ticks: STRIKE_TICKS + 14, at: (e, _b, u) => {
    e.struck = Math.max(0, STRIKE_TICKS - Math.floor(u * (STRIKE_TICKS + 14)));
    e.struckShot = !!def.anim?.shoots;
  } });
  moves.push(...(def.showcase ?? []) as FoeMove<unknown>[]);
  moves.push({ name: "FLINCH", ticks: 30, at: (e, _b, u) => { e.hitFlash = Math.max(0, 8 - (Math.floor(u * 30) % 15)); } });
  return moves;
}

export function foePreviewTicks(kind: FoeKind): number {
  return foeMoves(kind).reduce((n, m) => n + m.ticks, DEATH);
}

export function foePreview(rigs: CharacterRigs, kind: FoeKind, cave: boolean): NonNullable<CatalogueEntry["preview"]> {
  const def = FOES[kind];
  const moves = foeMoves(kind);
  const total = foePreviewTicks(kind);
  let debris: Debris | null = null;
  let last = 0;
  // One foe throughout, so state changes cross-fade as they do in the game.
  const fresh = () => ({ id: 1, kind, x: 0, y: 0, z: 0, yaw: 0 } as unknown as Enemy);
  let foe = fresh();
  const draw = (fb: Framebuffer3D, cam: Cam3D, elapsed: number): string => {
    const rig: FoeRig = rigs.foeRig(kind, cave);
    // Time ran back (the entry was reopened): forget the cross-fade in progress.
    if (elapsed < last) foe = fresh();
    let tick = elapsed % total;
    let move: FoeMove<unknown> | null = null;
    for (const m of moves) {
      if (tick < m.ticks) { move = m; break; }
      tick -= m.ticks;
    }
    Object.assign(foe, { brain: def.brain?.(1), hitFlash: 0, attackCd: 0, windup: 0, windupMax: 0, aim: undefined, struck: 0, struckShot: false });
    if (foe.brain) def.showcaseRest?.(foe.brain as never);
    move?.at(foe, foe.brain, tick / (move.ticks - 1 || 1));
    const frame = { sim: { calm: false, animT: elapsed } };
    const { pose, pitch, squash } = evaluateFoe(frame, foe, rig, { moving: !!move?.moving });
    fb.drawBox(cam, -60, -60, -4, 60, 60, 0, 43, 49, 64);
    if (move) {
      debris = null;
      const tint = foe.hitFlash > 0 ? 2.2 : 1.25;
      drawRig(fb, cam, rig.kit, pose, 0, 0, 0, 0, tint, 1, pitch, 0, squash);
    } else {
      if (!debris || elapsed < last) {
        // The rig breaks from where it stood, so the first death frame already shows the pieces.
        debris = new Debris(48, mulberry32(21));
        debris.shatter(rig.kit, partTransforms(rig.kit, pose), 0, 0, 0, 0, 0, -1.4 / Math.sqrt(def.tuning.mass), 1, DEATH_STYLE[kind]);
      } else {
        for (let i = last; i < elapsed; i++) debris.step(() => 0);
      }
      debris.draw(fb, cam);
    }
    last = elapsed;
    return move?.name ?? "DEATH";
  };
  const focus = () => {
    const kit = rigs.foeRig(kind, cave).kit;
    return { z: kit.cz, rad: kit.rad };
  };
  return { color: "#ff9e7a", draw, focus };
}
