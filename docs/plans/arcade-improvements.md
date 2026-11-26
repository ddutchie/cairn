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
| 7 | Sound effects with a mute toggle (mobile uses expo-audio and needs a native build) | done |
| 8 | End-of-run results card naming what you cleared, opening those tasks | done |

## Notes

- Game logic stays in `shared/arcade/<game>/sim.ts`, so desktop, mobile and the harness get the same change.
- Each phase updates the game's `DESIGN.md`, its tests in `mobile/src/games/`, and the changelogs.
- Mobile sound writes each effect to a WAV in the cache and plays it with expo-audio; a binary without the module stays silent. The expo-audio config plugin is left out of `app.json` on purpose: it would rewrite the dictation microphone permission text.
