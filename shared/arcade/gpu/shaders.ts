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

/**
 * Forward lighting vertex shader: a GLSL transcription of
 * Framebuffer3D.litAt (normal flip, sun, ground hemisphere, fill, up to 8
 * point lights with the intensity·u·√u falloff and 0.45+0.55·pd wrap) plus
 * the rasterProjected fog mix. Lighting is anchored at the tri centroid
 * with a flat varying, exactly like the CPU's per-tri flat colour. Specular
 * is omitted (the spike rigs use spec 0); grade/glow/mist stay out (README).
 */
export const SPIKE_LIT_VS = `#version 300 es
in vec3 aPos;
in vec3 aCtr;
in vec3 aNrm;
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
uniform vec3 uAmbient;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform float uHasFill;
uniform vec3 uFillDir;
uniform vec3 uFillCol;
uniform vec3 uPtPos[8];
uniform vec3 uPtCol[8];
uniform vec3 uPtPrm[8];
uniform int uPtCount;
uniform float uFogStart;
uniform float uFogEnd;
uniform vec3 uFogCol;
flat out vec3 vCol;
void main() {
  vec3 n = aNrm;
  if (dot(n, uEye - aCtr) < 0.0) n = -n;
  float sunF = max(dot(n, uSunDir), 0.0);
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    if (i >= uPtCount) break;
    vec3 l = uPtPos[i] - aCtr;
    float d2 = dot(l, l);
    if (d2 >= uPtPrm[i].z) continue;
    float d = sqrt(d2);
    float u = 1.0 - d * uPtPrm[i].y;
    float atten = uPtPrm[i].x * u * sqrt(u);
    if (atten <= 0.001) continue;
    float pd = d > 0.000001 ? max(dot(l, n) / d, 0.0) : 1.0;
    acc += uPtCol[i] * (atten * (0.45 + 0.55 * pd));
  }
  float h = n.z * 0.5 + 0.5;
  vec3 amb = mix(uGround, uAmbient, h);
  vec3 fill = vec3(0.0);
  if (uHasFill > 0.5) {
    float fd = dot(n, uFillDir);
    if (fd > 0.0) fill = uFillCol * fd;
  }
  vec3 light = amb + uSunCol * sunF + fill + acc;
  vec3 lit = min(floor(aCol * light + 0.5), vec3(255.0));
  float avgZ = dot(aCtr - uEye, uFwd);
  float fog = clamp((avgZ - uFogStart) / (uFogEnd - uFogStart), 0.0, 0.85);
  vec3 fogged = floor(lit + (uFogCol - lit) * fog + 0.5);
  vCol = fogged / 255.0;
  vec3 d = aPos - uEye;
  float z = dot(d, uFwd);
  float cx = dot(d, uRight) * uFocal / uHw;
  float cy = dot(d, uUp) * uFocal / uHh;
  float t = (1.0 / z - 1.0 / uFar) / (1.0 / uNear - 1.0 / uFar);
  gl_Position = vec4(cx, cy, (1.0 - 2.0 * t) * z, z);
}
`;

export const SPIKE_LIT_FS_HIGH = `#version 300 es
precision highp float;
flat in vec3 vCol;
out vec4 oCol;
void main() { oCol = vec4(vCol, 1.0); }
`;

export const SPIKE_LIT_FS_MED = `#version 300 es
precision mediump float;
flat in vec3 vCol;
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
export function spikeProgram(gl: SpikeGL, lit: boolean): GLProgram {
  const prog = gl.createProgram()!;
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, lit ? SPIKE_LIT_VS : SPIKE_VS));
  const high = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  const fs = lit
    ? (high && high.precision > 0 ? SPIKE_LIT_FS_HIGH : SPIKE_LIT_FS_MED)
    : (high && high.precision > 0 ? SPIKE_FS_HIGH : SPIKE_FS_MED);
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`spike link: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

import type { GLBuffer, GLenum, GLProgram, GLShader, GLUniformLocation, SpikeGL } from "./gl-types";
import type { SpikeScene } from "./scene";

