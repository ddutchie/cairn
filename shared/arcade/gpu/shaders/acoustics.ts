import { ACOUSTIC_GRID, MAX_ECHO_MS } from "../../pixel/acoustics";

export const ACOUSTICS_FS = `#version 300 es
precision highp float;
uniform sampler2D uNormals;
uniform sampler2D uDepth;
uniform vec3 uEye, uRight, uUp, uForward, uSource, uListener;
uniform vec2 uProjection, uClip;
uniform float uUnitsPerMeter;
out vec4 probe;

vec3 project(vec3 p) {
  vec3 offset = p - uEye;
  float z = dot(offset, uForward);
  return vec3(0.5 + 0.5 * vec2(dot(offset, uRight), dot(offset, uUp)) / (max(z, 0.001) * uProjection), z);
}

float depthAt(vec2 uv) {
  return 1.0 / mix(1.0 / uClip.x, 1.0 / uClip.y, texture(uDepth, uv).r);
}

bool blocked(vec3 start, vec3 end) {
  for (int i = 1; i <= 5; i++) {
    vec3 p = project(mix(start, end, float(i) / 6.0));
    if (p.z <= uClip.x || any(lessThanEqual(p.xy, vec2(0.0))) || any(greaterThanEqual(p.xy, vec2(1.0)))) continue;
    if (depthAt(p.xy) + 0.6 * uUnitsPerMeter < p.z) return true;
  }
  return false;
}

void main() {
  vec2 uv = gl_FragCoord.xy / float(${ACOUSTIC_GRID});
  vec4 packedNormal = texture(uNormals, uv);
  float z = depthAt(uv);
  probe = vec4(0.0);
  if (packedNormal.a < 0.01 || z >= uClip.y * 0.97) return;
  vec2 xy = (uv * 2.0 - 1.0) * uProjection;
  vec3 point = uEye + z * (uForward + uRight * xy.x + uUp * xy.y);
  vec3 n = normalize(packedNormal.rgb * 2.0 - 1.0);
  // Prefer walls and rock faces over ground and small props near the hero.
  if (abs(n.z) > 0.72) return;
  vec3 fromSource = point - uSource;
  vec3 toListener = uListener - point;
  float sourceDistance = length(fromSource);
  float listenerDistance = length(toListener);
  if (min(sourceDistance, listenerDistance) < 1.4 * uUnitsPerMeter) return;
  float pathMeters = (sourceDistance + listenerDistance) / uUnitsPerMeter;
  float delay = (pathMeters - distance(uSource, uListener) / uUnitsPerMeter) * (1000.0 / 343.0);
  if (delay < 10.0 || delay > ${MAX_ECHO_MS}.0) return;
  float alignment = smoothstep(0.83, 0.995, dot(reflect(fromSource / sourceDistance, n), toListener / listenerDistance));
  float edge = min(min(uv.x, uv.y), 1.0 - max(uv.x, uv.y));
  float confidence = alignment * smoothstep(0.0, 0.17, edge);
  if (confidence < 0.06 || blocked(uSource, point) || blocked(uListener, point)) {
    probe.a = 1.0 / 255.0;
    return;
  }
  float strength = confidence / (1.0 + pathMeters * 0.065);
  float pan = dot(-toListener / listenerDistance, uRight);
  probe = vec4(strength, delay / ${MAX_ECHO_MS}.0, pan * 0.5 + 0.5, confidence);
}
`;
