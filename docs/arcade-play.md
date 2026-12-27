# Arcade play harness

`scripts/arcade-play/` runs the arcade menu and its six games (`shared/arcade/`) in a plain browser canvas, with no Electron app or Expo build around them. Use it to play, tune and screenshot a game while you edit it.

```bash
npm run arcade:play
```

It serves `http://localhost:4179` (pass another port as `npm run arcade:play -- 4200` or `PORT=4200`). esbuild rebuilds the page on each load, so **refresh after an edit**. In the Claude desktop app the `arcade-play` entry in `.claude/launch.json` starts the same server in the browser pane.

The bare address opens the menu. Size, zoom and the Duo cut-out apply without losing the run; touch input restarts it.

## URL parameters

| Param | Default | Meaning |
|-------|---------|---------|
| `g` | the menu | `office` (The Workspace), `task-force`, `wayfinder`, `inbox-zero`, `stacker`, `breakout` |
| `w`, `h` | `233`, `320` | Canvas size in game pixels (the Duo folded is about 233×320, unfolded about 320×320) |
| `k` | `2` | Zoom: CSS pixels per game pixel |
| `duo` | off | `duo=1` applies a rough iPhone Duo cut-out, to check HUD placement inside `hudFrame()` |
| `touch` | off | `touch=1` starts the game with touch input (on-screen buttons and drags) instead of pointer and keyboard |

The games play with the demo workspace. The line at the top shows the average draw time over the last 30 frames and the sim's `state`.

## Console helpers

| Global | What it does |
|--------|--------------|
| `sim`, `ren` | The live sim and renderer. Poke state directly, e.g. `sim.state = "over"` |
| `paused` | `paused = true` stops stepping the sim (drawing continues), so a scene holds still |
| `calls()` | Surface calls one frame makes (`drawRect`, `drawStack`, `drawImageRect`…) |

To see agents in the office: `sim.agentWork({ session: "a", project: "demo-launch", tool: "edit", call: "1" })`, then `sim.agentAsk("a", "1", true)` and `sim.agentDone("a")`.

**`calls()` predicts the cost on a phone better than the draw time does:** on Skia every surface call crosses into native code, so a frame of a thousand `drawRect`s is slow on a phone even when Chrome draws it in 2 ms. Confirm on a device before trusting either number.
