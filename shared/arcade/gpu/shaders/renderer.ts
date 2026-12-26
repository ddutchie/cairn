import { buildLightVP, SUN_SHADOW_SIZE, SUN_SHADOW_SIZE_HIGH } from "./sun-shadow";
/**
 * WebGL2 forward renderer for Cairn Arcade 3D games: raw WebGL2, no three.js.
 * Replicates the engine's pinhole projection (`sx = hw + x·focal/z`,
 * `sy = hh − y·focal/z`) with w = z so interpolation stays perspective-correct;
 * depth maps 1/z over [near, far] to [−1, 1] with a LESS test.
 *
 * Two modes:
 * - parity (default, used by `gpu-port` diff oracle): exact per-tri flat math
 *   matching the CPU software rasterizer at ~0.11 luma.
 * - enhanced (used by live desktop + mobile games): per-pixel 16-point-light
 *   shading & smooth fog, Fresnel rim light, animated per-pixel water ripples,
 *   atmospheric sky (stars + sun halo), 1024×1024 sun shadow map (rotated 8-tap PCF), and
 *   WebGL2 MRT HDR bloom + separable Gaussian blur + unified vignette/grain.
 */

import type {
  GLBuffer,
  GLenum,
  GLFramebuffer,
  GLProgram,
  GLQuery,
  GLRenderbuffer,
  GLTexture,
  GLTimerQueryExt,
  GLUniformLocation,
  GLVertexArray,
  SpikeGL,
} from "../gl-types";
import type {
  CamUniforms,
  PortAttribs,
  PortBillboard,
  PortMistUniforms,
  PortPostUniforms,
  PortRenderer,
  PortSkyUniforms,
  PortSpotUniforms,
  RigUniforms,
} from "./types";
import type { PortTerrainBounds } from "../../pixel/raster3d";
import { ACOUSTIC_GRID, type AcousticProbe } from "../../pixel/acoustics";
import { ACOUSTICS_FS } from "./acoustics";
import { FULLSCREEN_VS } from "./fullscreen";
import { SHRINK_FS } from "./shrink";
import { ENH_MESH_VS, ENH_PORT_FS, ENH_PORT_VS } from "./enh-port";
import { PORT_FS, PORT_VS } from "./parity";
import { ENH_SKY_FS, SKY_FS } from "./sky";
import { MAX_PT_SHADOWS, PT_SHADOW_FACES, PT_SHADOW_HEIGHT, PT_SHADOW_TILE, PT_SHADOW_WIDTH, ptShadowCasters } from "./pt-shadow";
import { PT_SHADOW_FS, PT_SHADOW_MESH_VS, PT_SHADOW_VS, SHADOW_FS, SHADOW_MESH_VS, SHADOW_VS } from "./shadow";
import { BLUR_FS } from "./blur";
import { DEPTH_REDUCE_FS } from "./depth-pyramid";
import { DOF_FINAL_FS, DOF_FS } from "./dof";
import { AOGI_BLUR_FS, AOGI_FS } from "./aogi";
import {
  RAD_EXTENT_X,
  RAD_EXTENT_Y,
  RAD_EXTENT_Z,
  RAD_VOL_D,
  RAD_VOL_H,
  RAD_VOL_INJECT_FS,
  RAD_VOL_W,
  RAD_VOXEL_XY,
  RAD_VOXEL_Z,
  radVolOrigin,
} from "./radiance-vol";
import { VOL_BLUR_FS, VOL_FS, volSteps } from "./vol";
import { BLUE_NOISE_RG_B64, BLUE_NOISE_SIZE } from "./blue-noise";
import { COMP_FS } from "./comp";
import { BILLBOARD_FS, BILLBOARD_VS } from "./billboard";
import { grassTemplate, GRASS_FS, GRASS_VS } from "./grass";
import { MOTION_CLEAR } from "./motion";
import { TAA_FINISH_FS, TAA_FS, TAAU_FS, taaJitter, taaPhases } from "./taa";

const SCORCH_UNIFORMS = Array.from({ length: 12 }, (_, i) => `uScorches[${i}]`);

