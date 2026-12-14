/**
 * Shadow-map shaders: orthographic sun depth (RG-packed) + 4-face
 * horizontal point-light radial atlas (RG-packed linear distance).
 */

// Phase 3: orthographic sun shadow map (16-bit RG packed depth)
export const SHADOW_VS = `#version 300 es
in vec3 aPos;
uniform mat4 uLightVP;
out float vDepth;
void main() {
  vec4 p = uLightVP * vec4(aPos, 1.0);
  gl_Position = p;
  vDepth = p.z * 0.5 + 0.5;
}
`;

export const SHADOW_FS = `#version 300 es
precision highp float;
in float vDepth;
out vec4 oCol;
void main() {
  float d = clamp(vDepth, 0.0, 1.0);
  float hi = floor(d * 255.0) * (1.0 / 255.0);
  float lo = fract(d * 255.0);
  oCol = vec4(hi, lo, 0.0, 1.0);
}
`;

// Phase 3b: 4-face horizontal point-light shadow atlas (16-bit RG linear distance)
export const PT_SHADOW_VS = `#version 300 es
in vec3 aPos;
uniform vec3 uPtOrigin;
uniform vec3 uFaceRight;
uniform vec3 uFaceUp;
uniform vec3 uFaceFwd;
uniform float uPtNear;
uniform float uPtFar;
out vec3 vRel;
void main() {
  vec3 v = aPos - uPtOrigin;
  vRel = v;
  float x = dot(v, uFaceRight);
  float y = dot(v, uFaceUp);
  float z = dot(v, uFaceFwd);
  float zn = (uPtFar + uPtNear) / (uPtFar - uPtNear);
  float zc = (-2.0 * uPtFar * uPtNear) / (uPtFar - uPtNear);
  gl_Position = vec4(x, y, z * zn + zc, z);
}
`;

export const PT_SHADOW_FS = `#version 300 es
precision highp float;
in vec3 vRel;
uniform float uPtFar;
uniform float uPtHole;
out vec4 oCol;
void main() {
  float r = length(vRel);
  // Spherical inner exclusion around the light origin so campfire logs/ring
  // stones don't cast 4-axis near-plane star shadows.
  if (r < 14.0) discard;
  // A held light also skips the column beneath it, where its bearer stands.
  if (vRel.z < 0.0 && length(vRel.xy) < uPtHole) discard;
  float d = clamp(r / uPtFar, 0.0, 1.0);
  float hi = floor(d * 255.0) * (1.0 / 255.0);
  float lo = fract(d * 255.0);
  oCol = vec4(hi, lo, 0.0, 1.0);
}
`;

export const SHADOW_MESH_VS = `#version 300 es
in vec3 aPos;
in vec3 aMeshMeta;
in vec4 iRow0;
in vec4 iRow1;
in vec4 iRow2;
in vec4 iSway;
uniform mat4 uLightVP;
out float vDepth;
void main() {
  vec4 lp = vec4(aPos, 1.0);
  vec3 wp = vec3(dot(lp, iRow0), dot(lp, iRow1), dot(lp, iRow2));
  if (any(notEqual(iSway.xyz, vec3(0.0)))) {
    float h = max(0.0, aPos.z) * iSway.w;
    float w = aMeshMeta.y < 0.0 ? h * h : aMeshMeta.y;
    wp += iSway.xyz * w;
    if (iSway.z != 0.0 && w > 0.0) wp.z = max(iRow2.w + 0.1, wp.z);
  }
  vec4 p = uLightVP * vec4(wp, 1.0);
  gl_Position = p;
  vDepth = p.z * 0.5 + 0.5;
}
`;

export const PT_SHADOW_MESH_VS = `#version 300 es
in vec3 aPos;
in vec3 aMeshMeta;
in vec4 iRow0;
in vec4 iRow1;
in vec4 iRow2;
in vec4 iSway;
uniform vec3 uPtOrigin;
uniform vec3 uFaceRight;
uniform vec3 uFaceUp;
uniform vec3 uFaceFwd;
uniform float uPtNear;
uniform float uPtFar;
out vec3 vRel;
void main() {
  vec4 lp = vec4(aPos, 1.0);
  vec3 wp = vec3(dot(lp, iRow0), dot(lp, iRow1), dot(lp, iRow2));
  if (any(notEqual(iSway.xyz, vec3(0.0)))) {
    float h = max(0.0, aPos.z) * iSway.w;
    float w = aMeshMeta.y < 0.0 ? h * h : aMeshMeta.y;
    wp += iSway.xyz * w;
    if (iSway.z != 0.0 && w > 0.0) wp.z = max(iRow2.w + 0.1, wp.z);
  }
  vec3 v = wp - uPtOrigin;
  vRel = v;
  float x = dot(v, uFaceRight);
  float y = dot(v, uFaceUp);
  float z = dot(v, uFaceFwd);
  float zn = (uPtFar + uPtNear) / (uPtFar - uPtNear);
  float zc = (-2.0 * uPtFar * uPtNear) / (uPtFar - uPtNear);
  gl_Position = vec4(x, y, z * zn + zc, z);
}
`;
