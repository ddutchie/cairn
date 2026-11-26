# Arcade improvements

From a play-through of all ten games (demo data, 2026-11-25). One commit per phase.

| Phase | Scope | Status |
|---|---|---|
| 0 | Harness runs every game and has a home page | done |
| 1 | Bugs and readability: desktop Reduce Motion; Task Force boss jumps after its entrance; Powder Run split gate reads as a glitch; Stacker slab labels; Angler tank hint and fish shadows; Breakout brick labels vs. design notes; Task Force floating text and HUD progress; Wayfinder sea labels | done |
| 2 | Pause in every scored game (desktop and mobile); overdue tasks matter in Task Force, Stacker, Breakout, Inbox Zero | done |
| 3 | Tideglass: real height (canyons, ledges, switchbacks) so the shore cannot be reached by running downhill; no summit checkerboard; a readable Wick | done |
| 4 | Breakout: lives, board shapes, tough bricks, power-ups. Inbox Zero: a path and theme per project, banner off the build area | done |
| 5 | Task Force: formations and a boss per project. Stacker: sky changes with height, perfect streaks regain width. Powder Run: rails and jumps, readable rider | done |
| 6 | Visuals: Basecamp settlers and night, Workspace floor, Wayfinder sea map | done |
| 7 | Sound effects with a mute toggle (desktop and harness; mobile waits on the decision below) | desktop done |
| 8 | End-of-run results card naming what you cleared, opening those tasks (desktop) | desktop done |

## Notes

- Game logic stays in `shared/arcade/<game>/sim.ts`, so desktop, mobile and the harness get the same change.
- Each phase updates the game's `DESIGN.md`, its tests in `mobile/src/games/`, and the changelogs.
- Mobile has no audio library; phase 7 needs a decision before adding a native dependency there.
- Mobile has no results card yet (phase 8); `sim.cleared` is already filled there.
