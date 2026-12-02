/**
 * A4: 3D Z-buffered camera-facing billboards (fireflies, ground fog wisps).
 * Additive-ish alpha blend into scene + glow; normals untouched.
 */

// A4: 3D Z-buffered camera-facing billboards (fireflies, ground fog wisps)
export const BILLBOARD_VS = `#version 300 es
in vec3 aPos;
in vec2 aUv;
in vec4 aCol;
in float aGlow;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform float uNear;
uniform float uFar;
// Temporal AA sub-pixel offset in NDC (0 when off).
uniform vec2 uTaaJitter;
out vec2 vUv;
out vec4 vCol;
out float vGlow;
void main() {
  vUv = aUv;
  vCol = aCol;
  vGlow = aGlow;
  vec3 d = aPos - uEye;
  float z = dot(d, uFwd);
  float cx = dot(d, uRight) * uFocal / uHw;
  float cy = dot(d, uUp) * uFocal / uHh;
  float t = (1.0 / z - 1.0 / uFar) / (1.0 / uNear - 1.0 / uFar);
  gl_Position = vec4(cx, cy, (1.0 - 2.0 * t) * z, z);
  gl_Position.xy += uTaaJitter * z;
}
`;

export const BILLBOARD_FS = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vCol;
in float vGlow;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oGlow;
void main() {
  float d2 = dot(vUv, vUv);
  if (d2 >= 1.0) discard;
  float fall = 1.0 - d2;
  float a = vCol.a * fall * fall;
  if (a < 0.01) discard;
  oCol = vec4(vCol.rgb, a);
  oGlow = vec4(vCol.rgb * min(vGlow * 1.5, 1.5), clamp(vCol.a * fall, 0.0, 1.0));
}
`;
