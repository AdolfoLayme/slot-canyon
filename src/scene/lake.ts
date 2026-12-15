// The lake beyond the slot: sandstone basin, lake bed with caustics, and the water.
import * as THREE from 'three';
import type { Canyon } from '../canyon/generator';
import { Lake } from '../canyon/lake';
import { NOISE_GLSL, TRIPLANAR_GLSL } from './glsl';
import { SKY_GLSL, STRATA_GLSL } from '../light/model';
import type { SharedUniforms } from './materials';
import type { PbrSet } from './textures';
import { buildLakeData, type LakeBuilt, type LakeSunResult } from './lakeWorker';
import LakeWorker from './lakeWorker?worker&inline';

/** Water optics shared by the lake bed and the surface (per metre). */
export const WATER_GLSL = /* glsl */ `
const vec3 WATER_ABSORB = vec3(0.42, 0.068, 0.046);
const vec3 WATER_SCATTER = vec3(0.012, 0.024, 0.026);
`;

/** Distance haze towards the horizon colour of the sky. */
const HAZE_GLSL = /* glsl */ `
vec3 haze(vec3 col, vec3 wp, vec3 sunDir) {
  vec3 d = wp - cameraPosition;
  float dist = length(d);
  vec3 dir = normalize(vec3(d.x, max(d.y, 0.0) * 0.3 + 0.02, d.z));
  float f = 1.0 - exp(-dist * 0.0011);
  return mix(col, skyRadiance(dir, sunDir) * 0.9, f);
}
`;

/** Moving caustic net from two drifting cell patterns, as under a rippled surface. */
const CAUSTIC_GLSL = /* glsl */ `
vec2 hash22c(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float cellEdge(vec2 x, float t) {
  vec2 n = floor(x), f = fract(x);
  float f1 = 8.0, f2 = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 o = 0.5 + 0.45 * sin(t + 6.2831 * hash22c(n + g));
    vec2 r = g + o - f;
    float d = dot(r, r);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return sqrt(f2) - sqrt(f1);
}
float caustics(vec2 p, float t) {
  float a = cellEdge(p * 1.15 + vec2(t * 0.11, t * 0.07), t * 0.9);
  float b = cellEdge(p * 1.6 - vec2(t * 0.08, -t * 0.12) + 3.7, t * 1.2 + 2.0);
  float aw = fwidth(p.x * 1.6) * 1.5;
  float ca = 1.0 - smoothstep(0.0, 0.16 + aw, a);
  float cb = 1.0 - smoothstep(0.0, 0.14 + aw, b);
  // Fades to an even glow where the pattern is finer than a pixel.
  float fade = 1.0 - smoothstep(0.15, 0.6, aw);
  return mix(0.35, (ca * ca + cb * cb) * 0.9 + ca * cb * 1.6, fade);
}
`;