export interface CamUniforms {
  eye: [number, number, number];
  right: [number, number, number];
  up: [number, number, number];
  fwd: [number, number, number];
  focal: number; hw: number; hh: number; near: number; far: number;
}

/** Rig uniforms without fog (fog is per-frame global state). */
export interface RigUniforms {
  ambient: [number, number, number];
  ground: [number, number, number];
  sunDir: [number, number, number];
  sunCol: [number, number, number];
  hasFill: number;
  fillDir: [number, number, number];
  fillCol: [number, number, number];
  /** Up to 8: pos, colour, (intensity, 1/range, range²). */
  pts: Array<{ pos: [number, number, number]; col: [number, number, number]; prm: [number, number, number] }>;
}

/** Spike rig + fog uniforms (the spike bakes fog into the scene). */
export interface LitRig extends RigUniforms {
  fogStart: number; fogEnd: number;
  fogCol: [number, number, number];
}

/** Map a SpikeScene's rig + fog to shader uniforms (shared by harness and phone). */
export function litRigFromScene(scene: SpikeScene): LitRig {
  const r = scene.rig;
  return {
    ambient: [r.ambientR, r.ambientG, r.ambientB],
    ground: [r.groundR ?? r.ambientR, r.groundG ?? r.ambientG, r.groundB ?? r.ambientB],
    sunDir: [r.sunDirX, r.sunDirY, r.sunDirZ],
    sunCol: [r.sunR, r.sunG, r.sunB],
    hasFill: r.fillDirX !== undefined && r.fillR !== undefined ? 1 : 0,
    fillDir: [r.fillDirX ?? 0, r.fillDirY ?? 0, r.fillDirZ ?? 0],
    fillCol: [r.fillR ?? 0, r.fillG ?? 0, r.fillB ?? 0],
    pts: r.points.slice(0, 8).map((p) => ({
      pos: [p.x, p.y, p.z] as [number, number, number],
      col: [p.r, p.g, p.b] as [number, number, number],
      prm: [p.intensity, 1 / p.range, p.range * p.range] as [number, number, number],
    })),
    fogStart: scene.fogStart, fogEnd: scene.fogEnd,
    fogCol: [scene.fogR, scene.fogG, scene.fogB],
  };
}

/** Persistent lit renderer: uniforms set once, then per frame only re-upload
 * + draw. Static chunks upload once per key (world version); dynamic soups
 * stream every frame — the Phase 2 pattern. */
export interface LitRenderer {
  /** Clear color + depth (start of frame). */
  clear(): void;
  /** Upload a static chunk; skipped when the key matches the resident chunk. */
  uploadStatic(key: string, soup: { pos: Float32Array; ctr: Float32Array; nrm: Float32Array; base: Float32Array }): void;
  /** Draw the resident static chunk (count recorded at upload). */
  drawStatic(): void;
  /** Re-upload a dynamic soup into the streaming buffers (no draw). */
  upload(soup: { pos: Float32Array; ctr: Float32Array; nrm: Float32Array; base: Float32Array }): void;
  /** Draw the currently uploaded dynamic soup. */
  draw(count: number): void;
  /** Sync the GL viewport to a canvas resize (a stale viewport squashes). */
  setSize(w: number, h: number): void;
}

