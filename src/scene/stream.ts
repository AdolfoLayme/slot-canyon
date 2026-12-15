// The narrows: a shallow, silty stream over the floor, river cobbles of many
// kinds, gravel scattered through the sand, and grass where the banks stay damp.
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Canyon } from '../canyon/generator';
import { mulberry32, noise2 } from '../canyon/noise';
import { FLOOR_RES } from '../light/bakeFormat';
import type { BakeSurface } from '../light/bake';
import { NOISE_GLSL, SUN_SHADOW_GLSL } from './glsl';
import { SKY_GLSL } from '../light/model';
import { COMMON_FRAG, type SharedUniforms } from './materials';
import { CAUSTIC_GLSL } from './caustics';
import type { PbrSet } from './textures';

/** Water optics (per metre): the fine silt gives the stream its milky turquoise. */
export const WATER_GLSL = /* glsl */ `
const vec3 WATER_ABSORB = vec3(1.4, 0.22, 0.17);
const vec3 WATER_SCATTER = vec3(0.3, 1.1, 0.95);
`;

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
      ${SUN_SHADOW_GLSL}
      ${SKY_GLSL}
      ${WATER_GLSL}
      uniform sampler2D tRefract;
      uniform sampler2D tReflect;
      uniform mat4 uReflectMatrix;
      uniform float uHasReflect;
      uniform vec2 uResolution;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uTime;
      varying vec3 vWorld;
      varying float vViewZ;

      // A slow current runs down the narrows: riffles stretched along the flow,
      // drifting downstream, with finer ones that fade with distance.
      float waveH(vec2 p, float lod) {
        float t = uTime;
        vec2 q = vec2(p.x * 1.6, p.y);
        float h = 0.0;
        h += 0.010 * vnoise(vec3(q * 1.3 - vec2(0.0, t * 0.45), t * 0.12));
        h += 0.005 * vnoise(vec3(q * 3.1 - vec2(0.0, t * 0.7), 1.0 + t * 0.2));
        h += 0.0022 * vnoise(vec3(q * 7.3 - vec2(t * 0.1, t * 1.1), 2.0 + t * 0.35)) * lod;
        h += 0.0009 * vnoise(vec3(q * 17.0 - vec2(-t * 0.2, t * 1.6), 3.0 + t * 0.6)) * lod * lod;
        return h;
      }
      float D_GGX(float NoH, float a) {
        float a2 = a * a;
        float d = NoH * NoH * (a2 - 1.0) + 1.0;
        return a2 / (3.14159 * d * d);
      }
      void main() {
        vec3 V = normalize(cameraPosition - vWorld);
        float dist = length(cameraPosition - vWorld);
        float lod = 1.0 - smoothstep(6.0, 30.0, dist);
        vec2 p = vWorld.xz;
        float e = mix(0.08, 0.01, lod);
        float h0 = waveH(p, lod);
        vec3 N = normalize(vec3(-(waveH(p + vec2(e, 0.0), lod) - h0) / e, 1.0, -(waveH(p + vec2(0.0, e), lod) - h0) / e));

        vec2 uv = gl_FragCoord.xy / uResolution;
        vec4 under = texture2D(tRefract, uv);
        float thick = max(under.a - vViewZ, 0.0);
        vec2 uvR = uv + N.xz * vec2(0.05, 0.08) * clamp(thick * 2.0, 0.0, 1.0);
        vec4 bent = texture2D(tRefract, uvR);
        if (bent.a > vViewZ) { under = bent; thick = bent.a - vViewZ; }
        float cosV = max(dot(V, vec3(0.0, 1.0, 0.0)), 0.05);
        float path = min(thick * mix(1.0, 1.33 * cosV / sqrt(1.0 - (1.0 - cosV * cosV) / 1.77), 0.7), 60.0);
        vec3 ext = WATER_ABSORB + WATER_SCATTER;
        vec3 T = exp(-ext * path);
        // Down in the slot the silt is lit by the same dim bounce light as the
        // bed under it, so estimate that light from the bed seen through the water.
        float bedLum = dot(texture2D(tRefract, uv, 3.0).rgb, vec3(0.3, 0.55, 0.15));
        vec3 Ein = vec3(bedLum) * 7.0;
        vec3 inscatter = Ein * (WATER_SCATTER / ext) * (1.0 - T);
        vec3 water = under.rgb * T + inscatter;

        vec3 R = reflect(-V, N);
        R.y = abs(R.y);
        vec3 refl;
        if (uHasReflect > 0.5) {
          vec4 rc = uReflectMatrix * vec4(vWorld, 1.0);
          vec2 ruv = rc.xy / rc.w + N.xz * vec2(0.08, 0.05);
          refl = texture2D(tReflect, clamp(ruv, vec2(0.001), vec2(0.999))).rgb;
        } else {
          refl = skyRadiance(R, uSunDir) * 0.05;
        }
        float NoV = max(dot(N, V), 0.0);
        float F = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
        F *= smoothstep(0.0, 0.06, thick);
        vec3 col = mix(water, refl, F);
        // Sun glint where a beam falls on the water.
        vec3 H = normalize(V + uSunDir);
        float spec = D_GGX(max(dot(N, H), 0.0), 0.05) * (0.02 + 0.98 * pow(1.0 - max(dot(V, H), 0.0), 5.0)) / max(4.0 * NoV, 0.05);
        col += uSunColor * min(spec, 60.0) * max(dot(N, uSunDir), 0.0) * smoothstep(0.04, 0.2, thick) * sunVisibilityPCF(vWorld + vec3(0.0, 0.05, 0.0) + uSunDir * 0.1);
        // Soft edge where the stream laps onto the sand.
        float alpha = smoothstep(0.0, 0.012, thick);
        gl_FragColor = vec4(col, alpha);
      }`,
  });
}

/** Rock shader for instanced stones: bake light from the floor under each one. */
function createStoneMaterial(rock: PbrSet, bake: BakeSurface | null, shared: SharedUniforms, waterY: number, gravel: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      tANor: { value: rock.nor },
      tBake: { value: bake?.texture ?? null },
      tBakeDir: { value: bake?.dir ?? null },
      uBakeSize: { value: new THREE.Vector2(bake?.cols ?? 1, bake?.rows ?? 1) },
      uBakeScale: { value: new THREE.Vector2(0.5, 1) },
      uBakeMinRow: { value: 0 },
      uWaterY: { value: waterY },
    },
    vertexShader: /* glsl */ `
      attribute vec3 iColor;
      attribute vec2 iGrid;
      attribute float iSeed;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec2 vGrid;
      varying vec3 vColor;
      varying float vSeed;
      varying float vLocalY;
      varying vec3 vLocal;
      void main() {
        vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vGrid = iGrid;
        vColor = iColor;
        vSeed = iSeed;
        vLocalY = position.y;
        vLocal = position;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_FRAG}
      ${CAUSTIC_GLSL}
      uniform sampler2D tANor;
      uniform float uWaterY;
      varying vec3 vColor;
      varying float vSeed;
      varying float vLocalY;
      varying vec3 vLocal;
      void main() {
        vec3 Ng = normalize(vNormal);
        vec3 p = vWorld;
        vec3 lp = vLocal + vSeed * 17.0;
        // Speckled grains, darker flecks and, in some cobbles, quartz veins.
        float speck = vnoise(lp * 38.0) * 0.6 + vnoise(lp * 90.0) * 0.4;
        float blotch = fbm3(lp * 3.0);
        vec3 albedo = vColor * (0.82 + 0.3 * speck) * (0.85 + 0.3 * blotch);
        float vein = 1.0 - smoothstep(0.0, 0.045, abs(sin(dot(lp, vec3(2.1, 5.3, 1.7)) * 3.0 + blotch * 2.0)));
        albedo = mix(albedo, vec3(0.86, 0.84, 0.8), vein * step(0.62, fract(vSeed * 7.13)) * ${gravel ? '0.0' : '0.8'});
        float depth = uWaterY - p.y;
        float wet = smoothstep(-0.06, 0.0, depth);
        albedo *= mix(1.0, 0.55, wet);
        // A thin film of algae and silt on what stays under water.
        albedo = mix(albedo, albedo * vec3(0.75, 0.95, 0.8), smoothstep(0.0, 0.08, depth) * 0.6);
        vec3 N = normalize(mix(Ng, triNormal(tANor, lp * 1.4, Ng, 0.5), ${gravel ? '0.0' : '0.6'}));
        // Contact shadow: the underside sits in the sand.
        float ao = smoothstep(-0.95, 0.2, vLocalY);
        float vis = sunVisibilityPCF(p + Ng * 0.04 + uSunDir * 0.06);
        if (vis > 0.0) vis *= slotOpen(p + Ng * 0.04, uSunDir);
        vec3 direct = uSunColor * max(dot(N, uSunDir), 0.0) * vis;
        vec3 indirect = bakedIrradiance() * ao * (0.55 + 0.45 * N.y);
        vec3 col = albedo / 3.14159 * (direct + indirect);
        // Wet stones gleam.
        vec3 V = normalize(cameraPosition - p);
        vec3 H = normalize(V + uSunDir);
        float gloss = mix(0.04, 0.6, wet);
        float spec = pow(max(dot(N, H), 0.0), mix(30.0, 260.0, wet)) * gloss * (mix(8.0, 60.0, wet) / 8.0);
        col += uSunColor * spec * vis * max(dot(N, uSunDir), 0.0) * 0.12;
        float sky = pow(1.0 - max(dot(N, V), 0.0), 4.0) * wet * (1.0 - smoothstep(0.0, 0.02, depth));
        col += indirect * sky * 0.25;
        if (depth > 0.0) col *= 1.0 + caustics(p.xz, uTime) * vis * 1.4 * smoothstep(0.0, 0.05, depth);
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
}

