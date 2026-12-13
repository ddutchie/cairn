# A Little Fire — Full-Linear Metal Color Pipeline Plan

**Branch:** `codex/little-fire-linear-color` (branched off `codex/little-fire-polish` / PR #439)
**Scope:** Convert the Metal renderer (`NativeGameView.swift` + `NativeGameShaders.swift`) from a split **sRGB-lit / linear-post** pipeline to a single **end-to-end linear HDR** pipeline from geometry input through final display/LUT output.

---

## 1. Why Do This

Today the Metal renderer crosses the sRGB ↔ linear boundary multiple times per frame:

| Stage | Current Space | Problem |
| :--- | :--- | :--- |
| Vertex albedo (`in.material.xyz`), light uniforms (`u[4..12]`), `rtSky`, `rtBounce`, `probeUpdate`, `nativeGITrace`, `giFinal` | **sRGB** | Light addition (`ambient + sun + point + gi`) clips early; colour mixing shifts hue; RT GI and SSGI can easily drift |
| `nativeWorldShade` output (`scene`), `bloom`, `nativeVolume` (fog), `nativeTAA`, `nativeDOF`, `nativeFinish` | **Linear HDR (`rgba16Float`)** | `nativeWorldShade` converts `sRGB → linear` *after* lighting and LUT grading |
| `nativeSSGI` + `nativeRadVolUpdate` | **Reads linear `scene`/`bloom`, writes sRGB `giFinal`** | Requires `ssgiColor()` (`linear → sRGB` + scalar peak boost) to bridge the two spaces; any mismatch causes double-gamma darkening or hue shifts |
| `nativeGrade` (1D LUT + saturation) | **Inside `nativeWorldShade` & `nativeSky`** | Runs *before* volumetric fog, bloom, and TAA, and binds the `grade` texture on every world/mesh/grass/sky draw call |

Moving the entire shading + GI + fog + post pipeline to **linear HDR** means:
1. **One color space everywhere** between input decode and final output/LUT — zero mid-pipeline `linear ↔ sRGB` conversions (`ssgiColor()` disappears completely).
2. **True linear light addition & energy conservation** — overlapping point lights, GI bounce, and emissives preserve hue and roll off naturally into HDR/EDR without blowing out or shifting red.
3. **Exact parity between RT GI (`nativeGITrace` + `nativeProbeUpdate`) and Non-RT GI (`nativeSSGI` + `nativeRadVolUpdate`)** — both read and write the exact same linear HDR units.
4. **Cleaner grading & slightly less fragment work** — moving `nativeGrade` out of `nativeWorldShade` into `nativeFinish` runs the LUT once per output pixel (after fog, bloom, and TAA) instead of per overdrawn scene fragment.

---

## 2. Architecture Target

```
sRGB Inputs (decoded ONCE)
  ├── Vertex / instance albedo (`in.material.xyz`)  ──▶ nativeLinear() in vertex shader (or RT material decode)
  ├── Light & fog uniforms (`u[4..12]`, `u[90]`)    ──▶ converted once on CPU in NativeGameView.swift (or helper)
  ├── Sky dome (`rtSky`, `nativeSkyDetail`)         ──▶ nativeLinear() at sky output
  └── HUD & billboards                              ──▶ already converted via nativeLinear()
            │
            ▼
   ┌────────────────────────────────────────────────────────────────────┐
   │                ALL SHADING & POST IN LINEAR HDR                    │
   │  nativeWorldShade · nativeGITrace · nativeProbeUpdate · nativeSSGI │
   │  nativeRadVolUpdate · nativeVolume (fog) · nativeTAA · nativeBloom │
   │  nativeDOF · SSR / RT water reflections                            │
   └────────────────────────────────────────────────────────────────────┘
            │
            ▼
   nativeFinish (Display Output)
     ├── Optional soft HDR shoulder / tone-map (preserving EDR headroom > 1.0)
     ├── nativeGrade (1D LUT + saturation, applied once in sRGB + headroom)
     ├── Vignette & film grain
     └── Linear HDR output to rgba16Float CAMetalLayer (extendedLinearSRGB)
```

---

## 3. Step-by-Step Plan (L0–L6)

### L0 — Baseline Multi-Scene Capture Harness
Before touching any shader math, capture a frozen reference set across **4 representative scenes × 2 paths** (`a19-balanced` RT and `a15-low` non-RT):
1. **Cozy Night** (`--cozy-night`, deterministic seed 42 — campfire + standing rune stone + grass + trees)
2. **Daylight** (`--shadow-day` — direct sun + blue sky + green grass + foliage bounce)
3. **Cave + Water** (`--cave-water` — underground point lights + cave walls + water reflections)
4. **Storm / Wet Ground** (`--wet-ground` — rain puddles + wet reflections + darker overcast sky)

Store baseline PNGs (`final`, `gi`, `light`, `rays`, `reflect`, `albedo`) so every step below can be diffed visually side-by-side.

---

### L1 — Linearize Inputs Once (Uniforms, Albedos, Sky)
- **Light & atmosphere uniforms**: Convert sRGB uniform colors to linear once per frame on the CPU when packing `frameUniforms` in `NativeGameView.swift` (or via a single `nativeLinear()` helper at point of read while keeping a clean inventory):
  - `u[4].xyz` (water/cave fallback colour)
  - `u[5].xyz` (sky ambient), `u[6].xyz` (ground ambient)
  - `u[8].xyz` (sun/moon directional colour)
  - `u[10].xyz` (distance fog colour)
  - `u[12 + i*2].xyz` and `u[93 + (i-8)*2].xyz` (point light colours)
  - `u[90].xyz` (volumetric beam colour)
- **Geometry albedos**:
  - Convert vertex/instance albedo `in.material.xyz` from sRGB → linear in the vertex shaders (`nativeWorldVertex`, `nativeMeshVertex`, `nativeGrassVertex`, `nativeRiverVertex`) so interpolation across faces happens in linear space (and fragment shaders pay 0 ALU for albedo decode).
  - In `rtCast` / `rtBounce`, decode `h.color` from sRGB → linear once on hit.
- **Sky (`rtSky` / `nativeSkyFragment`)**:
  - Return linear HDR from `rtSky(...)` (`nativeLinear(saturate(col / 255.0))`) and remove the redundant `nativeLinear()` wrapper in `nativeSkyFragment`.
- **Debug views (`albedo`, `gi`, `light`, `reflect`, `shadow`, `normal`, `ao`)**:
  - Keep `passView != 0` display encoding clean: linear buffers (`gi`, `light`, `albedo`, `reflect`) are already linear for the `extendedLinearSRGB` drawable, so remove the double `nativeLinear(saturate(v))` on line 1264 for linear diagnostic views while keeping `nativeLinear` for non-color masks (`ao`, `shadow`, `normal`, `foam`, `specocc`).

---

### L2 — Linearize `nativeWorldShade` & `nativeVolume` (Fog)
- In `nativeWorldShade`:
  - All lighting (`light = mix(u[6], u[5], ...)`, directional sun, point lights, `giMap`, emission `in.material.w`) now accumulates in **linear HDR**.
  - Remove `nativeLinear(nativeGrade(...))` at line 1266 — `nativeWorldShade` outputs linear HDR `srgb` (rename local to `color`) directly!
  - Water/puddle reflections (`rtSky`, RT hits, SSR `prevColor`) are now all linear, so `mix(color, reflection, k)` is physically consistent.
- In `nativeVolume` / `nativeMarchFog`:
  - Remove `nativeLinear(light)` (line 1654) and `nativeLinear(u[90].xyz)` (line 1567) — `ambient`, `directional`, and point light colours are already linear!

---

### L3 — Linearize RT GI (`nativeGITrace` + `nativeProbeUpdate` + `rtBounce`)
- `rtBounce`:
  - Inputs (`h.color`, `u[5..8]`, point lights) are now linear.
  - Replace the `1.6×` sRGB chroma hack with a gentler linear-space saturation boost (e.g. `1.15–1.25×` — linear light already preserves colour bleed much better than sRGB!).
  - Re-check `emit` gain (`h.emission * ...`) in linear units so flames and runestones produce natural HDR bounce without clipping.
- `nativeGITrace`:
  - `rtSky` and `u[5].xyz` are both linear, so `scale = dot(u[5].xyz, lumW) / max(dot(rtSky(up), lumW), 1e-4)` uses linear Rec.709 luminance weights `(0.2126, 0.7152, 0.0722)`!
  - `giFinal` now stores **linear HDR irradiance** (no sRGB conversion needed anywhere).

---

### L4 — Simplify Non-RT GI (`nativeSSGI` + `nativeRadVolUpdate`) to Pure Linear
- **Delete `ssgiColor()` completely!**
- In `nativeSSGI`:
  - Sample `scene` (linear HDR) and `bloom` (linear HDR) directly — zero `pow` / `sqrt` / sRGB conversion!
  - Sky ambient uses the exact same linear `rtSky(bent, u) * scale * aoF` as `nativeGITrace`.
  - Add linear `radVol` bounce directly to linear `bounce`.
- In `nativeRadVolUpdate`:
  - Inject linear `scene` samples directly (clamped cleanly to e.g. `8.0` HDR) and linear point light colours directly — zero conversions!
- Result: `nativeSSGI` + `nativeRadVolUpdate` becomes **faster** (fewer ALU instructions per tap) and **mathematically identical in color space** to `nativeGITrace`.

---

### L5 — Move `nativeGrade` (LUT + Saturation) to `nativeFinish`
- Remove `grade` texture binding from `nativeWorldShade` / `nativeSkyFragment` (frees a texture slot on all scene pipelines).
- Bind `grade` to `nativeFinish` (once per screen pixel, post-TAA/fog/bloom/DoF).
- Inside `nativeFinish`:
  - Preserve HDR/EDR headroom (`headroom = max(rgb - 1.0, 0.0)`), convert `[0, 1]` base to sRGB for the 1D LUT lookup (`nativeGrade`), convert back to linear, and add `headroom` back (or apply a smooth AgX/ACES-lite highlight roll-off for SDR displays while keeping EDR punch on HDR displays).
  - Verify `p.x` (EDR peak headroom) still works cleanly on HDR macOS/iOS/Apple TV displays.

---

### L6 — Visual Re-Tuning, Verification & Apple TV Thermal Check
Because linear light addition has deeper midtone contrast than sRGB addition, re-tune only the minimal scalar gains against the L0 baseline captures:
1. **Ambient floor & sky scale** (`day`, `night`, `cave` — ensure shadows aren't crushed too dark on TVs in bright living rooms).
2. **Point-light attenuation / `giGain` / `ssgiGain`** (verify cozy campfire, rune stone, and cave torches match or improve on the L0 reference).
3. **Fog scatter & transmittance** (`nativeMarchFog` — verify night campfire fog halo and daytime haze feel identical in density).
4. **Full 4-scene × 4-tier capture check**:
   - Confirm `0` non-finite pixels across all 13 passes.
   - Visually compare `a19-balanced` vs `a15-low` vs `a12-low` on `final`, `gi`, `light`, `rays`, and `reflect`.
5. **Apple TV 4K (`AppleTV18,1`) 3-minute thermal soak**:
   - Confirm `59.9 fps` and `thermal 0` are preserved (and check if removing `nativeGrade` from `nativeWorldShade` + `ssgiColor()` from `nativeSSGI` saves an extra ~0.1–0.2 ms!).

---

## 4. Non-Goals / Future Follow-Up
- **WebGL2 parity** (`shared/arcade/gpu/shaders/`): Out of scope for this branch so we can validate and tune Metal cleanly first; once Metal's linear gains are locked, the exact same changes can be mirrored to WebGL2 (`RGBA16F` scene/GI targets already exist via `canHalfFloat`).
- **Gameplay / JS sim**: Zero changes to `shared/arcade/little-fire/` simulation logic or fingerprints.
