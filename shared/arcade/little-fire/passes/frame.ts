/**
 * What a Little Fire render pass gets each frame. The renderer fills one
 * `FrameCtx` after its setup phase (camera, sky, fog) and hands it to each
 * pass in turn; a pass draws into `fb` and never changes sim state.
 *
 * Passes live in `passes/`, one file per thing drawn (see `penguins.ts`).
 * When a pass needs renderer state that isn't here (a mesh cache, a pool),
 * add it to `FrameCtx` rather than passing the renderer itself.
 */
import type { Cam3D, Framebuffer3D } from "../../pixel/raster3d";
import type { CharacterRigs } from "../character-rigs";
import type { LittleFireSim } from "../sim";

export interface FrameCtx {
  readonly sim: LittleFireSim;
  fb: Framebuffer3D;
  cam: Cam3D;
  /** Centre of detail (the hero, or the cozy-mode focus) and the squared radius props and actors draw within. */
  cx: number;
  cy: number;
  /** Height of the detail centre. */
  cz: number;
  propR2: number;
  readonly rigs: CharacterRigs;
  /** Sun reaching a point (0 in terrain shadow … 1 in full sun), for rig shading. */
  readonly sunExposure: (x: number, y: number, z: number) => number;
}
