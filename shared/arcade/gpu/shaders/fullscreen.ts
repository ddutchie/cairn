/**
 * Fullscreen triangle vertex shader shared by every post pass
 * (sky, blur, AoGi, volumetric, composite).
 */

export const FULLSCREEN_VS = `#version 300 es
void main() {
  float x = float((gl_VertexID << 1) & 2);
  float y = float(gl_VertexID & 2);
  gl_Position = vec4(x * 2.0 - 1.0, y * 2.0 - 1.0, 1.0, 1.0);
}
`;
