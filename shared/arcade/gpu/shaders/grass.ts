/**
 * GPU-instanced interactive meadow grass & riverbank reeds: per-vertex local
 * blade, per-instance world tuft, wind gusts + WakeField parting in the VS.
 */

// Single-draw-call GPU-instanced interactive meadow grass & riverbank reeds.
// Per-vertex local blade (aLocal.xyz, aTip), per-instance world tuft (aInstPos.xyz, aInstPrm = scale, yaw, kind:
// 0 meadow, 1 reed, 2 tall grass, trampled to meadow height within uFocus.z of uFocus.xy, the hero).
// Animated directly in VS by traveling wind waves + live WakeField movement map (uWakePos/uWakeVel).
import { GI_SCENE_GLSL } from "./aogi";
import { MOTION_FS_GLSL, MOTION_VS_GLSL } from "./motion";
import { PT_SHADOW_GLSL } from "./pt-shadow";

export const GRASS_BLADES = [
  [0.0, 0.58, 1.5, 5.4],
  [1.42, 0.52, 1.8, 6.4],
  [2.85, 0.56, 1.4, 4.8],
  [4.45, 0.50, 1.7, 5.9],
] as const;

/** Crossed blades, packed as local XYZ and tip weight for each vertex. */
export function grassTemplate(): Float32Array {
  const data = new Float32Array(GRASS_BLADES.length * 12);
  for (let b = 0; b < GRASS_BLADES.length; b++) {
    const [angle, halfWidth, splay, height] = GRASS_BLADES[b];
    const c = Math.cos(angle), s = Math.sin(angle);
    const x = c * 0.55, y = s * 0.55;
    const dx = -s * halfWidth, dy = c * halfWidth;
    data.set([x - dx, y - dy, -0.2, 0, x + dx, y + dy, -0.2, 0, x + c * splay, y + s * splay, height, 1], b * 12);
  }
  return data;
}

export const GRASS_VS = `#version 300 es
in vec3 aLocal;
in float aTip;
in vec3 aInstPos;
in vec3 aInstPrm;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
// Temporal AA sub-pixel offset in NDC (0 when off).
uniform vec2 uTaaJitter;
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform float uWind;
uniform vec4 uWakePos[16];
uniform vec2 uWakeVel[16];
uniform int uWakeCount;
uniform vec3 uFocus;
uniform vec4 uGrassLod;
out vec3 vWorldPos;
out vec3 vNrm;
out vec3 vBase;
${MOTION_VS_GLSL}
void main() {
  float edgeFade = 1.0 - smoothstep(uGrassLod.z, uGrassLod.w, distance(aInstPos.xy, uGrassLod.xy));
  if (edgeFade <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float sc = aInstPrm.x * edgeFade;
  float yaw = aInstPrm.y;
  float kind = aInstPrm.z;
  float c = cos(yaw), s = sin(yaw);
  bool reed = kind > 0.5 && kind < 1.5;
  bool tall = kind > 1.5;
  // Reeds grow taller and slimmer; tall grass stands about 2.6x a meadow tuft,
  // pressed back down near the hero so they stay in view.
  float tallZ = 1.0;
  if (tall) {
    vec2 fd = aInstPos.xy - uFocus.xy;
    float near = uFocus.z > 0.0 ? smoothstep(uFocus.z, uFocus.z * 0.35, length(fd)) : 0.0;
    tallZ = mix(2.6, 0.9, near);
  }
  vec3 loc = aLocal * (reed ? vec3(0.72, 0.72, 1.45) : tall ? vec3(1.6, 1.6, tallZ) : vec3(1.0)) * sc;
  vec3 wp = aInstPos + vec3(loc.x * c - loc.y * s, loc.x * s + loc.y * c, loc.z);

  float bend = aTip * aTip * edgeFade;
  if (bend > 0.001) {
    // Traveling wind gust wave across the meadow.
    float gust = 0.65 + 0.35 * sin(uTime * 1.9 + aInstPos.x * 0.045 + aInstPos.y * 0.032);
    float flt = sin(uTime * 3.4 + aInstPos.x * 0.11 - aInstPos.y * 0.09) * 0.35;
    vec2 sway = vec2(uWind * (gust + flt), uWind * 0.42 * (gust - flt * 0.5));
    float dz = 0.0;
    // Live movement-map interaction: radial parting + directional push + underfoot flatten.
    for (int w = 0; w < 16; w++) {
      if (w >= uWakeCount) break;
      vec4 wk = uWakePos[w];
      vec2 d = aInstPos.xy - wk.xy;
      float r = wk.z;
      float d2 = dot(d, d);
      if (d2 >= r * r) continue;
      float dist = sqrt(d2);
      float u = 1.0 - dist / max(r, 1.0);
      float f = u * u * wk.w;
      vec2 dir = dist > 0.1 ? d / dist : vec2(1.0, 0.0);
      sway += (dir * 6.8 + uWakeVel[w] * 1.6) * f;
      if (dist < 11.0) dz -= (1.0 - dist / 11.0) * 4.2 * wk.w;
    }
    sway = clamp(sway, vec2(-9.5), vec2(9.5));
    wp.x += sway.x * bend;
    wp.y += sway.y * bend;
    wp.z = max(aInstPos.z + 0.25, wp.z + clamp(dz, -5.0, 0.0) * bend);
  }

  // Soft upward-biased grass normal (tilts gently with blade lean for crisp highlights & AO).
  vec3 n = normalize(vec3((wp.x - aInstPos.x) * 0.14, (wp.y - aInstPos.y) * 0.14, 1.0));
  if (dot(n, uEye - wp) < 0.0) n = -n;
  vWorldPos = wp;
  vNrm = n;
  // Subtle seeded colour variety per tuft + darker root to bright sunlit tip.
  float tint = 0.88 + 0.24 * fract(sin(dot(aInstPos.xy, vec2(12.9898, 78.233))) * 43758.5453);
  vec3 rootCol = reed ? vec3(62.0, 82.0, 40.0) : tall ? vec3(58.0, 80.0, 38.0) : vec3(68.0, 92.0, 44.0);
  vec3 tipCol  = reed ? vec3(138.0, 146.0, 74.0) : tall ? vec3(156.0, 164.0, 82.0) : vec3(134.0, 168.0, 78.0);
  vBase = mix(rootCol, tipCol, aTip) * tint;

  vec3 d = wp - uEye;
  float z = dot(d, uFwd);
  float cx = dot(d, uRight) * uFocal / uHw;
  float cy = dot(d, uUp) * uFocal / uHh;
  float cz = ((uFar + uNear) * z - 2.0 * uFar * uNear) / (uFar - uNear);
  gl_Position = vec4(cx, cy, cz, z);
  gl_Position.xy += uTaaJitter * z;
  // Blades move with the camera; their sway between frames is left out.
  writeMotion(wp, vec3(0.0), uEye, uRight, uUp, uFwd, uFocal, uHw, uHh);
}
`;

