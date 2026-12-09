/**
 * GPU-side rolling 3D world-space radiance volume (`sampler3D`, 64×64×24).
 *
 * Accumulates lit surface radiance from the G-buffer plus shadowed point lights
 * (campfires, torches, spells) into a snapped world-space 3D texture around the
 * camera focus. Gives WebGL2 true off-screen water/puddle reflections (`comp.ts`)
 * and off-screen wrap-around GI bounce (`aogi.ts`) with zero CPU submit cost.
 */
import { PT_SHADOW_GLSL } from "./pt-shadow";
import type { CamUniforms } from "./types";

export const RAD_VOL_W = 64;
export const RAD_VOL_H = 64;
export const RAD_VOL_D = 24;
export const RAD_VOXEL_XY = 5.0;
export const RAD_VOXEL_Z = 4.0;
export const RAD_EXTENT_X = RAD_VOL_W * RAD_VOXEL_XY;
export const RAD_EXTENT_Y = RAD_VOL_H * RAD_VOXEL_XY;
export const RAD_EXTENT_Z = RAD_VOL_D * RAD_VOXEL_Z;

/** Snapped world-space minimum corner of the rolling 3D volume around the camera focus. */
export function radVolOrigin(cam: Pick<CamUniforms, "eye" | "fwd">, out: [number, number, number]): void {
  const focusDist = cam.fwd[2] < -0.05
    ? Math.max(100, Math.min(240, cam.eye[2] / Math.max(0.25, -cam.fwd[2])))
    : 140;
  const cx = cam.eye[0] + cam.fwd[0] * focusDist;
  const cy = cam.eye[1] + cam.fwd[1] * focusDist;
  const cz = cam.eye[2] + cam.fwd[2] * focusDist;
  out[0] = Math.round((cx - RAD_EXTENT_X * 0.5) / RAD_VOXEL_XY) * RAD_VOXEL_XY;
  out[1] = Math.round((cy - RAD_EXTENT_Y * 0.5) / RAD_VOXEL_XY) * RAD_VOXEL_XY;
  // Bias Z upward so ground, trees, campfire flames, and cave ceilings all fit cleanly.
  out[2] = Math.round((cz - RAD_EXTENT_Z * 0.28) / RAD_VOXEL_Z) * RAD_VOXEL_Z;
}

/** Shared GLSL lookup + 6-step cone trace for `comp.ts` (SSR fallback) and `aogi.ts` (off-screen GI). */
export const RAD_VOL_SAMPLE_GLSL = `
uniform highp sampler3D uRadVol;
uniform vec3 uRadOrigin;
uniform vec3 uRadInvExtent;
uniform float uRadOn;

vec4 sampleRadVol(vec3 wp) {
  if (uRadOn < 0.5) return vec4(0.0);
  vec3 uvw = (wp - uRadOrigin) * uRadInvExtent;
  if (any(lessThan(uvw, vec3(0.01))) || any(greaterThan(uvw, vec3(0.99)))) return vec4(0.0);
  vec3 edge = smoothstep(vec3(0.01), vec3(0.09), uvw) * smoothstep(vec3(0.01), vec3(0.09), 1.0 - uvw);
  float mask = edge.x * edge.y * edge.z;
  vec4 v = texture(uRadVol, uvw);
  return vec4(v.rgb * mask, v.a * mask);
}

vec4 traceRadVol(vec3 origin, vec3 dir) {
  if (uRadOn < 0.5) return vec4(0.0);
  vec3 accCol = vec3(0.0);
  float accA = 0.0;
  const float STEPS[6] = float[6](8.0, 16.0, 28.0, 44.0, 66.0, 94.0);
  for (int i = 0; i < 6; i++) {
    vec4 s = sampleRadVol(origin + dir * STEPS[i]);
    float w = (1.0 - accA) * s.a;
    accCol += s.rgb * w;
    accA += w;
    if (accA > 0.94) break;
  }
  return vec4(accCol, clamp(accA, 0.0, 1.0));
}
`;

