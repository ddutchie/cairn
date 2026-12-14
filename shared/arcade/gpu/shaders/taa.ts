/**
 * Temporal anti-aliasing. The scene is drawn with a sub-pixel offset that
 * changes every frame (`taaJitter`, a Halton 2,3 sequence over 8 frames, more
 * when upscaling: `taaPhases`), so
 * across frames each pixel sees its triangle edges at several positions. The
 * resolve blends this frame's lit image into a running history:
 *
 * - History is fetched where the pixel was last frame, from the motion target
 *   (shaders/motion.ts). It takes the motion of the nearest surface in the 3×3
 *   neighbourhood, so a moving edge carries its own history instead of the
 *   background's.
 * - It is read with a 5-tap Catmull-Rom filter, which keeps it sharp where a
 *   bilinear read would soften it a little more every frame.
 * - It is clipped toward the neighbourhood's colour box (mean ± sigma in
 *   YCoCg), which removes ghosts where the scene changed.
 * - This frame counts for 10% when still, more as the pixel moves faster, and
 *   fully where the history fell off screen.
 *
 * With temporal upscaling the scene is smaller than the history; TAAU_FS
 * resolves that case.
 *
 * The composite leaves vignette and grain off when TAA runs (as for depth of
 * field), and `TAA_FINISH_FS` adds them after the resolve, so the grain stays
 * crisp instead of being averaged away.
 */
import { POST_FINISH_GLSL } from "./comp";
import { MOTION_DECODE_GLSL } from "./motion";

/**
 * Frames in the jitter sequence. Upscaling needs more: each render pixel
 * covers `ratio`² output pixels, and every one of them needs samples near its
 * centre. 8 × ratio², as FSR 2 does (18 at 1.5x, 32 at 2x).
 */
export function taaPhases(ratio: number): number {
  return Math.max(8, Math.round(8 * ratio * ratio));
}

/** Sub-pixel offset for frame `i` of a `phases`-frame sequence, in pixels, each axis within ±0.5. */
export function taaJitter(i: number, phases = 8): [number, number] {
  const halton = (n: number, b: number): number => {
    let f = 1, r = 0;
    for (let k = n; k > 0; k = Math.floor(k / b)) {
      f /= b;
      r += f * (k % b);
    }
    return r;
  };
  const n = (i % Math.max(1, Math.floor(phases))) + 1;
  return [halton(n, 2) - 0.5, halton(n, 3) - 0.5];
}

/** Depth, colour space and history read shared by TAA_FS and TAAU_FS (they declare uHist). */
const TAA_COMMON_GLSL = `
float viewDepth(float d, vec2 clip) {
  return 1.0 / mix(1.0 / clip.x, 1.0 / clip.y, d);
}

vec3 toYCoCg(vec3 c) {
  return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25)));
}
vec3 fromYCoCg(vec3 c) {
  return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

// 5-tap Catmull-Rom (the corner taps dropped): a sharp history read.
vec3 historyAt(vec2 uv, vec2 sz) {
  vec2 p = uv * sz;
  vec2 t1 = floor(p - 0.5) + 0.5;
  vec2 f = p - t1;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  vec2 w3 = f * f * (-0.5 + 0.5 * f);
  vec2 w12 = w1 + w2;
  vec2 tc0 = (t1 - 1.0) / sz;
  vec2 tc3 = (t1 + 2.0) / sz;
  vec2 tc12 = (t1 + w2 / w12) / sz;
  vec3 r = texture(uHist, vec2(tc12.x, tc0.y)).rgb * (w12.x * w0.y)
         + texture(uHist, vec2(tc0.x, tc12.y)).rgb * (w0.x * w12.y)
         + texture(uHist, tc12).rgb * (w12.x * w12.y)
         + texture(uHist, vec2(tc3.x, tc12.y)).rgb * (w3.x * w12.y)
         + texture(uHist, vec2(tc12.x, tc3.y)).rgb * (w12.x * w3.y);
  float w = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(r / w, vec3(0.0));
}

`;

