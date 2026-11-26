# Breakout — Game Design & World Vision

## What It Is
**Brick Breaker (Breakout)** is a fast stacked-voxel paddle-and-ball arcade game where each brick represents a project, note, or task card from your workspace.

## What We're Trying to Achieve
- **Tactile Retro Polish:** Crisp paddle deflection angles, multi-hit voxel bricks, combo scoring, and clean full-width HUD framing.

## The Loop
- **Serve:** the ball rests on the paddle. A tap, click or Space launches it, angled the way the paddle is moving.
- **Rally:** drag (touch), move the mouse, or hold the arrow keys or A/D to steer the paddle. Where the ball meets the paddle sets its angle (edges send it wide), and some of the paddle's motion carries into it.
- **Bricks:** a brick breaks in one hit for +1 (high-priority and overdue tasks take two). Consecutive bricks without touching the paddle build a streak; from 3 the streak shows (`x3`) with more shake and hit-stop. Touching the paddle resets it.
- **Balls:** a run has 3. A ball past the paddle costs one and the next is served from the paddle; the run ends with the last.
- **Boards:** clearing every brick wins the board; a tap after a short pause moves to the next shape (wall, pyramid, pillars, diamond, vault) on the next biome, keeping score and balls. After a lost run a tap starts again from the wall.
- **Capsules:** about 1 brick in 10 drops one; catch it with the paddle. `W` widens the paddle (12 s), `S` slows the ball, `X` smashes straight through bricks (6 s), `+` adds a ball (up to 5).

## Workspace Data
The grid is `ROWS` (7) rows by 6–16 columns (by width), cut to the board's shape and filled in order from the workspace's projects, notes, task cards and tags. A brick's kind sets its look and the colour of its pop; its name shows in the pop when it breaks (a 26×10 brick is too small to print it). Kinds don't change durability or points; a high or urgent task is framed amber, takes two hits and is worth 2.

## Tuning
| Value | Setting |
|---|---|
| Ball speed | `BASE_SPEED` 2.1 px/frame, stepped in two halves per frame |
| Paddle | `PAD_W` 32 px, eases 45% of the way to its target each frame |
| Keyboard paddle speed | max(3.6, playfield width / 60) px/frame |
| Brick | `BW` × `BH` = 26 × 10 px on a 28 × 12 grid |

### Bot baseline (2026-11-25, `BreakoutSim` 233×320, NO_HUD, touch)
- Policy: perfect tracking (`pad.tx = ball.x` every frame), `BASE_SPEED` 2.1.
- Board: 56 bricks (7 rows × 8 cols at this width); first break at frame 70.
- After 10,800 frames (180 s): 12 broken, 44 left, score 12, max streak x1, still in `play` (no loss).
- Takeaway: perfect tracking survives; progress is slow because near-vertical bounces re-hit the same columns. Ball-speed or deflection tuning should raise breaks/180 s above 12 without making the perfect-tracking run losable.

## Overdue
An overdue task's brick is framed red, takes two hits and is worth 3 points. Overdue tasks sort first among the labels, so a cap never drops them.
