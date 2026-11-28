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
 */

import type {
  GLBuffer,
  GLenum,
  GLFramebuffer,
  GLProgram,
  GLRenderbuffer,
  GLTexture,
  GLUniformLocation,
  SpikeGL,
} from "./gl-types";

export interface CamUniforms {
  eye: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  fwd: [number, number, number];
  focal: number; hw: number; hh: number; near: number; far: number;
}

/** Rig uniforms without fog (fog is per-frame global state). */
export interface RigUniforms {
  ambient: [number, number, number];
  ground: [number, number, number];
  sunDir: [number, number, number];
  sunCol: [number, number, number];
  hasFill: number;
  fillDir: [number, number, number];
  fillCol: [number, number, number];
  /** Up to 16: pos, colour, (intensity, 1/range, range²). */
  pts: Array<{ pos: [number, number, number]; col: [number, number, number]; prm: [number, number, number] }>;
}

/** Post-processing uniforms for the unified WebGL2 composite pass. */
export interface PortPostUniforms {
  bloom: number;
  vignette: number;
  grain: number;
  seed: number;
}

/** readPixels flipped to top-left RGBA (CPU buf32 layout) for compare.ts. */
export function readSoupPixels(gl: SpikeGL, w: number, h: number): Uint8Array {
  const raw = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  return out;
}

// ---------------------------------------------------------------------------
// Parity shaders (exact CPU rasterizer math for `gpu-port` diff oracle)
// ---------------------------------------------------------------------------

export const PORT_VS = `#version 300 es
in vec3 aPos;
in vec3 aCtr;
in vec3 aNrm;
in vec3 aCol;
in vec3 aPreA;
in vec3 aPreB;
in vec4 aMist;
in vec4 aFlags;
in vec4 aEmit;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform float uNear;
uniform float uFar;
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
flat out vec3 vLit;
flat out float vStipple;
void main() {
  vec3 light;
  vec3 spec = vec3(0.0);
  float sunF = 0.0;
  if (aFlags.x > 0.5) {
    vec3 n = aNrm;
    if (dot(n, uEye - aCtr) < 0.0) n = -n;
    if (aFlags.y > 0.5) {
      light = aPreA;
      spec = aPreB;
    } else {
      float sd = dot(n, uSunDir);
      sunF = max(sd, 0.0) * aEmit.y;
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 16; i++) {
        if (i >= uPtCount || float(i) >= aFlags.z) break;
        vec3 l = uPtPos[i] - aCtr;
        float d2 = dot(l, l);
        if (d2 >= uPtPrm[i].z) continue;
        float d = sqrt(d2);
        float u = 1.0 - d * uPtPrm[i].y;
        float atten = uPtPrm[i].x * u * sqrt(u);
        if (atten <= 0.001) continue;
        float pd = d > 0.000001 ? max(dot(l, n) / d, 0.0) : 1.0;
        acc += uPtCol[i] * (atten * (0.45 + 0.55 * pd));
      }
      float h = n.z * 0.5 + 0.5;
      vec3 amb = mix(uGround, uAmbient, h);
      vec3 fill = vec3(0.0);
      if (uHasFill > 0.5) {
        float fd = dot(n, uFillDir);
        if (fd > 0.0) fill = uFillCol * fd;
      }
      light = amb + uSunCol * sunF + fill + acc;
      if (aEmit.z > 0.0 && aEmit.w > 0.0 && sunF > 0.0) {
        vec3 v = uEye - aCtr;
        vec3 hv = uSunDir + v / length(v);
        float d = dot(n, hv) / length(hv);
        if (d > 0.0) spec = uSunCol * (pow(d, aEmit.w) * aEmit.z);
      }
    }
  } else {
    light = vec3(1.0);
  }
  vec3 lit = min(floor(aCol * light + aCol * aEmit.x + spec * 255.0 + 0.5), vec3(uMaxCh));
  vec3 misted = lit + (aMist.yzw - lit) * aMist.x;
  float avgZ = dot(aCtr - uEye, uFwd);
  float fog = clamp((avgZ - uFogStart) / (uFogEnd - uFogStart), 0.0, 0.85);
  vLit = floor(misted + (uFogCol - misted) * fog + 0.5);
  vStipple = aFlags.w;
  vec3 d = aPos - uEye;
  float z = dot(d, uFwd);
  float cx = dot(d, uRight) * uFocal / uHw;
  float cy = dot(d, uUp) * uFocal / uHh;
  float t = (1.0 / z - 1.0 / uFar) / (1.0 / uNear - 1.0 / uFar);
  gl_Position = vec4(cx, cy, (1.0 - 2.0 * t) * z, z);
}
`;

export const PORT_FS = `#version 300 es
precision highp float;
flat in vec3 vLit;
flat in float vStipple;
uniform float uGradeR[512];
uniform float uGradeG[512];
uniform float uGradeB[512];
uniform float uHasGrade;
uniform float uGradeMax;
uniform float uGradeSat;
uniform float uStippleFlip;
out vec4 oCol;
void main() {
  if (vStipple > 0.5) {
    ivec2 px = ivec2(gl_FragCoord.xy);
    if (((px.x + px.y + int(uStippleFlip)) & 1) != 0) discard;
  }
  vec3 c = clamp(floor(vLit + 0.5), 0.0, uGradeMax);
  if (uHasGrade > 0.5) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = clamp(floor(l + (c - l) * uGradeSat), 0.0, uGradeMax);
    vec3 g = vec3(uGradeR[int(c.r)], uGradeG[int(c.g)], uGradeB[int(c.b)]);
    oCol = vec4(g * (1.0 / 255.0), 1.0);
  } else {
    oCol = vec4(c * (1.0 / 255.0), 1.0);
  }
}
`;

const FULLSCREEN_VS = `#version 300 es
void main() {
  float x = float((gl_VertexID << 1) & 2);
  float y = float(gl_VertexID & 2);
  gl_Position = vec4(x * 2.0 - 1.0, y * 2.0 - 1.0, 1.0, 1.0);
}
`;

const SKY_FS = `#version 300 es
precision highp float;
uniform vec3 uTop;
uniform vec3 uHor;
uniform float uHorY;
uniform float uH;
uniform float uDither;
uniform float uGradeR[512];
uniform float uGradeG[512];
uniform float uGradeB[512];
uniform float uHasGrade;
uniform float uGradeMax;
uniform float uGradeSat;
out vec4 oCol;
void main() {
  float yTop = floor(uH - gl_FragCoord.y);
  float t = clamp(yTop / uHorY, 0.0, 1.0);
  vec3 col = floor(mix(uTop, uHor, t) + 0.5);
  if (uDither > 0.0 && yTop < uHorY) {
    int xx = int(gl_FragCoord.x);
    int yy = int(yTop);
    int bi = (yy & 3) * 4 + (xx & 3);
    float b = bi == 0 ? -8.0 : bi == 1 ? 0.0 : bi == 2 ? -6.0 : bi == 3 ? 2.0 :
      bi == 4 ? 4.0 : bi == 5 ? -4.0 : bi == 6 ? 6.0 : bi == 7 ? -2.0 :
      bi == 8 ? -5.0 : bi == 9 ? 3.0 : bi == 10 ? -7.0 : bi == 11 ? 1.0 :
      bi == 12 ? 7.0 : bi == 13 ? -1.0 : bi == 14 ? 5.0 : -3.0;
    col += vec3(b * uDither * 0.5);
  }
  vec3 c = clamp(floor(col + 0.5), 0.0, 255.0);
  if (uHasGrade > 0.5) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = clamp(floor(l + (c - l) * uGradeSat), 0.0, uGradeMax);
    vec3 g = vec3(uGradeR[int(c.r)], uGradeG[int(c.g)], uGradeB[int(c.b)]);
    oCol = vec4(g * (1.0 / 255.0), 1.0);
  } else {
    oCol = vec4(c * (1.0 / 255.0), 1.0);
  }
}
`;

// ---------------------------------------------------------------------------
// Enhanced GPU shaders (Phase 1 + 2 + 3 + 4)
// ---------------------------------------------------------------------------

