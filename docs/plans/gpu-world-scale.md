# GPU World Scale & Deeper Gameplay — Notes (Item 2)

Architectural notes for lifting CPU-era world-size, triangle-count, and draw-distance limits across the remaining 3D games now that all 5 run on WebGL2 (`PortRenderer`). *(A Little Fire's immediate valley-scale work lives in `docs/plans/gpu-visuals-next.md`.)*

---

## 1. Tideglass — Full-Mountain Sightlines
- **Progress (2026-11-28):** GPU `drawRange` (920), `detailRange` (640), `nearSeaR` (620), camera `far` (1050), sea SSR + ripples, and G-Buffer GTAO/SSGI are live.
- **Next GPU unlocks:**
  - Expand visible mountain turns further so from the summit lighthouse you can see the path winding all the way down to the beach, sea stacks, and ebb causeway (pair with static terrain chunk residency).
  - Add a real-time rotating **volumetric lighthouse beam** (`uSpotPos`/`uSpotDir` cone inside `VOL_FS`) sweeping through coastal squall mist and dusk fog.

## 2. Powder Run — Deeper Canyon & Longer Halfpipe
- **Current CPU bottleneck:** Halfpipe look-ahead is capped (`fogEnd` 470–560) and alpine forest density along the rims is sparse to keep frame times down.
- **GPU unlock:**
  - Extend halfpipe look-ahead by 1.8–2× so players can read upcoming kickers, grind rails, split gates, and overdue boulders much earlier at high speed.
  - Add steeper background canyon walls and denser rim pine forests (2–3× prop count) with real-time dusk/night lamp pools along the snow walls using the 16-point-light shader.
  - Upgrade snow spray, landing craters, and carve berms with Z-buffered 3D GPU snow-spray particles.

## 3. Astro Miner — Dense Asteroid Fields & Multi-Ship Dogfights
- **Current CPU bottleneck:** Asteroid belt renders ~335 tris/frame (very conservative) and pirate encounters stay small to avoid per-tri lighting cost.
- **GPU unlock:**
  - Scale up to 60–120 tumbling low-poly asteroids per sector (with crystal veins glowing via MRT HDR bloom) and layered background debris rings.
  - Add volumetric nebula wisps / dust clouds in world space (Z-buffered translucent billboards tinted by system palette).
  - Support multi-ship pirate squadrons with glowing laser trails, shield ripples, and crisp radial explosions illuminated by transient point lights (16-light rig).
  - Replace the CPU pixel planet in `drawCosmicBackdrop` with a real 3D lit sphere mesh in the far background so planets rotate smoothly and receive real eclipse/rim lighting during hyperspace warps.

## 4. Wayfinder — Seamless 3D Ocean Sailing → Island Dive
- **Current CPU bottleneck:** Wayfinder runs a 2D pixel sea (`WayfinderRenderer`) and switches to a separate 3D renderer (`Island3D`) only when landing ashore.
- **GPU unlock:**
  - Render the open sea itself in 3D via `PortRenderer`: animated low-poly ocean waves (Phase 4 water shader), 3D schooner with billowing sail, 3D islands rising on the horizon with their actual biome silhouettes and Today's rotating lighthouse beam, 3D whales/dolphins/turtles breaching out of the waves, and 3D storm fronts with lightning flashes.
  - Landing on an island becomes a **single continuous camera dive** from the crow's-nest sea view down to the captain's shoulder on the beach — zero mode switch, one unified 3D world.
  - Keep the 2D sea map as the toggleable chart overlay (`M` / `MAP`).
