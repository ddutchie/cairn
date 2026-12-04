/**
 * Sky shaders: parity gradient + dither, and the enhanced atmospheric sky
 * (night stars, sun halo -> HDR glow).
 */

export const SKY_FS = `#version 300 es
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

/**
 * The sky as a function of direction (z up), shared by the sky pass and the
 * composite's reflections, so water and wet ground reflect the same sky and
 * clouds you see overhead. Colours are 0..255 like the sky uniforms.
 *
 * - skyGradient: top colour overhead fading to the horizon colour low down.
 * - skyScatter: light scattered toward the eye, added on top of the game's own
 *   colours rather than replacing them. A forward (Mie-like) glow round the
 *   sun or moon that widens and warms as it nears the horizon, and a warm
 *   band along the horizon at dawn and dusk, strongest toward the sun. The
 *   moon gets the same in a cool, dimmer tint.
 * - skyClouds: drifting fbm clouds on a plane above the world; `cover` 0 is
 *   clear, 1 overcast. Lit from below in warm light at sunset. Returns colour
 *   (rgb) and coverage (a).
 */
export const SKY_DOME_GLSL = `
float skyHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float skyNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), u.x),
             mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float skyFbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += skyNoise(p) * a;
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return v;
}
vec3 skyGradient(vec3 d, vec3 top, vec3 hor) {
  return mix(hor, top, smoothstep(0.0, 0.6, d.z));
}
// Night stars fixed to directions, so they stay put as the camera turns and show in
// reflections. cell is the angular size of a star cell, about two screen pixels.
vec3 skyStars(vec3 d, vec3 top, float time, float cell) {
  float topLuma = dot(top, vec3(0.299, 0.587, 0.114));
  if (topLuma >= 58.0 || d.z <= 0.04) return vec3(0.0);
  vec3 c = floor(d / cell);
  float r = fract(sin(dot(c, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  if (r <= 0.9935) return vec3(0.0);
  float tw = 0.55 + 0.45 * sin(time * 2.4 + r * 628.0);
  float fade = smoothstep(0.04, 0.35, d.z) * clamp((58.0 - topLuma) / 38.0, 0.0, 1.0);
  return vec3(195.0, 215.0, 255.0) * (tw * fade * 0.65);
}
// 1 while the sun (or moon) sits near the horizon, 0 once it is well up or well down.
float skyLow(vec3 sunDir) {
  return smoothstep(-0.22, 0.0, sunDir.z) * (1.0 - smoothstep(0.08, 0.5, sunDir.z));
}
// Moon share of the light (matches the disc's sun/moon handoff), and the scatter tint.
float skyMoonK(vec3 sunCol) {
  return clamp((0.3 - dot(sunCol, vec3(0.299, 0.587, 0.114))) / 0.2, 0.0, 1.0);
}
vec3 skyTint(float moonK) {
  return mix(vec3(1.0, 0.42, 0.16), vec3(0.55, 0.66, 0.95), moonK);
}
vec3 skyScatter(vec3 d, vec3 sunDir, vec3 sunCol) {
  float lum = dot(sunCol, vec3(0.299, 0.587, 0.114));
  if (lum < 0.02) return vec3(0.0);
  float moonK = skyMoonK(sunCol);
  float low = skyLow(sunDir);
  vec3 tint = skyTint(moonK);
  float mu = max(dot(d, sunDir), 0.0);
  // Forward glow: a tight core plus a wide halo that spreads as the light grazes more air.
  float mie = pow(mu, mix(12.0, 4.5, low)) * (0.35 + 0.4 * low) + pow(mu, 96.0) * 0.85;
  vec3 glowCol = mix(sunCol, tint * max(lum, 0.12) * 1.5, low * (1.0 - 0.5 * moonK));
  vec3 col = glowCol * (mie * 90.0);
  // Horizon band: the long path through air at a low sun, warmest toward it.
  float band = pow(1.0 - clamp(d.z, 0.0, 1.0), 7.0);
  float hl = length(d.xy), sl = length(sunDir.xy);
  float az = hl > 1e-4 && sl > 1e-4 ? dot(d.xy / hl, sunDir.xy / sl) * 0.5 + 0.5 : 0.5;
  col += tint * 255.0 * band * low * (0.12 + 0.55 * az * az) * mix(1.0, 0.3, moonK);
  return col;
}
vec4 skyClouds(vec3 d, vec3 top, vec3 hor, vec3 sunDir, vec3 sunCol, float time, float cover) {
  if (cover <= 0.001 || d.z <= 0.02) return vec4(0.0);
  // Project onto a cloud deck; wind drifts it slowly.
  vec2 p = d.xy / (d.z + 0.08) * 3.2 + vec2(time * 0.022, time * 0.009);
  float n = skyFbm(p);
  float edge = 1.0 - cover * 0.62;
  float a = smoothstep(edge - 0.06, edge + 0.16, n);
  // Thin out toward the horizon so the deck does not crowd it.
  a *= smoothstep(0.02, 0.22, d.z);
  if (a <= 0.001) return vec4(0.0);
  // Lit from the sun side: a second sample nudged toward the sun reads thinner where light gets through.
  float lit = clamp((n - skyFbm(p + sunDir.xy * 0.18)) * 4.0 + 0.5, 0.0, 1.0);
  float day = clamp(dot(top, vec3(0.299, 0.587, 0.114)) / 140.0, 0.0, 1.0);
  vec3 base = mix(hor, top, 0.25) * mix(0.62, 1.0, day) + vec3(70.0) * day;
  vec3 sun = sunCol * 255.0 * (0.18 + 0.32 * lit) * mix(0.4, 1.0, day);
  // At dawn and dusk the deck is lit from below in warm light, brightest toward the sun.
  float moonK = skyMoonK(sunCol);
  float low = skyLow(sunDir);
  float toward = max(dot(normalize(d), sunDir), 0.0);
  vec3 under = skyTint(moonK) * 255.0 * low * (0.18 + 0.4 * lit) * (0.5 + 0.5 * toward) * mix(1.0, 0.25, moonK);
  // Heavy cover greys and darkens the deck, and lets less sunset through.
  float storm = smoothstep(0.55, 1.0, cover);
  vec3 col = (base + sun + under * (1.0 - 0.6 * storm)) * (1.0 - 0.38 * storm);
  col = mix(col, vec3(dot(col, vec3(0.333))), 0.35 * storm);
  return vec4(col, a * mix(0.85, 0.97, storm));
}
`;

export const ENH_SKY_FS = `#version 300 es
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
uniform float uClouds;
uniform float uRainbow;
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oGlow;
layout(location = 2) out vec4 oNorm;
layout(location = 3) out vec4 oMotion;

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
${SKY_DOME_GLSL}

/** A rainbow 40–42° from the point opposite the sun, red outside; brightest just above the horizon. */
vec3 skyRainbow(vec3 ray, vec3 sunDir, float k) {
  if (k <= 0.0 || ray.z <= 0.0 || sunDir.z <= 0.02) return vec3(0.0);
  float a = acos(clamp(dot(ray, -sunDir), -1.0, 1.0));
  float x = (a - 0.695) / 0.04;
  vec3 band = clamp(vec3(1.0 - abs(x - 0.85) * 2.2, 1.0 - abs(x - 0.45) * 2.2, 1.0 - abs(x - 0.05) * 2.2), 0.0, 1.0);
  // Inside the bow the sky is a touch brighter.
  float inside = smoothstep(0.0, -1.5, x) * smoothstep(-8.0, -1.5, x) * 0.12;
  float fade = smoothstep(0.0, 0.06, ray.z) * (1.0 - smoothstep(0.35, 0.75, ray.z));
  return (band * vec3(255.0, 225.0, 255.0) * 0.32 + inside * 255.0) * fade * k;
}

void main() {
  oNorm = vec4(0.0);
  // The sky has no motion target: the passes that read it skip sky pixels.
  oMotion = vec4(0.0);
  // Shadow debug view: white sky to match the black-shadows-on-white world.
  if (uDebugView > 8.5 && uDebugView < 9.5) {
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
  vec3 glow = vec3(0.0);
  float sunLuma = dot(uSunCol, vec3(0.299, 0.587, 0.114));
  float nx0 = (gl_FragCoord.x - uW * 0.5) / uFocal;
  float ny0 = (gl_FragCoord.y - uH * 0.5) / uFocal;
  vec3 ray0 = normalize(uFwd + uRight * nx0 + uUp * ny0);
  float sd0 = max(dot(ray0, uSunDir), 0.0);
  if (uFocal > 1.0) {
    col += skyStars(ray0, uTop, uTime, 2.0 / uFocal);
    // Scattering: glow round the sun or moon and the warm horizon at dawn and dusk.
    col += skyScatter(ray0, uSunDir, uSunCol);
    if (sunLuma > 0.08) glow += uSunCol * (pow(sd0, 48.0) * 0.45);
  }

  // Bright-body disc: the sun by day, the moon by night (one handoff slot).
  float moonK = clamp((0.3 - sunLuma) / 0.2, 0.0, 1.0);
  float cosR = mix(0.99939, 0.99896, moonK);
  if (sd0 > cosR) {
    vec3 disc = mix(vec3(255.0, 252.0, 240.0), vec3(232.0, 238.0, 248.0), moonK);
    if (moonK > 0.01) {
      float mr = hash21(floor(gl_FragCoord.xy * 0.25) + 7.0);
      if (mr > 0.55) disc *= 0.86;
    }
    float limbU = clamp((sd0 - cosR) / max(1.0 - cosR, 0.0001), 0.0, 1.0);
    float limb = limbU * limbU * (3.0 - 2.0 * limbU);
    col = mix(col, disc, limb);
    glow += disc * (limb * (0.9 - moonK * 0.45));
  }

  // Clouds drift over the stars and the sun or moon.
  if (uFocal > 1.0) {
    vec4 cl = skyClouds(ray0, uTop, uHor, uSunDir, uSunCol, uTime, uClouds);
    col = mix(col, cl.rgb, cl.a);
    glow *= 1.0 - cl.a;
    col += skyRainbow(ray0, uSunDir, uRainbow) * (1.0 - 0.5 * cl.a);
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
  oGlow = vec4(clamp(glow, 0.0, 1.0), 0.0);
}
`;