function createBasinMaterial(rock: PbrSet, sand: PbrSet, shared: SharedUniforms, waterY: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      tRDiff: { value: rock.diff }, tRNor: { value: rock.nor },
      tSDiff: { value: sand.diff }, tSNor: { value: sand.nor },
      uWaterY: { value: waterY },
      tNearH: { value: null },
      uNearBox: { value: new THREE.Vector4(0, 0, 1, 1) },
      uHasNear: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float aSky;
      attribute float aSun;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vSky;
      varying float vSun;
      void main() {
        vWorld = position;
        vNormal = normal;
        vSky = aSky;
        vSun = aSun;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${NOISE_GLSL}
      ${TRIPLANAR_GLSL}
      ${SKY_GLSL}
      ${STRATA_GLSL}
      ${WATER_GLSL}
      ${HAZE_GLSL}
      ${CAUSTIC_GLSL}
      uniform sampler2D tRDiff, tRNor, tSDiff, tSNor;
      uniform sampler2D tNearH;
      uniform vec4 uNearBox;
      uniform float uHasNear;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uWaterY;
      uniform float uTime;
      uniform float uRimY;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying float vSky;
      varying float vSun;
      void main() {
        vec3 p = vWorld;
        vec3 Ng = normalize(vNormal);
        float steep = 1.0 - smoothstep(0.55, 0.8, Ng.y);
        float above = p.y - uWaterY;

        // Navajo sandstone: salmon-orange rock with soft cross-bedding, desert
        // varnish streaking down the faces, and the tall pale band that the
        // lake's higher water left on every wall.
        vec3 pr = p * 0.21;
        vec3 dR = triSample(tRDiff, pr, Ng).rgb;
        vec3 avgR = textureLod(tRDiff, vec2(0.5), 12.0).rgb;
        vec3 detail = clamp(dR / max(avgR, vec3(0.03)), 0.3, 2.0);
        float warp = fbm3(vec3(p.x * 0.012, p.y * 0.02, p.z * 0.012));
        float s = p.y * 0.9 + 3.5 * warp;
        vec3 rock = mix(strataAlbedo(s), vec3(0.6, 0.36, 0.22), 0.6);
        // Cross-bedding: thin sweeping lines at a slant, faint.
        float xb = sin((p.y + (p.x - p.z) * 0.35 + warp * 9.0) * 2.2);
        rock *= 1.0 - 0.05 * smoothstep(0.7, 1.0, xb) * (1.0 - smoothstep(0.3, 1.2, fwidth(p.y * 2.2)));
        rock *= 0.86 + 0.28 * fbm3(vec3(p.x * 0.05, p.y * 0.03, p.z * 0.05));
        rock *= mix(vec3(1.0), detail, 0.5);
        float along = (p.x + p.z) * 0.22;
        float streak = smoothstep(0.5, 0.85, vnoise(vec3(along, p.y * 0.018, 2.0)) * 0.7 + vnoise(vec3(along * 3.1, p.y * 0.05, 5.0)) * 0.3);
        // The band's top edge is ragged where streaks run down over it.
        float ringTop = 14.0 + 5.0 * warp + 1.5 * vnoise(vec3(along * 2.0, 0.0, 3.0)) - 1.2 * streak;
        float ring = smoothstep(0.3, 0.7, above) * (1.0 - smoothstep(ringTop - 0.6, ringTop + 0.4, above));
        float varnish = streak * steep * smoothstep(ringTop, ringTop + 8.0, above);
        rock = mix(rock, rock * vec3(0.38, 0.3, 0.28), varnish * 0.7);
        vec3 pale = vec3(0.64, 0.55, 0.45) * mix(vec3(1.0), detail, 0.5) * (0.92 + 0.16 * vnoise(vec3(along * 3.0, p.y * 0.12, 9.0)));
        // Rust bleeding down into the band from the rock above.
        pale = mix(pale, vec3(0.7, 0.48, 0.34), 0.45 * streak * smoothstep(ringTop - 7.0, ringTop, above));
        rock = mix(rock, pale, ring * smoothstep(0.25, 0.6, steep));
        // Damp, darker rock in the splash zone just above the water.
        rock = mix(rock, rock * vec3(0.45, 0.42, 0.4), (1.0 - smoothstep(0.05, 0.5, above)) * step(-0.05, above));

        // Sand on the gentle slopes, damp at the water's edge.
        vec2 suv = p.xz * 0.6;
        vec3 sd = texture2D(tSDiff, suv).rgb;
        vec3 sAvg = textureLod(tSDiff, vec2(0.5), 12.0).rgb;
        vec3 sand = vec3(0.56, 0.4, 0.28) * mix(vec3(1.0), clamp(sd / max(sAvg, vec3(0.02)), 0.4, 1.8), 0.6);
        sand *= 0.9 + 0.2 * vnoise(vec3(p.xz * 0.2, 4.0));
        sand *= mix(1.0, 0.62, 1.0 - smoothstep(0.0, 0.45, above));
        float sandMask = 1.0 - smoothstep(0.45, 0.75, steep + 0.25 * (vnoise(vec3(p.xz * 0.15, 8.0)) - 0.5));
        vec3 albedo = mix(rock, sand, sandMask);

        vec3 nRock = triNormal(tRNor, pr, Ng, 0.5);
        vec3 nt = texture2D(tSNor, suv).xyz * 2.0 - 1.0;
        // Wind ripples on the dry beach, a few centimetres apart.
        float rw = fbm3(vec3(p.xz * 0.5, 7.0)) * 2.0;
        float rph = (p.z * 0.8 + p.x * 0.35) * 9.0 + rw * 6.0;
        float rAA = 1.0 - smoothstep(0.6, 2.0, fwidth(rph));
        float rip = cos(rph) * rAA * smoothstep(0.3, 1.0, above);
        sand *= 1.0 - 0.06 * smoothstep(0.4, 1.0, -cos(rph)) * rAA;
        vec3 nSand = normalize(Ng + vec3(nt.x, 0.0, -nt.y) * 0.5 + vec3(0.35, 0.0, 0.8) * rip * 0.18);
        vec3 N = normalize(mix(nRock, nSand, sandMask));

        float sun = vSun;
        if (uHasNear > 0.5) {
          // Near the mouth, march the sun ray over a fine height map: sharp,
          // properly shaped shadows instead of per-vertex ones.
          vec2 uv0 = (p.xz - uNearBox.xy) / uNearBox.zw;
          if (all(greaterThan(uv0, vec2(0.0))) && all(lessThan(uv0, vec2(1.0)))) {
            vec3 q = p + Ng * 0.45;
            float res = 1.0, t = 0.08;
            for (int i = 0; i < 56; i++) {
              vec3 sp = q + uSunDir * t;
              vec2 uv = (sp.xz - uNearBox.xy) / uNearBox.zw;
              if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0))) || sp.y > uRimY + 6.0) break;
              // A little slack: the 35 cm height map is coarser than steep walls.
              float d = sp.y - texture2D(tNearH, uv).r + 0.25;
              res = min(res, d / (t * 0.02 + 0.06));
              if (res < 0.0) break;
              t += max(0.12, t * 0.09);
            }
            float edge = min(min(uv0.x, 1.0 - uv0.x), min(uv0.y, 1.0 - uv0.y));
            sun = mix(vSun, clamp(res, 0.0, 1.0), smoothstep(0.0, 0.08, edge));
          }
        }
        vec3 E = uSunColor * max(dot(N, uSunDir), 0.0) * sun;
        float up = 0.5 + 0.5 * N.y;
        vec3 skyE = mix(uSkyHorizon, uSkyZenith, up) * 3.14159 * vSky;
        // Light thrown back by the sunlit sandstone around.
        // Sunlit sandstone all around throws warm light into the shade.
        vec3 bounce = uSunColor * max(uSunDir.y, 0.15) * vec3(0.5, 0.3, 0.19) * 0.85 * (1.0 - vSky * 0.6);
        if (above < 0.0) {
          // Under water: the light has crossed the water to get here, and the
          // rippled surface focuses the sun into a moving net.
          float depth = -above;
          vec2 q = p.xz - uSunDir.xz / max(uSunDir.y, 0.2) * depth;
          float c = caustics(q * (0.9 + 0.1 * depth), uTime);
          E *= exp(-(WATER_ABSORB + WATER_SCATTER) * depth / max(uSunDir.y, 0.2)) * mix(1.0, c * 1.4, smoothstep(0.03, 0.4, depth) * (1.0 - smoothstep(4.0, 14.0, depth)));
          skyE *= exp(-(WATER_ABSORB + WATER_SCATTER) * depth * 1.3);
          bounce *= exp(-WATER_ABSORB * depth * 1.3);
        }
        vec3 col = albedo / 3.14159 * (E + skyE + bounce);
        gl_FragColor = vec4(haze(col, p, uSunDir), 1.0);
      }`,
  });
}

function createWaterMaterial(shared: SharedUniforms, waterY: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      tRefract: { value: null },
      tReflect: { value: null },
      uReflectMatrix: { value: new THREE.Matrix4() },
      uHasReflect: { value: 0 },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uWaterY: { value: waterY },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying float vViewZ;
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mv = viewMatrix * vec4(vWorld, 1.0);
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      ${NOISE_GLSL}
      ${SKY_GLSL}
      ${WATER_GLSL}
      ${HAZE_GLSL}
      uniform sampler2D tRefract;
      uniform sampler2D tReflect;
      uniform mat4 uReflectMatrix;
      uniform float uHasReflect;
      uniform vec2 uResolution;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uTime;
      uniform float uWind;
      varying vec3 vWorld;
      varying float vViewZ;

      // Height of the wind-ruffled surface: a few octaves of drifting noise,
      // the finer ones faded out with distance so they never shimmer.
      float waveH(vec2 p, float lod) {
        float t = uTime;
        float h = 0.0;
        h += 0.11 * vnoise(vec3(p * 0.17 + vec2(t * 0.05, t * 0.03), t * 0.04));
        h += 0.045 * vnoise(vec3(p * 0.43 + vec2(-t * 0.09, t * 0.07), 1.0 + t * 0.07));
        h += 0.018 * vnoise(vec3(p * 1.13 + vec2(t * 0.21, -t * 0.12), 2.0 + t * 0.15)) * lod;
        h += 0.008 * vnoise(vec3(p * 2.9 + vec2(-t * 0.33, -t * 0.27), 3.0 + t * 0.3)) * lod * lod;
        h += 0.0035 * vnoise(vec3(p * 7.1 + vec2(t * 0.6, t * 0.45), 4.0 + t * 0.5)) * lod * lod * lod;
        return h * (0.35 + 1.4 * uWind);
      }
      float D_GGX(float NoH, float a) {
        float a2 = a * a;
        float d = NoH * NoH * (a2 - 1.0) + 1.0;
        return a2 / (3.14159 * d * d);
      }
      void main() {
        vec3 V = normalize(cameraPosition - vWorld);
        float dist = length(cameraPosition - vWorld);
        float lod = 1.0 - smoothstep(25.0, 140.0, dist);
        vec2 p = vWorld.xz;
        float e = mix(0.6, 0.06, lod);
        float h0 = waveH(p, lod);
        vec3 N = normalize(vec3(-(waveH(p + vec2(e, 0.0), lod) - h0) / e, 1.0, -(waveH(p + vec2(0.0, e), lod) - h0) / e));

        vec2 uv = gl_FragCoord.xy / uResolution;
        vec4 under = texture2D(tRefract, uv);
        float thick = max(under.a - vViewZ, 0.0);
        // Bend the view into the water; keep the straight view where the bent
        // ray would land on something in front of the surface.
        vec2 uvR = uv + N.xz * vec2(0.03, 0.05) * clamp(thick * 0.6, 0.0, 1.0) * lod;
        vec4 bent = texture2D(tRefract, uvR);
        if (bent.a > vViewZ) { under = bent; thick = bent.a - vViewZ; }
        // Path through the water: from the surface to the bed along the refracted ray.
        float cosV = max(dot(V, vec3(0.0, 1.0, 0.0)), 0.05);
        float path = thick * mix(1.0, 1.33 * cosV / sqrt(1.0 - (1.0 - cosV * cosV) / 1.77), 0.7);
        path = min(path, 400.0);
        vec3 ext = WATER_ABSORB + WATER_SCATTER;
        vec3 T = exp(-ext * path);
        // Light scattered towards the eye inside the water column.
        vec3 Ein = uSunColor * max(uSunDir.y, 0.0) * 0.6 + (uSkyZenith + uSkyHorizon) * 1.6;
        vec3 inscatter = Ein * (WATER_SCATTER / ext) * (1.0 - T) * 0.32;
        vec3 water = under.rgb * T + inscatter;

        vec3 R = reflect(-V, N);
        R.y = abs(R.y);
        vec3 refl;
        if (uHasReflect > 0.5) {
          vec4 rc = uReflectMatrix * vec4(vWorld, 1.0);
          vec2 ruv = rc.xy / rc.w + N.xz * vec2(0.06, 0.03) * lod;
          refl = texture2D(tReflect, clamp(ruv, vec2(0.001), vec2(0.999))).rgb;
        } else {
          refl = skyRadiance(R, uSunDir);
        }
        float NoV = max(dot(N, V), 0.0);
        float F = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
        // At the very edge of the shore the film is too thin to mirror much.
        F *= smoothstep(0.0, 0.12, thick);
        vec3 col = mix(water, refl, F);

        // Sun glitter from the steep facets of the ripples.
        vec3 H = normalize(V + uSunDir);
        float NoL = max(dot(N, uSunDir), 0.0);
        float a = mix(0.12, 0.035, lod);
        float spec = D_GGX(max(dot(N, H), 0.0), a) * (0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0)) / max(4.0 * NoV, 0.05);
        col += uSunColor * min(spec, 600.0) * NoL;
        gl_FragColor = vec4(haze(col, vWorld, uSunDir), 1.0);
      }`,
  });
}

