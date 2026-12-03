type FloatCanvasSettings = CanvasRenderingContext2DSettings & {
  colorType: "float16";
  toneMapping: { mode: "extended" };
};
const settings: FloatCanvasSettings = {
  colorSpace: "srgb",
  colorType: "float16",
  toneMapping: { mode: "extended" },
};

type FloatDrawingBuffer = WebGL2RenderingContext & {
  drawingBufferStorage?: (format: GLenum, width: number, height: number) => void;
};

export function resizeHdrBuffer(gl: FloatDrawingBuffer, width: number, height: number): boolean {
  if (!gl.drawingBufferStorage || !gl.getExtension("EXT_color_buffer_float")) return false;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.drawingBufferStorage(gl.RGBA16F, width, height);
  return gl.getError() === gl.NO_ERROR && gl.drawingBufferWidth === width && gl.drawingBufferHeight === height;
}

let preservesHighlights: boolean | undefined;

/** Verify the same WebGL → Canvas 2D transfer that composites the game and HUD. */
function probeHdrTransfer(): boolean {
  const source = document.createElement("canvas");
  const destination = document.createElement("canvas");
  source.width = source.height = destination.width = destination.height = 1;
  const gl = source.getContext("webgl2", { alpha: true, premultipliedAlpha: false, antialias: false });
  if (!gl) return false;
  try {
    const ctx = destination.getContext("2d", settings);
    if (!ctx || !resizeHdrBuffer(gl, 1, 1)) return false;
    gl.clearBufferfv(gl.COLOR, 0, new Float32Array([1.3, 0.5, 0.25, 1]));
    ctx.drawImage(source, 0, 0);
    const readSettings = { pixelFormat: "rgba-float16" } as const;
    const [red, green] = ctx.getImageData(0, 0, 1, 1, readSettings).data;
    return red > 1.2 && red < 1.4 && green > 0.45 && green < 0.55;
  } catch {
    return false;
  } finally {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

export function createHdrCanvasContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  if (!matchMedia("(dynamic-range: high)").matches ||
      !CSS.supports("dynamic-range-limit", "no-limit")) return null;
  preservesHighlights ??= probeHdrTransfer();
  if (!preservesHighlights) return null;
  try {
    const ctx = canvas.getContext("2d", settings);
    if (ctx) canvas.style.setProperty("dynamic-range-limit", "no-limit");
    return ctx;
  } catch {
    return null;
  }
}