const ENH_PORT_VS = `#version 300 es
in vec3 aPos;
in vec3 aCtr;
in vec3 aNrm;
in vec3 aCol;
in vec3 aPreA;
in vec3 aPreB;
in vec4 aMist;
in vec4 aFlags;
in vec4 aEmit;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform float uNear;
uniform float uFar;
out vec3 vWorldPos;
flat out vec3 vNrm;
flat out vec3 vBase;
flat out vec4 vMist;
flat out vec4 vFlags;
flat out vec4 vEmit;
void main() {
  vec3 n = aNrm;
  if (dot(n, uEye - aCtr) < 0.0) n = -n;
  vWorldPos = aPos;
  vNrm = n;
  vBase = aCol;
  vMist = aMist;
  vFlags = aFlags;
  vEmit = aEmit;
  vec3 d = aPos - uEye;
  float z = dot(d, uFwd);
  float cx = dot(d, uRight) * uFocal / uHw;
  float cy = dot(d, uUp) * uFocal / uHh;
  float t = (1.0 / z - 1.0 / uFar) / (1.0 / uNear - 1.0 / uFar);
  gl_Position = vec4(cx, cy, (1.0 - 2.0 * t) * z, z);
}
`;

const ENH_PORT_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;
flat in vec3 vNrm;
flat in vec3 vBase;
flat in vec4 vMist;
flat in vec4 vFlags;
flat in vec4 vEmit;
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
uniform float uFar;
uniform vec3 uFogCol;
uniform float uMaxCh;
uniform float uGradeR[512];
uniform float uGradeG[512];
uniform float uGradeB[512];
uniform float uHasGrade;
uniform float uGradeMax;
uniform float uGradeSat;
uniform float uStippleFlip;
uniform float uTime;
uniform float uHasShadow;
uniform mat4 uLightVP;
uniform sampler2D uShadowMap;
uniform float uHasPtShadow;
uniform float uPtShadowRange;
uniform sampler2D uPtShadowMap;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oGlow;

float unpackDepth(vec2 rg) {
  return rg.r + rg.g * (1.0 / 255.0);
}

float samplePtShadow(vec3 wp, vec3 n) {
  if (uHasPtShadow < 0.5) return 1.0;
  vec3 v = (wp + n * 1.1) - uPtPos[0];
  float dist = length(v);
  if (dist < 11.5 || dist >= uPtShadowRange) return 1.0;
  float ax = abs(v.x), ay = abs(v.y);
  vec2 tile;
  float uCoord, vCoord;
  if (ax >= ay) {
    if (v.x >= 0.0) {
      tile = vec2(0.0, 0.0);
      uCoord = v.y / ax;
      vCoord = v.z / ax;
    } else {
      tile = vec2(0.5, 0.0);
      uCoord = -v.y / ax;
      vCoord = v.z / ax;
    }
  } else {
    if (v.y >= 0.0) {
      tile = vec2(0.0, 0.5);
      uCoord = -v.x / ay;
      vCoord = v.z / ay;
    } else {
      tile = vec2(0.5, 0.5);
      uCoord = v.x / ay;
      vCoord = v.z / ay;
    }
  }
  if (abs(vCoord) >= 0.98) return 1.0;
  vec2 localUv = clamp(vec2(uCoord, vCoord) * 0.5 + 0.5, 0.015, 0.985);
  vec2 baseUv = tile + localUv * 0.5;
  float cur = dist / uPtShadowRange;
  float bias = 0.014;
  float t = 1.0 / 512.0;
  float vis = 0.0;
  vis += (cur - bias <= unpackDepth(texture(uPtShadowMap, baseUv + vec2(-t, -t)).rg)) ? 1.0 : 0.0;
  vis += (cur - bias <= unpackDepth(texture(uPtShadowMap, baseUv + vec2( t, -t)).rg)) ? 1.0 : 0.0;
  vis += (cur - bias <= unpackDepth(texture(uPtShadowMap, baseUv + vec2(-t,  t)).rg)) ? 1.0 : 0.0;
  vis += (cur - bias <= unpackDepth(texture(uPtShadowMap, baseUv + vec2( t,  t)).rg)) ? 1.0 : 0.0;
  return vis * 0.25;
}

float sampleShadow(vec3 wp, vec3 n) {
  if (uHasShadow < 0.5) return 1.0;
  vec4 lp = uLightVP * vec4(wp + n * 1.15, 1.0);
  vec3 p = lp.xyz * 0.5 + 0.5;
  if (p.x <= 0.01 || p.x >= 0.99 || p.y <= 0.01 || p.y >= 0.99 || p.z <= 0.0 || p.z >= 1.0) return 1.0;
  float bias = 0.0045;
  float texel = 1.0 / 512.0;
  float vis = 0.0;
  vis += (p.z - bias <= unpackDepth(texture(uShadowMap, p.xy + vec2(-texel, -texel)).rg)) ? 1.0 : 0.0;
  vis += (p.z - bias <= unpackDepth(texture(uShadowMap, p.xy + vec2( texel, -texel)).rg)) ? 1.0 : 0.0;
  vis += (p.z - bias <= unpackDepth(texture(uShadowMap, p.xy + vec2(-texel,  texel)).rg)) ? 1.0 : 0.0;
  vis += (p.z - bias <= unpackDepth(texture(uShadowMap, p.xy + vec2( texel,  texel)).rg)) ? 1.0 : 0.0;
  vis *= 0.25;
  float edge = smoothstep(0.01, 0.10, min(min(p.x, 1.0 - p.x), min(p.y, 1.0 - p.y)));
  return mix(1.0, vis, edge);
}

