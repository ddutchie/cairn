/**
 * Cross-fades between held poses: when what drives a character's pose changes
 * (a foe collapsing, a boss gathering a blow), ease from where it was to the
 * new pose over a few ticks instead of snapping. Remembered per character
 * object, so something drawn from a fresh object each frame simply snaps.
 */
import type { RigPose } from "./rig";

interface Fade { key: string | null; from: RigPose | null; at: number; ticks: number; last: RigPose | null; seen: number }
const fades = new WeakMap<object, Fade>();

/** Ticks a state change eases over unless it says otherwise. */
export const STATE_BLEND = 6;

/**
 * The pose to draw for `who` this tick: `pose` (already in state `key`, or
 * none), eased in from the last drawn pose when `key` changed. `blend` is the
 * ease for entering `key` (0 snaps, for a tell that must start on the beat);
 * leaving a state always takes `STATE_BLEND`.
 */
export function fadePose(who: object, key: string | null, pose: RigPose, now: number, blend = STATE_BLEND): RigPose {
  let fade = fades.get(who);
  // Time ran back (a viewer reopening an entry restarts its clock): start clean, not from a pose of before.
  if (!fade || now < fade.seen) {
    fade = { key, from: null, at: now, ticks: 0, last: null, seen: now };
    fades.set(who, fade);
  } else if (fade.key !== key) {
    fade.from = fade.last;
    fade.key = key;
    fade.at = now;
    fade.ticks = key === null ? STATE_BLEND : blend;
  }
  const k = fade.from && fade.ticks > 0 ? (now - fade.at) / fade.ticks : 1;
  const out = k < 1 && fade.from ? blendPose(fade.from, pose, Math.max(0, k)) : pose;
  if (k >= 1) fade.from = null;
  // Poses are rebuilt fresh every draw, so with no fade in flight the
  // reference is safe to keep; clone only while blending toward `from`.
  fade.last = fade.from ? clonePose(out) : out;
  fade.seen = now;
  return out;
}

function clonePose(p: RigPose): RigPose {
  return { lift: p.lift, parts: p.parts.map(q => ({ pitch: q.pitch, roll: q.roll, yaw: q.yaw })), held: p.held };
}

/** `a` toward `b` by `t` (0..1), eased, joint by joint. */
export function blendPose(a: RigPose, b: RigPose, t: number): RigPose {
  const u = t * t * (3 - 2 * t);
  const lerp = (x: number, y: number) => x + (y - x) * u;
  return {
    lift: lerp(a.lift, b.lift),
    held: b.held,
    parts: b.parts.map((q, i) => {
      const p = a.parts[i] ?? q;
      return { pitch: lerp(p.pitch, q.pitch), roll: lerp(p.roll, q.roll), yaw: lerp(p.yaw, q.yaw) };
    }),
  };
}