export const TAA_FS = `#version 300 es
precision highp float;
uniform sampler2D uCur;
uniform sampler2D uHist;
uniform sampler2D uMotion;
uniform sampler2D uDepthMap;
uniform sampler2D uPrevDepth;
// Glow alpha accumulates billboard coverage without touching scene depth.
uniform sampler2D uGlow;
uniform vec2 uClip;
uniform vec2 uPrevClip;
uniform vec2 uDepthJitterDelta;
uniform float uHasHist;
uniform float uOutputPeak;
out vec4 oCol;
${MOTION_DECODE_GLSL}

${TAA_COMMON_GLSL}
void main() {
  vec2 sz = vec2(textureSize(uCur, 0));
  ivec2 px = ivec2(gl_FragCoord.xy);
  ivec2 maxPx = ivec2(sz) - 1;
  vec4 cur = texelFetch(uCur, px, 0);
  if (uHasHist < 0.5) { oCol = cur; return; }

  // Neighbourhood colour moments, and the nearest surface for the motion.
  vec3 m1 = vec3(0.0), m2 = vec3(0.0);
  float reactive = 0.0;
  float nearD = 2.0;
  ivec2 nearPx = px;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 q = clamp(px + ivec2(x, y), ivec2(0), maxPx);
      reactive = max(reactive, texelFetch(uGlow, q, 0).a);
      vec3 c = toYCoCg(texelFetch(uCur, q, 0).rgb);
      m1 += c;
      m2 += c * c;
      float d = texelFetch(uDepthMap, q, 0).r;
      if (d < nearD) { nearD = d; nearPx = q; }
    }
  }
  vec3 mean = m1 / 9.0;
  vec3 sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3(0.0)));

  vec2 uv = gl_FragCoord.xy / sz;
  vec4 mv = texelFetch(uMotion, nearPx, 0);
  vec2 off = mv.a > 0.5 ? motionUv(mv) : vec2(0.0);
  vec2 prevUv = uv + off;
  if (prevUv.x < 0.0 || prevUv.y < 0.0 || prevUv.x > 1.0 || prevUv.y > 1.0) { oCol = cur; return; }

  vec2 prevDepthUv = prevUv + uDepthJitterDelta;
  if (any(lessThan(prevDepthUv, vec2(0.0))) || any(greaterThanEqual(prevDepthUv, vec2(1.0)))) {
    oCol = cur;
    return;
  }
  // Disocclusion: compare the nearest surface around this pixel with the
  // nearest around where it was last frame. A mismatch does not throw the
  // history away: thin things (grass blades, leaf and roof edges) land on a
  // different surface each frame as the jitter moves, and dropping history
  // there showed the raw jittered frame, which shimmered. Instead it clips
  // the history hard to this frame's colours and leans on this frame, which
  // still stops a revealed surface from ghosting.
  ivec2 prevPx = ivec2(prevDepthUv * sz);
  float oldDepth = 2.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      oldDepth = min(oldDepth, texelFetch(uPrevDepth, clamp(prevPx + ivec2(x, y), ivec2(0), maxPx), 0).r);
    }
  }
  float expectedZ = viewDepth(nearD, uClip) + (mv.a > 0.5 ? motionFwd(mv) : 0.0);
  float oldZ = viewDepth(oldDepth, uPrevClip);
  bool moved = (nearD >= 1.0) != (oldDepth >= 1.0) ||
    (nearD < 1.0 && abs(expectedZ - oldZ) > max(1.0, expectedZ * 0.03));

  // Clip the history toward the box's centre until it lies inside it.
  vec3 hist = toYCoCg(historyAt(prevUv, sz));
  float boxK = moved ? 0.6 : 1.25;
  vec3 lo = mean - sigma * boxK, hi = mean + sigma * boxK;
  vec3 ctr = 0.5 * (lo + hi), ext = max(0.5 * (hi - lo), vec3(1e-4));
  vec3 rel = (hist - ctr) / ext;
  float m = max(abs(rel.x), max(abs(rel.y), abs(rel.z)));
  if (m > 1.0) hist = ctr + (hist - ctr) / m;

  // Faster pixels lean on this frame (less smear, a little less smoothing).
  float speedPx = length(off * sz);
  float a = max(mix(0.1, 0.35, clamp(speedPx / 8.0, 0.0, 1.0)), moved ? 0.3 : 0.0);
  a = mix(a, 0.85, smoothstep(0.02, 0.45, reactive));
  vec3 col = mix(fromYCoCg(hist), cur.rgb, a);
  oCol = vec4(clamp(col, 0.0, uOutputPeak), cur.a);
}
`;

