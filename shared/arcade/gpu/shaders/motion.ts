/**
 * Per-pixel motion vectors: where each pixel was on screen last frame.
 *
 * The scene shaders write a 4th target (`oMotion`): the screen offset from
 * last frame's camera and, for movers, the object's own motion (`aVel`, world
 * units since last frame, from `Framebuffer3D.beginMotion`). The static world
 * carries no motion of its own, so it gets the camera's alone.
 *
 * Encoding (fits 8-bit targets as well as half-float):
 *   rg = uv offset to last frame (±0.125 of the screen per frame)
 *   b  = the change from current to previous view depth (±16 world units)
 *   a  = 1 where written (0 = sky, cleared, or behind last frame's camera)
 */

/** Cleared value: no motion, not written. */
export const MOTION_CLEAR = [0, 0, 0, 0] as const;

// Reserve half the codes for each sign. Zero is exact in both RGBA8 and
// RGBA16F. The wrap between signs requires nearest sampling of motion.
const MOTION_RANGE_GLSL = "const float MOTION_RANGE = 127.0 / 255.0;";

/** Vertex side: last frame's camera, projected the same way the scene is. */
export const MOTION_VS_GLSL = `
uniform vec3 uPrevEye;
uniform vec3 uPrevRight;
uniform vec3 uPrevUp;
uniform vec3 uPrevFwd;
uniform float uPrevFocal;
uniform float uPrevHw;
uniform float uPrevHh;
out vec3 vCurC;
out vec3 vPrevC;
// x, y in NDC times depth, then depth (divide per pixel for exact NDC).
vec3 motionClip(vec3 d, vec3 r, vec3 u, vec3 f, float focal, float hw, float hh) {
  return vec3(dot(d, r) * focal / hw, dot(d, u) * focal / hh, dot(d, f));
}
// Call with the vertex's world position now, its motion since last frame,
// and this frame's camera terms.
void writeMotion(vec3 p, vec3 vel, vec3 eye, vec3 r, vec3 u, vec3 f, float focal, float hw, float hh) {
  vCurC = motionClip(p - eye, r, u, f, focal, hw, hh);
  vPrevC = motionClip(p - vel - uPrevEye, uPrevRight, uPrevUp, uPrevFwd, uPrevFocal, uPrevHw, uPrevHh);
}
`;

/** Fragment side: `oMotion` at location 3 and the value to write. */
export const MOTION_FS_GLSL = `
in vec3 vCurC;
in vec3 vPrevC;
layout(location = 3) out vec4 oMotion;
${MOTION_RANGE_GLSL}
vec3 encodeMotion(vec3 v) {
  vec3 scaled = clamp(v, -1.0, 1.0) * MOTION_RANGE;
  return scaled + vec3(lessThan(scaled, vec3(0.0)));
}
vec4 motionValue() {
  if (vPrevC.z <= 0.5 || vCurC.z <= 0.5) return vec4(0.0);
  vec2 d = (vPrevC.xy / vPrevC.z - vCurC.xy / vCurC.z) * 0.5;
  return vec4(encodeMotion(vec3(d * 8.0, (vPrevC.z - vCurC.z) / 16.0)), 1.0);
}
`;

/** Decoding, for the passes that read it. */
export const MOTION_DECODE_GLSL = `
${MOTION_RANGE_GLSL}
vec3 decodeMotion(vec3 v) {
  return (v - vec3(greaterThan(v, vec3(0.5)))) / MOTION_RANGE;
}
// uv offset to where this pixel was last frame.
vec2 motionUv(vec4 m) { return decodeMotion(m.rgb).rg * 0.125; }
// Previous minus current view depth (world units).
float motionFwd(vec4 m) { return decodeMotion(m.rgb).b * 16.0; }
`;
