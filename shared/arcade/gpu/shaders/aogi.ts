/**
 * GTAO + Horizon-Visibility SSGI (half-res RGB = indirect bounce, A = AO)
 * plus the separable joint-bilateral + temporal-reprojection resolve.
 */

// Half-res GTAO + Horizon-Visibility SSGI pass (RGB = indirect bounce, A = AO factor).
// Runs at 1/4 pixel count with 3 golden-ratio temporally rotated slices × 4 banded taps per side (to 72 units),
// a second bounce fed back from last frame's resolved GI,
// temporally accumulated via world-space camera reprojection + neighborhood clamping,
// then joint-bilateral upsampled in COMP_FS using full-res depth + G-Buffer normals.
import { MOTION_DECODE_GLSL } from "./motion";
import { BLUE_NOISE_GLSL } from "./noise";
import { RAD_VOL_SAMPLE_GLSL } from "./radiance-vol";
import { SKY_DOME_GLSL } from "./sky";

/**
 * How the GI buffer stores light. Half-float targets (uGiEnc 1) keep it linear.
 * 8-bit targets (uGiEnc 4) store sqrt(x / 4): 0..4 fits, and faint bounce keeps
 * fine steps near black where linear 8-bit would band. The blur and temporal
 * passes work on the stored values; everything that reads light decodes.
 */
export const GI_CODEC_GLSL_BODY = `
vec3 giEncode(vec3 x) {
  return uGiEnc > 1.5 ? sqrt(clamp(x * 0.25, 0.0, 1.0)) : clamp(x, 0.0, 8.0);
}
vec3 giDecode(vec3 e) {
  return uGiEnc > 1.5 ? e * e * 4.0 : e;
}
`;
export const GI_CODEC_GLSL = GI_CODEC_GLSL_BODY;

/**
 * GI-lit scene shading (High, enhanced scene programs): the surface's ambient
 * is last frame's GI buffer at the point's position in last frame's view — sky
 * light through GTAO's bent normal, already shadowed, plus bounce. Because the
 * scene it then lights is what the next GI pass gathers from, light keeps
 * bouncing frame to frame. giAmbient().a is 0 off last frame's screen, where
 * the caller falls back to its hemisphere ambient.
 */
export const GI_SCENE_GLSL = `
uniform float uIndirect;
uniform float uGiEnc;
uniform sampler2D uGiLight;
uniform vec3 uGiEye;
uniform vec3 uGiRight;
uniform vec3 uGiUp;
uniform vec3 uGiFwd;
uniform vec3 uGiLens;
uniform sampler2D uGiPrevDepth;
uniform vec2 uGiPrevClip;
uniform vec2 uGiPrevJitter;
${GI_CODEC_GLSL_BODY}
vec4 giAmbient(vec3 wp) {
  vec3 d = wp - uGiEye;
  float z = dot(d, uGiFwd);
  if (z <= 0.5) return vec4(0.0);
  vec2 uv = vec2(dot(d, uGiRight) * uGiLens.x / uGiLens.y, dot(d, uGiUp) * uGiLens.x / uGiLens.z) / z * 0.5 + 0.5;
  if (uv.x < 0.002 || uv.y < 0.002 || uv.x > 0.998 || uv.y > 0.998) return vec4(0.0);
  // Last frame's light belongs to this surface only if last frame saw it
  // there. Any of four nearby depth texels will do: one texel alone flips
  // between a thin blade or an edge and what lies behind it as the TAA
  // jitter moves, and the ambient flickered with it.
  vec2 dUv = uv + uGiPrevJitter;
  vec2 dTx = 0.75 / vec2(textureSize(uGiPrevDepth, 0));
  float miss = 1e9;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i == 1 || i == 3 ? 1.0 : -1.0, i >= 2 ? 1.0 : -1.0) * dTx;
    float prevZ = 1.0 / mix(1.0 / uGiPrevClip.x, 1.0 / uGiPrevClip.y, texture(uGiPrevDepth, dUv + o).r);
    miss = min(miss, abs(prevZ - z));
  }
  if (miss > max(1.0, z * 0.03)) return vec4(0.0);
  return vec4(giDecode(texture(uGiLight, dUv).rgb), 1.0);
}
`;