export function makeLitRenderer(
  gl: SpikeGL,
  cam: CamUniforms,
  rig: LitRig,
  clearCol: [number, number, number],
): LitRenderer {
  const prog = spikeProgram(gl, true);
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
  gl.uniform3f(u("uAmbient"), ...rig.ambient);
  gl.uniform3f(u("uGround"), ...rig.ground);
  gl.uniform3f(u("uSunDir"), ...rig.sunDir);
  gl.uniform3f(u("uSunCol"), ...rig.sunCol);
  gl.uniform1f(u("uHasFill"), rig.hasFill);
  gl.uniform3f(u("uFillDir"), ...rig.fillDir);
  gl.uniform3f(u("uFillCol"), ...rig.fillCol);
  const n = Math.min(8, rig.pts.length);
  gl.uniform1i(u("uPtCount"), n);
  for (let i = 0; i < n; i++) {
    gl.uniform3f(u(`uPtPos[${i}]`), ...rig.pts[i].pos);
    gl.uniform3f(u(`uPtCol[${i}]`), ...rig.pts[i].col);
    gl.uniform3f(u(`uPtPrm[${i}]`), ...rig.pts[i].prm);
  }
  gl.uniform1f(u("uFogStart"), rig.fogStart);
  gl.uniform1f(u("uFogEnd"), rig.fogEnd);
  gl.uniform3f(u("uFogCol"), ...rig.fogCol);

  gl.disable(gl.CULL_FACE);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LESS);

  const bufs: Record<string, GLBuffer | null> = {};
  const locs: Record<string, number> = {};
  for (const name of ["aPos", "aCtr", "aNrm", "aCol"]) {
    bufs[name] = gl.createBuffer();
    locs[name] = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(locs[name]);
  }
  // Static chunks resident across frames (keyed by world version); dynamic
  // soup streams through a second buffer set every frame.
  const staticBufs: Record<string, GLBuffer | null> = {};
  let staticKey: string | null = null;
  let staticCount = 0;
  const size = { w: 0, h: 0 };
  type Soup4 = { pos: Float32Array; ctr: Float32Array; nrm: Float32Array; base: Float32Array };
  const up = (into: Record<string, GLBuffer | null>, name: string, data: Float32Array): void => {
    let b = into[name];
    if (!b) {
      b = gl.createBuffer();
      into[name] = b;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
    gl.vertexAttribPointer(locs[name], 3, gl.FLOAT, false, 0, 0);
  };
  // One buffer set is bound at a time: point the attributes at the set, draw.
  const bindSet = (into: Record<string, GLBuffer | null>): void => {
    for (const name of ["aPos", "aCtr", "aNrm", "aCol"]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, into[name]);
      gl.vertexAttribPointer(locs[name], 3, gl.FLOAT, false, 0, 0);
    }
  };
  return {
    clear(): void {
      // Viewport follows the canvas: a resize reallocates the drawing buffer
      // but leaves this GL state stale, which squashes the picture.
      gl.viewport(0, 0, size.w, size.h);
      gl.clearColor(clearCol[0] / 255, clearCol[1] / 255, clearCol[2] / 255, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    },
    uploadStatic(key: string, soup: Soup4): void {
      if (key === staticKey) return;
      up(staticBufs, "aPos", soup.pos);
      up(staticBufs, "aCtr", soup.ctr);
      up(staticBufs, "aNrm", soup.nrm);
      up(staticBufs, "aCol", soup.base);
      staticKey = key;
      staticCount = soup.pos.length / 3;
    },
    drawStatic(): void {
      bindSet(staticBufs);
      gl.drawArrays(gl.TRIANGLES, 0, staticCount);
    },
    upload(soup: Soup4): void {
      up(bufs, "aPos", soup.pos);
      up(bufs, "aCtr", soup.ctr);
      up(bufs, "aNrm", soup.nrm);
      up(bufs, "aCol", soup.base);
    },
    draw(count: number): void {
      bindSet(bufs);
      gl.drawArrays(gl.TRIANGLES, 0, count * 3);
    },
    setSize(w: number, h: number): void {
      size.w = w;
      size.h = h;
    },
  };
}

