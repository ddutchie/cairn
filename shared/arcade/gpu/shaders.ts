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
  GLQuery,
  GLRenderbuffer,
  GLTexture,
  GLTimerQueryExt,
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
  /** Isolated pipeline pass to show instead of the final composite (0 = final). */
  debug?: number;
  /** Quality tier: 0 = low (direct+shadows+bloom), 1 = balanced (+GTAO+SSR), 2 = high (+SSGI+volumetric+dense grass). */
  quality?: number;
}

/** Optional 3D volumetric spotlight cone (e.g. Tideglass rotating lighthouse beam). */
export interface PortSpotUniforms {
  pos: [number, number, number];
  dir: [number, number, number];
  cosHalf: number;
  range: number;
  col: [number, number, number];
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
uniform sampler2D uGrade;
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
uniform sampler2D uGrade;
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
  // Algebraically identical to (1 - 2*t)*z without dividing by z, so off-screen
  // shadow-caster triangles crossing z <= 0 behind the camera clip cleanly (no NaN).
  float cz = ((uFar + uNear) * z - 2.0 * uFar * uNear) / (uFar - uNear);
  gl_Position = vec4(cx, cy, cz, z);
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
uniform sampler2D uGrade;
uniform float uHasGrade;
uniform float uGradeMax;
uniform float uGradeSat;
uniform float uStippleFlip;
uniform float uTime;
uniform float uDebugView;
uniform float uHasShadow;
uniform mat4 uLightVP;
uniform sampler2D uShadowMap;
uniform float uHasPtShadow;
uniform float uPtShadowRange;
uniform sampler2D uPtShadowMap;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oGlow;
layout(location = 2) out vec4 oNorm;

float unpackDepth(vec2 rg) {
  return rg.r + rg.g * (1.0 / 255.0);
}

float samplePtShadow(vec3 wp, vec3 n) {
  if (uHasPtShadow < 0.5) return 1.0;
  vec3 v = (wp + n * 1.1) - uPtPos[0];
  float dist = length(v);
  if (dist < 14.5 || dist >= uPtShadowRange) return 1.0;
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
  float rangeFade = 1.0 - smoothstep(0.84, 1.0, cur);
  return mix(1.0, vis * 0.25, rangeFade);
}

float sampleShadow(vec3 wp, vec3 n) {
  if (uHasShadow < 0.5) return 1.0;
  vec4 lp = uLightVP * vec4(wp + n * 1.15, 1.0);
  vec3 p = lp.xyz * 0.5 + 0.5;
  if (p.x <= 0.01 || p.x >= 0.99 || p.y <= 0.01 || p.y >= 0.99 || p.z <= 0.0 || p.z >= 1.0) return 1.0;
  float bias = 0.0038;
  float texel = 1.0 / 1024.0;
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
  bool isWater = vEmit.z >= 0.3 && vEmit.w >= 12.0 && abs(n.z) > 0.88;
  if (isWater) {
    // Phase 4: animated per-pixel water ripple normal perturbation.
    float w1 = sin(vWorldPos.x * 0.28 + uTime * 2.1 + vWorldPos.y * 0.14);
    float w2 = cos(vWorldPos.y * 0.34 - uTime * 1.7 + vWorldPos.x * 0.11);
    n = normalize(vec3(n.x + w1 * 0.09, n.y + w2 * 0.09, n.z));
  }

  vec3 light;
  vec3 spec = vec3(0.0);
  float dbgSunRaw = 1.0;
  float dbgPtRaw = 1.0;
  if (vFlags.x > 0.5) {
    float sd = dot(n, uSunDir);
    float shadowVis = sd > 0.0 ? sampleShadow(vWorldPos, n) : 1.0;
    float sunVis = mix(0.42, 1.0, shadowVis);
    dbgSunRaw = shadowVis;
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
      float ptRaw = i == 0 ? samplePtShadow(vWorldPos, n) : 1.0;
      float ptVis = i == 0 ? mix(0.22, 1.0, ptRaw) : 1.0;
      if (i == 0) dbgPtRaw = ptRaw;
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

  // Debug view 9 (shadow): black shadows on white, straight from the raw
  // shadow terms (no 0.42/0.22 floor the composite applies).
  if (uDebugView > 8.5) {
    float v = dbgSunRaw * dbgPtRaw;
    oCol = vec4(vec3(v), 1.0);
    oGlow = vec4(0.0);
    oNorm = vec4(n * 0.5 + 0.5, 0.12);
    return;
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

  // Phase 2: HDR bright/emissive extract in oGlow + G-Buffer world normal & reflectivity in oNorm.
  vec3 over = max(rawLit - vec3(232.0), vec3(0.0)) * (1.0 / 255.0);
  vec3 emGlow = vBase * (vEmit.x * (1.0 / 255.0));
  vec3 glowCol = clamp((over * 0.9 + emGlow * 1.15 + spec * 1.1) * (1.0 - fog), 0.0, 1.0);
  oGlow = vec4(glowCol, 1.0);
  // Material tag: 0 = sky, 0.04 = self-emissive (flames/crystals, skip AO darkening),
  // 0.12 = matte surface (both lit & pre-shaded games like Tideglass),
  // 0.12..0.77 = glossy/wet specular (shin >= 11), 1.0 = water (full SSR).
  float glossy = vEmit.w >= 11.0 ? clamp(vEmit.z * 0.65, 0.0, 0.65) : 0.0;
  float mat = vEmit.x > 0.25 ? 0.04 : (isWater ? 1.0 : (0.12 + glossy));
  oNorm = vec4(n * 0.5 + 0.5, mat);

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
uniform sampler2D uGrade;
uniform float uHasGrade;
uniform float uGradeMax;
uniform float uGradeSat;
uniform float uDebugView;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oGlow;
layout(location = 2) out vec4 oNorm;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

void main() {
  oNorm = vec4(0.0);
  // Shadow debug view: white sky to match the black-shadows-on-white world.
  if (uDebugView > 8.5) {
    oCol = vec4(1.0);
    oGlow = vec4(0.0);
    return;
  }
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
    vec3 g = vec3(
      texelFetch(uGrade, ivec2(int(c.r), 0), 0).r,
      texelFetch(uGrade, ivec2(int(c.g), 0), 0).g,
      texelFetch(uGrade, ivec2(int(c.b), 0), 0).b);
    oCol = vec4(g, 1.0);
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
  float r = length(vRel);
  // Spherical inner exclusion around the light origin so campfire logs/ring
  // stones don't cast 4-axis near-plane star shadows.
  if (r < 14.0) discard;
  float d = clamp(r / uPtFar, 0.0, 1.0);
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

// Half-res GTAO + Horizon-Visibility SSGI pass (RGB = indirect bounce, A = AO factor).
// Runs at 1/4 pixel count with 3 golden-ratio temporally rotated slices × 3 taps per side,
// temporally accumulated via world-space camera reprojection + neighborhood clamping,
// then joint-bilateral upsampled in COMP_FS using full-res depth + G-Buffer normals.
const AOGI_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uNormalMap;
uniform sampler2D uDepthMap;
uniform vec2 uDstSize;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform float uFar;
uniform float uNear;
uniform float uJitter;
out vec4 oAoGi;

const float PI = 3.14159265;

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float viewZ(vec2 uuv) {
  float t = 1.0 - texture(uDepthMap, uuv).r;
  return 1.0 / (t * (1.0 / uNear - 1.0 / uFar) + 1.0 / uFar);
}

vec3 worldPosAt(vec2 uuv, float z) {
  vec2 ndc = uuv * 2.0 - 1.0;
  return uEye + (uRight * (ndc.x * uHw / uFocal) + uUp * (ndc.y * uHh / uFocal) + uFwd) * z;
}

void main() {
  vec2 fullSz = vec2(textureSize(uDepthMap, 0));
  vec2 uv = gl_FragCoord.xy / uDstSize;
  // Snap center read to exact full-res depth/normal texel center so worldPosAt matches NEAREST depth.
  vec2 cPx = floor(clamp(uv * fullSz, vec2(0.0), fullSz - 1.0)) + 0.5;
  vec2 cUv = cPx / fullSz;

  vec4 gN = texture(uNormalMap, cUv);
  float z0 = viewZ(cUv);
  float d0 = clamp(z0 / uFar, 0.0, 1.0);
  float mat = gN.a;
  if (mat <= 0.01 || d0 <= 0.003 || d0 >= 0.96) {
    oAoGi = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  vec3 P = worldPosAt(cUv, z0);
  // V points FROM surface point P TOWARD camera eye.
  vec3 V = normalize(uEye - P);
  vec3 nRaw = gN.rgb * 2.0 - 1.0;
  float nl = length(nRaw);
  vec3 N = nl > 1e-4 ? nRaw / nl : V;
  if (dot(N, V) < 0.0) N = -N;

  float ang0 = fract(ign(gl_FragCoord.xy) + uJitter) * PI;
  float jr = fract(ign(gl_FragCoord.xy + vec2(31.7, 17.3)) + uJitter * 1.6180339);
  float R_ao = 16.0;
  float R_gi = 32.0;
  float visSum = 0.0;
  float wSum = 0.0;
  vec3 giAcc = vec3(0.0);

  for (int k = 0; k < 3; k++) {
    float ang = ang0 + float(k) * (PI / 3.0);
    vec2 d2 = vec2(cos(ang), sin(ang));
    // Isotropic screen-plane direction in world space (uHw/uHh cancel out).
    vec3 dirW = uRight * d2.x + uUp * d2.y;
    vec3 orthoDir = dirW - V * dot(dirW, V);
    float ol = length(orthoDir);
    if (ol < 1e-5) continue;
    orthoDir /= ol;
    vec3 sliceN = cross(V, orthoDir);
    vec3 projN = N - sliceN * dot(N, sliceN);
    float projNLen = length(projN);
    if (projNLen < 1e-5) continue;
    vec3 nSlice = projN / projNLen;

    float cosN = clamp(dot(nSlice, V), 0.0, 1.0);
    float sinN = clamp(dot(nSlice, orthoDir), -1.0, 1.0);
    float nAng = atan(sinN, cosN);

    // Tangent-plane horizon cosines: cos(n + pi/2) = -sin(n), cos(pi/2 - n) = +sin(n).
    float cBaseF = -sinN;
    float cBaseB = sinN;
    float cMaxAoF = cBaseF;
    float cMaxAoB = cBaseB;
    float cMaxGiF = cBaseF;
    float cMaxGiB = cBaseB;
    vec3 giSlice = vec3(0.0);

    for (int i = 0; i < 3; i++) {
      float f = (float(i) + 0.15 + jr * 0.85) / 3.0;
      float ws = R_gi * f * f;
      float stepPx = clamp(ws * uFocal / max(z0, 1.0), float(i) + 1.0, 36.0);

      // Forward (+d2) tap
      vec2 sPx = floor(clamp(cPx + d2 * stepPx, vec2(0.0), fullSz - 1.0)) + 0.5;
      vec2 suv = sPx / fullSz;
      float z1 = viewZ(suv);
      if (z1 < uFar * 0.96) {
        vec3 W = worldPosAt(suv, z1) - P;
        float dist = length(W);
        if (dist > 0.25 && dist < R_gi) {
          vec3 L = W / dist;
          float rawCos = dot(L, V) - 0.035;
          if (dist < R_ao) {
            float uAo = dist / R_ao;
            float fallAo = clamp(1.0 - uAo * uAo, 0.0, 1.0);
            cMaxAoF = max(cMaxAoF, mix(cBaseF, rawCos, fallAo));
          }
          if (rawCos > cMaxGiF) {
            float nDotL = max(dot(N, L), 0.0);
            if (nDotL > 0.02) {
              vec4 sN = texture(uNormalMap, suv);
              float emitFace = sN.a < 0.08 ? 1.0 : max(dot(normalize(sN.rgb * 2.0 - 1.0), -L), 0.0);
              float uGi = dist / R_gi;
              float fallGi = (1.0 - uGi * uGi) * (1.0 - uGi * uGi);
              float dVis = clamp(rawCos - cMaxGiF, 0.0, 1.0);
              vec3 rad = textureLod(uScene, suv, 1.5).rgb + texture(uBloom, suv).rgb * 1.4;
              giSlice += rad * (nDotL * (0.20 + 0.80 * emitFace) * fallGi * dVis);
            }
            cMaxGiF = rawCos;
          }
        }
      }

      // Backward (-d2) tap
      sPx = floor(clamp(cPx - d2 * stepPx, vec2(0.0), fullSz - 1.0)) + 0.5;
      suv = sPx / fullSz;
      z1 = viewZ(suv);
      if (z1 < uFar * 0.96) {
        vec3 W = worldPosAt(suv, z1) - P;
        float dist = length(W);
        if (dist > 0.25 && dist < R_gi) {
          vec3 L = W / dist;
          float rawCos = dot(L, V) - 0.035;
          if (dist < R_ao) {
            float uAo = dist / R_ao;
            float fallAo = clamp(1.0 - uAo * uAo, 0.0, 1.0);
            cMaxAoB = max(cMaxAoB, mix(cBaseB, rawCos, fallAo));
          }
          if (rawCos > cMaxGiB) {
            float nDotL = max(dot(N, L), 0.0);
            if (nDotL > 0.02) {
              vec4 sN = texture(uNormalMap, suv);
              float emitFace = sN.a < 0.08 ? 1.0 : max(dot(normalize(sN.rgb * 2.0 - 1.0), -L), 0.0);
              float uGi = dist / R_gi;
              float fallGi = (1.0 - uGi * uGi) * (1.0 - uGi * uGi);
              float dVis = clamp(rawCos - cMaxGiB, 0.0, 1.0);
              vec3 rad = textureLod(uScene, suv, 1.5).rgb + texture(uBloom, suv).rgb * 1.4;
              giSlice += rad * (nDotL * (0.20 + 0.80 * emitFace) * fallGi * dVis);
            }
            cMaxGiB = rawCos;
          }
        }
      }
    }

    float h1 = acos(clamp(cMaxAoF, -1.0, 1.0));
    float h2 = acos(clamp(cMaxAoB, -1.0, 1.0));
    float arc1 = 0.25 * (-cos(2.0 * h1 - nAng) + cosN + 2.0 * h1 * sinN);
    float arc2 = 0.25 * (-cos(2.0 * h2 + nAng) + cosN - 2.0 * h2 * sinN);
    float maxArc = max(cosN + nAng * sinN, 1e-4);
    visSum += projNLen * clamp((arc1 + arc2) / maxArc, 0.0, 1.0);
    wSum += projNLen;
    giAcc += giSlice * projNLen;
  }

  float aoF = 1.0;
  if (mat > 0.08) {
    float rawAo = clamp(visSum / max(wSum, 1e-4), 0.0, 1.0);
    aoF = mix(1.0, pow(rawAo, 1.35), 0.78);
  }
  vec3 giCol = clamp(giAcc * (1.6 / max(wSum, 1e-4)), 0.0, 1.0);
  oAoGi = vec4(giCol, aoF);
}
`;

// Separable 5-tap joint bilateral blur + optional temporal reprojection resolve (on V pass)
// for half-res GTAO + SSGI. Neighborhood min/max clamping prevents ghosting on movers.
const AOGI_BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uAoGi;
uniform sampler2D uPrevAoGi;
uniform sampler2D uNormalMap;
uniform sampler2D uDepthMap;
uniform vec2 uDstSize;
uniform vec2 uStep;
uniform float uNear;
uniform float uFar;
uniform float uTemporal;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform vec3 uPrevEye;
uniform vec3 uPrevRight;
uniform vec3 uPrevUp;
uniform vec3 uPrevFwd;
uniform float uPrevFocal;
uniform float uPrevHw;
uniform float uPrevHh;
out vec4 oAoGi;

float viewZ(vec2 uuv) {
  float t = 1.0 - texture(uDepthMap, uuv).r;
  return 1.0 / (t * (1.0 / uNear - 1.0 / uFar) + 1.0 / uFar);
}

void main() {
  vec2 fullSz = vec2(textureSize(uDepthMap, 0));
  vec2 uv = gl_FragCoord.xy / uDstSize;
  vec2 cRef = (floor(clamp(uv * fullSz, vec2(0.0), fullSz - 1.0)) + 0.5) / fullSz;
  vec4 cN = texture(uNormalMap, cRef);
  vec4 center = texelFetch(uAoGi, ivec2(gl_FragCoord.xy), 0);
  if (cN.a <= 0.01) {
    oAoGi = center;
    return;
  }
  float z0 = viewZ(cRef);
  vec3 n0 = normalize(cN.rgb * 2.0 - 1.0);
  vec4 acc = center;
  vec4 mn = center;
  vec4 mx = center;
  float wTot = 1.0;

  for (int i = -2; i <= 2; i++) {
    if (i == 0) continue;
    vec2 sPx = clamp(floor(gl_FragCoord.xy) + uStep * float(i), vec2(0.0), uDstSize - 1.0);
    vec2 sUv = (sPx + 0.5) / uDstSize;
    vec2 refUv = (floor(clamp(sUv * fullSz, vec2(0.0), fullSz - 1.0)) + 0.5) / fullSz;
    vec4 sN = texture(uNormalMap, refUv);
    if (sN.a <= 0.01) continue;
    float z1 = viewZ(refUv);
    vec3 n1 = normalize(sN.rgb * 2.0 - 1.0);
    float dzW = exp(-abs(z1 - z0) / max(1.8, z0 * 0.045));
    float dnW = pow(max(dot(n0, n1), 0.0), 6.0);
    float spW = abs(i) == 1 ? 0.72 : 0.38;
    float w = spW * dzW * (0.04 + 0.96 * dnW);
    vec4 sv = texelFetch(uAoGi, ivec2(sPx), 0);
    acc += sv * w;
    if (w > 0.18) {
      mn = min(mn, sv);
      mx = max(mx, sv);
    }
    wTot += w;
  }
  vec4 cur = acc / wTot;

  // Temporal reprojection on the V pass: reproject P into previous camera UV
  // and soft-clamp history to the current local neighborhood (zero ghosting).
  if (uTemporal > 0.5 && z0 < uFar * 0.96) {
    vec2 ndc = cRef * 2.0 - 1.0;
    vec3 P = uEye + (uRight * (ndc.x * uHw / uFocal) + uUp * (ndc.y * uHh / uFocal) + uFwd) * z0;
    vec3 pd = P - uPrevEye;
    float pz = dot(pd, uPrevFwd);
    if (pz > uNear) {
      vec2 pUv = vec2(dot(pd, uPrevRight) * uPrevFocal / uPrevHw, dot(pd, uPrevUp) * uPrevFocal / uPrevHh) / pz * 0.5 + 0.5;
      if (pUv.x > 0.005 && pUv.x < 0.995 && pUv.y > 0.005 && pUv.y < 0.995) {
        vec4 hist = texture(uPrevAoGi, pUv);
        vec4 slack = vec4(0.06, 0.06, 0.06, 0.08);
        hist = clamp(hist, mn - slack, mx + slack);
        cur = mix(cur, hist, 0.76);
      }
    }
  }
  oAoGi = cur;
}
`;

// Half-res 3D world-space volumetric fog & shadow-map light-scattering pass.
// Outputs vec4(inScatterRGB, transmittance) at blurW x blurH:
// - Height-layered dusk/night/dawn valley fog drifting with 3D wind noise
// - Interactive wake parting & tangential vortex swirl around player/fire/spell wakes
// - Real 3D sun/moon god-rays sampled from the directional shadow map
// - Volumetric campfire & torch light cones sampled from the point-light shadow atlas
const VOL_FS = `#version 300 es
precision highp float;
uniform sampler2D uDepthMap;
uniform sampler2D uShadowMap;
uniform sampler2D uPtShadowMap;
uniform vec2 uDstSize;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform float uJitter;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uAmbient;
uniform vec3 uFogCol;
uniform float uHasShadow;
uniform mat4 uLightVP;
uniform float uHasPtShadow;
uniform float uPtShadowRange;
uniform vec3 uPtPos[4];
uniform vec3 uPtCol[4];
uniform vec3 uPtPrm[4];
uniform int uPtCount;
uniform float uMistAmt;
uniform float uMistTop;
uniform float uMistDepth;
uniform vec3 uMistCol;
uniform vec4 uWakePos[12];
uniform vec2 uWakeVel[12];
uniform int uWakeCount;
uniform float uHasSpot;
uniform vec3 uSpotPos;
uniform vec3 uSpotDir;
uniform float uSpotCos;
uniform float uSpotRange;
uniform vec3 uSpotCol;
out vec4 oVol;

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

float viewZ(vec2 uuv) {
  float t = 1.0 - texture(uDepthMap, uuv).r;
  return 1.0 / (t * (1.0 / uNear - 1.0 / uFar) + 1.0 / uFar);
}

float unpackDepth(vec2 rg) {
  return rg.r + rg.g * (1.0 / 255.0);
}

// Henyey-Greenstein forward scattering phase function.
float hgPhase(float cosTheta, float g) {
  float g2 = g * g;
  float denom = max(0.08, 1.0 + g2 - 2.0 * g * cosTheta);
  return (1.0 - g2) / (4.0 * 3.14159265 * denom * sqrt(denom));
}

// Smooth drifting 3D cloud density with crisp billow contrast for visible swirl tendrils.
float fogNoise3D(vec3 p, float t) {
  vec3 q = p * vec3(0.026, 0.026, 0.048) + vec3(t * 0.22, t * 0.09, t * 0.04);
  float n1 = sin(q.x + cos(q.y * 1.13 + q.z)) * cos(q.y - sin(q.x * 0.87 - q.z * 0.7));
  vec3 q2 = p * vec3(0.062, 0.058, 0.085) - vec3(t * 0.30, -t * 0.18, t * 0.06);
  float n2 = sin(q2.x + q2.y * 0.7) * cos(q2.y - q2.x * 0.6 + q2.z);
  return clamp(0.72 + 0.54 * n1 + 0.34 * n2, 0.12, 1.65);
}

float sampleSunShadowVol(vec3 wp) {
  if (uHasShadow < 0.5) return 1.0;
  vec4 lp = uLightVP * vec4(wp, 1.0);
  vec3 p = lp.xyz * 0.5 + 0.5;
  if (p.x <= 0.01 || p.x >= 0.99 || p.y <= 0.01 || p.y >= 0.99 || p.z <= 0.0 || p.z >= 1.0) return 1.0;
  float d = unpackDepth(texture(uShadowMap, p.xy).rg);
  return (p.z - 0.004 <= d) ? 1.0 : 0.0;
}

float samplePtShadowVol(vec3 wp) {
  if (uHasPtShadow < 0.5) return 1.0;
  vec3 v = wp - uPtPos[0];
  float dist = length(v);
  if (dist < 14.5 || dist >= uPtShadowRange) return 1.0;
  float ax = abs(v.x), ay = abs(v.y);
  vec2 tile;
  float uCoord, vCoord;
  if (ax >= ay) {
    if (v.x >= 0.0) { tile = vec2(0.0, 0.0); uCoord = v.y / ax; vCoord = v.z / ax; }
    else            { tile = vec2(0.5, 0.0); uCoord = -v.y / ax; vCoord = v.z / ax; }
  } else {
    if (v.y >= 0.0) { tile = vec2(0.0, 0.5); uCoord = -v.x / ay; vCoord = v.z / ay; }
    else            { tile = vec2(0.5, 0.5); uCoord = v.x / ay; vCoord = v.z / ay; }
  }
  if (abs(vCoord) >= 0.98) return 1.0;
  vec2 localUv = clamp(vec2(uCoord, vCoord) * 0.5 + 0.5, 0.015, 0.985);
  float cur = dist / uPtShadowRange;
  float d = unpackDepth(texture(uPtShadowMap, tile + localUv * 0.5).rg);
  return (cur - 0.016 <= d) ? 1.0 : 0.0;
}

void main() {
  if (uMistAmt <= 0.01 && uHasShadow < 0.5 && uPtCount == 0 && uHasSpot < 0.5) {
    oVol = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  vec2 fullSz = vec2(textureSize(uDepthMap, 0));
  vec2 uv = gl_FragCoord.xy / uDstSize;
  vec2 cUv = (floor(clamp(uv * fullSz, vec2(0.0), fullSz - 1.0)) + 0.5) / fullSz;
  float z0 = viewZ(cUv);
  vec2 ndc = cUv * 2.0 - 1.0;
  vec3 rayVec = uRight * (ndc.x * uHw / uFocal) + uUp * (ndc.y * uHh / uFocal) + uFwd;
  float rayScale = length(rayVec);
  vec3 rayDir = rayVec / rayScale;

  // March up to the hit surface (or 420 world units through sky/horizon).
  float surfDist = (z0 >= uFar * 0.96) ? 420.0 : min(z0 * rayScale, 460.0);

  // Intersect the camera ray with the atmospheric fog slab (Q.z <= fogCeil)
  // so all 12 steps concentrate inside the fog, tree-canopy shafts, and
  // interactive wake layer instead of wasting steps in empty high air!
  float fogCeil = max(uMistTop + 46.0, uHasSpot > 0.5 ? uSpotPos.z + 24.0 : -1e9);
  float tBegin = max(uNear * rayScale, 14.0);
  float tEnd = surfDist;
  if (rayDir.z < -1e-4) {
    float tEnter = (fogCeil - uEye.z) / rayDir.z;
    tBegin = max(tBegin, tEnter);
  } else if (rayDir.z > 1e-4) {
    float tExit = (fogCeil - uEye.z) / rayDir.z;
    tEnd = min(tEnd, tExit);
  } else if (uEye.z > fogCeil) {
    oVol = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }
  float span = max(0.0, tEnd - tBegin);
  if (span < 1.5) {
    oVol = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  // Dusk/night/dawn drive: mistAmt ~0.18 at midday stays whisper-subtle;
  // rises smoothly to atmospheric valley mist from dusk through night to dawn
  // without washing out deep night contrast.
  float volK = smoothstep(0.20, 0.52, uMistAmt);
  float baseSigma = (0.00025 + 0.0092 * volK);
  float cosSun = dot(rayDir, uSunDir);
  float sunPhase = mix(0.34, 1.0, clamp(hgPhase(cosSun, 0.56) * 1.55, 0.0, 1.75));
  float sunLum = dot(uSunCol, vec3(0.299, 0.587, 0.114));
  vec3 ambFog = mix(uMistCol * (1.0 / 255.0), uAmbient * 0.55 + uFogCol * (0.45 / 255.0), 0.38);

  const int STEPS = 8;
  float dt = span / float(STEPS);
  float jitter = fract(ign(gl_FragCoord.xy) + uJitter);
  float T = 1.0;
  vec3 scatter = vec3(0.0);

  for (int i = 0; i < STEPS; i++) {
    float t = tBegin + (float(i) + jitter) * dt;
    vec3 Q = uEye + rayDir * t;

    // Optional volumetric spotlight cone (e.g. Tideglass summit lighthouse beam):
    // evaluated even above the low valley fog slab so high summit beacons sweep cleanly!
    if (uHasSpot > 0.5) {
      vec3 sv = Q - uSpotPos;
      float sd = length(sv);
      if (sd > 2.0 && sd < uSpotRange) {
        vec3 sdir = sv / sd;
        float align = dot(sdir, uSpotDir);
        if (align > uSpotCos) {
          float cone = smoothstep(uSpotCos, min(0.999, uSpotCos + 0.045), align);
          float fall = 1.0 - sd / uSpotRange;
          float beam = cone * fall * fall;
          scatter += T * uSpotCol * (beam * 0.0085 * dt);
        }
      }
    }

    // Height-layered valley mist: thickest near ground & river (Q.z <= uMistTop + 10),
    // tapering cleanly through the tree canopies so treetops poke out of the mist.
    float hRel = Q.z - uMistTop;
    float hLayer = exp(-max(0.0, hRel) / max(15.0, uMistDepth * 1.75));
    float lowRibbon = smoothstep(20.0, -3.0, hRel);
    float hDensity = hLayer * (0.42 + 1.05 * lowRibbon);
    if (hDensity < 0.015) continue;

    // Interactive wakes: part the mist where player/fires/spells pass and swirl
    // the 3D noise coordinates tangentially along moving wakes!
    float wakePart = 1.0;
    float rimPile = 0.0;
    vec2 swirlOff = vec2(0.0);
    for (int w = 0; w < 12; w++) {
      if (w >= uWakeCount) break;
      vec4 wp = uWakePos[w];
      vec2 d = Q.xy - wp.xy;
      float rr = wp.z * 1.5;
      float d2 = dot(d, d);
      if (d2 >= rr * rr) continue;
      float dist = sqrt(d2);
      float u = clamp(dist / max(wp.z, 1.0), 0.0, 1.5);
      // Hollow out the center of the wake/fire dome.
      float clearK = (1.0 - smoothstep(0.12, 1.02, u)) * wp.w;
      wakePart *= (1.0 - clearK * 0.88);
      // Swirling rim crest + tangential vortex curl around moving wakes.
      vec2 vel = uWakeVel[w];
      float speed = length(vel);
      float ring = exp(-((u - 0.94) * (u - 0.94)) * 6.5) * wp.w;
      if (speed > 0.05) {
        vec2 perp = dist > 0.1 ? vec2(-d.y, d.x) / dist : vec2(0.0);
        swirlOff += (vel * 14.0 + perp * (speed * 12.0)) * ring;
        rimPile += ring * min(0.85, speed * 0.5);
      } else {
        vec2 perp = dist > 0.1 ? vec2(-d.y, d.x) / dist : vec2(0.0);
        swirlOff += perp * (ring * 6.5);
      }
    }

    float n3 = fogNoise3D(Q + vec3(swirlOff, 0.0), uTime);
    float sigma = baseSigma * hDensity * n3 * (wakePart + rimPile);
    if (sigma < 1e-5) continue;

    // 1. Ambient valley mist illumination (subtle cool twilight/moon mist over river & woods)
    vec3 stepLight = ambFog * (0.20 + 0.32 * volK);

    // 2. Real 3D shadow-map volumetric sun/moon shafts
    if (sunLum > 0.03) {
      float sVis = sampleSunShadowVol(Q);
      stepLight += uSunCol * (sVis * sunPhase * (0.75 + 1.35 * volK));
    }

    // 3. Real 3D volumetric campfire & torch light cones
    for (int p = 0; p < 4; p++) {
      if (p >= uPtCount) break;
      vec3 lv = uPtPos[p] - Q;
      float ld2 = dot(lv, lv);
      if (ld2 >= uPtPrm[p].z) continue;
      float ld = sqrt(ld2);
      float lu = 1.0 - ld * uPtPrm[p].y;
      float atten = uPtPrm[p].x * lu * lu;
      if (atten <= 0.005) continue;
      float pVis = (p == 0) ? samplePtShadowVol(Q) : 1.0;
      float pPhase = 0.45 + 0.55 * clamp(hgPhase(dot(rayDir, lv / max(ld, 0.1)), 0.35) * 2.0, 0.0, 1.5);
      stepLight += uPtCol[p] * (atten * pVis * pPhase * (0.78 + 0.85 * volK));
    }

    float stepT = exp(-sigma * dt);
    scatter += T * stepLight * (1.0 - stepT);
    T *= stepT;
    if (T < 0.25) break;
  }

  oVol = vec4(clamp(scatter, 0.0, 1.0), clamp(T, 0.38, 1.0));
}
`;

// Separable 9-tap depth-aware Gaussian blur + optional temporal reprojection resolve (on V pass)
// for the half-res volumetric fog buffer (smooths 8-step jitter into ~48-step cinematic mist).
const VOL_BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uVol;
uniform sampler2D uPrevVol;
uniform sampler2D uDepthMap;
uniform vec2 uDstSize;
uniform vec2 uStep;
uniform float uNear;
uniform float uFar;
uniform float uTemporal;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform vec3 uPrevEye;
uniform vec3 uPrevRight;
uniform vec3 uPrevUp;
uniform vec3 uPrevFwd;
uniform float uPrevFocal;
uniform float uPrevHw;
uniform float uPrevHh;
out vec4 oVol;

float viewZ(vec2 uuv) {
  float t = 1.0 - texture(uDepthMap, uuv).r;
  return 1.0 / (t * (1.0 / uNear - 1.0 / uFar) + 1.0 / uFar);
}

void main() {
  vec2 fullSz = vec2(textureSize(uDepthMap, 0));
  vec2 uv = gl_FragCoord.xy / uDstSize;
  vec2 cRef = (floor(clamp(uv * fullSz, vec2(0.0), fullSz - 1.0)) + 0.5) / fullSz;
  float z0 = viewZ(cRef);
  vec4 center = texelFetch(uVol, ivec2(gl_FragCoord.xy), 0);
  vec4 acc = center;
  vec4 mn = center;
  vec4 mx = center;
  float wTot = 1.0;
  for (int i = -4; i <= 4; i++) {
    if (i == 0) continue;
    vec2 sPx = clamp(floor(gl_FragCoord.xy) + uStep * float(i), vec2(0.0), uDstSize - 1.0);
    vec2 sUv = (sPx + 0.5) / uDstSize;
    vec2 refUv = (floor(clamp(sUv * fullSz, vec2(0.0), fullSz - 1.0)) + 0.5) / fullSz;
    float z1 = viewZ(refUv);
    float dzW = exp(-abs(z1 - z0) / max(10.0, z0 * 0.14));
    float fi = float(i);
    float spW = exp(-(fi * fi) * 0.16);
    float w = spW * dzW;
    vec4 sv = texelFetch(uVol, ivec2(sPx), 0);
    acc += sv * w;
    if (abs(i) <= 2 && w > 0.15) {
      mn = min(mn, sv);
      mx = max(mx, sv);
    }
    wTot += w;
  }
  vec4 cur = acc / wTot;

  // Temporal reprojection on V pass: smoothly accumulate fog & volumetric shafts across frames.
  if (uTemporal > 0.5) {
    float rz = min(z0, 360.0);
    vec2 ndc = cRef * 2.0 - 1.0;
    vec3 P = uEye + (uRight * (ndc.x * uHw / uFocal) + uUp * (ndc.y * uHh / uFocal) + uFwd) * rz;
    vec3 pd = P - uPrevEye;
    float pz = dot(pd, uPrevFwd);
    if (pz > uNear) {
      vec2 pUv = vec2(dot(pd, uPrevRight) * uPrevFocal / uPrevHw, dot(pd, uPrevUp) * uPrevFocal / uPrevHh) / pz * 0.5 + 0.5;
      if (pUv.x > 0.005 && pUv.x < 0.995 && pUv.y > 0.005 && pUv.y < 0.995) {
        vec4 hist = texture(uPrevVol, pUv);
        vec4 slack = vec4(0.05, 0.05, 0.05, 0.06);
        hist = clamp(hist, mn - slack, mx + slack);
        cur = mix(cur, hist, 0.78);
      }
    }
  }
  oVol = cur;
}
`;

// Phase 2 + G-Buffer post: crisp scene + bilateral GTAO/SSGI upsample + SSR + 3D volumetric fog/rays + blurred HDR bloom + vignette + grain
const COMP_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uNormalMap;
uniform sampler2D uDepthMap;
uniform sampler2D uAoGi;
uniform sampler2D uVol;
uniform float uPostBloom;
uniform float uPostVig;
uniform float uPostGrain;
uniform float uPostSeed;
uniform float uHasGodRays;
uniform vec2 uSunUv;
uniform float uDebugView;
uniform float uQuality;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform float uFar;
uniform float uNear;
out vec4 oCol;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float ign(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}

// Window depth (custom projection) back to linear view Z (world units).
float viewZ(vec2 uuv) {
  float t = 1.0 - texture(uDepthMap, uuv).r;
  return 1.0 / (t * (1.0 / uNear - 1.0 / uFar) + 1.0 / uFar);
}

vec3 worldPosAt(vec2 uuv, float z) {
  vec2 ndc = uuv * 2.0 - 1.0;
  return uEye + (uRight * (ndc.x * uHw / uFocal) + uUp * (ndc.y * uHh / uFocal) + uFwd) * z;
}

vec3 projectWorld(vec3 wp) {
  vec3 d = wp - uEye;
  float z = dot(d, uFwd);
  float cx = dot(d, uRight) * uFocal / uHw;
  float cy = dot(d, uUp) * uFocal / uHh;
  return vec3((cx / z) * 0.5 + 0.5, (cy / z) * 0.5 + 0.5, z);
}

void main() {
  vec2 sz = vec2(textureSize(uScene, 0));
  vec2 aoSz = vec2(textureSize(uAoGi, 0));
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy / sz;
  vec4 sc = texelFetch(uScene, px, 0);
  vec4 gN = texelFetch(uNormalMap, px, 0);
  vec3 rgb = sc.rgb;

  float z0 = viewZ(uv);
  float d0 = clamp(z0 / uFar, 0.0, 1.0);
  float mat = gN.a;
  bool hasGeom = mat > 0.01 && d0 > 0.003 && d0 < 0.96;

  vec3 N = vec3(0.0);
  float aoF = 1.0;
  vec3 giCol = vec3(0.0);
  vec3 ssrCol = vec3(0.0);
  float ssrWeight = 0.0;

  if (hasGeom) {
    vec3 P = worldPosAt(uv, z0);
    vec3 V = normalize(uEye - P);
    vec3 nRaw = gN.rgb * 2.0 - 1.0;
    float nl = length(nRaw);
    N = nl > 1e-4 ? nRaw / nl : V;
    if (dot(N, V) < 0.0) N = -N;

    // --- 3×3 Joint Bilateral Depth + Normal Upsample of Half-Res GTAO & SSGI ---
    bool useAo = uQuality > 0.5 || (uDebugView > 3.5 && uDebugView < 5.5);
    bool useGi = uQuality > 1.5 || (uDebugView > 4.5 && uDebugView < 5.5);
    if (useAo) {
      vec2 baseAo = floor(uv * aoSz);
      vec4 accAoGi = vec4(0.0);
      float wTot = 0.0;
      for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
          vec2 aoPx = clamp(baseAo + vec2(float(dx), float(dy)), vec2(0.0), aoSz - 1.0);
          vec2 aoUv = (aoPx + 0.5) / aoSz;
          vec2 refPx = floor(clamp(aoUv * sz, vec2(0.0), sz - 1.0)) + 0.5;
          vec2 refUv = refPx / sz;
          vec4 rN = texture(uNormalMap, refUv);
          if (rN.a <= 0.01) continue;
          float zN = viewZ(refUv);
          vec3 nS = normalize(rN.rgb * 2.0 - 1.0);
          float dzW = exp(-abs(zN - z0) / max(1.8, z0 * 0.045));
          float dnW = pow(max(dot(N, nS), 0.0), 6.0);
          float spW = (dx == 0 && dy == 0) ? 1.0 : ((dx == 0 || dy == 0) ? 0.65 : 0.40);
          float w = spW * dzW * (0.04 + 0.96 * dnW);
          accAoGi += texelFetch(uAoGi, ivec2(aoPx), 0) * w;
          wTot += w;
        }
      }
      if (wTot > 1e-4) {
        vec4 up = accAoGi / wTot;
        giCol = useGi ? up.rgb : vec3(0.0);
        aoF = mat > 0.08 ? up.a : 1.0;
      }
    }

    // --- Screen-Space Reflections (SSR) on water & glossy/wet surfaces ---
    bool useSsr = uQuality > 0.5 || (uDebugView > 5.5 && uDebugView < 6.5);
    if (useSsr && mat > 0.24) {
      float reflStrength = clamp((mat - 0.18) / 0.82, 0.0, 1.0);
      vec3 R = reflect(-V, N);
      if (dot(R, N) > 0.0) {
        float maxDist = 180.0;
        float tPrev = 0.0;
        float tCur = 1.5 + ign(gl_FragCoord.xy + vec2(11.3, 47.9)) * 2.5;
        vec2 hitUv = vec2(0.0);
        bool hit = false;
        for (int s = 0; s < 20; s++) {
          vec3 q = projectWorld(P + R * tCur);
          if (q.z <= uNear || q.z >= uFar || q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) break;
          vec2 qPx = floor(clamp(q.xy * sz, vec2(0.0), sz - 1.0)) + 0.5;
          float sceneZ = viewZ(qPx / sz);
          float dt = tCur - tPrev;
          float dz = q.z - sceneZ;
          if (dz > 0.0 && dz < max(4.5, dt * 2.4) && sceneZ < uFar * 0.95) {
            float lo = tPrev, hi = tCur;
            for (int b = 0; b < 3; b++) {
              float mid = 0.5 * (lo + hi);
              vec3 qm = projectWorld(P + R * mid);
              vec2 mPx = floor(clamp(qm.xy * sz, vec2(0.0), sz - 1.0)) + 0.5;
              if (qm.z > viewZ(mPx / sz)) hi = mid;
              else lo = mid;
            }
            hitUv = projectWorld(P + R * hi).xy;
            tCur = hi;
            hit = true;
            break;
          }
          tPrev = tCur;
          tCur += 2.2 + float(s) * 0.72;
          if (tCur > maxDist) break;
        }
        if (hit && hitUv.x >= 0.0 && hitUv.x <= 1.0 && hitUv.y >= 0.0 && hitUv.y <= 1.0) {
          float edge = smoothstep(0.0, 0.08, min(min(hitUv.x, 1.0 - hitUv.x), min(hitUv.y, 1.0 - hitUv.y)));
          float distFade = 1.0 - smoothstep(0.65, 1.0, tCur / maxDist);
          float fresnel = 0.28 + 0.72 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
          // Smooth water stays crisp (LOD 0); glossy/wet surfaces sample mip-softened reflections.
          float ssrLod = (1.0 - reflStrength) * 2.2;
          ssrCol = textureLod(uScene, hitUv, ssrLod).rgb + texture(uBloom, hitUv).rgb * 0.65;
          ssrWeight = edge * distFade * fresnel * reflStrength;
        }
      }
    }

    rgb = rgb * aoF + giCol * (0.14 + 0.86 * sc.rgb) * 0.34;
    rgb = mix(rgb, ssrCol, ssrWeight * 0.78);
  }

  // Depth-aware bilateral upsample of half-res 3D volumetric fog & light shafts.
  vec4 volSample = vec4(0.0, 0.0, 0.0, 1.0);
  if (uQuality > 1.5 || (uDebugView > 7.5 && uDebugView < 8.5)) {
    volSample = texture(uVol, uv);
    vec2 volSz = vec2(textureSize(uVol, 0));
    vec2 baseV = floor(uv * volSz);
    vec4 vAcc = vec4(0.0);
    float vW = 0.0;
    for (int dy = -1; dy <= 1; dy++) {
      for (int dx = -1; dx <= 1; dx++) {
        vec2 vPx = clamp(baseV + vec2(float(dx), float(dy)), vec2(0.0), volSz - 1.0);
        vec2 vUv = (vPx + 0.5) / volSz;
        vec2 refUv = (floor(clamp(vUv * sz, vec2(0.0), sz - 1.0)) + 0.5) / sz;
        float zN = viewZ(refUv);
        float dzW = exp(-abs(zN - z0) / max(10.0, z0 * 0.14));
        float spW = (dx == 0 && dy == 0) ? 1.0 : ((dx == 0 || dy == 0) ? 0.65 : 0.40);
        float w = spW * dzW;
        vAcc += texelFetch(uVol, ivec2(vPx), 0) * w;
        vW += w;
      }
    }
    if (vW > 1e-4) volSample = vAcc / vW;
  }
  vec3 volScatter = volSample.rgb;
  float volT = volSample.a;

  vec3 bl = texture(uBloom, uv).rgb * uPostBloom * 1.15;

  // A3: subtle 6-tap screen-space volumetric god-rays toward projected sun UV (when sun in view)
  vec3 rays = vec3(0.0);
  if (uHasGodRays > 0.5 && (uPostBloom > 0.05 || (uDebugView > 7.5 && uDebugView < 8.5))) {
    vec2 stepUv = (uSunUv - uv) * 0.11;
    vec2 p = uv;
    float decay = 0.72;
    for (int i = 0; i < 6; i++) {
      p += stepUv;
      rays += texture(uBloom, clamp(p, 0.0, 1.0)).rgb * decay;
      decay *= 0.74;
    }
    bl += rays * (uPostBloom * 0.14);
  }

  // Debug / G-Buffer pass isolation:
  // 1 scene · 2 depth · 3 normal · 4 ao · 5 gi · 6 ssr · 7 bloom · 8 rays · 9 shadow
  if (uDebugView > 0.5) {
    if (uDebugView < 1.5) { oCol = vec4(sc.rgb, 1.0); return; }
    float g = (sc.a > 0.5 && d0 < 0.995) ? clamp(1.0 - d0, 0.0, 1.0) : 0.0;
    if (uDebugView < 2.5) { oCol = vec4(vec3(g), 1.0); return; }
    if (uDebugView < 3.5) { oCol = vec4(hasGeom ? N * 0.5 + 0.5 : vec3(0.0), 1.0); return; }
    if (uDebugView < 4.5) { oCol = vec4(vec3(aoF), 1.0); return; }
    if (uDebugView < 5.5) { oCol = vec4(clamp(giCol * 2.2, 0.0, 1.0), 1.0); return; }
    if (uDebugView < 6.5) { oCol = vec4(clamp(ssrCol * ssrWeight, 0.0, 1.0), 1.0); return; }
    if (uDebugView < 7.5) { oCol = vec4(texture(uBloom, uv).rgb, 1.0); return; }
    if (uDebugView < 8.5) { oCol = vec4(clamp(volScatter * 2.4 + rays * 1.5, 0.0, 1.0), 1.0); return; }
    // 9 shadow view is painted on the world in the tri shader; empty customBackdrop becomes white.
    oCol = vec4(mix(vec3(1.0), sc.rgb, sc.a), 1.0);
    return;
  }

  // Apply 3D volumetric fog transmittance & in-scattering on geometry + sky.
  if (sc.a > 0.01) {
    rgb = rgb * volT + volScatter;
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
  oGlow = vec4(vCol.rgb * min(vGlow * 1.5, 1.5), clamp(vCol.a * fall, 0.0, 1.0));
}
`;

// Single-draw-call GPU-instanced interactive meadow grass & riverbank reeds.
// Per-vertex local blade (aLocal.xyz, aTip), per-instance world tuft (aInstPos.xyz, aInstPrm = scale, yaw, kind).
// Animated directly in VS by traveling wind waves + live WakeField movement map (uWakePos/uWakeVel).
const GRASS_VS = `#version 300 es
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
uniform float uNear;
uniform float uFar;
uniform float uTime;
uniform float uWind;
uniform vec4 uWakePos[12];
uniform vec2 uWakeVel[12];
uniform int uWakeCount;
out vec3 vWorldPos;
out vec3 vNrm;
out vec3 vBase;
void main() {
  float sc = aInstPrm.x;
  float yaw = aInstPrm.y;
  float kind = aInstPrm.z;
  float c = cos(yaw), s = sin(yaw);
  // Reeds (kind > 0.5) grow taller and slimmer.
  vec3 loc = aLocal * vec3(kind > 0.5 ? 0.72 : 1.0, kind > 0.5 ? 0.72 : 1.0, kind > 0.5 ? 1.45 : 1.0) * sc;
  vec3 wp = aInstPos + vec3(loc.x * c - loc.y * s, loc.x * s + loc.y * c, loc.z);

  float bend = aTip * aTip;
  if (bend > 0.001) {
    // Traveling wind gust wave across the meadow.
    float gust = 0.65 + 0.35 * sin(uTime * 1.9 + aInstPos.x * 0.045 + aInstPos.y * 0.032);
    float flt = sin(uTime * 3.4 + aInstPos.x * 0.11 - aInstPos.y * 0.09) * 0.35;
    vec2 sway = vec2(uWind * (gust + flt), uWind * 0.42 * (gust - flt * 0.5));
    float dz = 0.0;
    // Live movement-map interaction: radial parting + directional push + underfoot flatten.
    for (int w = 0; w < 12; w++) {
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
  vec3 rootCol = kind > 0.5 ? vec3(62.0, 82.0, 40.0) : vec3(68.0, 92.0, 44.0);
  vec3 tipCol  = kind > 0.5 ? vec3(138.0, 146.0, 74.0) : vec3(134.0, 168.0, 78.0);
  vBase = mix(rootCol, tipCol, aTip) * tint;

  vec3 d = wp - uEye;
  float z = dot(d, uFwd);
  float cx = dot(d, uRight) * uFocal / uHw;
  float cy = dot(d, uUp) * uFocal / uHh;
  float cz = ((uFar + uNear) * z - 2.0 * uFar * uNear) / (uFar - uNear);
  gl_Position = vec4(cx, cy, cz, z);
}
`;

const GRASS_FS = `#version 300 es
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
uniform float uHasShadow;
uniform mat4 uLightVP;
uniform sampler2D uShadowMap;
uniform float uHasPtShadow;
uniform float uPtShadowRange;
uniform sampler2D uPtShadowMap;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oGlow;
layout(location = 2) out vec4 oNorm;

float unpackDepth(vec2 rg) {
  return rg.r + rg.g * (1.0 / 255.0);
}

float sampleShadow(vec3 wp, vec3 n) {
  if (uHasShadow < 0.5) return 1.0;
  vec4 lp = uLightVP * vec4(wp + n * 1.15, 1.0);
  vec3 p = lp.xyz * 0.5 + 0.5;
  if (p.x <= 0.01 || p.x >= 0.99 || p.y <= 0.01 || p.y >= 0.99 || p.z <= 0.0 || p.z >= 1.0) return 1.0;
  float d = unpackDepth(texture(uShadowMap, p.xy).rg);
  float vis = (p.z - 0.004 <= d) ? 1.0 : 0.0;
  float edge = smoothstep(0.01, 0.10, min(min(p.x, 1.0 - p.x), min(p.y, 1.0 - p.y)));
  return mix(1.0, vis, edge);
}

float samplePtShadow(vec3 wp, vec3 n) {
  if (uHasPtShadow < 0.5) return 1.0;
  vec3 v = (wp + n * 1.1) - uPtPos[0];
  float dist = length(v);
  if (dist < 14.5 || dist >= uPtShadowRange) return 1.0;
  float ax = abs(v.x), ay = abs(v.y);
  vec2 tile;
  float uCoord, vCoord;
  if (ax >= ay) {
    if (v.x >= 0.0) { tile = vec2(0.0, 0.0); uCoord = v.y / ax; vCoord = v.z / ax; }
    else            { tile = vec2(0.5, 0.0); uCoord = -v.y / ax; vCoord = v.z / ax; }
  } else {
    if (v.y >= 0.0) { tile = vec2(0.0, 0.5); uCoord = -v.x / ay; vCoord = v.z / ay; }
    else            { tile = vec2(0.5, 0.5); uCoord = v.x / ay; vCoord = v.z / ay; }
  }
  if (abs(vCoord) >= 0.98) return 1.0;
  vec2 localUv = clamp(vec2(uCoord, vCoord) * 0.5 + 0.5, 0.015, 0.985);
  float cur = dist / uPtShadowRange;
  float d = unpackDepth(texture(uPtShadowMap, tile + localUv * 0.5).rg);
  float vis = (cur - 0.014 <= d) ? 1.0 : 0.0;
  return mix(1.0, vis, 1.0 - smoothstep(0.84, 1.0, cur));
}

void main() {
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
    float u = 1.0 - d * uPtPrm[i].y;
    float atten = uPtPrm[i].x * u * sqrt(u);
    if (atten <= 0.001) continue;
    float pd = d > 0.000001 ? max(dot(l, n) / d, 0.0) : 1.0;
    float ptRaw = i == 0 ? samplePtShadow(vWorldPos, n) : 1.0;
    float ptVis = i == 0 ? mix(0.22, 1.0, ptRaw) : 1.0;
    if (i == 0) dbgPtRaw = ptRaw;
    acc += uPtCol[i] * (atten * (0.45 + 0.55 * pd) * ptVis);
  }
  float h = n.z * 0.5 + 0.5;
  vec3 amb = mix(uGround, uAmbient, h);
  vec3 fill = uHasFill > 0.5 ? uFillCol * max(dot(n, uFillDir), 0.0) : vec3(0.0);
  vec3 light = amb + uSunCol * sunF + fill + acc;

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
  oGlow = vec4(0.0, 0.0, 0.0, 1.0);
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

export interface PortMistUniforms {
  amount: number;
  top: number;
  depth: number;
  col: [number, number, number];
  clearings?: ReadonlyArray<{ x: number; y: number; r: number; strength: number; vx?: number; vy?: number }>;
}

export interface PortRenderer {
  clear(alpha?: number): void;
  setSize(w: number, h: number): void;
  setCam(cam: CamUniforms): void;
  setRig(rig: RigUniforms | null): void;
  setFog(start: number, end: number, col: [number, number, number]): void;
  setMist?(mist: PortMistUniforms | null): void;
  setSpot?(spot: PortSpotUniforms | null): void;
  setGrade(lut: Uint8Array | null, sat: number): void;
  setTime?(sec: number): void;
  upload(key: string, rig: RigUniforms | null, group: { triCount: number } & PortAttribs, stream: boolean): void;
  /** Reset streaming group counts at frame start without releasing buffers. */
  resetStream(): void;
  drawStatic(): void;
  drawStream(): void;
  drawSky(sky: PortSkyUniforms): void;
  /** Draw GPU-instanced interactive grass tufts in 1 draw call (uploaded only when `version` changes). */
  drawGrass?(data: Float32Array, count: number, version: number, wind: number): void;
  /** Draw Z-buffered 3D camera-facing billboards (fireflies, ground fog wisps) into the scene FBO. */
  drawBillboards?(items: readonly PortBillboard[]): void;
  /** Finalize enhanced FBO pipeline (blur bloom + SSAO + god-rays + vignette/grain to default framebuffer). */
  present?(post: PortPostUniforms | null): void;
  /** Isolated pipeline pass for the tri programs (shadow-on-world reads it). */
  setDebugView(v: number): void;
  /** Whether the last static/stream draws ran real shadow maps. */
  shadowsActive(): boolean;
  /** Exact GL draw calls issued during the current/last frame. */
  drawCalls(): number;
  /** Hardware GPU frame time in ms (via EXT_disjoint_timer_query_webgl2), or null if unsupported. */
  gpuMs(): number | null;
}

const PORT_ATTRS = ["aPos", "aCtr", "aNrm", "aCol", "aPreA", "aPreB", "aMist", "aFlags", "aEmit"] as const;
const SUN_SHADOW_SIZE = 1024;
const PT_SHADOW_SIZE = 512;
// Precomputed indexed uniform names (zero per-frame template string allocations).
const U_PT_POS = Array.from({ length: 16 }, (_, i) => `uPtPos[${i}]`);
const U_PT_COL = Array.from({ length: 16 }, (_, i) => `uPtCol[${i}]`);
const U_PT_PRM = Array.from({ length: 16 }, (_, i) => `uPtPrm[${i}]`);
const U_WAKE_POS = Array.from({ length: 12 }, (_, i) => `uWakePos[${i}]`);
const U_WAKE_VEL = Array.from({ length: 12 }, (_, i) => `uWakeVel[${i}]`);
const CLEAR_ZERO = new Float32Array([0, 0, 0, 0]);

/** Build column-major orthographic light VP matrix centered on the camera's visible ground focus. */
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

  // Focus box on the camera's ground intersection (top-down / 3/4 views) so shadows
  // cover the entire screen from foreground to upper horizon without fading out.
  const focusDist = cam.fwd[2] < -0.05
    ? Math.max(140, Math.min(290, cam.eye[2] / Math.max(0.25, -cam.fwd[2])))
    : 180;
  const cx = cam.eye[0] + cam.fwd[0] * focusDist;
  const cy = cam.eye[1] + cam.fwd[1] * focusDist;
  const cz = cam.eye[2] + cam.fwd[2] * focusDist;
  const half = 320;
  const halfZ = 340;
  const invH = 1 / half;
  const invZ = 1 / halfZ;

  // Snap center to shadow texel grid to prevent shimmering while camera moves.
  const texelWorld = (2 * half) / SUN_SHADOW_SIZE;
  const tx = -Math.round((rx * cx + ry * cy + rz * cz) / texelWorld) * texelWorld;
  const ty = -Math.round((ux * cx + uy * cy + uz * cz) / texelWorld) * texelWorld;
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
  let aoGiProg: GLProgram | null = null;
  let aoGiBlurProg: GLProgram | null = null;
  let volProg: GLProgram | null = null;
  let volBlurProg: GLProgram | null = null;
  let grassProg: GLProgram | null = null;
  let compProg: GLProgram | null = null;
  let bbProg: GLProgram | null = null;
  let shadowPosLoc = -1;
  let ptShadowPosLoc = -1;
  let bbLocs = { aPos: -1, aUv: -1, aCol: -1, aGlow: -1 };
  let bbBufs: { pos: GLBuffer | null; uv: GLBuffer | null; col: GLBuffer | null; glow: GLBuffer | null } = {
    pos: null, uv: null, col: null, glow: null,
  };
  let grassLocs = { aLocal: -1, aTip: -1, aInstPos: -1, aInstPrm: -1 };
  let grassTemplateBuf: GLBuffer | null = null;
  let grassTipBuf: GLBuffer | null = null;
  let grassInstBuf: GLBuffer | null = null;
  let grassUploadedVersion = -1;
  const GRASS_VERTS = 12;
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

    aoGiProg = gl.createProgram()!;
    compileInto(aoGiProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "aogi vs");
    compileInto(aoGiProg, gl.FRAGMENT_SHADER, AOGI_FS, "aogi fs");
    link(aoGiProg, "aogi");

    aoGiBlurProg = gl.createProgram()!;
    compileInto(aoGiBlurProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "aogi blur vs");
    compileInto(aoGiBlurProg, gl.FRAGMENT_SHADER, AOGI_BLUR_FS, "aogi blur fs");
    link(aoGiBlurProg, "aogi blur");

    volProg = gl.createProgram()!;
    compileInto(volProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "vol vs");
    compileInto(volProg, gl.FRAGMENT_SHADER, VOL_FS, "vol fs");
    link(volProg, "vol");

    volBlurProg = gl.createProgram()!;
    compileInto(volBlurProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "vol blur vs");
    compileInto(volBlurProg, gl.FRAGMENT_SHADER, VOL_BLUR_FS, "vol blur fs");
    link(volBlurProg, "vol blur");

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

    grassProg = gl.createProgram()!;
    compileInto(grassProg, gl.VERTEX_SHADER, GRASS_VS, "grass vs");
    compileInto(grassProg, gl.FRAGMENT_SHADER, GRASS_FS, "grass fs");
    link(grassProg, "grass");
    grassLocs = {
      aLocal: gl.getAttribLocation(grassProg, "aLocal"),
      aTip: gl.getAttribLocation(grassProg, "aTip"),
      aInstPos: gl.getAttribLocation(grassProg, "aInstPos"),
      aInstPrm: gl.getAttribLocation(grassProg, "aInstPrm"),
    };
    // Static 4-blade crossed grass tuft template (12 verts, uploaded once).
    const blades: ReadonlyArray<[number, number, number, number]> = [
      [0.0, 0.58, 1.5, 5.4],
      [1.42, 0.52, 1.8, 6.4],
      [2.85, 0.56, 1.4, 4.8],
      [4.45, 0.50, 1.7, 5.9],
    ];
    const gPos = new Float32Array(GRASS_VERTS * 3);
    const gTip = new Float32Array(GRASS_VERTS);
    for (let b = 0; b < blades.length; b++) {
      const [ang, hw, splay, h] = blades[b];
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const ox = ca * 0.55, oy = sa * 0.55;
      const px = -sa * hw, py = ca * hw;
      const o = b * 9;
      gPos[o] = ox - px; gPos[o + 1] = oy - py; gPos[o + 2] = -0.2;
      gPos[o + 3] = ox + px; gPos[o + 4] = oy + py; gPos[o + 5] = -0.2;
      gPos[o + 6] = ox + ca * splay; gPos[o + 7] = oy + sa * splay; gPos[o + 8] = h;
      gTip[b * 3] = 0; gTip[b * 3 + 1] = 0; gTip[b * 3 + 2] = 1;
    }
    grassTemplateBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, grassTemplateBuf);
    gl.bufferData(gl.ARRAY_BUFFER, gPos, gl.STATIC_DRAW);
    grassTipBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, grassTipBuf);
    gl.bufferData(gl.ARRAY_BUFFER, gTip, gl.STATIC_DRAW);
    grassInstBuf = gl.createBuffer();
  }

  // Cached uniform location lookups (eliminates 150+ JS->GL string lookups per frame).
  const uCache = new Map<GLProgram, Map<string, GLUniformLocation | null>>();
  const u = (p: GLProgram, n: string): GLUniformLocation | null => {
    let m = uCache.get(p);
    if (!m) {
      m = new Map();
      uCache.set(p, m);
    }
    let loc = m.get(n);
    if (loc === undefined) {
      loc = gl.getUniformLocation(p, n);
      m.set(n, loc);
    }
    return loc;
  };
  const size = { w: 0, h: 0 };
  const camU: CamUniforms = {
    eye: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, 1],
    focal: 1, hw: 1, hh: 1, near: 1, far: 2,
  };
  const prevCamU: CamUniforms = {
    eye: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, 1],
    focal: 1, hw: 1, hh: 1, near: 1, far: 2,
  };
  const clearColBuf = new Float32Array([clearCol[0] / 255, clearCol[1] / 255, clearCol[2] / 255, 1]);
  let frameIdx = 0;
  let aoHistIdx = 0;
  let volHistIdx = 0;
  let hasAoHist = false;
  let hasVolHist = false;
  let fog = { start: 0, end: 1, col: [0, 0, 0] as [number, number, number] };
  let mistU: PortMistUniforms | null = null;
  let spotU: PortSpotUniforms | null = null;
  let lastRig: RigUniforms | null = null;
  let gradeSat = 1;
  let gradeMax = 255;
  let hasGrade = false;
  let timeSec = 0;
  let lastSunDir: [number, number, number] = [0, 0, 1];
  let lastSunCol: [number, number, number] = [0, 0, 0];
  let lastAmbient: [number, number, number] = [0.25, 0.28, 0.35];
  let lastVolPts: Array<{ pos: [number, number, number]; col: [number, number, number]; prm: [number, number, number] }> = [];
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
  // G-Buffer world normal (RGB = N*0.5+0.5) + material reflectivity tag (A).
  let gNormalTex: GLTexture | null = null;
  // Scene depth as a sampleable texture (DEPTH_COMPONENT24) instead of a
  // renderbuffer: GTAO, SSGI and SSR need full-precision depth.
  let sceneDepthTex: GLTexture | null = null;
  let blurAFbo: GLFramebuffer | null = null;
  let blurATex: GLTexture | null = null;
  let blurBFbo: GLFramebuffer | null = null;
  let blurBTex: GLTexture | null = null;
  let aoGiFbo: GLFramebuffer | null = null;
  let aoGiTex: GLTexture | null = null;
  let aoGiBlurFbo: GLFramebuffer | null = null;
  let aoGiBlurTex: GLTexture | null = null;
  // Double-buffered temporal history FBOs for GTAO/SSGI and 3D Volumetric Fog.
  let aoGiHistFbo: [GLFramebuffer | null, GLFramebuffer | null] = [null, null];
  let aoGiHistTex: [GLTexture | null, GLTexture | null] = [null, null];
  let volFbo: GLFramebuffer | null = null;
  let volTex: GLTexture | null = null;
  let volBlurFbo: GLFramebuffer | null = null;
  let volBlurTex: GLTexture | null = null;
  let volHistFbo: [GLFramebuffer | null, GLFramebuffer | null] = [null, null];
  let volHistTex: [GLTexture | null, GLTexture | null] = [null, null];

  // Real draw-call counter and async hardware GPU timer (EXT_disjoint_timer_query_webgl2).
  let frameDrawCalls = 0;
  const drawTriArrays = (first: number, count: number): void => {
    frameDrawCalls++;
    gl.drawArrays(gl.TRIANGLES, first, count);
  };
  const timerExt = (
    wantEnhanced &&
    gl.getExtension &&
    gl.createQuery &&
    gl.beginQuery &&
    gl.endQuery &&
    gl.getQueryParameter &&
    gl.getParameter &&
    gl.QUERY_RESULT !== undefined &&
    gl.QUERY_RESULT_AVAILABLE !== undefined
      ? (gl.getExtension("EXT_disjoint_timer_query_webgl2") as GLTimerQueryExt | null)
      : null
  );
  const pendingQueries: GLQuery[] = [];
  let activeQuery: GLQuery | null = null;
  let lastGpuMs: number | null = null;

  const pollGpuQueries = (): void => {
    if (!timerExt || !gl.getQueryParameter || !gl.getParameter || !gl.deleteQuery) return;
    const disjoint = Boolean(gl.getParameter(timerExt.GPU_DISJOINT_EXT));
    while (pendingQueries.length > 0) {
      const q = pendingQueries[0];
      const avail = Boolean(gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE!));
      if (!avail) break;
      pendingQueries.shift();
      if (!disjoint) {
        const ns = Number(gl.getQueryParameter(q, gl.QUERY_RESULT!));
        if (Number.isFinite(ns) && ns >= 0) {
          const ms = ns / 1e6;
          lastGpuMs = lastGpuMs === null ? ms : lastGpuMs + (ms - lastGpuMs) * 0.15;
        }
      }
      gl.deleteQuery(q);
    }
  };
  const beginGpuTimer = (): void => {
    if (!timerExt || !gl.createQuery || !gl.beginQuery) return;
    pollGpuQueries();
    if (activeQuery || pendingQueries.length >= 4) return;
    const q = gl.createQuery();
    if (!q) return;
    gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q);
    activeQuery = q;
  };
  const endGpuTimer = (): void => {
    if (!timerExt || !gl.endQuery || !activeQuery) return;
    gl.endQuery(timerExt.TIME_ELAPSED_EXT);
    pendingQueries.push(activeQuery);
    activeQuery = null;
  };
  let shadowFbo: GLFramebuffer | null = null;
  let shadowTex: GLTexture | null = null;
  let shadowDepth: GLRenderbuffer | null = null;
  let ptShadowFbo: GLFramebuffer | null = null;
  let ptShadowTex: GLTexture | null = null;
  let ptShadowDepth: GLRenderbuffer | null = null;
  const SCENE_BUFS = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2];

  const mkTex = (w: number, h: number, minFilter: GLenum, magFilter: GLenum = minFilter): GLTexture => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magFilter);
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
    if (gNormalTex) gl.deleteTexture(gNormalTex);
    if (sceneDepthTex) gl.deleteTexture(sceneDepthTex);
    if (blurAFbo) gl.deleteFramebuffer(blurAFbo);
    if (blurATex) gl.deleteTexture(blurATex);
    if (blurBFbo) gl.deleteFramebuffer(blurBFbo);
    if (blurBTex) gl.deleteTexture(blurBTex);
    if (aoGiFbo) gl.deleteFramebuffer(aoGiFbo);
    if (aoGiTex) gl.deleteTexture(aoGiTex);
    if (aoGiBlurFbo) gl.deleteFramebuffer(aoGiBlurFbo);
    if (aoGiBlurTex) gl.deleteTexture(aoGiBlurTex);
    for (let i = 0; i < 2; i++) {
      if (aoGiHistFbo[i]) gl.deleteFramebuffer(aoGiHistFbo[i]);
      if (aoGiHistTex[i]) gl.deleteTexture(aoGiHistTex[i]);
      if (volHistFbo[i]) gl.deleteFramebuffer(volHistFbo[i]);
      if (volHistTex[i]) gl.deleteTexture(volHistTex[i]);
    }
    if (volFbo) gl.deleteFramebuffer(volFbo);
    if (volTex) gl.deleteTexture(volTex);
    if (volBlurFbo) gl.deleteFramebuffer(volBlurFbo);
    if (volBlurTex) gl.deleteTexture(volBlurTex);
    hasAoHist = false;
    hasVolHist = false;

    fboW = w; fboH = h;
    blurW = Math.max(1, w >> 1);
    blurH = Math.max(1, h >> 1);

    sceneFbo = gl.createFramebuffer();
    // Mipmapped scene texture: base pixel uses texelFetch(LOD 0), SSR uses LOD 0,
    // and SSGI reads LOD 1.5 for smooth pre-filtered diffuse bounce.
    sceneTex = mkTex(w, h, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR);
    glowTex = mkTex(w, h, gl.LINEAR);
    gNormalTex = mkTex(w, h, gl.NEAREST);
    sceneDepthTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, glowTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, gNormalTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, sceneDepthTex, 0);
    gl.drawBuffers(SCENE_BUFS);
    const okScene = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    blurAFbo = gl.createFramebuffer();
    blurATex = mkTex(blurW, blurH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurAFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, blurATex, 0);

    blurBFbo = gl.createFramebuffer();
    blurBTex = mkTex(blurW, blurH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurBFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, blurBTex, 0);

    aoGiFbo = gl.createFramebuffer();
    aoGiTex = mkTex(blurW, blurH, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, aoGiTex, 0);

    aoGiBlurFbo = gl.createFramebuffer();
    aoGiBlurTex = mkTex(blurW, blurH, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiBlurFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, aoGiBlurTex, 0);

    for (let i = 0; i < 2; i++) {
      aoGiHistFbo[i] = gl.createFramebuffer();
      aoGiHistTex[i] = mkTex(blurW, blurH, gl.LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiHistFbo[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, aoGiHistTex[i], 0);
    }

    volFbo = gl.createFramebuffer();
    volTex = mkTex(blurW, blurH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, volFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, volTex, 0);

    volBlurFbo = gl.createFramebuffer();
    volBlurTex = mkTex(blurW, blurH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, volBlurFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, volBlurTex, 0);

    for (let i = 0; i < 2; i++) {
      volHistFbo[i] = gl.createFramebuffer();
      volHistTex[i] = mkTex(blurW, blurH, gl.LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER, volHistFbo[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, volHistTex[i], 0);
    }

    if (!shadowFbo) {
      shadowFbo = gl.createFramebuffer();
      shadowTex = mkTex(SUN_SHADOW_SIZE, SUN_SHADOW_SIZE, gl.NEAREST);
      shadowDepth = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, shadowTex, 0);
      gl.bindRenderbuffer(gl.RENDERBUFFER, shadowDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, SUN_SHADOW_SIZE, SUN_SHADOW_SIZE);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, shadowDepth);
    }

    if (!ptShadowFbo) {
      ptShadowFbo = gl.createFramebuffer();
      ptShadowTex = mkTex(PT_SHADOW_SIZE, PT_SHADOW_SIZE, gl.NEAREST);
      ptShadowDepth = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, ptShadowFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ptShadowTex, 0);
      gl.bindRenderbuffer(gl.RENDERBUFFER, ptShadowDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, PT_SHADOW_SIZE, PT_SHADOW_SIZE);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, ptShadowDepth);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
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
      lastRig = rig;
      lastSunDir = rig.sunDir;
      lastSunCol = rig.sunCol;
      lastAmbient = rig.ambient;
      lastVolPts = rig.pts.slice(0, 4);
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
        gl.uniform3f(u(portProg, U_PT_POS[i]), ...rig.pts[i].pos);
        gl.uniform3f(u(portProg, U_PT_COL[i]), ...rig.pts[i].col);
        gl.uniform3f(u(portProg, U_PT_PRM[i]), ...rig.pts[i].prm);
      }
    }
  };

  // Grade LUT as a stride×1 RGBA texture on unit 4 (units 0/1 are shadow
  // maps, 0-2 are scene/bloom/depth in composite). Bound in applyGrade so
  // every tri/sky draw sees it no matter what present() rebound — this was
  // the original texture-path bug (upload bound unit 0, composite stole it).
  // (Uniform float arrays were tried instead but need 1536 fragment uniform
  // vectors vs the 1024 real GPUs offer — they fail to link off SwiftShader.)
  let gradeTex: GLTexture | null = null;
  let gradeStride = 256;
  const gradeBytes = new Uint8Array(512 * 4);
  let lastGradeLut: Uint8Array | null = null;
  let lastGradeSig = -1;
  let triDebugView = 0;
  const applyDebugView = (prog: GLProgram) => {
    // uDebugView only exists on the enhanced tri program; null-safe elsewhere.
    gl.useProgram(prog);
    gl.uniform1f(u(prog, "uDebugView"), triDebugView);
  };
  const applyGrade = (prog: GLProgram) => {    gl.useProgram(prog);
    gl.uniform1f(u(prog, "uHasGrade"), hasGrade ? 1 : 0);
    gl.uniform1f(u(prog, "uGradeMax"), gradeMax);
    gl.uniform1f(u(prog, "uMaxCh"), gradeMax);
    gl.uniform1f(u(prog, "uGradeSat"), gradeSat);
    gl.uniform1i(u(prog, "uGrade"), 4);
    if (gradeTex) {
      gl.activeTexture(gl.TEXTURE0 + 4);
      gl.bindTexture(gl.TEXTURE_2D, gradeTex);
      gl.activeTexture(gl.TEXTURE0);
    }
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
    if (grassLocs.aLocal >= 0) gl.disableVertexAttribArray(grassLocs.aLocal);
    if (grassLocs.aTip >= 0) gl.disableVertexAttribArray(grassLocs.aTip);
    if (grassLocs.aInstPos >= 0) {
      gl.vertexAttribDivisor?.(grassLocs.aInstPos, 0);
      gl.disableVertexAttribArray(grassLocs.aInstPos);
    }
    if (grassLocs.aInstPrm >= 0) {
      gl.vertexAttribDivisor?.(grassLocs.aInstPrm, 0);
      gl.disableVertexAttribArray(grassLocs.aInstPrm);
    }
  };
  const drawSet = (s: Set) => {
    gl.useProgram(portProg);
    for (const name of PORT_ATTRS) {
      if (locs[name] < 0) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, s.bufs[name]);
      gl.enableVertexAttribArray(locs[name]);
      gl.vertexAttribPointer(locs[name], widthOf(name), gl.FLOAT, false, 0, 0);
    }
    drawTriArrays(0, s.count * 3);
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
        // Low threshold so the moon (dim blue, ~0.08 luma) holds a shadow
        // map all night instead of flickering at the day cutoff.
        if (lum > 0.045 && s.rig.sunDir[2] > 0.08) sunRig = s.rig;
      }
      if (!ptRig && s.rig.pts.length > 0 && s.rig.pts[0].prm[0] > 0.25) {
        ptRig = s.rig;
      }
    }

    if (sunRig && shadowProg && shadowFbo) {
      buildLightVP(camU, sunRig.sunDir, lightVP);
      disableAttribs();
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
      gl.viewport(0, 0, SUN_SHADOW_SIZE, SUN_SHADOW_SIZE);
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
        drawTriArrays(0, s.count * 3);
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
      gl.viewport(0, 0, PT_SHADOW_SIZE, PT_SHADOW_SIZE);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(ptShadowProg);
      gl.uniform3f(u(ptShadowProg, "uPtOrigin"), ...p0.pos);
      gl.uniform1f(u(ptShadowProg, "uPtNear"), 4.0);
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
          drawTriArrays(0, s.count * 3);
        }
      }
      if (ptShadowPosLoc >= 0) gl.disableVertexAttribArray(ptShadowPosLoc);
      hasPtShadow = true;
    }

    // Restore scene FBO + viewport.
    if (hasShadow || hasPtShadow) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
      gl.drawBuffers(SCENE_BUFS);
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
      frameDrawCalls = 0;
      ensureTargets(size.w, size.h);
      beginGpuTimer();
      if (enhancedActive && sceneFbo) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
        gl.drawBuffers(SCENE_BUFS);
        gl.viewport(0, 0, size.w, size.h);
        // Clear each MRT attachment independently so clearCol never leaks into glow or normals.
        if (alpha === 0) gl.clearBufferfv(gl.COLOR, 0, CLEAR_ZERO);
        else {
          clearColBuf[3] = alpha;
          gl.clearBufferfv(gl.COLOR, 0, clearColBuf);
        }
        gl.clearBufferfv(gl.COLOR, 1, CLEAR_ZERO);
        gl.clearBufferfv(gl.COLOR, 2, CLEAR_ZERO);
        gl.clear(gl.DEPTH_BUFFER_BIT);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, size.w, size.h);
        if (alpha === 0) gl.clearColor(0, 0, 0, 0);
        else gl.clearColor(clearCol[0] / 255, clearCol[1] / 255, clearCol[2] / 255, alpha);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      }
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
    setMist(mist: PortMistUniforms | null): void {
      mistU = mist;
    },
    setSpot(spot: PortSpotUniforms | null): void {
      spotU = spot;
    },
    setGrade(lut: Uint8Array | null, sat: number): void {
      gradeSat = sat;
      hasGrade = !!lut;
      gradeStride = lut && lut.length === 1536 ? 512 : 256;
      gradeMax = gradeStride === 512 ? 511 : 255;
      if (!lut) return;
      // Skip redundant LUT texture upload when the LUT contents haven't changed.
      const mid = gradeStride >> 1;
      const sig = lut.length ^ (lut[0] << 1) ^ (lut[mid] << 9) ^ (lut[gradeStride - 1] << 17) ^ (lut[gradeStride + mid] << 5) ^ (lut[gradeStride * 2 + mid] << 13);
      if (gradeTex && lut === lastGradeLut && sig === lastGradeSig) return;
      lastGradeLut = lut;
      lastGradeSig = sig;
      const view = gradeStride === 512 ? gradeBytes : gradeBytes.subarray(0, gradeStride * 4);
      for (let i = 0; i < gradeStride; i++) {
        view[i * 4] = lut[i];
        view[i * 4 + 1] = lut[gradeStride + i];
        view[i * 4 + 2] = lut[gradeStride * 2 + i];
        view[i * 4 + 3] = 255;
      }
      gl.activeTexture(gl.TEXTURE0 + 4);
      if (!gradeTex) {
        gradeTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, gradeTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      } else {
        gl.bindTexture(gl.TEXTURE_2D, gradeTex);
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gradeStride, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, view);
      gl.activeTexture(gl.TEXTURE0);
    },
    setTime(sec: number): void {
      timeSec = sec;
    },
    /** Isolated pass for the tri programs (used before drawing each frame). */
    setDebugView(v: number): void {
      triDebugView = v;
    },
    /** Whether the last static/stream draws ran real shadow maps. */
    shadowsActive(): boolean {
      return hasShadow || hasPtShadow;
    },
    drawCalls(): number {
      return frameDrawCalls;
    },
    gpuMs(): number | null {
      return lastGpuMs;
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
        applyDebugView(portProg);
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
        applyDebugView(portProg);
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
      applyDebugView(skyProg);
      drawTriArrays(0, 3);
      gl.depthMask(true);
    },
    drawGrass(data: Float32Array, count: number, version: number, wind: number): void {
      if (!enhancedActive || !grassProg || !grassTemplateBuf || !grassTipBuf || !grassInstBuf || count <= 0 || !gl.drawArraysInstanced || !gl.vertexAttribDivisor) return;
      disableAttribs();
      if (version !== grassUploadedVersion) {
        grassUploadedVersion = version;
        gl.bindBuffer(gl.ARRAY_BUFFER, grassInstBuf);
        gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * 6), gl.STATIC_DRAW);
      }
      gl.useProgram(grassProg);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.uniform3f(u(grassProg, "uEye"), ...camU.eye);
      gl.uniform3f(u(grassProg, "uRight"), ...camU.right);
      gl.uniform3f(u(grassProg, "uUp"), ...camU.up);
      gl.uniform3f(u(grassProg, "uFwd"), ...camU.fwd);
      gl.uniform1f(u(grassProg, "uFocal"), camU.focal);
      gl.uniform1f(u(grassProg, "uHw"), camU.hw);
      gl.uniform1f(u(grassProg, "uHh"), camU.hh);
      gl.uniform1f(u(grassProg, "uNear"), camU.near);
      gl.uniform1f(u(grassProg, "uFar"), camU.far);
      gl.uniform1f(u(grassProg, "uTime"), timeSec);
      gl.uniform1f(u(grassProg, "uWind"), wind);
      gl.uniform1f(u(grassProg, "uFogStart"), fog.start);
      gl.uniform1f(u(grassProg, "uFogEnd"), fog.end);
      gl.uniform3f(u(grassProg, "uFogCol"), ...fog.col);

      const rig = lastRig;
      if (rig) {
        gl.uniform3f(u(grassProg, "uAmbient"), ...rig.ambient);
        gl.uniform3f(u(grassProg, "uGround"), ...rig.ground);
        gl.uniform3f(u(grassProg, "uSunDir"), ...rig.sunDir);
        gl.uniform3f(u(grassProg, "uSunCol"), ...rig.sunCol);
        gl.uniform1f(u(grassProg, "uHasFill"), rig.hasFill);
        gl.uniform3f(u(grassProg, "uFillDir"), ...rig.fillDir);
        gl.uniform3f(u(grassProg, "uFillCol"), ...rig.fillCol);
        const pn = Math.min(16, rig.pts.length);
        gl.uniform1i(u(grassProg, "uPtCount"), pn);
        for (let i = 0; i < pn; i++) {
          gl.uniform3f(u(grassProg, U_PT_POS[i]), ...rig.pts[i].pos);
          gl.uniform3f(u(grassProg, U_PT_COL[i]), ...rig.pts[i].col);
          gl.uniform3f(u(grassProg, U_PT_PRM[i]), ...rig.pts[i].prm);
        }
      } else {
        gl.uniform3f(u(grassProg, "uAmbient"), 1, 1, 1);
        gl.uniform3f(u(grassProg, "uGround"), 0.5, 0.5, 0.5);
        gl.uniform3f(u(grassProg, "uSunDir"), 0, 0, 1);
        gl.uniform3f(u(grassProg, "uSunCol"), 0, 0, 0);
        gl.uniform1f(u(grassProg, "uHasFill"), 0);
        gl.uniform1i(u(grassProg, "uPtCount"), 0);
      }

      const wakes = mistU?.clearings ?? [];
      const wn = Math.min(12, wakes.length);
      gl.uniform1i(u(grassProg, "uWakeCount"), wn);
      for (let i = 0; i < wn; i++) {
        const wk = wakes[i];
        gl.uniform4f(u(grassProg, U_WAKE_POS[i]), wk.x, wk.y, wk.r, wk.strength);
        gl.uniform2f(u(grassProg, U_WAKE_VEL[i]), wk.vx ?? 0, wk.vy ?? 0);
      }

      if (shadowTex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, shadowTex);
        gl.uniform1i(u(grassProg, "uShadowMap"), 0);
        gl.uniform1f(u(grassProg, "uHasShadow"), hasShadow ? 1 : 0);
        gl.uniformMatrix4fv(u(grassProg, "uLightVP"), false, lightVP);
      }
      if (ptShadowTex) {
        gl.activeTexture(gl.TEXTURE0 + 1);
        gl.bindTexture(gl.TEXTURE_2D, ptShadowTex);
        gl.uniform1i(u(grassProg, "uPtShadowMap"), 1);
        gl.uniform1f(u(grassProg, "uHasPtShadow"), hasPtShadow ? 1 : 0);
        gl.uniform1f(u(grassProg, "uPtShadowRange"), ptShadowRange);
      }
      gl.activeTexture(gl.TEXTURE0);
      applyGrade(grassProg);
      applyDebugView(grassProg);

      gl.bindBuffer(gl.ARRAY_BUFFER, grassTemplateBuf);
      gl.enableVertexAttribArray(grassLocs.aLocal);
      gl.vertexAttribPointer(grassLocs.aLocal, 3, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(grassLocs.aLocal, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, grassTipBuf);
      gl.enableVertexAttribArray(grassLocs.aTip);
      gl.vertexAttribPointer(grassLocs.aTip, 1, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(grassLocs.aTip, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, grassInstBuf);
      gl.enableVertexAttribArray(grassLocs.aInstPos);
      gl.vertexAttribPointer(grassLocs.aInstPos, 3, gl.FLOAT, false, 24, 0);
      gl.vertexAttribDivisor(grassLocs.aInstPos, 1);

      gl.enableVertexAttribArray(grassLocs.aInstPrm);
      gl.vertexAttribPointer(grassLocs.aInstPrm, 3, gl.FLOAT, false, 24, 12);
      gl.vertexAttribDivisor(grassLocs.aInstPrm, 1);

      frameDrawCalls++;
      gl.drawArraysInstanced(gl.TRIANGLES, 0, GRASS_VERTS, count);
      gl.vertexAttribDivisor(grassLocs.aInstPos, 0);
      gl.vertexAttribDivisor(grassLocs.aInstPrm, 0);
    },
    drawBillboards(items: readonly PortBillboard[]): void {
      if (!enhancedActive || !bbProg || items.length === 0 || triDebugView > 8.5) return;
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

      // Leave COLOR_ATTACHMENT2 (gNormalTex) untouched by billboards and preserve
      // opaque scene coverage alpha via blendFuncSeparate.
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      drawTriArrays(0, n * 6);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.drawBuffers(SCENE_BUFS);
    },
    present(post: PortPostUniforms | null): void {
      if (!enhancedActive || !blurProg || !aoGiProg || !aoGiBlurProg || !volProg || !volBlurProg || !compProg || !sceneTex || !glowTex || !gNormalTex || !blurAFbo || !blurATex || !blurBFbo || !blurBTex || !aoGiFbo || !aoGiTex || !aoGiBlurFbo || !aoGiBlurTex || !volFbo || !volTex || !volBlurFbo || !volBlurTex || !aoGiHistFbo[0] || !aoGiHistFbo[1] || !aoGiHistTex[0] || !aoGiHistTex[1] || !volHistFbo[0] || !volHistFbo[1] || !volHistTex[0] || !volHistTex[1]) {
        endGpuTimer();
        return;
      }
      disableAttribs();
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);

      const bloomAmt = post?.bloom ?? 0;
      const debugView = post?.debug ?? 0;
      const quality = post?.quality ?? 2;
      // Golden-ratio R1 temporal jitter sequence for ~6x effective sample accumulation.
      const jitter = (frameIdx * 0.7548776662) % 1;
      frameIdx++;

      // Unbind sceneFbo before generating sceneTex mipmaps (only needed when SSGI or glossy SSR runs).
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (quality >= 1 || debugView === 5 || debugView === 6) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneTex);
        gl.generateMipmap(gl.TEXTURE_2D);
      }

      // Run bloom blur whenever blooming, or for bloom/rays/gi/ssr debug views.
      if (bloomAmt > 0.005 || debugView === 5 || debugView === 6 || debugView === 7 || debugView === 8) {
        // Horizontal blur: glowTex -> blurAFbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, blurAFbo);
        gl.viewport(0, 0, blurW, blurH);
        gl.useProgram(blurProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, glowTex);
        gl.uniform1i(u(blurProg, "uTex"), 0);
        gl.uniform2f(u(blurProg, "uDstSize"), blurW, blurH);
        gl.uniform2f(u(blurProg, "uStep"), 1.6, 0.0);
        drawTriArrays(0, 3);

        // Vertical blur: blurATex -> blurBFbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, blurBFbo);
        gl.viewport(0, 0, blurW, blurH);
        gl.bindTexture(gl.TEXTURE_2D, blurATex);
        gl.uniform2f(u(blurProg, "uStep"), 0.0, 1.6);
        drawTriArrays(0, 3);
      }

      // Half-res GTAO + SSGI -> aoGiFbo, H bilateral -> aoGiBlurFbo,
      // V bilateral + temporal reprojection resolve -> aoGiHistFbo[writeIdx].
      let activeAoTex: GLTexture = aoGiHistTex[aoHistIdx]!;
      if ((debugView === 0 && quality >= 1) || debugView === 4 || debugView === 5) {
        const readIdx = aoHistIdx;
        const writeIdx = 1 - aoHistIdx;
        gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiFbo);
        gl.viewport(0, 0, blurW, blurH);
        gl.useProgram(aoGiProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneTex);
        gl.uniform1i(u(aoGiProg, "uScene"), 0);
        gl.activeTexture(gl.TEXTURE0 + 1);
        gl.bindTexture(gl.TEXTURE_2D, blurBTex);
        gl.uniform1i(u(aoGiProg, "uBloom"), 1);
        gl.activeTexture(gl.TEXTURE0 + 2);
        gl.bindTexture(gl.TEXTURE_2D, gNormalTex);
        gl.uniform1i(u(aoGiProg, "uNormalMap"), 2);
        gl.activeTexture(gl.TEXTURE0 + 3);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
        gl.uniform1i(u(aoGiProg, "uDepthMap"), 3);
        gl.uniform2f(u(aoGiProg, "uDstSize"), blurW, blurH);
        gl.uniform3f(u(aoGiProg, "uEye"), camU.eye[0], camU.eye[1], camU.eye[2]);
        gl.uniform3f(u(aoGiProg, "uRight"), camU.right[0], camU.right[1], camU.right[2]);
        gl.uniform3f(u(aoGiProg, "uUp"), camU.up[0], camU.up[1], camU.up[2]);
        gl.uniform3f(u(aoGiProg, "uFwd"), camU.fwd[0], camU.fwd[1], camU.fwd[2]);
        gl.uniform1f(u(aoGiProg, "uFocal"), camU.focal);
        gl.uniform1f(u(aoGiProg, "uHw"), camU.hw);
        gl.uniform1f(u(aoGiProg, "uHh"), camU.hh);
        gl.uniform1f(u(aoGiProg, "uFar"), camU.far);
        gl.uniform1f(u(aoGiProg, "uNear"), camU.near);
        gl.uniform1f(u(aoGiProg, "uJitter"), jitter);
        drawTriArrays(0, 3);

        // Separable joint bilateral blur H: aoGiTex -> aoGiBlurFbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiBlurFbo);
        gl.viewport(0, 0, blurW, blurH);
        gl.useProgram(aoGiBlurProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, aoGiTex);
        gl.uniform1i(u(aoGiBlurProg, "uAoGi"), 0);
        gl.activeTexture(gl.TEXTURE0 + 1);
        gl.bindTexture(gl.TEXTURE_2D, aoGiHistTex[readIdx]);
        gl.uniform1i(u(aoGiBlurProg, "uPrevAoGi"), 1);
        gl.activeTexture(gl.TEXTURE0 + 2);
        gl.bindTexture(gl.TEXTURE_2D, gNormalTex);
        gl.uniform1i(u(aoGiBlurProg, "uNormalMap"), 2);
        gl.activeTexture(gl.TEXTURE0 + 3);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
        gl.uniform1i(u(aoGiBlurProg, "uDepthMap"), 3);
        gl.uniform2f(u(aoGiBlurProg, "uDstSize"), blurW, blurH);
        gl.uniform2f(u(aoGiBlurProg, "uStep"), 1.0, 0.0);
        gl.uniform1f(u(aoGiBlurProg, "uNear"), camU.near);
        gl.uniform1f(u(aoGiBlurProg, "uFar"), camU.far);
        gl.uniform1f(u(aoGiBlurProg, "uTemporal"), 0);
        drawTriArrays(0, 3);

        // Separable joint bilateral blur V + temporal reprojection resolve -> aoGiHistFbo[writeIdx]
        gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiHistFbo[writeIdx]);
        gl.viewport(0, 0, blurW, blurH);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, aoGiBlurTex);
        gl.uniform2f(u(aoGiBlurProg, "uStep"), 0.0, 1.0);
        gl.uniform1f(u(aoGiBlurProg, "uTemporal"), hasAoHist ? 1 : 0);
        gl.uniform3f(u(aoGiBlurProg, "uEye"), camU.eye[0], camU.eye[1], camU.eye[2]);
        gl.uniform3f(u(aoGiBlurProg, "uRight"), camU.right[0], camU.right[1], camU.right[2]);
        gl.uniform3f(u(aoGiBlurProg, "uUp"), camU.up[0], camU.up[1], camU.up[2]);
        gl.uniform3f(u(aoGiBlurProg, "uFwd"), camU.fwd[0], camU.fwd[1], camU.fwd[2]);
        gl.uniform1f(u(aoGiBlurProg, "uFocal"), camU.focal);
        gl.uniform1f(u(aoGiBlurProg, "uHw"), camU.hw);
        gl.uniform1f(u(aoGiBlurProg, "uHh"), camU.hh);
        gl.uniform3f(u(aoGiBlurProg, "uPrevEye"), prevCamU.eye[0], prevCamU.eye[1], prevCamU.eye[2]);
        gl.uniform3f(u(aoGiBlurProg, "uPrevRight"), prevCamU.right[0], prevCamU.right[1], prevCamU.right[2]);
        gl.uniform3f(u(aoGiBlurProg, "uPrevUp"), prevCamU.up[0], prevCamU.up[1], prevCamU.up[2]);
        gl.uniform3f(u(aoGiBlurProg, "uPrevFwd"), prevCamU.fwd[0], prevCamU.fwd[1], prevCamU.fwd[2]);
        gl.uniform1f(u(aoGiBlurProg, "uPrevFocal"), prevCamU.focal);
        gl.uniform1f(u(aoGiBlurProg, "uPrevHw"), prevCamU.hw);
        gl.uniform1f(u(aoGiBlurProg, "uPrevHh"), prevCamU.hh);
        drawTriArrays(0, 3);
        aoHistIdx = writeIdx;
        hasAoHist = true;
        activeAoTex = aoGiHistTex[writeIdx]!;
      } else {
        hasAoHist = false;
      }

      // Half-res interactive 3D volumetric fog & light shafts -> volFbo,
      // H depth blur -> volBlurFbo, V depth blur + temporal reprojection -> volHistFbo[writeIdx].
      let activeVolTex: GLTexture = volHistTex[volHistIdx]!;
      if ((debugView === 0 && quality >= 2) || debugView === 8) {
        const readIdx = volHistIdx;
        const writeIdx = 1 - volHistIdx;
        gl.bindFramebuffer(gl.FRAMEBUFFER, volFbo);
        gl.viewport(0, 0, blurW, blurH);
        gl.useProgram(volProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
        gl.uniform1i(u(volProg, "uDepthMap"), 0);
        if (shadowTex) {
          gl.activeTexture(gl.TEXTURE0 + 1);
          gl.bindTexture(gl.TEXTURE_2D, shadowTex);
          gl.uniform1i(u(volProg, "uShadowMap"), 1);
        }
        if (ptShadowTex) {
          gl.activeTexture(gl.TEXTURE0 + 2);
          gl.bindTexture(gl.TEXTURE_2D, ptShadowTex);
          gl.uniform1i(u(volProg, "uPtShadowMap"), 2);
        }
        gl.uniform2f(u(volProg, "uDstSize"), blurW, blurH);
        gl.uniform3f(u(volProg, "uEye"), camU.eye[0], camU.eye[1], camU.eye[2]);
        gl.uniform3f(u(volProg, "uRight"), camU.right[0], camU.right[1], camU.right[2]);
        gl.uniform3f(u(volProg, "uUp"), camU.up[0], camU.up[1], camU.up[2]);
        gl.uniform3f(u(volProg, "uFwd"), camU.fwd[0], camU.fwd[1], camU.fwd[2]);
        gl.uniform1f(u(volProg, "uFocal"), camU.focal);
        gl.uniform1f(u(volProg, "uHw"), camU.hw);
        gl.uniform1f(u(volProg, "uHh"), camU.hh);
        gl.uniform1f(u(volProg, "uNear"), camU.near);
        gl.uniform1f(u(volProg, "uFar"), camU.far);
        gl.uniform1f(u(volProg, "uTime"), timeSec);
        gl.uniform1f(u(volProg, "uJitter"), jitter);
        gl.uniform3f(u(volProg, "uSunDir"), ...lastSunDir);
        gl.uniform3f(u(volProg, "uSunCol"), ...lastSunCol);
        gl.uniform3f(u(volProg, "uAmbient"), ...lastAmbient);
        gl.uniform3f(u(volProg, "uFogCol"), ...fog.col);
        gl.uniform1f(u(volProg, "uHasShadow"), hasShadow ? 1 : 0);
        gl.uniformMatrix4fv(u(volProg, "uLightVP"), false, lightVP);
        gl.uniform1f(u(volProg, "uHasPtShadow"), hasPtShadow ? 1 : 0);
        gl.uniform1f(u(volProg, "uPtShadowRange"), ptShadowRange);
        const vn = Math.min(4, lastVolPts.length);
        gl.uniform1i(u(volProg, "uPtCount"), vn);
        for (let i = 0; i < vn; i++) {
          gl.uniform3f(u(volProg, U_PT_POS[i]), ...lastVolPts[i].pos);
          gl.uniform3f(u(volProg, U_PT_COL[i]), ...lastVolPts[i].col);
          gl.uniform3f(u(volProg, U_PT_PRM[i]), ...lastVolPts[i].prm);
        }
        gl.uniform1f(u(volProg, "uMistAmt"), mistU ? mistU.amount : 0);
        gl.uniform1f(u(volProg, "uMistTop"), mistU ? mistU.top : 0);
        gl.uniform1f(u(volProg, "uMistDepth"), mistU ? mistU.depth : 14);
        gl.uniform3f(u(volProg, "uMistCol"), ...(mistU ? mistU.col : fog.col));
        const wakes = mistU?.clearings ?? [];
        const wn = Math.min(12, wakes.length);
        gl.uniform1i(u(volProg, "uWakeCount"), wn);
        for (let i = 0; i < wn; i++) {
          const wk = wakes[i];
          gl.uniform4f(u(volProg, U_WAKE_POS[i]), wk.x, wk.y, wk.r, wk.strength);
          gl.uniform2f(u(volProg, U_WAKE_VEL[i]), wk.vx ?? 0, wk.vy ?? 0);
        }
        if (spotU) {
          gl.uniform1f(u(volProg, "uHasSpot"), 1);
          gl.uniform3f(u(volProg, "uSpotPos"), ...spotU.pos);
          gl.uniform3f(u(volProg, "uSpotDir"), ...spotU.dir);
          gl.uniform1f(u(volProg, "uSpotCos"), spotU.cosHalf);
          gl.uniform1f(u(volProg, "uSpotRange"), spotU.range);
          gl.uniform3f(u(volProg, "uSpotCol"), ...spotU.col);
        } else {
          gl.uniform1f(u(volProg, "uHasSpot"), 0);
        }
        drawTriArrays(0, 3);

        // Separable depth-aware blur H: volTex -> volBlurFbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, volBlurFbo);
        gl.viewport(0, 0, blurW, blurH);
        gl.useProgram(volBlurProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, volTex);
        gl.uniform1i(u(volBlurProg, "uVol"), 0);
        gl.activeTexture(gl.TEXTURE0 + 1);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
        gl.uniform1i(u(volBlurProg, "uDepthMap"), 1);
        gl.activeTexture(gl.TEXTURE0 + 2);
        gl.bindTexture(gl.TEXTURE_2D, volHistTex[readIdx]);
        gl.uniform1i(u(volBlurProg, "uPrevVol"), 2);
        gl.uniform2f(u(volBlurProg, "uDstSize"), blurW, blurH);
        gl.uniform2f(u(volBlurProg, "uStep"), 1.0, 0.0);
        gl.uniform1f(u(volBlurProg, "uNear"), camU.near);
        gl.uniform1f(u(volBlurProg, "uFar"), camU.far);
        gl.uniform1f(u(volBlurProg, "uTemporal"), 0);
        drawTriArrays(0, 3);

        // Separable depth-aware blur V + temporal reprojection resolve -> volHistFbo[writeIdx]
        gl.bindFramebuffer(gl.FRAMEBUFFER, volHistFbo[writeIdx]);
        gl.viewport(0, 0, blurW, blurH);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, volBlurTex);
        gl.uniform2f(u(volBlurProg, "uStep"), 0.0, 1.0);
        gl.uniform1f(u(volBlurProg, "uTemporal"), hasVolHist ? 1 : 0);
        gl.uniform3f(u(volBlurProg, "uEye"), camU.eye[0], camU.eye[1], camU.eye[2]);
        gl.uniform3f(u(volBlurProg, "uRight"), camU.right[0], camU.right[1], camU.right[2]);
        gl.uniform3f(u(volBlurProg, "uUp"), camU.up[0], camU.up[1], camU.up[2]);
        gl.uniform3f(u(volBlurProg, "uFwd"), camU.fwd[0], camU.fwd[1], camU.fwd[2]);
        gl.uniform1f(u(volBlurProg, "uFocal"), camU.focal);
        gl.uniform1f(u(volBlurProg, "uHw"), camU.hw);
        gl.uniform1f(u(volBlurProg, "uHh"), camU.hh);
        gl.uniform3f(u(volBlurProg, "uPrevEye"), prevCamU.eye[0], prevCamU.eye[1], prevCamU.eye[2]);
        gl.uniform3f(u(volBlurProg, "uPrevRight"), prevCamU.right[0], prevCamU.right[1], prevCamU.right[2]);
        gl.uniform3f(u(volBlurProg, "uPrevUp"), prevCamU.up[0], prevCamU.up[1], prevCamU.up[2]);
        gl.uniform3f(u(volBlurProg, "uPrevFwd"), prevCamU.fwd[0], prevCamU.fwd[1], prevCamU.fwd[2]);
        gl.uniform1f(u(volBlurProg, "uPrevFocal"), prevCamU.focal);
        gl.uniform1f(u(volBlurProg, "uPrevHw"), prevCamU.hw);
        gl.uniform1f(u(volBlurProg, "uPrevHh"), prevCamU.hh);
        drawTriArrays(0, 3);
        volHistIdx = writeIdx;
        hasVolHist = true;
        activeVolTex = volHistTex[writeIdx]!;
      } else {
        hasVolHist = false;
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

      // Composite scene + temporal GTAO/SSGI + SSR + temporal volumetric fog + bloom + vignette + grain -> default framebuffer.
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
      gl.bindTexture(gl.TEXTURE_2D, gNormalTex);
      gl.uniform1i(u(compProg, "uNormalMap"), 2);
      gl.activeTexture(gl.TEXTURE0 + 3);
      gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
      gl.uniform1i(u(compProg, "uDepthMap"), 3);
      gl.activeTexture(gl.TEXTURE0 + 4);
      gl.bindTexture(gl.TEXTURE_2D, activeAoTex);
      gl.uniform1i(u(compProg, "uAoGi"), 4);
      gl.activeTexture(gl.TEXTURE0 + 5);
      gl.bindTexture(gl.TEXTURE_2D, activeVolTex);
      gl.uniform1i(u(compProg, "uVol"), 5);
      gl.uniform1f(u(compProg, "uPostBloom"), bloomAmt);
      gl.uniform1f(u(compProg, "uPostVig"), post?.vignette ?? 0);
      gl.uniform1f(u(compProg, "uPostGrain"), post?.grain ?? 0);
      gl.uniform1f(u(compProg, "uPostSeed"), post?.seed ?? 0);
      gl.uniform1f(u(compProg, "uHasGodRays"), hasRays);
      gl.uniform2f(u(compProg, "uSunUv"), sunU, sunV);
      gl.uniform1f(u(compProg, "uDebugView"), debugView);
      gl.uniform1f(u(compProg, "uQuality"), quality);
      gl.uniform3f(u(compProg, "uEye"), camU.eye[0], camU.eye[1], camU.eye[2]);
      gl.uniform3f(u(compProg, "uRight"), camU.right[0], camU.right[1], camU.right[2]);
      gl.uniform3f(u(compProg, "uUp"), camU.up[0], camU.up[1], camU.up[2]);
      gl.uniform3f(u(compProg, "uFwd"), camU.fwd[0], camU.fwd[1], camU.fwd[2]);
      gl.uniform1f(u(compProg, "uFocal"), camU.focal);
      gl.uniform1f(u(compProg, "uHw"), camU.hw);
      gl.uniform1f(u(compProg, "uHh"), camU.hh);
      gl.uniform1f(u(compProg, "uFar"), camU.far);
      gl.uniform1f(u(compProg, "uNear"), camU.near);
      drawTriArrays(0, 3);

      // Snapshot current camera for next frame's temporal reprojection (no array allocations).
      prevCamU.eye[0] = camU.eye[0]; prevCamU.eye[1] = camU.eye[1]; prevCamU.eye[2] = camU.eye[2];
      prevCamU.right[0] = camU.right[0]; prevCamU.right[1] = camU.right[1]; prevCamU.right[2] = camU.right[2];
      prevCamU.up[0] = camU.up[0]; prevCamU.up[1] = camU.up[1]; prevCamU.up[2] = camU.up[2];
      prevCamU.fwd[0] = camU.fwd[0]; prevCamU.fwd[1] = camU.fwd[1]; prevCamU.fwd[2] = camU.fwd[2];
      prevCamU.focal = camU.focal; prevCamU.hw = camU.hw; prevCamU.hh = camU.hh;
      prevCamU.near = camU.near; prevCamU.far = camU.far;

      // Unbind FBO attachments from texture units so next frame has zero FBO feedback loops.
      for (let unit = 0; unit < 6; unit++) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.depthMask(true);
      endGpuTimer();
    },
  };
}