export const AOGI_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uNormalMap;
uniform sampler2D uDepthMap;
uniform vec2 uDstSize;
uniform float uDetailScale;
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
uniform float uGiEnc;
// Last frame's resolved GI (encoded, see GI_CODEC_GLSL) and how much of it to bounce again.
uniform sampler2D uPrevGi;
uniform float uBounce;
// GI-lit mode: the scene pass left its hemisphere ambient out, and this pass
// outputs all indirect light (sky through the bent normal + bounce) instead of
// the bare bounce.
uniform float uIndirect;
uniform float uGiGain;
uniform vec3 uAmbient;
uniform vec3 uGround;
uniform float uSkyOn;
uniform vec3 uSkyTop;
uniform vec3 uSkyHor;
uniform vec3 uSkySunDir;
uniform vec3 uSkySunCol;
uniform float uBentView;
// Pass audit: 1 while AO is muted, so the GI-lit ambient carries no AO either.
uniform float uNoAo;
// Horizon slices per pixel: 3 on Balanced, 5 on High.
uniform int uSlices;
out vec4 oAoGi;
${GI_CODEC_GLSL}${SKY_DOME_GLSL}${RAD_VOL_SAMPLE_GLSL}

const float PI = 3.14159265;
// Tap distance bands (world units) for the GI/AO horizon march.
const float GI_BANDS[6] = float[6](0.5, 4.0, 8.0, 14.0, 34.0, 72.0);

// Light leaving a tapped surface: its direct light (plus bloom for bright
// emitters), and a share of the bounce light it received last frame, tinted by
// its colour, so light keeps bouncing a little further each frame. lod is the
// scene mip to read: far taps cover a wide footprint (cone-style prefiltering),
// so a small bright emitter reaches many taps a little instead of one tap fully
// and its neighbour not at all, which showed as grain round glowing pickups.
vec3 bounceRadiance(vec2 suv, float lod) {
  vec3 direct = textureLod(uScene, suv, lod).rgb;
  vec3 rad = direct + texture(uBloom, suv).rgb * 1.4;
  if (uBounce > 0.0) {
    float m = max(direct.r, max(direct.g, direct.b));
    // Surface colour from the lit scene's hue; unlit surfaces fall back to grey.
    vec3 albedo = mix(vec3(0.5), direct / max(m, 1e-3) * 0.6, clamp(m * 8.0, 0.0, 1.0));
    rad += giDecode(texture(uPrevGi, suv).rgb) * uBounce * albedo;
  }
  return rad;
}

