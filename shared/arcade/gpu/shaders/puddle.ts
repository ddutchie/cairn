/** Rounded puddles with a smooth union between nearby wet cells. */
export const PUDDLE_GLSL = `
uniform sampler2D uPuddleMap;
uniform vec3 uLandWet;
float puddleMask(vec2 world) {
  float wet = uLandWet.x;
  if (wet <= 0.12) return 0.0;
  vec2 grid = (world + uLandWet.z) * (uLandWet.y / (2.0 * uLandWet.z));
  if (any(lessThan(grid, vec2(0.0))) || any(greaterThanEqual(grid, vec2(uLandWet.y)))) return 0.0;
  float fill = smoothstep(0.12, 0.95, wet);
  ivec2 first = ivec2(floor(grid - 0.5));
  float closest = -1.0;
  float second = -1.0;
  float strength = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 cell = first + ivec2(i & 1, i >> 1);
    if (any(lessThan(cell, ivec2(0))) || any(greaterThanEqual(cell, ivec2(int(uLandWet.y))))) continue;
    float mark = texelFetch(uPuddleMap, cell, 0).r;
    if (mark <= 0.0) continue;
    vec2 offset = (grid - (vec2(cell) + 0.5)) * vec2(1.0, 1.10);
    float d = length(offset);
    float radius = mix(0.12, 0.45, fill) * mix(0.84, 1.0, mark);
    float margin = radius - d;
    second = max(second, min(margin, closest));
    closest = max(closest, margin);
    strength = max(strength, mark * (1.0 - smoothstep(0.48, 0.78, d)));
  }
  // Close the saddle between two nearby puddles as the ground saturates.
  float blend = 0.52 * fill * fill;
  float overlap = max(blend - (closest - second), 0.0);
  float joined = closest + overlap * overlap / max(4.0 * blend, 0.001);
  return strength * fill * smoothstep(-0.065, 0.0, joined);
}
`;
