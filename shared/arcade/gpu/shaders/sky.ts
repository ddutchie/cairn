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
 * - skyClouds: drifting fbm clouds on a plane above the world; `cover` 0 is
 *   clear, 1 overcast. Returns colour (rgb) and coverage (a).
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
  // Heavy cover greys and darkens the deck.
  float storm = smoothstep(0.55, 1.0, cover);
  vec3 col = (base + sun) * (1.0 - 0.38 * storm);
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
layout(location = 0) out vec4 oCol;
layout(location = 1) out vec4 oGlow;
layout(location = 2) out vec4 oNorm;

float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}
${SKY_DOME_GLSL}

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
    if (r > 0.9935) {
      float tw = 0.55 + 0.45 * sin(uTime * 2.4 + r * 628.0);
      float fade = (1.0 - yTop / (uHorY * 0.85)) * clamp((58.0 - topLuma) / 38.0, 0.0, 1.0);
      col += vec3(195.0, 215.0, 255.0) * (tw * fade * 0.65);
    }
  }
  float sunLuma = dot(uSunCol, vec3(0.299, 0.587, 0.114));
  float nx0 = (gl_FragCoord.x - uW * 0.5) / uFocal;
  float ny0 = (gl_FragCoord.y - uH * 0.5) / uFocal;
  vec3 ray0 = normalize(uFwd + uRight * nx0 + uUp * ny0);
  float sd0 = max(dot(ray0, uSunDir), 0.0);
  if (sunLuma > 0.08 && uFocal > 1.0) {
    float halo = pow(sd0, 12.0) * 0.35 + pow(sd0, 96.0) * 0.85;
    col += uSunCol * (halo * 90.0);
    glow += uSunCol * (pow(sd0, 48.0) * 0.45);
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