/**
 * Temporal upscaling: the scene renders smaller than the history (up to 1.5x
 * per side), and each history pixel is rebuilt from it over frames.
 * The jitter moves the small frame's samples around inside each output pixel,
 * so across the sequence (longer as the ratio grows) every output pixel gets samples near its own
 * centre. Each frame, an output pixel gathers the 3×3 nearest samples weighted
 * by distance, and blends them in by how close the nearest one landed: a
 * sample right on the pixel counts fully, a distant one barely. History
 * clipping, motion and the disocclusion test work as in TAA_FS, on the small
 * frame's neighbourhood.
 */
export const TAAU_FS = `#version 300 es
precision highp float;
uniform sampler2D uCur;
uniform sampler2D uHist;
uniform sampler2D uMotion;
uniform sampler2D uDepthMap;
uniform sampler2D uPrevDepth;
// Glow alpha accumulates billboard coverage without touching scene depth.
uniform sampler2D uGlow;
uniform vec2 uClip;
uniform vec2 uPrevClip;
uniform vec2 uDepthJitterDelta;
/** This frame's scene offset, in render pixels. */
uniform vec2 uJitter;
/** How fast a sample's weight falls with its distance, in output pixels. */
uniform float uSampleK;
uniform float uHasHist;
uniform float uOutputPeak;
out vec4 oCol;
${MOTION_DECODE_GLSL}
${TAA_COMMON_GLSL}
void main() {
  vec2 outSz = vec2(textureSize(uHist, 0));
  vec2 rSz = vec2(textureSize(uCur, 0));
  ivec2 rMax = ivec2(rSz) - 1;
  vec2 uv = gl_FragCoord.xy / outSz;
  // This output pixel's centre among this frame's (jittered) render texels.
  vec2 pj = uv * rSz + uJitter;
  ivec2 c0 = ivec2(floor(pj));

  vec3 m1 = vec3(0.0), m2 = vec3(0.0);
  vec4 acc = vec4(0.0);
  float wSum = 0.0, wMax = 0.0;
  float reactive = 0.0;
  float nearD = 2.0;
  ivec2 nearPx = clamp(c0, ivec2(0), rMax);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 q = clamp(c0 + ivec2(x, y), ivec2(0), rMax);
      vec4 c = texelFetch(uCur, q, 0);
      // Distance in output pixels: only samples that land near this pixel's
      // centre count much, so the rebuilt detail stays sharp.
      vec2 d = (vec2(c0 + ivec2(x, y)) + 0.5 - pj) * (outSz / rSz);
      float w = exp(-uSampleK * dot(d, d));
      acc += c * w;
      wSum += w;
      wMax = max(wMax, w);
      reactive = max(reactive, texelFetch(uGlow, q, 0).a * w);
      vec3 yc = toYCoCg(c.rgb);
      m1 += yc;
      m2 += yc * yc;
      float dz = texelFetch(uDepthMap, q, 0).r;
      if (dz < nearD) { nearD = dz; nearPx = q; }
    }
  }
  vec4 cur = acc / max(wSum, 1e-4);
  if (uHasHist < 0.5) { oCol = cur; return; }
  vec3 mean = m1 / 9.0;
  vec3 sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3(0.0)));

  vec4 mv = texelFetch(uMotion, nearPx, 0);
  vec2 off = mv.a > 0.5 ? motionUv(mv) : vec2(0.0);
  vec2 prevUv = uv + off;
  if (prevUv.x < 0.0 || prevUv.y < 0.0 || prevUv.x > 1.0 || prevUv.y > 1.0) { oCol = cur; return; }
  vec2 prevDepthUv = prevUv + uDepthJitterDelta;
  if (any(lessThan(prevDepthUv, vec2(0.0))) || any(greaterThanEqual(prevDepthUv, vec2(1.0)))) { oCol = cur; return; }
  ivec2 prevPx = ivec2(prevDepthUv * rSz);
  float oldDepth = 2.0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      oldDepth = min(oldDepth, texelFetch(uPrevDepth, clamp(prevPx + ivec2(x, y), ivec2(0), rMax), 0).r);
    }
  }
  float expectedZ = viewDepth(nearD, uClip) + (mv.a > 0.5 ? motionFwd(mv) : 0.0);
  float oldZ = viewDepth(oldDepth, uPrevClip);
  bool moved = (nearD >= 1.0) != (oldDepth >= 1.0) ||
    (nearD < 1.0 && abs(expectedZ - oldZ) > max(1.0, expectedZ * 0.03));

  vec3 hist = toYCoCg(historyAt(prevUv, outSz));
  float boxK = moved ? 0.6 : 1.25;
  vec3 lo = mean - sigma * boxK, hi = mean + sigma * boxK;
  vec3 ctr = 0.5 * (lo + hi), ext = max(0.5 * (hi - lo), vec3(1e-4));
  vec3 rel = (hist - ctr) / ext;
  float m = max(abs(rel.x), max(abs(rel.y), abs(rel.z)));
  if (m > 1.0) hist = ctr + (hist - ctr) / m;

  // As TAA_FS, scaled by how close this frame's nearest sample landed. A
  // disocclusion leans on this frame as TAA_FS does (0.3), less where no
  // sample landed near this pixel: thin things (grass, leaf and roof edges)
  // trip the depth test every frame at the small size, and taking 45% of the
  // sparse frame there showed it raw, with no anti-aliasing. The hard clip
  // above (boxK 0.6) still stops a revealed surface from ghosting.
  float speedPx = length(off * rSz);
  float a = max(mix(0.12, 0.4, clamp(speedPx / 8.0, 0.0, 1.0)) * wMax, moved ? 0.3 * mix(0.5, 1.0, wMax) : 0.0);
  a = mix(a, 0.85, smoothstep(0.02, 0.45, reactive));
  vec3 col = mix(fromYCoCg(hist), cur.rgb, a);
  oCol = vec4(clamp(col, 0.0, uOutputPeak), cur.a);
}
`;

