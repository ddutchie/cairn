/**
 * Separable Gaussian blur for the bloom chain (H + V passes): 9 reads
 * covering 17 texels.
 */

export const BLUR_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uDstSize;
uniform vec2 uStep;
// Mip level of uTex to read (the glow under Crisp); 0 for the later passes.
uniform float uLod;
out vec4 oCol;
void main() {
  vec2 p = gl_FragCoord.xy / uDstSize;
  vec2 d = uStep / uDstSize;
  // Gaussian (sigma 2.6 texels at uStep 1) out to 8 texels, as a centre tap
  // and four linear-filtered pairs: adjacent taps leave no texel unread, so a
  // spark blurs into a smooth disc instead of a grid of copies.
  vec3 acc = textureLod(uTex, p, uLod).rgb * 0.152492;
  acc += (textureLod(uTex, p + d * 1.445546, uLod).rgb + textureLod(uTex, p - d * 1.445546, uLod).rgb) * 0.255696;
  acc += (textureLod(uTex, p + d * 3.375133, uLod).rgb + textureLod(uTex, p - d * 3.375133, uLod).rgb) * 0.126632;
  acc += (textureLod(uTex, p + d * 5.309634, uLod).rgb + textureLod(uTex, p - d * 5.309634, uLod).rgb) * 0.035705;
  acc += (textureLod(uTex, p + d * 7.250977, uLod).rgb + textureLod(uTex, p - d * 7.250977, uLod).rgb) * 0.005722;
  oCol = vec4(acc, 1.0);
}
`;
