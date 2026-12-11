"use client";

/**
 * The dots inside the voice pill, drawn on a canvas. The animation itself is
 * shared with the iPhone app (shared/voice/pill.ts).
 */
import React, { useEffect, useRef } from "react";
import { createCssVarReader } from "@/lib/viz/color";
import { easeLevel, PILL_OFF, PILL_ROWS, pillDots, pillGrid, type PillMood } from "../../../shared/voice/pill";

export function VoicePill({ mood, level }: { mood: PillMood; level: () => number }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    let dots = new Float32Array(0);
    let eased = 0;
    let frame = 0;
    const draw = (ms: number) => {
      eased = easeLevel(eased, level());
      const { clientWidth: width, clientHeight: height } = canvas;
      const scale = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      const { step, cols, left } = pillGrid(width, height);
      if (dots.length !== cols * PILL_ROWS) dots = new Float32Array(cols * PILL_ROWS);
      pillDots(mood, still ? 1.3 : ms / 1000, still ? 0.5 : eased, cols, dots);
      const colour = createCssVarReader();
      const plain = colour("--voice-pill-dot");
      // color-mix() comes back unresolved from a custom property, so let the element resolve it.
      const mine = getComputedStyle(canvas).color;
      ctx.clearRect(0, 0, width, height);
      for (let col = 0; col < cols; col++) {
        for (let row = 0; row < PILL_ROWS; row++) {
          const bright = dots[col * PILL_ROWS + row]!;
          // The user's own voice shows in the accent colour.
          ctx.fillStyle = mood === "you" && bright > PILL_OFF ? mine : plain;
          ctx.globalAlpha = bright;
          ctx.beginPath();
          ctx.arc(left + col * step, step / 2 + row * step, step * 0.28, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
      if (!still) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [mood, level]);

  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full text-[var(--voice-pill-you)]" />;
}