/** Injects current G-buffer radiance + shadowed point lights into one Z-slice of the 3D radiance volume. */
export const RAD_VOL_INJECT_FS = `#version 300 es
precision highp float;
uniform highp sampler3D uPrevVol;
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform sampler2D uDepthMap;
uniform vec3 uVolOrigin;
uniform vec3 uPrevOrigin;
uniform vec3 uVoxelStep;
uniform vec3 uInvExtent;
uniform float uHasPrev;
uniform int uSlice;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform float uNear;
uniform float uFar;
uniform vec3 uPtPos[16];
uniform vec3 uPtCol[16];
uniform vec3 uPtPrm[16];
uniform int uPtCount;
${PT_SHADOW_GLSL}
out vec4 oRad;

float unpackDepth(vec2 rg) {
  return rg.r + rg.g * (1.0 / 255.0);
}

float viewZ(vec2 uuv) {
  float t = 1.0 - texture(uDepthMap, uuv).r;
  return 1.0 / (t * (1.0 / uNear - 1.0 / uFar) + 1.0 / uFar);
}

float samplePtShadowRad(int slot, vec3 wp) {
  vec3 v = wp - uPtShadowPos[slot];
  float dist = length(v);
  float range = uPtShadowPrm[slot].x;
  if (dist < 14.0 || dist >= range) return 1.0;
  vec2 uv;
  if (!ptShadowUv(slot, v, uv)) return 1.0;
  float d = unpackDepth(texture(uPtShadowMap, uv).rg);
  return (dist / range - 0.02 <= d) ? 1.0 : 0.0;
}

void main() {
  vec3 wp = uVolOrigin + vec3(gl_FragCoord.xy, float(uSlice) + 0.5) * uVoxelStep;

  // 1. Reproject previous frame's radiance at this world position (slow decay so off-screen light persists).
  vec4 prev = vec4(0.0);
  if (uHasPrev > 0.5) {
    vec3 pUvw = (wp - uPrevOrigin) * uInvExtent;
    if (all(greaterThan(pUvw, vec3(0.005))) && all(lessThan(pUvw, vec3(0.995)))) {
      prev = texture(uPrevVol, pUvw) * vec4(0.96, 0.96, 0.96, 0.97);
    }
  }

  // 2. Project into current camera: inject visible surfaces or carve empty air in front of surfaces.
  vec3 dCam = wp - uEye;
  float z = dot(dCam, uFwd);
  vec3 injRad = vec3(0.0);
  float injOcc = 0.0;
  bool hitSurface = false;
  bool inAir = false;
  if (z > uNear && z < uFar * 0.95) {
    vec2 uv = vec2(dot(dCam, uRight) * uFocal / uHw, dot(dCam, uUp) * uFocal / uHh) / z * 0.5 + 0.5;
    if (uv.x > 0.005 && uv.y > 0.005 && uv.x < 0.995 && uv.y < 0.995) {
      float surfZ = viewZ(uv);
      if (surfZ < uFar * 0.95) {
        float dz = z - surfZ;
        if (abs(dz) < 6.5) {
          hitSurface = true;
          injRad = textureLod(uScene, uv, 1.5).rgb + texture(uBloom, uv).rgb * 1.1;
          injOcc = 1.0;
        } else if (dz < -7.5) {
          inAir = true;
        }
      }
    }
  }

  // 3. Inject nearby point lights (campfires, torches, spells) even when off-screen or behind hills.
  vec3 lightCore = vec3(0.0);
  float lightOcc = 0.0;
  for (int i = 0; i < 16; i++) {
    if (i >= uPtCount) break;
    vec3 dv = wp - uPtPos[i];
    float d2 = dot(dv, dv);
    if (d2 >= uPtPrm[i].z) continue;
    float d = sqrt(d2);
    float u = 1.0 - d * uPtPrm[i].y;
    float atten = uPtPrm[i].x * u * sqrt(u);
    if (atten <= 0.01) continue;
    float vis = 1.0;
    for (int s = 0; s < ${3}; s++) {
      if (s >= uPtShadowCount) break;
      if (uPtShadowIdx[s] != i) continue;
      vis = mix(1.0, samplePtShadowRad(s, wp), uPtShadowPrm[s].y);
    }
    // Bright emissive core right around the flame/torch so off-screen fires reflect strongly in water.
    float core = smoothstep(14.0, 2.0, d);
    lightCore += uPtCol[i] * (atten * vis * (0.22 + 1.15 * core));
    lightOcc = max(lightOcc, core * 0.85);
  }

  vec4 outV = prev;
  if (hitSurface) {
    vec4 target = vec4(injRad + lightCore * 0.25, max(injOcc, lightOcc));
    outV = mix(prev, target, uHasPrev > 0.5 ? 0.30 : 1.0);
  } else if (lightOcc > 0.05) {
    vec4 target = vec4(lightCore, lightOcc);
    outV = mix(prev, target, uHasPrev > 0.5 ? 0.35 : 1.0);
  } else if (inAir) {
    // Carve stale occupancy in clearly empty air while keeping faint volumetric fire glow.
    outV = vec4(mix(prev.rgb * 0.72, lightCore * 0.35, 0.25), prev.a * 0.72);
  } else if (length(lightCore) > 0.02) {
    // Off-screen or behind geometry: keep gentle ambient fire glow alive.
    outV.rgb = max(outV.rgb, lightCore * 0.35);
    outV.a = max(outV.a, min(0.45, length(lightCore) * 0.25));
  }

  oRad = vec4(clamp(outV.rgb, 0.0, 8.0), clamp(outV.a, 0.0, 1.0));
}
`;
