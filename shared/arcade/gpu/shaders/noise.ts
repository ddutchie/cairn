/**
 * Per-pixel offsets for the screen-space marches (AO/GI, volumetric fog, SSR).
 *
 * A 64×64 two-channel blue-noise texture (`blue-noise.ts`, bound on texture
 * unit 7 for the whole frame) tiled over the screen. Blue noise has almost no
 * low-frequency energy, so the error a march leaves looks like fine, even
 * grain that the blurs and temporal blends remove, rather than blotches. The
 * two channels are independent, so a march that needs two offsets (GTAO's
 * slice angle and step offset) gets uncorrelated ones. For temporal passes the
 * caller adds a golden-ratio offset per frame (`fract(n + uJitter)`), which
 * keeps every frame's pattern blue while each pixel walks evenly through 0..1.
 */
export const BLUE_NOISE_GLSL = `
uniform sampler2D uBlueNoise;
vec2 blueNoise(vec2 frag) {
  return texelFetch(uBlueNoise, ivec2(frag) & 63, 0).rg;
}
`;
