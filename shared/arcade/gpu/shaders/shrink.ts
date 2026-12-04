/**
 * Shrinks the finished Crisp frame to a smaller output: each output pixel is
 * the mean of its k×k block (k up to 4). A browser's canvas downscale is
 * bilinear, so at 4× it reads only the middle 2×2 of each 4×4 block and
 * drops the other 12 samples. Colour is averaged weighted by alpha, so
 * transparent texels over a backdrop don't darken the edges.
 */
export const SHRINK_FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform int uK;
out vec4 oCol;
void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * uK;
  vec4 acc = vec4(0.0);
  for (int y = 0; y < 4; y++) {
    if (y >= uK) break;
    for (int x = 0; x < 4; x++) {
      if (x >= uK) break;
      vec4 c = texelFetch(uSrc, base + ivec2(x, y), 0);
      acc += vec4(c.rgb * c.a, c.a);
    }
  }
  oCol = acc.a > 0.0 ? vec4(acc.rgb / acc.a, acc.a / float(uK * uK)) : vec4(0.0);
}
`;
