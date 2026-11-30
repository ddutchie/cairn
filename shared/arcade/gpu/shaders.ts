/**
 * WebGL2 forward renderer for Cairn Arcade 3D games: raw WebGL2, no three.js.
 * Replicates the engine's pinhole projection (`sx = hw + x·focal/z`,
 * `sy = hh − y·focal/z`) with w = z so interpolation stays perspective-correct;
 * depth maps 1/z over [near, far] to [−1, 1] with a LESS test.
 *
 * Two modes:
 * - parity (default, used by `gpu-port` diff oracle): exact per-tri flat math
 *   matching the CPU software rasterizer at ~0.11 luma.
 * - enhanced (used by live desktop + mobile games): per-pixel 16-point-light
 *   shading & smooth fog, Fresnel rim light, animated per-pixel water ripples,
 *   atmospheric sky (stars + sun halo), 512×512 2×2 PCF sun shadow map, and
 *   WebGL2 MRT HDR bloom + separable Gaussian blur + unified vignette/grain.
 *
 * Barrel: GLSL lives in `./shaders/*` (one file per pass, byte-identical
 * strings), the renderer in `./shaders/renderer.ts`, types in
 * `./shaders/types.ts`. This file re-exports the public surface so existing
 * imports of `@cairn/shared/arcade/gpu/shaders` keep working.
 */

export type {
  CamUniforms,
  PortAttribs,
  PortBillboard,
  PortMistUniforms,
  PortPostUniforms,
  PortRenderer,
  PortSkyUniforms,
  PortSpotUniforms,
  RigUniforms,
} from "./shaders/types";
export { PORT_FS, PORT_VS } from "./shaders/parity";
export { FULLSCREEN_VS } from "./shaders/fullscreen";
export { ENH_SKY_FS, SKY_FS } from "./shaders/sky";
export { ENH_PORT_FS, ENH_PORT_VS } from "./shaders/enh-port";
export { PT_SHADOW_FS, PT_SHADOW_VS, SHADOW_FS, SHADOW_VS } from "./shaders/shadow";
export { BLUR_FS } from "./shaders/blur";
export { AOGI_BLUR_FS, AOGI_FS } from "./shaders/aogi";
export { VOL_BLUR_FS, VOL_FS } from "./shaders/vol";
export { COMP_FS } from "./shaders/comp";
export { BILLBOARD_FS, BILLBOARD_VS } from "./shaders/billboard";
export { GRASS_FS, GRASS_VS } from "./shaders/grass";
export { makePortRenderer, readSoupPixels } from "./shaders/renderer";