/** Draw a ShaderSoup with per-tri lighting evaluated in the vertex shader. */
export function drawLitSoup(
  gl: SpikeGL,
  prog: GLProgram,
  cam: CamUniforms,
  soup: { pos: Float32Array; ctr: Float32Array; nrm: Float32Array; base: Float32Array },
  rig: LitRig,
  clear: [number, number, number],
): void {
  const attr = (name: string, data: Float32Array): void => {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, name);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
  };
  // Positions and base colours vary per vertex; centroid/normal are flat per tri.
  attr("aPos", soup.pos);
  attr("aCtr", soup.ctr);
  attr("aNrm", soup.nrm);
  attr("aCol", soup.base);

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
  gl.uniform3f(u("uAmbient"), ...rig.ambient);
  gl.uniform3f(u("uGround"), ...rig.ground);
  gl.uniform3f(u("uSunDir"), ...rig.sunDir);
  gl.uniform3f(u("uSunCol"), ...rig.sunCol);
  gl.uniform1f(u("uHasFill"), rig.hasFill);
  gl.uniform3f(u("uFillDir"), ...rig.fillDir);
  gl.uniform3f(u("uFillCol"), ...rig.fillCol);
  const n = Math.min(8, rig.pts.length);
  gl.uniform1i(u("uPtCount"), n);
  // Uniform arrays upload element-by-element (keeps SpikeGL structural).
  for (let i = 0; i < n; i++) {
    gl.uniform3f(u(`uPtPos[${i}]`), ...rig.pts[i].pos);
    gl.uniform3f(u(`uPtCol[${i}]`), ...rig.pts[i].col);
    gl.uniform3f(u(`uPtPrm[${i}]`), ...rig.pts[i].prm);
  }
  gl.uniform1f(u("uFogStart"), rig.fogStart);
  gl.uniform1f(u("uFogEnd"), rig.fogEnd);
  gl.uniform3f(u("uFogCol"), ...rig.fogCol);

  gl.disable(gl.CULL_FACE);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LESS);
  gl.clearColor(clear[0] / 255, clear[1] / 255, clear[2] / 255, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, soup.pos.length / 3);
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

/**
 * Port forward renderer (Phase 2): the same litAt/fog math as the spike,
 * plus the game paths the spike skipped — precomputed lighting, specular,
 * height mist, stipple, unlit passthrough — with grade as uniform LUT arrays
 * in the fragment shader and a fullscreen sky pass. One draw per rig group;
 * static chunks stay resident by key, dynamic groups stream every frame.
 */
export const PORT_VS = `#version 300 es
in vec3 aPos;
in vec3 aCtr;
in vec3 aNrm;
in vec3 aCol;
in vec3 aPreA;
in vec3 aPreB;
in vec4 aMist;
in vec4 aFlags;
in vec4 aEmit;
uniform vec3 uEye;
uniform vec3 uRight;
uniform vec3 uUp;
uniform vec3 uFwd;
uniform float uFocal;
uniform float uHw;
uniform float uHh;
uniform float uNear;
uniform float uFar;
uniform vec3 uAmbient;
uniform vec3 uGround;
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform float uHasFill;
uniform vec3 uFillDir;
uniform vec3 uFillCol;
uniform vec3 uPtPos[8];
uniform vec3 uPtCol[8];
uniform vec3 uPtPrm[8];
uniform int uPtCount;
uniform float uFogStart;
uniform float uFogEnd;
uniform vec3 uFogCol;
uniform float uMaxCh;
flat out vec3 vLit;
flat out float vStipple;
void main() {
  vec3 light;
  vec3 spec = vec3(0.0);
  float sunF = 0.0;
  if (aFlags.x > 0.5) {
    vec3 n = aNrm;
    if (dot(n, uEye - aCtr) < 0.0) n = -n;
    if (aFlags.y > 0.5) {
      light = aPreA;
      spec = aPreB;
    } else {
      float sd = dot(n, uSunDir);
      sunF = max(sd, 0.0) * aEmit.y;
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 8; i++) {
        if (i >= uPtCount || float(i) >= aFlags.z) break;
        vec3 l = uPtPos[i] - aCtr;
        float d2 = dot(l, l);
        if (d2 >= uPtPrm[i].z) continue;
        float d = sqrt(d2);
        float u = 1.0 - d * uPtPrm[i].y;
        float atten = uPtPrm[i].x * u * sqrt(u);
        if (atten <= 0.001) continue;
        float pd = d > 0.000001 ? max(dot(l, n) / d, 0.0) : 1.0;
        acc += uPtCol[i] * (atten * (0.45 + 0.55 * pd));
      }
      float h = n.z * 0.5 + 0.5;
      vec3 amb = mix(uGround, uAmbient, h);
      vec3 fill = vec3(0.0);
      if (uHasFill > 0.5) {
        float fd = dot(n, uFillDir);
        if (fd > 0.0) fill = uFillCol * fd;
      }
      light = amb + uSunCol * sunF + fill + acc;
      if (aEmit.z > 0.0 && aEmit.w > 0.0 && sunF > 0.0) {
        vec3 v = uEye - aCtr;
        vec3 hv = uSunDir + v / length(v);
        float d = dot(n, hv) / length(hv);
        if (d > 0.0) spec = uSunCol * (pow(d, aEmit.w) * aEmit.z);
      }
    }
  } else {
    light = vec3(1.0);
  }
  vec3 lit = min(floor(aCol * light + aCol * aEmit.x + spec * 255.0 + 0.5), vec3(uMaxCh));
  vec3 misted = lit + (aMist.yzw - lit) * aMist.x;
  float avgZ = dot(aCtr - uEye, uFwd);
  float fog = clamp((avgZ - uFogStart) / (uFogEnd - uFogStart), 0.0, 0.85);
  vLit = floor(misted + (uFogCol - misted) * fog + 0.5);
  vStipple = aFlags.w;
  vec3 d = aPos - uEye;
  float z = dot(d, uFwd);
  float cx = dot(d, uRight) * uFocal / uHw;
  float cy = dot(d, uUp) * uFocal / uHh;
  float t = (1.0 / z - 1.0 / uFar) / (1.0 / uNear - 1.0 / uFar);
  gl_Position = vec4(cx, cy, (1.0 - 2.0 * t) * z, z);
}
`;

