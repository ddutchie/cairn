/**
 * Enhanced world shaders (Phase 1 + 4): per-pixel 16-point-light shading,
 * smooth fog, Fresnel rim, animated water ripples, HDR bright-extract (oGlow)
 * + G-Buffer normal/material (oNorm).
 */

import { GI_SCENE_GLSL } from "./aogi";
import { MOTION_FS_GLSL, MOTION_VS_GLSL } from "./motion";
import { PT_SHADOW_GLSL } from "./pt-shadow";
import { SCORCH_GLSL } from "./scorch";
import { PUDDLE_GLSL } from "./puddle";

export const ENH_PORT_VS = `#version 300 es
in vec3 aPos;
in vec3 aCtr;
in vec3 aNrm;
in vec3 aCol;
in vec3 aPreA;
in vec3 aPreB;
in vec4 aMist;
in vec4 aFlags;
in vec4 aEmit;
in vec3 aVel;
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
out vec3 vWorldPos;
flat out vec3 vNrm;
flat out vec3 vBase;
flat out vec4 vMist;
flat out vec4 vFlags;
flat out vec4 vEmit;
/** 0 matte, 1 metal, 2 ice, 3 gloss, 4 crystal, 5 wax, 6 thin (FINISH in raster3d.ts). */
flat out float vFinish;
${MOTION_VS_GLSL}
void main() {
  vec3 n = aNrm;
  if (dot(n, uEye - aCtr) < 0.0) n = -n;
  vWorldPos = aPos;
  vNrm = n;
  vBase = aCol;
  vMist = aMist;
  vFlags = aFlags;
  vFinish = max(aFlags.x - 1.0, 0.0);
  vEmit = aEmit;
  vec3 d = aPos - uEye;
  float z = dot(d, uFwd);
  float cx = dot(d, uRight) * uFocal / uHw;
  float cy = dot(d, uUp) * uFocal / uHh;
  // Algebraically identical to (1 - 2*t)*z without dividing by z, so off-screen
  // shadow-caster triangles crossing z <= 0 behind the camera clip cleanly (no NaN).
  float cz = ((uFar + uNear) * z - 2.0 * uFar * uNear) / (uFar - uNear);
  gl_Position = vec4(cx, cy, cz, z);
  gl_Position.xy += uTaaJitter * z;
  writeMotion(aPos, aVel, uEye, uRight, uUp, uFwd, uFocal, uHw, uHh);
}
`;

export const ENH_MESH_VS = `#version 300 es
in vec3 aPos;
in vec3 aNrm;
in vec3 aCol;
in vec3 aMeshMeta;
in vec4 iRow0;
in vec4 iRow1;
in vec4 iRow2;
in vec4 iStyle;
in vec4 iSway;
in vec4 iMat;
in vec3 iVel;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform float uNear;
uniform float uFar;
uniform vec2 uTaaJitter;
out vec3 vWorldPos;
flat out vec3 vNrm;
flat out vec3 vBase;
flat out vec4 vMist;
flat out vec4 vFlags;
flat out vec4 vEmit;
/** 0 matte, 1 metal, 2 ice, 3 gloss, 4 crystal, 5 wax, 6 thin (FINISH in raster3d.ts). */
flat out float vFinish;
${MOTION_VS_GLSL}
void main() {
  vec4 lp = vec4(aPos, 1.0);
  vec3 wp = vec3(dot(lp, iRow0), dot(lp, iRow1), dot(lp, iRow2));
  if (any(notEqual(iSway.xyz, vec3(0.0)))) {
    float h = max(0.0, aPos.z) * iSway.w;
    float w = aMeshMeta.y < 0.0 ? h * h : aMeshMeta.y;
    wp += iSway.xyz * w;
    if (iSway.z != 0.0 && w > 0.0) wp.z = max(iRow2.w + 0.1, wp.z);
  }
  vec3 n = vec3(dot(aNrm, iRow0.xyz), dot(aNrm, iRow1.xyz), dot(aNrm, iRow2.xyz));
  float n2 = dot(n, n);
  n = n2 > 1e-12 ? n * inversesqrt(n2) : vec3(0.0, 0.0, 1.0);
  float emission = iStyle.y < 0.0 ? aMeshMeta.x : iStyle.y;
  float tint = iStyle.y < 0.0 && emission > 0.0 ? max(iStyle.x, 1.15) : iStyle.x;
  vWorldPos = wp;
  vNrm = n;
  vBase = clamp(aCol * tint, 0.0, 255.0);
  vMist = vec4(0.0);
  vFlags = vec4(iStyle.w, 0.0, 0.0, 0.0);
  vFinish = aMeshMeta.z;
  vEmit = vec4(emission, iStyle.z, iMat.x, iMat.y);
  vec3 d = wp - uEye;
  float z = dot(d, uFwd);
  float cx = dot(d, uRight) * uFocal / uHw;
  float cy = dot(d, uUp) * uFocal / uHh;
  float cz = ((uFar + uNear) * z - 2.0 * uFar * uNear) / (uFar - uNear);
  gl_Position = vec4(cx, cy, cz, z);
  gl_Position.xy += uTaaJitter * z;
  writeMotion(wp, iVel, uEye, uRight, uUp, uFwd, uFocal, uHw, uHh);
}
`;

