import type { CamUniforms } from "./types";

export const SUN_SHADOW_SIZE = 1024;
export const SUN_SHADOW_SIZE_HIGH = 2048;

/** Build column-major orthographic light VP matrix centered on the camera's visible ground focus. */
export function buildLightVP(
  cam: Pick<CamUniforms, "eye" | "fwd">,
  sunDir: [number, number, number],
  out: Float32Array,
  shadowSize = SUN_SHADOW_SIZE,
): void {
  // Light forward points FROM light toward scene (-sunDir).
  const fx = -sunDir[0], fy = -sunDir[1], fz = -sunDir[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  const zx = -fx / fl, zy = -fy / fl, zz = -fz / fl; // +Z points toward light (RH)
  const upX = Math.abs(zz) > 0.92 ? 0 : 0;
  const upY = Math.abs(zz) > 0.92 ? 1 : 0;
  const upZ = Math.abs(zz) > 0.92 ? 0 : 1;
  let rx = upY * zz - upZ * zy, ry = upZ * zx - upX * zz, rz = upX * zy - upY * zx;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;
  const ux = zy * rz - zz * ry, uy = zz * rx - zx * rz, uz = zx * ry - zy * rx;

  // Focus box on the camera's ground intersection (top-down / 3/4 views) so shadows
  // cover the entire screen from foreground to upper horizon without fading out.
  const focusDist = cam.fwd[2] < -0.05
    ? Math.max(140, Math.min(290, cam.eye[2] / Math.max(0.25, -cam.fwd[2])))
    : 180;
  const cx = cam.eye[0] + cam.fwd[0] * focusDist;
  const cy = cam.eye[1] + cam.fwd[1] * focusDist;
  const cz = cam.eye[2] + cam.fwd[2] * focusDist;
  const half = 320;
  const halfZ = 340;
  const invH = 1 / half;
  const invZ = 1 / halfZ;

  // Snap center to shadow texel grid to prevent shimmering while camera moves.
  const texelWorld = (2 * half) / shadowSize;
  const tx = -Math.round((rx * cx + ry * cy + rz * cz) / texelWorld) * texelWorld;
  const ty = -Math.round((ux * cx + uy * cy + uz * cz) / texelWorld) * texelWorld;
  const tz = -(zx * cx + zy * cy + zz * cz);

  // Column-major 4x4: clip = M * world
  out[0] = rx * invH;  out[1] = ux * invH;  out[2] = -zx * invZ; out[3] = 0;
  out[4] = ry * invH;  out[5] = uy * invH;  out[6] = -zy * invZ; out[7] = 0;
  out[8] = rz * invH;  out[9] = uz * invH;  out[10] = -zz * invZ; out[11] = 0;
  out[12] = tx * invH; out[13] = ty * invH; out[14] = -tz * invZ; out[15] = 1;
}
