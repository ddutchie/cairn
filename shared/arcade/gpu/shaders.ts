/**
 * GPU spike shaders: raw WebGL2, no three.js. The vertex shader replicates the
 * engine's pinhole projection (`sx = hw + x·focal/z`, `sy = hh − y·focal/z`)
 * with w = z so interpolation stays perspective-correct; depth maps 1/z over
 * [near, far] to [−1, 1] with a LESS test (nearest wins, like the z-buffer).
 * Colours arrive baked, so the fragment shader is a passthrough.
 */

export const SPIKE_VS = `#version 300 es
in vec3 aPos;
in vec3 aCol;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform float uNear;
uniform float uFar;
out vec3 vCol;
void main() {
  vec3 d = aPos - uEye;
  float z = dot(d, uFwd);
  float x = dot(d, uRight);
  float y = dot(d, uUp);
  // Clip-space with w = z (perspective-correct): NDC.x is (sx/hw − 1),
  // NDC.y is (1 − sy/hh), NDC.z is the 1/z-mapped depth.
  float cx = x * uFocal / uHw;
  float cy = y * uFocal / uHh;
  float t = (1.0 / z - 1.0 / uFar) / (1.0 / uNear - 1.0 / uFar);
  float ndcZ = 1.0 - 2.0 * t;
  gl_Position = vec4(cx, cy, ndcZ * z, z);
  vCol = aCol;
}
`;

export const SPIKE_FS_HIGH = `#version 300 es
precision highp float;
in vec3 vCol;
out vec4 oCol;
void main() { oCol = vec4(vCol, 1.0); }
`;

export const SPIKE_FS_MED = `#version 300 es
precision mediump float;
in vec3 vCol;
out vec4 oCol;
void main() { oCol = vec4(vCol, 1.0); }
`;

function compile(gl: SpikeGL, type: GLenum, src: string): GLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    throw new Error(`spike shader: ${gl.getShaderInfoLog(sh)}`);
  }
  return sh;
}

/** Linked program; fragment precision falls back to mediump when highp is absent. */
export function spikeProgram(gl: SpikeGL): GLProgram {
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, SPIKE_VS));
  const high = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, high && high.precision > 0 ? SPIKE_FS_HIGH : SPIKE_FS_MED));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`spike link: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

import type { GLBuffer, GLenum, GLProgram, GLShader, GLUniformLocation, SpikeGL } from "./gl-types";

export interface CamUniforms {
  eye: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  fwd: [number, number, number];
  focal: number; hw: number; hh: number; near: number; far: number;
}

/** Upload soup once; draws the whole static scene in one drawArrays call. */
export function drawSoup(
  gl: SpikeGL,
  prog: GLProgram,
  cam: CamUniforms,
  pos: Float32Array,
  col: Uint8Array,
  clear: [number, number, number],
): void {
  const posBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
  gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

  const colBuf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
  const colF = new Float32Array(col.length);
  for (let i = 0; i < col.length; i++) colF[i] = col[i] / 255;
  gl.bufferData(gl.ARRAY_BUFFER, colF, gl.STATIC_DRAW);
  const aCol = gl.getAttribLocation(prog, "aCol");
  gl.enableVertexAttribArray(aCol);
  gl.vertexAttribPointer(aCol, 3, gl.FLOAT, false, 0, 0);

  const u = (n: string): GLUniformLocation | null => gl.getUniformLocation(prog, n);
  gl.useProgram(prog);
  gl.uniform3f(u("uEye"), ...cam.eye);
  gl.uniform3f(u("uRight"), ...cam.right);
  gl.uniform3f(u("uUp"), ...cam.up);
  gl.uniform3f(u("uFwd"), ...cam.fwd);
  gl.uniform1f(u("uFocal"), cam.focal);
  gl.uniform1f(u("uHw"), cam.hw);
  gl.uniform1f(u("uHh"), cam.hh);
  gl.uniform1f(u("uNear"), cam.near);
  gl.uniform1f(u("uFar"), cam.far);

  gl.disable(gl.CULL_FACE); // spike draws double-sided; winding parity is Phase 2
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LESS);
  gl.clearColor(clear[0] / 255, clear[1] / 255, clear[2] / 255, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, pos.length / 3);
  gl.deleteBuffer(posBuf);
  gl.deleteBuffer(colBuf);
}

/** readPixels flipped to top-left RGBA (CPU buf32 layout) for compare.ts. */
export function readSoupPixels(gl: SpikeGL, w: number, h: number): Uint8Array {
  const raw = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  return out;
}
