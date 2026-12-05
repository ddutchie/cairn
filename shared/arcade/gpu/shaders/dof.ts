/**
 * Depth of field for close-up shots, shaped like tilt-shift: a shallow band
 * round the subject stays sharp, and both the ground nearer the camera and
 * the world beyond soften, so the scene reads as a miniature.
 *
 * A separable 9-tap Gaussian at half resolution where each tap counts by its
 * own blur amount: only out-of-focus pixels gather from out-of-focus pixels,
 * so the sharp subject never bleeds a halo into the soft background. Pass 1
 * reads the scene and depth; pass 2 reads pass 1, whose alpha carries how much
 * out-of-focus content each texel gathered. The composite mixes the sharp
 * lit frame (AO, SSR, GI, fog and bloom already in) toward the result by the
 * pixel's own blur amount, lifts the colour a little for the miniature look,
 * then adds the vignette and grain the composite left off.
 */
import { POST_FINISH_GLSL } from "./comp";

/** Blur amount (0 sharp to 1 fully soft) at view depth `z`; needs `uDofDist` and `uDofAmt`. */
export const DOF_COC_GLSL = `
float dofNear(float z) { return (1.0 - smoothstep(uDofDist * 0.3, uDofDist * 0.72, z)) * 0.7 * uDofAmt; }
float dofCoc(float z) {
  float far = smoothstep(uDofDist * 1.2, uDofDist * 2.8, z);
  return max(far * uDofAmt, dofNear(z));
}
`;

export const DOF_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform sampler2D uDepthMap;
uniform vec2 uDstSize;
uniform vec2 uStep;
uniform float uFirst;
uniform float uNear;
uniform float uFar;
uniform float uDofDist;
uniform float uDofAmt;
out vec4 oCol;

float viewZ(vec2 uuv) {
  float t = 1.0 - texture(uDepthMap, uuv).r;
  return 1.0 / (t * (1.0 / uNear - 1.0 / uFar) + 1.0 / uFar);
}
${DOF_COC_GLSL}
void main() {
  vec2 p = gl_FragCoord.xy / uDstSize;
  vec2 d = uStep / uDstSize;
  float wts[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec3 acc = vec3(0.0);
  float wAcc = 0.0;
  for (int i = -4; i <= 4; i++) {
    vec2 q = clamp(p + d * float(i), vec2(0.0), vec2(1.0));
    vec4 s = texture(uTex, q);
    float c = uFirst > 0.5 ? dofCoc(viewZ(q)) : s.a;
    float w = wts[i < 0 ? -i : i] * c;
    acc += s.rgb * w;
    wAcc += w;
  }
  vec3 rgb = wAcc > 1e-4 ? acc / wAcc : texture(uTex, p).rgb;
  oCol = vec4(rgb, clamp(wAcc, 0.0, 1.0));
}
`;

export const DOF_FINAL_FS = `#version 300 es
precision highp float;
uniform sampler2D uSharp;
uniform sampler2D uSoft;
uniform sampler2D uDepthMap;
uniform float uNear;
uniform float uFar;
uniform float uDofDist;
uniform float uDofAmt;
uniform float uOutputPeak;
uniform float uOutputScale;
uniform float uPostVig;
uniform float uPostGrain;
uniform float uPostSeed;
out vec4 oCol;

float viewZ(vec2 uuv) {
  float t = 1.0 - texture(uDepthMap, uuv).r;
  return 1.0 / (t * (1.0 / uNear - 1.0 / uFar) + 1.0 / uFar);
}
${DOF_COC_GLSL}
${POST_FINISH_GLSL}
void main() {
  vec2 sz = vec2(textureSize(uSharp, 0));
  vec2 uv = gl_FragCoord.xy / sz;
  vec4 sharp = texelFetch(uSharp, ivec2(gl_FragCoord.xy), 0);
  vec4 soft = texture(uSoft, uv);
  float z = viewZ(uv);
  float c = dofCoc(z);
  // A blurred object right in front of the camera spills over what is behind
  // it, as a real lens does: take the strongest near blur among nearer
  // neighbours on two rings, fading with distance, so its edge goes soft
  // instead of being cut sharp against the subject.
  float r = 5.0 * sz.y / 320.0;
  float spill = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398 + 0.39;
    vec2 o = vec2(cos(a), sin(a)) / sz;
    float z1 = viewZ(uv + o * r);
    float z2 = viewZ(uv + o * r * 2.0);
    if (z1 < z) spill = max(spill, dofNear(z1));
    if (z2 < z) spill = max(spill, dofNear(z2) * 0.5);
  }
  c = max(c, spill);
  // Where few soft texels were gathered (the subject's edge), stay sharp.
  // At most two thirds soft: the far world keeps a trace of its pixels.
  float k = clamp(c, 0.0, 1.0) * 0.68 * smoothstep(0.05, 0.35, soft.a);
  vec3 rgb = mix(sharp.rgb, soft.rgb, k);
  // A miniature's colour: a touch more saturation and contrast.
  float l = dot(rgb, vec3(0.299, 0.587, 0.114));
  rgb = mix(vec3(l), rgb, 1.0 + 0.08 * uDofAmt);
  vec3 displayRange = clamp(rgb, 0.0, 1.0);
  rgb += (displayRange * displayRange * (3.0 - 2.0 * displayRange) - displayRange) * (0.08 * uDofAmt);
  rgb = postFinish(rgb, sharp.a, uv);
  oCol = vec4(clamp(rgb, 0.0, uOutputPeak) * uOutputScale, sharp.a);
}
`;