export const PORT_FS = `#version 300 es
precision highp float;
flat in vec3 vLit;
flat in float vStipple;
uniform float uGradeR[512];
uniform float uGradeG[512];
uniform float uGradeB[512];
uniform float uHasGrade;
uniform float uGradeMax;
uniform float uGradeSat;
uniform float uStippleFlip;
out vec4 oCol;
void main() {
  if (vStipple > 0.5) {
    ivec2 px = ivec2(gl_FragCoord.xy);
    if (((px.x + px.y + int(uStippleFlip)) & 1) != 0) discard;
  }
  vec3 c = clamp(floor(vLit + 0.5), 0.0, uGradeMax);
  if (uHasGrade > 0.5) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = clamp(floor(l + (c - l) * uGradeSat), 0.0, uGradeMax);
    vec3 g = vec3(uGradeR[int(c.r)], uGradeG[int(c.g)], uGradeB[int(c.b)]);
    oCol = vec4(g * (1.0 / 255.0), 1.0);
  } else {
    oCol = vec4(c * (1.0 / 255.0), 1.0);
  }
}
`;

const SKY_VS = `#version 300 es
void main() {
  float x = float((gl_VertexID << 1) & 2);
  float y = float(gl_VertexID & 2);
  gl_Position = vec4(x * 2.0 - 1.0, y * 2.0 - 1.0, 1.0, 1.0);
}
`;

const SKY_FS = `#version 300 es
precision highp float;
uniform vec3 uTop;
uniform vec3 uHor;
uniform float uHorY;
uniform float uH;
uniform float uDither;
uniform float uGradeR[512];
uniform float uGradeG[512];
uniform float uGradeB[512];
uniform float uHasGrade;
uniform float uGradeMax;
uniform float uGradeSat;
out vec4 oCol;
void main() {
  float yTop = floor(uH - gl_FragCoord.y);
  float t = clamp(yTop / uHorY, 0.0, 1.0);
  vec3 col = floor(mix(uTop, uHor, t) + 0.5);
  if (uDither > 0.0 && yTop < uHorY) {
    int xx = int(gl_FragCoord.x);
    int yy = int(yTop);
    int bi = (yy & 3) * 4 + (xx & 3);
    float b = bi == 0 ? -8.0 : bi == 1 ? 0.0 : bi == 2 ? -6.0 : bi == 3 ? 2.0 :
      bi == 4 ? 4.0 : bi == 5 ? -4.0 : bi == 6 ? 6.0 : bi == 7 ? -2.0 :
      bi == 8 ? -5.0 : bi == 9 ? 3.0 : bi == 10 ? -7.0 : bi == 11 ? 1.0 :
      bi == 12 ? 7.0 : bi == 13 ? -1.0 : bi == 14 ? 5.0 : -3.0;
    col += vec3(b * uDither * 0.5);
  }
  vec3 c = clamp(floor(col + 0.5), 0.0, 255.0);
  if (uHasGrade > 0.5) {
    float l = dot(c, vec3(0.299, 0.587, 0.114));
    c = clamp(floor(l + (c - l) * uGradeSat), 0.0, uGradeMax);
    vec3 g = vec3(uGradeR[int(c.r)], uGradeG[int(c.g)], uGradeB[int(c.b)]);
    oCol = vec4(g * (1.0 / 255.0), 1.0);
  } else {
    oCol = vec4(c * (1.0 / 255.0), 1.0);
  }
}
`;

