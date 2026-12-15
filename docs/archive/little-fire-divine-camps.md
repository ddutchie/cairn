# A Little Fire — gods by the fire

Completed art pass for the four wanderers and Bram. The player should recognise each camp by silhouette on a first visit and piece together its owner's identity on return visits. Keep the mortal names, trades and dialogue. The god names below are for the team.

## The five disguises

| Traveller | Camp at a glance | Clue on closer inspection | A rare moment |
| --- | --- | --- | --- |
| Torin · Thor | A low slate forge hood, stone hearth and iron-bound workbench in Gloomstone Cavern | Two carved goats support the bench. A tiny silver hammer pendant hangs from its edge. | A distant thunder roll follows the last hammer beat of a successful upgrade. |
| Lyra · Skaði | Long crossed skis above a hide windbreak in the Amber Crags | A row of snowshoe tracks ends at her boots. The woven hem repeats the peaks behind her. | A few snow crystals slip from the skis even in fair weather. |
| Orin · Odin | A high-backed carved seat and a traveller's broad hat beside the resin pots in the Ancient Ruins | One black bird watches the road. A second perches behind the seat. | When the hero turns away, the birds exchange a pair of quiet calls. |
| Vela · Freyja | A teal wool canopy, amber beads and a low weaving frame in Peat Hollow | Twin cat carvings flank the loom. A single gold thread runs through the wool. | On a wisp upgrade, the thread catches its light from end to end. |
| Bram · Loki | A folding red-and-flax stall in the village, reduced to a pack and stool on the rim | A knotted cord and a little salmon clasp appear on his pack in both locations. | After a bargain the clasp flips to show a different colour. The trade stays exactly as promised. |

## Implementation

1. **Establish the shared Nordic camp style.** Reuse the village's pegged timbers, stone footings, coloured wool and metal bands. Give every site one large shape and one small clue. Leave the approach, interaction radius, fire, fuel stack, banner and speech label visible. Mirror placement for camps on opposite sides of the map. Keep props walkable.
2. **Build the five signatures.** Start with Torin and Lyra to test a heavy and a light shelter. Follow with Orin and Vela. Attach Bram's portable clue to him so it moves with his camp after the raid. Leave the fallen market cloth behind. Use stable NPC IDs, independent of biome quadrant, accent colour and role shared with villagers.
3. **Reward revisits.** Add the rare moments only after the silhouettes work. Trigger them on existing events, with a cooldown and no gameplay randomness. Respect calm mode, dialogue priority and muted audio. Keep each identity legible without sound. Avoid new saves, quest markers or explicit reveals.
4. **Review in play.** Add a camp capture sheet with day, night and snow views, including both versions of Bram. Check mirrored placements, low and full fuel, upgrade levels, foreground occlusion, mobile framing and the interaction camera. Verify trades, warmth, navigation and save restoration. Compare draw cost against the current camps before committing each pass.

Village households remain separate from these five identities. Their chores and the belongings they take to the refuge should read as everyday life. Reserve the paired animals, lone gold thread and salmon clasp for their owners.
