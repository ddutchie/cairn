"use client";

import { useMemo, type ReactNode } from "react";
import { layoutSlabs, slabFaces, SLAB_DEFAULTS, type Point, type Slab, type SlabOptions } from "@cairn/shared/ui/slabs";
import { cn } from "@/lib/utils";

/** One slab of an `IsoStack`, bottom-up. */
export interface IsoSlab {
  /** Stable key; also set as `data-slab` on the slab's group. */
  id: string;
  /** Top face colour; the sides are this colour shaded toward `--slab-edge`. */
  fill: string;
  /** This slab's thickness, in layout units, where slabs differ (the Today lanes). */
  depth?: number;
  /** Drawn upright in the middle of the top face. */
  glyph?: (slab: Slab) => ReactNode;
  className?: string;
  onClick?: () => void;
}

/** The grey of the `index`th slab from the bottom, from the `--slab-low` and
 *  `--slab-high` theme tokens: dark at the base and lighter going up on both
 *  themes, like the app icon (and the iPhone stack, which shades the same way). */
export function slabGrey(index: number): string {
  const share = Math.round(Math.min(1, index / 4.2) * 100);
  return `color-mix(in srgb, var(--slab-high) ${share}%, var(--slab-low))`;
}

const path = (points: Point[]) => `${points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(" ")}Z`;

/**
 * The Cairn mark as a pile of square slabs seen from above at an angle, like
 * the app icon: each slab narrower than the one below, its two sides shaded,
 * an outline round it. The layout is `shared/ui/slabs.ts`, the same one the
 * iPhone draws its setup stack from, and it is drawn here in that file's units
 * and scaled to `width` px.
 *
 * The top slab gets `is-top`; `busy`, `drop` and a slab's `is-landing` class
 * drive the motion in `globals.css` (`.cairn-stack`), which is off under
 * prefers-reduced-motion.
 */
export function IsoStack({
  slabs,
  total,
  width,
  layout,
  outline = 1,
  dot,
  busy,
  drop,
  label,
  className,
  testId,
}: {
  slabs: readonly IsoSlab[];
  /** Lay the box out for this many slabs (at least `slabs.length`), so a pile
   *  that grows keeps its size and its base stays put. */
  total?: number;
  /** Rendered width in px. */
  width: number;
  /** Overrides for `SLAB_DEFAULTS` (layout units, 176 wide by default). */
  layout?: Partial<Omit<SlabOptions, "width">>;
  /** Outline width in screen px. */
  outline?: number;
  /** An accent dot on the top slab's back corner (something unseen). */
  dot?: boolean;
  busy?: boolean;
  drop?: boolean;
  /** Accessible name; when absent the mark is decorative. */
  label?: string;
  className?: string;
  testId?: string;
}) {
  const opts: SlabOptions = { ...SLAB_DEFAULTS, ...layout };
  const count = slabs.length;
  const boxFor = Math.max(count, total ?? 0);
  const depthKey = slabs.map((s) => s.depth ?? "").join(",");
  const placed = useMemo(
    () => layoutSlabs(count, boxFor, opts, slabs.map((s) => s.depth ?? opts.depth)),
    // depthKey stands in for the slabs' thickness; the options are plain numbers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [depthKey, count, boxFor, opts.width, opts.base, opts.taper, opts.depth, opts.squash],
  );
  if (count === 0 || placed.slabs.length === 0) return null;

  const scale = width / opts.width;
  const stroke = outline / scale;
  const pad = stroke;
  const bottom = placed.slabs[0];
  // The pile's shadow: the bottom slab's footprint on the ground, nudged down
  // and to the right (light from the upper left, as on the app icon), so it
  // shows as a sliver along the base in the same isometric angle.
  const shadowDx = bottom.w * 0.05;
  const shadowDy = bottom.h * 0.12;
  const vbH = placed.height + pad * 2 + shadowDy;
  const height = vbH * scale;
  const top = placed.slabs[placed.slabs.length - 1];
  const shade = (pct: number, face: string) => `color-mix(in srgb, var(--slab-edge) ${pct}%, ${face})`;

  return (
    <svg
      viewBox={`0 ${-pad} ${opts.width} ${vbH}`}
      width={width}
      height={Math.round(height * 100) / 100}
      className={cn("cairn-stack shrink-0 overflow-visible", busy && "is-busy", drop && "is-drop", className)}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-testid={testId}
    >
      <path
        className="cairn-ground"
        d={path(groundDiamond(bottom, shadowDx, shadowDy))}
        fill="color-mix(in srgb, black 22%, transparent)"
      />
      {placed.slabs.map((g, i) => {
        const slab = slabs[i];
        const f = slabFaces(g);
        const isTop = g === top;
        return (
          <g
            key={slab.id}
            data-slab={slab.id}
            className={cn("cairn-slab", isTop && "is-top", slab.onClick && "cursor-pointer transition-[filter] hover:brightness-125", slab.className)}
            style={drop ? { animationDelay: `${i * 110}ms` } : undefined}
            onClick={slab.onClick}
          >
            <path d={path(f.left)} fill={shade(22, slab.fill)} />
            <path d={path(f.right)} fill={shade(42, slab.fill)} />
            <path d={path(f.top)} fill={slab.fill} />
            {isTop && <path className="cairn-shine" d={path(f.top)} fill="color-mix(in srgb, white 55%, transparent)" opacity={0} />}
            <path d={path(f.outline)} fill="none" stroke="var(--slab-edge)" strokeWidth={stroke} strokeLinejoin="round" />
            {slab.glyph?.(g)}
            {isTop && dot && (
              <circle
                cx={g.cx + g.w * 0.3}
                cy={g.cy - g.h * 0.3}
                r={Math.max(2.4 / scale, g.w * 0.16)}
                fill="var(--accent)"
                stroke="var(--background)"
                strokeWidth={1.2 / scale}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** The diamond a slab stands on, moved by (dx, dy). */
function groundDiamond(s: Slab, dx: number, dy: number): Point[] {
  const x = s.cx + dx;
  const y = s.cy + s.depth + dy;
  return [
    { x: x - s.w / 2, y },
    { x, y: y - s.h / 2 },
    { x: x + s.w / 2, y },
    { x, y: y + s.h / 2 },
  ];
}

/** A four-point sparkle, the mark on the app icon's top slab. */
export function sparklePath(cx: number, cy: number, k: number): string {
  const j = k * 0.28;
  return `M${cx} ${cy - k} L${cx + j} ${cy - j} L${cx + k} ${cy} L${cx + j} ${cy + j} L${cx} ${cy + k} L${cx - j} ${cy + j} L${cx - k} ${cy} L${cx - j} ${cy - j}Z`;
}