/** readPixels flipped to top-left RGBA (CPU buf32 layout) for compare.ts. */
export function readSoupPixels(gl: SpikeGL, w: number, h: number): Uint8Array {
  const raw = new Uint8Array(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) out.set(raw.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
  return out;
}

/** Capability used only by browser WebGL2. The native parity harness can omit it. */
interface AcousticReadbackGL {
  readonly PIXEL_PACK_BUFFER: GLenum;
  readonly STREAM_READ: GLenum;
  readonly SYNC_GPU_COMMANDS_COMPLETE: GLenum;
  readonly TIMEOUT_EXPIRED: GLenum;
  readonly WAIT_FAILED: GLenum;
  bufferData(target: GLenum, bytes: number, usage: GLenum): void;
  readPixels(x: number, y: number, w: number, h: number, format: GLenum, type: GLenum, offset: number): void;
  getBufferSubData(target: GLenum, offset: number, output: Uint8Array): void;
  fenceSync(condition: GLenum, flags: number): object | null;
  clientWaitSync(sync: object, flags: number, timeout: number): GLenum;
  deleteSync(sync: object): void;
  flush(): void;
}

const PORT_ATTRS = ["aPos", "aCtr", "aNrm", "aCol", "aPreA", "aPreB", "aMist", "aFlags", "aEmit", "aVel"] as const;
const U_PT_SHADOW_IDX = Array.from({ length: MAX_PT_SHADOWS }, (_, i) => `uPtShadowIdx[${i}]`);
const U_PT_SHADOW_POS = Array.from({ length: MAX_PT_SHADOWS }, (_, i) => `uPtShadowPos[${i}]`);
const U_PT_SHADOW_PRM = Array.from({ length: MAX_PT_SHADOWS }, (_, i) => `uPtShadowPrm[${i}]`);
// Precomputed indexed uniform names (zero per-frame template string allocations).
const U_PT_POS = Array.from({ length: 16 }, (_, i) => `uPtPos[${i}]`);
const U_PT_COL = Array.from({ length: 16 }, (_, i) => `uPtCol[${i}]`);
const U_PT_PRM = Array.from({ length: 16 }, (_, i) => `uPtPrm[${i}]`);
/** Wake slots the fog, grass and Wakes view read (`uWakePos[16]`); clearings past it are dropped. */
const MAX_WAKES = 16;
const U_WAKE_POS = Array.from({ length: MAX_WAKES }, (_, i) => `uWakePos[${i}]`);
const U_HEAT = Array.from({ length: 4 }, (_, i) => `uHeat[${i}]`);
const U_WAKE_VEL = Array.from({ length: MAX_WAKES }, (_, i) => `uWakeVel[${i}]`);
const CLEAR_ZERO = new Float32Array([0, 0, 0, 0]);
const CLEAR_MOTION = new Float32Array(MOTION_CLEAR);

export function makePortRenderer(
  gl: SpikeGL,
  clearCol: [number, number, number],
  opts?: { enhanced?: boolean; hdrOutput?: boolean },
): PortRenderer {
  const wantEnhanced = Boolean(opts?.enhanced);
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
  compileInto(portProg, gl.VERTEX_SHADER, wantEnhanced ? ENH_PORT_VS : PORT_VS, "port vs");
  compileInto(portProg, gl.FRAGMENT_SHADER, wantEnhanced ? ENH_PORT_FS : PORT_FS, "port fs");
  link(portProg, "port");

  const skyProg = gl.createProgram()!;
  compileInto(skyProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "sky vs");
  compileInto(skyProg, gl.FRAGMENT_SHADER, wantEnhanced ? ENH_SKY_FS : SKY_FS, "sky fs");
  link(skyProg, "sky");

  let shadowProg: GLProgram | null = null;
  let ptShadowProg: GLProgram | null = null;
  let meshProg: GLProgram | null = null;
  let meshShadowProg: GLProgram | null = null;
  let meshPtShadowProg: GLProgram | null = null;
  let meshLocs = { aPos: -1, aNrm: -1, aCol: -1, aMeshMeta: -1, iRow0: -1, iRow1: -1, iRow2: -1, iStyle: -1, iSway: -1, iMat: -1, iVel: -1 };
  let meshShadowLocs = { aPos: -1, aMeshMeta: -1, iRow0: -1, iRow1: -1, iRow2: -1, iSway: -1 };
  let meshPtShadowLocs = { aPos: -1, aMeshMeta: -1, iRow0: -1, iRow1: -1, iRow2: -1, iSway: -1 };
  const residentMeshes = new Map<number, { buf: GLBuffer; triCount: number }>();
  let meshInstBuf: GLBuffer | null = null;
  let meshInstCap = 0;
  let meshInstStaging = new Float32Array(0);
  const residentRanges: Array<{ buf: GLBuffer; triCount: number; count: number; byteOffset: number }> = [];
  let residentRig: RigUniforms | null = null;
  let blurProg: GLProgram | null = null;
  let depthReduceProg: GLProgram | null = null;
  let dofProg: GLProgram | null = null;
  let dofFinalProg: GLProgram | null = null;
  let taaProg: GLProgram | null = null;
  let taaFinishProg: GLProgram | null = null;
  /** TAA for a scene drawn smaller than the history (temporal upscaling). */
  let taauProg: GLProgram | null = null;
  /** TAAU sample falloff (tuning; `setTaauSampleK` in the harness). */
  let taauSampleK = 2.0;
  /** Sharpening after upscaling, 0..1 (tuning; `setTaauSharpen` in the harness). */
  let taauSharpen = 0.25;
  /** `shrink`: built on first use, with the copy of the frame it reads. */
  let shrinkProg: GLProgram | null = null;
  let shrinkTex: GLTexture | null = null;
  let shrinkW = 0, shrinkH = 0;
  let aoGiProg: GLProgram | null = null;
  let aoGiBlurProg: GLProgram | null = null;
  let radVolProg: GLProgram | null = null;
  let volProg: GLProgram | null = null;
  let volBlurProg: GLProgram | null = null;
  let grassProg: GLProgram | null = null;
  let compProg: GLProgram | null = null;
  let bbProg: GLProgram | null = null;
  let shadowPosLoc = -1;
  let ptShadowPosLoc = -1;
  let bbLocs = { aPos: -1, aUv: -1, aCol: -1, aGlow: -1 };
  let bbBufs: { pos: GLBuffer | null; uv: GLBuffer | null; col: GLBuffer | null; glow: GLBuffer | null } = {
    pos: null, uv: null, col: null, glow: null,
  };
  let grassLocs = { aLocal: -1, aTip: -1, aInstPos: -1, aInstPrm: -1 };
  let grassTemplateBuf: GLBuffer | null = null;
  let grassTipBuf: GLBuffer | null = null;
  let grassInstBuf: GLBuffer | null = null;
  let grassUploadedVersion = -1;
  let grassUploadedCount = 0;
  const GRASS_VERTS = 12;
  let bbCap = 0;
  let bbPosArr = new Float32Array(0);
  let bbUvArr = new Float32Array(0);
  let bbColArr = new Float32Array(0);
  let bbGlowArr = new Float32Array(0);
  if (wantEnhanced) {
    shadowProg = gl.createProgram()!;
    compileInto(shadowProg, gl.VERTEX_SHADER, SHADOW_VS, "shadow vs");
    compileInto(shadowProg, gl.FRAGMENT_SHADER, SHADOW_FS, "shadow fs");
    link(shadowProg, "shadow");
    shadowPosLoc = gl.getAttribLocation(shadowProg, "aPos");

    ptShadowProg = gl.createProgram()!;
    compileInto(ptShadowProg, gl.VERTEX_SHADER, PT_SHADOW_VS, "pt shadow vs");
    compileInto(ptShadowProg, gl.FRAGMENT_SHADER, PT_SHADOW_FS, "pt shadow fs");
    link(ptShadowProg, "pt shadow");
    ptShadowPosLoc = gl.getAttribLocation(ptShadowProg, "aPos");

    if (gl.drawArraysInstanced && gl.vertexAttribDivisor) {
      meshProg = gl.createProgram()!;
      compileInto(meshProg, gl.VERTEX_SHADER, ENH_MESH_VS, "mesh vs");
      compileInto(meshProg, gl.FRAGMENT_SHADER, ENH_PORT_FS, "mesh fs");
      link(meshProg, "mesh");
      meshLocs = {
        aPos: gl.getAttribLocation(meshProg, "aPos"),
        aNrm: gl.getAttribLocation(meshProg, "aNrm"),
        aCol: gl.getAttribLocation(meshProg, "aCol"),
        aMeshMeta: gl.getAttribLocation(meshProg, "aMeshMeta"),
        iRow0: gl.getAttribLocation(meshProg, "iRow0"),
        iRow1: gl.getAttribLocation(meshProg, "iRow1"),
        iRow2: gl.getAttribLocation(meshProg, "iRow2"),
        iStyle: gl.getAttribLocation(meshProg, "iStyle"),
        iSway: gl.getAttribLocation(meshProg, "iSway"),
        iMat: gl.getAttribLocation(meshProg, "iMat"),
        iVel: gl.getAttribLocation(meshProg, "iVel"),
      };
      meshShadowProg = gl.createProgram()!;
      compileInto(meshShadowProg, gl.VERTEX_SHADER, SHADOW_MESH_VS, "mesh shadow vs");
      compileInto(meshShadowProg, gl.FRAGMENT_SHADER, SHADOW_FS, "mesh shadow fs");
      link(meshShadowProg, "mesh shadow");
      meshShadowLocs = {
        aPos: gl.getAttribLocation(meshShadowProg, "aPos"),
        aMeshMeta: gl.getAttribLocation(meshShadowProg, "aMeshMeta"),
        iRow0: gl.getAttribLocation(meshShadowProg, "iRow0"),
        iRow1: gl.getAttribLocation(meshShadowProg, "iRow1"),
        iRow2: gl.getAttribLocation(meshShadowProg, "iRow2"),
        iSway: gl.getAttribLocation(meshShadowProg, "iSway"),
      };
      meshPtShadowProg = gl.createProgram()!;
      compileInto(meshPtShadowProg, gl.VERTEX_SHADER, PT_SHADOW_MESH_VS, "mesh pt shadow vs");
      compileInto(meshPtShadowProg, gl.FRAGMENT_SHADER, PT_SHADOW_FS, "mesh pt shadow fs");
      link(meshPtShadowProg, "mesh pt shadow");
      meshPtShadowLocs = {
        aPos: gl.getAttribLocation(meshPtShadowProg, "aPos"),
        aMeshMeta: gl.getAttribLocation(meshPtShadowProg, "aMeshMeta"),
        iRow0: gl.getAttribLocation(meshPtShadowProg, "iRow0"),
        iRow1: gl.getAttribLocation(meshPtShadowProg, "iRow1"),
        iRow2: gl.getAttribLocation(meshPtShadowProg, "iRow2"),
        iSway: gl.getAttribLocation(meshPtShadowProg, "iSway"),
      };
      meshInstBuf = gl.createBuffer();
    }

    depthReduceProg = gl.createProgram()!;
    compileInto(depthReduceProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "depth reduce vs");
    compileInto(depthReduceProg, gl.FRAGMENT_SHADER, DEPTH_REDUCE_FS, "depth reduce fs");
    link(depthReduceProg, "depth reduce");

    blurProg = gl.createProgram()!;
    compileInto(blurProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "blur vs");
    compileInto(blurProg, gl.FRAGMENT_SHADER, BLUR_FS, "blur fs");
    link(blurProg, "blur");

    dofProg = gl.createProgram()!;
    compileInto(dofProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "dof vs");
    compileInto(dofProg, gl.FRAGMENT_SHADER, DOF_FS, "dof fs");
    link(dofProg, "dof");

    dofFinalProg = gl.createProgram()!;
    compileInto(dofFinalProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "dof final vs");
    compileInto(dofFinalProg, gl.FRAGMENT_SHADER, DOF_FINAL_FS, "dof final fs");
    link(dofFinalProg, "dof final");

    taaProg = gl.createProgram()!;
    compileInto(taaProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "taa vs");
    compileInto(taaProg, gl.FRAGMENT_SHADER, TAA_FS, "taa fs");
    link(taaProg, "taa");

    taauProg = gl.createProgram()!;
    compileInto(taauProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "taau vs");
    compileInto(taauProg, gl.FRAGMENT_SHADER, TAAU_FS, "taau fs");
    link(taauProg, "taau");

    taaFinishProg = gl.createProgram()!;
    compileInto(taaFinishProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "taa finish vs");
    compileInto(taaFinishProg, gl.FRAGMENT_SHADER, TAA_FINISH_FS, "taa finish fs");
    link(taaFinishProg, "taa finish");

    aoGiProg = gl.createProgram()!;
    compileInto(aoGiProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "aogi vs");
    compileInto(aoGiProg, gl.FRAGMENT_SHADER, AOGI_FS, "aogi fs");
    link(aoGiProg, "aogi");

    aoGiBlurProg = gl.createProgram()!;
    compileInto(aoGiBlurProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "aogi blur vs");
    compileInto(aoGiBlurProg, gl.FRAGMENT_SHADER, AOGI_BLUR_FS, "aogi blur fs");
    link(aoGiBlurProg, "aogi blur");

    if (gl.TEXTURE_3D && gl.texImage3D && gl.framebufferTextureLayer) {
      radVolProg = gl.createProgram()!;
      compileInto(radVolProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "rad vol vs");
      compileInto(radVolProg, gl.FRAGMENT_SHADER, RAD_VOL_INJECT_FS, "rad vol fs");
      link(radVolProg, "rad vol");
    }

    volProg = gl.createProgram()!;
    compileInto(volProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "vol vs");
    compileInto(volProg, gl.FRAGMENT_SHADER, VOL_FS, "vol fs");
    link(volProg, "vol");

    volBlurProg = gl.createProgram()!;
    compileInto(volBlurProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "vol blur vs");
    compileInto(volBlurProg, gl.FRAGMENT_SHADER, VOL_BLUR_FS, "vol blur fs");
    link(volBlurProg, "vol blur");

    compProg = gl.createProgram()!;
    compileInto(compProg, gl.VERTEX_SHADER, FULLSCREEN_VS, "comp vs");
    compileInto(compProg, gl.FRAGMENT_SHADER, COMP_FS, "comp fs");
    link(compProg, "comp");

    bbProg = gl.createProgram()!;
    compileInto(bbProg, gl.VERTEX_SHADER, BILLBOARD_VS, "billboard vs");
    compileInto(bbProg, gl.FRAGMENT_SHADER, BILLBOARD_FS, "billboard fs");
    link(bbProg, "billboard");
    bbLocs = {
      aPos: gl.getAttribLocation(bbProg, "aPos"),
      aUv: gl.getAttribLocation(bbProg, "aUv"),
      aCol: gl.getAttribLocation(bbProg, "aCol"),
      aGlow: gl.getAttribLocation(bbProg, "aGlow"),
    };
    bbBufs = { pos: gl.createBuffer(), uv: gl.createBuffer(), col: gl.createBuffer(), glow: gl.createBuffer() };

    grassProg = gl.createProgram()!;
    compileInto(grassProg, gl.VERTEX_SHADER, GRASS_VS, "grass vs");
    compileInto(grassProg, gl.FRAGMENT_SHADER, GRASS_FS, "grass fs");
    link(grassProg, "grass");
    grassLocs = {
      aLocal: gl.getAttribLocation(grassProg, "aLocal"),
      aTip: gl.getAttribLocation(grassProg, "aTip"),
      aInstPos: gl.getAttribLocation(grassProg, "aInstPos"),
      aInstPrm: gl.getAttribLocation(grassProg, "aInstPrm"),
    };
    // Static 4-blade crossed grass tuft template (12 verts, uploaded once).
    const template = grassTemplate();
    const gPos = new Float32Array(GRASS_VERTS * 3);
    const gTip = new Float32Array(GRASS_VERTS);
    for (let i = 0; i < GRASS_VERTS; i++) {
      gPos.set(template.subarray(i * 4, i * 4 + 3), i * 3);
      gTip[i] = template[i * 4 + 3];
    }
    grassTemplateBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, grassTemplateBuf);
    gl.bufferData(gl.ARRAY_BUFFER, gPos, gl.STATIC_DRAW);
    grassTipBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, grassTipBuf);
    gl.bufferData(gl.ARRAY_BUFFER, gTip, gl.STATIC_DRAW);
    grassInstBuf = gl.createBuffer();
  }

  // Cached uniform location lookups (eliminates 150+ JS->GL string lookups per frame).
  const uCache = new Map<GLProgram, Map<string, GLUniformLocation | null>>();
  const u = (p: GLProgram, n: string): GLUniformLocation | null => {
    let m = uCache.get(p);
    if (!m) {
      m = new Map();
      uCache.set(p, m);
    }
    let loc = m.get(n);
    if (loc === undefined) {
      loc = gl.getUniformLocation(p, n);
      m.set(n, loc);
    }
    return loc;
  };
  const size = { w: 0, h: 0 };
  /**
   * The drawing buffer's size, which TAA's history and the finish passes use.
   * Larger than `size` when temporally upscaling; 0 means the same as `size`.
   */
  const outSize = { w: 0, h: 0 };
  const outW = (): number => outSize.w || size.w;
  const outH = (): number => outSize.h || size.h;
  const camU: CamUniforms = {
    eye: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, 1],
    focal: 1, hw: 1, hh: 1, near: 1, far: 2,
  };
  const prevCamU: CamUniforms = {
    eye: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], fwd: [0, 0, 1],
    focal: 1, hw: 1, hh: 1, near: 1, far: 2,
  };
  const clearColBuf = new Float32Array([clearCol[0] / 255, clearCol[1] / 255, clearCol[2] / 255, 1]);
  let frameIdx = 0;
  let aoHistIdx = 0;
  let volHistIdx = 0;
  let hasAoHist = false;
  /**
   * Whether the AO/GI history holds the full indirect light (sky light, AO and
   * bounce) the GI-lit scene reads as its ambient, or bounce alone for the
   * composite to add. The scene goes GI-lit only once it holds the former.
   */
  let aoHistIndirect = false;
  let aoHistNoAo = false;
  /** Whether the AO/GI history holds bent normals (debug view 13), not light. */
  let aoHistBent = false;
  let hasVolHist = false;
  let fog = { start: 0, end: 1, col: [0, 0, 0] as [number, number, number] };
  let mistU: PortMistUniforms | null = null;
  let spotU: PortSpotUniforms | null = null;
  let lastRig: RigUniforms | null = null;
  let gradeSat = 1;
  let gradeMax = 255;
  let hasGrade = false;
  let timeSec = 0;
  let lastSunDir: [number, number, number] = [0, 0, 1];
  let lastSunCol: [number, number, number] = [0, 0, 0];
  let lastAmbient: [number, number, number] = [0.25, 0.28, 0.35];
  let lastVolPts: RigUniforms["pts"] = [];
  let hasShadow = false;
  let curSunShadowSize = 0;
  /** False when the depth-only FBO failed its completeness check: sample as unshadowed. */
  let shadowFboOk = true;
  let lastQuality = 2;
  let hasPtShadow = false;
  let shadowFrame = 0;
  let sunShadowValid = false;
  let ptShadowValid = false;
  /** Point lights shadowed this frame, in atlas row order. */
  const ptSlots: Array<{ light: number; pos: [number, number, number]; range: number; strength: number }> = [];
  let maxPtShadows = MAX_PT_SHADOWS;
  let casterBuf: GLBuffer | null = null;
  let casterCap = 0;
  let casterTris = 0;
  const lightVP = new Float32Array(16);

  // Enhanced FBO targets (allocated lazily on setSize).
  let enhancedActive = false;
  /** Bloom chain size (half the base size, whatever the Crisp) and depth-of-field size (half the target). */
  let fboW = 0, fboH = 0, blurW = 0, blurH = 0, dofW = 0, dofH = 0, targetsK = 0;
  /**
   * The supersample factor the frame is drawn at (Crisp: 1, 2 or 4). The fog is
   * soft light with no edges of its own, so it renders at half the base size
   * whatever the Crisp. AO and GI render at half the Crisp size (the base size
   * at 2x): below that the contact shading around grass and trunks blurs, but at
   * half the final image matches full size for about a fifth less GPU time. The
   * composite upsamples both against the full-size depth and normals.
   */
  let detailK = 1, aoW = 0, aoH = 0, volW = 0, volH = 0;
  // Aspect-agnostic pixel budget for half-res AO/GI (~1× game grid, matching Metal's postW/postH cap)
  // so Super 1.5× / 2× only supersamples geometry & TAA rather than quadrupling AO/GI rays.
  const AO_MAX_PIXELS = 256_000;
  const aoScale = (w: number, h: number): number =>
    detailK <= 1 ? 1 : Math.max(2, Math.sqrt((w * h) / AO_MAX_PIXELS));
  let sceneFbo: GLFramebuffer | null = null;
  let sceneTex: GLTexture | null = null;
  /** 64×64 blue noise (RG used) for the marches' per-pixel offsets; bound on unit 7 for the whole frame. */
  let blueNoiseTex: GLTexture | null = null;
  const BLUE_NOISE_UNIT = 7;
  /** Dedicated unit for the 24-bit shadow-map sampler2DShadow (kept off unit 0). */
  const SHADOW_UNIT = 8;
  /** Last frame's GI buffer for the scene programs' GI-lit ambient. */
  const GI_LIGHT_UNIT = 9;
  /** Dedicated unit for the 3D radiance volume (never bound with TEXTURE_2D; 0..13 are used). */
  const RAD_VOL_UNIT = 14;
  let radVolFbo: GLFramebuffer | null = null;
  const radVolTex: [GLTexture | null, GLTexture | null] = [null, null];
  let radVolIdx = 0;
  let hasRadVol = false;
  const radOrigin: [number, number, number] = [0, 0, 0];
  const prevRadOrigin: [number, number, number] = [0, 0, 0];

  const ensureRadVol = (): boolean => {
    if (!radVolProg || !gl.TEXTURE_3D || !gl.texImage3D || !gl.framebufferTextureLayer) return false;
    if (radVolFbo && radVolTex[0] && radVolTex[1]) return true;
    const t3 = gl.TEXTURE_3D;
    const hf = canHalfFloat() && gl.RGBA16F && gl.HALF_FLOAT;
    radVolFbo = gl.createFramebuffer();
    for (let i = 0; i < 2; i++) {
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + RAD_VOL_UNIT);
      gl.bindTexture(t3, tex);
      gl.texParameteri(t3, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(t3, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(t3, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(t3, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (gl.TEXTURE_WRAP_R !== undefined) gl.texParameteri(t3, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
      gl.texImage3D(
        t3, 0, hf ? gl.RGBA16F! : gl.RGBA,
        RAD_VOL_W, RAD_VOL_H, RAD_VOL_D, 0,
        gl.RGBA, hf ? gl.HALF_FLOAT! : gl.UNSIGNED_BYTE, null,
      );
      radVolTex[i] = tex;
    }
    gl.activeTexture(gl.TEXTURE0);
    return !!(radVolFbo && radVolTex[0] && radVolTex[1]);
  };

  const bindRadVol = (prog: GLProgram, active: boolean): void => {
    gl.uniform1i(u(prog, "uRadVol"), RAD_VOL_UNIT);
    gl.uniform1f(u(prog, "uRadOn"), active && hasRadVol ? 1 : 0);
    if (active && hasRadVol && gl.TEXTURE_3D && radVolTex[radVolIdx]) {
      gl.activeTexture(gl.TEXTURE0 + RAD_VOL_UNIT);
      gl.bindTexture(gl.TEXTURE_3D, radVolTex[radVolIdx]);
      gl.uniform3f(u(prog, "uRadOrigin"), radOrigin[0], radOrigin[1], radOrigin[2]);
      gl.uniform3f(u(prog, "uRadInvExtent"), 1 / RAD_EXTENT_X, 1 / RAD_EXTENT_Y, 1 / RAD_EXTENT_Z);
      gl.activeTexture(gl.TEXTURE0);
    }
  };
  /** The motion target, for the composite's Motion view. */
  const MOTION_UNIT = 10;
  const PREV_DEPTH_UNIT = 11;
  // Unit 8 is the first free slot during composite; 12 and 13 are also free.
  const DEPTH_BOUNDS_UNITS = [8, 12, 13] as const;
  const depthBounds: { fbo: GLFramebuffer | null; tex: GLTexture; w: number; h: number }[] = [];
  /**
   * GI-lit mode (High): the scene programs take matte surfaces' ambient from
   * last frame's GI buffer instead of the flat ground-to-sky hemisphere.
   * Decided from the last present's tier so a frame's scene draws, GI pass and
   * composite all agree. Muting GI in the pass audit falls back to the
   * hemisphere, so the audit's GI row measures what GI lighting adds.
   */
  let giLitReady = false;
  const giLit = (): boolean => giLitReady && hasPrevDepth && (auditMute & 2) === 0;
  /** Bind last frame's GI and the camera that rendered it (the scene shader reprojects into it). */
  const applyGiLight = (prog: GLProgram): void => {
    const tex = aoGiHistTex[aoHistIdx];
    if (!tex) return;
    gl.activeTexture(gl.TEXTURE0 + GI_LIGHT_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.activeTexture(gl.TEXTURE0 + PREV_DEPTH_UNIT);
    gl.bindTexture(gl.TEXTURE_2D, prevSceneDepthTex);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u(prog, "uGiPrevDepth"), PREV_DEPTH_UNIT);
    gl.uniform2f(u(prog, "uGiPrevClip"), prevCamU.near, prevCamU.far);
    gl.uniform2f(u(prog, "uGiPrevJitter"), prevTaaJit[0] * 0.5, prevTaaJit[1] * 0.5);
    gl.uniform1i(u(prog, "uGiLight"), GI_LIGHT_UNIT);
    gl.uniform1f(u(prog, "uGiEnc"), faintEnc());
    gl.uniform3f(u(prog, "uGiEye"), prevCamU.eye[0], prevCamU.eye[1], prevCamU.eye[2]);
    gl.uniform3f(u(prog, "uGiRight"), prevCamU.right[0], prevCamU.right[1], prevCamU.right[2]);
    gl.uniform3f(u(prog, "uGiUp"), prevCamU.up[0], prevCamU.up[1], prevCamU.up[2]);
    gl.uniform3f(u(prog, "uGiFwd"), prevCamU.fwd[0], prevCamU.fwd[1], prevCamU.fwd[2]);
    gl.uniform3f(u(prog, "uGiLens"), prevCamU.focal, prevCamU.hw, prevCamU.hh);
  };
  /** Share of last frame's GI that bounces again (0 = one bounce). Loop gain stays well under 1. */
  const GI_BOUNCE = 0.6;
  const bindBlueNoise = (): void => {
    gl.activeTexture(gl.TEXTURE0 + BLUE_NOISE_UNIT);
    if (blueNoiseTex) {
      gl.bindTexture(gl.TEXTURE_2D, blueNoiseTex);
    } else {
      const n = BLUE_NOISE_SIZE;
      const rg = Uint8Array.from(atob(BLUE_NOISE_RG_B64), (c) => c.charCodeAt(0));
      const rgba = new Uint8Array(n * n * 4);
      for (let i = 0; i < n * n; i++) {
        rgba[i * 4] = rg[i * 2];
        rgba[i * 4 + 1] = rg[i * 2 + 1];
        rgba[i * 4 + 3] = 255;
      }
      blueNoiseTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, blueNoiseTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    }
    gl.activeTexture(gl.TEXTURE0);
  };
  let glowTex: GLTexture | null = null;
  // G-Buffer world normal (RGB = N*0.5+0.5) + material reflectivity tag (A).
  let gNormalTex: GLTexture | null = null;
  // Per-pixel motion to last frame (shaders/motion.ts): camera plus each mover's own.
  let motionTex: GLTexture | null = null;
  // Scene depth as a sampleable texture (DEPTH_COMPONENT24) instead of a
  // renderbuffer: GTAO, SSGI and SSR need full-precision depth.
  let sceneDepthTex: GLTexture | null = null;
  // Two depth textures, swapped each frame, so the GI resolve can read last
  // frame's depth for disocclusion without a copy.
  const sceneDepthTexs: [GLTexture | null, GLTexture | null] = [null, null];
  let prevSceneDepthTex: GLTexture | null = null;
  let depthIdx = 0;
  /** Whether prevSceneDepthTex holds a frame the full GPU path finished. */
  let hasPrevDepth = false;
  let depthFrameDone = false;
  let blurAFbo: GLFramebuffer | null = null;
  let blurATex: GLTexture | null = null;
  let blurBFbo: GLFramebuffer | null = null;
  let blurBTex: GLTexture | null = null;
  // Wide bloom: the bloom blurred again at quarter resolution, for a soft halo round bright lights.
  let wideW = 0, wideH = 0;
  let wideAFbo: GLFramebuffer | null = null;
  let wideATex: GLTexture | null = null;
  let wideBFbo: GLFramebuffer | null = null;
  let wideBTex: GLTexture | null = null;
  // Depth of field: the lit frame (full res), then the H and V blur (half res).
  let litFbo: GLFramebuffer | null = null;
  let litTex: GLTexture | null = null;
  let dofAFbo: GLFramebuffer | null = null;
  let dofATex: GLTexture | null = null;
  let dofBFbo: GLFramebuffer | null = null;
  let dofBTex: GLTexture | null = null;
  let aoGiFbo: GLFramebuffer | null = null;
  let aoGiTex: GLTexture | null = null;
  let aoGiBlurFbo: GLFramebuffer | null = null;
  let aoGiBlurTex: GLTexture | null = null;
  // Double-buffered temporal history FBOs for GTAO/SSGI and 3D Volumetric Fog.
  const aoGiHistFbo: [GLFramebuffer | null, GLFramebuffer | null] = [null, null];
  const aoGiHistTex: [GLTexture | null, GLTexture | null] = [null, null];
  let volFbo: GLFramebuffer | null = null;
  let volTex: GLTexture | null = null;
  let volBlurFbo: GLFramebuffer | null = null;
  let volBlurTex: GLTexture | null = null;
  const volHistFbo: [GLFramebuffer | null, GLFramebuffer | null] = [null, null];
  const volHistTex: [GLTexture | null, GLTexture | null] = [null, null];
  // Temporal AA (shaders/taa.ts): the resolved frames, double-buffered.
  const taaHistFbo: [GLFramebuffer | null, GLFramebuffer | null] = [null, null];
  const taaHistTex: [GLTexture | null, GLTexture | null] = [null, null];
  let taaHistIdx = 0;
  let hasTaaHist = false;
  /** Frames since TAA turned on: picks the jitter in the sequence. */
  let taaPhase = 0;
  /** This frame's scene offset, in NDC; set by the last present (0 when TAA is off). */
  const taaJit: [number, number] = [0, 0];
  const prevTaaJit: [number, number] = [0, 0];

  // Real draw-call counter and async hardware GPU timer (EXT_disjoint_timer_query_webgl2).
  let frameDrawCalls = 0;
  const drawTriArrays = (first: number, count: number): void => {
    frameDrawCalls++;
    gl.drawArrays(gl.TRIANGLES, first, count);
  };
  const timerExt = (
    wantEnhanced &&
    gl.getExtension &&
    gl.createQuery &&
    gl.beginQuery &&
    gl.endQuery &&
    gl.getQueryParameter &&
    gl.getParameter &&
    gl.QUERY_RESULT !== undefined &&
    gl.QUERY_RESULT_AVAILABLE !== undefined
      ? (gl.getExtension("EXT_disjoint_timer_query_webgl2") as GLTimerQueryExt | null)
      : null
  );
  // Normally one query times the whole frame. With the pass audit on, the frame
  // is cut into labelled segments instead (timer queries cannot nest), each
  // averaged on its own, and the frame time is their sum.
  /** `gen` is the audit session a query belongs to: results from an earlier one are dropped. */
  type TimedQuery = { q: GLQuery; label: string; gen: number };
  let auditGen = 0;
  const pendingQueries: TimedQuery[] = [];
  let activeQuery: TimedQuery | null = null;
  let lastGpuMs: number | null = null;
  /** This frame's sky (colours 0..255, cloud cover), for reflections that leave the screen; null when no sky was drawn. */
  let frameSky: { top: [number, number, number]; hor: [number, number, number]; clouds: number } | null = null;
  let auditOn = false;
  /** Pass audit mute bits: 1 AO, 2 GI, 4 SSR, 8 bloom, 16 fog, 32 depth of field, 64 water foam. */
  let auditMute = 0;
  let auditFrame = false;
  let gpuFrame = 0;
  const passMsAvg = new Map<string, number>();
  const passSeen = new Map<string, number>();

  const pollGpuQueries = (): void => {
    if (!timerExt || !gl.getQueryParameter || !gl.getParameter || !gl.deleteQuery) return;
    const disjoint = Boolean(gl.getParameter(timerExt.GPU_DISJOINT_EXT));
    while (pendingQueries.length > 0) {
      const { q, label, gen } = pendingQueries[0];
      const avail = Boolean(gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE!));
      if (!avail) break;
      pendingQueries.shift();
      if (!disjoint && (label === "frame" || gen === auditGen)) {
        const ns = Number(gl.getQueryParameter(q, gl.QUERY_RESULT!));
        if (Number.isFinite(ns) && ns >= 0) {
          const ms = ns / 1e6;
          if (label === "frame") lastGpuMs = lastGpuMs === null ? ms : lastGpuMs + (ms - lastGpuMs) * 0.15;
          else {
            const prev = passMsAvg.get(label);
            passMsAvg.set(label, prev === undefined ? ms : prev + (ms - prev) * 0.15);
            passSeen.set(label, gpuFrame);
          }
        }
      }
      gl.deleteQuery(q);
    }
  };
  /** Close the running query and, when allowed, open the next one under `label`. */
  const startSegment = (label: string): void => {
    if (!timerExt || !gl.createQuery || !gl.beginQuery || !gl.endQuery) return;
    if (activeQuery) {
      gl.endQuery(timerExt.TIME_ELAPSED_EXT);
      pendingQueries.push(activeQuery);
      activeQuery = null;
    }
    const q = gl.createQuery();
    if (!q) return;
    gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q);
    activeQuery = { q, label, gen: auditGen };
  };
  /** A pass boundary: starts a new timed segment while auditing, otherwise nothing. */
  const markPass = (label: string): void => {
    if (auditFrame) startSegment(label);
  };
  const beginGpuTimer = (): void => {
    if (!timerExt || !gl.createQuery || !gl.beginQuery) return;
    pollGpuQueries();
    gpuFrame++;
    if (activeQuery) return;
    auditFrame = auditOn && pendingQueries.length < 48;
    if (auditFrame) startSegment("scene");
    else if (!auditOn && pendingQueries.length < 4) startSegment("frame");
  };
  const endGpuTimer = (): void => {
    auditFrame = false;
    if (!timerExt || !gl.endQuery || !activeQuery) return;
    gl.endQuery(timerExt.TIME_ELAPSED_EXT);
    pendingQueries.push(activeQuery);
    activeQuery = null;
  };
  /** Averaged GPU ms per pass seen in the last few frames, while auditing. */
  const auditTimes = (): Record<string, number> | null => {
    if (!auditOn || !timerExt) return null;
    const out: Record<string, number> = {};
    for (const [label, ms] of passMsAvg) if ((passSeen.get(label) ?? -1e9) >= gpuFrame - 20) out[label] = ms;
    return out;
  };
  let shadowFbo: GLFramebuffer | null = null;
  let shadowTex: GLTexture | null = null;
  let ptShadowFbo: GLFramebuffer | null = null;
  let ptShadowTex: GLTexture | null = null;
  let ptShadowDepth: GLRenderbuffer | null = null;
  const SCENE_BUFS = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2, gl.COLOR_ATTACHMENT3];

  const mkTex = (w: number, h: number, minFilter: GLenum, magFilter: GLenum = minFilter, halfFloat = false): GLTexture => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, minFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, magFilter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, halfFloat ? gl.RGBA16F! : gl.RGBA, w, h, 0, gl.RGBA,
      halfFloat ? gl.HALF_FLOAT! : gl.UNSIGNED_BYTE, null);
    return t;
  };

  /** 24-bit depth texture with hardware 2x2 PCF comparison for the sun shadow map. */
  const mkShadowDepthTex = (size: number): GLTexture => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE ?? 0x884c, gl.COMPARE_REF_TO_TEXTURE ?? 0x884e);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC ?? 0x884d, gl.LEQUAL ?? 0x0203);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    return t;
  };

  const attachSunShadowTex = (size: number) => {
    if (shadowTex) gl.deleteTexture(shadowTex);
    if (!shadowFbo) shadowFbo = gl.createFramebuffer();
    curSunShadowSize = size;
    shadowTex = mkShadowDepthTex(curSunShadowSize);
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
    // Left on unit 0, it is what every sampler not yet set reads, and a draw with one fails.
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.drawBuffers([gl.NONE ?? 0]);
    // A driver that rejects the depth-only FBO would otherwise sample a useless
    // depth texture (full-screen shadow) with no diagnostic.
    const status = gl.checkFramebufferStatus?.(gl.FRAMEBUFFER);
    shadowFboOk = status === undefined || status === gl.FRAMEBUFFER_COMPLETE;
    if (!shadowFboOk) console.warn("[arcade] sun shadow FBO incomplete", status);
  };

  /**
   * Half-float colour targets, where the device can render to them: the fog
   * buffers hold faint light (a few percent), which 8 bits band and the
   * temporal blend rounds away. Probed once with a 4×4 target.
   */
  let halfFloatOk: boolean | null = null;
  const canHalfFloat = (): boolean => {
    if (halfFloatOk !== null) return halfFloatOk;
    halfFloatOk = false;
    if (gl.RGBA16F === undefined || gl.HALF_FLOAT === undefined || !gl.getExtension) return false;
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) return false;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 4, 4, 0, gl.RGBA, gl.HALF_FLOAT, null);
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    halfFloatOk = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(f);
    gl.deleteTexture(t);
    return halfFloatOk;
  };
  /** A buffer for faint light (fog, GI): half-float where it renders, else 8-bit. */
  const mkHdrTex = (w: number, h: number, filter: GLenum = gl.LINEAR, magFilter: GLenum = filter): GLTexture =>
    mkTex(w, h, filter, magFilter, canHalfFloat());
  /** How much the fog and GI passes lift faint light before storing it: 1 in half-float, 4 in 8-bit. */
  const faintEnc = (): number => (canHalfFloat() ? 1 : 4);

  const readback = gl as unknown as AcousticReadbackGL;
  const acousticBytes = new Uint8Array(ACOUSTIC_GRID * ACOUSTIC_GRID * 4);
  let acousticGpu: { program: GLProgram; framebuffer: GLFramebuffer; buffer: GLBuffer } | null = null;
  let acousticPending: { sync: object; probe: AcousticProbe; at: number } | null = null;
  let acousticUnavailable = typeof readback.fenceSync !== "function" || typeof readback.getBufferSubData !== "function";
  let acousticNextAt = 0;

  const sampleAcoustics = (probe?: AcousticProbe, accept?: (request: AcousticProbe, samples: Uint8Array) => void) => {
    if (acousticUnavailable || (!probe && !acousticPending) || !gNormalTex || !sceneDepthTex) return;
    const now = performance.now();
    const target = readback.PIXEL_PACK_BUFFER;
    let completedImpact: AcousticProbe | undefined;
    if (acousticPending && acousticGpu) {
      const { sync, probe: request, at } = acousticPending;
      const status = readback.clientWaitSync(sync, 0, 0);
      if (status === readback.TIMEOUT_EXPIRED) return;
      acousticPending = null;
      if (request.impact) completedImpact = request;
      readback.deleteSync(sync);
      if (status === readback.WAIT_FAILED) {
        acousticUnavailable = true;
        return;
      }
      gl.bindBuffer(target, acousticGpu.buffer);
      readback.getBufferSubData(target, 0, acousticBytes);
      gl.bindBuffer(target, null);
      if (probe?.space === request.space && now - at <= 350 && accept) {
        accept(request, acousticBytes);
      }
    }
    if (!probe || (probe.impact ? probe === completedImpact : now < acousticNextAt)) return;
    acousticNextAt = now + 120;
    if (!acousticGpu) {
      try {
        const program = gl.createProgram()!;
        compileInto(program, gl.VERTEX_SHADER, FULLSCREEN_VS, "acoustics vs");
        compileInto(program, gl.FRAGMENT_SHADER, ACOUSTICS_FS, "acoustics fs");
        link(program, "acoustics");
        gl.activeTexture(gl.TEXTURE0);
        const color = mkTex(ACOUSTIC_GRID, ACOUSTIC_GRID, gl.NEAREST);
        const framebuffer = gl.createFramebuffer()!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
        const buffer = gl.createBuffer()!;
        if (!buffer || gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Acoustics framebuffer unavailable");
        gl.bindBuffer(target, buffer);
        readback.bufferData(target, acousticBytes.length, readback.STREAM_READ);
        gl.bindBuffer(target, null);
        acousticGpu = { program, framebuffer, buffer };
      } catch {
        acousticUnavailable = true;
        return;
      }
    }
    const { program, framebuffer, buffer } = acousticGpu;
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, ACOUSTIC_GRID, ACOUSTIC_GRID);
    gl.useProgram(program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gNormalTex);
    gl.uniform1i(u(program, "uNormals"), 0);
    gl.activeTexture(gl.TEXTURE0 + 1);
    gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
    gl.uniform1i(u(program, "uDepth"), 1);
    gl.uniform3f(u(program, "uEye"), ...camU.eye);
    gl.uniform3f(u(program, "uRight"), ...camU.right);
    gl.uniform3f(u(program, "uUp"), ...camU.up);
    gl.uniform3f(u(program, "uForward"), ...camU.fwd);
    gl.uniform2f(u(program, "uProjection"), camU.hw / camU.focal, camU.hh / camU.focal);
    gl.uniform2f(u(program, "uClip"), camU.near, camU.far);
    gl.uniform3f(u(program, "uSource"), ...probe.source);
    gl.uniform3f(u(program, "uListener"), ...probe.listener);
    gl.uniform1f(u(program, "uUnitsPerMeter"), probe.unitsPerMeter);
    drawTriArrays(0, 3);
    gl.bindBuffer(target, buffer);
    readback.readPixels(0, 0, ACOUSTIC_GRID, ACOUSTIC_GRID, gl.RGBA, gl.UNSIGNED_BYTE, 0);
    gl.bindBuffer(target, null);
    const sync = readback.fenceSync(readback.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (sync) {
      acousticPending = { sync, probe, at: now };
      readback.flush();
    } else {
      acousticUnavailable = true;
    }
  };

  let taaHistW = 0, taaHistH = 0;
  /** TAA's history pair, at the output size (bigger than the scene when upscaling). */
  const ensureTaaHist = (w: number, h: number): void => {
    if (taaHistFbo[0] && taaHistW === w && taaHistH === h) return;
    for (let i = 0; i < 2; i++) {
      if (taaHistFbo[i]) gl.deleteFramebuffer(taaHistFbo[i]);
      if (taaHistTex[i]) gl.deleteTexture(taaHistTex[i]);
      // Half-float where it renders, so 10% steps don't stall in 8-bit.
      taaHistFbo[i] = gl.createFramebuffer();
      taaHistTex[i] = mkHdrTex(w, h, gl.LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER, taaHistFbo[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, taaHistTex[i], 0);
    }
    taaHistW = w;
    taaHistH = h;
    hasTaaHist = false;
  };
  const ensureTargets = (w: number, h: number) => {
    if (!wantEnhanced || w <= 0 || h <= 0) return;
    if (sceneFbo && fboW === w && fboH === h && targetsK === detailK) return;

    // Clean up previous size-dependent targets.
    if (sceneFbo) gl.deleteFramebuffer(sceneFbo);
    if (sceneTex) gl.deleteTexture(sceneTex);
    if (glowTex) gl.deleteTexture(glowTex);
    if (gNormalTex) gl.deleteTexture(gNormalTex);
    if (motionTex) gl.deleteTexture(motionTex);
    for (let i = 0; i < 2; i++) {
      if (sceneDepthTexs[i]) gl.deleteTexture(sceneDepthTexs[i]);
      sceneDepthTexs[i] = null;
    }
    sceneDepthTex = prevSceneDepthTex = null;
    hasPrevDepth = depthFrameDone = false;
    for (const target of depthBounds) {
      gl.deleteFramebuffer(target.fbo);
      gl.deleteTexture(target.tex);
    }
    depthBounds.length = 0;
    if (blurAFbo) gl.deleteFramebuffer(blurAFbo);
    if (blurATex) gl.deleteTexture(blurATex);
    if (blurBFbo) gl.deleteFramebuffer(blurBFbo);
    if (blurBTex) gl.deleteTexture(blurBTex);
    if (wideAFbo) gl.deleteFramebuffer(wideAFbo);
    if (wideATex) gl.deleteTexture(wideATex);
    if (wideBFbo) gl.deleteFramebuffer(wideBFbo);
    if (wideBTex) gl.deleteTexture(wideBTex);
    if (litFbo) gl.deleteFramebuffer(litFbo);
    if (litTex) gl.deleteTexture(litTex);
    if (dofAFbo) gl.deleteFramebuffer(dofAFbo);
    if (dofATex) gl.deleteTexture(dofATex);
    if (dofBFbo) gl.deleteFramebuffer(dofBFbo);
    if (dofBTex) gl.deleteTexture(dofBTex);
    if (aoGiFbo) gl.deleteFramebuffer(aoGiFbo);
    if (aoGiTex) gl.deleteTexture(aoGiTex);
    if (aoGiBlurFbo) gl.deleteFramebuffer(aoGiBlurFbo);
    if (aoGiBlurTex) gl.deleteTexture(aoGiBlurTex);
    for (let i = 0; i < 2; i++) {
      if (aoGiHistFbo[i]) gl.deleteFramebuffer(aoGiHistFbo[i]);
      if (aoGiHistTex[i]) gl.deleteTexture(aoGiHistTex[i]);
      if (volHistFbo[i]) gl.deleteFramebuffer(volHistFbo[i]);
      if (volHistTex[i]) gl.deleteTexture(volHistTex[i]);
    }
    if (volFbo) gl.deleteFramebuffer(volFbo);
    if (volTex) gl.deleteTexture(volTex);
    if (volBlurFbo) gl.deleteFramebuffer(volBlurFbo);
    if (volBlurTex) gl.deleteTexture(volBlurTex);
    hasAoHist = false;
    hasVolHist = false;
    hasTaaHist = false;
    giLitReady = false;

    fboW = w; fboH = h;
    targetsK = detailK;
    // Bloom blurs at half the base size at any Crisp: its taps then step the
    // same distance on screen, one texel apart, as with Crisp off.
    blurW = Math.max(1, Math.round(w / detailK) >> 1);
    blurH = Math.max(1, Math.round(h / detailK) >> 1);
    dofW = Math.max(1, w >> 1);
    dofH = Math.max(1, h >> 1);
    const aoDiv = aoScale(w, h);
    aoW = Math.max(1, Math.round(w / aoDiv));
    aoH = Math.max(1, Math.round(h / aoDiv));
    volW = Math.max(1, Math.round(w / detailK) >> 1);
    volH = Math.max(1, Math.round(h / detailK) >> 1);

    sceneFbo = gl.createFramebuffer();
    // Mipmapped scene texture: base pixel uses texelFetch(LOD 0), SSR uses LOD 0,
    // and SSGI reads LOD 1.5 for smooth pre-filtered diffuse bounce.
    sceneTex = mkHdrTex(w, h, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR);
    glowTex = mkHdrTex(w, h, gl.LINEAR);
    gNormalTex = mkTex(w, h, gl.NEAREST);
    motionTex = mkHdrTex(w, h, gl.NEAREST);
    for (let i = 0; i < 2; i++) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, w, h, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
      sceneDepthTexs[i] = t;
    }
    depthIdx = 0;
    sceneDepthTex = sceneDepthTexs[0];
    prevSceneDepthTex = sceneDepthTexs[1];
    gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, sceneTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, glowTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT2, gl.TEXTURE_2D, gNormalTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT3, gl.TEXTURE_2D, motionTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, sceneDepthTex, 0);
    gl.drawBuffers(SCENE_BUFS);
    const okScene = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;

    blurAFbo = gl.createFramebuffer();
    blurATex = mkHdrTex(blurW, blurH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurAFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, blurATex, 0);

    blurBFbo = gl.createFramebuffer();
    blurBTex = mkHdrTex(blurW, blurH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, blurBFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, blurBTex, 0);

    wideW = Math.max(1, blurW >> 1);
    wideH = Math.max(1, blurH >> 1);
    wideAFbo = gl.createFramebuffer();
    wideATex = mkHdrTex(wideW, wideH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, wideAFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, wideATex, 0);
    wideBFbo = gl.createFramebuffer();
    wideBTex = mkHdrTex(wideW, wideH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, wideBFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, wideBTex, 0);

    litFbo = gl.createFramebuffer();
    litTex = (opts?.hdrOutput ? mkHdrTex : mkTex)(w, h, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, litFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, litTex, 0);

    dofAFbo = gl.createFramebuffer();
    dofATex = (opts?.hdrOutput ? mkHdrTex : mkTex)(dofW, dofH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dofAFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dofATex, 0);

    dofBFbo = gl.createFramebuffer();
    dofBTex = (opts?.hdrOutput ? mkHdrTex : mkTex)(dofW, dofH, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dofBFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dofBTex, 0);

    aoGiFbo = gl.createFramebuffer();
    aoGiTex = mkHdrTex(aoW, aoH, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, aoGiTex, 0);

    aoGiBlurFbo = gl.createFramebuffer();
    aoGiBlurTex = mkHdrTex(aoW, aoH, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiBlurFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, aoGiBlurTex, 0);

    for (let i = 0; i < 2; i++) {
      aoGiHistFbo[i] = gl.createFramebuffer();
      aoGiHistTex[i] = mkHdrTex(aoW, aoH, gl.LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiHistFbo[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, aoGiHistTex[i], 0);
    }

    volFbo = gl.createFramebuffer();
    volTex = mkHdrTex(volW, volH);
    gl.bindFramebuffer(gl.FRAMEBUFFER, volFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, volTex, 0);

    volBlurFbo = gl.createFramebuffer();
    volBlurTex = mkHdrTex(volW, volH);
    gl.bindFramebuffer(gl.FRAMEBUFFER, volBlurFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, volBlurTex, 0);

    for (let i = 0; i < 2; i++) {
      volHistFbo[i] = gl.createFramebuffer();
      volHistTex[i] = mkHdrTex(volW, volH);
      gl.bindFramebuffer(gl.FRAMEBUFFER, volHistFbo[i]);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, volHistTex[i], 0);
    }

    const wantShadowSize = lastQuality >= 2 ? SUN_SHADOW_SIZE_HIGH : SUN_SHADOW_SIZE;
    if (!shadowFbo || curSunShadowSize !== wantShadowSize) {
      attachSunShadowTex(wantShadowSize);
    }

    if (!ptShadowFbo) {
      ptShadowFbo = gl.createFramebuffer();
      ptShadowTex = mkTex(PT_SHADOW_WIDTH, PT_SHADOW_HEIGHT, gl.NEAREST);
      ptShadowDepth = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, ptShadowFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, ptShadowTex, 0);
      gl.bindRenderbuffer(gl.RENDERBUFFER, ptShadowDepth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, PT_SHADOW_WIDTH, PT_SHADOW_HEIGHT);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, ptShadowDepth);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    enhancedActive = okScene;
  };

  /** Last frame's camera, for the motion vectors (shaders/motion.ts). */
  const applyPrevCam = (prog: GLProgram) => {
    gl.uniform3f(u(prog, "uPrevEye"), ...prevCamU.eye);
    gl.uniform3f(u(prog, "uPrevRight"), ...prevCamU.right);
    gl.uniform3f(u(prog, "uPrevUp"), ...prevCamU.up);
    gl.uniform3f(u(prog, "uPrevFwd"), ...prevCamU.fwd);
    gl.uniform1f(u(prog, "uPrevFocal"), prevCamU.focal);
    gl.uniform1f(u(prog, "uPrevHw"), prevCamU.hw);
    gl.uniform1f(u(prog, "uPrevHh"), prevCamU.hh);
  };

  const applyPortWakes = (prog: GLProgram = portProg) => {
    if (!wantEnhanced) return;
    gl.useProgram(prog);
    const wakes = mistU?.clearings ?? [];
    const wn = Math.min(MAX_WAKES, wakes.length);
    gl.uniform1i(u(prog, "uWakeCount"), wn);
    gl.uniform1f(u(prog, "uWaterScale"), mistU?.waterScale ?? 1);
    for (let i = 0; i < wn; i++) {
      const wk = wakes[i];
      gl.uniform4f(u(prog, U_WAKE_POS[i]), wk.x, wk.y, wk.r, wk.strength);
      gl.uniform2f(u(prog, U_WAKE_VEL[i]), wk.vx ?? 0, wk.vy ?? 0);
    }
  };

  const applyCam = (prog: GLProgram = portProg) => {
    gl.useProgram(prog);
    applyPrevCam(prog);
    gl.uniform3f(u(prog, "uEye"), ...camU.eye);
    gl.uniform3f(u(prog, "uRight"), ...camU.right);
    gl.uniform3f(u(prog, "uUp"), ...camU.up);
    gl.uniform3f(u(prog, "uFwd"), ...camU.fwd);
    gl.uniform1f(u(prog, "uFocal"), camU.focal);
    gl.uniform1f(u(prog, "uHw"), camU.hw);
    gl.uniform1f(u(prog, "uHh"), camU.hh);
    gl.uniform2f(u(prog, "uTaaJitter"), taaJit[0], taaJit[1]);
    gl.uniform1f(u(prog, "uNear"), camU.near);
    gl.uniform1f(u(prog, "uFar"), camU.far);
    gl.uniform1f(u(prog, "uFogStart"), fog.start);
    gl.uniform1f(u(prog, "uFogEnd"), fog.end);
    gl.uniform3f(u(prog, "uFogCol"), ...fog.col);
    gl.uniform1f(u(prog, "uStippleFlip"), (size.h - 1) & 1);
    if (enhancedActive) gl.uniform1f(u(prog, "uHdrHighlights"), canHalfFloat() ? 1 : 0);
    if (wantEnhanced) {
      gl.uniform1f(u(prog, "uTime"), timeSec);
      applyPortWakes(prog);
    }
  };

  const applyRig = (rig: RigUniforms | null, prog: GLProgram = portProg) => {
    gl.useProgram(prog);
    if (!rig) {
      gl.uniform3f(u(prog, "uAmbient"), 1, 1, 1);
      gl.uniform3f(u(prog, "uGround"), 0, 0, 0);
      gl.uniform1f(u(prog, "uIndirect"), 0);
      gl.uniform3f(u(prog, "uSunDir"), 0, 0, 1);
      gl.uniform3f(u(prog, "uSunCol"), 0, 0, 0);
      gl.uniform1f(u(prog, "uHasFill"), 0);
      gl.uniform1i(u(prog, "uPtCount"), 0);
    } else {
      lastRig = rig;
      lastSunDir = rig.sunDir;
      lastSunCol = rig.sunCol;
      lastAmbient = rig.ambient;
      lastVolPts = rig.pts.slice(0, 4);
      gl.uniform3f(u(prog, "uAmbient"), ...rig.ambient);
      gl.uniform3f(u(prog, "uGround"), ...rig.ground);
      gl.uniform1f(u(prog, "uIndirect"), giLit() ? 1 : 0);
      if (giLit()) applyGiLight(prog);
      gl.uniform3f(u(prog, "uSunDir"), ...rig.sunDir);
      gl.uniform3f(u(prog, "uSunCol"), ...rig.sunCol);
      gl.uniform1f(u(prog, "uHasFill"), rig.hasFill);
      gl.uniform3f(u(prog, "uFillDir"), ...rig.fillDir);
      gl.uniform3f(u(prog, "uFillCol"), ...rig.fillCol);
      const n = Math.min(16, rig.pts.length);
      gl.uniform1i(u(prog, "uPtCount"), n);
      for (let i = 0; i < n; i++) {
        gl.uniform3f(u(prog, U_PT_POS[i]), ...rig.pts[i].pos);
        gl.uniform3f(u(prog, U_PT_COL[i]), ...rig.pts[i].col);
        gl.uniform3f(u(prog, U_PT_PRM[i]), ...rig.pts[i].prm);
      }
    }
  };

  // Grade LUT as a stride×1 RGBA texture on unit 4 (units 0/1 are shadow
  // maps, 0-2 are scene/bloom/depth in composite). Bound in applyGrade so
  // every tri/sky draw sees it no matter what present() rebound — this was
  // the original texture-path bug (upload bound unit 0, composite stole it).
  // (Uniform float arrays were tried instead but need 1536 fragment uniform
  // vectors vs the 1024 real GPUs offer — they fail to link off SwiftShader.)
  let gradeTex: GLTexture | null = null;
  let gradeStride = 256;
  const gradeBytes = new Uint8Array(512 * 4);
  let lastGradeLut: Uint8Array | null = null;
  let lastGradeSig = -1;
  let triDebugView = 0;
  const applyDebugView = (prog: GLProgram) => {
    // uDebugView only exists on the enhanced tri program; null-safe elsewhere.
    gl.useProgram(prog);
    gl.uniform1f(u(prog, "uDebugView"), triDebugView);
  };
  const applyGrade = (prog: GLProgram) => {    gl.useProgram(prog);
    gl.uniform1f(u(prog, "uHasGrade"), hasGrade ? 1 : 0);
    gl.uniform1f(u(prog, "uGradeMax"), gradeMax);
    gl.uniform1f(u(prog, "uMaxCh"), gradeMax);
    gl.uniform1f(u(prog, "uGradeSat"), gradeSat);
    gl.uniform1i(u(prog, "uGrade"), 4);
    if (gradeTex) {
      gl.activeTexture(gl.TEXTURE0 + 4);
      gl.bindTexture(gl.TEXTURE_2D, gradeTex);
      gl.activeTexture(gl.TEXTURE0);
    }
  };

  interface Set {
    bufs: Record<string, GLBuffer | null>;
    caps: Record<string, number>;
    vao: GLVertexArray | null;
    count: number;
    rig: RigUniforms | null;
    stream: boolean;
    filled: boolean;
    bounds?: PortTerrainBounds;
  }
  const sets = new Map<string, Set>();
  const locs: Record<string, number> = {};
  for (const name of PORT_ATTRS) locs[name] = gl.getAttribLocation(portProg, name);
  const widthOf = (name: string): number => (name === "aMist" || name === "aFlags" || name === "aEmit" ? 4 : 3);
  const uploadInto = (s: Set, name: string, data: Float32Array): void => {
    let b = s.bufs[name];
    if (!b) {
      b = gl.createBuffer();
      s.bufs[name] = b;
      s.caps[name] = 0;
      if (s.vao) { gl.deleteVertexArray?.(s.vao); s.vao = null; }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    const bytes = data.byteLength;
    if (s.stream && gl.bufferSubData && bytes > 0) {
      const cap = s.caps[name] ?? 0;
      if (bytes <= cap) {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
      } else {
        const nextCap = Math.max(bytes, cap * 2);
        gl.bufferData(gl.ARRAY_BUFFER, nextCap, gl.STREAM_DRAW);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
        s.caps[name] = nextCap;
      }
    } else {
      gl.bufferData(gl.ARRAY_BUFFER, data, s.stream ? gl.STREAM_DRAW : gl.STATIC_DRAW);
      s.caps[name] = bytes;
    }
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
      case "aVel": return group.vel;
      default: return group.emit;
    }
  };
  const disableAttribs = () => {
    gl.bindVertexArray?.(null);
    for (const name of PORT_ATTRS) {
      if (locs[name] >= 0) gl.disableVertexAttribArray(locs[name]);
    }
    if (shadowPosLoc >= 0) gl.disableVertexAttribArray(shadowPosLoc);
    if (ptShadowPosLoc >= 0) gl.disableVertexAttribArray(ptShadowPosLoc);
    if (bbLocs.aPos >= 0) gl.disableVertexAttribArray(bbLocs.aPos);
    if (bbLocs.aUv >= 0) gl.disableVertexAttribArray(bbLocs.aUv);
    if (bbLocs.aCol >= 0) gl.disableVertexAttribArray(bbLocs.aCol);
    if (bbLocs.aGlow >= 0) gl.disableVertexAttribArray(bbLocs.aGlow);
    if (grassLocs.aLocal >= 0) gl.disableVertexAttribArray(grassLocs.aLocal);
    if (grassLocs.aTip >= 0) gl.disableVertexAttribArray(grassLocs.aTip);
    if (grassLocs.aInstPos >= 0) {
      gl.vertexAttribDivisor?.(grassLocs.aInstPos, 0);
      gl.disableVertexAttribArray(grassLocs.aInstPos);
    }
    if (grassLocs.aInstPrm >= 0) {
      gl.vertexAttribDivisor?.(grassLocs.aInstPrm, 0);
      gl.disableVertexAttribArray(grassLocs.aInstPrm);
    }
  };
  let landScorchCount = 0;
  let landWet: [number, number, number, number] = [0, 0, 0, 0];
  let landRain = 0;
  const heatHaze = new Float32Array(16);
  let puddleSource: Uint8Array | null = null;
  let puddleTexture: GLTexture | null = null;
  const drawSet = (s: Set, skipState = false) => {
    if (!skipState) {
      gl.useProgram(portProg);
      gl.uniform1i(u(portProg, "uScorchCount"), s.stream ? 0 : landScorchCount);
      gl.uniform4f(u(portProg, "uLandWet"), s.bounds ? landWet[0] : 0, landWet[1], landWet[2], s.bounds ? landWet[3] : 0);
      gl.uniform2f(u(portProg, "uWetExtra"), landRain, s.bounds ? 0 : landWet[0]);
    }
    if (gl.createVertexArray && gl.bindVertexArray) {
      if (!s.vao) {
        const vao = gl.createVertexArray();
        if (vao) {
          gl.bindVertexArray(vao);
          for (const name of PORT_ATTRS) {
            if (locs[name] < 0) continue;
            gl.bindBuffer(gl.ARRAY_BUFFER, s.bufs[name]);
            gl.enableVertexAttribArray(locs[name]);
            gl.vertexAttribPointer(locs[name], widthOf(name), gl.FLOAT, false, 0, 0);
          }
          s.vao = vao;
        }
      }
      if (s.vao) {
        gl.bindVertexArray(s.vao);
        drawTriArrays(0, s.count * 3);
        gl.bindVertexArray(null);
        return;
      }
    }
    for (const name of PORT_ATTRS) {
      if (locs[name] < 0) continue;
      gl.bindBuffer(gl.ARRAY_BUFFER, s.bufs[name]);
      gl.enableVertexAttribArray(locs[name]);
      gl.vertexAttribPointer(locs[name], widthOf(name), gl.FLOAT, false, 0, 0);
    }
    drawTriArrays(0, s.count * 3);
  };

  const renderShadowPass = (streamOnly: boolean) => {
    hasShadow = false;
    hasPtShadow = false;
    if (!enhancedActive) return;

    // 1. Directional sun shadow pass (includes resident static VBOs + active pass)
    let sunRig: RigUniforms | null = null;
    let ptRig: RigUniforms | null = null;
    for (const stream of [false, true]) {
      if (stream && !streamOnly) break;
      for (const s of sets.values()) {
        if (s.count === 0 || s.stream !== stream || !s.rig) continue;
        if (!sunRig) {
          const lum = s.rig.sunCol[0] * 0.299 + s.rig.sunCol[1] * 0.587 + s.rig.sunCol[2] * 0.114;
          // Low threshold keeps the moon's map at night.
          if (lum > 0.045 && s.rig.sunDir[2] > 0.08) sunRig = s.rig;
        }
        if (!ptRig && ptShadowCasters(s.rig.pts).length > 0) ptRig = s.rig;
        if (sunRig && ptRig) break;
      }
      if (sunRig && ptRig) break;
    }
    if ((!sunRig || !ptRig) && residentRig && residentRanges.length > 0) {
      if (!sunRig) {
        const lum = residentRig.sunCol[0] * 0.299 + residentRig.sunCol[1] * 0.587 + residentRig.sunCol[2] * 0.114;
        if (lum > 0.045 && residentRig.sunDir[2] > 0.08) sunRig = residentRig;
      }
      if (!ptRig && ptShadowCasters(residentRig.pts).length > 0) ptRig = residentRig;
    }

    const wantSun = Boolean(sunRig && shadowProg && shadowFbo);
    const wantPt = Boolean(ptRig && ptShadowProg && ptShadowFbo);
    const wantShadowSize = lastQuality >= 2 ? SUN_SHADOW_SIZE_HIGH : SUN_SHADOW_SIZE;
    const sunResized = wantSun && curSunShadowSize !== wantShadowSize;
    if (sunResized) sunShadowValid = false;
    // Alternate sun vs point shadow maps at 30 Hz when both are active & warmed up (halves shadow CPU+GPU cost).
    const alternate = wantSun && wantPt && sunShadowValid && ptShadowValid;
    const drawSun = wantSun && (!alternate || (shadowFrame & 1) === 0);
    const drawPt = wantPt && (!alternate || (shadowFrame & 1) === 1);
    shadowFrame++;

    if (drawSun && sunRig && shadowProg && shadowFbo) {
      if (curSunShadowSize !== wantShadowSize) {
        attachSunShadowTex(wantShadowSize);
      }
      buildLightVP(camU, sunRig.sunDir, lightVP, curSunShadowSize);
      const sunFocusDist = camU.fwd[2] < -0.05
        ? Math.max(140, Math.min(290, camU.eye[2] / Math.max(0.25, -camU.fwd[2])))
        : 180;
      const sunCx = camU.eye[0] + camU.fwd[0] * sunFocusDist;
      const sunCy = camU.eye[1] + camU.fwd[1] * sunFocusDist;
      const sunHalf = 360;
      disableAttribs();
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFbo);
      gl.viewport(0, 0, curSunShadowSize, curSunShadowSize);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.colorMask?.(false, false, false, false);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(shadowProg);
      gl.uniformMatrix4fv(u(shadowProg, "uLightVP"), false, lightVP);
      if (shadowPosLoc >= 0) gl.enableVertexAttribArray(shadowPosLoc);
      for (const [, s] of sets) {
        if (s.count === 0 || (streamOnly ? false : s.stream) || !s.rig) continue;
        if (s.bounds) {
          const [x0, y0, x1, y1] = s.bounds;
          if (x1 < sunCx - sunHalf || x0 > sunCx + sunHalf || y1 < sunCy - sunHalf || y0 > sunCy + sunHalf) continue;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, s.bufs.aPos);
        gl.vertexAttribPointer(shadowPosLoc, 3, gl.FLOAT, false, 0, 0);
        drawTriArrays(0, s.count * 3);
      }
      if (casterTris > 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, casterBuf);
        gl.vertexAttribPointer(shadowPosLoc, 3, gl.FLOAT, false, 0, 0);
        drawTriArrays(0, casterTris * 3);
      }
      if (shadowPosLoc >= 0) gl.disableVertexAttribArray(shadowPosLoc);
      if (meshShadowProg && meshInstBuf && residentRanges.length > 0 && gl.drawArraysInstanced && gl.vertexAttribDivisor) {
        gl.useProgram(meshShadowProg);
        gl.uniformMatrix4fv(u(meshShadowProg, "uLightVP"), false, lightVP);
        const ml = meshShadowLocs;
        if (ml.aPos >= 0) gl.enableVertexAttribArray(ml.aPos);
        if (ml.aMeshMeta >= 0) gl.enableVertexAttribArray(ml.aMeshMeta);
        for (const loc of [ml.iRow0, ml.iRow1, ml.iRow2, ml.iSway]) {
          if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribDivisor(loc, 1); }
        }
        for (let bi = 0; bi < residentRanges.length; bi++) {
          const r = residentRanges[bi];
          gl.bindBuffer(gl.ARRAY_BUFFER, meshInstBuf);
          if (ml.iRow0 >= 0) gl.vertexAttribPointer(ml.iRow0, 4, gl.FLOAT, false, 112, r.byteOffset);
          if (ml.iRow1 >= 0) gl.vertexAttribPointer(ml.iRow1, 4, gl.FLOAT, false, 112, r.byteOffset + 16);
          if (ml.iRow2 >= 0) gl.vertexAttribPointer(ml.iRow2, 4, gl.FLOAT, false, 112, r.byteOffset + 32);
          if (ml.iSway >= 0) gl.vertexAttribPointer(ml.iSway, 4, gl.FLOAT, false, 112, r.byteOffset + 64);
          gl.bindBuffer(gl.ARRAY_BUFFER, r.buf);
          if (ml.aPos >= 0) gl.vertexAttribPointer(ml.aPos, 3, gl.FLOAT, false, 48, 0);
          if (ml.aMeshMeta >= 0) gl.vertexAttribPointer(ml.aMeshMeta, 3, gl.FLOAT, false, 48, 36);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, r.triCount * 3, r.count);
          frameDrawCalls++;
        }
        if (ml.aPos >= 0) gl.disableVertexAttribArray(ml.aPos);
        if (ml.aMeshMeta >= 0) gl.disableVertexAttribArray(ml.aMeshMeta);
        for (const loc of [ml.iRow0, ml.iRow1, ml.iRow2, ml.iSway]) {
          if (loc >= 0) { gl.vertexAttribDivisor(loc, 0); gl.disableVertexAttribArray(loc); }
        }
      }
      gl.colorMask?.(true, true, true, true);
      hasShadow = shadowFboOk;
      sunShadowValid = shadowFboOk;
    } else if (wantSun && sunShadowValid) {
      hasShadow = shadowFboOk;
    } else {
      sunShadowValid = false;
    }

    // 2. Point-light shadow atlas: one row of radial faces per casting light.
    if (drawPt && ptRig && ptShadowProg && ptShadowFbo) {
      ptSlots.length = 0;
      const pts = ptRig.pts;
      for (const { light, strength } of ptShadowCasters(pts).slice(0, maxPtShadows)) {
        const p = pts[light];
        ptSlots.push({ light, pos: p.pos, range: Math.max(24, p.prm[1] > 0 ? 1 / p.prm[1] : 180), strength: Math.min(1, strength) });
      }
    } else if (!wantPt) {
      ptSlots.length = 0;
      ptShadowValid = false;
    }
    if (drawPt && ptSlots.length > 0 && ptRig && ptShadowProg && ptShadowFbo) {
      disableAttribs();
      gl.bindFramebuffer(gl.FRAMEBUFFER, ptShadowFbo);
      gl.viewport(0, 0, PT_SHADOW_WIDTH, PT_SHADOW_HEIGHT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(ptShadowProg);
      gl.uniform1f(u(ptShadowProg, "uPtNear"), 4.0);
      if (ptShadowPosLoc >= 0) gl.enableVertexAttribArray(ptShadowPosLoc);
      for (let row = 0; row < ptSlots.length; row++) {
        const slot = ptSlots[row];
        gl.uniform3f(u(ptShadowProg, "uPtOrigin"), ...slot.pos);
        gl.uniform1f(u(ptShadowProg, "uPtFar"), slot.range);
        gl.uniform1f(u(ptShadowProg, "uPtHole"), ptRig.pts[slot.light].hole ?? 0);
        PT_SHADOW_FACES.forEach((face, column) => {
          gl.viewport(column * PT_SHADOW_TILE, row * PT_SHADOW_TILE, PT_SHADOW_TILE, PT_SHADOW_TILE);
          gl.uniform3f(u(ptShadowProg!, "uFaceRight"), ...face.r);
          gl.uniform3f(u(ptShadowProg!, "uFaceUp"), ...face.u);
          gl.uniform3f(u(ptShadowProg!, "uFaceFwd"), ...face.f);
          for (const [, s] of sets) {
            if (s.count === 0 || (streamOnly ? false : s.stream) || !s.rig) continue;
            if (s.bounds) {
              const [x0, y0, x1, y1] = s.bounds;
              const px = slot.pos[0], py = slot.pos[1];
              // Half-space face cull: skip chunks strictly behind this cube face (+X, -X, +Y, -Y).
              if (
                (column === 0 && x1 < px) ||
                (column === 1 && x0 > px) ||
                (column === 2 && y1 < py) ||
                (column === 3 && y0 > py)
              ) continue;
              const dx = Math.max(x0 - px, 0, px - x1);
              const dy = Math.max(y0 - py, 0, py - y1);
              if (dx * dx + dy * dy > slot.range * slot.range) continue;
            }
            gl.bindBuffer(gl.ARRAY_BUFFER, s.bufs.aPos);
            gl.vertexAttribPointer(ptShadowPosLoc, 3, gl.FLOAT, false, 0, 0);
            drawTriArrays(0, s.count * 3);
          }
          if (casterTris > 0) {
            gl.bindBuffer(gl.ARRAY_BUFFER, casterBuf);
            gl.vertexAttribPointer(ptShadowPosLoc, 3, gl.FLOAT, false, 0, 0);
            drawTriArrays(0, casterTris * 3);
          }
        });
      }
      if (ptShadowPosLoc >= 0) gl.disableVertexAttribArray(ptShadowPosLoc);
      if (meshPtShadowProg && meshInstBuf && residentRanges.length > 0 && gl.drawArraysInstanced && gl.vertexAttribDivisor) {
        gl.useProgram(meshPtShadowProg);
        gl.uniform1f(u(meshPtShadowProg, "uPtNear"), 4.0);
        const ml = meshPtShadowLocs;
        if (ml.aPos >= 0) gl.enableVertexAttribArray(ml.aPos);
        if (ml.aMeshMeta >= 0) gl.enableVertexAttribArray(ml.aMeshMeta);
        for (const loc of [ml.iRow0, ml.iRow1, ml.iRow2, ml.iSway]) {
          if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribDivisor(loc, 1); }
        }
        for (let row = 0; row < ptSlots.length; row++) {
          const slot = ptSlots[row];
          gl.uniform3f(u(meshPtShadowProg, "uPtOrigin"), ...slot.pos);
          gl.uniform1f(u(meshPtShadowProg, "uPtFar"), slot.range);
          gl.uniform1f(u(meshPtShadowProg, "uPtHole"), ptRig.pts[slot.light].hole ?? 0);
          PT_SHADOW_FACES.forEach((face, column) => {
            gl.viewport(column * PT_SHADOW_TILE, row * PT_SHADOW_TILE, PT_SHADOW_TILE, PT_SHADOW_TILE);
            gl.uniform3f(u(meshPtShadowProg!, "uFaceRight"), ...face.r);
            gl.uniform3f(u(meshPtShadowProg!, "uFaceUp"), ...face.u);
            gl.uniform3f(u(meshPtShadowProg!, "uFaceFwd"), ...face.f);
            for (let bi = 0; bi < residentRanges.length; bi++) {
              const r = residentRanges[bi];
              gl.bindBuffer(gl.ARRAY_BUFFER, meshInstBuf);
              if (ml.iRow0 >= 0) gl.vertexAttribPointer(ml.iRow0, 4, gl.FLOAT, false, 112, r.byteOffset);
              if (ml.iRow1 >= 0) gl.vertexAttribPointer(ml.iRow1, 4, gl.FLOAT, false, 112, r.byteOffset + 16);
              if (ml.iRow2 >= 0) gl.vertexAttribPointer(ml.iRow2, 4, gl.FLOAT, false, 112, r.byteOffset + 32);
              if (ml.iSway >= 0) gl.vertexAttribPointer(ml.iSway, 4, gl.FLOAT, false, 112, r.byteOffset + 64);
              gl.bindBuffer(gl.ARRAY_BUFFER, r.buf);
              if (ml.aPos >= 0) gl.vertexAttribPointer(ml.aPos, 3, gl.FLOAT, false, 48, 0);
              if (ml.aMeshMeta >= 0) gl.vertexAttribPointer(ml.aMeshMeta, 3, gl.FLOAT, false, 48, 36);
              gl.drawArraysInstanced!(gl.TRIANGLES, 0, r.triCount * 3, r.count);
              frameDrawCalls++;
            }
          });
        }
        if (ml.aPos >= 0) gl.disableVertexAttribArray(ml.aPos);
        if (ml.aMeshMeta >= 0) gl.disableVertexAttribArray(ml.aMeshMeta);
        for (const loc of [ml.iRow0, ml.iRow1, ml.iRow2, ml.iSway]) {
          if (loc >= 0) { gl.vertexAttribDivisor(loc, 0); gl.disableVertexAttribArray(loc); }
        }
      }
      hasPtShadow = true;
      ptShadowValid = true;
    } else if (wantPt && ptShadowValid && ptSlots.length > 0) {
      hasPtShadow = true;
    }

    // Restore scene FBO + viewport.
    if (hasShadow || hasPtShadow) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
      gl.drawBuffers(SCENE_BUFS);
      gl.viewport(0, 0, size.w, size.h);
    }
  };

  const applyPtShadows = (prog: GLProgram) => {
    const count = hasPtShadow ? ptSlots.length : 0;
    gl.uniform1i(u(prog, "uPtShadowCount"), count);
    for (let i = 0; i < count; i++) {
      const slot = ptSlots[i];
      gl.uniform1i(u(prog, U_PT_SHADOW_IDX[i]), slot.light);
      gl.uniform3f(u(prog, U_PT_SHADOW_POS[i]), ...slot.pos);
      gl.uniform2f(u(prog, U_PT_SHADOW_PRM[i]), slot.range, slot.strength);
    }
  };

  const bindShadowUniforms = (prog: GLProgram = portProg) => {
    if (!enhancedActive) return;
    gl.useProgram(prog);
    if (shadowTex) {
      gl.activeTexture(gl.TEXTURE0 + SHADOW_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      gl.uniform1i(u(prog, "uShadowMap"), SHADOW_UNIT);
      gl.uniform1f(u(prog, "uHasShadow"), hasShadow ? 1 : 0);
      gl.uniformMatrix4fv(u(prog, "uLightVP"), false, lightVP);
    }
    if (ptShadowTex) {
      gl.activeTexture(gl.TEXTURE0 + 1);
      gl.bindTexture(gl.TEXTURE_2D, ptShadowTex);
      gl.uniform1i(u(prog, "uPtShadowMap"), 1);
      applyPtShadows(prog);
    }
    gl.activeTexture(gl.TEXTURE0);
  };

  return {
    clear(alpha = 1): void {
      frameDrawCalls = 0;
      frameSky = null;
      ensureTargets(size.w, size.h);
      beginGpuTimer();
      if (enhancedActive && sceneFbo) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo);
        // Swap depth targets: last frame's stays readable as prevSceneDepthTex.
        if (sceneDepthTexs[0] && sceneDepthTexs[1]) {
          depthIdx ^= 1;
          prevSceneDepthTex = sceneDepthTex;
          sceneDepthTex = sceneDepthTexs[depthIdx];
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, sceneDepthTex, 0);
          hasPrevDepth = depthFrameDone;
          depthFrameDone = false;
        }
        gl.drawBuffers(SCENE_BUFS);
        gl.viewport(0, 0, size.w, size.h);
        // Clear each MRT attachment independently so clearCol never leaks into glow or normals.
        if (alpha === 0) gl.clearBufferfv(gl.COLOR, 0, CLEAR_ZERO);
        else {
          clearColBuf[3] = alpha;
          gl.clearBufferfv(gl.COLOR, 0, clearColBuf);
        }
        gl.clearBufferfv(gl.COLOR, 1, CLEAR_ZERO);
        gl.clearBufferfv(gl.COLOR, 2, CLEAR_ZERO);
        gl.clearBufferfv(gl.COLOR, 3, CLEAR_MOTION);
        gl.clear(gl.DEPTH_BUFFER_BIT);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, size.w, size.h);
        if (alpha === 0) gl.clearColor(0, 0, 0, 0);
        else gl.clearColor(clearCol[0] / 255, clearCol[1] / 255, clearCol[2] / 255, alpha);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      }
    },
    shrink(k: number): boolean {
      k = Math.round(k);
      if (k < 2 || k > 4 || !gl.copyTexSubImage2D) return false;
      if (!shrinkProg) {
        const p = gl.createProgram()!;
        compileInto(p, gl.VERTEX_SHADER, FULLSCREEN_VS, "shrink vs");
        compileInto(p, gl.FRAGMENT_SHADER, SHRINK_FS, "shrink fs");
        link(p, "shrink");
        shrinkProg = p;
      }
      const w = outW(), h = outH();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE0);
      if (!shrinkTex || shrinkW !== w || shrinkH !== h) {
        if (shrinkTex) gl.deleteTexture(shrinkTex);
        shrinkTex = mkTex(w, h, gl.NEAREST);
        shrinkW = w;
        shrinkH = h;
      }
      gl.bindTexture(gl.TEXTURE_2D, shrinkTex);
      gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, w, h);
      // Present leaves depth test and blending off; the output lands bottom-left.
      gl.viewport(0, 0, Math.floor(w / k), Math.floor(h / k));
      gl.useProgram(shrinkProg);
      gl.uniform1i(u(shrinkProg, "uSrc"), 0);
      gl.uniform1i(u(shrinkProg, "uK"), k);
      drawTriArrays(0, 3);
      gl.bindTexture(gl.TEXTURE_2D, null);
      return true;
    },
    setTaauSharpen(v: number): void {
      taauSharpen = v;
    },
    hdrTargets(): boolean {
      return canHalfFloat();
    },
    setTaauSampleK(k: number): void {
      taauSampleK = k;
    },
    setOutputSize(w: number, h: number): void {
      outSize.w = w;
      outSize.h = h;
    },
    setSize(w: number, h: number): void {
      size.w = w; size.h = h;
      ensureTargets(w, h);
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
    setLandScorches(data: Float32Array, count: number): void {
      landScorchCount = Math.min(count, SCORCH_UNIFORMS.length);
      if (!landScorchCount) return;
      gl.useProgram(portProg);
      for (let i = 0; i < landScorchCount; i++) {
        const j = i * 4;
        gl.uniform4f(u(portProg, SCORCH_UNIFORMS[i]), data[j], data[j + 1], data[j + 2], data[j + 3]);
      }
    },
    setHeatHaze(heat): void {
      if (heat) heatHaze.set(heat);
      else heatHaze.fill(0);
    },
    setLandWetness(wetness): void {
      landWet = wetness ? [wetness.amount, wetness.side, wetness.extent, wetness.level] : [0, 0, 0, 0];
      landRain = wetness?.rain ?? 0;
      if (!wetness) return;
      gl.useProgram(portProg);
      gl.activeTexture(gl.TEXTURE0 + 6);
      if (!puddleTexture) {
        puddleTexture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, puddleTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      } else gl.bindTexture(gl.TEXTURE_2D, puddleTexture);
      if (puddleSource !== wetness.puddles) {
        puddleSource = wetness.puddles;
        const rgba = new Uint8Array(puddleSource.length * 4);
        for (let i = 0; i < puddleSource.length; i++) rgba[i * 4] = puddleSource[i];
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, wetness.side, wetness.side, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      }
      gl.uniform1i(u(portProg, "uPuddleMap"), 6);
      gl.activeTexture(gl.TEXTURE0);
    },
    setMist(mist: PortMistUniforms | null): void {
      mistU = mist;
      applyPortWakes();
    },
    setSpot(spot: PortSpotUniforms | null): void {
      spotU = spot;
    },
    setGrade(lut: Uint8Array | null, sat: number): void {
      gradeSat = sat;
      hasGrade = !!lut;
      gradeStride = lut && lut.length === 1536 ? 512 : 256;
      gradeMax = gradeStride === 512 ? 511 : 255;
      if (!lut) return;
      // Skip redundant LUT texture upload when the LUT contents haven't changed.
      const mid = gradeStride >> 1;
      const sig = lut.length ^ (lut[0] << 1) ^ (lut[mid] << 9) ^ (lut[gradeStride - 1] << 17) ^ (lut[gradeStride + mid] << 5) ^ (lut[gradeStride * 2 + mid] << 13);
      if (gradeTex && lut === lastGradeLut && sig === lastGradeSig) return;
      lastGradeLut = lut;
      lastGradeSig = sig;
      const view = gradeStride === 512 ? gradeBytes : gradeBytes.subarray(0, gradeStride * 4);
      for (let i = 0; i < gradeStride; i++) {
        view[i * 4] = lut[i];
        view[i * 4 + 1] = lut[gradeStride + i];
        view[i * 4 + 2] = lut[gradeStride * 2 + i];
        view[i * 4 + 3] = 255;
      }
      gl.activeTexture(gl.TEXTURE0 + 4);
      if (!gradeTex) {
        gradeTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, gradeTex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      } else {
        gl.bindTexture(gl.TEXTURE_2D, gradeTex);
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gradeStride, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, view);
      gl.activeTexture(gl.TEXTURE0);
    },
    setTime(sec: number): void {
      timeSec = sec;
    },
    /** Isolated pass for the tri programs (used before drawing each frame). */
    setDetailScale(k: number): void {
      detailK = Math.max(1, k);
    },
    setDebugView(v: number): void {
      // The tri shaders know 9 (shadow) and 12 (albedo); the rest are
      // composite-only, so the scene draws normally for them.
      triDebugView = v === 9 || v === 12 ? v : 0;
    },
    /** Whether the last static/stream draws ran real shadow maps. */
    shadowsActive(): boolean {
      return hasShadow || hasPtShadow;
    },
    drawCalls(): number {
      return frameDrawCalls;
    },
    gpuMs(): number | null {
      if (auditOn) {
        const t = auditTimes();
        return t && Object.keys(t).length > 0 ? Object.values(t).reduce((a, b) => a + b, 0) : null;
      }
      return lastGpuMs;
    },
    setAudit(on: boolean, mute = 0): void {
      if (on !== auditOn) {
        auditGen++;
        passMsAvg.clear();
        passSeen.clear();
      }
      auditOn = on;
      auditMute = on ? mute : 0;
    },
    passMs(): Record<string, number> | null {
      return auditTimes();
    },
    upload(key: string, rig: RigUniforms | null, group: { triCount: number } & PortAttribs, stream: boolean, bounds?: PortTerrainBounds, replace = false): void {
      let s = sets.get(key);
      if (!s) {
        s = { bufs: {}, caps: {}, vao: null, count: group.triCount, rig, stream, filled: false };
        sets.set(key, s);
      }
      s.rig = rig;
      s.bounds = bounds;
      if (!stream && s.filled && !replace) return;
      for (const name of PORT_ATTRS) {
        if (locs[name] < 0) continue;
        uploadInto(s, name, dataOf(group, name));
      }
      s.count = group.triCount;
      s.filled = true;
    },
    removeStatic(key: string): void {
      const set = sets.get(key);
      if (!set || set.stream) return;
      if (set.vao) gl.deleteVertexArray?.(set.vao);
      for (const buffer of Object.values(set.bufs)) gl.deleteBuffer(buffer);
      sets.delete(key);
    },
    setTerrainRig(rig: RigUniforms | null): void {
      for (const set of sets.values()) if (set.bounds) set.rig = rig;
    },
    uploadCasters(pos: Float32Array, tris: number): void {
      casterTris = tris;
      if (tris === 0) return;
      casterBuf ??= gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, casterBuf);
      const view = pos.subarray(0, tris * 9);
      if (gl.bufferSubData && view.byteLength <= casterCap) {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
      } else if (gl.bufferSubData) {
        const nextCap = Math.max(view.byteLength, casterCap * 2);
        gl.bufferData(gl.ARRAY_BUFFER, nextCap, gl.STREAM_DRAW);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
        casterCap = nextCap;
      } else {
        gl.bufferData(gl.ARRAY_BUFFER, view, gl.STREAM_DRAW);
        casterCap = view.byteLength;
      }
    },
    uploadResidentMesh(id: number, verts: Float32Array, triCount: number): void {
      const existing = residentMeshes.get(id);
      const buf = existing?.buf ?? gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
      residentMeshes.set(id, { buf, triCount });
    },
    removeResidentMesh(id: number): void {
      const existing = residentMeshes.get(id);
      if (!existing) return;
      gl.deleteBuffer(existing.buf);
      residentMeshes.delete(id);
    },
    setResidentInstances(batches: ReadonlyArray<{ id: number; data: Float32Array; count: number }>, rig: RigUniforms | null): void {
      residentRanges.length = 0;
      residentRig = rig;
      if (!meshInstBuf || batches.length === 0) return;
      let totalFloats = 0;
      for (let i = 0; i < batches.length; i++) {
        const b = batches[i];
        const mesh = residentMeshes.get(b.id);
        if (!mesh || b.count <= 0) continue;
        residentRanges.push({ buf: mesh.buf, triCount: mesh.triCount, count: b.count, byteOffset: totalFloats * 4 });
        totalFloats += b.count * 28;
      }
      if (totalFloats === 0) return;
      if (meshInstStaging.length < totalFloats) {
        meshInstStaging = new Float32Array(Math.max(totalFloats, meshInstStaging.length * 2, 28 * 64));
      }
      let off = 0;
      for (let i = 0; i < batches.length; i++) {
        const b = batches[i];
        if (!residentMeshes.has(b.id) || b.count <= 0) continue;
        const len = b.count * 28;
        meshInstStaging.set(b.data.subarray(0, len), off);
        off += len;
      }
      const bytes = totalFloats * 4;
      gl.bindBuffer(gl.ARRAY_BUFFER, meshInstBuf);
      const view = meshInstStaging.subarray(0, totalFloats);
      if (gl.bufferSubData && bytes <= meshInstCap) {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, view);
      } else {
        meshInstCap = Math.max(bytes, meshInstCap * 2, 16384);
        gl.bufferData(gl.ARRAY_BUFFER, meshInstCap, gl.STREAM_DRAW);
        gl.bufferSubData?.(gl.ARRAY_BUFFER, 0, view);
      }
    },
    setShadowLights(count: number): void {
      maxPtShadows = Math.max(1, Math.min(MAX_PT_SHADOWS, count | 0));
    },
    resetStream(): void {
      casterTris = 0;
      residentRanges.length = 0;
      for (const [, s] of sets) {
        if (s.stream) s.count = 0;
      }
    },
    resetStatic(): void {
      for (const [, s] of sets) {
        if (!s.stream) {
          if (s.vao) { gl.deleteVertexArray?.(s.vao); s.vao = null; }
          s.count = 0;
          s.filled = false;
        }
      }
    },
    drawStatic(): void {
      renderShadowPass(false);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      bindShadowUniforms();
      let lastRig: RigUniforms | null | undefined;
      for (const [, s] of sets) {
        if (s.stream || s.count === 0) continue;
        if (s.rig !== lastRig) {
          lastRig = s.rig;
          applyRig(s.rig);
          applyGrade(portProg);
          applyDebugView(portProg);
        }
        drawSet(s);
      }
    },
    drawStream(): void {
      renderShadowPass(true);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      bindShadowUniforms();
      gl.useProgram(portProg);
      // Conservative 2D camera frustum check for static terrain chunks (generous Z range for cliffs/caves).
      const ex = camU.eye[0], ey = camU.eye[1], ez = camU.eye[2];
      const fx = camU.fwd[0], fy = camU.fwd[1], fz = camU.fwd[2];
      const rx = camU.right[0], ry = camU.right[1], rz = camU.right[2];
      const tanX = (camU.hw / Math.max(1, camU.focal)) * 1.15;
      const farLim = camU.far + 120;
      const nearLim = camU.near - 120;
      const chunkVisible = (b: PortTerrainBounds): boolean => {
        const [x0, y0, x1, y1] = b;
        // Test the 8 AABB corners across a generous vertical slab [-80, 140].
        let anyInFront = false;
        let anyWithinFar = false;
        let allLeft = true;
        let allRight = true;
        for (let iz = 0; iz < 2; iz++) {
          const dz = (iz === 0 ? -80 : 140) - ez;
          for (let iy = 0; iy < 2; iy++) {
            const dy = (iy === 0 ? y0 : y1) - ey;
            for (let ix = 0; ix < 2; ix++) {
              const dx = (ix === 0 ? x0 : x1) - ex;
              const z = dx * fx + dy * fy + dz * fz;
              if (z > nearLim) anyInFront = true;
              if (z < farLim) anyWithinFar = true;
              const x = dx * rx + dy * ry + dz * rz;
              const lim = Math.max(z, 1) * tanX + 24;
              if (x >= -lim) allLeft = false;
              if (x <= lim) allRight = false;
            }
          }
        }
        return anyInFront && anyWithinFar && !allLeft && !allRight;
      };
      let lastRig: RigUniforms | null | undefined;
      let lastStateKey = -1;
      // Keep resident surfaces ahead of streaming geometry even when a
      // chunk was inserted after the stream's buffers were created.
      for (const stream of [false, true]) {
        for (const s of sets.values()) {
          if (s.count === 0 || s.stream !== stream) continue;
          if (s.bounds && !chunkVisible(s.bounds)) continue;
          if (s.rig !== lastRig) {
            lastRig = s.rig;
            applyRig(s.rig);
            applyGrade(portProg);
            applyDebugView(portProg);
          }
          const stateKey = (s.stream ? 1 : 0) | (s.bounds ? 2 : 0);
          if (stateKey !== lastStateKey) {
            lastStateKey = stateKey;
            gl.uniform1i(u(portProg, "uScorchCount"), s.stream ? 0 : landScorchCount);
            gl.uniform4f(u(portProg, "uLandWet"), s.bounds ? landWet[0] : 0, landWet[1], landWet[2], s.bounds ? landWet[3] : 0);
            gl.uniform2f(u(portProg, "uWetExtra"), landRain, s.bounds ? 0 : landWet[0]);
          }
          drawSet(s, true);
        }
      }
      if (meshProg && meshInstBuf && residentRanges.length > 0 && gl.drawArraysInstanced && gl.vertexAttribDivisor) {
        disableAttribs();
        applyCam(meshProg);
        applyRig(residentRig ?? lastRig ?? null, meshProg);
        applyGrade(meshProg);
        applyDebugView(meshProg);
        bindShadowUniforms(meshProg);
        gl.useProgram(meshProg);
        gl.uniform1i(u(meshProg, "uScorchCount"), 0);
        gl.uniform4f(u(meshProg, "uLandWet"), 0, landWet[1], landWet[2], 0);
        gl.uniform2f(u(meshProg, "uWetExtra"), landRain, landWet[0]);
        const ml = meshLocs;
        for (const loc of [ml.aPos, ml.aNrm, ml.aCol, ml.aMeshMeta]) {
          if (loc >= 0) gl.enableVertexAttribArray(loc);
        }
        for (const loc of [ml.iRow0, ml.iRow1, ml.iRow2, ml.iStyle, ml.iSway, ml.iMat, ml.iVel]) {
          if (loc >= 0) { gl.enableVertexAttribArray(loc); gl.vertexAttribDivisor(loc, 1); }
        }
        // Whole faces, by their winding: corners tested one by one can disagree, and leave a black patch.
        gl.enable(gl.CULL_FACE);
        for (let bi = 0; bi < residentRanges.length; bi++) {
          const r = residentRanges[bi];
          gl.bindBuffer(gl.ARRAY_BUFFER, meshInstBuf);
          if (ml.iRow0 >= 0) gl.vertexAttribPointer(ml.iRow0, 4, gl.FLOAT, false, 112, r.byteOffset);
          if (ml.iRow1 >= 0) gl.vertexAttribPointer(ml.iRow1, 4, gl.FLOAT, false, 112, r.byteOffset + 16);
          if (ml.iRow2 >= 0) gl.vertexAttribPointer(ml.iRow2, 4, gl.FLOAT, false, 112, r.byteOffset + 32);
          if (ml.iStyle >= 0) gl.vertexAttribPointer(ml.iStyle, 4, gl.FLOAT, false, 112, r.byteOffset + 48);
          if (ml.iSway >= 0) gl.vertexAttribPointer(ml.iSway, 4, gl.FLOAT, false, 112, r.byteOffset + 64);
          if (ml.iMat >= 0) gl.vertexAttribPointer(ml.iMat, 4, gl.FLOAT, false, 112, r.byteOffset + 80);
          if (ml.iVel >= 0) gl.vertexAttribPointer(ml.iVel, 3, gl.FLOAT, false, 112, r.byteOffset + 96);
          gl.bindBuffer(gl.ARRAY_BUFFER, r.buf);
          if (ml.aPos >= 0) gl.vertexAttribPointer(ml.aPos, 3, gl.FLOAT, false, 48, 0);
          if (ml.aNrm >= 0) gl.vertexAttribPointer(ml.aNrm, 3, gl.FLOAT, false, 48, 12);
          if (ml.aCol >= 0) gl.vertexAttribPointer(ml.aCol, 3, gl.FLOAT, false, 48, 24);
          if (ml.aMeshMeta >= 0) gl.vertexAttribPointer(ml.aMeshMeta, 3, gl.FLOAT, false, 48, 36);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, r.triCount * 3, r.count);
          frameDrawCalls++;
        }
        gl.disable(gl.CULL_FACE);
        for (const loc of [ml.aPos, ml.aNrm, ml.aCol, ml.aMeshMeta]) {
          if (loc >= 0) gl.disableVertexAttribArray(loc);
        }
        for (const loc of [ml.iRow0, ml.iRow1, ml.iRow2, ml.iStyle, ml.iSway, ml.iMat, ml.iVel]) {
          if (loc >= 0) { gl.vertexAttribDivisor(loc, 0); gl.disableVertexAttribArray(loc); }
        }
      }
    },
    drawSky(sky: PortSkyUniforms): void {
      gl.useProgram(skyProg);
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      disableAttribs();
      gl.uniform3f(u(skyProg, "uTop"), ...sky.top);
      gl.uniform3f(u(skyProg, "uHor"), ...sky.hor);
      gl.uniform1f(u(skyProg, "uHorY"), Math.max(1, Math.round(size.h * sky.horFrac)));
      gl.uniform1f(u(skyProg, "uH"), size.h);
      gl.uniform1f(u(skyProg, "uDither"), sky.dither);
      if (wantEnhanced) {
        gl.uniform1f(u(skyProg, "uW"), size.w);
        gl.uniform1f(u(skyProg, "uTime"), timeSec);
        gl.uniform3f(u(skyProg, "uSunDir"), ...lastSunDir);
        gl.uniform3f(u(skyProg, "uSunCol"), ...lastSunCol);
        gl.uniform3f(u(skyProg, "uRight"), ...camU.right);
        gl.uniform3f(u(skyProg, "uUp"), ...camU.up);
        gl.uniform3f(u(skyProg, "uFwd"), ...camU.fwd);
        gl.uniform1f(u(skyProg, "uFocal"), camU.focal);
        gl.uniform1f(u(skyProg, "uClouds"), sky.clouds ?? 0);
        gl.uniform1f(u(skyProg, "uRainbow"), sky.rainbow ?? 0);
        frameSky = { top: sky.top, hor: sky.hor, clouds: sky.clouds ?? 0 };
      }
      applyGrade(skyProg);
      applyDebugView(skyProg);
      drawTriArrays(0, 3);
      gl.depthMask(true);
    },
    drawGrass(data, count, version, wind, focus, lod): void {
      if (!enhancedActive || !grassProg || !grassTemplateBuf || !grassTipBuf || !grassInstBuf || count <= 0 || !gl.drawArraysInstanced || !gl.vertexAttribDivisor) return;
      disableAttribs();
      if (version !== grassUploadedVersion || count > grassUploadedCount) {
        grassUploadedVersion = version;
        grassUploadedCount = count;
        gl.bindBuffer(gl.ARRAY_BUFFER, grassInstBuf);
        gl.bufferData(gl.ARRAY_BUFFER, data.subarray(0, count * 6), gl.STATIC_DRAW);
      }
      gl.useProgram(grassProg);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.uniform3f(u(grassProg, "uEye"), ...camU.eye);
      applyPrevCam(grassProg);
      gl.uniform3f(u(grassProg, "uRight"), ...camU.right);
      gl.uniform3f(u(grassProg, "uUp"), ...camU.up);
      gl.uniform3f(u(grassProg, "uFwd"), ...camU.fwd);
      gl.uniform1f(u(grassProg, "uFocal"), camU.focal);
      gl.uniform1f(u(grassProg, "uHw"), camU.hw);
      gl.uniform1f(u(grassProg, "uHh"), camU.hh);
      gl.uniform2f(u(grassProg, "uTaaJitter"), taaJit[0], taaJit[1]);
      gl.uniform1f(u(grassProg, "uNear"), camU.near);
      gl.uniform1f(u(grassProg, "uFar"), camU.far);
      gl.uniform1f(u(grassProg, "uTime"), timeSec);
      gl.uniform1f(u(grassProg, "uWind"), wind);
      gl.uniform3f(u(grassProg, "uFocus"), focus?.[0] ?? 0, focus?.[1] ?? 0, focus?.[2] ?? 0);
      gl.uniform4f(u(grassProg, "uGrassLod"), ...lod);
      gl.uniform1f(u(grassProg, "uFogStart"), fog.start);
      gl.uniform1f(u(grassProg, "uFogEnd"), fog.end);
      gl.uniform3f(u(grassProg, "uFogCol"), ...fog.col);

      const rig = lastRig;
      if (rig) {
        gl.uniform3f(u(grassProg, "uAmbient"), ...rig.ambient);
        gl.uniform3f(u(grassProg, "uGround"), ...rig.ground);
        gl.uniform1f(u(grassProg, "uIndirect"), giLit() ? 1 : 0);
        if (giLit()) applyGiLight(grassProg);
        gl.uniform3f(u(grassProg, "uSunDir"), ...rig.sunDir);
        gl.uniform3f(u(grassProg, "uSunCol"), ...rig.sunCol);
        gl.uniform1f(u(grassProg, "uHasFill"), rig.hasFill);
        gl.uniform3f(u(grassProg, "uFillDir"), ...rig.fillDir);
        gl.uniform3f(u(grassProg, "uFillCol"), ...rig.fillCol);
        const pn = Math.min(16, rig.pts.length);
        gl.uniform1i(u(grassProg, "uPtCount"), pn);
        for (let i = 0; i < pn; i++) {
          gl.uniform3f(u(grassProg, U_PT_POS[i]), ...rig.pts[i].pos);
          gl.uniform3f(u(grassProg, U_PT_COL[i]), ...rig.pts[i].col);
          gl.uniform3f(u(grassProg, U_PT_PRM[i]), ...rig.pts[i].prm);
        }
      } else {
        gl.uniform3f(u(grassProg, "uAmbient"), 1, 1, 1);
        gl.uniform3f(u(grassProg, "uGround"), 0.5, 0.5, 0.5);
        gl.uniform1f(u(grassProg, "uIndirect"), 0);
        gl.uniform3f(u(grassProg, "uSunDir"), 0, 0, 1);
        gl.uniform3f(u(grassProg, "uSunCol"), 0, 0, 0);
        gl.uniform1f(u(grassProg, "uHasFill"), 0);
        gl.uniform1i(u(grassProg, "uPtCount"), 0);
      }

      const wakes = mistU?.clearings ?? [];
      const wn = Math.min(MAX_WAKES, wakes.length);
      gl.uniform1i(u(grassProg, "uWakeCount"), wn);
      for (let i = 0; i < wn; i++) {
        const wk = wakes[i];
        gl.uniform4f(u(grassProg, U_WAKE_POS[i]), wk.x, wk.y, wk.r, wk.strength);
        gl.uniform2f(u(grassProg, U_WAKE_VEL[i]), wk.vx ?? 0, wk.vy ?? 0);
      }

      if (shadowTex) {
        gl.activeTexture(gl.TEXTURE0 + SHADOW_UNIT);
        gl.bindTexture(gl.TEXTURE_2D, shadowTex);
        gl.uniform1i(u(grassProg, "uShadowMap"), SHADOW_UNIT);
        gl.uniform1f(u(grassProg, "uHasShadow"), hasShadow ? 1 : 0);
        gl.uniformMatrix4fv(u(grassProg, "uLightVP"), false, lightVP);
      }
      if (ptShadowTex) {
        gl.activeTexture(gl.TEXTURE0 + 1);
        gl.bindTexture(gl.TEXTURE_2D, ptShadowTex);
        gl.uniform1i(u(grassProg, "uPtShadowMap"), 1);
        applyPtShadows(grassProg);
      }
      gl.activeTexture(gl.TEXTURE0);
      applyGrade(grassProg);
      applyDebugView(grassProg);

      gl.bindBuffer(gl.ARRAY_BUFFER, grassTemplateBuf);
      gl.enableVertexAttribArray(grassLocs.aLocal);
      gl.vertexAttribPointer(grassLocs.aLocal, 3, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(grassLocs.aLocal, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, grassTipBuf);
      gl.enableVertexAttribArray(grassLocs.aTip);
      gl.vertexAttribPointer(grassLocs.aTip, 1, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(grassLocs.aTip, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, grassInstBuf);
      gl.enableVertexAttribArray(grassLocs.aInstPos);
      gl.vertexAttribPointer(grassLocs.aInstPos, 3, gl.FLOAT, false, 24, 0);
      gl.vertexAttribDivisor(grassLocs.aInstPos, 1);

      gl.enableVertexAttribArray(grassLocs.aInstPrm);
      gl.vertexAttribPointer(grassLocs.aInstPrm, 3, gl.FLOAT, false, 24, 12);
      gl.vertexAttribDivisor(grassLocs.aInstPrm, 1);

      frameDrawCalls++;
      gl.drawArraysInstanced(gl.TRIANGLES, 0, GRASS_VERTS, count);
      gl.vertexAttribDivisor(grassLocs.aInstPos, 0);
      gl.vertexAttribDivisor(grassLocs.aInstPrm, 0);
    },
    drawBillboards(items: readonly PortBillboard[]): void {
      if (!enhancedActive || !bbProg || items.length === 0 || triDebugView === 9) return;
      const n = items.length;
      if (n > bbCap) {
        bbCap = Math.max(n, bbCap * 2, 64);
        bbPosArr = new Float32Array(bbCap * 18);
        bbUvArr = new Float32Array(bbCap * 12);
        bbColArr = new Float32Array(bbCap * 24);
        bbGlowArr = new Float32Array(bbCap * 6);
      }
      const rx0 = camU.right[0], ry0 = camU.right[1], rz0 = camU.right[2];
      const ux0 = camU.up[0], uy0 = camU.up[1], uz0 = camU.up[2];
      for (let i = 0; i < n; i++) {
        const b = items[i];
        const rx = rx0 * b.rx, ry = ry0 * b.rx, rz = rz0 * b.rx;
        const ux = ux0 * b.ry, uy = uy0 * b.ry, uz = uz0 * b.ry;
        const x0 = b.x - rx - ux, y0 = b.y - ry - uy, z0 = b.z - rz - uz;
        const x1 = b.x + rx - ux, y1 = b.y + ry - uy, z1 = b.z + rz - uz;
        const x2 = b.x + rx + ux, y2 = b.y + ry + uy, z2 = b.z + rz + uz;
        const x3 = b.x - rx + ux, y3 = b.y - ry + uy, z3 = b.z - rz + uz;
        const po = i * 18, uo = i * 12, co = i * 24, go = i * 6;
        bbPosArr[po] = x0; bbPosArr[po + 1] = y0; bbPosArr[po + 2] = z0;
        bbPosArr[po + 3] = x1; bbPosArr[po + 4] = y1; bbPosArr[po + 5] = z1;
        bbPosArr[po + 6] = x2; bbPosArr[po + 7] = y2; bbPosArr[po + 8] = z2;
        bbPosArr[po + 9] = x0; bbPosArr[po + 10] = y0; bbPosArr[po + 11] = z0;
        bbPosArr[po + 12] = x2; bbPosArr[po + 13] = y2; bbPosArr[po + 14] = z2;
        bbPosArr[po + 15] = x3; bbPosArr[po + 16] = y3; bbPosArr[po + 17] = z3;
        bbUvArr[uo] = -1; bbUvArr[uo + 1] = -1;
        bbUvArr[uo + 2] = 1; bbUvArr[uo + 3] = -1;
        bbUvArr[uo + 4] = 1; bbUvArr[uo + 5] = 1;
        bbUvArr[uo + 6] = -1; bbUvArr[uo + 7] = -1;
        bbUvArr[uo + 8] = 1; bbUvArr[uo + 9] = 1;
        bbUvArr[uo + 10] = -1; bbUvArr[uo + 11] = 1;
        const cr = b.r / 255, cg = b.g / 255, cb = b.b / 255;
        for (let k = 0; k < 6; k++) {
          bbColArr[co + k * 4] = cr;
          bbColArr[co + k * 4 + 1] = cg;
          bbColArr[co + k * 4 + 2] = cb;
          bbColArr[co + k * 4 + 3] = b.a;
          bbGlowArr[go + k] = b.glow;
        }
      }
      disableAttribs();
      gl.useProgram(bbProg);
      gl.uniform3f(u(bbProg, "uEye"), ...camU.eye);
      gl.uniform3f(u(bbProg, "uRight"), ...camU.right);
      gl.uniform3f(u(bbProg, "uUp"), ...camU.up);
      gl.uniform3f(u(bbProg, "uFwd"), ...camU.fwd);
      gl.uniform1f(u(bbProg, "uFocal"), camU.focal);
      gl.uniform1f(u(bbProg, "uHw"), camU.hw);
      gl.uniform1f(u(bbProg, "uHh"), camU.hh);
      gl.uniform2f(u(bbProg, "uTaaJitter"), taaJit[0], taaJit[1]);
      gl.uniform1f(u(bbProg, "uNear"), camU.near);
      gl.uniform1f(u(bbProg, "uFar"), camU.far);

      gl.bindBuffer(gl.ARRAY_BUFFER, bbBufs.pos);
      gl.bufferData(gl.ARRAY_BUFFER, bbPosArr.subarray(0, n * 18), gl.STREAM_DRAW);
      gl.enableVertexAttribArray(bbLocs.aPos);
      gl.vertexAttribPointer(bbLocs.aPos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, bbBufs.uv);
      gl.bufferData(gl.ARRAY_BUFFER, bbUvArr.subarray(0, n * 12), gl.STREAM_DRAW);
      gl.enableVertexAttribArray(bbLocs.aUv);
      gl.vertexAttribPointer(bbLocs.aUv, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, bbBufs.col);
      gl.bufferData(gl.ARRAY_BUFFER, bbColArr.subarray(0, n * 24), gl.STREAM_DRAW);
      gl.enableVertexAttribArray(bbLocs.aCol);
      gl.vertexAttribPointer(bbLocs.aCol, 4, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, bbBufs.glow);
      gl.bufferData(gl.ARRAY_BUFFER, bbGlowArr.subarray(0, n * 6), gl.STREAM_DRAW);
      gl.enableVertexAttribArray(bbLocs.aGlow);
      gl.vertexAttribPointer(bbLocs.aGlow, 1, gl.FLOAT, false, 0, 0);

      // Leave COLOR_ATTACHMENT2 (gNormalTex) untouched by billboards and preserve
      // opaque scene coverage alpha via blendFuncSeparate.
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      drawTriArrays(0, n * 6);
      gl.disable(gl.BLEND);
      gl.depthMask(true);
      gl.drawBuffers(SCENE_BUFS);
    },
    present(post: PortPostUniforms | null, acoustics?: AcousticProbe, onAcoustics?: (probe: AcousticProbe, samples: Uint8Array) => void): void {
      if (!enhancedActive || !blurProg || !aoGiProg || !aoGiBlurProg || !volProg || !volBlurProg || !compProg || !sceneTex || !glowTex || !gNormalTex || !blurAFbo || !blurATex || !blurBFbo || !blurBTex || !aoGiFbo || !aoGiTex || !aoGiBlurFbo || !aoGiBlurTex || !volFbo || !volTex || !volBlurFbo || !volBlurTex || !aoGiHistFbo[0] || !aoGiHistFbo[1] || !aoGiHistTex[0] || !aoGiHistTex[1] || !volHistFbo[0] || !volHistFbo[1] || !volHistTex[0] || !volHistTex[1]) {
        endGpuTimer();
        return;
      }
      disableAttribs();
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);

      const bloomAmt = post?.bloom ?? 0;
      const bloomWide = bloomAmt > 0.005 ? Math.max(0, post?.bloomWide ?? 0) : 0;
      const debugView = post?.debug ?? 0;
      const quality = post?.quality ?? 2;
      lastQuality = quality;
      // 1.35 in extended sRGB is about twice SDR reference white in light.
      const outputPeak = post?.hdrOutput && canHalfFloat() && debugView === 0 ? 1.35 : 1;
      const outputScale = post?.packHdrOutput && debugView === 0 ? 0.5 : 1;
      // Golden-ratio R1 temporal jitter sequence for ~6x effective sample accumulation.
      const jitter = (frameIdx * 0.7548776662) % 1;
      frameIdx++;
      bindBlueNoise();

      sampleAcoustics(acoustics, onAcoustics);

      // Unbind sceneFbo before generating sceneTex mipmaps (only needed when SSGI or glossy SSR runs).
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const dofAmt = debugView === 0 && (auditMute & 32) === 0 && dofProg && dofFinalProg && litFbo && dofAFbo && dofBFbo
        ? Math.max(0, Math.min(1, post?.dofAmt ?? 0)) : 0;
      // A zero distance would hand the shader equal smoothstep edges (undefined).
      const dofOn = dofAmt > 0.01 && (post?.dofDist ?? 0) > 0;
      const upscaling = outW() !== size.w || outH() !== size.h;
      const taaWanted = (!!post?.taa || upscaling) && debugView === 0 && !!(upscaling ? taauProg : taaProg) && !!taaFinishProg && !!litFbo;
      if (taaWanted) ensureTaaHist(outW(), outH());
      const taaOn = taaWanted && !!taaHistFbo[0] && !!taaHistFbo[1];
      // Both finish the frame after the composite, so it leaves vignette and grain to them.
      const toLit = dofOn || taaOn;
      const useSceneMips = quality >= 1 || debugView === 5 || debugView === 6;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, useSceneMips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      if (useSceneMips) gl.generateMipmap(gl.TEXTURE_2D);

      if (depthReduceProg && sceneDepthTex && (quality >= 1 || debugView === 6)) {
        markPass("depth-pyramid");
        gl.useProgram(depthReduceProg);
        gl.uniform1i(u(depthReduceProg, "uSource"), 0);
        let source = sceneDepthTex;
        for (let i = 0; i < DEPTH_BOUNDS_UNITS.length; i++) {
          const scale = 2 ** (i + 1);
          const w = Math.ceil(size.w / scale), h = Math.ceil(size.h / scale);
          if (!depthBounds[i]) {
            const fbo = gl.createFramebuffer();
            const tex = mkTex(w, h, gl.NEAREST);
            gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
            depthBounds[i] = { fbo, tex, w, h };
          }
          const target = depthBounds[i];
          gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
          gl.viewport(0, 0, target.w, target.h);
          gl.bindTexture(gl.TEXTURE_2D, source);
          gl.uniform1i(u(depthReduceProg, "uFromScene"), i === 0 ? 1 : 0);
          drawTriArrays(0, 3);
          source = target.tex;
        }
      }

      markPass("bloom");
      // GI and SSR still use current-frame emissive glow with visible bloom off.
      if (bloomAmt > 0.005 || useSceneMips || debugView === 4 || debugView === 7 || debugView === 8 || debugView === 13) {
        // Horizontal blur: glowTex -> blurAFbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, blurAFbo);
        gl.viewport(0, 0, blurW, blurH);
        gl.useProgram(blurProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, glowTex);
        // Each pass that shrinks the image reads its source from the mip at
        // the target's size, so its taps (spaced in target texels) don't step
        // over glow texels and leave stripes. The glow is twice the bloom size,
        // times the Crisp factor.
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.uniform1i(u(blurProg, "uTex"), 0);
        gl.uniform1f(u(blurProg, "uLod"), Math.log2(fboW / blurW));
        gl.uniform2f(u(blurProg, "uDstSize"), blurW, blurH);
        gl.uniform2f(u(blurProg, "uStep"), 1.0, 0.0);
        drawTriArrays(0, 3);
        gl.uniform1f(u(blurProg, "uLod"), 0);
        // Back to plain filtering: other reads use texture(), which would pick a mip.
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);

        // Vertical blur: blurATex -> blurBFbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, blurBFbo);
        gl.viewport(0, 0, blurW, blurH);
        gl.bindTexture(gl.TEXTURE_2D, blurATex);
        gl.uniform2f(u(blurProg, "uStep"), 0.0, 1.0);
        drawTriArrays(0, 3);

        // Wide bloom: the half-res bloom blurred again at quarter res.
        if (bloomWide > 0.005 && wideAFbo && wideBFbo && wideATex) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, wideAFbo);
          gl.viewport(0, 0, wideW, wideH);
          gl.bindTexture(gl.TEXTURE_2D, blurBTex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.uniform1f(u(blurProg, "uLod"), Math.log2(blurW / wideW));
          gl.uniform2f(u(blurProg, "uDstSize"), wideW, wideH);
          gl.uniform2f(u(blurProg, "uStep"), 1.375, 0.0);
          drawTriArrays(0, 3);
          gl.uniform1f(u(blurProg, "uLod"), 0);
          // GI, SSR and the rays read this as uBloom with texture(): with a mip
          // filter left on they'd land on coarse (or, with wide bloom off, stale) mips.
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.bindFramebuffer(gl.FRAMEBUFFER, wideBFbo);
          gl.bindTexture(gl.TEXTURE_2D, wideATex);
          gl.uniform2f(u(blurProg, "uStep"), 0.0, 1.375);
          drawTriArrays(0, 3);
        }
      }

      // World-space 3D radiance volume injection (High): updates 64x64x24 rolling volume
      // for off-screen water/puddle reflections and wrap-around campfire/torch GI bounce.
      const radVolWant = debugView === 0 || debugView === 5 || debugView === 6 || debugView === 15;
      const radVolActive = quality >= 2 && radVolWant && (auditMute & 128) === 0 && ensureRadVol();
      if (radVolActive && radVolProg && radVolFbo && gl.TEXTURE_3D && gl.framebufferTextureLayer) {
        const readIdx = radVolIdx;
        const writeIdx = 1 - radVolIdx;
        prevRadOrigin[0] = radOrigin[0];
        prevRadOrigin[1] = radOrigin[1];
        prevRadOrigin[2] = radOrigin[2];
        radVolOrigin(camU, radOrigin);
        gl.bindFramebuffer(gl.FRAMEBUFFER, radVolFbo);
        gl.viewport(0, 0, RAD_VOL_W, RAD_VOL_H);
        gl.useProgram(radVolProg);
        gl.activeTexture(gl.TEXTURE0 + RAD_VOL_UNIT);
        gl.bindTexture(gl.TEXTURE_3D, radVolTex[readIdx]);
        gl.uniform1i(u(radVolProg, "uPrevVol"), RAD_VOL_UNIT);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneTex);
        gl.uniform1i(u(radVolProg, "uScene"), 0);
        gl.activeTexture(gl.TEXTURE0 + 1);
        gl.bindTexture(gl.TEXTURE_2D, bloomAmt > 0.005 ? blurATex : glowTex);
        gl.uniform1i(u(radVolProg, "uBloom"), 1);
        gl.activeTexture(gl.TEXTURE0 + 2);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
        gl.uniform1i(u(radVolProg, "uDepthMap"), 2);
        if (ptShadowTex) {
          gl.activeTexture(gl.TEXTURE0 + 3);
          gl.bindTexture(gl.TEXTURE_2D, ptShadowTex);
          gl.uniform1i(u(radVolProg, "uPtShadowMap"), 3);
        }
        gl.uniform3f(u(radVolProg, "uVolOrigin"), radOrigin[0], radOrigin[1], radOrigin[2]);
        gl.uniform3f(u(radVolProg, "uPrevOrigin"), prevRadOrigin[0], prevRadOrigin[1], prevRadOrigin[2]);
        gl.uniform3f(u(radVolProg, "uVoxelStep"), RAD_VOXEL_XY, RAD_VOXEL_XY, RAD_VOXEL_Z);
        gl.uniform3f(u(radVolProg, "uInvExtent"), 1 / RAD_EXTENT_X, 1 / RAD_EXTENT_Y, 1 / RAD_EXTENT_Z);
        gl.uniform1f(u(radVolProg, "uHasPrev"), hasRadVol ? 1 : 0);
        gl.uniform3f(u(radVolProg, "uEye"), camU.eye[0], camU.eye[1], camU.eye[2]);
        gl.uniform3f(u(radVolProg, "uRight"), camU.right[0], camU.right[1], camU.right[2]);
        gl.uniform3f(u(radVolProg, "uUp"), camU.up[0], camU.up[1], camU.up[2]);
        gl.uniform3f(u(radVolProg, "uFwd"), camU.fwd[0], camU.fwd[1], camU.fwd[2]);
        gl.uniform1f(u(radVolProg, "uFocal"), camU.focal);
        gl.uniform1f(u(radVolProg, "uHw"), camU.hw);
        gl.uniform1f(u(radVolProg, "uHh"), camU.hh);
        gl.uniform1f(u(radVolProg, "uNear"), camU.near);
        gl.uniform1f(u(radVolProg, "uFar"), camU.far);
        applyPtShadows(radVolProg);
        const pts = lastRig?.pts ?? [];
        const pn = Math.min(16, pts.length);
        gl.uniform1i(u(radVolProg, "uPtCount"), pn);
        for (let i = 0; i < pn; i++) {
          gl.uniform3f(u(radVolProg, U_PT_POS[i]), ...pts[i].pos);
          gl.uniform3f(u(radVolProg, U_PT_COL[i]), ...pts[i].col);
          gl.uniform3f(u(radVolProg, U_PT_PRM[i]), ...pts[i].prm);
        }
        const sliceLoc = u(radVolProg, "uSlice");
        const dstTex = radVolTex[writeIdx];
        for (let z = 0; z < RAD_VOL_D; z++) {
          gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, dstTex, 0, z);
          gl.uniform1i(sliceLoc, z);
          drawTriArrays(0, 3);
        }
        radVolIdx = writeIdx;
        hasRadVol = true;
      } else {
        hasRadVol = false;
      }

      markPass("ao-gi");
      // Full-res GTAO + SSGI -> aoGiFbo, H bilateral -> aoGiBlurFbo,
      // V bilateral + temporal reprojection resolve -> aoGiHistFbo[writeIdx].
      let activeAoTex: GLTexture = aoGiHistTex[aoHistIdx]!;
      const aoGiRuns = ((debugView === 0 || debugView === 1) && quality >= 1) || debugView === 4 || debugView === 5 || debugView === 13;
      if (aoGiRuns) {
        // Entering or leaving the bent-normal view swaps what the history
        // holds, so neither side blends or bounces the other's data.
        const bentView = debugView === 13;
        if (bentView !== aoHistBent) { hasAoHist = false; aoHistBent = bentView; }
        const readIdx = aoHistIdx;
        const writeIdx = 1 - aoHistIdx;
        gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiFbo);
        gl.viewport(0, 0, aoW, aoH);
        gl.useProgram(aoGiProg);
        gl.uniform1i(u(aoGiProg, "uBlueNoise"), BLUE_NOISE_UNIT);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneTex);
        gl.uniform1i(u(aoGiProg, "uScene"), 0);
        gl.activeTexture(gl.TEXTURE0 + 1);
        gl.bindTexture(gl.TEXTURE_2D, blurBTex);
        gl.uniform1i(u(aoGiProg, "uBloom"), 1);
        gl.activeTexture(gl.TEXTURE0 + 2);
        gl.bindTexture(gl.TEXTURE_2D, gNormalTex);
        gl.uniform1i(u(aoGiProg, "uNormalMap"), 2);
        gl.activeTexture(gl.TEXTURE0 + 3);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
        gl.uniform1i(u(aoGiProg, "uDepthMap"), 3);
        // Second bounce: last frame's resolved GI (unit 4; the pass writes aoGiFbo, not the history).
        gl.activeTexture(gl.TEXTURE0 + 4);
        gl.bindTexture(gl.TEXTURE_2D, aoGiHistTex[readIdx]);
        gl.uniform1i(u(aoGiProg, "uPrevGi"), 4);
        // GI-lit: the scene GI gathers from is already lit by last frame's GI,
        // so light bounces frame to frame and the explicit second bounce is off.
        // Write full indirect light whenever the scene can be GI-lit, even on
        // the frame before it is, so the first GI-lit frame doesn't read a
        // bounce-only buffer as its whole ambient (a dark flash). History of
        // the other kind is dropped rather than blended in.
        const litByGi = !!lastRig && (auditMute & 2) === 0 && debugView !== 13;
        if (litByGi !== aoHistIndirect) { hasAoHist = false; aoHistIndirect = litByGi; }
        // Muting AO in the pass audit changes what the history holds too.
        const noAo = (auditMute & 1) !== 0;
        if (noAo !== aoHistNoAo) { hasAoHist = false; aoHistNoAo = noAo; }
        gl.uniform1f(u(aoGiProg, "uNoAo"), noAo ? 1 : 0);
        gl.uniform1i(u(aoGiProg, "uSlices"), 3);
        bindRadVol(aoGiProg, radVolActive);
        gl.uniform1f(u(aoGiProg, "uBounce"), litByGi || !hasAoHist ? 0 : GI_BOUNCE);
        gl.uniform2f(u(aoGiProg, "uDstSize"), aoW, aoH);
        gl.uniform1f(u(aoGiProg, "uDetailScale"), detailK);
        gl.uniform3f(u(aoGiProg, "uEye"), camU.eye[0], camU.eye[1], camU.eye[2]);
        gl.uniform3f(u(aoGiProg, "uRight"), camU.right[0], camU.right[1], camU.right[2]);
        gl.uniform3f(u(aoGiProg, "uUp"), camU.up[0], camU.up[1], camU.up[2]);
        gl.uniform3f(u(aoGiProg, "uFwd"), camU.fwd[0], camU.fwd[1], camU.fwd[2]);
        gl.uniform1f(u(aoGiProg, "uFocal"), camU.focal);
        gl.uniform1f(u(aoGiProg, "uHw"), camU.hw);
        gl.uniform1f(u(aoGiProg, "uHh"), camU.hh);
        gl.uniform1f(u(aoGiProg, "uFar"), camU.far);
        gl.uniform1f(u(aoGiProg, "uNear"), camU.near);
        gl.uniform1f(u(aoGiProg, "uJitter"), jitter);
        gl.uniform1f(u(aoGiProg, "uGiEnc"), faintEnc());
        gl.uniform1f(u(aoGiProg, "uIndirect"), litByGi ? 1 : 0);
        gl.uniform1f(u(aoGiProg, "uBentView"), debugView === 13 ? 1 : 0);
        gl.uniform1f(u(aoGiProg, "uGiGain"), post?.gi ?? 1);
        if (lastRig) {
          gl.uniform3f(u(aoGiProg, "uAmbient"), ...lastRig.ambient);
          gl.uniform3f(u(aoGiProg, "uGround"), ...lastRig.ground);
        }
        gl.uniform1f(u(aoGiProg, "uSkyOn"), frameSky ? 1 : 0);
        if (frameSky) {
          gl.uniform3f(u(aoGiProg, "uSkyTop"), ...frameSky.top);
          gl.uniform3f(u(aoGiProg, "uSkyHor"), ...frameSky.hor);
          gl.uniform3f(u(aoGiProg, "uSkySunDir"), ...lastSunDir);
          gl.uniform3f(u(aoGiProg, "uSkySunCol"), ...lastSunCol);
        }
        drawTriArrays(0, 3);

        // Separable joint bilateral blur H: aoGiTex -> aoGiBlurFbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiBlurFbo);
        gl.viewport(0, 0, aoW, aoH);
        gl.useProgram(aoGiBlurProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, aoGiTex);
        gl.uniform1i(u(aoGiBlurProg, "uAoGi"), 0);
        gl.activeTexture(gl.TEXTURE0 + 1);
        gl.bindTexture(gl.TEXTURE_2D, aoGiHistTex[readIdx]);
        gl.uniform1i(u(aoGiBlurProg, "uPrevAoGi"), 1);
        gl.activeTexture(gl.TEXTURE0 + 2);
        gl.bindTexture(gl.TEXTURE_2D, gNormalTex);
        gl.uniform1i(u(aoGiBlurProg, "uNormalMap"), 2);
        gl.activeTexture(gl.TEXTURE0 + 3);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
        gl.uniform1i(u(aoGiBlurProg, "uDepthMap"), 3);
        gl.uniform2f(u(aoGiBlurProg, "uDstSize"), aoW, aoH);
        gl.uniform2f(u(aoGiBlurProg, "uStep"), 1.0, 0.0);
        gl.uniform1f(u(aoGiBlurProg, "uNear"), camU.near);
        gl.uniform1f(u(aoGiBlurProg, "uFar"), camU.far);
        gl.uniform1f(u(aoGiBlurProg, "uTemporal"), 0);
        drawTriArrays(0, 3);

        // Separable joint bilateral blur V + temporal reprojection resolve -> aoGiHistFbo[writeIdx]
        gl.bindFramebuffer(gl.FRAMEBUFFER, aoGiHistFbo[writeIdx]);
        gl.viewport(0, 0, aoW, aoH);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, aoGiBlurTex);
        gl.uniform2f(u(aoGiBlurProg, "uStep"), 0.0, 1.0);
        gl.uniform1f(u(aoGiBlurProg, "uTemporal"), hasAoHist ? 1 : 0);
        gl.uniform3f(u(aoGiBlurProg, "uEye"), camU.eye[0], camU.eye[1], camU.eye[2]);
        gl.uniform3f(u(aoGiBlurProg, "uRight"), camU.right[0], camU.right[1], camU.right[2]);
        gl.uniform3f(u(aoGiBlurProg, "uUp"), camU.up[0], camU.up[1], camU.up[2]);
        gl.uniform3f(u(aoGiBlurProg, "uFwd"), camU.fwd[0], camU.fwd[1], camU.fwd[2]);
        gl.uniform1f(u(aoGiBlurProg, "uFocal"), camU.focal);
        gl.uniform1f(u(aoGiBlurProg, "uHw"), camU.hw);
        gl.uniform1f(u(aoGiBlurProg, "uHh"), camU.hh);
        gl.uniform3f(u(aoGiBlurProg, "uPrevEye"), prevCamU.eye[0], prevCamU.eye[1], prevCamU.eye[2]);
        gl.uniform3f(u(aoGiBlurProg, "uPrevRight"), prevCamU.right[0], prevCamU.right[1], prevCamU.right[2]);
        gl.uniform3f(u(aoGiBlurProg, "uPrevUp"), prevCamU.up[0], prevCamU.up[1], prevCamU.up[2]);
        gl.uniform3f(u(aoGiBlurProg, "uPrevFwd"), prevCamU.fwd[0], prevCamU.fwd[1], prevCamU.fwd[2]);
        gl.uniform1f(u(aoGiBlurProg, "uPrevFocal"), prevCamU.focal);
        gl.uniform1f(u(aoGiBlurProg, "uPrevHw"), prevCamU.hw);
        gl.uniform1f(u(aoGiBlurProg, "uPrevHh"), prevCamU.hh);
        gl.activeTexture(gl.TEXTURE0 + 4);
        gl.bindTexture(gl.TEXTURE_2D, prevSceneDepthTex);
        gl.uniform1i(u(aoGiBlurProg, "uPrevDepth"), 4);
        gl.uniform1f(u(aoGiBlurProg, "uHasPrevDepth"), hasPrevDepth ? 1 : 0);
        gl.activeTexture(gl.TEXTURE0 + 5);
        gl.bindTexture(gl.TEXTURE_2D, motionTex);
        gl.uniform1i(u(aoGiBlurProg, "uMotion"), 5);
        // The motion target is only trustworthy once last frame's camera is known.
        gl.uniform1f(u(aoGiBlurProg, "uHasMotion"), hasPrevDepth ? 1 : 0);
        drawTriArrays(0, 3);
        aoHistIdx = writeIdx;
        hasAoHist = true;
        activeAoTex = aoGiHistTex[writeIdx]!;
      } else {
        hasAoHist = false;
      }

      markPass("fog");
      // Half-res interactive 3D volumetric fog & light shafts -> volFbo,
      // H depth blur -> volBlurFbo, V depth blur + temporal reprojection -> volHistFbo[writeIdx].
      let activeVolTex: GLTexture = volHistTex[volHistIdx]!;
      if ((debugView === 0 && quality >= 2) || debugView === 8) {
        const readIdx = volHistIdx;
        const writeIdx = 1 - volHistIdx;
        gl.bindFramebuffer(gl.FRAMEBUFFER, volFbo);
        gl.viewport(0, 0, volW, volH);
        gl.useProgram(volProg);
        gl.uniform1i(u(volProg, "uBlueNoise"), BLUE_NOISE_UNIT);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
        gl.uniform1i(u(volProg, "uDepthMap"), 0);
        if (shadowTex) {
          gl.activeTexture(gl.TEXTURE0 + SHADOW_UNIT);
          gl.bindTexture(gl.TEXTURE_2D, shadowTex);
          gl.uniform1i(u(volProg, "uShadowMap"), SHADOW_UNIT);
        }
        if (ptShadowTex) {
          gl.activeTexture(gl.TEXTURE0 + 2);
          gl.bindTexture(gl.TEXTURE_2D, ptShadowTex);
          gl.uniform1i(u(volProg, "uPtShadowMap"), 2);
        }
        gl.uniform2f(u(volProg, "uDstSize"), volW, volH);
        gl.uniform3f(u(volProg, "uEye"), camU.eye[0], camU.eye[1], camU.eye[2]);
        gl.uniform3f(u(volProg, "uRight"), camU.right[0], camU.right[1], camU.right[2]);
        gl.uniform3f(u(volProg, "uUp"), camU.up[0], camU.up[1], camU.up[2]);
        gl.uniform3f(u(volProg, "uFwd"), camU.fwd[0], camU.fwd[1], camU.fwd[2]);
        gl.uniform1f(u(volProg, "uFocal"), camU.focal);
        gl.uniform1f(u(volProg, "uHw"), camU.hw);
        gl.uniform1f(u(volProg, "uHh"), camU.hh);
        gl.uniform1f(u(volProg, "uNear"), camU.near);
        gl.uniform1f(u(volProg, "uFar"), camU.far);
        gl.uniform1f(u(volProg, "uTime"), timeSec);
        gl.uniform1f(u(volProg, "uJitter"), jitter);
        gl.uniform3f(u(volProg, "uSunDir"), ...lastSunDir);
        gl.uniform3f(u(volProg, "uSunCol"), ...lastSunCol);
        gl.uniform3f(u(volProg, "uAmbient"), ...lastAmbient);
        gl.uniform3f(u(volProg, "uFogCol"), ...fog.col);
        gl.uniform1f(u(volProg, "uHasShadow"), hasShadow ? 1 : 0);
        gl.uniformMatrix4fv(u(volProg, "uLightVP"), false, lightVP);
        applyPtShadows(volProg);
        const vn = Math.min(4, lastVolPts.length);
        gl.uniform1i(u(volProg, "uPtCount"), vn);
        for (let i = 0; i < vn; i++) {
          gl.uniform3f(u(volProg, U_PT_POS[i]), ...lastVolPts[i].pos);
          const [cr, cg, cb] = lastVolPts[i].col, shaft = lastVolPts[i].shaft ?? 1;
          gl.uniform3f(u(volProg, U_PT_COL[i]), cr * shaft, cg * shaft, cb * shaft);
          gl.uniform3f(u(volProg, U_PT_PRM[i]), ...lastVolPts[i].prm);
        }
        gl.uniform1f(u(volProg, "uMistAmt"), mistU ? mistU.amount : 0);
        gl.uniform1i(u(volProg, "uSteps"), volSteps(mistU ? mistU.amount : 0, quality >= 2));
        gl.uniform1f(u(volProg, "uMistTop"), mistU ? mistU.top : 0);
        gl.uniform1f(u(volProg, "uMistDepth"), mistU ? mistU.depth : 14);
        gl.uniform3f(u(volProg, "uMistCol"), ...(mistU ? mistU.col : fog.col));
        gl.uniform1f(u(volProg, "uHaze"), mistU?.haze ?? 0.2);
        gl.uniform1f(u(volProg, "uFogDensity"), mistU?.density ?? 1);
        gl.uniform1f(u(volProg, "uShaftK"), mistU?.shafts ?? 1);
        gl.uniform1f(u(volProg, "uGlowK"), mistU?.glow ?? 1);
        gl.uniform1f(u(volProg, "uVolEnc"), faintEnc());
        const wakes = mistU?.clearings ?? [];
        const wn = Math.min(MAX_WAKES, wakes.length);
        gl.uniform1i(u(volProg, "uWakeCount"), wn);
        for (let i = 0; i < wn; i++) {
          const wk = wakes[i];
          gl.uniform4f(u(volProg, U_WAKE_POS[i]), wk.x, wk.y, wk.r, wk.strength);
          gl.uniform2f(u(volProg, U_WAKE_VEL[i]), wk.vx ?? 0, wk.vy ?? 0);
        }
        if (spotU) {
          gl.uniform1f(u(volProg, "uHasSpot"), 1);
          gl.uniform3f(u(volProg, "uSpotPos"), ...spotU.pos);
          gl.uniform3f(u(volProg, "uSpotDir"), ...spotU.dir);
          gl.uniform1f(u(volProg, "uSpotCos"), spotU.cosHalf);
          gl.uniform1f(u(volProg, "uSpotRange"), spotU.range);
          gl.uniform3f(u(volProg, "uSpotCol"), ...spotU.col);
        } else {
          gl.uniform1f(u(volProg, "uHasSpot"), 0);
        }
        drawTriArrays(0, 3);

        // Separable depth-aware blur H: volTex -> volBlurFbo
        gl.bindFramebuffer(gl.FRAMEBUFFER, volBlurFbo);
        gl.viewport(0, 0, volW, volH);
        gl.useProgram(volBlurProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, volTex);
        gl.uniform1i(u(volBlurProg, "uVol"), 0);
        gl.activeTexture(gl.TEXTURE0 + 1);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
        gl.uniform1i(u(volBlurProg, "uDepthMap"), 1);
        gl.activeTexture(gl.TEXTURE0 + 2);
        gl.bindTexture(gl.TEXTURE_2D, volHistTex[readIdx]);
        gl.uniform1i(u(volBlurProg, "uPrevVol"), 2);
        gl.uniform2f(u(volBlurProg, "uDstSize"), volW, volH);
        gl.uniform2f(u(volBlurProg, "uStep"), 1.0, 0.0);
        gl.uniform1f(u(volBlurProg, "uNear"), camU.near);
        gl.uniform1f(u(volBlurProg, "uFar"), camU.far);
        gl.uniform1f(u(volBlurProg, "uTemporal"), 0);
        drawTriArrays(0, 3);

        // Separable depth-aware blur V + temporal reprojection resolve -> volHistFbo[writeIdx]
        gl.bindFramebuffer(gl.FRAMEBUFFER, volHistFbo[writeIdx]);
        gl.viewport(0, 0, volW, volH);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, volBlurTex);
        gl.uniform2f(u(volBlurProg, "uStep"), 0.0, 1.0);
        gl.uniform1f(u(volBlurProg, "uTemporal"), hasVolHist ? 1 : 0);
        gl.uniform3f(u(volBlurProg, "uEye"), camU.eye[0], camU.eye[1], camU.eye[2]);
        gl.uniform3f(u(volBlurProg, "uRight"), camU.right[0], camU.right[1], camU.right[2]);
        gl.uniform3f(u(volBlurProg, "uUp"), camU.up[0], camU.up[1], camU.up[2]);
        gl.uniform3f(u(volBlurProg, "uFwd"), camU.fwd[0], camU.fwd[1], camU.fwd[2]);
        gl.uniform1f(u(volBlurProg, "uFocal"), camU.focal);
        gl.uniform1f(u(volBlurProg, "uHw"), camU.hw);
        gl.uniform1f(u(volBlurProg, "uHh"), camU.hh);
        gl.uniform3f(u(volBlurProg, "uPrevEye"), prevCamU.eye[0], prevCamU.eye[1], prevCamU.eye[2]);
        gl.uniform3f(u(volBlurProg, "uPrevRight"), prevCamU.right[0], prevCamU.right[1], prevCamU.right[2]);
        gl.uniform3f(u(volBlurProg, "uPrevUp"), prevCamU.up[0], prevCamU.up[1], prevCamU.up[2]);
        gl.uniform3f(u(volBlurProg, "uPrevFwd"), prevCamU.fwd[0], prevCamU.fwd[1], prevCamU.fwd[2]);
        gl.uniform1f(u(volBlurProg, "uPrevFocal"), prevCamU.focal);
        gl.uniform1f(u(volBlurProg, "uPrevHw"), prevCamU.hw);
        gl.uniform1f(u(volBlurProg, "uPrevHh"), prevCamU.hh);
        drawTriArrays(0, 3);
        volHistIdx = writeIdx;
        hasVolHist = true;
        activeVolTex = volHistTex[writeIdx]!;
      } else {
        hasVolHist = false;
      }

      // Project sun direction to screen UV for volumetric god-rays (when sun is in front of camera).
      const sunZ = lastSunDir[0] * camU.fwd[0] + lastSunDir[1] * camU.fwd[1] + lastSunDir[2] * camU.fwd[2];
      const sunLum = lastSunCol[0] * 0.299 + lastSunCol[1] * 0.587 + lastSunCol[2] * 0.114;
      let hasRays = 0;
      let sunU = 0.5, sunV = 0.85;
      if (sunZ > 0.15 && sunLum > 0.12) {
        const sunX = lastSunDir[0] * camU.right[0] + lastSunDir[1] * camU.right[1] + lastSunDir[2] * camU.right[2];
        const sunY = lastSunDir[0] * camU.up[0] + lastSunDir[1] * camU.up[1] + lastSunDir[2] * camU.up[2];
        sunU = 0.5 + (sunX * camU.focal) / (sunZ * Math.max(1, size.w));
        sunV = 0.5 + (sunY * camU.focal) / (sunZ * Math.max(1, size.h));
        if (sunU > -0.4 && sunU < 1.4 && sunV > -0.4 && sunV < 1.4) hasRays = 1;
      }

      markPass("composite");
      // Composite scene + temporal GTAO/SSGI + SSR + temporal volumetric fog + bloom + vignette + grain -> default framebuffer,
      // or, with depth of field or TAA on, the lit frame without vignette and grain -> litFbo, for those passes to finish.
      gl.bindFramebuffer(gl.FRAMEBUFFER, toLit ? litFbo : null);
      gl.viewport(0, 0, size.w, size.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(compProg);
      gl.uniform1i(u(compProg, "uBlueNoise"), BLUE_NOISE_UNIT);
      for (let i = 0; i < DEPTH_BOUNDS_UNITS.length; i++) {
        const unit = DEPTH_BOUNDS_UNITS[i];
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, depthBounds[i]?.tex ?? gNormalTex);
        gl.uniform1i(u(compProg, `uDepthBounds[${i}]`), unit);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneTex);
      gl.uniform1i(u(compProg, "uScene"), 0);
      gl.activeTexture(gl.TEXTURE0 + 1);
      gl.bindTexture(gl.TEXTURE_2D, blurBTex);
      gl.uniform1i(u(compProg, "uBloom"), 1);
      gl.activeTexture(gl.TEXTURE0 + 2);
      gl.bindTexture(gl.TEXTURE_2D, gNormalTex);
      gl.uniform1i(u(compProg, "uNormalMap"), 2);
      gl.activeTexture(gl.TEXTURE0 + 3);
      gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
      gl.uniform1i(u(compProg, "uDepthMap"), 3);
      gl.activeTexture(gl.TEXTURE0 + 4);
      gl.bindTexture(gl.TEXTURE_2D, activeAoTex);
      gl.uniform1i(u(compProg, "uAoGi"), 4);
      gl.activeTexture(gl.TEXTURE0 + 5);
      gl.bindTexture(gl.TEXTURE_2D, activeVolTex);
      gl.uniform1i(u(compProg, "uVol"), 5);
      gl.uniform1f(u(compProg, "uPostBloom"), bloomAmt);
      gl.uniform1f(u(compProg, "uPostVig"), post?.vignette ?? 0);
      gl.uniform1f(u(compProg, "uPostGrain"), post?.grain ?? 0);
      gl.uniform1f(u(compProg, "uPostGrainCell"), post?.grainCell ?? 1);
      gl.uniform1f(u(compProg, "uPostSeed"), post?.seed ?? 0);
      gl.uniform1f(u(compProg, "uHasGodRays"), hasRays);
      gl.uniform2f(u(compProg, "uSunUv"), sunU, sunV);
      gl.uniform1f(u(compProg, "uDebugView"), debugView);
      gl.activeTexture(gl.TEXTURE0 + MOTION_UNIT);
      gl.bindTexture(gl.TEXTURE_2D, motionTex);
      gl.uniform1i(u(compProg, "uMotion"), MOTION_UNIT);
      if (debugView === 11) {
        const wakes = mistU?.clearings ?? [];
        const wn = Math.min(MAX_WAKES, wakes.length);
        gl.uniform1i(u(compProg, "uWakeCount"), wn);
        for (let i = 0; i < wn; i++) {
          const wk = wakes[i];
          gl.uniform4f(u(compProg, U_WAKE_POS[i]), wk.x, wk.y, wk.r, wk.strength);
          gl.uniform2f(u(compProg, U_WAKE_VEL[i]), wk.vx ?? 0, wk.vy ?? 0);
        }
      }
      gl.uniform1f(u(compProg, "uQuality"), quality);
      gl.uniform1f(u(compProg, "uFoam"), post?.foam ?? 0);
      gl.uniform1f(u(compProg, "uFoamTime"), timeSec);
      for (let i = 0; i < 4; i++) gl.uniform4f(u(compProg, U_HEAT[i]), heatHaze[i * 4], heatHaze[i * 4 + 1], heatHaze[i * 4 + 2], heatHaze[i * 4 + 3]);
      gl.uniform1f(u(compProg, "uHdrHighlights"), canHalfFloat() ? 1 : 0);
      gl.uniform1f(u(compProg, "uOutputPeak"), outputPeak);
      gl.uniform1f(u(compProg, "uOutputScale"), outputScale);
      gl.uniform1f(u(compProg, "uDetailScale"), detailK);
      gl.uniform3f(u(compProg, "uEye"), camU.eye[0], camU.eye[1], camU.eye[2]);
      gl.uniform3f(u(compProg, "uRight"), camU.right[0], camU.right[1], camU.right[2]);
      gl.uniform3f(u(compProg, "uUp"), camU.up[0], camU.up[1], camU.up[2]);
      gl.uniform3f(u(compProg, "uFwd"), camU.fwd[0], camU.fwd[1], camU.fwd[2]);
      gl.uniform1f(u(compProg, "uFocal"), camU.focal);
      gl.uniform1f(u(compProg, "uHw"), camU.hw);
      gl.uniform1f(u(compProg, "uHh"), camU.hh);
      gl.uniform1f(u(compProg, "uFar"), camU.far);
      gl.uniform1f(u(compProg, "uNear"), camU.near);
      gl.uniform1f(u(compProg, "uSkipFinish"), toLit ? 1 : 0);
      gl.uniform1f(u(compProg, "uVolEnc"), faintEnc());
      gl.uniform1f(u(compProg, "uGiGain"), post?.gi ?? 1);
      gl.uniform1f(u(compProg, "uGiEnc"), faintEnc());
      gl.uniform1f(u(compProg, "uIndirect"), aoGiRuns && aoHistIndirect ? 1 : 0);
      bindRadVol(compProg, radVolActive);
      gl.uniform1i(u(compProg, "uMute"), auditMute & 95);
      gl.uniform1f(u(compProg, "uSkyOn"), frameSky ? 1 : 0);
      if (frameSky) {
        gl.uniform3f(u(compProg, "uSkyTop"), ...frameSky.top);
        gl.uniform3f(u(compProg, "uSkyHor"), ...frameSky.hor);
        gl.uniform3f(u(compProg, "uSkySunDir"), ...lastSunDir);
        gl.uniform3f(u(compProg, "uSkySunCol"), ...lastSunCol);
        gl.uniform1f(u(compProg, "uSkyTime"), timeSec);
        gl.uniform1f(u(compProg, "uSkyClouds"), frameSky.clouds);
      }
      const ptCount = hasPtShadow ? ptSlots.length : 0;
      gl.uniform1i(u(compProg, "uPtShadowCount"), ptCount);
      for (let i = 0; i < ptCount; i++) {
        const slot = ptSlots[i];
        gl.uniform3f(u(compProg, U_PT_SHADOW_POS[i]), ...slot.pos);
        gl.uniform2f(u(compProg, U_PT_SHADOW_PRM[i]), slot.range, slot.strength);
      }
      gl.activeTexture(gl.TEXTURE0 + 6);
      gl.bindTexture(gl.TEXTURE_2D, bloomWide > 0.005 && wideBTex ? wideBTex : blurBTex);
      gl.uniform1i(u(compProg, "uBloomWide"), 6);
      gl.uniform1f(u(compProg, "uBloomWideK"), bloomWide);
      drawTriArrays(0, 3);

      // The sharp frame the dof passes start from: the lit frame, or TAA's resolve of it.
      let sharpTex = litTex;
      const tp = upscaling ? taauProg : taaProg;
      if (taaOn && tp && litTex) {
        markPass("taa");
        const wr = taaHistIdx ^ 1;
        gl.bindFramebuffer(gl.FRAMEBUFFER, taaHistFbo[wr]);
        gl.viewport(0, 0, outW(), outH());
        gl.useProgram(tp);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, litTex);
        gl.uniform1i(u(tp, "uCur"), 0);
        gl.activeTexture(gl.TEXTURE0 + 1);
        gl.bindTexture(gl.TEXTURE_2D, taaHistTex[taaHistIdx]);
        gl.uniform1i(u(tp, "uHist"), 1);
        gl.activeTexture(gl.TEXTURE0 + 2);
        gl.bindTexture(gl.TEXTURE_2D, motionTex);
        gl.uniform1i(u(tp, "uMotion"), 2);
        gl.activeTexture(gl.TEXTURE0 + 3);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
        gl.uniform1i(u(tp, "uDepthMap"), 3);
        gl.activeTexture(gl.TEXTURE0 + 4);
        gl.bindTexture(gl.TEXTURE_2D, prevSceneDepthTex);
        gl.uniform1i(u(tp, "uPrevDepth"), 4);
        gl.activeTexture(gl.TEXTURE0 + 5);
        gl.bindTexture(gl.TEXTURE_2D, glowTex);
        gl.uniform1i(u(tp, "uGlow"), 5);
        gl.uniform2f(u(tp, "uClip"), camU.near, camU.far);
        gl.uniform2f(u(tp, "uPrevClip"), prevCamU.near, prevCamU.far);
        gl.uniform2f(u(tp, "uDepthJitterDelta"),
          (prevTaaJit[0] - taaJit[0]) * 0.5, (prevTaaJit[1] - taaJit[1]) * 0.5);
        // This frame's scene offset in render pixels (taaJit is in clip units).
        if (upscaling) {
          gl.uniform2f(u(tp, "uJitter"), taaJit[0] * 0.5 * size.w, taaJit[1] * 0.5 * size.h);
          gl.uniform1f(u(tp, "uSampleK"), taauSampleK);
        }
        gl.uniform1f(u(tp, "uHasHist"), hasTaaHist && hasPrevDepth ? 1 : 0);
        gl.uniform1f(u(tp, "uOutputPeak"), outputPeak);
        drawTriArrays(0, 3);
        taaHistIdx = wr;
        hasTaaHist = true;
        sharpTex = taaHistTex[wr];
        if (!dofOn && taaFinishProg) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.viewport(0, 0, outW(), outH());
          gl.useProgram(taaFinishProg);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, sharpTex);
          gl.uniform1i(u(taaFinishProg, "uTex"), 0);
          gl.uniform1f(u(taaFinishProg, "uPostVig"), post?.vignette ?? 0);
          gl.uniform1f(u(taaFinishProg, "uPostGrain"), post?.grain ?? 0);
          gl.uniform1f(u(taaFinishProg, "uPostGrainCell"), post?.grainCell ?? 1);
          gl.uniform1f(u(taaFinishProg, "uPostSeed"), post?.seed ?? 0);
          gl.uniform1f(u(taaFinishProg, "uSharpen"), upscaling ? taauSharpen : 0);
          gl.uniform1f(u(taaFinishProg, "uOutputPeak"), outputPeak);
          gl.uniform1f(u(taaFinishProg, "uOutputScale"), outputScale);
          drawTriArrays(0, 3);
        }
      } else {
        hasTaaHist = false;
      }
      // Save the offset of the frame whose depth will be read next.
      prevTaaJit[0] = taaJit[0];
      prevTaaJit[1] = taaJit[1];
      // Next frame's scene offset (Halton 2,3 over 8 frames, more when upscaling), or none.
      if (taaOn) {
        const [jx, jy] = taaJitter(taaPhase++, taaPhases(upscaling ? outW() / Math.max(1, size.w) : 1));
        taaJit[0] = (2 * jx) / Math.max(1, size.w);
        taaJit[1] = (2 * jy) / Math.max(1, size.h);
      } else {
        taaPhase = 0;
        taaJit[0] = taaJit[1] = 0;
      }

      if (dofOn && dofProg && dofFinalProg && sharpTex && dofATex && dofBTex) {
        markPass("dof");
        const dofDist = post?.dofDist ?? 0;
        // Blur reach, in half-res texels: about the same on screen at any resolution.
        const reach = 0.9 * dofH / 160;
        const dofPass = (fbo: GLFramebuffer | null, src: GLTexture, first: boolean, sx: number, sy: number) => {
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.viewport(0, 0, dofW, dofH);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, src);
          gl.uniform1i(u(dofProg!, "uTex"), 0);
          gl.uniform2f(u(dofProg!, "uStep"), sx, sy);
          gl.uniform1f(u(dofProg!, "uFirst"), first ? 1 : 0);
          drawTriArrays(0, 3);
        };
        gl.useProgram(dofProg);
        gl.activeTexture(gl.TEXTURE0 + 1);
        gl.bindTexture(gl.TEXTURE_2D, sceneDepthTex);
        gl.uniform1i(u(dofProg, "uDepthMap"), 1);
        gl.uniform2f(u(dofProg, "uDstSize"), dofW, dofH);
        gl.uniform1f(u(dofProg, "uNear"), camU.near);
        gl.uniform1f(u(dofProg, "uFar"), camU.far);
        gl.uniform1f(u(dofProg, "uDofDist"), dofDist);
        gl.uniform1f(u(dofProg, "uDofAmt"), dofAmt);
        dofPass(dofAFbo, sharpTex, true, reach, 0);
        dofPass(dofBFbo, dofATex, false, 0, reach);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        // The sharp frame is TAA's history (output size) when TAA ran, else the scene.
        if (taaOn) gl.viewport(0, 0, outW(), outH());
        else gl.viewport(0, 0, size.w, size.h);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(dofFinalProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sharpTex);
        gl.uniform1i(u(dofFinalProg, "uSharp"), 0);
        gl.activeTexture(gl.TEXTURE0 + 2);
        gl.bindTexture(gl.TEXTURE_2D, dofBTex);
        gl.uniform1i(u(dofFinalProg, "uSoft"), 2);
        gl.uniform1i(u(dofFinalProg, "uDepthMap"), 1);
        gl.uniform1f(u(dofFinalProg, "uNear"), camU.near);
        gl.uniform1f(u(dofFinalProg, "uFar"), camU.far);
        gl.uniform1f(u(dofFinalProg, "uDofDist"), dofDist);
        gl.uniform1f(u(dofFinalProg, "uDofAmt"), dofAmt);
        gl.uniform1f(u(dofFinalProg, "uOutputPeak"), outputPeak);
        gl.uniform1f(u(dofFinalProg, "uOutputScale"), outputScale);
        gl.uniform1f(u(dofFinalProg, "uPostVig"), post?.vignette ?? 0);
        gl.uniform1f(u(dofFinalProg, "uPostGrain"), post?.grain ?? 0);
        gl.uniform1f(u(dofFinalProg, "uPostGrainCell"), post?.grainCell ?? 1);
        gl.uniform1f(u(dofFinalProg, "uPostSeed"), post?.seed ?? 0);
        drawTriArrays(0, 3);
      }

      // Snapshot current camera for next frame's temporal reprojection (no array allocations).
      prevCamU.eye[0] = camU.eye[0]; prevCamU.eye[1] = camU.eye[1]; prevCamU.eye[2] = camU.eye[2];
      prevCamU.right[0] = camU.right[0]; prevCamU.right[1] = camU.right[1]; prevCamU.right[2] = camU.right[2];
      prevCamU.up[0] = camU.up[0]; prevCamU.up[1] = camU.up[1]; prevCamU.up[2] = camU.up[2];
      prevCamU.fwd[0] = camU.fwd[0]; prevCamU.fwd[1] = camU.fwd[1]; prevCamU.fwd[2] = camU.fwd[2];
      prevCamU.focal = camU.focal; prevCamU.hw = camU.hw; prevCamU.hh = camU.hh;
      prevCamU.near = camU.near; prevCamU.far = camU.far;

      // Unbind FBO attachments from texture units so next frame has zero FBO feedback loops.
      // Next frame's scene reads this frame's GI only if the pass wrote it
      // (Balanced and High; Low and the views that skip it keep the flat rig).
      giLitReady = aoGiRuns && aoHistIndirect;
      // This frame's depth matches prevCamU from here on: next frame may use it.
      depthFrameDone = true;
      for (let unit = 0; unit <= DEPTH_BOUNDS_UNITS[DEPTH_BOUNDS_UNITS.length - 1]; unit++) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.depthMask(true);
      endGpuTimer();
    },
  };
}
