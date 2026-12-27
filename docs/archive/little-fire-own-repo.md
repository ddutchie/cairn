# The 3D games in their own repository

Status: done, 2026-12-27. The new repository (`ddutchie/little-fire`, private) publishes A
Little Fire by itself, and Cairn keeps the six 2D games. Docking for a reward was chosen for
Wayfinder. The 2D kit stayed in `shared/arcade/pixel/`: with every 3D game gone, there is
nothing left there to fence off, so step 5's folder and lint rule weren't needed.

## What goes where

**Cairn keeps six games, all 2D:** The Workspace, Task Force, Wayfinder (without
its 3D island landings), Inbox Zero, Stacker and Breakout.

**The new repository takes** A Little Fire, Tideglass, Powder Run and Astro Miner,
the 3D engine, the Metal renderer, the music and sound work, the Apple, Steam Deck
and web builds, and the relay.

**Angler and Basecamp** are dropped: not kept in Cairn, and not in the new repository.
Their code stays in Cairn's git history.

This makes the move simpler than the first version of this plan. Five of the six
games already use no 3D at all, and Wayfinder's landing is the only thing in the
six that does. So the engine is not shared or copied: **it moves, and Cairn keeps
a small 2D kit.**

## What Cairn gains

Measured on `little-fire-multiplayer`, with Wayfinder's landing stage left out:

| | Now | After |
|---|---|---|
| Engine files the games themselves use (`pixel/` and `gpu/`) | about 24,600 lines, tests included | 11 files, 2,400 lines |
| All playable games, minified | 1.6 MB | 0.3 MB, The Workspace included |
| `NativeGame.js` in the iPhone and Mac apps | 6.2 MB | gone |
| WebGL game bundle in the mobile app | 2 MB | gone |
| Metal renderer and native sound (Swift and C) | about 10,000 lines | gone |
| Mac native add-on, built and signed for each chip | 2 builds a release | gone |

The page that draws the games, their sounds and their settings stay, and are a
little more than the 11 files. The two "bundle is up to date" checks in CI and in
the mobile release go too.

What does not change: `package.json` loses its game scripts but no packages. `ws`, the
only one the game alone uses, is on the branch and never reaches `main`. `three` and
the mobile web view stay, because the knowledge graph uses them. Git's history (260 MB) keeps its
size.

## Wayfinder without the landings

Today, anchoring at an island opens a 3D stage with a deck of encounters: fights,
camps, forks, a shrine. That stage is `island3d.ts`, `scenery3d.ts` and
`stage-bake.ts` (1,780 lines), plus most of `expedition.ts` and its parts of the
sim and renderer.

A landing also feeds the voyage, so it can't only be deleted:

| A landing gives | Afterwards |
|---|---|
| The island counts as explored, and its linked islands are charted | Happens on docking |
| Gold, more for a longer note | Paid on docking |
| A relic that helps the rest of the day | One on docking, picked by the island's links and length as now |
| The project's waiting crate | Loaded on docking, if there is room |
| A smaller storm, for beating the overdue task's foe | The storm shrinks when you dock at its project's island |
| Hearts and supplies | Removed: nothing at sea uses them |

So an island becomes a short stop: anchor, a card says what was found, sail on. It
costs a little of the day, as a landing does now. The two relics about hearts and
island gold are dropped or changed. Best scores will not compare exactly, so the
gold is tuned to give about what a normal day gives now.

## Steps

The new repository is made **from `little-fire-multiplayer`**, not from `main`, so
playing together lands there and never has to be merged into Cairn. This works
because the branch already holds everything on `main` (51 commits ahead, none
behind, on 2026-12-27), changes none of the six games Cairn keeps, and has nothing
else that Cairn needs.

It also makes two separate jobs of it. Cairn's `main` is not touched until the new
project has published once.

**The new repository, from the branch**

1. **Create it with its history. Done.** 86 commits, without the games that stayed or
   were dropped. The generated game script is no longer checked in there.
2. **Make it stand alone. Done.** It has its own packages, checks and CI, and fetches
   Hermes itself. A fresh clone builds the web, Steam Deck, relay and all three Apple
   versions. Gameplay, world and drawing hash the same as here.
3. **Publish A Little Fire once from there.** App identifiers, App Store record, web
   address, relay and saves stay the same, so testers just get an update.
   *Done when* a save from the old build opens in the new one.

**Cairn, on a new branch from `main`**

4. **Wayfinder: replace the landing** as above, and take it off the 3D renderers.
   *Done when* it plays through on desktop, iPhone and Android, with tests for what
   docking gives.
5. **Draw the line.** The 2D kit gets its own folder. The six games and their hosts
   import only from it, and a lint rule keeps it so. Today the shared sound bank
   reads A Little Fire's tables, and the hosts use its music and feedback: the six
   games' own sounds move to the kit, without the rest.
   *Done when* the six build with every other game's folder taken away, and look and
   sound the same.
6. **Remove the rest:** six games, the engine, both native renderers, the 3D host
   screens and graphics settings, the bundles and their CI checks, the scripts,
   prototypes and documents. *Needs step 3.*
   *Done when* Cairn's full checks and a packaged Mac, Windows and iPhone build pass,
   and the table above is measured again.

Steps 4 and 5 can start at any time. If a Cairn release falls in between, it ships
the games as `main` has them today, without playing together. Until step 6 is merged
everything can be undone by carrying on in Cairn. `little-fire-multiplayer` is kept
until step 3 is done; deleting it after that is a separate decision.

## What players of Cairn would notice

- Six games leave the menu. Runs of A Little Fire saved inside Cairn, Angler's fish
  tank, and the best scores of those games have nowhere to go. Saved scores are left
  on the device rather than deleted.
- One tile can point to A Little Fire on the web or the App Store.

## Risks

- **Sound.** The six games go through the same mixer as A Little Fire. Taking them
  off it could change how loud they are, so they are measured before and after.
- **The Mac release** is signed and checked with the native add-on in it. Its checks
  must change in the same commit, or the release stops.

## To decide

**Is docking for a reward the right Wayfinder?** The other choice keeps the encounters
as cards over a flat 2D picture: more of the game stays, and so does most of its code.
