# Wayfinder — Game Design & World Vision

## What It Is
**Wayfinder** is an open-sea stacked-voxel sailing & island-exploration adventure seeded from your Cairn knowledge graph. Notes become uncharted islands, wikilinks become sea lanes, overdue tasks brew roaming storms, and Today's tasks become cargo to deliver to project harbours before dusk.

## What We're Trying to Achieve
- **Benchmark World Feel:** Responsive boat steering, animated wake/waves, dolphins/whales/turtles, a Charted Waters mini-map (`M`), edge compasses toward active deliveries, and a Ship's Log summary.
- **Island Exploration:** Anchoring beside an unexplored note is one quick stop that pays out and sends you on. The sea stays the game.

## Landing (`treasure.ts`)
One press takes everything an island holds, for `LANDING_TIME` of the day:
- **Gold**, more for a longer note, with double the landing bonus on a lost one.
- **One relic** that helps for the rest of the day, always the same for the same island. A lost note gives a deep relic; one whose project has an overdue storm gives a storm glass and calms that storm; a well-linked note, a spyglass; a long note, a bigger hold; the rest, a knot charm or a kraken tooth.
- **Linked notes** on the chart, up to three.
- **The project's waiting crate**, if there is room.

## Uncharted sea
- Unexplored water is a slate mist, lighter than the charted deep, with a narrow dithered edge (`FOG_DITHER`) so the chart reads at a glance.