export const GRASS_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNrm;
in vec3 vBase;
uniform vec3 uEye;
uniform vec3 uFwd;
uniform vec3 uAmbient;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform float uHasFill;
uniform vec3 uFillDir;
uniform vec3 uFillCol;
uniform vec3 uPtPos[16];
uniform vec3 uPtCol[16];
uniform vec3 uPtPrm[16];
uniform int uPtCount;
uniform float uFogStart;
uniform float uFogEnd;
uniform vec3 uFogCol;
uniform float uMaxCh;
uniform sampler2D uGrade;
uniform float uHasGrade;
uniform float uGradeMax;
uniform float uGradeSat;
uniform float uDebugView;
${GI_SCENE_GLSL}uniform float uHasShadow;
uniform mat4 uLightVP;
uniform highp sampler2DShadow uShadowMap;
${PT_SHADOW_GLSL}layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oGlow;
layout(location = 2) out vec4 oNorm;
${MOTION_FS_GLSL}

float unpackDepth(vec2 rg) {
  return rg.r + rg.g * (1.0 / 255.0);
}

float sampleShadow(vec3 wp, vec3 n) {
  if (uHasShadow < 0.5) return 1.0;
  float ndl = clamp(dot(n, normalize(uSunDir)), 0.0, 1.0);
  float normalOff = mix(1.0, 0.08, ndl);
  vec4 lp = uLightVP * vec4(wp + n * normalOff, 1.0);
  vec3 p = lp.xyz * 0.5 + 0.5;
  if (p.x <= 0.01 || p.x >= 0.99 || p.y <= 0.01 || p.y >= 0.99 || p.z <= 0.0 || p.z >= 1.0) return 1.0;
  float slope = sqrt(max(0.0, 1.0 - ndl * ndl)) / max(ndl, 0.15);
  float bias = 0.00035 + 0.0006 * clamp(slope, 0.0, 3.0);
  float vis = texture(uShadowMap, vec3(p.xy, p.z - bias));
  float edge = smoothstep(0.01, 0.10, min(min(p.x, 1.0 - p.x), min(p.y, 1.0 - p.y)));
  return mix(1.0, vis, edge);
}

