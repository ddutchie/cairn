/**
 * Browser / Electron W3C Gamepad API poller for Cairn Desktop (Windows, macOS, Linux).
 * Maps standard-layout controllers (Xbox, PlayStation, Switch Pro, MFi) onto
 * `PixelGame`'s analog stick (`stick`) and action keys (`key`), and notifies
 * the host whenever controller input is active so HUD prompts switch automatically.
 */

export interface GamepadSink {
  key(code: string, down: boolean): void;
  stick?(x: number, y: number): void;
  onActive?(): void;
}

/** Standard W3C Gamepad button index -> DOM key code. */
const BUTTON_MAP: readonly (readonly [number, string])[] = [
  [0, "Space"],      // A / Cross (Attack / Confirm)
  [1, "Escape"],     // B / Circle (Back / Cancel)
  [2, "KeyE"],       // X / Square (Interact)
  [3, "KeyC"],       // Y / Triangle (Hero / Gear / Camp sheet)
  [4, "TabPrev"],    // LB / L1 (Previous tab)
  [5, "Tab"],        // RB / R1 (Next tab)
  [6, "KeyV"],       // LT / L2 (Valhalla toggle)
  [7, "Space"],      // RT / R2 (Attack / Confirm)
  [8, "KeyM"],       // Back / View / Share (Map)
  [9, "KeyG"],       // Start / Menu (Graphics & Exit Cavern)
  [12, "ArrowUp"],   // D-Pad Up
  [13, "ArrowDown"], // D-Pad Down
  [14, "ArrowLeft"], // D-Pad Left
  [15, "ArrowRight"],// D-Pad Right
];

export interface RumblePulse {
  delayMs: number;
  intensity: number;
  sharpness: number;
  durationMs: number;
}

let pendingRumbleTimers: ReturnType<typeof setTimeout>[] = [];

function clearPendingRumble(): void {
  for (const timer of pendingRumbleTimers) clearTimeout(timer);
  pendingRumbleTimers = [];
}

/** Play haptic pulses on the first connected gamepad that exposes `vibrationActuator`. */
export function rumbleGamepad(pulses: readonly RumblePulse[]): void {
  clearPendingRumble();
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return;
  let actuator: { playEffect?: (type: string, params: Record<string, number>) => Promise<unknown> } | undefined;
  for (const candidate of navigator.getGamepads()) {
    if (candidate && candidate.connected) {
      actuator = (candidate as Gamepad & { vibrationActuator?: typeof actuator }).vibrationActuator;
      if (actuator?.playEffect) break;
    }
  }
  const play = actuator?.playEffect?.bind(actuator);
  if (!play) return;
  for (const p of pulses) {
    const strong = Math.max(0, Math.min(1, p.intensity * (1 - p.sharpness * 0.45)));
    const weak = Math.max(0, Math.min(1, p.intensity * (0.35 + p.sharpness * 0.65)));
    const trigger = () => {
      void play("dual-rumble", {
        startDelay: 0,
        duration: p.durationMs,
        weakMagnitude: weak,
        strongMagnitude: strong,
      }).catch(() => {});
    };
    if (p.delayMs <= 0) {
      trigger();
    } else {
      pendingRumbleTimers.push(setTimeout(trigger, p.delayMs));
    }
  }
}

export interface GamepadPoller {
  poll(paused: boolean): void;
  reset(): void;
}

export function createGamepadPoller(sink: GamepadSink): GamepadPoller {
  const heldCodes = new Set<string>();
  let stickActive = false;

  function releaseAll(): void {
    for (const code of heldCodes) sink.key(code, false);
    heldCodes.clear();
    if (stickActive) {
      stickActive = false;
      sink.stick?.(0, 0);
    }
  }

  return {
    poll(paused: boolean): void {
      if (paused || typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") {
        if (heldCodes.size > 0 || stickActive) releaseAll();
        return;
      }
      const pads = navigator.getGamepads();
      let pad: Gamepad | null = null;
      for (const candidate of pads) {
        if (candidate && candidate.connected) {
          pad = candidate;
          break;
        }
      }
      if (!pad) {
        if (heldCodes.size > 0 || stickActive) releaseAll();
        return;
      }

      // Compute which logical key codes are currently pressed across all mapped buttons
      // (multiple buttons like A+RT or LB+RB may share a code).
      const nextCodes = new Set<string>();
      for (const [index, code] of BUTTON_MAP) {
        const btn = pad.buttons[index];
        if (btn && (btn.pressed || btn.value > 0.35)) nextCodes.add(code);
      }

      let anyNewPress = false;
      for (const code of nextCodes) {
        if (!heldCodes.has(code)) {
          anyNewPress = true;
          break;
        }
      }
      const sx = pad.axes[0] ?? 0;
      const sy = -(pad.axes[1] ?? 0);
      const mag = Math.hypot(sx, sy);
      if (anyNewPress || mag > 0.2) {
        sink.onActive?.();
      }

      for (const code of nextCodes) {
        if (!heldCodes.has(code)) {
          heldCodes.add(code);
          sink.key(code, true);
        }
      }
      for (const code of Array.from(heldCodes)) {
        if (!nextCodes.has(code)) {
          heldCodes.delete(code);
          sink.key(code, false);
        }
      }

      // Left thumbstick: W3C Gamepad Y axis is +down, sim expects +up.
      if (mag > 0.14) {
        stickActive = true;
        sink.stick?.(sx, sy);
      } else if (stickActive) {
        stickActive = false;
        sink.stick?.(0, 0);
      }
    },
    reset: releaseAll,
  };
}
