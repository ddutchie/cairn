import { DEPTH_BOUNDS_GLSL } from "./depth-pyramid";
/**
 * Unified composite: crisp scene + bilateral GTAO/SSGI upsample + SSR +
 * volumetric fog/rays + blurred HDR bloom + vignette/grain, plus the
 * G-Buffer debug-view isolation ladder (1 scene - 9 shadow).
 */
import { GI_CODEC_GLSL } from "./aogi";
import { MOTION_DECODE_GLSL } from "./motion";
import { BLUE_NOISE_GLSL } from "./noise";
import { MAX_PT_SHADOWS } from "./pt-shadow";
import { RAD_VOL_SAMPLE_GLSL } from "./radiance-vol";
import { SKY_DOME_GLSL } from "./sky";

/**
 * The frame's last touches: vignette, then film grain. Shared by the composite
 * and, with depth of field on, the dof pass that finishes the frame after the
 * blur (so the grain stays crisp). Needs uPostVig, uPostGrain and uPostSeed.
 */
export const POST_FINISH_GLSL = `
// Render pixels per shown pixel: the grain holds one value per shown pixel,
// so averaging the frame down (Crisp) does not wash it out.
uniform float uPostGrainCell;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 postFinish(vec3 rgb, float alpha, vec2 uv) {
  if (uPostVig > 0.0 && alpha > 0.01) {
    vec2 q = uv * 2.0 - 1.0;
    float r2 = dot(q, q);
    float vig = clamp(1.0 - smoothstep(0.32, 1.65, r2) * min(0.65, uPostVig * 0.38), 0.25, 1.0);
    rgb *= vig;
  }
  if (uPostGrain > 0.0 && alpha > 0.01) {
    float n = hash12(floor(gl_FragCoord.xy / max(uPostGrainCell, 1.0)) + vec2(uPostSeed * 17.3, uPostSeed * 31.7)) - 0.5;
    rgb += vec3(n * 0.045 * clamp(uPostGrain / 180.0, 0.3, 1.0));
  }
  return rgb;
}
`;

