# Slot Canyon

A walkable, real-time 3D slot canyon in the browser: 30 m walls of wind-carved Navajo-style sandstone only a metre or three apart, a narrow crack of sky, light that reaches the floor almost entirely by bouncing between the walls, and near noon a single beam full of dust and falling sand.

**Live:** https://adolfolayme.github.io/slot-canyon/

![Noon in the canyon](docs/screenshot.jpg)

## What's in it

- **Procedural, seeded canyon** (`src/canyon/generator.ts`). Two wall sheets follow a meandering centre line. Their spacing comes from a height profile (a sandy V at the floor, a scoured belly, a crack under a metre wide at the rim), and wave-like lobes that overlap, twist and overhang. Erosion flutes are cut along a cross-bedded strata coordinate, so grooves and colour bands line up across both walls. Same seed, same canyon, in every browser (integer hashing only). Try `?seed=7`.
- **Dense mesh near the camera** (`src/canyon/dense.ts`, `src/scene/terrain.ts`). The canyon is cut into 8 m chunks; the ones around you are rebuilt in a Web Worker as Catmull-Rom patches up to 25 times denser than the base grid (over 2 million triangles near the camera on High), with skirts so seams never open. The GPU then displaces them with a scanned height map and fine flutes.
- **Scanned CC0 textures**, mapped triplanar in world space at two scales so nothing repeats or stretches: albedo detail, whiteout-blended normals and AO from two rock scans on the walls, and sand on the floor. Wall colour comes from bedding bands that follow the strata, with wavy laminae, hairline layers and iron staining.
- **Baked bounce light** (`scripts/bake.ts`, `pnpm bake`). A CPU path tracer (three-mesh-bvh) shoots 256 cosine-weighted rays from 37,000 points on the walls and floor and solves 24 bounces of diffuse light from the sun and a clear desert sky at 11 times of day. It stores the indirect light and the direction it mostly arrives from, so normal-mapped relief catches it. Because sandstone reflects red best and blue about as well as green, light that has bounced many times turns deep red, magenta and violet, the way it does in photos.
- **Live sun** from a real sun model (latitude 36.9° N near Page, Arizona, early summer) with air-mass reddening. A directional shadow map of the whole canyon gives crisp shadows, so a beam has exactly the shape of the crack it falls through.
- **Volumetric light**: ray-marched fog that reads the same shadow map, animated 3D noise density, Henyey-Greenstein scattering (g = 0.7) so beams glow when you look towards the sun, light that dims as it travels down through the dust, blue-noise jitter and temporal accumulation (reprojected, neighbourhood-clamped) so there is no banding.
- **Dust**: 50,000 to 200,000 GPU-animated motes drifting in slow eddies, each lit against the shadow map, so they shine only inside a beam. They fade near the rock, stay tiny in the distance, and grow into soft out-of-focus discs close to the lens.
- **Sand**: thin streams pour from the rim right above each beam and from ledges, fall at their terminal speed, fan out, drift with the wind and raise a small puff where they land. Gusts lift loose sand off the floor. The wind slider sets the drift and how many streams fall.
- **Camera**: eye height, a wide lens (72° vertical, 90° on a phone held upright), auto-focus with depth of field, natural cos⁴ vignetting, average-log-luminance metering that exposes for the rock and lets the crack blow out, AgX tone mapping with a punchy film look (ACES optional), subtle bloom and film grain.
- **Photo mode** (`src/render/photo.ts`): path traces the rock from where you stand with three-gpu-pathtracer (sun, sky, 12 bounces, lens blur) and lays the live beams, dust and sand over it. It traces the rock only: the stream and the stones stay out of the photo. Any movement returns to the live view.
- **Flood-carved walls** (`scallop` in `src/canyon/generator.ts`). Each wall is cut into long concave scoops that meet in sharp, swirling lips with a steep undercut below, the knife edges of Antelope-type slots. Near the camera the worker samples this surface exactly instead of interpolating it, so the edges stay sharp. Faces turned up towards the crack glow orange with the light bounced down from above, and the undercuts fall into violet shadow.
- **The narrows at the end** (`src/scene/stream.ts`). The last stretch widens over a shallow, silty stream that winds between sand banks. The water refracts the bed, mirrors the walls through a reflected camera, scatters light into a milky turquoise and throws moving caustics on the bed, the stones and the rock just above it. River cobbles, flat stones and boulders of many shapes and colours fill the channel, broken sandstone blocks lie along the dry slot, gravel is scattered through the sand, moss grows where the rock stays damp and grass grows on the banks. The sand itself shows its grains up close: quartz, iron-stained and dark ones, with a few that glint in the sun.
- **Interaction**: walk the path (drag to look, scroll / W S / arrow keys, path slider, jump to the previous or next sunbeam) or orbit a point on it; every move is eased. Time-of-day slider, wind/dust slider, Low / Med / High quality with a live FPS readout, optional auto tour.
- **Sound** made with Web Audio (gusting band-passed noise, a low rumble, a faint whistle, a short slot-canyon echo). Nothing is created until you press **Sound**.
- **Robustness**: WebGL 2 check with a readable fallback, `prefers-reduced-motion` turns off the auto tour and slows the dust, phones start on Low with a collapsible panel and no page overflow at 390 px, and resizing or moving between screens updates the pixel ratio.

## Run it

```bash
pnpm install
pnpm dev        # http://127.0.0.1:5173
pnpm test       # Vitest: generator, narrows, dense mesh, bake format, sand physics, blue noise, sun, quality
pnpm build      # type-check + one self-contained dist/index.html
pnpm bake       # recompute the bounce light (about a minute and a half)
```

Browser checks (need a Chromium; `CHROME_PATH` picks one):

```bash
pnpm preview &                     # http://127.0.0.1:4173
node scripts/check.mjs             # fallback, reduced motion, audio gating, resize, 390 px overflow
node scripts/capture.mjs           # morning / noon / dusk at 1440 and 390 px into ./captures
```

URL options: `?seed=N`, `?quality=low|medium|high`, `?z=31` (start position), `?tour=0`. The baked light matches the default seed; other seeds fall back to a flat bounce estimate.

## Texture credits

All textures are from [Poly Haven](https://polyhaven.com) and released under **CC0**. They were downloaded at 2K and re-encoded as JPEG (some maps at 1K); nothing else was copied from any site.

| Used as | Asset | Authors |
| --- | --- | --- |
| Wall rock A (`wallA_*`, with displacement) | [Worn Rock Natural 01](https://polyhaven.com/a/worn_rock_natural_01) | Rob Tuytel (processing), Dimitrios Savva (photography) |
| Wall rock B (`wallB_*`) | [Sandstone Cracks](https://polyhaven.com/a/sandstone_cracks) | Rob Tuytel |
| Sand floor (`sand_*`, with displacement) | [Sand 03](https://polyhaven.com/a/sand_03) | Charlotte Baglioni |

Everything else (geometry, light bake, shaders, sky, particles, sound) is generated in code.
