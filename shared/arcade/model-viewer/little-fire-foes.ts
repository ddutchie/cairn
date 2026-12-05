/**
 * Animated previews of every foe kind, built from its definition in `FOES` and
 * posed by the game's own foe pass. Each plays the shared moves (idle, walk,
 * wind-up, strike), then the kind's own `showcase`, then a flinch and death,
 * naming the move as it plays.
 */
import { FOES } from "../little-fire/foes";
import { foeMoves, showcaseFoe, stageMove } from "../little-fire/foes/showcase";
import type { FoeMove } from "../little-fire/foes/types";
import { CharacterRigs, type FoeRig } from "../little-fire/character-rigs";
import type { FoeKind } from "../little-fire/models";
import { evaluateFoe } from "../little-fire/passes/foes";
import { DEATH_STYLE } from "../little-fire/passes/shared";
import type { Cam3D, Framebuffer3D } from "../pixel/raster3d";
import { Debris, drawRig, rigTransforms } from "../pixel/rig";
import { mulberry32 } from "../pixel/terrain";
import type { CatalogueEntry } from "./catalogue";

const DEATH = 70;

export { foeMoves };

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
  let foe = showcaseFoe(kind);
  const draw = (fb: Framebuffer3D, cam: Cam3D, elapsed: number): string => {
    const rig: FoeRig = rigs.foeRig(kind, cave);
    // Time jumped (the entry reopened, a held move let go, a capture): forget the cross-fade in progress.
    const jumped = elapsed !== last && elapsed !== last + 1;
    if (jumped) foe = showcaseFoe(kind);
    let tick = elapsed % total;
    let move: FoeMove<unknown> | null = null;
    for (const m of moves) {
      if (tick < m.ticks) { move = m; break; }
      tick -= m.ticks;
    }
    stageMove(foe, move, tick);
    const frame = { sim: { calm: false, animT: elapsed } };
    const { pose, pitch, squash, glow } = evaluateFoe(frame, foe, rig, { moving: !!move?.moving });
    fb.drawBox(cam, -60, -60, -4, 60, 60, 0, 43, 49, 64);
    if (move) {
      debris = null;
      const tint = foe.hitFlash > 0 ? 2.2 : 1.25 * glow;
      drawRig(fb, cam, rig.kit, pose, 0, 0, 0, 0, tint, 1, pitch, 0, squash);
    } else {
      if (!debris || jumped) {
        // The rig breaks from where it stood, rebuilt from the death's first tick whenever time jumps.
        debris = new Debris(48, mulberry32(21));
        debris.shatter(rig.kit, rigTransforms(rig.kit, pose), 0, 0, 0, 0, 0, -1.4 / Math.sqrt(def.tuning.mass), 1, DEATH_STYLE[kind]);
        for (let i = 0; i < tick; i++) debris.step(() => 0);
      } else if (elapsed !== last) {
        debris.step(() => 0);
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
  return { color: "#ff9e7a", draw, focus, moves: () => [...moves, { name: "DEATH", ticks: DEATH }] };
}
