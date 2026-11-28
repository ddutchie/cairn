# GPU World Scale & Deeper Gameplay — Notes (Item 2)

Architectural notes for lifting CPU-era world-size, triangle-count, and draw-distance limits across the remaining 3D games now that all 5 run on WebGL2 (`PortRenderer`). *(A Little Fire's immediate valley-scale work lives in `docs/plans/gpu-visuals-next.md`.)*

---

## 1. Tideglass — Full-Mountain Sightlines (Shipped 2026-11-28)
- **Status:** **Done.** GPU `drawRange` (920), `detailRange` (640), `nearSeaR` (620), camera `far` (1050), sea SSR + ripples, full-res G-Buffer GTAO/SSGI, rotating 3D volumetric lighthouse beam (`uSpot*` cone inside `VOL_FS`), and static mountain terrain VBO residency (`fb.gpuStatic`, ~0.62 ms CPU) are live.

## 2. Powder Run — Deeper Canyon & Longer Halfpipe (Shipped 2026-11-28)
- **Status:** **Done.**
  - Halfpipe look-ahead extended to `860` units (`fogEnd + 360`, `far = 960`) so upcoming kickers, grind rails, split gates, and overdue boulders read clearly at high speed.
  - Added faceted 3D outer alpine canyon walls rising beside the halfpipe deck and 2.5× multi-row pine rim forests (`pineStep = 44`, 3 depth rows per side) with up to 16 real-time dusk/night lamp pools and expanded 88-particle 3D snow spray (~0.71 ms CPU).

## 3. Astro Miner — Dense Asteroid Fields, 3D Planets & Volumetric Nebulae (Shipped 2026-11-28)
- **Status:** **Done.**
  - Replaced the 2D pixel backdrop planet on GPU with a real 3D faceted rotating planet sphere + tilted 18-segment planetary ring mesh (`getPlanetMesh`), lit by the system's sun & rim light during orbit and hyperspace jumps.
  - Scaled sectors to 24–32 interactive contract/crystal asteroids plus a 64-asteroid 3-layer tumbling outer debris ring with glowing crystal spires (`~96` total 3D asteroids per sector).
  - Added 26 world-space Z-buffered 3D translucent nebula clouds & dust wisps (`fb.gpuBillboards`) and 16-point-light combat/laser illumination (~0.69 ms CPU).

## 4. Wayfinder — Seamless 3D Ocean Sailing → Island Dive (Next)
- **Current CPU bottleneck:** Wayfinder runs a 2D pixel sea (`WayfinderRenderer`) and switches to a separate 3D renderer (`Island3D`) only when landing ashore.
- **GPU unlock:**
  - Render the open sea itself in 3D via `PortRenderer`: animated low-poly ocean waves (Phase 4 water shader), 3D schooner with billowing sail, 3D islands rising on the horizon with their actual biome silhouettes and Today's rotating lighthouse beam, 3D whales/dolphins/turtles breaching out of the waves, and 3D storm fronts with lightning flashes.
  - Landing on an island becomes a **single continuous camera dive** from the crow's-nest sea view down to the captain's shoulder on the beach — zero mode switch, one unified 3D world.
  - Keep the 2D sea map as the toggleable chart overlay (`M` / `MAP`).
