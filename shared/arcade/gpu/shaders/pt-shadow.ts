/**
 * Point-light shadow atlas layout, shared by the renderer that draws it and the
 * shaders that sample it. One row per shadow-casting light, one column per
 * face: +X, −X, +Y, −Y and down (nothing shadowed lies above a light).
 */

export const MAX_PT_SHADOWS = 3;
export const PT_SHADOW_TILE = 384;

type Axis = [number, number, number];

/**
 * Which of a rig's lights cast shadows, strongest first. A game that sets
 * `shadow` on any light chooses them; otherwise the first light casts.
 */
export function ptShadowCasters(pts: ReadonlyArray<{ prm: ArrayLike<number>; shadow?: number }>): { light: number; strength: number }[] {
  if (pts.some((p) => p.shadow !== undefined)) {
    return pts.map((p, light) => ({ light, strength: p.shadow ?? 0 })).filter((c) => c.light < 16 && c.strength > 0.001)
      .sort((a, b) => b.strength - a.strength);
  }
  return pts.length > 0 && pts[0].prm[0] > 0.25 ? [{ light: 0, strength: 1 }] : [];
}

/** Right, up and forward of each face, in atlas column order. */
export const PT_SHADOW_FACES: ReadonlyArray<{ r: Axis; u: Axis; f: Axis }> = [
  { r: [0, 1, 0], u: [0, 0, 1], f: [1, 0, 0] },
  { r: [0, -1, 0], u: [0, 0, 1], f: [-1, 0, 0] },
  { r: [-1, 0, 0], u: [0, 0, 1], f: [0, 1, 0] },
  { r: [1, 0, 0], u: [0, 0, 1], f: [0, -1, 0] },
  { r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, -1] },
];

export const PT_SHADOW_WIDTH = PT_SHADOW_TILE * PT_SHADOW_FACES.length;
export const PT_SHADOW_HEIGHT = PT_SHADOW_TILE * MAX_PT_SHADOWS;

/**
 * Uniforms and the atlas lookup. `uPtShadowIdx[s]` is the point light that slot
 * `s` shadows; `uPtShadowPrm[s]` is that light's (range, shadow strength).
 * `ptShadowUv` returns false where no face covers the direction `v`.
 */
export const PT_SHADOW_GLSL = `
uniform int uPtShadowCount;
uniform int uPtShadowIdx[${MAX_PT_SHADOWS}];
uniform vec3 uPtShadowPos[${MAX_PT_SHADOWS}];
uniform vec2 uPtShadowPrm[${MAX_PT_SHADOWS}];
uniform sampler2D uPtShadowMap;

const vec2 PT_SHADOW_TEXEL = vec2(1.0 / ${PT_SHADOW_WIDTH}.0, 1.0 / ${PT_SHADOW_HEIGHT}.0);

bool ptShadowUv(int slot, vec3 v, out vec2 uv) {
  float ax = abs(v.x), ay = abs(v.y);
  float side = max(ax, ay);
  float face;
  vec2 c;
  if (-v.z >= side) {
    face = 4.0;
    c = v.xy / max(-v.z, 0.0001);
  } else {
    if (v.z >= side * 0.98) return false;
    if (ax >= ay) {
      face = v.x >= 0.0 ? 0.0 : 1.0;
      c = vec2(v.x >= 0.0 ? v.y : -v.y, v.z) / side;
    } else {
      face = v.y >= 0.0 ? 2.0 : 3.0;
      c = vec2(v.y >= 0.0 ? -v.x : v.x, v.z) / side;
    }
  }
  // Clamped inside the face, so filter taps never read a neighbour.
  vec2 local = clamp(c * 0.5 + 0.5, 0.015, 0.985);
  uv = (vec2(face, float(slot)) + local) * vec2(1.0 / ${PT_SHADOW_FACES.length}.0, 1.0 / ${MAX_PT_SHADOWS}.0);
  return true;
}
`;