/**
 * Copies the resolved frame to the screen with the vignette and grain. After
 * temporal upscaling it first sharpens (contrast-adaptive, as AMD's CAS): each
 * pixel pulls away from its four neighbours, less where it is already near
 * black or white, so rebuilt edges regain their crispness without halos.
 */
export const TAA_FINISH_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uPostVig;
uniform float uPostGrain;
uniform float uPostSeed;
/** 0 = off, 1 = strongest. */
uniform float uSharpen;
uniform float uOutputScale;
uniform float uOutputPeak;
out vec4 oCol;
${POST_FINISH_GLSL}
void main() {
  vec2 sz = vec2(textureSize(uTex, 0));
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(uTex, px, 0);
  vec3 rgb = c.rgb;
  if (uSharpen > 0.0) {
    ivec2 mx = ivec2(sz) - 1;
    vec3 n = texelFetch(uTex, clamp(px + ivec2(0, 1), ivec2(0), mx), 0).rgb;
    vec3 s = texelFetch(uTex, clamp(px - ivec2(0, 1), ivec2(0), mx), 0).rgb;
    vec3 e = texelFetch(uTex, clamp(px + ivec2(1, 0), ivec2(0), mx), 0).rgb;
    vec3 w = texelFetch(uTex, clamp(px - ivec2(1, 0), ivec2(0), mx), 0).rgb;
    vec3 lo = min(rgb, min(min(n, s), min(e, w)));
    vec3 hi = max(rgb, max(max(n, s), max(e, w)));
    vec3 amp = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, vec3(1e-4)), 0.0, 1.0));
    vec3 k = amp * (-1.0 / mix(8.0, 5.0, uSharpen));
    rgb = clamp((rgb + (n + s + e + w) * k) / (1.0 + 4.0 * k), 0.0, uOutputPeak);
  }
  oCol = vec4(clamp(postFinish(rgb, c.a, gl_FragCoord.xy / sz), 0.0, uOutputPeak) * uOutputScale, c.a);
}
`;