/** Attributes the port vertex shader consumes (flat except aPos). */
export interface PortAttribs {
  pos: Float32Array; ctr: Float32Array; nrm: Float32Array; base: Float32Array;
  preA: Float32Array; preB: Float32Array;
  mist: Float32Array; flags: Float32Array; emit: Float32Array;
}

/** Sky pass inputs (from the recorded clearSky call + grade state). */
export interface PortSkyUniforms {
  top: [number, number, number];
  hor: [number, number, number];
  horFrac: number;
  dither: number;
}

/**
 * Port renderer: one draw per rig group, static chunks resident by key,
 * dynamic groups streaming, grade as uniform LUT arrays shared by the tri
 * and sky programs, fullscreen sky pass up front.
 */
export interface PortRenderer {
  clear(alpha?: number): void;
  setSize(w: number, h: number): void;
  setCam(cam: CamUniforms): void;
  setRig(rig: RigUniforms | null): void;
  setFog(start: number, end: number, col: [number, number, number]): void;
  setGrade(lut: Uint8Array | null, sat: number): void;
  upload(key: string, rig: RigUniforms | null, group: { triCount: number } & PortAttribs, stream: boolean): void;
  /** Reset streaming group counts at frame start without releasing buffers. */
  resetStream(): void;
  drawStatic(): void;
  drawStream(): void;
  drawSky(sky: PortSkyUniforms): void;
}

const PORT_ATTRS = ["aPos", "aCtr", "aNrm", "aCol", "aPreA", "aPreB", "aMist", "aFlags", "aEmit"] as const;

