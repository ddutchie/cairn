import { lerpHex } from "../pixel/kinds";
import { makeModel } from "../pixel/models";
import { buildRig, HUMANOID_PARTS, QUAD_PARTS } from "../pixel/rig";
import type { caveBossFor } from "./cave-boss";

type Profile = ReturnType<typeof caveBossFor>;
type Material = "body" | "trim" | "core" | "shadow";
type Volume = {
  part: number;
  material: Material;
  center: [number, number, number];
  radius: [number, number, number];
  rounded: boolean;
};

function volume(part: number, material: Material, x: number, y: number, z: number,
  rx: number, ry: number, rz: number, rounded = false): Volume {
  return { part, material, center: [x, y, z], radius: [rx, ry, rz], rounded };
}

const silhouettes: Record<Profile["move"], Volume[]> = {
  slam: [
    volume(1, "shadow", -5, -1, 3, 3, 4, 3), volume(2, "shadow", 5, -1, 3, 3, 4, 3),
    volume(0, "body", 0, 0, 11, 8, 5, 7, true),
    volume(0, "trim", 0, -4, 14, 6, 2, 3, true),
    volume(0, "core", 0, -6, 13, 1, 0, 2),
    volume(3, "body", 0, -1, 20, 5, 4, 4, true),
    volume(3, "trim", -4, 0, 23, 2, 2, 2, true), volume(3, "trim", 4, 0, 23, 2, 2, 2, true),
    volume(3, "shadow", 0, -5, 20, 4, 0, 2),
    volume(3, "core", -2, -5, 20, 1, 0, 0), volume(3, "core", 2, -5, 20, 1, 0, 0),
    volume(4, "body", -9, 0, 12, 4, 4, 5, true), volume(5, "body", 9, 0, 12, 4, 4, 5, true),
    volume(4, "trim", -10, -2, 7, 3, 3, 3, true), volume(5, "trim", 10, -2, 7, 3, 3, 3, true),
    volume(4, "body", -8, -4, 8, 1, 1, 2, true), volume(5, "body", 8, -4, 8, 1, 1, 2, true),
  ],
  line: [
    volume(1, "shadow", -4, 0, 4, 3, 5, 4), volume(2, "shadow", 4, 0, 4, 3, 5, 4),
    volume(0, "body", 0, 0, 12, 7, 6, 7),
    volume(0, "trim", 0, -5, 13, 6, 1, 5),
    volume(0, "core", 0, -7, 14, 1, 0, 1),
    volume(3, "shadow", 0, -4, 18, 4, 4, 3),
    volume(3, "trim", -4, -3, 21, 2, 2, 3, true), volume(3, "trim", 4, -3, 21, 2, 2, 3, true),
    volume(3, "core", -2, -8, 18, 1, 0, 0), volume(3, "core", 2, -8, 18, 1, 0, 0),
    volume(4, "trim", -10, 0, 15, 5, 5, 4, true), volume(5, "trim", 10, 0, 15, 5, 5, 4, true),
    volume(4, "body", -10, -4, 11, 3, 5, 3, true), volume(5, "body", 10, -4, 11, 3, 5, 3, true),
    volume(4, "trim", -10, -8, 10, 2, 3, 2, true), volume(5, "trim", 10, -8, 10, 2, 3, 2, true),
    volume(4, "shadow", -8, -8, 10, 1, 1, 1, true), volume(5, "shadow", 8, -8, 10, 1, 1, 1, true),
  ],
  mark: [
    volume(0, "shadow", 0, 1, 7, 7, 4, 5, true),
    volume(0, "body", 0, 0, 12, 5, 3, 8, true),
    volume(3, "trim", 0, 0, 21, 4, 4, 6, true),
    volume(3, "shadow", 0, -3, 20, 3, 1, 3),
    volume(3, "trim", 0, 0, 26, 2, 2, 2, true),
    volume(3, "core", -1, -5, 20, 0, 0, 1), volume(3, "core", 1, -5, 20, 0, 0, 1),
    volume(4, "body", -6, 0, 15, 2, 2, 5, true), volume(5, "body", 6, 0, 15, 2, 2, 5, true),
    volume(5, "shadow", 9, -2, 13, 0, 1, 11),
    volume(5, "trim", 9, -2, 24, 3, 3, 4, true),
    volume(5, "core", 9, -4, 24, 1, 2, 2, true),
  ],
  ring: [
    volume(0, "body", 0, 0, 9, 6, 10, 5, true),
    volume(1, "body", -4, -5, 5, 1, 2, 4, true), volume(2, "body", 4, -5, 5, 1, 2, 4, true),
    volume(3, "body", -4, 5, 5, 1, 2, 4, true), volume(4, "body", 4, 5, 5, 1, 2, 4, true),
    volume(1, "shadow", -4, -6, 1, 1, 1, 1, true), volume(2, "shadow", 4, -6, 1, 1, 1, 1, true),
    volume(3, "shadow", -4, 4, 1, 1, 1, 1, true), volume(4, "shadow", 4, 4, 1, 1, 1, 1, true),
    volume(5, "trim", 0, -7, 10, 4, 5, 4, true),
    volume(5, "body", 0, -10, 8, 3, 2, 2),
    volume(5, "core", -2, -11, 10, 0, 1, 1), volume(5, "core", 2, -11, 10, 0, 1, 1),
    volume(0, "trim", 0, -3, 14, 3, 3, 4, true), volume(0, "trim", 0, 3, 13, 3, 3, 4, true),
    volume(5, "trim", -3, -6, 13, 1, 2, 3, true), volume(5, "trim", 3, -6, 13, 1, 2, 3, true),
    volume(6, "body", 0, 10, 7, 2, 2, 2, true),
    volume(6, "trim", 0, 11, 9, 1, 1, 2, true),
  ],
  cross: [
    volume(0, "body", 0, 0, 15, 6, 5, 8, true),
    volume(0, "trim", 0, 0, 24, 2, 2, 3, true),
    volume(0, "shadow", 0, -4, 15, 5, 2, 4, true),
    volume(0, "core", 0, -6, 15, 3, 1, 3, true),
    volume(0, "shadow", 0, -7, 15, 1, 0, 2),
    volume(0, "trim", -5, 0, 23, 2, 2, 3, true), volume(0, "trim", 5, 0, 23, 2, 2, 3, true),
    volume(0, "trim", 0, 0, 5, 3, 3, 3, true),
    volume(0, "core", 0, -2, 4, 1, 1, 1, true),
    volume(4, "trim", -11, 0, 16, 3, 2, 7, true), volume(5, "trim", 11, 0, 16, 3, 2, 7, true),
    volume(4, "body", -11, -1, 16, 2, 1, 3, true), volume(5, "body", 11, -1, 16, 2, 1, 3, true),
  ],
};

