/**
 * Parity shaders: exact CPU rasterizer math for the `gpu-port` diff oracle.
 * Flat per-tri lighting, mist, stipple, fog + grade LUT.
 */

import { SCORCH_GLSL } from "./scorch";
import { PUDDLE_GLSL } from "./puddle";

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
${SCORCH_GLSL}
${PUDDLE_GLSL}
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
        // Rounding can take the rim below 0, and one invalid pixel blurs into a black square.
        float u = max(1.0 - d * uPtPrm[i].y, 0.0);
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
  float puddle = puddleMask(aCtr.xy);
  vec3 base = mix(aCol * scorchTint(aCtr.xy) * (1.0 - 0.22 * uLandWet.x), uFogCol, 0.22 * puddle);
  vec3 lit = min(floor(base * light + base * aEmit.x + spec * 255.0 + 0.5), vec3(uMaxCh));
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