function createGrassMaterial(bake: BakeSurface | null, shared: SharedUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      ...shared,
      tBake: { value: bake?.texture ?? null },
      tBakeDir: { value: bake?.dir ?? null },
      uBakeSize: { value: new THREE.Vector2(bake?.cols ?? 1, bake?.rows ?? 1) },
      uBakeScale: { value: new THREE.Vector2(0.5, 1) },
      uBakeMinRow: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 iColor;
      attribute vec2 iGrid;
      attribute float iSeed;
      uniform float uTime;
      uniform float uWind;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec2 vGrid;
      varying vec3 vColor;
      varying float vH;
      void main() {
        vec3 pos = position;
        float h = clamp(pos.y, 0.0, 1.0);
        // Blades lean and sway in the draught that runs down the slot.
        float sway = sin(uTime * (1.3 + fract(iSeed * 3.1)) + iSeed * 20.0 + pos.x * 3.0) * (0.04 + 0.1 * uWind);
        pos.x += sway * h * h;
        pos.z += sway * 0.5 * h * h;
        vec4 wp = modelMatrix * instanceMatrix * vec4(pos, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(instanceMatrix) * normal);
        vGrid = iGrid;
        vColor = iColor;
        vH = h;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      ${COMMON_FRAG}
      varying vec3 vColor;
      varying float vH;
      void main() {
        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 albedo = mix(vColor * 0.45, vColor * vec3(1.15, 1.1, 0.7), vH);
        float vis = sunVisibilityPCF(vWorld + vec3(0.0, 0.05, 0.0) + uSunDir * 0.06) * slotOpen(vWorld + vec3(0.0, 0.05, 0.0), uSunDir);
        float NoL = dot(N, uSunDir);
        // Thin leaves: light that comes through from behind glows yellow-green.
        vec3 direct = uSunColor * (max(NoL, 0.0) + max(-NoL, 0.0) * vec3(0.55, 0.65, 0.2)) * vis;
        vec3 indirect = bakedIrradiance() * (0.4 + 0.6 * vH);
        gl_FragColor = vec4(albedo / 3.14159 * (direct + indirect), 1.0);
      }`,
  });
}

/** A rounded, knobbly or angular stone of unit size from a subdivided icosahedron. */
function stoneGeometry(seed: number, detail: number, squash: [number, number, number], lumpy: number, facet: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  const merged = mergeVertices(g);
  const pos = merged.getAttribute('position') as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    let r = 1 + lumpy * noise2(v.x * 1.7 + v.z * 0.6, v.y * 1.7 - v.z * 0.9, seed) + 0.5 * lumpy * noise2(v.x * 4.1, v.y * 3.7 + v.z * 2.3, seed + 1);
    // Angular blocks: flatten towards a few random cleavage planes.
    if (facet > 0) {
      const rand = mulberry32(seed + 5);
      for (let k = 0; k < 6; k++) {
        const n = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
        const d = 0.72 + rand() * 0.2;
        const along = v.dot(n) * r;
        if (along > d) r *= 1 - facet * (1 - d / along);
      }
    }
    v.multiplyScalar(r);
    pos.setXYZ(i, v.x * squash[0], v.y * squash[1], v.z * squash[2]);
  }
  merged.computeVertexNormals();
  return merged;
}

interface StoneKind { geo: THREE.BufferGeometry; count: number; gravel?: boolean }

/** Stream, stones, gravel and grass for the whole canyon floor. */
export class StreamScene {
  readonly group = new THREE.Group();
  readonly waterScene = new THREE.Scene();
  readonly waterMaterial: THREE.ShaderMaterial;
  readonly water: THREE.Mesh;
  readonly waterY: number;
  private readonly gravel: { mesh: THREE.InstancedMesh; max: number }[] = [];

  constructor(canyon: Canyon, rock: PbrSet, bake: BakeSurface | null, shared: SharedUniforms) {
    this.waterY = canyon.waterY;
    shared.uWaterY.value = canyon.waterY;

    // --- water: a ribbon over the floor of the narrows -------------------
    const z0 = canyon.wetStart + 1, z1 = canyon.length;
    const steps = Math.ceil((z1 - z0) / 0.5);
    const pos = new Float32Array((steps + 1) * 2 * 3);
    for (let i = 0; i <= steps; i++) {
      const z = z0 + ((z1 - z0) * i) / steps;
      const b = canyon.floorBounds(z);
      pos.set([b.left - 0.3, canyon.waterY, z, b.right + 0.3, canyon.waterY, z], i * 6);
    }
    const idx: number[] = [];
    for (let i = 0; i < steps; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    wg.setIndex(idx);
    this.waterMaterial = createWaterMaterial(shared, canyon.waterY);
    this.waterMaterial.transparent = true;
    this.water = new THREE.Mesh(wg, this.waterMaterial);
    this.water.frustumCulled = false;
    this.waterScene.add(this.water);

    // --- stones -----------------------------------------------------------
    const kinds: StoneKind[] = [
      { geo: stoneGeometry(11, 2, [1, 0.62, 0.82], 0.1, 0), count: 1100 }, // river cobbles
      { geo: stoneGeometry(23, 2, [1, 0.38, 0.78], 0.08, 0), count: 520 }, // flat skimmers
      { geo: stoneGeometry(37, 3, [1, 0.8, 0.9], 0.2, 0), count: 40 }, // knobbly boulders
      { geo: stoneGeometry(51, 2, [1, 0.7, 0.85], 0.12, 0.85), count: 260 }, // fallen sandstone blocks
      { geo: stoneGeometry(67, 0, [1, 0.7, 0.85], 0.15, 0), count: 9000, gravel: true }, // gravel
    ];
    const river: [number, number, number][] = [
      [0.36, 0.42, 0.48], [0.29, 0.32, 0.36], [0.72, 0.68, 0.6], [0.8, 0.78, 0.74],
      [0.55, 0.31, 0.21], [0.19, 0.19, 0.21], [0.62, 0.44, 0.31], [0.47, 0.5, 0.52],
    ];
    const riverW = [3, 3, 2, 1.2, 1.5, 1, 2, 2];
    const sandstone: [number, number, number][] = [[0.62, 0.38, 0.26], [0.55, 0.32, 0.22], [0.7, 0.48, 0.34], [0.35, 0.22, 0.17]];
    const pick = (rand: () => number, cols: [number, number, number][], w: number[]) => {
      let t = rand() * w.reduce((a, b) => a + b, 0);
      for (let i = 0; i < cols.length; i++) { t -= w[i]; if (t <= 0) return cols[i]; }
      return cols[0];
    };
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), tp = new THREE.Vector3();
    const rand = mulberry32(canyon.seed ^ 0x5157);
    const CHUNK = 12;
    kinds.forEach((kind, k) => {
      const mat = createStoneMaterial(rock, bake, shared, canyon.waterY, !!kind.gravel);
      // Instances are collected first, then split into short stretches of the
      // canyon so the ones out of view are culled.
      const items: { z: number; m: THREE.Matrix4; c: number[]; g: number[]; s: number }[] = [];
      let guard = 0;
      while (items.length < kind.count && guard++ < kind.count * 30) {
        let z: number, u: number, size: number;
        if (kind.gravel) {
          z = 1 + rand() * (canyon.length - 2);
          u = 0.04 + rand() * 0.92;
          size = 0.006 + Math.pow(rand(), 3) * 0.03;
        } else if (k === 3) {
          // Blocks that broke off the walls lie at their foot along the dry slot.
          z = 2 + rand() * (canyon.wetStart + 6);
          u = rand() < 0.5 ? 0.02 + rand() * 0.16 : 0.82 + rand() * 0.16;
          size = 0.05 + Math.pow(rand(), 2.2) * 0.45;
        } else {
          z = canyon.wetStart + 2 + rand() * (canyon.length - canyon.wetStart - 3);
          u = 0.03 + rand() * 0.94;
          // Cobbles crowd the channel and the water's edge; few reach the walls.
          const dc = Math.abs(u - canyon.channelU(z));
          if (rand() > 0.25 + 0.75 * Math.exp(-((dc / 0.28) ** 2))) continue;
          size = k === 2 ? 0.3 + rand() * 0.55 : 0.035 + Math.pow(rand(), 2.4) * 0.26;
        }
        const fb = canyon.floorBounds(z);
        const x = THREE.MathUtils.lerp(fb.left, fb.right, u);
        const ground = canyon.floorAt(z, u);
        const b = canyon.bounds(z, ground + size);
        if (x - size < b.left + 0.02 || x + size > b.right - 0.02) continue;
        e.set((rand() - 0.5) * 0.4, rand() * Math.PI * 2, (rand() - 0.5) * 0.4);
        q.setFromEuler(e);
        const s = size * (0.8 + rand() * 0.4);
        sc.set(s, s * (0.85 + rand() * 0.3), s * (0.8 + rand() * 0.4));
        tp.set(x, ground - s * 0.28, z);
        const c = k === 3 || (kind.gravel && z < canyon.wetStart) ? pick(rand, sandstone, [3, 3, 2, 1]) : pick(rand, river, riverW);
        const j = 0.9 + rand() * 0.2;
        items.push({ z, m: new THREE.Matrix4().compose(tp, q, sc), c: [c[0] * j, c[1] * j, c[2] * j], g: [z * FLOOR_RES.alongPerMetre, u * FLOOR_RES.across], s: rand() });
      }
      for (let z0 = 0; z0 < canyon.length; z0 += CHUNK) {
        const part = items.filter(it => it.z >= z0 && it.z < z0 + CHUNK);
        if (!part.length) continue;
        const geo = kind.geo.clone();
        const mesh = new THREE.InstancedMesh(geo, mat, part.length);
        const color = new Float32Array(part.length * 3), grid = new Float32Array(part.length * 2), seed = new Float32Array(part.length);
        part.forEach((it, i) => { mesh.setMatrixAt(i, it.m); color.set(it.c, i * 3); grid.set(it.g, i * 2); seed[i] = it.s; });
        geo.setAttribute('iColor', new THREE.InstancedBufferAttribute(color, 3));
        geo.setAttribute('iGrid', new THREE.InstancedBufferAttribute(grid, 2));
        geo.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seed, 1));
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        this.group.add(mesh);
        if (kind.gravel) this.gravel.push({ mesh, max: part.length });
      }
    });

    // --- grass on the damp banks under the walls --------------------------
    const blades = 9;
    const gpos: number[] = [], gnor: number[] = [], gidx: number[] = [];
    const br = mulberry32(77);
    for (let b = 0; b < blades; b++) {
      const a = br() * Math.PI * 2, lean = 0.15 + br() * 0.45, h = 0.5 + br() * 0.5, w = 0.012 + br() * 0.01;
      const ox = (br() - 0.5) * 0.12, oz = (br() - 0.5) * 0.12;
      const dx = Math.cos(a), dz = Math.sin(a);
      const base = gpos.length / 3;
      for (let s = 0; s <= 4; s++) {
        const t = s / 4;
        const y = h * t, out = lean * h * t * t;
        const ww = w * (1 - t * 0.9);
        const cx = ox + dx * out, cz = oz + dz * out;
        gpos.push(cx - dz * ww, y, cz + dx * ww, cx + dz * ww, y, cz - dx * ww);
        gnor.push(dx, 0.4, dz, dx, 0.4, dz);
      }
      for (let s = 0; s < 4; s++) { const i = base + s * 2; gidx.push(i, i + 1, i + 2, i + 1, i + 3, i + 2); }
    }
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(gpos, 3));
    gg.setAttribute('normal', new THREE.Float32BufferAttribute(gnor, 3));
    gg.setIndex(gidx);
    const tufts = 420;
    const grass = new THREE.InstancedMesh(gg, createGrassMaterial(bake, shared), tufts);
    const gc = new Float32Array(tufts * 3), ggrid = new Float32Array(tufts * 2), gs = new Float32Array(tufts);
    let n = 0, guard = 0;
    while (n < tufts && guard++ < tufts * 40) {
      const z = canyon.wetStart + 3 + rand() * (canyon.length - canyon.wetStart - 5);
      // Clumps: grass grows in patches where seep water reaches the bank.
      if (noise2(z * 0.25, 3.3, 91) < 0.1) continue;
      const u = rand() < 0.5 ? 0.04 + rand() * 0.14 : 0.82 + rand() * 0.14;
      const ground = canyon.floorAt(z, u);
      if (ground < canyon.waterY + 0.04) continue;
      const fb = canyon.floorBounds(z);
      const x = THREE.MathUtils.lerp(fb.left, fb.right, u);
      const b = canyon.bounds(z, ground + 0.2);
      if (x < b.left + 0.03 || x > b.right - 0.03) continue;
      const s = 0.25 + rand() * 0.4;
      e.set(0, rand() * Math.PI * 2, 0);
      q.setFromEuler(e);
      m.compose(tp.set(x, ground - 0.02, z), q, sc.set(s, s * (0.7 + rand() * 0.6), s));
      grass.setMatrixAt(n, m);
      const dry = rand() < 0.25;
      gc.set(dry ? [0.42, 0.38, 0.18] : [0.2 + rand() * 0.08, 0.34 + rand() * 0.1, 0.1], n * 3);
      ggrid.set([z * FLOOR_RES.alongPerMetre, u * FLOOR_RES.across], n * 2);
      gs[n] = rand();
      n++;
    }
    grass.count = n;
    gg.setAttribute('iColor', new THREE.InstancedBufferAttribute(gc, 3));
    gg.setAttribute('iGrid', new THREE.InstancedBufferAttribute(ggrid, 2));
    gg.setAttribute('iSeed', new THREE.InstancedBufferAttribute(gs, 1));
    grass.computeBoundingSphere();
    this.group.add(grass);
  }

  /** Fraction of the gravel to draw (lower quality draws less). */
  setGravel(fraction: number) {
    for (const g of this.gravel) g.mesh.count = Math.round(g.max * fraction);
  }
}
