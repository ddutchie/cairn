/** Conservative window-depth bounds, packed into RGBA8 for WebGL2 devices. */
export const DEPTH_BOUNDS_GLSL = `
vec2 unpackDepthBounds(vec4 packedDepth) {
  return (packedDepth.rb * 65280.0 + packedDepth.ga * 255.0) / 65535.0;
}
`;

export const DEPTH_REDUCE_FS = `#version 300 es
precision highp float;
uniform sampler2D uSource;
uniform bool uFromScene;
out vec4 oBounds;
${DEPTH_BOUNDS_GLSL}

vec2 packDepth(float d) {
  return vec2(floor(d / 256.0), mod(d, 256.0)) / 255.0;
}

void main() {
  ivec2 origin = ivec2(gl_FragCoord.xy) * 2;
  ivec2 limit = textureSize(uSource, 0) - 1;
  vec2 bounds = vec2(1.0, 0.0);
  for (int y = 0; y < 2; y++) {
    for (int x = 0; x < 2; x++) {
      vec4 sampleDepth = texelFetch(uSource, min(origin + ivec2(x, y), limit), 0);
      vec2 range = uFromScene ? vec2(sampleDepth.r) : unpackDepthBounds(sampleDepth);
      bounds = vec2(min(bounds.x, range.x), max(bounds.y, range.y));
    }
  }
  oBounds = vec4(packDepth(floor(bounds.x * 65535.0)), packDepth(ceil(bounds.y * 65535.0)));
}
`;
