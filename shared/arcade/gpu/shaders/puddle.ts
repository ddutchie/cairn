/**
 * Rounded puddles with a smooth union between nearby wet cells. uLandWet = (ground wetness, side, extent,
 * puddle level); the level rises slower than the ground soaks and lingers after it dries. Each cell's mark
 * (140..255) is its hollow's depth: deep hollows start filling early, shallow ones only near full.
 */
export const PUDDLE_GLSL = `
uniform sampler2D uPuddleMap;
uniform vec4 uLandWet;
/** x: rain falling now 0..1 (raindrop rings), y: wetness of everything that isn't ground (props, the hero). */
uniform vec2 uWetExtra;
/** Rain shelter 0..1 at a world point: under tree crowns, the tent, and the dry ring round a fire. */
float landShelter(vec2 world) {
  if (uLandWet.y <= 0.0) return 0.0;
  ivec2 cell = ivec2(floor((world + uLandWet.z) * (uLandWet.y / (2.0 * uLandWet.z))));
  if (any(lessThan(cell, ivec2(0))) || any(greaterThanEqual(cell, ivec2(int(uLandWet.y))))) return 0.0;
  float v = texelFetch(uPuddleMap, cell, 0).r;
  return v > 0.0 && v < 0.5 ? clamp(v * (255.0 / 120.0), 0.0, 1.0) : 0.0;
}
/** Raindrop rings: each 3-unit cell may hold a drop, its ring spreading and fading over ~1 s. */
vec2 rainRings(vec2 world, float time, float rain) {
  if (rain <= 0.01) return vec2(0.0);
  vec2 g = world / 3.0;
  vec2 first = floor(g - 0.5);
  vec2 slope = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    vec2 c = first + vec2(float(i & 1), float(i >> 1));
    float h = fract(sin(dot(c, vec2(127.1, 311.7))) * 43758.5453);
    float h2 = fract(sin(dot(c, vec2(269.5, 183.3))) * 43758.5453);
    float life = time * 1.1 + h * 7.0;
    float ph = fract(life);
    // A new drop lands each cycle; only some cells get one, more in heavier rain.
    if (fract(sin(floor(life) * 12.9898 + h2 * 78.233) * 43758.5453) > rain * 0.85) continue;
    vec2 d = world - (c + 0.25 + 0.5 * vec2(h, h2)) * 3.0;
    float r = length(d);
    float x = (r - ph * 1.8) / 0.32;
    float w = exp(-x * x) * (1.0 - ph) * (1.0 - ph);
    slope += (r > 0.001 ? d / r : vec2(0.0)) * (w * sin(x * 2.4) * 0.55);
  }
  return slope;
}
/** How much of the ground's wetness gathers here, 0.35..1: broad, uneven patches. */
float wetPatch(vec2 world) {
  float a = sin(world.x * 0.11 + 1.7 * sin(world.y * 0.07)) + sin(world.y * 0.13 + 1.3 * sin(world.x * 0.09));
  return 0.35 + 0.65 * smoothstep(-0.9, 1.3, a);
}
float puddleCellFill(float fill, float mark) {
  float depth = clamp((mark - 0.55) / 0.45, 0.0, 1.0);
  return clamp((fill - (1.0 - depth) * 0.55) / 0.45, 0.0, 1.0);
}
float puddleMask(vec2 world) {
  float wet = uLandWet.w;
  if (wet <= 0.12) return 0.0;
  vec2 grid = (world + uLandWet.z) * (uLandWet.y / (2.0 * uLandWet.z));
  if (any(lessThan(grid, vec2(0.0))) || any(greaterThanEqual(grid, vec2(uLandWet.y)))) return 0.0;
  // Uneven banks: the outline wanders by up to a fifth of a cell.
  grid += 0.12 * vec2(sin(world.y * 0.62 + 1.3 * sin(world.x * 0.37)) + 0.6 * sin(world.y * 1.31), sin(world.x * 0.57 + 1.1 * sin(world.y * 0.41)) + 0.6 * sin(world.x * 1.23));
  float fill = smoothstep(0.12, 0.95, wet);
  ivec2 first = ivec2(floor(grid - 0.5));
  float closest = -1.0;
  float second = -1.0;
  float strength = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 cell = first + ivec2(i & 1, i >> 1);
    if (any(lessThan(cell, ivec2(0))) || any(greaterThanEqual(cell, ivec2(int(uLandWet.y))))) continue;
    float mark = texelFetch(uPuddleMap, cell, 0).r;
    if (mark < 0.5) continue;
    vec2 offset = (grid - (vec2(cell) + 0.5)) * vec2(1.0, 1.10);
    float d = length(offset);
    float cf = puddleCellFill(fill, mark);
    if (cf <= 0.0) continue;
    float radius = mix(0.12, 0.45, cf) * mix(0.84, 1.0, mark);
    float margin = radius - d;
    second = max(second, min(margin, closest));
    closest = max(closest, margin);
    strength = max(strength, mark * sqrt(cf) * (1.0 - smoothstep(0.48, 0.78, d)));
  }
  // Close the saddle between two nearby puddles as the ground saturates.
  float blend = 0.52 * fill * fill;
  float overlap = max(blend - (closest - second), 0.0);
  float joined = closest + overlap * overlap / max(4.0 * blend, 0.001);
  return strength * smoothstep(-0.065, 0.0, joined);
}
`;