export function buildCaveBossRig(boss: Profile) {
  const volumes = silhouettes[boss.move];
  const w = 31, d = 25, h = 29;
  const material: Record<Material, string> = {
    body: lerpHex("#1c1723", boss.color, 0.13),
    trim: lerpHex("#35232d", boss.color, 0.38),
    core: lerpHex(boss.color, "#ffffff", 0.66),
    shadow: lerpHex("#100f19", boss.color, 0.08),
  };
  const voxels: (Volume | undefined)[] = Array(w * d * h);
  const index = (x: number, y: number, z: number) => (z * d + y) * w + x;
  for (let z = 0; z < h; z++) {
    for (let y = 0; y < d; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - 15, dy = y - 12;
        for (const v of volumes) {
          const [cx, cy, cz] = v.center, [rx, ry, rz] = v.radius;
          const ax = Math.abs(dx - cx), ay = Math.abs(dy - cy), az = Math.abs(z - cz);
          if (ax > rx || ay > ry || az > rz) continue;
          // Clip the outer corners in stepped planes, matching the blocky
          // silhouettes of the hero and ordinary enemies.
          if (v.rounded && (ax / rx + ay / ry + az / rz > 2.35)) continue;
          voxels[index(x, y, z)] = v;
        }
      }
    }
  }
  const model = makeModel(w, d, h, (x, y, z) => {
    const voxel = voxels[index(x, y, z)];
    return voxel ? material[voxel.material] : null;
  });
  const scale = boss.move === "ring" ? 1.65 : 1.38;
  // Attach arms at the torso seam, independent of fist, armor or staff bounds.
  const shoulder = boss.move === "mark" ? { x: 5, z: 17 } :
    boss.move === "cross" ? { x: 10, z: 16 } : { x: 7.5, z: 15.5 };
  const parts = boss.move === "ring" ? QUAD_PARTS : HUMANOID_PARTS.map((part, i) =>
    i === 4 || i === 5
      ? { ...part, pivot: [(i === 4 ? -1 : 1) * shoulder.x * scale, 0, shoulder.z * scale] as [number, number, number] }
      : part);

  return buildRig(model, parts, (x, y, z) => x < 0 || x >= w || y < 0 || y >= d ? -1 :
    voxels[index(x, y, z)]?.part ?? -1, scale, true, true);
}
