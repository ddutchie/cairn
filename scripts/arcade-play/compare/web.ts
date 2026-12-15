import { diffCpuGpu } from "@cairn/shared/arcade/gpu/compare";
import { createCanvasBackend, gpuNote, gpuPath } from "@app/components/arcade/pixel/canvas-backend";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { setArcadeFx, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { setupFireCapture } from "../games";

export async function capture(spec: { width: number; height: number; fx: ArcadeFx; captureTicks: number;
  captureWeather?: LittleFireSim["weather"]; captureScene: Parameters<typeof setupFireCapture>[3] }, frames: number) {
  setArcadeFx(spec.fx);
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  const sim = new LittleFireSim({ width: spec.width, height: spec.height, projects: [], hud: NO_HUD, best: 0, inputMode: "touch" });
  setupFireCapture(sim, spec.width, spec.height, spec.captureScene, spec.captureTicks, spec.captureWeather);
  const renderer = new LittleFireRenderer(createCanvasBackend(canvas, { gpu3D: true, shaderTimeSeconds: sim.t / 60 }), sim);
  for (let i = 0; i < frames; i++) {
    await new Promise(requestAnimationFrame);
    renderer.draw(0, true);
  }
  if (gpuPath() !== "gpu") throw new Error(gpuNote());
  return { png: canvas.toDataURL(), ...renderer.captureState(), width: canvas.width, height: canvas.height };
}

// Decode both PNGs through the same sRGB canvas before measuring channel errors.
export async function compare(web: string, metal: string) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const images = await Promise.all([web, metal].map(async src => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return image;
  }));
  const { width, height } = images[0];
  canvas.width = width * 2;
  canvas.height = height;
  const [a, b] = images.map((image, i) => {
    ctx.drawImage(image, i * width, 0);
    return ctx.getImageData(i * width, 0, width, height).data;
  });
  return { pair: canvas.toDataURL(), diff: diffCpuGpu(new Uint32Array(a.buffer), new Uint8Array(b.buffer), width, height) };
}