export const ENH_PORT_FS = `#version 300 es
precision highp float;
in vec3 vWorldPos;
flat in vec3 vNrm;
flat in vec3 vBase;
flat in vec4 vMist;
flat in vec4 vFlags;
flat in vec4 vEmit;
flat in float vFinish;
${SCORCH_GLSL}
${PUDDLE_GLSL}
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
uniform float uHdrHighlights;
uniform float uGradeSat;
uniform float uStippleFlip;
uniform float uTime;
uniform float uDebugView;
uniform int uWakeCount;
/** Ripple frequency on water and puddles (1 outdoors; finer in the cave). */
uniform float uWaterScale;
uniform vec4 uWakePos[16];
uniform vec2 uWakeVel[16];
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

// Soft shadow edges: 8 taps on a Vogel (golden-angle spiral) disk of radius
// 1, scaled to the penumbra width in texels. Interleaved gradient noise turns
// the disk per pixel, so the edge reads as an even gradient instead of the
// stair-steps a fixed grid leaves on diagonal edges.
const vec2 PCF_DISK[8] = vec2[8](
  vec2(0.2500, 0.0000), vec2(-0.3193, 0.2925), vec2(0.0489, -0.5569), vec2(0.4024, 0.5249),
  vec2(-0.7385, -0.1306), vec2(0.6996, -0.4450), vec2(-0.2340, 0.8705), vec2(-0.4463, -0.8593)
);

// The disk's per-pixel rotation, pre-scaled by the radius in uv units.
mat2 pcfRotation(float radius) {
  float a = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float c = cos(a) * radius, s = sin(a) * radius;
  return mat2(c, s, -s, c);
}

float samplePtShadow(int slot, vec3 wp, vec3 n) {
  vec3 toLight = uPtShadowPos[slot] - wp;
  float rawDist = length(toLight);
  float range = uPtShadowPrm[slot].x;
  if (rawDist < 21.0 || rawDist >= range) return 1.0;
  float ndl = clamp(dot(n, toLight / rawDist), 0.0, 1.0);
  float normalOff = mix(1.0, 0.12, ndl);
  vec3 v = (wp + n * normalOff) - uPtShadowPos[slot];
  float dist = length(v);
  if (dist < 21.0 || dist >= range) return 1.0;
  vec2 baseUv;
  if (!ptShadowUv(slot, v, baseUv)) return 1.0;
  float cur = dist / range;
  float slope = sqrt(max(0.0, 1.0 - ndl * ndl)) / max(ndl, 0.2);
  float bias = 0.003 + 0.0045 * clamp(slope, 0.0, 2.5);
  // 2 texels of penumbra.
  mat2 rot = pcfRotation(1.0);
  float vis = 0.0;
  for (int i = 0; i < 8; i++) {
    vis += (cur - bias <= unpackDepth(texture(uPtShadowMap, baseUv + (rot * PCF_DISK[i]) * (2.0 * PT_SHADOW_TEXEL)).rg)) ? 1.0 : 0.0;
  }
  float innerFade = smoothstep(21.0, 26.0, dist);
  float rangeFade = 1.0 - smoothstep(0.84, 1.0, cur);
  return mix(1.0, vis * 0.125, innerFade * rangeFade);
}

float sampleShadow(vec3 wp, vec3 n) {
  if (uHasShadow < 0.5) return 1.0;
  float ndl = clamp(dot(n, normalize(uSunDir)), 0.0, 1.0);
  float normalOff = mix(1.1, 0.08, ndl);
  vec4 lp = uLightVP * vec4(wp + n * normalOff, 1.0);
  vec3 p = lp.xyz * 0.5 + 0.5;
  if (p.x <= 0.01 || p.x >= 0.99 || p.y <= 0.01 || p.y >= 0.99 || p.z <= 0.0 || p.z >= 1.0) return 1.0;
  float slope = sqrt(max(0.0, 1.0 - ndl * ndl)) / max(ndl, 0.15);
  float bias = 0.00035 + 0.0006 * clamp(slope, 0.0, 3.0);
  // 2.2-texel penumbra with hardware 2x2 PCF per tap.
  float shadowSz = float(textureSize(uShadowMap, 0).x);
  mat2 rot = pcfRotation(2.2 / shadowSz);
  float refZ = p.z - bias;
  float vis = 0.0;
  for (int i = 0; i < 8; i++) {
    vis += texture(uShadowMap, vec3(p.xy + rot * PCF_DISK[i], refZ));
  }
  vis *= 0.125;
  float edge = smoothstep(0.01, 0.10, min(min(p.x, 1.0 - p.x), min(p.y, 1.0 - p.y)));
  return mix(1.0, vis, edge);
}

vec2 waterWake(vec2 p, float time, out float wakeFoam) {
  wakeFoam = 0.0;
  if (uWakeCount <= 0) return vec2(0.0);
  vec2 slope = vec2(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= uWakeCount) break;
    vec4 wk = uWakePos[i];
    vec2 d = p - wk.xy;
    float r = max(wk.z, 1.0);
    float d2 = dot(d, d);
    if (d2 >= r * r) continue;
    float dist = sqrt(d2);
    float uDist = dist / r;
    float env = (1.0 - uDist) * (1.0 - uDist) * wk.w;
    vec2 dir = dist > 0.1 ? d / dist : vec2(1.0, 0.0);
    vec2 vel = uWakeVel[i];
    float speed = length(vel);
    float phase = dist * 0.48 * uWaterScale - time * 5.2;
    float ring = cos(phase) * env * (0.22 + min(speed, 2.5) * 0.12);
    slope += dir * ring;
    if (speed > 0.15) {
      vec2 vd = vel / speed;
      float along = dot(dir, vd);
      float perp = abs(dir.x * vd.y - dir.y * vd.x);
      float vWave = sin((perp * 1.4 - along * 0.65) * dist * 0.42 * uWaterScale - time * 6.0) * env * min(speed, 2.5) * 0.14;
      slope += dir * vWave;
    }
    float crest = max(0.0, sin(phase) * 0.5 + 0.5) * smoothstep(0.06, 0.24, uDist);
    wakeFoam += crest * env * (0.16 + min(speed, 2.5) * 0.28);
  }
  return clamp(slope, vec2(-0.45), vec2(0.45));
}

// Light let through from behind or within, per light: toL points at it, d units away.
// Wax soaks light up within a few units; thin things show whatever is behind them.
float glowThrough(vec3 n, vec3 v, vec3 toL, float d, float finish) {
  bool thin = finish > 5.5;
  bool wax = finish > 4.5 && !thin;
  float wrap = wax ? 0.4 : 0.12;
  float back = max(wrap - dot(n, toL), 0.0) / (1.0 + wrap);
  float along = pow(max(dot(v, -normalize(toL + n * 0.3)), 0.0), 3.0);
  return (0.45 * back + (thin ? 0.35 : 0.7) * along) * (wax ? 5.0 * exp(-d / 9.0) : 1.0);
}

void main() {
  oMotion = motionValue();
  vec3 base = vBase * scorchTint(vWorldPos.xy);
  float puddle = puddleMask(vWorldPos.xy);
  float shelter = landShelter(vWorldPos.xy);
  base *= (1.0 - 0.22 * uLandWet.x * (1.0 - 0.85 * shelter)) * (1.0 - 0.16 * puddle);
  // Props and creatures soak too, their tops most.
  float propWet = uWetExtra.y * (0.55 + 0.45 * max(vNrm.z, 0.0));
  // Stone, bark and thatch drink the rain and darken; what is polished only gets a film.
  base *= 1.0 - (vFinish < 0.5 ? 0.28 : 0.1) * propWet;
  // The film of water rain leaves on everything open to the sky: patchy on the ground, thickest round puddles.
  float groundFilm = uLandWet.x * (1.0 - shelter) * wetPatch(vWorldPos.xy) * max(vNrm.z, 0.0);
  float film = max(groundFilm, propWet);
  base *= 1.0 - 0.2 * groundFilm;
  if (vFlags.w > 0.5) {
    ivec2 px = ivec2(gl_FragCoord.xy);
    if (((px.x + px.y + int(uStippleFlip)) & 1) != 0) discard;
  }

  vec3 n = vNrm;
  vec3 vDir = normalize(uEye - vWorldPos);
  bool isWater = vEmit.z >= 0.3 && vEmit.w >= 12.0 && abs(n.z) > 0.88;
  float wakeFoam = 0.0;
  bool wetGround = uLandWet.x * (1.0 - shelter) > 0.05;
  vec3 rings = isWater || puddle > 0.02 || wetGround ? rainRings(vWorldPos.xy, uTime, uWetExtra.x) : vec3(0.0);
  if (isWater) {
    // Phase 4: animated per-pixel water ripple normal perturbation + wake ripples.
    vec2 wp = vWorldPos.xy * uWaterScale;
    float w1 = sin(wp.x * 0.28 + uTime * 2.1 + wp.y * 0.14);
    float w2 = cos(wp.y * 0.34 - uTime * 1.7 + wp.x * 0.11);
    vec2 ws = waterWake(vWorldPos.xy, uTime, wakeFoam) + rings.xy;
    n = normalize(vec3(n.x + w1 * 0.09 + ws.x, n.y + w2 * 0.09 + ws.y, n.z));
  } else if (puddle > 0.02) {
    float pf = 0.0;
    vec2 ws = waterWake(vWorldPos.xy, uTime, pf) * 0.7 + rings.xy;
    n = normalize(vec3(n.x + ws.x * puddle, n.y + ws.y * puddle, n.z));
  }

  vec3 light;
  vec3 spec = vec3(0.0);
  bool metal = vFinish > 0.5 && vFinish < 1.5;
  bool ice = vFinish > 1.5 && vFinish < 2.5;
  bool dull = vFinish > 4.5; // wax and thin things
  bool gloss = vFinish > 2.5 && !dull;
  // How worn a metal or gloss is, 0 polished to 1: the finish's fraction (raster3d.ts). Rain fills the scratches.
  float rough = metal ? (vFinish - 1.0) * 2.5 : (gloss && vFinish < 3.5 ? (vFinish - 3.0) * 2.5 : 0.0);
  rough *= 1.0 - 0.65 * propWet;
  // Light from behind or within (ice, crystal, wax, thin things), before the material colours it.
  bool clear = ice || vFinish > 3.5;
  vec3 through = vec3(0.0);
  // Metal colours what it mirrors, ice mirrors white, gloss is half and half.
  vec3 glintTint = mix(vec3(1.0), base / max(max(base.r, max(base.g, base.b)), 1.0), metal ? 1.0 : (gloss ? 0.5 : 0.0));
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
      if (film > 0.02 && pd > 0.0) {
        // Firelight and lanterns shine off the water film.
        spec += uPtCol[i] * (atten * ptVis * (groundFilm > 0.0 ? 0.25 : 0.75) * film * pow(max(dot(n, normalize(l / max(d, 0.001) + vDir)), 0.0), 18.0));
      }
      if (vFinish > 0.5 && pd > 0.0) {
        float nh = max(dot(n, normalize(l / max(d, 0.001) + vDir)), 0.0);
        spec += uPtCol[i] * glintTint * (atten * ptVis * (metal ? mix(0.65, 0.2, rough) * pow(nh, mix(20.0, 5.0, rough)) : (gloss ? mix(0.55, 0.16, rough) * pow(nh, mix(32.0, 7.0, rough)) : (dull ? (vFinish < 5.5 ? 0.12 * pow(nh, 10.0) : 0.0) : 0.4 * pow(nh, 48.0)))));
      }
      if (clear) {
        // No shadow term: these faces shade themselves, and that is the light let through.
        through += uPtCol[i] * (atten * glowThrough(n, vDir, l / max(d, 0.001), d, vFinish));
      }
    }
    float h = n.z * 0.5 + 0.5;
    vec3 amb = mix(uGround, uAmbient, h);
    // GI-lit (High): opaque matte/glossy surfaces take their ambient from the
    // GI buffer; water and emissive keep the hemisphere.
    if (uIndirect > 0.5 && !isWater && vEmit.x <= 0.25) {
      vec4 g = giAmbient(vWorldPos);
      if (g.a > 0.5) amb = g.rgb;
    }
    vec3 fill = vec3(0.0);
    if (uHasFill > 0.5) {
      float fd = dot(n, uFillDir);
      if (fd > 0.0) fill = uFillCol * fd;
    }
    // Phase 1: subtle Fresnel rim light on non-flat upright surfaces so characters/props pop at night.
    float rimK = (1.0 - abs(n.z)) * pow(1.0 - clamp(dot(n, vDir), 0.0, 1.0), 3.0) * 0.14;
    vec3 rim = (uAmbient + uSunCol * 0.45) * rimK;
    if (clear) through += uSunCol * (vEmit.y * (0.5 * pow(max(dot(vDir, -uSunDir), 0.0), 3.0) + (vFinish > 5.5 ? 0.3 * max(-sd, 0.0) : 0.0)));
    light = amb + uSunCol * sunF + fill + acc + rim;
    float gloss = vEmit.z + 0.08 * uLandWet.x * (1.0 - shelter) + 0.45 * puddle + 0.12 * propWet;
    if (gloss > 0.0 && vEmit.w > 0.0 && sunF > 0.0) {
      vec3 hv = normalize(uSunDir + vDir);
      float d = dot(n, hv);
      if (d > 0.0) spec += uSunCol * (pow(d, mix(vEmit.w, 24.0, puddle)) * gloss * sunVis);
    }
  } else {
    light = vec3(1.0);
  }

  // Debug view 9 (shadow): black shadows on white, straight from the raw
  // shadow terms (no 0.42/0.22 floor the composite applies).
  // Debug view 12 (albedo): the raw base colour, unlit and ungraded.
  if (uDebugView > 11.5) {
    oCol = vec4(clamp(mix(base, uFogCol, puddle * 0.28) * (1.0 / 255.0), 0.0, 1.0), 1.0);
    oGlow = vec4(0.0);
    oNorm = vec4(n * 0.5 + 0.5, 0.12);
    return;
  }
  if (uDebugView > 8.5) {
    float v = dbgSunRaw * dbgPtRaw;
    oCol = vec4(vec3(v), 1.0);
    oGlow = vec4(0.0);
    oNorm = vec4(n * 0.5 + 0.5, 0.12);
    return;
  }

  // It comes out deeper in the material's own colour (ice and crystal filter out most of the light's),
  // and never brighter than a lit face.
  if (clear && vFinish < 4.5) through = mix(through, vec3(dot(through, vec3(0.299, 0.587, 0.114))), 0.7);
  if (clear) light += min(through, vec3(0.8)) * mix(vec3(1.0), base / max(max(base.r, max(base.g, base.b)), 1.0), 0.6);
  vec3 rawLit = base * light + base * vEmit.x + spec * 255.0;
  // The ground's own sheen does not depend on the view, or it would slide along with the camera.
  rawLit = mix(rawLit, uFogCol, groundFilm * (1.0 - puddle) * 0.05);
  // Drops landing: bright rings on standing water, fainter on wet earth.
  float splash = rings.z * (isWater ? 90.0 : max(90.0 * puddle, 20.0 * groundFilm));
  rawLit += min(light, vec3(1.2)) * splash;
  float puddleFresnel = pow(1.0 - clamp(dot(n, vDir), 0.0, 1.0), 3.0);
  rawLit = mix(rawLit, uFogCol, puddle * (0.12 + 0.26 * puddleFresnel));
  if (isWater) {
    float fres = pow(1.0 - clamp(dot(n, vDir), 0.0, 1.0), 3.0);
    float shimmer = 0.5 + 0.5 * sin(vWorldPos.x * 0.42 + uTime * 2.8 - vWorldPos.y * 0.25);
    rawLit = mix(rawLit, uFogCol * (1.06 + shimmer * 0.08), fres * 0.34);
    if (wakeFoam > 0.01) {
      float foamK = clamp(wakeFoam * 0.65, 0.0, 0.75);
      float lum = dot(rawLit, vec3(0.299, 0.587, 0.114));
      rawLit = mix(rawLit, min(mix(rawLit, vec3(lum * 1.6 + 40.0), 0.85), vec3(255.0)), foamK);
    }
  }
  vec3 lit = min(rawLit, vec3(uMaxCh));
  vec3 misted = lit + (vMist.yzw - lit) * vMist.x;
  float pixZ = dot(vWorldPos - uEye, uFwd);
  float fog = clamp((pixZ - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 0.85);
  vec3 fogged = misted + (uFogCol - misted) * fog;

  // Phase 2: HDR bright/emissive extract in oGlow + G-Buffer world normal & reflectivity in oNorm.
  vec3 over = max(rawLit - vec3(232.0), vec3(0.0)) * (1.0 / 255.0);
  vec3 emGlow = base * (vEmit.x * (1.0 / 255.0));
  vec3 glowCol = (over * 0.9 + emGlow * 1.15 + spec * 1.1) * (1.0 - fog);
  if (uHdrHighlights < 0.5) glowCol = clamp(glowCol, 0.0, 1.0);
  // Alpha tells TAA the pixel is changing, or it would average the moving rings away.
  oGlow = vec4(glowCol, min(splash / 60.0, 0.5));
  // Material tag: 0 = sky, 0.04 = self-emissive (flames/crystals, skip AO darkening),
  // 0.12 = matte surface (both lit & pre-shaded games like Tideglass),
  // 0.12..0.77 = glossy/wet specular (shin >= 11), ice and gloss, 0.84 (worn) .. 0.94 (polished) = metal (tinted SSR), 1.0 = water (full SSR).
  float glossy = clamp((vEmit.w >= 11.0 ? vEmit.z * 0.65 : 0.0) + puddle * 0.42 + film * (groundFilm > 0.0 ? 0.03 : 0.15), 0.0, 0.65);
  if (ice) glossy = max(glossy, 0.5);
  if (gloss) glossy = max(glossy, 0.2 * (1.0 - rough));
  float mat = vEmit.x > 0.25 ? 0.04 : (isWater ? 1.0 : (metal ? 0.94 - 0.1 * rough : 0.12 + glossy));
  oNorm = vec4(n * 0.5 + 0.5, mat);

  vec3 c = clamp(floor(fogged + 0.5), 0.0, uGradeMax);
  // Preserve energy above the display range alongside the authored grade.
  vec3 headroom = max(rawLit - 255.0, 0.0) * (uHdrHighlights * (1.0 - fog) * (1.0 - vMist.x) / 255.0);
  if (uHasGrade > 0.5) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = clamp(floor(l + (c - l) * uGradeSat), 0.0, uGradeMax);
    vec3 g = vec3(
      texelFetch(uGrade, ivec2(int(c.r), 0), 0).r,
      texelFetch(uGrade, ivec2(int(c.g), 0), 0).g,
      texelFetch(uGrade, ivec2(int(c.b), 0), 0).b);
    oCol = vec4(g + headroom, 1.0);
  } else {
    oCol = vec4(c * (1.0 / 255.0) + headroom, 1.0);
  }
}
`;
