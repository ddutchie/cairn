/**
 * Half-res 3D world-space volumetric fog & light-scattering pass
 * (in-scatter RGB + transmittance) plus its depth-aware blur + temporal
 * resolve (a 6- to 12-step march smoothed toward ~48-step cinematic mist).
 */

/**
 * March steps for this frame's mist: 12 where it is thick (night, misty days),
 * down to 6 in thin daytime air, where the fog adds little to the frame and the
 * jitter plus the temporal resolve hide the coarser march. `amount` is the
 * mist's `PortMistUniforms.amount`; the shader's `volK` uses the same ramp.
 */
export function volSteps(amount: number, high = false): number {
  const x = Math.min(1, Math.max(0, (amount - 0.2) / 0.32));
  const volK = x * x * (3 - 2 * x);
  const base = Math.round(6 + 6 * volK);
  return high ? base * 2 : base;
}

// Half-res 3D world-space volumetric fog & shadow-map light-scattering pass.
// Outputs vec4(inScatterRGB, transmittance) at blurW x blurH:
// - Height-layered dusk/night/dawn valley fog drifting with 3D wind noise
// - Interactive wake parting & tangential vortex swirl around player/fire/spell wakes
// - Real 3D sun/moon god-rays sampled from the directional shadow map
// - Volumetric campfire & torch light cones sampled from the point-light shadow atlas
import { BLUE_NOISE_GLSL } from "./noise";
import { PT_SHADOW_GLSL } from "./pt-shadow";

