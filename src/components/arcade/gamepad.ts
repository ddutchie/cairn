/**
 * Lets a standard-layout controller (Xbox, PlayStation, Switch Pro) play the
 * arcade: its buttons, D-pad and left stick press the keys the games know.
 */

/** Standard W3C Gamepad button index -> DOM key code. */
const BUTTON_MAP: readonly (readonly [number, string])[] = [
  [0, "Space"], // A / Cross
  [1, "Escape"], // B / Circle
  [2, "KeyE"], // X / Square
  [7, "Space"], // RT / R2
  [12, "ArrowUp"],
  [13, "ArrowDown"],
  [14, "ArrowLeft"],
  [15, "ArrowRight"],
];

/** How far the stick moves before it counts as a direction. */
const DEAD_ZONE = 0.45;

export function createGamepadPoller(key: (code: string, down: boolean) => void): { poll(paused: boolean): void; reset(): void } {
  const held = new Set<string>();
  const reset = () => {
    for (const code of held) key(code, false);
    held.clear();
  };
  return {
    reset,
    poll(paused) {
      const pad = paused ? undefined : navigator.getGamepads?.().find((p) => p?.connected);
      if (!pad) return reset();
      const next = new Set<string>();
      for (const [index, code] of BUTTON_MAP) {
        const button = pad.buttons[index];
        if (button && (button.pressed || button.value > 0.35)) next.add(code);
      }
      const [x = 0, y = 0] = pad.axes;
      if (x < -DEAD_ZONE) next.add("ArrowLeft");
      if (x > DEAD_ZONE) next.add("ArrowRight");
      if (y < -DEAD_ZONE) next.add("ArrowUp");
      if (y > DEAD_ZONE) next.add("ArrowDown");
      for (const code of next) {
        if (held.has(code)) continue;
        held.add(code);
        key(code, true);
      }
      for (const code of [...held]) {
        if (next.has(code)) continue;
        held.delete(code);
        key(code, false);
      }
    },
  };
}
