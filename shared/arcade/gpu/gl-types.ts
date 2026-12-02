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
export type GLTexture = object;
export type GLFramebuffer = object;
export type GLRenderbuffer = object;
export type GLQuery = object;

export interface GLTimerQueryExt {
  readonly TIME_ELAPSED_EXT: GLenum;
  readonly GPU_DISJOINT_EXT: GLenum;
}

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
  readonly BLEND: GLenum;
  readonly ONE: GLenum;
  readonly SRC_ALPHA: GLenum;
  readonly ONE_MINUS_SRC_ALPHA: GLenum;
  readonly LESS: GLenum;
  readonly COLOR: GLenum;
  readonly COLOR_BUFFER_BIT: GLenum;
  readonly DEPTH_BUFFER_BIT: GLenum;
  readonly TRIANGLES: GLenum;
  readonly RGBA: GLenum;
  readonly UNSIGNED_BYTE: GLenum;
  /** WebGL2 half-float colour targets (render to them needs EXT_color_buffer_float or _half_float). */
  readonly RGBA16F?: GLenum;
  readonly HALF_FLOAT?: GLenum;
  readonly TEXTURE_2D: GLenum;
  readonly TEXTURE0: GLenum;
  readonly TEXTURE_MIN_FILTER: GLenum;
  readonly TEXTURE_MAG_FILTER: GLenum;
  readonly TEXTURE_WRAP_S: GLenum;
  readonly TEXTURE_WRAP_T: GLenum;
  readonly NEAREST: GLenum;
  readonly LINEAR: GLenum;
  readonly LINEAR_MIPMAP_LINEAR: GLenum;
  readonly CLAMP_TO_EDGE: GLenum;
  readonly FRAMEBUFFER: GLenum;
  readonly RENDERBUFFER: GLenum;
  readonly COLOR_ATTACHMENT0: GLenum;
  readonly COLOR_ATTACHMENT1: GLenum;
  readonly COLOR_ATTACHMENT2: GLenum;
  readonly COLOR_ATTACHMENT3: GLenum;
  readonly DEPTH_ATTACHMENT: GLenum;
  readonly DEPTH_COMPONENT16: GLenum;
  readonly DEPTH_COMPONENT24: GLenum;
  readonly DEPTH_COMPONENT: GLenum;
  readonly UNSIGNED_INT: GLenum;
  readonly FRAMEBUFFER_COMPLETE: GLenum;
  readonly QUERY_RESULT?: GLenum;
  readonly QUERY_RESULT_AVAILABLE?: GLenum;
  getExtension?(name: string): unknown;
  getParameter?(pname: GLenum): unknown;
  createQuery?(): GLQuery | null;
  deleteQuery?(q: GLQuery | null): void;
  beginQuery?(target: GLenum, q: GLQuery): void;
  endQuery?(target: GLenum): void;
  getQueryParameter?(q: GLQuery, pname: GLenum): unknown;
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
  vertexAttribDivisor?(i: number, divisor: number): void;
  createBuffer(): GLBuffer | null;
  bindBuffer(t: GLenum, b: GLBuffer | null): void;
  bufferData(t: GLenum, d: Float32Array, u: GLenum): void;
  getUniformLocation(p: GLProgram, n: string): GLUniformLocation | null;
  useProgram(p: GLProgram): void;
  uniform2f(l: GLUniformLocation | null, x: number, y: number): void;
  uniform3f(l: GLUniformLocation | null, x: number, y: number, z: number): void;
  uniform4f(l: GLUniformLocation | null, x: number, y: number, z: number, w: number): void;
  uniform1f(l: GLUniformLocation | null, x: number): void;
  uniform1i(l: GLUniformLocation | null, x: number): void;
  uniform1fv(l: GLUniformLocation | null, v: Float32Array): void;
  uniformMatrix4fv(l: GLUniformLocation | null, transpose: boolean, v: Float32Array): void;
  disable(c: GLenum): void;
  enable(c: GLenum): void;
  viewport(x: number, y: number, w: number, h: number): void;
  depthMask(flag: boolean): void;
  depthFunc(f: GLenum): void;
  blendFunc(sfactor: GLenum, dfactor: GLenum): void;
  blendFuncSeparate(srcRGB: GLenum, dstRGB: GLenum, srcAlpha: GLenum, dstAlpha: GLenum): void;
  clearColor(r: number, g: number, b: number, a: number): void;
  clearBufferfv(buffer: GLenum, drawbuffer: number, values: Float32Array | number[]): void;
  clear(m: GLenum): void;
  drawArrays(m: GLenum, f: number, n: number): void;
  drawArraysInstanced?(m: GLenum, f: number, n: number, instanceCount: number): void;
  readPixels(x: number, y: number, w: number, h: number, f: GLenum, t: GLenum, d: Uint8Array): void;
  deleteBuffer(b: GLBuffer | null): void;
  createTexture(): GLTexture | null;
  bindTexture(target: GLenum, tex: GLTexture | null): void;
  texParameteri(target: GLenum, pname: GLenum, param: number): void;
  texImage2D(target: GLenum, level: number, internalformat: number, width: number, height: number, border: number, format: GLenum, type: GLenum, pixels: Uint8Array | null): void;
  generateMipmap(target: GLenum): void;
  activeTexture(texture: GLenum): void;
  deleteTexture(tex: GLTexture | null): void;
  createFramebuffer(): GLFramebuffer | null;
  bindFramebuffer(target: GLenum, fb: GLFramebuffer | null): void;
  framebufferTexture2D(target: GLenum, attachment: GLenum, textarget: GLenum, texture: GLTexture | null, level: number): void;
  createRenderbuffer(): GLRenderbuffer | null;
  bindRenderbuffer(target: GLenum, rb: GLRenderbuffer | null): void;
  renderbufferStorage(target: GLenum, internalformat: GLenum, width: number, height: number): void;
  framebufferRenderbuffer(target: GLenum, attachment: GLenum, renderbuffertarget: GLenum, renderbuffer: GLRenderbuffer | null): void;
  checkFramebufferStatus(target: GLenum): GLenum;
  drawBuffers(buffers: GLenum[]): void;
  deleteFramebuffer(fb: GLFramebuffer | null): void;
  deleteRenderbuffer(rb: GLRenderbuffer | null): void;
}