export const VOL_FS = `#version 300 es
precision highp float;
uniform sampler2D uDepthMap;
uniform sampler2D uShadowMap;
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
${PT_SHADOW_GLSL}uniform vec3 uPtPos[4];
uniform vec3 uPtCol[4];
uniform vec3 uPtPrm[4];
uniform int uPtCount;
uniform float uMistAmt;
uniform float uMistTop;
uniform float uMistDepth;
uniform vec3 uMistCol;
uniform float uHaze;
uniform float uFogDensity;
uniform float uShaftK;
uniform float uGlowK;
uniform float uVolEnc;
uniform vec4 uWakePos[16];
uniform vec2 uWakeVel[16];
uniform int uWakeCount;
// March steps, 6 to 12: fewer when the air is thin (volSteps).
uniform int uSteps;
uniform float uHasSpot;
uniform vec3 uSpotPos;
uniform vec3 uSpotDir;
uniform float uSpotCos;
uniform float uSpotRange;
uniform vec3 uSpotCol;
out vec4 oVol;

${BLUE_NOISE_GLSL}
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

float samplePtShadowVol(int slot, vec3 wp) {
  vec3 v = wp - uPtShadowPos[slot];
  float dist = length(v);
  float range = uPtShadowPrm[slot].x;
  if (dist < 14.5 || dist >= range) return 1.0;
  vec2 uv;
  if (!ptShadowUv(slot, v, uv)) return 1.0;
  float d = unpackDepth(texture(uPtShadowMap, uv).rg);
  return (dist / range - 0.016 <= d) ? 1.0 : 0.0;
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
  // so every step concentrates inside the fog, tree-canopy shafts, and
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
  float baseSigma = (0.00125 * uHaze + 0.0092 * volK) * uFogDensity;
  float cosSun = dot(rayDir, uSunDir);
  float sunPhase = mix(0.34, 1.0, clamp(hgPhase(cosSun, 0.56) * 1.55, 0.0, 1.75));
  float sunLum = dot(uSunCol, vec3(0.299, 0.587, 0.114));
  vec3 ambFog = mix(uMistCol * (1.0 / 255.0), uAmbient * 0.55 + uFogCol * (0.45 / 255.0), 0.38);

  // Only the wakes this ray passes near (its ground track within a wake's reach),
  // so the 16-wake loop runs once per pixel instead of once per step.
  vec2 trackA = (uEye + rayDir * tBegin).xy;
  vec2 trackB = (uEye + rayDir * tEnd).xy;
  vec2 trackD = trackB - trackA;
  float trackL2 = max(dot(trackD, trackD), 1e-4);
  int nearWake[16];
  int nearCount = 0;
  for (int w = 0; w < 16; w++) {
    if (w >= uWakeCount) break;
    vec4 wp = uWakePos[w];
    vec2 c = trackA + trackD * clamp(dot(wp.xy - trackA, trackD) / trackL2, 0.0, 1.0);
    vec2 off = wp.xy - c;
    float rr = wp.z * 1.5;
    if (dot(off, off) < rr * rr) nearWake[nearCount++] = w;
  }

  float dt = span / float(uSteps);
  float jitter = fract(blueNoise(gl_FragCoord.xy).r + uJitter);
  float T = 1.0;
  vec3 scatter = vec3(0.0);

  for (int i = 0; i < 24; i++) {
    if (i >= uSteps) break;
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
    for (int k = 0; k < 16; k++) {
      if (k >= nearCount) break;
      int w = nearWake[k];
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

    // Flames burn the air around them clear: a sphere around each point light, a quarter of
    // its reach (at most 50 units), so the flame reads crisply and its glow stays a halo.
    float burn = 1.0;
    for (int p = 0; p < 4; p++) {
      if (p >= uPtCount) break;
      float clearR = min(0.25 / max(uPtPrm[p].y, 1e-4), 50.0);
      burn *= smoothstep(0.35, 1.0, length(Q - uPtPos[p]) / max(clearR, 1.0));
    }

    float n3 = fogNoise3D(Q + vec3(swirlOff, 0.0), uTime);
    float sigma = baseSigma * hDensity * n3 * (wakePart + rimPile) * burn;
    if (sigma < 1e-5) continue;

    // 1. Ambient valley mist illumination (subtle cool twilight/moon mist over river & woods)
    vec3 stepLight = ambFog * (0.20 + 0.32 * volK);

    // 2. Real 3D shadow-map volumetric sun/moon shafts
    if (sunLum > 0.03) {
      float sVis = sampleSunShadowVol(Q);
      stepLight += uSunCol * (sVis * sunPhase * (0.75 + 1.35 * volK) * uShaftK);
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
      float pVis = 1.0;
      for (int s = 0; s < 3; s++) {
        if (s >= uPtShadowCount) break;
        if (uPtShadowIdx[s] == p) pVis = mix(1.0, samplePtShadowVol(s, Q), uPtShadowPrm[s].y);
      }
      float pPhase = 0.45 + 0.55 * clamp(hgPhase(dot(rayDir, lv / max(ld, 0.1)), 0.35) * 2.0, 0.0, 1.5);
      stepLight += uPtCol[p] * (atten * pVis * pPhase * (0.78 + 0.85 * volK) * uGlowK);
    }

    float stepT = exp(-sigma * dt);
    scatter += T * stepLight * (1.0 - stepT);
    T *= stepT;
    if (T < 0.25) break;
  }

  // uVolEnc lifts faint scatter into range when the buffers are 8-bit; the composite divides it back out.
  oVol = vec4(clamp(scatter * uVolEnc, 0.0, 1.0), clamp(T, 0.38, 1.0));
}
`;


// Separable 9-tap depth-aware Gaussian blur + optional temporal reprojection resolve (on V pass)
// for the half-res volumetric fog buffer (smooths the jittered 6- to 12-step march into ~48-step cinematic mist).
export const VOL_BLUR_FS = `#version 300 es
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
      // Transport the fog pixel center by the depth sample's motion.
      vec2 histUv = uv + (pUv - cRef);
      if (histUv.x > 0.005 && histUv.x < 0.995 && histUv.y > 0.005 && histUv.y < 0.995) {
        vec4 hist = texture(uPrevVol, histUv);
        vec4 slack = vec4(0.05, 0.05, 0.05, 0.06);
        hist = clamp(hist, mn - slack, mx + slack);
        cur = mix(cur, hist, 0.78);
      }
    }
  }
  oVol = cur;
}
`;
