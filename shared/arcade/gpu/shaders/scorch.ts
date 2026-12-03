/** Material darkening from active ground marks. A zero count bypasses it for other draws. */
export const SCORCH_GLSL = `
uniform vec4 uScorches[12];
uniform int uScorchCount;
float scorchTint(vec2 world) {
  float tint = 1.0;
  for (int i = 0; i < 12; i++) {
    if (i >= uScorchCount) break;
    vec4 mark = uScorches[i];
    vec2 delta = world - mark.xy;
    float d2 = dot(delta, delta);
    if (d2 < mark.z * mark.z) tint *= 1.0 - mark.w * (1.0 - sqrt(d2) / mark.z);
  }
  return tint;
}
`;