// Phase 2 + G-Buffer post: crisp scene + bilateral GTAO/SSGI upsample + SSR + 3D volumetric fog/rays + blurred HDR bloom + vignette + grain
export const COMP_FS = `#version 300 es
precision highp float;
uniform sampler2D uScene;
/** Heat shimmer over fires: per column base (u, v from the top), height, strength (Framebuffer3D.heatHaze). */
uniform vec4 uHeat[4];
uniform sampler2D uBloom;
uniform sampler2D uBloomWide;
uniform float uBloomWideK;
uniform float uGiGain;
uniform sampler2D uNormalMap;
uniform sampler2D uDepthMap;
uniform sampler2D uDepthBounds[3];
uniform sampler2D uAoGi;
uniform sampler2D uMotion;
${MOTION_DECODE_GLSL}
uniform sampler2D uVol;
uniform float uPostBloom;
uniform float uPostVig;
uniform float uPostGrain;
uniform float uPostSeed;
uniform float uHasGodRays;
uniform vec2 uSunUv;
uniform float uDebugView;
uniform float uQuality;
// Shore and contact foam on water (0 = off; games opt in), and its clock in seconds.
uniform float uFoam;
uniform float uFoamTime;
uniform float uHdrHighlights;
uniform float uOutputPeak;
uniform float uOutputScale;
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
uniform float uSkipFinish;
uniform float uVolEnc;
uniform float uGiEnc;
// GI-lit mode: matte and glossy surfaces were lit in the scene pass by last
// frame's GI buffer (sky through the bent normal, shadowed by GTAO, + bounce),
// so here they only get a touch of AO for contact shading and no GI on top.
uniform float uIndirect;
// Pass audit: bits switch a pass's contribution off (1 AO, 2 GI, 4 SSR, 8 bloom, 16 fog) so the harness can measure what each adds.
uniform int uMute;
// Wake field (debug view 11): where movers, fires and trails part the mist.
uniform vec4 uWakePos[16];
uniform vec2 uWakeVel[16];
uniform int uWakeCount;
// Sky for reflections that leave the screen (see SKY_DOME_GLSL); uSkyOn 0 keeps the old fade to nothing.
uniform float uSkyOn;
uniform vec3 uSkyTop;
uniform vec3 uSkyHor;
uniform vec3 uSkySunDir;
uniform vec3 uSkySunCol;
uniform float uSkyTime;
uniform float uSkyClouds;
uniform int uPtShadowCount;
uniform vec3 uPtShadowPos[${MAX_PT_SHADOWS}];
uniform vec2 uPtShadowPrm[${MAX_PT_SHADOWS}];
out vec4 oCol;

${POST_FINISH_GLSL}

${BLUE_NOISE_GLSL}${GI_CODEC_GLSL}${RAD_VOL_SAMPLE_GLSL}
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

// Traverse the reflected segment in screen pixels. Reciprocal view depth
// varies linearly along the projected segment, including across tile edges.
${DEPTH_BOUNDS_GLSL}
vec2 tileDepth(ivec2 tile, int level) {
  if (level == 3) return unpackDepthBounds(texelFetch(uDepthBounds[2], tile, 0));
  if (level == 2) return unpackDepthBounds(texelFetch(uDepthBounds[1], tile, 0));
  return unpackDepthBounds(texelFetch(uDepthBounds[0], tile, 0));
}

float depthToZ(float d) {
  return 1.0 / mix(1.0 / uNear, 1.0 / uFar, d);
}

// Short screen-space contact shadow raymarch toward a light (sun or fire/torch)
// to ground small details (feet, rocks, logs, grass) where shadow-map texels or
// the fire's inner exclusion radius peter-pan.
float traceContactShadow(vec3 p, vec3 n, vec3 dir, float maxDist) {
  float jitter = blueNoise(gl_FragCoord.xy).r;
  const int STEPS = 10;
  float occ = 0.0;
  for (int i = 0; i < STEPS; i++) {
    float t = (float(i) + jitter + 0.35) * (maxDist / float(STEPS));
    vec3 proj = projectWorld(p + n * 0.22 + dir * t);
    if (proj.x < 0.0 || proj.x > 1.0 || proj.y < 0.0 || proj.y > 1.0 || proj.z <= uNear) break;
    float sceneZ = viewZ(proj.xy);
    float dz = proj.z - sceneZ;
    if (dz > 0.25 && dz < 3.5) {
      occ = max(occ, 1.0 - t / maxDist);
      break;
    }
  }
  return occ;
}

bool traceReflection(vec3 p, vec3 ray, vec2 sz, float maxDist, out vec2 hitUv, out float hitDist) {
  float start = 1.5 + blueNoise(gl_FragCoord.xy).g * 2.5;
  float z = dot(p - uEye, uFwd);
  float dz = dot(ray, uFwd);
  float end = maxDist;
  if (dz < -1e-5) end = min(end, (uNear + 0.01 - z) / dz);
  if (dz > 1e-5) end = min(end, (uFar - 0.01 - z) / dz);
  if (end <= start) return false;

  vec3 a = projectWorld(p + ray * start);
  vec3 b = projectWorld(p + ray * end);
  vec2 origin = a.xy * sz;
  vec2 delta = (b.xy - a.xy) * sz;
  vec2 direction = sign(delta);
  vec2 safeDelta = mix(delta, vec2(1.0), lessThan(abs(delta), vec2(1e-6)));
  float epsilon = 0.001 / max(1.0, max(abs(delta.x), abs(delta.y)));
  float s = 0.0;
  int level = 3;
  for (int i = 0; i < 96; i++) {
    vec2 pixel = origin + delta * s;
    if (s >= 1.0 || any(lessThan(pixel, vec2(0.0))) || any(greaterThanEqual(pixel, sz))) break;
    float tileSize = float(1 << level);
    ivec2 tile = ivec2(floor(pixel / tileSize));
    vec2 edge = (vec2(tile) + max(direction, vec2(0.0))) * tileSize;
    vec2 edgeS = mix((edge - origin) / safeDelta, vec2(2.0), lessThan(abs(delta), vec2(1e-6)));
    float nextS = clamp(min(edgeS.x, edgeS.y), s, 1.0);
    float za = 1.0 / mix(1.0 / a.z, 1.0 / b.z, s);
    float zb = 1.0 / mix(1.0 / a.z, 1.0 / b.z, nextS);

    if (level > 0) {
      vec2 bounds = tileDepth(tile, level);
      // Bounds also allow skipping tiles entirely in front of the ray.
      if (max(za, zb) >= depthToZ(bounds.x) &&
          min(za, zb) <= depthToZ(bounds.y) + 6.0 + maxDist * 0.06) {
        level--;
        continue;
      }
    } else {
      vec2 sampleUv = (vec2(tile) + 0.5) / sz;
      float sceneZ = viewZ(sampleUv);
      float testZ = clamp(sceneZ, min(za, zb), max(za, zb));
      float invA = 1.0 / a.z;
      float invB = 1.0 / b.z;
      float hitS = abs(invB - invA) > 1e-8 ? clamp((1.0 / testZ - invA) / (invB - invA), s, nextS) : s;
      float t = mix(start * invA, end * invB, hitS) * testZ;
      float thickness = 6.0 + t * 0.06;
      if (max(za, zb) >= sceneZ && sceneZ < uFar * 0.95 &&
          length(worldPosAt(sampleUv, sceneZ) - (p + ray * t)) < thickness) {
        hitUv = sampleUv;
        hitDist = t;
        return true;
      }
    }
    s = nextS + epsilon;
    level = min(level + 1, 3);
  }
  return false;
}

// AO and GI at the base size (Crisp renders them below the frame's size):
// bilinear over the four nearest texels, each weighted by how well its depth
// and normal match this pixel, so shade and bounce stop at object edges.
vec4 aoGiAt(ivec2 px, vec2 uv, vec2 sz, float z0, vec3 N) {
  vec2 aSz = vec2(textureSize(uAoGi, 0));
  if (aSz.x >= sz.x - 0.5) return texelFetch(uAoGi, px, 0);
  vec2 f = uv * aSz - 0.5;
  vec2 b = floor(f);
  vec2 t = f - b;
  vec4 acc = vec4(0.0);
  float wSum = 0.0;
  vec4 nearest = vec4(0.0);
  float best = -1.0;
  for (int dy = 0; dy <= 1; dy++) {
    for (int dx = 0; dx <= 1; dx++) {
      vec2 aPx = clamp(b + vec2(float(dx), float(dy)), vec2(0.0), aSz - 1.0);
      vec2 aUv = (aPx + 0.5) / aSz;
      vec2 refUv = (floor(clamp(aUv * sz, vec2(0.0), sz - 1.0)) + 0.5) / sz;
      float zN = viewZ(refUv);
      vec3 nN = texture(uNormalMap, refUv).rgb * 2.0 - 1.0;
      float bw = (dx == 0 ? 1.0 - t.x : t.x) * (dy == 0 ? 1.0 - t.y : t.y);
      float dzW = exp(-abs(zN - z0) / max(1.8, z0 * 0.045));
      float dnW = pow(max(dot(N, normalize(nN + 1e-5)), 0.0), 4.0);
      float match = dzW * (0.05 + 0.95 * dnW);
      vec4 v = texelFetch(uAoGi, ivec2(aPx), 0);
      acc += v * bw * match;
      wSum += bw * match;
      if (match > best) { best = match; nearest = v; }
    }
  }
  // No neighbour on this surface (a thin edge): take the closest match whole.
  return wSum > 1e-3 ? acc / wSum : nearest;
}

${SKY_DOME_GLSL}
void main() {
  vec2 sz = vec2(textureSize(uScene, 0));
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec2 uv = gl_FragCoord.xy / sz;
  // Heat shimmer: rows above a fire swim sideways a pixel or two.
  float shimmer = 0.0;
  for (int i = 0; i < 4; i++) {
    vec4 h = uHeat[i];
    if (h.w <= 0.0) continue;
    vec2 q = vec2(uv.x, 1.0 - uv.y);
    float up = (h.y - q.y) / h.z;
    float side = abs(q.x - h.x) / max(h.z * 0.32 * sz.y / sz.x, 1e-4);
    shimmer += h.w * smoothstep(-0.05, 0.2, up) * (1.0 - smoothstep(0.6, 1.25, up)) * (1.0 - smoothstep(0.45, 1.0, side));
  }
  if (shimmer > 0.0) {
    // In game rows (about 320 high), scaled to this target's supersampling.
    float wave = sin((1.0 - uv.y) * 320.0 * 0.55 - uFoamTime * 9.0) * 1.6 * min(shimmer, 1.0) * sz.y / 320.0;
    px.x = clamp(px.x + int(floor(wave + 0.5)), 0, int(sz.x) - 1);
  }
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

    // --- Direct Full-Res GTAO & SSGI Fetch ---
    bool useAo = uQuality > 0.5 || (uDebugView > 3.5 && uDebugView < 5.5);
    bool useGi = uQuality > 1.5 || (uDebugView > 4.5 && uDebugView < 5.5);
    if (useAo) {
      vec4 up = aoGiAt(px, uv, sz, z0, N);
      giCol = useGi ? giDecode(up.rgb) : vec3(0.0);
      aoF = mat > 0.08 ? up.a : 1.0;
    }

    // --- Screen-Space Reflections (SSR) on water & glossy/wet surfaces ---
    bool useSsr = uQuality > 0.5 || (uDebugView > 5.5 && uDebugView < 6.5);
    if (useSsr && mat > 0.24) {
      // Metal (0.84 worn .. 0.94 polished): soft, and in its own colour.
      bool metal = mat > 0.82 && mat < 0.97;
      float worn = metal ? clamp((0.94 - mat) * 10.0, 0.0, 1.0) : 0.0;
      float reflStrength = metal ? 0.6 - 0.48 * worn : clamp((mat - 0.18) / 0.82, 0.0, 1.0);
      vec3 R = reflect(-V, N);
      if (dot(R, N) > 0.0) {
        float maxDist = 180.0;
        float tCur = 0.0;
        vec2 hitUv = vec2(0.0);
        bool hit = traceReflection(P, R, sz, maxDist, hitUv, tCur);
        // Open water mirrors more even seen from above, so it reads from the high game camera.
        float fBase = mat > 0.97 ? 0.5 : 0.28;
        float fresnel = fBase + (1.0 - fBase) * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
        float hitK = 0.0;
        vec3 hitCol = vec3(0.0);
        if (hit && hitUv.x >= 0.0 && hitUv.x <= 1.0 && hitUv.y >= 0.0 && hitUv.y <= 1.0) {
          float edge = smoothstep(0.0, 0.08, min(min(hitUv.x, 1.0 - hitUv.x), min(hitUv.y, 1.0 - hitUv.y)));
          float distFade = 1.0 - smoothstep(0.65, 1.0, tCur / maxDist);
          // Smooth water stays crisp (LOD 0); glossy/wet surfaces sample mip-softened reflections.
          float ssrLod = (1.0 - reflStrength) * 2.2 + worn;
          hitCol = textureLod(uScene, hitUv, ssrLod).rgb + texture(uBloom, hitUv).rgb * 0.65;
          hitK = edge * distFade;
        }
        vec4 volRefl = hitK < 0.99 && uRadOn > 0.5 ? traceRadVol(P + N * 3.0, R) : vec4(0.0);
        // The trace returns colour premultiplied by coverage; the blends below apply coverage themselves.
        vec3 volCol = min(volRefl.rgb / max(volRefl.a, 1e-4) * 1.25, vec3(1.6));
        if (uSkyOn > 0.5) {
          // A ray that leaves the screen (most of them, from a high camera) sees the sky:
          // the same gradient and clouds as overhead, so water mirrors the weather.
          // World-space radiance volume fills in off-screen fires, trees and cliffs ahead of the sky.
          vec4 cl = skyClouds(R, uSkyTop, uSkyHor, uSkySunDir, uSkySunCol, uSkyTime, uSkyClouds);
          vec3 skyR = mix(skyGradient(R, uSkyTop, uSkyHor) + skyScatter(R, uSkySunDir, uSkySunCol) + skyStars(R, uSkyTop, uSkyTime, 2.0 / uFocal), cl.rgb, cl.a) * (1.0 / 255.0);
          vec3 envR = mix(skyR, volCol, volRefl.a * 0.85);
          ssrCol = mix(envR, hitCol, hitK);
          ssrWeight = fresnel * reflStrength;
        } else {
          // Underground (no sky dome): off-screen radiance volume reflects cave walls, torches and crystals in water.
          float envK = max(hitK, volRefl.a * 0.85);
          ssrCol = mix(volCol, hitCol, hitK / max(envK, 1e-4));
          ssrWeight = envK * fresnel * reflStrength;
        }
        if (metal) ssrCol *= mix(vec3(1.0), rgb / max(max(rgb.r, max(rgb.g, rgb.b)), 1e-3), 0.8);
      }
    }

    if ((uMute & 1) != 0) aoF = 1.0;
    if ((uMute & 2) != 0) giCol = vec3(0.0);
    if ((uMute & 4) != 0) ssrWeight = 0.0;
    if (uIndirect > 0.5) {
      // Matte/glossy (GI-lit in the scene): light a touch of contact AO only.
      // Water and emissive kept their own ambient: AO as before, no GI.
      bool giLitPx = mat > 0.08 && mat < 0.97;
      rgb = rgb * (giLitPx ? mix(1.0, aoF, 0.3) : aoF);
    } else {
      rgb = rgb * aoF + giCol * (0.14 + 0.86 * sc.rgb) * 0.34 * uGiGain;
    }
    rgb = mix(rgb, ssrCol, ssrWeight * 0.78);

    // Screen-space contact shadows for non-water, non-emissive surfaces on Balanced/High.
    if (uQuality > 0.5 && uDebugView < 0.5 && mat > 0.08 && mat < 0.97 && (uMute & 1) == 0) {
      bool sunActive = uSkyOn > 0.5 && uSkySunDir.z > 0.08;
      if (sunActive) {
        vec3 sunD = normalize(uSkySunDir);
        float ndl = dot(N, sunD);
        if (ndl > 0.05) {
          float cs = traceContactShadow(P, N, sunD, 11.0) * smoothstep(0.05, 0.25, ndl);
          rgb *= mix(1.0, 0.55, cs);
        }
      }
      if (uPtShadowCount > 0) {
        float maxPtCs = 0.0;
        for (int i = 0; i < ${MAX_PT_SHADOWS}; i++) {
          if (i >= uPtShadowCount) break;
          vec3 toL = uPtShadowPos[i] - P;
          float dist = length(toL);
          float range = uPtShadowPrm[i].x;
          if (dist > 1.0 && dist < range) {
            vec3 lDir = toL / dist;
            float ndl = dot(N, lDir);
            if (ndl > 0.04) {
              float reach = min(10.0, dist * 0.75);
              float fade = (1.0 - smoothstep(0.55 * range, range, dist)) * smoothstep(0.04, 0.22, ndl) * uPtShadowPrm[i].y;
              maxPtCs = max(maxPtCs, traceContactShadow(P, N, lDir, reach) * fade);
            }
          }
        }
        float ptDark = sunActive ? 0.28 : 0.55;
        rgb *= 1.0 - maxPtCs * ptDark;
      }
    }

    // Foam where water meets anything at its level: the banks, rocks, posts, legs.
    // A golden-angle disc of 16 taps reaching about 12 world units finds the nearest
    // non-water surface that sits near the water's height (a rock's top or a
    // tree seen behind the water doesn't count), and the foam fades with
    // distance from it, laps in bands and breaks up with drifting noise.
    if (uFoam > 0.0 && mat > 0.97 && (uMute & 64) == 0) {
      const float REACH = 12.0;
      float upp = z0 * 2.0 * uHw / (uFocal * sz.x);
      float rPx = clamp(REACH / max(upp * uDetailScale, 0.05), 1.5, 28.0) * uDetailScale;
      float contact = 0.0;
      float hits = 0.0;
      for (int k = 0; k < 16; k++) {
        float a = float(k) * 2.3999632;
        vec2 o = vec2(cos(a), sin(a)) * (rPx * sqrt((float(k) + 0.5) / 16.0));
        ivec2 q = clamp(px + ivec2(round(o)), ivec2(0), ivec2(sz) - 1);
        float mq = texelFetch(uNormalMap, q, 0).a;
        if (mq > 0.97 || mq < 0.01) continue;
        vec2 qUv = (vec2(q) + 0.5) / sz;
        vec3 Q = worldPosAt(qUv, viewZ(qUv));
        float above = Q.z - P.z;
        if (above > 12.0 || above < -6.0) continue;
        // A bank lip above the water hides the real waterline behind it from the
        // high camera, so a higher lip counts from further out.
        float reachK = 1.0 - smoothstep(0.0, REACH, max(0.0, length(Q.xy - P.xy) - max(above, 0.0)));
        float c = reachK * (1.0 - smoothstep(9.0, 12.0, above));
        contact = max(contact, c);
        hits += step(0.15, c);
      }
      // A bank, post or wading hero fills several taps; a leaf or a bird over
      // the water fills one or two, which would leave a scatter of specks.
      contact *= smoothstep(1.5, 4.0, hits);
      float t = uFoamTime;
      vec2 fp = P.xy * 0.16;
      float n = 0.5 + 0.25 * sin(fp.x * 1.7 + t * 1.3 + sin(fp.y * 1.3 - t * 0.7) * 2.0)
                    + 0.25 * sin(fp.y * 2.3 - t * 1.1 + sin(fp.x * 1.9 + t) * 1.5);
      float lap = 0.5 + 0.5 * sin(contact * 9.0 - t * 2.2);
      float foamK = smoothstep(0.45, 0.85, contact * (0.75 + 0.35 * lap) + (n - 0.5) * 0.55);
      // Sparse drifting streaks out on open water.
      foamK = max(foamK, smoothstep(0.86, 0.97, n) * 0.35) * uFoam;
      float lumW = dot(sc.rgb, vec3(0.299, 0.587, 0.114));
      vec3 foamCol = min(mix(sc.rgb, vec3(lumW * 1.6 + 0.16), 0.85), vec3(1.0));
      rgb = mix(rgb, foamCol, foamK);
    }
  }

  // Depth-aware 4-tap bilinear-bilateral upsample of half-res 3D volumetric fog & light shafts.
  vec4 volSample = vec4(0.0, 0.0, 0.0, 1.0);
  if (uQuality > 1.5 || (uDebugView > 7.5 && uDebugView < 8.5)) {
    volSample = texture(uVol, uv);
    vec2 volSz = vec2(textureSize(uVol, 0));
    vec2 fPos = uv * volSz - 0.5;
    vec2 baseV = floor(fPos);
    vec2 fracV = clamp(fPos - baseV, 0.0, 1.0);
    vec4 vAcc = vec4(0.0);
    float vW = 0.0;
    for (int dy = 0; dy <= 1; dy++) {
      float wy = dy == 0 ? (1.0 - fracV.y) : fracV.y;
      for (int dx = 0; dx <= 1; dx++) {
        float wx = dx == 0 ? (1.0 - fracV.x) : fracV.x;
        vec2 vPx = clamp(baseV + vec2(float(dx), float(dy)), vec2(0.0), volSz - 1.0);
        vec2 vUv = (vPx + 0.5) / volSz;
        vec2 refUv = (floor(clamp(vUv * sz, vec2(0.0), sz - 1.0)) + 0.5) / sz;
        float zN = viewZ(refUv);
        float dzW = exp(-abs(zN - z0) / max(10.0, z0 * 0.14));
        float w = wx * wy * dzW;
        vAcc += texelFetch(uVol, ivec2(vPx), 0) * w;
        vW += w;
      }
    }
    if (vW > 1e-4) volSample = vAcc / vW;
  }
  if ((uMute & 16) != 0) volSample = vec4(0.0, 0.0, 0.0, 1.0);
  vec3 volScatter = volSample.rgb / uVolEnc;
  float volT = volSample.a;

  // Bloom fades into the fog like the lights it comes from.
  vec3 bl = (texture(uBloom, uv).rgb * 1.15 + texture(uBloomWide, uv).rgb * uBloomWideK) * uPostBloom * mix(1.0, volT, 0.75);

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

  if ((uMute & 8) != 0) bl = vec3(0.0);

  // Debug / G-Buffer pass isolation:
  // 1 scene · 2 depth · 3 normal · 4 ao · 5 gi · 6 ssr · 7 bloom · 8 rays · 9 shadow · 11 wakes · 12 albedo · 13 bent normals · 14 motion · 15 radiance volume (probes)
  if (uDebugView > 0.5) {
    if (uDebugView > 14.5) {
      if (!hasGeom) { oCol = vec4(0.0, 0.0, 0.0, 1.0); return; }
      vec3 Pw = worldPosAt(uv, z0);
      vec3 Vw = normalize(uEye - Pw);
      vec4 rv = mat > 0.97 ? traceRadVol(Pw + N * 3.0, reflect(-Vw, N)) : sampleRadVol(Pw + N * 4.0);
      oCol = vec4(clamp(rv.rgb * 1.6, 0.0, 1.0), 1.0);
      return;
    }
    if (uDebugView > 13.5) {
      // Motion: grey where still, tinted by where the pixel came from
      // (red/green = screen x/y, about 6 px to full), blue where a mover's own
      // motion along the view adds to it; black where nothing was written.
      vec4 m = texture(uMotion, uv);
      vec2 px = motionUv(m) * vec2(textureSize(uMotion, 0));
      vec3 col = m.a > 0.5 ? clamp(vec3(0.5 + px * 0.08, 0.5 + abs(motionFwd(m)) * 0.25), 0.0, 1.0) : vec3(0.0);
      oCol = vec4(col, 1.0);
      return;
    }
    if (uDebugView > 12.5) { oCol = vec4(hasGeom ? texture(uAoGi, uv).rgb : vec3(0.0), 1.0); return; }
    if (uDebugView > 11.5) { oCol = vec4(sc.rgb, 1.0); return; }
    if (uDebugView > 10.5) {
      // Wakes: the same parting the volumetric fog applies, painted on the ground.
      // Cyan = cleared by a still mark (fire, trail), amber = a moving wake, white = its swirl rim.
      vec3 base = vec3(dot(sc.rgb, vec3(0.3, 0.59, 0.11)) * 0.45);
      if (!hasGeom) { oCol = vec4(base, 1.0); return; }
      vec3 Pw = worldPosAt(uv, z0);
      vec3 still = vec3(0.0), moving = vec3(0.0);
      float rim = 0.0;
      for (int w = 0; w < 16; w++) {
        if (w >= uWakeCount) break;
        vec4 wp = uWakePos[w];
        vec2 d = Pw.xy - wp.xy;
        float u = clamp(length(d) / max(wp.z, 1.0), 0.0, 1.5);
        float clearK = (1.0 - smoothstep(0.12, 1.02, u)) * wp.w * 0.88;
        float ring = exp(-((u - 0.94) * (u - 0.94)) * 6.5) * wp.w;
        if (length(uWakeVel[w]) > 0.05) { moving = max(moving, vec3(clearK)); rim = max(rim, ring); }
        else still = max(still, vec3(clearK));
      }
      vec3 col = base + still * vec3(0.15, 0.75, 0.85) + moving * vec3(0.95, 0.6, 0.15) + rim * 0.35;
      oCol = vec4(clamp(col, 0.0, 1.0), 1.0);
      return;
    }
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
  if (uHdrHighlights > 0.5) {
    // A hue-preserving shoulder leaves the authored midtones alone.
    float peak = max(rgb.r, max(rgb.g, rgb.b));
    const float knee = 0.9;
    if (peak > knee) {
      float excess = peak - knee;
      float shoulder = uOutputPeak - knee;
      rgb *= (knee + shoulder * excess / (excess + shoulder)) / peak;
    }
  }
  float alpha = max(sc.a, clamp(dot(bl, vec3(0.3, 0.59, 0.11)) * 2.0, 0.0, 1.0));

  // With depth of field on, the lit frame goes to a texture to be blurred, and the dof pass finishes it.
  if (uSkipFinish < 0.5) rgb = postFinish(rgb, alpha, uv);
  oCol = vec4(clamp(rgb, 0.0, uOutputPeak) * (uSkipFinish < 0.5 ? uOutputScale : 1.0), alpha);
}
`;
