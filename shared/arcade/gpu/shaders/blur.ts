/**
 * Separable 9-tap Gaussian blur (HDR bloom chain, H + V passes).
 */

// Phase 2: separable 9-tap Gaussian blur
export const BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDstSize;
uniform vec2 uStep;
out vec4 oCol;
void main() {
  vec2 p = gl_FragCoord.xy / uDstSize;
  vec2 d = uStep / vec2(textureSize(uTex, 0));
  vec3 acc = texture(uTex, p).rgb * 0.227027;
  acc += (texture(uTex, p + d * 1.384615).rgb + texture(uTex, p - d * 1.384615).rgb) * 0.316216;
  acc += (texture(uTex, p + d * 3.230769).rgb + texture(uTex, p - d * 3.230769).rgb) * 0.070270;
  oCol = vec4(acc, 1.0);
}
`;
