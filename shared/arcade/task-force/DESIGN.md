# Task Force — Game Design & World Vision

## What It Is
**Task Force** is a crisp vertical-scrolling stacked-voxel arcade shooter seeded from your Cairn workspace. Each project becomes a themed sortie (`PROJECT 1 OF N`) over scrolling procedural islands, with your project's tasks flying in as enemy squadrons and a project-deadline boss at the end.

## What We're Trying to Achieve
- **Benchmark Arcade Pacing:** Immediate, tactile action — banking left/right, firing twin-linked bolts, chain-exploding waves, screen shake, and drifting clouds with ground shadows.
- **Workspace Integration:** Task priorities map to enemy hulls/colors (`urgent`, `high`, `medium`, `low`), and clearing a project ships it for a bonus life.

## Overdue
An overdue task flies with 1.5× hull and is worth double (`OVERDUE_HP`, `OVERDUE_SCORE`); it blinks red and keeps its title.

## Waves and bosses
- Low and medium tasks of the same priority arrive three abreast (vee, line or echelon, in turn) and weave together; high and urgent ships come alone.
- Each project gets the next boss: THE REVIEW (fans and rings), THE DEADLINE (aimed bursts, faster sway), SCOPE CREEP (spiral). Boss health grows with the project's task count (50 to 120, more each loop).
