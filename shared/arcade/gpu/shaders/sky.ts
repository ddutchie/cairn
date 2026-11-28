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
