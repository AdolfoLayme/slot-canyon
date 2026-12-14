# Slot Canyon

A walkable, real-time 3D slot canyon in the browser: curved, wind-carved Navajo-style sandstone, sunbeams falling through a thin crack in the rim, dust that glows only where the light hits it, and a sandy floor with drifting ripples.

**Live:** https://adolfolayme.github.io/slot-canyon/

![Noon in the canyon](docs/captures/noon-1440.jpg)

## What's in it

- **Procedural, seeded canyon** (`src/canyon/generator.ts`). Two wall sheets follow a meandering centre line; their spacing comes from a height profile (sandy V at the floor, a scoured belly, a pinched crack at the rim), and a height-dependent lean twists the slot so the walls overhang. Erosion flutes are carved along a cross-bedded strata coordinate, so grooves and colour bands line up across both walls. Same seed, same canyon, in every browser (integer hashing only). Try `?seed=7`.
- **Scanned CC0 PBR materials** blended per strata band in a custom shader: two sandstone sets for the walls and one sand set for the floor (albedo, normal, AO/roughness).
- **Light** from a real sun model (latitude 36.9° N near Page, Arizona, early summer) with air-mass reddening. The sun renders its own depth map of the canyon, which drives:
  - surface shadows (12-tap PCF),
  - a raymarched volumetric pass (half or third resolution, jittered and blurred) with forward-scattering dust,
  - GPU dust particles that brighten only inside beams,
  - falling sand grains placed in each beam column: fine, mostly faint motes with a few glints, a short motion streak, small eddies and soft out-of-focus grains near the camera.
- **Bounce light** modelled per vertex: a sky view factor computed from each cross-section, warm first-bounce light near the rim that deepens to red with depth, weighted by how much a surface faces the crack. Warm point lights sit where beams land on the sand.
- **Custom shaders**: strata colour and lamination blending on the walls, wind ripples about 12 cm apart and streaming sand on the floor, volumetric shafts with drifting dust billows and thin curtains of falling sand, an HDR sky, ACES (default) or AgX tone mapping and a gentle, clamped bloom.
- **Interaction**: walk the path (drag to look, scroll / W S / arrow keys, path slider, jump to the previous or next sunbeam) or orbit a point on it; every move is eased. Time-of-day slider from 6:36 to 18:36, wind/dust slider, Low / Med / High quality with a live FPS readout, optional auto tour.
- **Sound** generated with Web Audio (gusting band-passed noise, a low rumble, a faint whistle, a short slot-canyon echo). Nothing is created until you press **Sound**.
- **Robustness**: WebGL 2 check with a readable fallback, `prefers-reduced-motion` turns off the auto tour and slows the dust, phones start on Low with a collapsible panel and no page overflow at 390 px, and resizing or moving between screens updates the pixel ratio.

## Run it

```bash
pnpm install
pnpm dev        # http://127.0.0.1:5173
pnpm test       # Vitest: generator, sun, quality presets, easing, audio
pnpm build      # type-check + one self-contained dist/index.html
```

Browser checks (need a Chromium; `CHROME_PATH` picks one):

```bash
pnpm preview &                     # http://127.0.0.1:4173
node scripts/check.mjs             # fallback, reduced motion, audio gating, resize, 390 px overflow
node scripts/capture.mjs           # morning / noon / dusk at 1440 and 390 px into ./captures
```

URL options: `?seed=N`, `?quality=low|medium|high`, `?z=31` (start position), `?tour=0`.

## Texture credits

All textures are from [Poly Haven](https://polyhaven.com) and released under **CC0**. They were downloaded at 1K and re-encoded as JPEG; nothing else was copied from any site.

| Used as | Asset | Authors |
| --- | --- | --- |
| Wall sandstone A (`wallA_*`) | [Sandstone Cracks](https://polyhaven.com/a/sandstone_cracks) | Rob Tuytel |
| Wall sandstone B (`wallB_*`) | [Cliff Side](https://polyhaven.com/a/cliff_side) | Dario Barresi and James Ray Cock (photography), Jenelle van Heerden (processing) |
| Sand floor (`sand_*`) | [Sand 03](https://polyhaven.com/a/sand_03) | Charlotte Baglioni |

Everything else (geometry, shaders, sky, sound) is generated in code.

## Notes

See [docs/REVIEW.md](docs/REVIEW.md) for the comparison with real slot canyon photos and the gaps that remain.