export function makePortRenderer(gl: SpikeGL, clearCol: [number, number, number]): PortRenderer {
  const compileInto = (p: GLProgram, type: GLenum, src: string, label: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(`${label}: ${gl.getShaderInfoLog(sh)}`);
    gl.attachShader(p, sh);
  };
  const link = (p: GLProgram, label: string) => {
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`${label}: ${gl.getProgramInfoLog(p)}`);
  };
  const portProg = gl.createProgram()!;
  compileInto(portProg, gl.VERTEX_SHADER, PORT_VS, "port vs");
  compileInto(portProg, gl.FRAGMENT_SHADER, PORT_FS, "port fs");
  link(portProg, "port");
  const skyProg = gl.createProgram()!;
  compileInto(skyProg, gl.VERTEX_SHADER, SKY_VS, "sky vs");
  compileInto(skyProg, gl.FRAGMENT_SHADER, SKY_FS, "sky fs");
  link(skyProg, "sky");

  const u = (p: GLProgram, n: string): GLUniformLocation | null => gl.getUniformLocation(p, n);
  const size = { w: 0, h: 0 };
  const camU: CamUniforms = {
    eye: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, 1],
    focal: 1, hw: 1, hh: 1, near: 1, far: 2,
  };
  let fog = { start: 0, end: 1, col: [0, 0, 0] as [number, number, number] };
  let gradeSat = 1;
  let gradeMax = 255;
  let hasGrade = false;

  const applyCam = () => {
    gl.useProgram(portProg);
    gl.uniform3f(u(portProg, "uEye"), ...camU.eye);
    gl.uniform3f(u(portProg, "uRight"), ...camU.right);
    gl.uniform3f(u(portProg, "uUp"), ...camU.up);
    gl.uniform3f(u(portProg, "uFwd"), ...camU.fwd);
    gl.uniform1f(u(portProg, "uFocal"), camU.focal);
    gl.uniform1f(u(portProg, "uHw"), camU.hw);
    gl.uniform1f(u(portProg, "uHh"), camU.hh);
    gl.uniform1f(u(portProg, "uNear"), camU.near);
    gl.uniform1f(u(portProg, "uFar"), camU.far);
    gl.uniform1f(u(portProg, "uFogStart"), fog.start);
    gl.uniform1f(u(portProg, "uFogEnd"), fog.end);
    gl.uniform3f(u(portProg, "uFogCol"), ...fog.col);
    gl.uniform1f(u(portProg, "uStippleFlip"), (size.h - 1) & 1);
  };
  const applyRig = (rig: RigUniforms | null) => {
    gl.useProgram(portProg);
    if (!rig) {
      gl.uniform3f(u(portProg, "uAmbient"), 1, 1, 1);
      gl.uniform3f(u(portProg, "uGround"), 0, 0, 0);
      gl.uniform3f(u(portProg, "uSunDir"), 0, 0, 1);
      gl.uniform3f(u(portProg, "uSunCol"), 0, 0, 0);
      gl.uniform1f(u(portProg, "uHasFill"), 0);
      gl.uniform1i(u(portProg, "uPtCount"), 0);
    } else {
      gl.uniform3f(u(portProg, "uAmbient"), ...rig.ambient);
      gl.uniform3f(u(portProg, "uGround"), ...rig.ground);
      gl.uniform3f(u(portProg, "uSunDir"), ...rig.sunDir);
      gl.uniform3f(u(portProg, "uSunCol"), ...rig.sunCol);
      gl.uniform1f(u(portProg, "uHasFill"), rig.hasFill);
      gl.uniform3f(u(portProg, "uFillDir"), ...rig.fillDir);
      gl.uniform3f(u(portProg, "uFillCol"), ...rig.fillCol);
      const n = Math.min(8, rig.pts.length);
      gl.uniform1i(u(portProg, "uPtCount"), n);
      for (let i = 0; i < n; i++) {
        gl.uniform3f(u(portProg, `uPtPos[${i}]`), ...rig.pts[i].pos);
        gl.uniform3f(u(portProg, `uPtCol[${i}]`), ...rig.pts[i].col);
        gl.uniform3f(u(portProg, `uPtPrm[${i}]`), ...rig.pts[i].prm);
      }
    }
  };
  // Grade LUT as uniform float arrays (512 entries/channel max): no texture
  // units, binding or completeness rules to trip over.
  const gradeArrays = {
    r: new Float32Array(512),
    g: new Float32Array(512),
    b: new Float32Array(512),
  };
  const applyGrade = (prog: GLProgram) => {
    gl.useProgram(prog);
    gl.uniform1f(u(prog, "uHasGrade"), hasGrade ? 1 : 0);
    gl.uniform1f(u(prog, "uGradeMax"), gradeMax);
    gl.uniform1f(u(prog, "uMaxCh"), gradeMax);
    gl.uniform1f(u(prog, "uGradeSat"), gradeSat);
    gl.uniform1fv(u(prog, "uGradeR"), gradeArrays.r);
    gl.uniform1fv(u(prog, "uGradeG"), gradeArrays.g);
    gl.uniform1fv(u(prog, "uGradeB"), gradeArrays.b);
  };

  interface Set { bufs: Record<string, GLBuffer | null>; count: number; rig: RigUniforms | null; stream: boolean; filled: boolean }
  const sets = new Map<string, Set>();
  const locs: Record<string, number> = {};
  for (const name of PORT_ATTRS) locs[name] = gl.getAttribLocation(portProg, name);
  const widthOf = (name: string): number => (name === "aMist" || name === "aFlags" || name === "aEmit" ? 4 : 3);
  const uploadInto = (into: Record<string, GLBuffer | null>, name: string, data: Float32Array): void => {
    let b = into[name];
    if (!b) {
      b = gl.createBuffer();
      into[name] = b;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STREAM_DRAW);
  };
  const dataOf = (group: { triCount: number } & PortAttribs, name: string): Float32Array => {
    switch (name) {
      case "aPos": return group.pos;
      case "aCtr": return group.ctr;
      case "aNrm": return group.nrm;
      case "aCol": return group.base;
      case "aPreA": return group.preA;
      case "aPreB": return group.preB;
      case "aMist": return group.mist;
      case "aFlags": return group.flags;
      default: return group.emit;
    }
  };
  const drawSet = (s: Set) => {
    gl.useProgram(portProg);
    for (const name of PORT_ATTRS) {
      gl.bindBuffer(gl.ARRAY_BUFFER, s.bufs[name]);
      gl.enableVertexAttribArray(locs[name]);
      gl.vertexAttribPointer(locs[name], widthOf(name), gl.FLOAT, false, 0, 0);
    }
    gl.drawArrays(gl.TRIANGLES, 0, s.count * 3);
  };
  const disableAttribs = () => {
    for (const name of PORT_ATTRS) gl.disableVertexAttribArray(locs[name]);
  };

  return {
    clear(alpha = 1): void {
      gl.viewport(0, 0, size.w, size.h);
      if (alpha === 0) gl.clearColor(0, 0, 0, 0);
      else gl.clearColor(clearCol[0] / 255, clearCol[1] / 255, clearCol[2] / 255, alpha);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    },
    setSize(w: number, h: number): void {
      size.w = w; size.h = h;
    },
    setCam(c: CamUniforms): void {
      Object.assign(camU, c);
      applyCam();
    },
    setRig(rig: RigUniforms | null): void {
      applyRig(rig);
    },
    setFog(start: number, end: number, col: [number, number, number]): void {
      fog = { start, end, col };
      applyCam();
    },
    setGrade(lut: Uint8Array | null, sat: number): void {
      gradeSat = sat;
      hasGrade = !!lut;
      const stride = lut && lut.length === 1536 ? 512 : 256;
      gradeMax = stride === 512 ? 511 : 255;
      if (!lut) return;
      for (let i = 0; i < stride; i++) {
        gradeArrays.r[i] = lut[i];
        gradeArrays.g[i] = lut[stride + i];
        gradeArrays.b[i] = lut[stride * 2 + i];
      }
    },
    upload(key: string, rig: RigUniforms | null, group: { triCount: number } & PortAttribs, stream: boolean): void {
      let s = sets.get(key);
      if (!s) {
        s = { bufs: {}, count: group.triCount, rig, stream, filled: false };
        sets.set(key, s);
      }
      s.rig = rig;
      if (!stream && s.filled) return;
      for (const name of PORT_ATTRS) uploadInto(s.bufs, name, dataOf(group, name));
      s.count = group.triCount;
      s.filled = true;
    },
    resetStream(): void {
      for (const [, s] of sets) {
        if (s.stream) s.count = 0;
      }
    },
    drawStatic(): void {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      for (const [, s] of sets) {
        if (s.stream || s.count === 0) continue;
        applyRig(s.rig);
        applyGrade(portProg);
        drawSet(s);
      }
    },
    drawStream(): void {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      for (const [, s] of sets) {
        if (!s.stream || s.count === 0) continue;
        applyRig(s.rig);
        applyGrade(portProg);
        drawSet(s);
      }
    },
    drawSky(sky: PortSkyUniforms): void {
      gl.useProgram(skyProg);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      // The sky shader reads no attributes: enabled arrays with no buffers
      // would make the draw an INVALID_OPERATION (silent, draws nothing).
      disableAttribs();
      gl.uniform3f(u(skyProg, "uTop"), ...sky.top);
      gl.uniform3f(u(skyProg, "uHor"), ...sky.hor);
      gl.uniform1f(u(skyProg, "uHorY"), Math.max(1, Math.round(size.h * sky.horFrac)));
      gl.uniform1f(u(skyProg, "uH"), size.h);
      gl.uniform1f(u(skyProg, "uDither"), sky.dither);
      applyGrade(skyProg);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.depthMask(true);
    },
  };
}