float samplePtShadow(int slot, vec3 wp, vec3 n) {
  vec3 toLight = uPtShadowPos[slot] - wp;
  float rawDist = length(toLight);
  float range = uPtShadowPrm[slot].x;
  if (rawDist < 21.0 || rawDist >= range) return 1.0;
  float ndl = clamp(dot(n, toLight / rawDist), 0.0, 1.0);
  float normalOff = mix(0.9, 0.10, ndl);
  vec3 v = (wp + n * normalOff) - uPtShadowPos[slot];
  float dist = length(v);
  if (dist < 21.0 || dist >= range) return 1.0;
  vec2 uv;
  if (!ptShadowUv(slot, v, uv)) return 1.0;
  float cur = dist / range;
  float slope = sqrt(max(0.0, 1.0 - ndl * ndl)) / max(ndl, 0.2);
  float bias = 0.003 + 0.0045 * clamp(slope, 0.0, 2.5);
  float d = unpackDepth(texture(uPtShadowMap, uv).rg);
  float vis = (cur - bias <= d) ? 1.0 : 0.0;
  float innerFade = smoothstep(21.0, 26.0, dist);
  return mix(1.0, vis, innerFade * (1.0 - smoothstep(0.84, 1.0, cur)));
}

void main() {
  oMotion = motionValue();
  vec3 n = normalize(vNrm);
  float sd = dot(n, uSunDir);
  float shadowVis = sd > 0.0 ? sampleShadow(vWorldPos, n) : 1.0;
  float sunVis = mix(0.42, 1.0, shadowVis);
  float sunF = max(sd, 0.0) * sunVis;
  float dbgPtRaw = 1.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= uPtCount) break;
    vec3 l = uPtPos[i] - vWorldPos;
    float d2 = dot(l, l);
    if (d2 >= uPtPrm[i].z) continue;
    float d = sqrt(d2);
    // Rounding can take the rim below 0, and one invalid pixel blurs into a black square.
    float u = max(1.0 - d * uPtPrm[i].y, 0.0);
    float atten = uPtPrm[i].x * u * sqrt(u);
    if (atten <= 0.001) continue;
    float pd = d > 0.000001 ? max(dot(l, n) / d, 0.0) : 1.0;
    float ptVis = 1.0;
    for (int s = 0; s < 3; s++) {
      if (s >= uPtShadowCount) break;
      if (uPtShadowIdx[s] != i) continue;
      float ptRaw = samplePtShadow(s, vWorldPos, n);
      ptVis = mix(1.0, mix(0.22, 1.0, ptRaw), uPtShadowPrm[s].y);
      dbgPtRaw = min(dbgPtRaw, ptRaw);
    }
    acc += uPtCol[i] * (atten * (0.45 + 0.55 * pd) * ptVis);
  }
  float h = n.z * 0.5 + 0.5;
  vec3 amb = mix(uGround, uAmbient, h);
  if (uIndirect > 0.5) {
    vec4 g = giAmbient(vWorldPos);
    if (g.a > 0.5) amb = g.rgb;
  }
  vec3 fill = uHasFill > 0.5 ? uFillCol * max(dot(n, uFillDir), 0.0) : vec3(0.0);
  vec3 light = amb + uSunCol * sunF + fill + acc;

  // Debug view 12 (albedo): the raw base colour, unlit and ungraded.
  if (uDebugView > 11.5) {
    oCol = vec4(clamp(vBase * (1.0 / 255.0), 0.0, 1.0), 1.0);
    oGlow = vec4(0.0);
    oNorm = vec4(n * 0.5 + 0.5, 0.12);
    return;
  }
  if (uDebugView > 8.5) {
    oCol = vec4(vec3(shadowVis * dbgPtRaw), 1.0);
    oGlow = vec4(0.0);
    oNorm = vec4(n * 0.5 + 0.5, 0.12);
    return;
  }

  vec3 rawLit = vBase * light;
  vec3 lit = min(rawLit, vec3(uMaxCh));
  float pixZ = dot(vWorldPos - uEye, uFwd);
  float fog = clamp((pixZ - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 0.85);
  vec3 fogged = lit + (uFogCol - lit) * fog;
  oGlow = vec4(0.0);
  oNorm = vec4(n * 0.5 + 0.5, 0.12);

  vec3 c = clamp(floor(fogged + 0.5), 0.0, uGradeMax);
  if (uHasGrade > 0.5) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = clamp(floor(l + (c - l) * uGradeSat), 0.0, uGradeMax);
    vec3 g = vec3(
      texelFetch(uGrade, ivec2(int(c.r), 0), 0).r,
      texelFetch(uGrade, ivec2(int(c.g), 0), 0).g,
      texelFetch(uGrade, ivec2(int(c.b), 0), 0).b);
    oCol = vec4(g, 1.0);
  } else {
    oCol = vec4(c * (1.0 / 255.0), 1.0);
  }
}
`;