/** Basin, lake bed and water, built in a worker and shaded with the sun's horizon. */
export class LakeScene {
  readonly lake: Lake;
  readonly basin: THREE.Mesh;
  readonly water: THREE.Mesh;
  readonly waterScene = new THREE.Scene();
  readonly waterMaterial: THREE.ShaderMaterial;
  ready = false;
  private worker: Worker | null = null;
  private sunId = 0;
  private pendingSun: [number, number, number] | null = null;
  private busy = false;
  private local: ReturnType<typeof buildLakeData> | null = null;

  constructor(canyon: Canyon, rock: PbrSet, sand: PbrSet, shared: SharedUniforms) {
    this.lake = new Lake(canyon);
    const geo = new THREE.BufferGeometry();
    this.basin = new THREE.Mesh(geo, createBasinMaterial(rock, sand, shared, this.lake.waterY));
    this.basin.frustumCulled = false;
    this.basin.visible = false;
    this.waterMaterial = createWaterMaterial(shared, this.lake.waterY);
    const w = new THREE.PlaneGeometry(this.lake.maxX - this.lake.minX, this.lake.maxZ - canyon.length - 0.5, 32, 32);
    w.rotateX(-Math.PI / 2);
    this.water = new THREE.Mesh(w, this.waterMaterial);
    this.water.position.set((this.lake.minX + this.lake.maxX) / 2, this.lake.waterY, (canyon.length + 0.5 + this.lake.maxZ) / 2);
    this.water.frustumCulled = false;
    this.waterScene.add(this.water);

    const init = { type: 'init' as const, seed: canyon.seed, length: canyon.length, height: canyon.height, fine: 0.4 };
    try {
      this.worker = new LakeWorker();
      this.worker.onmessage = (e: MessageEvent<LakeBuilt | LakeSunResult>) => this.receive(e.data);
      this.worker.onerror = () => { this.worker = null; this.buildLocal(init); };
      this.worker.postMessage(init);
    } catch {
      this.buildLocal(init);
    }
  }

