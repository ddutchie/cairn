# Astro Miner — Cairn Arcade 3D Design

**Astro Miner** is a 3D orbital mining and star-system trading game recreated from the original Unity `AstroMiner` project (`Galaxy`, `TradeRouteManager`, `ResourceManager`, `MineableObject`, `FixableItem`, `DroneAI`, `NewsManager`, `WarpDriveCapture`) for the Cairn Arcade (`shared/arcade/astro-miner/`), rendered through our pure-TypeScript software 3D Z-buffer rasterizer (`Framebuffer3D`) and low-poly geometry builder (`LowPoly`).

---

## Core Loop & Camera

- **Elevated 3/4 Ecliptic Belt Camera**: Looks down at an asteroid belt orbiting around `z ≈ 0` with smooth velocity look-ahead and banking/pitching on the mining skiff. Deep cosmos avoids heightfield terrain cost, leaving ample budget for faceted crystal-studded asteroids, voxel ships, plasma/laser ribbons, dynamic point lights, bloom, and a distant shaded planet + parallax starfield.
- **Mine & Clear**: Fly near crystal-veined asteroids to automatically lock on your twin mining beam. Shattering a rock releases magnetized crystal shards (`Carbon`, `Emerald`, `Sapphire`, `Ruby`, `Amethyst`, `Warp Gold`) that drift into your cargo bay.
- **Defend & Repair**: Patrolling Pirate Drones (`DroneAI`) lock on with telegraphed beams and fire plasma bolts. Hits damage hull integrity and can knock offline one of three ship subsystems (`Thrusters`, `Laser`, `Warp Core`), curable with Carbon, Credits, or free docking overhaul at any Sector Relay Beacon.
- **Station Trade & Upgrades**: Flying inside any Sector Relay Beacon's docking ring pops `STATION TRADE` (even when Warp is charged). Trade across system markets where each planet has a +60% High-Demand crystal and discounted Surplus stock, overhaul hull & subsystems, buy Warp Cells, and upgrade `Mining Laser`, `Ion Thrusters`, and `Tractor Magnet` (`LV 1–4`).
- **Sell & Warp**: Sell crystals at station or warp straight along wikilinked **Trade Routes** for a +35% route bonus, launching a 3-phase 3D hyperspace dive into the next project's star system.

---

## Workspace Mapping

| Unity `AstroMiner` | Cairn Data | In-Game Expression |
|---|---|---|
| `Galaxy.cs` & `PlanetObject.cs` | Projects | Each project seeds a star system (`terran`, `barren`, `gas-giant`, `ice`), planet palette, star tint, and asteroid belt. |
| `TradeRouteManager.cs` | Note wikilinks | Cross-project note wikilinks draw glowing warp trade lanes on the Galaxy Map (`MAP`) and pay a +35% bonus on warp. |
| `MineableObject.cs` & `ResourceManager.cs` | Open tasks | Task priorities map to 5 crystal tiers (`low` Emerald -> `urgent` Amethyst), plus `Carbon` repair veins and `Warp Gold` veins. |
| `DroneAI.cs` & `FixableItem.cs` | Overdue tasks | Overdue tasks spawn named Pirate Raiders that target and disable ship subsystems until countered or repaired. |
| `NewsManager.cs` | Notes | Notes and sector events stream through the **Orbital Comms HUD** — an animated RPG portrait frame, raised nameplate, typewriter wrap, and tap-to-advance cursor. |
| `WarpDriveCapture.cs` | Sector clear | Reaching warp charge lets you launch a hyperspace jump via the `WARP` CTA or Galaxy Map. |

---

## Orbital Comms HUD (RPG Pixel Portrait Box)

When orbital dispatch, Ship AI, a belt broker, or a pirate raider hails you:
- **Left Portrait Frame**: Chamfered champagne-gold & dark navy pixel bezel holding a 16x16 animated speaker portrait (`NOVA`, `UNIT-7`, `VEX`, `KAI`) with mouth-talk & blink frames and faint hologram scanlines.
- **Right Dialogue Box**: Raised speaker nameplate tab on the top-left corner, multi-line `wrap()` typewriter text scaled to viewport width (no clipped copy), page counter when multi-page, and blinking `▼` advance prompt.
- **Interaction**: Tap anywhere on the comms box (or `E`/`Enter` on desktop) to fast-complete typing, advance pages, or close immediately without stopping your ship mid-flight.

---

## Controls & Performance Budget

- **Touch / Pointer**: Drag anywhere in the belt to steer & thrust; release for inertial drift damping. Tap `PULSE` (bottom-right dome) to discharge an EMP/mining shockwave. Tap `WARP` / `SELL` / `REPAIR` (bottom CTA) or `MAP` / `SHIP` pills (top-right).
- **Keyboard (Desktop)**: `WASD` / `Arrow` keys steer, `Space` triggers `PULSE`, `E` / `Enter` runs contextual CTA or advances Comms, `M` toggles Galaxy Map, `C` / `Tab` toggles Ship Bay, `Esc` closes overlays.
- **Budget**: Target `< 16 ms` draw frame time in `npm run arcade:bench` at Duo folded (`233x339`) and wide (`480x320`) sizes by culling asteroids cleanly and rendering stars/planet in a single direct framebuffer pass before Z-buffered meshes.