${BLUE_NOISE_GLSL}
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
    // Sky and far background: in GI-lit mode the average ambient, so a surface
    // that moves into one of these pixels next frame isn't lit black.
    oAoGi = vec4(uIndirect > 0.5 ? giEncode((uGround + uAmbient) * 0.5) : vec3(0.0), 1.0);
    return;
  }

  vec3 P = worldPosAt(cUv, z0);
  // V points FROM surface point P TOWARD camera eye.
  vec3 V = normalize(uEye - P);
  vec3 nRaw = gN.rgb * 2.0 - 1.0;
  float nl = length(nRaw);
  vec3 N = nl > 1e-4 ? nRaw / nl : V;
  if (dot(N, V) < 0.0) N = -N;

  vec2 bn = blueNoise(gl_FragCoord.xy);
  float ang0 = fract(bn.r + uJitter) * PI;
  float jr = fract(bn.g + uJitter * 1.6180339);
  float R_ao = 16.0;
  // Bounce gathers out to 72 units. Each of the five taps per side covers its
  // own distance band (jittered within it), so near taps still feed the AO and
  // the far ones carry the fire's light across the clearing.
  float R_gi = 72.0;
  float visSum = 0.0;
  float wSum = 0.0;
  vec3 giAcc = vec3(0.0);
  vec3 bentAcc = vec3(0.0);

  int slices = clamp(uSlices, 1, 5);
  float sliceStep = PI / float(slices);
  for (int k = 0; k < 5; k++) {
    if (k >= slices) break;
    float ang = ang0 + float(k) * sliceStep;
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

    for (int i = 0; i < 5; i++) {
      float bandJitter = fract(jr + float(i) * 0.61803399);
      float ws = mix(GI_BANDS[i], GI_BANDS[i + 1], bandJitter);
      // uFocal projects directly into depth texels. The tap limits are in
      // base pixels so the distance bands keep their reach with Crisp.
      // The floor grows per tap, so on far surfaces the bands don't all clamp
      // to one texel and read it five times.
      float stepPx = clamp(ws * uFocal / max(z0, 1.0),
        (float(i) + 1.0) * uDetailScale, 96.0 * uDetailScale);
      // Each tap stands for the stretch of its slice since the last one.
      float tapLod = clamp(log2(stepPx) - 1.0, 0.75, 5.0);

      // Forward (+d2) tap
      vec2 sPx = floor(cPx + d2 * stepPx) + 0.5;
      vec2 suv = sPx / fullSz;
      float z1 = all(greaterThan(suv, vec2(0.0))) && all(lessThan(suv, vec2(1.0))) ? viewZ(suv) : uFar;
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
              vec3 rad = bounceRadiance(suv, tapLod);
              giSlice += rad * (nDotL * (0.20 + 0.80 * emitFace) * fallGi * dVis);
            }
            cMaxGiF = rawCos;
          }
        }
      }

      // Backward (-d2) tap
      sPx = floor(cPx - d2 * stepPx) + 0.5;
      suv = sPx / fullSz;
      z1 = all(greaterThan(suv, vec2(0.0))) && all(lessThan(suv, vec2(1.0))) ? viewZ(suv) : uFar;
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
              vec3 rad = bounceRadiance(suv, tapLod);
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
    // Bent normal: the cosine-weighted mean open direction of this slice
    // (Jimenez 2016), from the far GI horizons so hills and walls tilt it.
    float b0 = -acos(clamp(cMaxGiB, -1.0, 1.0));
    float b1 = acos(clamp(cMaxGiF, -1.0, 1.0));
    float t0 = (6.0 * sin(b0 - nAng) - sin(3.0 * b0 - nAng) + 6.0 * sin(b1 - nAng) - sin(3.0 * b1 - nAng)
      + 16.0 * sin(nAng) - 3.0 * (sin(b0 + nAng) + sin(b1 + nAng))) / 12.0;
    float t1 = (-cos(3.0 * b0 - nAng) - cos(3.0 * b1 - nAng) + 8.0 * cos(nAng)
      - 3.0 * (cos(b0 + nAng) + cos(b1 + nAng))) / 12.0;
    bentAcc += (orthoDir * t0 + V * t1) * projNLen;
    wSum += projNLen;
    giAcc += giSlice * projNLen;
  }

  float aoF = 1.0;
  if (mat > 0.08) {
    float rawAo = clamp(visSum / max(wSum, 1e-4), 0.0, 1.0);
    aoF = mix(1.0, pow(rawAo, 1.35), 0.78);
  }
  vec3 bounce = giAcc * (1.6 / max(wSum, 1e-4));
  float bl = length(bentAcc);
  vec3 bent = bl > 1e-4 ? bentAcc / bl : N;
  if (dot(bent, N) < 0.05) bent = normalize(bent + N * (0.05 - dot(bent, N)));
  if (uRadOn > 0.5) {
    // World-space radiance volume bounce: sample 4 rotated hemisphere directions biased
    // slightly above the tangent plane (not straight up into carved sky air) so warm
    // campfire/torch light wraps around trees, tents, rocks and cave walls even off-screen.
    vec3 tA = normalize(abs(N.z) < 0.9 ? cross(N, vec3(0.0, 0.0, 1.0)) : cross(N, vec3(1.0, 0.0, 0.0)));
    vec3 tB = cross(N, tA);
    vec3 worldBounce = vec3(0.0);
    for (int j = 0; j < 4; j++) {
      float a = ang0 * 2.0 + float(j) * (PI * 0.5);
      vec3 dir = normalize(tA * cos(a) + tB * sin(a) + N * 0.42);
      vec4 s1 = sampleRadVol(P + N * 3.0 + dir * 16.0);
      vec4 s2 = sampleRadVol(P + N * 3.0 + dir * 34.0);
      // Use radiance even when occupancy is partial (point-light glow in volume).
      worldBounce += s1.rgb * (0.35 + 0.65 * s1.a) * 0.65 + s2.rgb * (0.35 + 0.65 * s2.a) * 0.45;
    }
    bounce += min(worldBounce * 0.42, vec3(1.1));
  }
  vec3 outLight = bounce;
  // Bent-normal debug view: the unoccluded direction, coloured like the normal view.
  if (uBentView > 0.5) { oAoGi = vec4(bent * 0.5 + 0.5, aoF); return; }
  if (uIndirect > 0.5) {
    // Sky light: the game's ground-to-sky ambient seen along the bent normal,
    // tinted by the sky dome in that direction relative to its average colour
    // (warm toward a sunset, cool toward the moon, neutral on average), and
    // shadowed by GTAO's visibility. Bounce keeps the old composite scale.
    vec3 sky = mix(uGround, uAmbient, bent.z * 0.5 + 0.5);
    if (uSkyOn > 0.5) {
      vec3 dome = skyGradient(bent, uSkyTop, uSkyHor) + skyScatter(bent, uSkySunDir, uSkySunCol);
      vec3 avg = (uSkyTop + uSkyHor) * 0.5 + 1.0;
      sky *= clamp((dome + 1.0) / avg, vec3(0.6), vec3(1.8));
    }
    float vis = mat > 0.08 && uNoAo < 0.5 ? aoF : 1.0;
    outLight = sky * vis + bounce * (0.34 * uGiGain);
  }
  oAoGi = vec4(giEncode(outLight), aoF);
}
`;

// Separable 5-tap joint bilateral blur + optional temporal reprojection resolve (on V pass)
// for half-res GTAO + SSGI. Last frame's depth rejects history where the reprojected
// point was hidden (disocclusion), and variance clipping catches the rest.
export const AOGI_BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uAoGi;
uniform sampler2D uPrevAoGi;
uniform sampler2D uPrevDepth;
uniform float uHasPrevDepth;
uniform sampler2D uMotion;
uniform float uHasMotion;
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

${MOTION_DECODE_GLSL}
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
  // Weighted first and second moments of the light, for variance clipping.
  vec3 m1 = center.rgb;
  vec3 m2 = center.rgb * center.rgb;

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
    m1 += sv.rgb * w;
    m2 += sv.rgb * sv.rgb * w;
    if (w > 0.18) {
      mn = min(mn, sv);
      mx = max(mx, sv);
    }
    wTot += w;
  }
  vec4 cur = acc / wTot;

  // Temporal reprojection on the V pass: find where this point was last frame
  // and soft-clamp history to the current local neighborhood. The motion
  // target carries movers' own motion; without it, the camera's alone.
  if (uTemporal > 0.5 && z0 < uFar * 0.96) {
    vec2 ndc = cRef * 2.0 - 1.0;
    vec3 P = uEye + (uRight * (ndc.x * uHw / uFocal) + uUp * (ndc.y * uHh / uFocal) + uFwd) * z0;
    vec3 pd = P - uPrevEye;
    float pz = dot(pd, uPrevFwd);
    vec2 pUv = vec2(dot(pd, uPrevRight) * uPrevFocal / uPrevHw, dot(pd, uPrevUp) * uPrevFocal / uPrevHh) / max(pz, 1e-3) * 0.5 + 0.5;
    vec4 mv = uHasMotion > 0.5 ? texture(uMotion, cRef) : vec4(0.0);
    if (mv.a > 0.5) {
      pUv = cRef + motionUv(mv);
      pz = z0 + motionFwd(mv);
    }
    // Depth and AO/GI use different texel centers with supersampling.
    // Apply the motion of the depth sample to the AO/GI pixel center.
    vec2 motion = pUv - cRef;
    vec2 histUv = uv + motion;
    if (pz > uNear) {
      if (pUv.x > 0.005 && pUv.x < 0.995 && pUv.y > 0.005 && pUv.y < 0.995 &&
          histUv.x > 0.005 && histUv.x < 0.995 && histUv.y > 0.005 && histUv.y < 0.995) {
        vec4 hist = texture(uPrevAoGi, histUv);
        // Variance clipping: history may sit within 1.5 sigma of the local
        // mean, so noise in this frame no longer throws good history away the
        // way a tight min/max box did. AO keeps the min/max box.
        vec3 mean = m1 / wTot;
        vec3 sigma = sqrt(max(m2 / wTot - mean * mean, vec3(0.0)));
        vec3 box = sigma * 1.5 + 0.03;
        hist.rgb = clamp(hist.rgb, min(mn.rgb, mean - box), max(mx.rgb, mean + box));
        hist.a = clamp(hist.a, mn.a - 0.08, mx.a + 0.08);
        // Accumulate longer where the surface barely moved on screen (about 16
        // frames when still, 4 when moving), so the jittered taps average out.
        float motionPx = length(motion * uDstSize);
        float histW = mix(0.94, 0.76, clamp(motionPx * 0.5, 0.0, 1.0));
        // Disocclusion: last frame's depth at the reprojected spot should be
        // this point's depth as last frame's camera saw it. Something nearer
        // there (a hero or foe that has since moved off it) means the history
        // belongs to that mover, not this surface, so drop it.
        if (uHasPrevDepth > 0.5) {
          float pt = 1.0 - texture(uPrevDepth, pUv).r;
          float prevZ = 1.0 / (pt * (1.0 / uNear - 1.0 / uFar) + 1.0 / uFar);
          float gap = abs(prevZ - pz) / max(pz * 0.03 + 1.0, 1e-3);
          histW *= 1.0 - smoothstep(1.0, 2.0, gap);
        }
        cur = mix(cur, hist, histW);
      }
    }
  }
  oAoGi = cur;
}
`;