  private buildLocal(init: { seed: number; length: number; height: number; fine: number }) {
    this.local = buildLakeData(init.seed, init.length, init.height, init.fine);
    const { grid, normals, sky, near } = this.local;
    this.receive({ type: 'grid', xs: grid.xs, zs: grid.zs, heights: grid.heights, normals, sky, near });
  }

  private receive(msg: LakeBuilt | LakeSunResult) {
    if (msg.type === 'grid') {
      const nx = msg.xs.length, nz = msg.zs.length;
      const pos = new Float32Array(nx * nz * 3);
      for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const o = (j * nx + i) * 3;
        pos[o] = msg.xs[i]; pos[o + 1] = msg.heights[j * nx + i]; pos[o + 2] = msg.zs[j];
      }
      const index = new Uint32Array((nx - 1) * (nz - 1) * 6);
      let k = 0;
      for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
        index[k++] = a; index[k++] = c; index[k++] = b;
        index[k++] = b; index[k++] = c; index[k++] = d;
      }
      const geo = this.basin.geometry;
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(msg.normals, 3));
      geo.setAttribute('aSky', new THREE.BufferAttribute(msg.sky, 1));
      geo.setAttribute('aSun', new THREE.BufferAttribute(new Float32Array(nx * nz).fill(1), 1));
      geo.setIndex(new THREE.BufferAttribute(index, 1));
      const n = msg.near;
      const half = new Uint16Array(n.data.length);
      for (let i = 0; i < n.data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(n.data[i]);
      const tex = new THREE.DataTexture(half, n.w, n.h, THREE.RedFormat, THREE.HalfFloatType);
      tex.minFilter = tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      const u = (this.basin.material as THREE.ShaderMaterial).uniforms;
      u.tNearH.value = tex;
      u.uNearBox.value.set(n.minX, n.minZ, n.sizeX, n.sizeZ);
      u.uHasNear.value = 1;
      this.basin.visible = true;
      this.ready = true;
      if (this.pendingSun) { const d = this.pendingSun; this.pendingSun = null; this.setSun(d); }
      return;
    }
    if (msg.id !== this.sunId) { this.busy = false; if (this.pendingSun) this.flushSun(); return; }
    const attr = this.basin.geometry.getAttribute('aSun') as THREE.BufferAttribute;
    (attr.array as Float32Array).set(msg.vis);
    attr.needsUpdate = true;
    this.busy = false;
    if (this.pendingSun) this.flushSun();
  }

  /** Recompute the cliffs' shadows for a new sun; requests are coalesced. */
  setSun(dir: [number, number, number]) {
    this.pendingSun = dir;
    if (!this.ready || this.busy) return;
    this.flushSun();
  }

  private flushSun() {
    const dir = this.pendingSun;
    if (!dir) return;
    this.pendingSun = null;
    this.sunId++;
    if (this.worker) {
      this.busy = true;
      this.worker.postMessage({ type: 'sun', id: this.sunId, dir });
    } else if (this.local) {
      void import('../canyon/lake').then(({ sunVisibility }) => {
        const vis = sunVisibility(this.local!.lake, this.local!.grid, this.local!.normals, dir);
        this.receive({ type: 'sun', id: this.sunId, vis });
      });
    }
  }
}