void main() {
  if (vFlags.w > 0.5) {
    ivec2 px = ivec2(gl_FragCoord.xy);
    if (((px.x + px.y + int(uStippleFlip)) & 1) != 0) discard;
  }

  vec3 n = vNrm;
  vec3 vDir = normalize(uEye - vWorldPos);
  bool isWater = vFlags.x > 0.5 && vEmit.z >= 0.3 && vEmit.w >= 12.0 && abs(n.z) > 0.88;
  if (isWater) {
    // Phase 4: animated per-pixel water ripple normal perturbation.
    float w1 = sin(vWorldPos.x * 0.28 + uTime * 2.1 + vWorldPos.y * 0.14);
    float w2 = cos(vWorldPos.y * 0.34 - uTime * 1.7 + vWorldPos.x * 0.11);
    n = normalize(vec3(n.x + w1 * 0.09, n.y + w2 * 0.09, n.z));
  }

  vec3 light;
  vec3 spec = vec3(0.0);
  if (vFlags.x > 0.5) {
    float sd = dot(n, uSunDir);
    float shadowVis = sd > 0.0 ? sampleShadow(vWorldPos, n) : 1.0;
    float sunVis = mix(0.42, 1.0, shadowVis);
    float sunF = max(sd, 0.0) * vEmit.y * sunVis;
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 16; i++) {
      if (i >= uPtCount) break;
      vec3 l = uPtPos[i] - vWorldPos;
      float d2 = dot(l, l);
      if (d2 >= uPtPrm[i].z) continue;
      float d = sqrt(d2);
      float u = 1.0 - d * uPtPrm[i].y;
      float atten = uPtPrm[i].x * u * sqrt(u);
      if (atten <= 0.001) continue;
      float pd = d > 0.000001 ? max(dot(l, n) / d, 0.0) : 1.0;
      float ptVis = i == 0 ? mix(0.22, 1.0, samplePtShadow(vWorldPos, n)) : 1.0;
      acc += uPtCol[i] * (atten * (0.45 + 0.55 * pd) * ptVis);
    }
    float h = n.z * 0.5 + 0.5;
    vec3 amb = mix(uGround, uAmbient, h);
    vec3 fill = vec3(0.0);
    if (uHasFill > 0.5) {
      float fd = dot(n, uFillDir);
      if (fd > 0.0) fill = uFillCol * fd;
    }
    // Phase 1: subtle Fresnel rim light on non-flat upright surfaces so characters/props pop at night.
    float rimK = (1.0 - abs(n.z)) * pow(1.0 - max(dot(n, vDir), 0.0), 3.0) * 0.14;
    vec3 rim = (uAmbient + uSunCol * 0.45) * rimK;
    light = amb + uSunCol * sunF + fill + acc + rim;
    if (vEmit.z > 0.0 && vEmit.w > 0.0 && sunF > 0.0) {
      vec3 hv = normalize(uSunDir + vDir);
      float d = dot(n, hv);
      if (d > 0.0) spec = uSunCol * (pow(d, vEmit.w) * vEmit.z * sunVis);
    }
  } else {
    light = vec3(1.0);
  }

  vec3 rawLit = vBase * light + vBase * vEmit.x + spec * 255.0;
  if (isWater) {
    float fres = pow(1.0 - max(dot(n, vDir), 0.0), 3.0);
    float shimmer = 0.5 + 0.5 * sin(vWorldPos.x * 0.42 + uTime * 2.8 - vWorldPos.y * 0.25);
    rawLit = mix(rawLit, uFogCol * (1.06 + shimmer * 0.08), fres * 0.34);
  }
  vec3 lit = min(rawLit, vec3(uMaxCh));
  vec3 misted = lit + (vMist.yzw - lit) * vMist.x;
  float pixZ = dot(vWorldPos - uEye, uFwd);
  float fog = clamp((pixZ - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 0.85);
  vec3 fogged = misted + (uFogCol - misted) * fog;

  // Phase 2 + A1: HDR bright/emissive extract in RGB + linear depth in A (for SSAO).
  vec3 over = max(rawLit - vec3(232.0), vec3(0.0)) * (1.0 / 255.0);
  vec3 emGlow = vBase * (vEmit.x * (1.0 / 255.0));
  vec3 glowCol = clamp((over * 0.9 + emGlow * 1.15 + spec * 1.1) * (1.0 - fog), 0.0, 1.0);
  float linDepth = clamp(pixZ / max(1.0, uFar), 0.0, 1.0);
  oGlow = vec4(glowCol, linDepth);

  vec3 c = clamp(floor(fogged + 0.5), 0.0, uGradeMax);
  if (uHasGrade > 0.5) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = clamp(floor(l + (c - l) * uGradeSat), 0.0, uGradeMax);
    vec3 g = vec3(uGradeR[int(c.r)], uGradeG[int(c.g)], uGradeB[int(c.b)]);
    oCol = vec4(g * (1.0 / 255.0), 1.0);
  } else {
    oCol = vec4(c * (1.0 / 255.0), 1.0);
  }
}
`;

const ENH_SKY_FS = `#version 300 es
precision highp float;
uniform vec3 uTop;
uniform vec3 uHor;
uniform float uHorY;
uniform float uH;
uniform float uW;
uniform float uDither;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uGradeR[512];
uniform float uGradeG[512];
uniform float uGradeB[512];
uniform float uHasGrade;
uniform float uGradeMax;
uniform float uGradeSat;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oGlow;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  float yTop = floor(uH - gl_FragCoord.y);
  float t = clamp(yTop / uHorY, 0.0, 1.0);
  vec3 col = mix(uTop, uHor, t);
  if (uDither > 0.0 && yTop < uHorY) {
    int xx = int(gl_FragCoord.x);
    int yy = int(yTop);
    int bi = (yy & 3) * 4 + (xx & 3);
    float b = bi == 0 ? -8.0 : bi == 1 ? 0.0 : bi == 2 ? -6.0 : bi == 3 ? 2.0 :
      bi == 4 ? 4.0 : bi == 5 ? -4.0 : bi == 6 ? 6.0 : bi == 7 ? -2.0 :
      bi == 8 ? -5.0 : bi == 9 ? 3.0 : bi == 10 ? -7.0 : bi == 11 ? 1.0 :
      bi == 12 ? 7.0 : bi == 13 ? -1.0 : bi == 14 ? 5.0 : -3.0;
    col += vec3(b * uDither * 0.4);
  }

  // Phase 4: subtle night stars in upper dark sky + atmospheric sun halo.
  float topLuma = dot(uTop, vec3(0.299, 0.587, 0.114));
  vec3 glow = vec3(0.0);
  if (topLuma < 58.0 && yTop < uHorY * 0.85) {
    vec2 cell = floor(gl_FragCoord.xy * 0.5);
    float r = hash21(cell);
    if (r > 0.9945) {
      float tw = 0.55 + 0.45 * sin(uTime * 2.4 + r * 628.0);
      float fade = (1.0 - yTop / (uHorY * 0.85)) * clamp((58.0 - topLuma) / 38.0, 0.0, 1.0);
      col += vec3(195.0, 215.0, 255.0) * (tw * fade * 0.65);
    }
  }
  float sunLuma = dot(uSunCol, vec3(0.299, 0.587, 0.114));
  if (sunLuma > 0.08 && uFocal > 1.0) {
    float nx = (gl_FragCoord.x - uW * 0.5) / uFocal;
    float ny = (gl_FragCoord.y - uH * 0.5) / uFocal;
    vec3 ray = normalize(uFwd + uRight * nx + uUp * ny);
    float sd = max(dot(ray, uSunDir), 0.0);
    float halo = pow(sd, 12.0) * 0.35 + pow(sd, 96.0) * 0.85;
    col += uSunCol * (halo * 90.0);
    glow += uSunCol * (pow(sd, 48.0) * 0.45);
  }

  vec3 c = clamp(floor(col + 0.5), 0.0, 255.0);
  if (uHasGrade > 0.5) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = clamp(floor(l + (c - l) * uGradeSat), 0.0, uGradeMax);
    vec3 g = vec3(uGradeR[int(c.r)], uGradeG[int(c.g)], uGradeB[int(c.b)]);
    oCol = vec4(g * (1.0 / 255.0), 1.0);
  } else {
    oCol = vec4(c * (1.0 / 255.0), 1.0);
  }
  oGlow = vec4(clamp(glow, 0.0, 1.0), 1.0);
}
`;

// Phase 3: orthographic sun shadow map (16-bit RG packed depth)
const SHADOW_VS = `#version 300 es
in vec3 aPos;
uniform mat4 uLightVP;
out float vDepth;
void main() {
  vec4 p = uLightVP * vec4(aPos, 1.0);
  gl_Position = p;
  vDepth = p.z * 0.5 + 0.5;
}
`;

const SHADOW_FS = `#version 300 es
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
const PT_SHADOW_VS = `#version 300 es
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

const PT_SHADOW_FS = `#version 300 es
precision highp float;
in vec3 vRel;
uniform float uPtFar;
out vec4 oCol;
void main() {
  float d = clamp(length(vRel) / uPtFar, 0.0, 1.0);
  float hi = floor(d * 255.0) * (1.0 / 255.0);
  float lo = fract(d * 255.0);
  oCol = vec4(hi, lo, 0.0, 1.0);
}
`;

// Phase 2: separable 9-tap Gaussian blur
const BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDstSize;
uniform vec2 uStep;
out vec4 oCol;
void main() {
  vec2 p = gl_FragCoord.xy / uDstSize;
  vec2 d = uStep / vec2(textureSize(uTex, 0));
  vec3 acc = texture(uTex, p).rgb * 0.227027;
  acc += (texture(uTex, p + d * 1.384615).rgb + texture(uTex, p - d * 1.384615).rgb) * 0.316216;
  acc += (texture(uTex, p + d * 3.230769).rgb + texture(uTex, p - d * 3.230769).rgb) * 0.070270;
  oCol = vec4(acc, 1.0);
}
`;

