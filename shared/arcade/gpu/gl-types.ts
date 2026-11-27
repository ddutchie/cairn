/**
 * Minimal structural WebGL2 types for the GPU spike. `shared/` is pure
 * TypeScript with no DOM lib, so the spike declares only the surface it
 * uses instead of pulling in `WebGL2RenderingContext`.
 */

export type GLenum = number;
export type GLUniformLocation = object;
export type GLShader = object;
export type GLProgram = object;
export type GLBuffer = object;

export interface SpikeGL {
  readonly VERTEX_SHADER: GLenum;
  readonly FRAGMENT_SHADER: GLenum;
  readonly COMPILE_STATUS: GLenum;
  readonly LINK_STATUS: GLenum;
  readonly HIGH_FLOAT: GLenum;
  readonly ARRAY_BUFFER: GLenum;
  readonly FLOAT: GLenum;
  readonly STATIC_DRAW: GLenum;
  readonly STREAM_DRAW: GLenum;
  readonly CULL_FACE: GLenum;
  readonly DEPTH_TEST: GLenum;
  readonly LESS: GLenum;
  readonly COLOR_BUFFER_BIT: GLenum;
  readonly DEPTH_BUFFER_BIT: GLenum;
  readonly TRIANGLES: GLenum;
  readonly RGBA: GLenum;
  readonly UNSIGNED_BYTE: GLenum;
  createShader(type: GLenum): GLShader | null;
  shaderSource(sh: GLShader, src: string): void;
  compileShader(sh: GLShader): void;
  getShaderParameter(sh: GLShader, p: GLenum): boolean;
  getShaderInfoLog(sh: GLShader): string | null;
  createProgram(): GLProgram | null;
  attachShader(p: GLProgram, sh: GLShader): void;
  linkProgram(p: GLProgram): void;
  getProgramParameter(p: GLProgram, q: GLenum): boolean;
  getProgramInfoLog(p: GLProgram): string | null;
  getShaderPrecisionFormat(a: GLenum, b: GLenum): { precision: number } | null;
  getAttribLocation(p: GLProgram, n: string): number;
  enableVertexAttribArray(i: number): void;
  disableVertexAttribArray(i: number): void;
  vertexAttribPointer(i: number, n: number, t: GLenum, norm: boolean, s: number, o: number): void;
  createBuffer(): GLBuffer | null;
  bindBuffer(t: GLenum, b: GLBuffer | null): void;
  bufferData(t: GLenum, d: Float32Array, u: GLenum): void;
  getUniformLocation(p: GLProgram, n: string): GLUniformLocation | null;
  useProgram(p: GLProgram): void;
  uniform3f(l: GLUniformLocation | null, x: number, y: number, z: number): void;
  uniform1f(l: GLUniformLocation | null, x: number): void;
  uniform1i(l: GLUniformLocation | null, x: number): void;
  uniform1fv(l: GLUniformLocation | null, v: Float32Array): void;
  disable(c: GLenum): void;
  enable(c: GLenum): void;
  viewport(x: number, y: number, w: number, h: number): void;
  depthMask(flag: boolean): void;
  depthFunc(f: GLenum): void;
  clearColor(r: number, g: number, b: number, a: number): void;
  clear(m: GLenum): void;
  drawArrays(m: GLenum, f: number, n: number): void;
  readPixels(x: number, y: number, w: number, h: number, f: GLenum, t: GLenum, d: Uint8Array): void;
  deleteBuffer(b: GLBuffer | null): void;
}