// Phase 2 + A1/A3: unified composite (crisp scene + depth SSAO + blurred HDR bloom + god-rays + vignette + grain)
const COMP_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uDepthGlow;
uniform float uPostBloom;
uniform float uPostVig;
uniform float uPostGrain;
uniform float uPostSeed;
uniform float uHasGodRays;
uniform vec2 uSunUv;
out vec4 oCol;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 sz = vec2(textureSize(uScene, 0));
  vec2 uv = gl_FragCoord.xy / sz;
  vec4 sc = texture(uScene, uv);
  vec3 rgb = sc.rgb;

  // A1: lightweight 8-tap depth-only crease SSAO from linear depth packed in uDepthGlow.a
  float d0 = texture(uDepthGlow, uv).a;
  if (sc.a > 0.5 && d0 > 0.005 && d0 < 0.96) {
    vec2 rad = vec2(2.2) / sz;
    float occ = 0.0;
    float s0 = d0 - texture(uDepthGlow, uv + vec2( rad.x,  0.0)).a;
    float s1 = d0 - texture(uDepthGlow, uv + vec2(-rad.x,  0.0)).a;
    float s2 = d0 - texture(uDepthGlow, uv + vec2( 0.0,  rad.y)).a;
    float s3 = d0 - texture(uDepthGlow, uv + vec2( 0.0, -rad.y)).a;
    float s4 = d0 - texture(uDepthGlow, uv + vec2( rad.x,  rad.y) * 0.7).a;
    float s5 = d0 - texture(uDepthGlow, uv + vec2(-rad.x,  rad.y) * 0.7).a;
    float s6 = d0 - texture(uDepthGlow, uv + vec2( rad.x, -rad.y) * 0.7).a;
    float s7 = d0 - texture(uDepthGlow, uv + vec2(-rad.x, -rad.y) * 0.7).a;
    occ += smoothstep(0.003, 0.018, s0) * (1.0 - smoothstep(0.025, 0.06, s0));
    occ += smoothstep(0.003, 0.018, s1) * (1.0 - smoothstep(0.025, 0.06, s1));
    occ += smoothstep(0.003, 0.018, s2) * (1.0 - smoothstep(0.025, 0.06, s2));
    occ += smoothstep(0.003, 0.018, s3) * (1.0 - smoothstep(0.025, 0.06, s3));
    occ += smoothstep(0.003, 0.018, s4) * (1.0 - smoothstep(0.025, 0.06, s4));
    occ += smoothstep(0.003, 0.018, s5) * (1.0 - smoothstep(0.025, 0.06, s5));
    occ += smoothstep(0.003, 0.018, s6) * (1.0 - smoothstep(0.025, 0.06, s6));
    occ += smoothstep(0.003, 0.018, s7) * (1.0 - smoothstep(0.025, 0.06, s7));
    rgb *= 1.0 - (occ * 0.125) * 0.34;
  }

  vec3 bl = texture(uBloom, uv).rgb * uPostBloom * 1.15;

  // A3: subtle 6-tap screen-space volumetric god-rays toward projected sun UV
  if (uHasGodRays > 0.5 && uPostBloom > 0.05) {
    vec2 stepUv = (uSunUv - uv) * 0.11;
    vec2 p = uv;
    vec3 rays = vec3(0.0);
    float decay = 0.72;
    for (int i = 0; i < 6; i++) {
      p += stepUv;
      rays += texture(uBloom, clamp(p, 0.0, 1.0)).rgb * decay;
      decay *= 0.74;
    }
    bl += rays * (uPostBloom * 0.14);
  }

  rgb += bl;
  float alpha = max(sc.a, clamp(dot(bl, vec3(0.3, 0.59, 0.11)) * 2.0, 0.0, 1.0));

  if (uPostVig > 0.0 && alpha > 0.01) {
    vec2 q = uv * 2.0 - 1.0;
    float r2 = dot(q, q);
    float vig = clamp(1.0 - smoothstep(0.32, 1.65, r2) * min(0.65, uPostVig * 0.38), 0.25, 1.0);
    rgb *= vig;
  }
  if (uPostGrain > 0.0 && alpha > 0.01) {
    float n = hash12(gl_FragCoord.xy + vec2(uPostSeed * 17.3, uPostSeed * 31.7)) - 0.5;
    rgb += vec3(n * 0.045 * clamp(uPostGrain / 180.0, 0.3, 1.0));
  }
  oCol = vec4(clamp(rgb, 0.0, 1.0), alpha);
}
`;

// A4: 3D Z-buffered camera-facing billboards (fireflies, ground fog wisps)
const BILLBOARD_VS = `#version 300 es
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
}
`;

const BILLBOARD_FS = `#version 300 es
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
  oGlow = vec4(vCol.rgb * (vGlow * fall), 1.0);
}
`;

/** Attributes the port vertex shader consumes (flat except aPos). */
export interface PortAttribs {
  pos: Float32Array; ctr: Float32Array; nrm: Float32Array; base: Float32Array;
  preA: Float32Array; preB: Float32Array;
  mist: Float32Array; flags: Float32Array; emit: Float32Array;
}

/** Sky pass inputs (from the recorded clearSky call + grade state). */
export interface PortSkyUniforms {
  top: [number, number, number];
  hor: [number, number, number];
  horFrac: number;
  dither: number;
}

export interface PortBillboard {
  x: number; y: number; z: number;
  rx: number; ry: number;
  r: number; g: number; b: number; a: number;
  glow: number;
}

export interface PortRenderer {
  clear(alpha?: number): void;
  setSize(w: number, h: number): void;
  setCam(cam: CamUniforms): void;
  setRig(rig: RigUniforms | null): void;
  setFog(start: number, end: number, col: [number, number, number]): void;
  setGrade(lut: Uint8Array | null, sat: number): void;
  setTime?(sec: number): void;
  upload(key: string, rig: RigUniforms | null, group: { triCount: number } & PortAttribs, stream: boolean): void;
  /** Reset streaming group counts at frame start without releasing buffers. */
  resetStream(): void;
  drawStatic(): void;
  drawStream(): void;
  drawSky(sky: PortSkyUniforms): void;
  /** Draw Z-buffered 3D camera-facing billboards (fireflies, ground fog wisps) into the scene FBO. */
  drawBillboards?(items: readonly PortBillboard[]): void;
  /** Finalize enhanced FBO pipeline (blur bloom + SSAO + god-rays + vignette/grain to default framebuffer). */
  present?(post: PortPostUniforms | null): void;
}

const PORT_ATTRS = ["aPos", "aCtr", "aNrm", "aCol", "aPreA", "aPreB", "aMist", "aFlags", "aEmit"] as const;
const SHADOW_SIZE = 512;

/** Build column-major orthographic light VP matrix centered near the camera focus. */
function buildLightVP(cam: CamUniforms, sunDir: [number, number, number], out: Float32Array): void {
  // Light forward points FROM light toward scene (-sunDir).
  const fx = -sunDir[0], fy = -sunDir[1], fz = -sunDir[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  const zx = -fx / fl, zy = -fy / fl, zz = -fz / fl; // +Z points toward light (RH)
  const upX = Math.abs(zz) > 0.92 ? 0 : 0;
  const upY = Math.abs(zz) > 0.92 ? 1 : 0;
  const upZ = Math.abs(zz) > 0.92 ? 0 : 1;
  let rx = upY * zz - upZ * zy, ry = upZ * zx - upX * zz, rz = upX * zy - upY * zx;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;
  const ux = zy * rz - zz * ry, uy = zz * rx - zx * rz, uz = zx * ry - zy * rx;

  // Focus box in front of the camera so shadows cover visible terrain + props.
  const cx = cam.eye[0] + cam.fwd[0] * 125;
  const cy = cam.eye[1] + cam.fwd[1] * 125;
  const cz = cam.eye[2] + cam.fwd[2] * 125;
  const half = 170;
  const halfZ = 240;
  const invH = 1 / half;
  const invZ = 1 / halfZ;

  // Snap center to shadow texel grid to prevent shimmering while camera moves.
  const tx = -(rx * cx + ry * cy + rz * cz);
  const ty = -(ux * cx + uy * cy + uz * cz);
  const tz = -(zx * cx + zy * cy + zz * cz);

  // Column-major 4x4: clip = M * world
  out[0] = rx * invH;  out[1] = ux * invH;  out[2] = -zx * invZ; out[3] = 0;
  out[4] = ry * invH;  out[5] = uy * invH;  out[6] = -zy * invZ; out[7] = 0;
  out[8] = rz * invH;  out[9] = uz * invH;  out[10] = -zz * invZ; out[11] = 0;
  out[12] = tx * invH; out[13] = ty * invH; out[14] = -tz * invZ; out[15] = 1;
}

export function makePortRenderer(
  gl: SpikeGL,
  clearCol: [number, number, number],
  opts?: { enhanced?: boolean },
): PortRenderer {
  const wantEnhanced = Boolean(opts?.enhanced);
  const compileInto = (p: GLProgram, type: GLenum, src: string, label: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`${label}: ${gl.getShaderInfoLog(sh)}`);
    gl.attachShader(p, sh);
  };
  const link = (p: GLProgram, label: string) => {
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${label}: ${gl.getProgramInfoLog(p)}`);
  };

  const portProg = gl.createProgram()!;
  compileInto(portProg, gl.VERTEX_SHADER, wantEnhanced ? ENH_PORT_VS : PORT_VS, "port vs");
  compileInto(portProg, gl.FRAGMENT_SHADER, wantEnhanced ? ENH_PORT_FS : PORT_FS, "port fs");
  link(portProg, "port");

  const skyProg = gl.createProgram()!;
  compileInto(skyProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "sky vs");
  compileInto(skyProg, gl.FRAGMENT_SHADER, wantEnhanced ? ENH_SKY_FS : SKY_FS, "sky fs");
  link(skyProg, "sky");

  let shadowProg: GLProgram | null = null;
  let ptShadowProg: GLProgram | null = null;
  let blurProg: GLProgram | null = null;
  let compProg: GLProgram | null = null;
  let bbProg: GLProgram | null = null;
  let shadowPosLoc = -1;
  let ptShadowPosLoc = -1;
  let bbLocs = { aPos: -1, aUv: -1, aCol: -1, aGlow: -1 };
  let bbBufs: { pos: GLBuffer | null; uv: GLBuffer | null; col: GLBuffer | null; glow: GLBuffer | null } = {
    pos: null, uv: null, col: null, glow: null,
  };
  let bbCap = 0;
  let bbPosArr = new Float32Array(0);
  let bbUvArr = new Float32Array(0);
  let bbColArr = new Float32Array(0);
  let bbGlowArr = new Float32Array(0);
  if (wantEnhanced) {
    shadowProg = gl.createProgram()!;
    compileInto(shadowProg, gl.VERTEX_SHADER, SHADOW_VS, "shadow vs");
    compileInto(shadowProg, gl.FRAGMENT_SHADER, SHADOW_FS, "shadow fs");
    link(shadowProg, "shadow");
    shadowPosLoc = gl.getAttribLocation(shadowProg, "aPos");

    ptShadowProg = gl.createProgram()!;
    compileInto(ptShadowProg, gl.VERTEX_SHADER, PT_SHADOW_VS, "pt shadow vs");
    compileInto(ptShadowProg, gl.FRAGMENT_SHADER, PT_SHADOW_FS, "pt shadow fs");
    link(ptShadowProg, "pt shadow");
    ptShadowPosLoc = gl.getAttribLocation(ptShadowProg, "aPos");

    blurProg = gl.createProgram()!;
    compileInto(blurProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "blur vs");
    compileInto(blurProg, gl.FRAGMENT_SHADER, BLUR_FS, "blur fs");
    link(blurProg, "blur");

    compProg = gl.createProgram()!;
    compileInto(compProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "comp vs");
    compileInto(compProg, gl.FRAGMENT_SHADER, COMP_FS, "comp fs");
    link(compProg, "comp");

    bbProg = gl.createProgram()!;
    compileInto(bbProg, gl.VERTEX_SHADER, BILLBOARD_VS, "billboard vs");
    compileInto(bbProg, gl.FRAGMENT_SHADER, BILLBOARD_FS, "billboard fs");
    link(bbProg, "billboard");
    bbLocs = {
      aPos: gl.getAttribLocation(bbProg, "aPos"),
      aUv: gl.getAttribLocation(bbProg, "aUv"),
      aCol: gl.getAttribLocation(bbProg, "aCol"),
      aGlow: gl.getAttribLocation(bbProg, "aGlow"),
    };
    bbBufs = { pos: gl.createBuffer(), uv: gl.createBuffer(), col: gl.createBuffer(), glow: gl.createBuffer() };
  }

  const u = (p: GLProgram, n: string): GLUniformLocation | null => gl.getUniformLocation(p, n);
  const size = { w: 0, h: 0 };
  const camU: CamUniforms = {
    eye: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, 1],
    focal: 1, hw: 1, hh: 1, near: 1, far: 2,
  };
  let fog = { start: 0, end: 1, col: [0, 0, 0] as [number, number, number] };
  let gradeSat = 1;
  let gradeMax = 255;
  let hasGrade = false;
  let timeSec = 0;
  let lastSunDir: [number, number, number] = [0, 0, 1];
  let lastSunCol: [number, number, number] = [0, 0, 0];
  let hasShadow = false;
  let hasPtShadow = false;
  let ptShadowRange = 180;
  const lightVP = new Float32Array(16);

  // Enhanced FBO targets (allocated lazily on setSize).
  let enhancedActive = false;
  let fboW = 0, fboH = 0, blurW = 0, blurH = 0;
  let sceneFbo: GLFramebuffer | null = null;
  let sceneTex: GLTexture | null = null;
  let glowTex: GLTexture | null = null;
  let sceneDepth: GLRenderbuffer | null = null;
  let blurAFbo: GLFramebuffer | null = null;
  let blurATex: GLTexture | null = null;
  let blurBFbo: GLFramebuffer | null = null;
  let blurBTex: GLTexture | null = null;
  let shadowFbo: GLFramebuffer | null = null;
  let shadowTex: GLTexture | null = null;
  let shadowDepth: GLRenderbuffer | null = null;
  let ptShadowFbo: GLFramebuffer | null = null;
  let ptShadowTex: GLTexture | null = null;
  let ptShadowDepth: GLRenderbuffer | null = null;

  const mkTex = (w: number, h: number, filter: GLenum): GLTexture => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return t;
  };

  const ensureTargets = (w: number, h: number) => {
    if (!wantEnhanced || w <= 0 || h <= 0) return;
    if (sceneFbo && fboW === w && fboH === h) return;

    // Clean up previous size-dependent targets.
    if (sceneFbo) gl.deleteFramebuffer(sceneFbo);
    if (sceneTex) gl.deleteTexture(sceneTex);
    if (glowTex) gl.deleteTexture(glowTex);
    if (sceneDepth) gl.deleteRenderbuffer(sceneDepth);
    if (blurAFbo) gl.deleteFramebuffer(blurAFbo);
    if (blurATex) gl.deleteTexture(blurATex);
    if (blurBFbo) gl.deleteFramebuffer(blurBFbo);
    if (blurBTex) gl.deleteTexture(blurBTex);

    fboW = w; fboH = h;
    blurW = Math.max(1, w >> 1);
    blurH = Math.max(1, h >> 1);

    sceneFbo = gl.createFramebuffer();
    sceneTex = mkTex(w, h, gl.NEAREST);
    glowTex = mkTex(w, h, gl.LINEAR);
    sceneDepth = gl.createRenderbuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, glowTex, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, sceneDepth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, sceneDepth);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    const okScene = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    blurAFbo = gl.createFramebuffer();
    blurATex = mkTex(blurW, blurH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurAFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, blurATex, 0);

    blurBFbo = gl.createFramebuffer();
    blurBTex = mkTex(blurW, blurH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurBFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, blurBTex, 0);

    if (!shadowFbo) {
      shadowFbo = gl.createFramebuffer();
      shadowTex = mkTex(SHADOW_SIZE, SHADOW_SIZE, gl.NEAREST);
      shadowDepth = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shadowTex, 0);
      gl.bindRenderbuffer(gl.RENDERBUFFER, shadowDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, SHADOW_SIZE, SHADOW_SIZE);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, shadowDepth);
    }

    if (!ptShadowFbo) {
      ptShadowFbo = gl.createFramebuffer();
      ptShadowTex = mkTex(SHADOW_SIZE, SHADOW_SIZE, gl.NEAREST);
      ptShadowDepth = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, ptShadowFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ptShadowTex, 0);
      gl.bindRenderbuffer(gl.RENDERBUFFER, ptShadowDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, SHADOW_SIZE, SHADOW_SIZE);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, ptShadowDepth);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    enhancedActive = okScene;
  };

  const applyCam = () => {
    gl.useProgram(portProg);
    gl.uniform3f(u(portProg, "uEye"), ...camU.eye);
    gl.uniform3f(u(portProg, "uRight"), ...camU.right);
    gl.uniform3f(u(portProg, "uUp"), ...camU.up);
    gl.uniform3f(u(portProg, "uFwd"), ...camU.fwd);
    gl.uniform1f(u(portProg, "uFocal"), camU.focal);
    gl.uniform1f(u(portProg, "uHw"), camU.hw);
    gl.uniform1f(u(portProg, "uHh"), camU.hh);
    gl.uniform1f(u(portProg, "uNear"), camU.near);
    gl.uniform1f(u(portProg, "uFar"), camU.far);
    gl.uniform1f(u(portProg, "uFogStart"), fog.start);
    gl.uniform1f(u(portProg, "uFogEnd"), fog.end);
    gl.uniform3f(u(portProg, "uFogCol"), ...fog.col);
    gl.uniform1f(u(portProg, "uStippleFlip"), (size.h - 1) & 1);
    if (wantEnhanced) gl.uniform1f(u(portProg, "uTime"), timeSec);
  };

  const applyRig = (rig: RigUniforms | null) => {
    gl.useProgram(portProg);
    if (!rig) {
      gl.uniform3f(u(portProg, "uAmbient"), 1, 1, 1);
      gl.uniform3f(u(portProg, "uGround"), 0, 0, 0);
      gl.uniform3f(u(portProg, "uSunDir"), 0, 0, 1);
      gl.uniform3f(u(portProg, "uSunCol"), 0, 0, 0);
      gl.uniform1f(u(portProg, "uHasFill"), 0);
      gl.uniform1i(u(portProg, "uPtCount"), 0);
    } else {
      lastSunDir = rig.sunDir;
      lastSunCol = rig.sunCol;
      gl.uniform3f(u(portProg, "uAmbient"), ...rig.ambient);
      gl.uniform3f(u(portProg, "uGround"), ...rig.ground);
      gl.uniform3f(u(portProg, "uSunDir"), ...rig.sunDir);
      gl.uniform3f(u(portProg, "uSunCol"), ...rig.sunCol);
      gl.uniform1f(u(portProg, "uHasFill"), rig.hasFill);
      gl.uniform3f(u(portProg, "uFillDir"), ...rig.fillDir);
      gl.uniform3f(u(portProg, "uFillCol"), ...rig.fillCol);
      const n = Math.min(16, rig.pts.length);
      gl.uniform1i(u(portProg, "uPtCount"), n);
      for (let i = 0; i < n; i++) {
        gl.uniform3f(u(portProg, `uPtPos[${i}]`), ...rig.pts[i].pos);
        gl.uniform3f(u(portProg, `uPtCol[${i}]`), ...rig.pts[i].col);
        gl.uniform3f(u(portProg, `uPtPrm[${i}]`), ...rig.pts[i].prm);
      }
    }
  };

  const gradeArrays = {
    r: new Float32Array(512),
    g: new Float32Array(512),
    b: new Float32Array(512),
  };
  const applyGrade = (prog: GLProgram) => {
    gl.useProgram(prog);
    gl.uniform1f(u(prog, "uHasGrade"), hasGrade ? 1 : 0);
    gl.uniform1f(u(prog, "uGradeMax"), gradeMax);
    gl.uniform1f(u(prog, "uMaxCh"), gradeMax);
    gl.uniform1f(u(prog, "uGradeSat"), gradeSat);
    gl.uniform1fv(u(prog, "uGradeR"), gradeArrays.r);
    gl.uniform1fv(u(prog, "uGradeG"), gradeArrays.g);
    gl.uniform1fv(u(prog, "uGradeB"), gradeArrays.b);
  };

  interface Set { bufs: Record<string, GLBuffer | null>; count: number; rig: RigUniforms | null; stream: boolean; filled: boolean }
  const sets = new Map<string, Set>();
  const locs: Record<string, number> = {};
  for (const name of PORT_ATTRS) locs[name] = gl.getAttribLocation(portProg, name);
  const widthOf = (name: string): number => (name === "aMist" || name === "aFlags" || name === "aEmit" ? 4 : 3);
  const uploadInto = (into: Record<string, GLBuffer | null>, name: string, data: Float32Array): void => {
    let b = into[name];
    if (!b) {
      b = gl.createBuffer();
      into[name] = b;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
  };
  const dataOf = (group: { triCount: number } & PortAttribs, name: string): Float32Array => {
    switch (name) {
      case "aPos": return group.pos;
      case "aCtr": return group.ctr;
      case "aNrm": return group.nrm;
      case "aCol": return group.base;
      case "aPreA": return group.preA;
      case "aPreB": return group.preB;
      case "aMist": return group.mist;
      case "aFlags": return group.flags;
      default: return group.emit;
    }
  };
  const disableAttribs = () => {
    for (const name of PORT_ATTRS) {
      if (locs[name] >= 0) gl.disableVertexAttribArray(locs[name]);
    }
    if (shadowPosLoc >= 0) gl.disableVertexAttribArray(shadowPosLoc);
    if (ptShadowPosLoc >= 0) gl.disableVertexAttribArray(ptShadowPosLoc);
    if (bbLocs.aPos >= 0) gl.disableVertexAttribArray(bbLocs.aPos);
    if (bbLocs.aUv >= 0) gl.disableVertexAttribArray(bbLocs.aUv);
    if (bbLocs.aCol >= 0) gl.disableVertexAttribArray(bbLocs.aCol);
    if (bbLocs.aGlow >= 0) gl.disableVertexAttribArray(bbLocs.aGlow);
  };
  const drawSet = (s: Set) => {
    gl.useProgram(portProg);
    for (const name of PORT_ATTRS) {
      if (locs[name] < 0) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, s.bufs[name]);
      gl.enableVertexAttribArray(locs[name]);
      gl.vertexAttribPointer(locs[name], widthOf(name), gl.FLOAT, false, 0, 0);
    }
    gl.drawArrays(gl.TRIANGLES, 0, s.count * 3);
  };

  const PT_FACES: ReadonlyArray<{
    qx: number; qy: number;
    r: [number, number, number]; u: [number, number, number]; f: [number, number, number];
  }> = [
    { qx: 0, qy: 0, r: [0, 1, 0], u: [0, 0, 1], f: [1, 0, 0] },
    { qx: 256, qy: 0, r: [0, -1, 0], u: [0, 0, 1], f: [-1, 0, 0] },
    { qx: 0, qy: 256, r: [-1, 0, 0], u: [0, 0, 1], f: [0, 1, 0] },
    { qx: 256, qy: 256, r: [1, 0, 0], u: [0, 0, 1], f: [0, -1, 0] },
  ];

  const renderShadowPass = (streamOnly: boolean) => {
    hasShadow = false;
    hasPtShadow = false;
    if (!enhancedActive) return;

    // 1. Directional sun shadow pass
    let sunRig: RigUniforms | null = null;
    let ptRig: RigUniforms | null = null;
    for (const [, s] of sets) {
      if (s.count === 0 || s.stream !== streamOnly || !s.rig) continue;
      if (!sunRig) {
        const lum = s.rig.sunCol[0] * 0.299 + s.rig.sunCol[1] * 0.587 + s.rig.sunCol[2] * 0.114;
        if (lum > 0.08 && s.rig.sunDir[2] > 0.08) sunRig = s.rig;
      }
      if (!ptRig && s.rig.pts.length > 0 && s.rig.pts[0].prm[0] > 0.25) {
        ptRig = s.rig;
      }
    }

    if (sunRig && shadowProg && shadowFbo) {
      buildLightVP(camU, sunRig.sunDir, lightVP);
      disableAttribs();
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
      gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(shadowProg);
      gl.uniformMatrix4fv(u(shadowProg, "uLightVP"), false, lightVP);
      if (shadowPosLoc >= 0) gl.enableVertexAttribArray(shadowPosLoc);
      for (const [, s] of sets) {
        if (s.count === 0 || s.stream !== streamOnly || !s.rig) continue;
        gl.bindBuffer(gl.ARRAY_BUFFER, s.bufs.aPos);
        gl.vertexAttribPointer(shadowPosLoc, 3, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLES, 0, s.count * 3);
      }
      if (shadowPosLoc >= 0) gl.disableVertexAttribArray(shadowPosLoc);
      hasShadow = true;
    }

    // 2. Primary point-light 4-face radial shadow atlas (campfire / track lamp)
    if (ptRig && ptShadowProg && ptShadowFbo) {
      const p0 = ptRig.pts[0];
      const range = p0.prm[1] > 0 ? 1 / p0.prm[1] : 180;
      ptShadowRange = Math.max(24, range);
      disableAttribs();
      gl.bindFramebuffer(gl.FRAMEBUFFER, ptShadowFbo);
      gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(ptShadowProg);
      gl.uniform3f(u(ptShadowProg, "uPtOrigin"), ...p0.pos);
      gl.uniform1f(u(ptShadowProg, "uPtNear"), 11.0);
      gl.uniform1f(u(ptShadowProg, "uPtFar"), ptShadowRange);
      if (ptShadowPosLoc >= 0) gl.enableVertexAttribArray(ptShadowPosLoc);
      for (const face of PT_FACES) {
        gl.viewport(face.qx, face.qy, 256, 256);
        gl.uniform3f(u(ptShadowProg, "uFaceRight"), ...face.r);
        gl.uniform3f(u(ptShadowProg, "uFaceUp"), ...face.u);
        gl.uniform3f(u(ptShadowProg, "uFaceFwd"), ...face.f);
        for (const [, s] of sets) {
          if (s.count === 0 || s.stream !== streamOnly || !s.rig) continue;
          gl.bindBuffer(gl.ARRAY_BUFFER, s.bufs.aPos);
          gl.vertexAttribPointer(ptShadowPosLoc, 3, gl.FLOAT, false, 0, 0);
          gl.drawArrays(gl.TRIANGLES, 0, s.count * 3);
        }
      }
      if (ptShadowPosLoc >= 0) gl.disableVertexAttribArray(ptShadowPosLoc);
      hasPtShadow = true;
    }

    // Restore scene FBO + viewport.
    if (hasShadow || hasPtShadow) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.viewport(0, 0, size.w, size.h);
    }
  };

  const bindShadowUniforms = () => {
    if (!enhancedActive) return;
    gl.useProgram(portProg);
    if (shadowTex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      gl.uniform1i(u(portProg, "uShadowMap"), 0);
      gl.uniform1f(u(portProg, "uHasShadow"), hasShadow ? 1 : 0);
      gl.uniformMatrix4fv(u(portProg, "uLightVP"), false, lightVP);
    }
    if (ptShadowTex) {
      gl.activeTexture(gl.TEXTURE0 + 1);
      gl.bindTexture(gl.TEXTURE_2D, ptShadowTex);
      gl.uniform1i(u(portProg, "uPtShadowMap"), 1);
      gl.uniform1f(u(portProg, "uHasPtShadow"), hasPtShadow ? 1 : 0);
      gl.uniform1f(u(portProg, "uPtShadowRange"), ptShadowRange);
    }
    gl.activeTexture(gl.TEXTURE0);
  };

  return {
    clear(alpha = 1): void {
      ensureTargets(size.w, size.h);
      if (enhancedActive && sceneFbo) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
        gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      gl.viewport(0, 0, size.w, size.h);
      if (alpha === 0) gl.clearColor(0, 0, 0, 0);
      else gl.clearColor(clearCol[0] / 255, clearCol[1] / 255, clearCol[2] / 255, alpha);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    },
    setSize(w: number, h: number): void {
      size.w = w; size.h = h;
      ensureTargets(w, h);
    },
    setCam(c: CamUniforms): void {
      Object.assign(camU, c);
      applyCam();
    },
    setRig(rig: RigUniforms | null): void {
      applyRig(rig);
    },
    setFog(start: number, end: number, col: [number, number, number]): void {
      fog = { start, end, col };
      applyCam();
    },
    setGrade(lut: Uint8Array | null, sat: number): void {
      gradeSat = sat;
      hasGrade = !!lut;
      const stride = lut && lut.length === 1536 ? 512 : 256;
      gradeMax = stride === 512 ? 511 : 255;
      if (!lut) return;
      for (let i = 0; i < stride; i++) {
        gradeArrays.r[i] = lut[i];
        gradeArrays.g[i] = lut[stride + i];
        gradeArrays.b[i] = lut[stride * 2 + i];
      }
    },
    setTime(sec: number): void {
      timeSec = sec;
    },
    upload(key: string, rig: RigUniforms | null, group: { triCount: number } & PortAttribs, stream: boolean): void {
      let s = sets.get(key);
      if (!s) {
        s = { bufs: {}, count: group.triCount, rig, stream, filled: false };
        sets.set(key, s);
      }
      s.rig = rig;
      if (!stream && s.filled) return;
      for (const name of PORT_ATTRS) uploadInto(s.bufs, name, dataOf(group, name));
      s.count = group.triCount;
      s.filled = true;
    },
    resetStream(): void {
      for (const [, s] of sets) {
        if (s.stream) s.count = 0;
      }
    },
    drawStatic(): void {
      renderShadowPass(false);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      bindShadowUniforms();
      for (const [, s] of sets) {
        if (s.stream || s.count === 0) continue;
        applyRig(s.rig);
        applyGrade(portProg);
        drawSet(s);
      }
    },
    drawStream(): void {
      renderShadowPass(true);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      bindShadowUniforms();
      for (const [, s] of sets) {
        if (!s.stream || s.count === 0) continue;
        applyRig(s.rig);
        applyGrade(portProg);
        drawSet(s);
      }
    },
    drawSky(sky: PortSkyUniforms): void {
      gl.useProgram(skyProg);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      disableAttribs();
      gl.uniform3f(u(skyProg, "uTop"), ...sky.top);
      gl.uniform3f(u(skyProg, "uHor"), ...sky.hor);
      gl.uniform1f(u(skyProg, "uHorY"), Math.max(1, Math.round(size.h * sky.horFrac)));
      gl.uniform1f(u(skyProg, "uH"), size.h);
      gl.uniform1f(u(skyProg, "uDither"), sky.dither);
      if (wantEnhanced) {
        gl.uniform1f(u(skyProg, "uW"), size.w);
        gl.uniform1f(u(skyProg, "uTime"), timeSec);
        gl.uniform3f(u(skyProg, "uSunDir"), ...lastSunDir);
        gl.uniform3f(u(skyProg, "uSunCol"), ...lastSunCol);
        gl.uniform3f(u(skyProg, "uRight"), ...camU.right);
        gl.uniform3f(u(skyProg, "uUp"), ...camU.up);
        gl.uniform3f(u(skyProg, "uFwd"), ...camU.fwd);
        gl.uniform1f(u(skyProg, "uFocal"), camU.focal);
      }
      applyGrade(skyProg);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthMask(true);
    },
    drawBillboards(items: readonly PortBillboard[]): void {
      if (!enhancedActive || !bbProg || items.length === 0) return;
      const n = items.length;
      if (n > bbCap) {
        bbCap = Math.max(n, bbCap * 2, 64);
        bbPosArr = new Float32Array(bbCap * 18);
        bbUvArr = new Float32Array(bbCap * 12);
        bbColArr = new Float32Array(bbCap * 24);
        bbGlowArr = new Float32Array(bbCap * 6);
      }
      const rx0 = camU.right[0], ry0 = camU.right[1], rz0 = camU.right[2];
      const ux0 = camU.up[0], uy0 = camU.up[1], uz0 = camU.up[2];
      for (let i = 0; i < n; i++) {
        const b = items[i];
        const rx = rx0 * b.rx, ry = ry0 * b.rx, rz = rz0 * b.rx;
        const ux = ux0 * b.ry, uy = uy0 * b.ry, uz = uz0 * b.ry;
        const x0 = b.x - rx - ux, y0 = b.y - ry - uy, z0 = b.z - rz - uz;
        const x1 = b.x + rx - ux, y1 = b.y + ry - uy, z1 = b.z + rz - uz;
        const x2 = b.x + rx + ux, y2 = b.y + ry + uy, z2 = b.z + rz + uz;
        const x3 = b.x - rx + ux, y3 = b.y - ry + uy, z3 = b.z - rz + uz;
        const po = i * 18, uo = i * 12, co = i * 24, go = i * 6;
        bbPosArr[po] = x0; bbPosArr[po + 1] = y0; bbPosArr[po + 2] = z0;
        bbPosArr[po + 3] = x1; bbPosArr[po + 4] = y1; bbPosArr[po + 5] = z1;
        bbPosArr[po + 6] = x2; bbPosArr[po + 7] = y2; bbPosArr[po + 8] = z2;
        bbPosArr[po + 9] = x0; bbPosArr[po + 10] = y0; bbPosArr[po + 11] = z0;
        bbPosArr[po + 12] = x2; bbPosArr[po + 13] = y2; bbPosArr[po + 14] = z2;
        bbPosArr[po + 15] = x3; bbPosArr[po + 16] = y3; bbPosArr[po + 17] = z3;
        bbUvArr[uo] = -1; bbUvArr[uo + 1] = -1;
        bbUvArr[uo + 2] = 1; bbUvArr[uo + 3] = -1;
        bbUvArr[uo + 4] = 1; bbUvArr[uo + 5] = 1;
        bbUvArr[uo + 6] = -1; bbUvArr[uo + 7] = -1;
        bbUvArr[uo + 8] = 1; bbUvArr[uo + 9] = 1;
        bbUvArr[uo + 10] = -1; bbUvArr[uo + 11] = 1;
        const cr = b.r / 255, cg = b.g / 255, cb = b.b / 255;
        for (let k = 0; k < 6; k++) {
          bbColArr[co + k * 4] = cr;
          bbColArr[co + k * 4 + 1] = cg;
          bbColArr[co + k * 4 + 2] = cb;
          bbColArr[co + k * 4 + 3] = b.a;
          bbGlowArr[go + k] = b.glow;
        }
      }
      disableAttribs();
      gl.useProgram(bbProg);
      gl.uniform3f(u(bbProg, "uEye"), ...camU.eye);
      gl.uniform3f(u(bbProg, "uRight"), ...camU.right);
      gl.uniform3f(u(bbProg, "uUp"), ...camU.up);
      gl.uniform3f(u(bbProg, "uFwd"), ...camU.fwd);
      gl.uniform1f(u(bbProg, "uFocal"), camU.focal);
      gl.uniform1f(u(bbProg, "uHw"), camU.hw);
      gl.uniform1f(u(bbProg, "uHh"), camU.hh);
      gl.uniform1f(u(bbProg, "uNear"), camU.near);
      gl.uniform1f(u(bbProg, "uFar"), camU.far);

      gl.bindBuffer(gl.ARRAY_BUFFER, bbBufs.pos);
      gl.bufferData(gl.ARRAY_BUFFER, bbPosArr.subarray(0, n * 18), gl.STREAM_DRAW);
      gl.enableVertexAttribArray(bbLocs.aPos);
      gl.vertexAttribPointer(bbLocs.aPos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, bbBufs.uv);
      gl.bufferData(gl.ARRAY_BUFFER, bbUvArr.subarray(0, n * 12), gl.STREAM_DRAW);
      gl.enableVertexAttribArray(bbLocs.aUv);
      gl.vertexAttribPointer(bbLocs.aUv, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, bbBufs.col);
      gl.bufferData(gl.ARRAY_BUFFER, bbColArr.subarray(0, n * 24), gl.STREAM_DRAW);
      gl.enableVertexAttribArray(bbLocs.aCol);
      gl.vertexAttribPointer(bbLocs.aCol, 4, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, bbBufs.glow);
      gl.bufferData(gl.ARRAY_BUFFER, bbGlowArr.subarray(0, n * 6), gl.STREAM_DRAW);
      gl.enableVertexAttribArray(bbLocs.aGlow);
      gl.vertexAttribPointer(bbLocs.aGlow, 1, gl.FLOAT, false, 0, 0);

      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLES, 0, n * 6);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
    },
    present(post: PortPostUniforms | null): void {
      if (!enhancedActive || !blurProg || !compProg || !sceneTex || !glowTex || !blurAFbo || !blurATex || !blurBFbo || !blurBTex) return;
      disableAttribs();
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);

      const bloomAmt = post?.bloom ?? 0;
      if (bloomAmt > 0.005) {
        // Horizontal blur: glowTex -> blurAFbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, blurAFbo);
        gl.viewport(0, 0, blurW, blurH);
        gl.useProgram(blurProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, glowTex);
        gl.uniform1i(u(blurProg, "uTex"), 0);
        gl.uniform2f(u(blurProg, "uDstSize"), blurW, blurH);
        gl.uniform2f(u(blurProg, "uStep"), 1.6, 0.0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);

        // Vertical blur: blurATex -> blurBFbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, blurBFbo);
        gl.viewport(0, 0, blurW, blurH);
        gl.bindTexture(gl.TEXTURE_2D, blurATex);
        gl.uniform2f(u(blurProg, "uStep"), 0.0, 1.6);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }

      // Project sun direction to screen UV for volumetric god-rays (when sun is in front of camera).
      const sunZ = lastSunDir[0] * camU.fwd[0] + lastSunDir[1] * camU.fwd[1] + lastSunDir[2] * camU.fwd[2];
      const sunLum = lastSunCol[0] * 0.299 + lastSunCol[1] * 0.587 + lastSunCol[2] * 0.114;
      let hasRays = 0;
      let sunU = 0.5, sunV = 0.85;
      if (sunZ > 0.15 && sunLum > 0.12) {
        const sunX = lastSunDir[0] * camU.right[0] + lastSunDir[1] * camU.right[1] + lastSunDir[2] * camU.right[2];
        const sunY = lastSunDir[0] * camU.up[0] + lastSunDir[1] * camU.up[1] + lastSunDir[2] * camU.up[2];
        sunU = 0.5 + (sunX * camU.focal) / (sunZ * Math.max(1, size.w));
        sunV = 0.5 + (sunY * camU.focal) / (sunZ * Math.max(1, size.h));
        if (sunU > -0.4 && sunU < 1.4 && sunV > -0.4 && sunV < 1.4) hasRays = 1;
      }

      // Composite scene + SSAO + blurred bloom + god-rays + vignette + grain -> default framebuffer.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, size.w, size.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(compProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.uniform1i(u(compProg, "uScene"), 0);
      gl.activeTexture(gl.TEXTURE0 + 1);
      gl.bindTexture(gl.TEXTURE_2D, blurBTex);
      gl.uniform1i(u(compProg, "uBloom"), 1);
      gl.activeTexture(gl.TEXTURE0 + 2);
      gl.bindTexture(gl.TEXTURE_2D, glowTex);
      gl.uniform1i(u(compProg, "uDepthGlow"), 2);
      gl.uniform1f(u(compProg, "uPostBloom"), bloomAmt);
      gl.uniform1f(u(compProg, "uPostVig"), post?.vignette ?? 0);
      gl.uniform1f(u(compProg, "uPostGrain"), post?.grain ?? 0);
      gl.uniform1f(u(compProg, "uPostSeed"), post?.seed ?? 0);
      gl.uniform1f(u(compProg, "uHasGodRays"), hasRays);
      gl.uniform2f(u(compProg, "uSunUv"), sunU, sunV);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.activeTexture(gl.TEXTURE0);
      gl.depthMask(true);
    },
  };
}
