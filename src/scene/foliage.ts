// High-detail canyon shoreline botanicals: 3D V-folded smooth sedge tussocks,
// multi-segment rounded maidenhair ferns with central rachis & procedural leaf veins,
// and delicate ground-hugging creeping rosettes — strictly collision-cleared from all rocks.
import * as THREE from 'three';
import type { SedimentMound, SlotDiorama } from '../canyon/diorama';
import { clamp, mulberry32, smoothstep } from '../canyon/noise';
import type { VegFootprint } from './contact';
import { SHARED_GLSL, type CanyonUniforms } from './materials';
import type { RockCollider } from './rocks';

/**
 * Delicate ground-hugging creeping canyon clover / bryophyte rosettes:
 * tiny multi-segment rounded fan/ovate leaves lying gently across damp humus
 * (zero chunky vertical low-poly triangles).
 */
function buildGroundcoverGeometry(leaves: number, rand: () => number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const leafUvs: number[] = [];
  const sway: number[] = [];
  const baseAO: number[] = [];
  const kinds: number[] = [];
  const indices: number[] = [];

  let vOffset = 0;
  const segs = 4;

  for (let l = 0; l < leaves; l++) {
    const ang = (l / leaves) * Math.PI * 2 + (rand() - 0.5) * 0.7;
    const rad = Math.pow(rand(), 0.75) * 0.095;
    const bx = Math.cos(ang) * rad;
    const bz = Math.sin(ang) * rad;
    const edgeFade = 1 - smoothstep(0.04, 0.10, rad);
    const len = (0.016 + rand() * 0.018) * (0.65 + 0.45 * edgeFade);
    const maxW = len * (0.48 + rand() * 0.22);
    const lift = 0.008 + rand() * 0.014;
    const yaw = ang + (rand() - 0.5) * 0.9;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const sx = -dz, sz = dx;
    const aged = rand() < 0.22;

    const rBase = aged ? 0.095 : 0.036;
    const gBase = aged ? 0.082 : 0.088;
    const bBase = aged ? 0.036 : 0.022;
    const rTip = aged ? 0.145 : 0.072;
    const gTip = aged ? 0.118 : 0.155;
    const bTip = aged ? 0.050 : 0.034;

    const startV = vOffset;
    for (let s = 0; s <= segs; s++) {
      const v = s / segs;
      // Smooth rounded ovate/fan leaf outline (broad middle, soft rounded apex)
      const wEnv = Math.sin(Math.pow(v, 0.78) * Math.PI);
      const w = maxW * wEnv;
      const reach = len * v;
      const y = -0.004 + lift * Math.sin(v * Math.PI * 0.75) + 0.004 * v;
      const cx = bx + dx * reach;
      const cz = bz + dz * reach;

      const r = rBase + (rTip - rBase) * v;
      const g = gBase + (gTip - gBase) * v;
      const b = bBase + (bTip - bBase) * v;
      const aoV = 0.34 + 0.66 * smoothstep(0.0, 0.7, v);
      const cup = 0.0018 * wEnv;

      // 3-vertex cross section: left edge, subtle cupped center midrib, right edge
      positions.push(
        cx - sx * w, y + cup, cz - sz * w,
        cx, y, cz,
        cx + sx * w, y + cup, cz + sz * w
      );
      normals.push(
        -sx * 0.24, 0.97, -sz * 0.24,
        0, 1, 0,
        sx * 0.24, 0.97, sz * 0.24
      );
      colors.push(r, g, b, r * 0.90, g * 0.92, b * 0.90, r, g, b);
      leafUvs.push(0.0, v, 0.5, v, 1.0, v);
      sway.push(v * 0.06, v * 0.06, v * 0.06);
      baseAO.push(aoV, aoV * 0.94, aoV);
      kinds.push(2.0, 2.0, 2.0);
    }

    for (let s = 0; s < segs; s++) {
      const r0 = startV + s * 3;
      const r1 = r0 + 3;
      indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
      indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
    }
    vOffset += (segs + 1) * 3;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aLeafUv', new THREE.Float32BufferAttribute(leafUvs, 2));
  geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
  geo.setAttribute('aBaseAO', new THREE.Float32BufferAttribute(baseAO, 1));
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * High-detail 3D V-folded riparian sedge tussock:
 * 11 smooth Bezier arch segments per blade, 3-vertex V-channel cross section with recessed
 * midrib, dark earthy basal sheath crown, and natural dried ochre outer blades.
 */
function buildTussockGeometry(blades: number, rand: () => number): THREE.BufferGeometry {
  const segs = 11;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const leafUvs: number[] = [];
  const sway: number[] = [];
  const baseAO: number[] = [];
  const kinds: number[] = [];
  const indices: number[] = [];

  let vOffset = 0;
  for (let b = 0; b < blades; b++) {
    const outer = b >= blades * 0.48;
    const dried = outer && rand() < 0.34;
    const angle = (b / blades) * Math.PI * 2 + (rand() - 0.5) * 0.52;
    const baseR = (outer ? 0.012 : 0.002) + rand() * 0.022;
    const bx = Math.cos(angle) * baseR;
    const bz = Math.sin(angle) * baseR;
    const height = (outer ? 0.11 : 0.17) + rand() * 0.14;
    const droop = (outer ? 0.13 : 0.075) + rand() * 0.11;
    const width0 = 0.0062 + rand() * 0.0032;
    const twist = (rand() - 0.5) * 0.55;
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const hueShift = (rand() - 0.5) * 0.03;

    const startV = vOffset;
    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      // Smooth botanical taper (gentle belly near base, slender needle tip)
      const w = width0 * Math.pow(1 - t * 0.96, 0.85) * (0.85 + 0.25 * Math.sin(t * Math.PI));
      const reach = droop * (0.35 * t + 0.65 * t * t);
      const y = -0.022 + height * (1.28 * t - 0.52 * t * t * t);
      const cx = bx + dirX * reach;
      const cz = bz + dirZ * reach;

      // Subtle natural twist along the blade length
      const twAng = angle + twist * t;
      const sideX = -Math.sin(twAng);
      const sideZ = Math.cos(twAng);

      // Analytical tangent along arch for smooth continuous normals
      const dr = droop * (0.35 + 1.3 * t);
      const dy = height * (1.28 - 1.56 * t * t);
      const nxC = -dirX * dy;
      const nyC = Math.max(dr, 0.08);
      const nzC = -dirZ * dy;
      const nl = Math.hypot(nxC, nyC, nzC) || 1;
      const nx = nxC / nl, ny = nyC / nl, nz = nzC / nl;

      // V-channel depth folds the two halves of the blade around its central keel
      const fold = 0.0022 * (1 - t * 0.85);
      const sheath = 1 - smoothstep(0.06, 0.28, t);
      let r: number, g: number, bl: number;
      if (dried) {
        r = clamp(0.155 + t * 0.11 + hueShift, 0.05, 0.30);
        g = clamp(0.118 + t * 0.088 + hueShift * 0.5, 0.04, 0.23);
        bl = clamp(0.048 + t * 0.030, 0.02, 0.11);
      } else {
        r = clamp(0.042 + t * 0.082 + hueShift, 0.025, 0.18);
        g = clamp(0.088 + t * 0.138 + hueShift * 0.4, 0.05, 0.28);
        bl = clamp(0.024 + t * 0.028, 0.015, 0.09);
      }
      r = r * (1 - sheath) + 0.072 * sheath;
      g = g * (1 - sheath) + 0.052 * sheath;
      bl = bl * (1 - sheath) + 0.026 * sheath;

      const aoVal = 0.18 + 0.82 * smoothstep(0.0, 0.55, t);
      // Left edge, recessed V-keel center, right edge
      positions.push(
        cx - sideX * w + nx * fold, y + ny * fold, cz - sideZ * w + nz * fold,
        cx, y, cz,
        cx + sideX * w + nx * fold, y + ny * fold, cz + sideZ * w + nz * fold
      );
      const nLx = nx - sideX * 0.42, nLz = nz - sideZ * 0.42;
      const nLl = Math.hypot(nLx, ny, nLz) || 1;
      const nRx = nx + sideX * 0.42, nRz = nz + sideZ * 0.42;
      const nRl = Math.hypot(nRx, ny, nRz) || 1;
      normals.push(
        nLx / nLl, ny / nLl, nLz / nLl,
        nx, ny, nz,
        nRx / nRl, ny / nRl, nRz / nRl
      );
      colors.push(r, g, bl, r * 0.86, g * 0.88, bl * 0.86, r, g, bl);
      leafUvs.push(0.0, t, 0.5, t, 1.0, t);
      sway.push(t * t, t * t, t * t);
      baseAO.push(aoVal, aoVal * 0.92, aoVal);
      kinds.push(0.0, 0.0, 0.0);
    }

    for (let s = 0; s < segs; s++) {
      const r0 = startV + s * 3;
      const r1 = r0 + 3;
      indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
      indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
    }
    vOffset += (segs + 1) * 3;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aLeafUv', new THREE.Float32BufferAttribute(leafUvs, 2));
  geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
  geo.setAttribute('aBaseAO', new THREE.Float32BufferAttribute(baseAO, 1));
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * High-detail canyon maidenhair / riparian fern rosette:
 * 10 multi-tiered fronds, 12-segment curved 3D-channeled dark rachis stem,
 * and smooth 4-segment rounded-lanceolate cupped pinnate leaflets (zero jagged diamond shards).
 */
function buildFernClusterGeometry(fronds: number, rand: () => number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const leafUvs: number[] = [];
  const sway: number[] = [];
  const baseAO: number[] = [];
  const kinds: number[] = [];
  const indices: number[] = [];

  let vOffset = 0;
  for (let f = 0; f < fronds; f++) {
    const tier = f < 3 ? 0 : f < fronds - 2 ? 1 : 2;
    const yaw = (f / fronds) * Math.PI * 2 + (rand() - 0.5) * 0.44;
    const len = tier === 0 ? 0.12 + rand() * 0.05 : tier === 1 ? 0.20 + rand() * 0.09 : 0.16 + rand() * 0.06;
    const arch = tier === 0 ? 0.105 + rand() * 0.045 : tier === 1 ? 0.10 + rand() * 0.055 : 0.05 + rand() * 0.03;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const sx = -dz, sz = dx;
    const aged = tier === 2 && rand() < 0.65;

    const spinePos = (t: number): [number, number, number] => {
      const r = len * Math.pow(t, 0.94);
      const y = -0.02 + arch * Math.sin(t * Math.PI * 0.85) + (tier === 0 ? 0.038 * t : 0.012 * t);
      return [dx * r, y, dz * r];
    };

    // 1) Smooth 12-segment 3D-channeled dark brown-olive central stem (rachis)
    const stemSegs = 12;
    const stemStart = vOffset;
    for (let s = 0; s <= stemSegs; s++) {
      const t = s / stemSegs;
      const [cx, cy, cz] = spinePos(t);
      const w = 0.0028 * (1 - t * 0.72);
      const aoV = 0.16 + 0.84 * smoothstep(0.0, 0.45, t);
      positions.push(
        cx - sx * w, cy, cz - sz * w,
        cx, cy + w * 0.65, cz,
        cx + sx * w, cy, cz + sz * w
      );
      normals.push(-sx * 0.6, 0.8, -sz * 0.6, 0, 1, 0, sx * 0.6, 0.8, sz * 0.6);
      colors.push(0.062, 0.048, 0.024, 0.072, 0.058, 0.030, 0.062, 0.048, 0.024);
      leafUvs.push(0.0, t, 0.5, t, 1.0, t);
      sway.push(t * t, t * t, t * t);
      baseAO.push(aoV, aoV, aoV);
      kinds.push(0.0, 0.0, 0.0);
    }
    for (let s = 0; s < stemSegs; s++) {
      const r0 = stemStart + s * 3;
      const r1 = r0 + 3;
      indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
      indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
    }
    vOffset += (stemSegs + 1) * 3;

    // 2) Smooth multi-segment rounded-lanceolate cupped pinnate leaflets
    const pairs = tier === 0 ? 8 : 11;
    const pinnaSegs = 4;
    for (let p = 0; p < pairs; p++) {
      const t = 0.16 + ((p + 0.35) / pairs) * 0.80;
      const [cx, cy, cz] = spinePos(t);
      const env = Math.sin(clamp((t - 0.10) / 0.90, 0, 1) * Math.PI);
      const leafLen = (0.020 + 0.038 * env) * (tier === 0 ? 0.78 : 1.0);
      const maxW = leafLen * 0.30;
      const aoV = 0.20 + 0.80 * smoothstep(0.12, 0.68, t);

      const baseR = aged ? 0.105 : 0.038;
      const baseG = aged ? 0.108 : 0.092;
      const baseB = aged ? 0.034 : 0.022;
      const tipR = aged ? 0.165 : 0.088;
      const tipG = aged ? 0.148 : 0.185;
      const tipB = aged ? 0.045 : 0.035;

      for (const side of [-1, 1]) {
        // Leaflet grows outward and slightly forward along the frond
        const ldx = sx * side * 0.92 + dx * 0.39;
        const ldz = sz * side * 0.92 + dz * 0.39;
        const lLenN = Math.hypot(ldx, ldz) || 1;
        const ux = ldx / lLenN, uz = ldz / lLenN;
        const px = -uz, pz = ux;

        const pStart = vOffset;
        for (let k = 0; k <= pinnaSegs; k++) {
          const v = k / pinnaSegs;
          // Smooth organic rounded-lanceolate width profile (never a sharp diamond!)
          const wEnv = Math.sin(Math.pow(v, 0.72) * Math.PI);
          const w = maxW * wEnv;
          const reach = leafLen * v;
          // Gentle convex arch along the pinna length + subtle V-cup across its width
          const py = cy + leafLen * (0.16 * Math.sin(v * Math.PI * 0.88) - 0.14 * v * v);
          const cup = 0.0022 * wEnv;
          const ox = cx + ux * reach;
          const oz = cz + uz * reach;

          const mixT = clamp(t * 0.6 + v * 0.4, 0, 1);
          const r = baseR + (tipR - baseR) * mixT;
          const g = baseG + (tipG - baseG) * mixT;
          const b = baseB + (tipB - baseB) * mixT;

          positions.push(
            ox - px * w, py + cup, oz - pz * w,
            ox, py, oz,
            ox + px * w, py + cup, oz + pz * w
          );
          const nx0 = ux * (0.28 * v) - px * 0.26;
          const nz0 = uz * (0.28 * v) - pz * 0.26;
          const nl0 = Math.hypot(nx0, 0.94, nz0) || 1;
          const nx2 = ux * (0.28 * v) + px * 0.26;
          const nz2 = uz * (0.28 * v) + pz * 0.26;
          const nl2 = Math.hypot(nx2, 0.94, nz2) || 1;
          normals.push(
            nx0 / nl0, 0.94 / nl0, nz0 / nl0,
            ux * 0.22 * v, 0.97, uz * 0.22 * v,
            nx2 / nl2, 0.94 / nl2, nz2 / nl2
          );
          colors.push(r, g, b, r * 0.90, g * 0.92, b * 0.90, r, g, b);
          leafUvs.push(0.0, v, 0.5, v, 1.0, v);
          sway.push(t * t, t * t, t * t);
          baseAO.push(aoV, aoV * 0.94, aoV);
          kinds.push(1.0, 1.0, 1.0);
        }

        for (let k = 0; k < pinnaSegs; k++) {
          const r0 = pStart + k * 3;
          const r1 = r0 + 3;
          indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
          indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
        }
        vOffset += (pinnaSegs + 1) * 3;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aLeafUv', new THREE.Float32BufferAttribute(leafUvs, 2));
  geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
  geo.setAttribute('aBaseAO', new THREE.Float32BufferAttribute(baseAO, 1));
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kinds, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

function createFoliageMaterial(shared: CanyonUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexColors: true,
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      attribute vec2 aLeafUv;
      attribute float aSway;
      attribute float aBaseAO;
      attribute float aKind;
      attribute vec3 iTint;
      attribute float iSky;
      attribute float iPhase;
      uniform float uTime;
      uniform float uWind;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vCol;
      varying vec2 vLeafUv;
      varying float vSky;
      varying float vBaseAO;
      varying float vKind;
      varying float vViewZ;
      void main() {
        vec3 lp = position;
        float w = (0.24 + uWind * 0.95) * aSway;
        lp.x += sin(uTime * 1.65 + iPhase + lp.y * 5.0) * 0.015 * w;
        lp.z += cos(uTime * 1.3 + iPhase * 1.3) * 0.012 * w;
        vec4 wp = modelMatrix * instanceMatrix * vec4(lp, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vCol = color * iTint;
        vLeafUv = aLeafUv;
        vSky = iSky;
        vBaseAO = aBaseAO;
        vKind = aKind;
        vec4 mv = viewMatrix * wp;
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${SHARED_GLSL}
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vCol;
      varying vec2 vLeafUv;
      varying float vSky;
      varying float vBaseAO;
      varying float vKind;
      varying float vViewZ;

      void main() {
        if (uClipY > -50.0 && vWorld.y < uClipY) discard;
        vec3 Ng = normalize(vNormal);
        vec3 N = gl_FrontFacing ? Ng : -Ng;
        vec3 V = normalize(cameraPosition - vWorld);
        float NoV = max(dot(N, V), 0.02);
        float NoL = max(dot(N, uSunDir), 0.0);

        float shadow = sampleSunShadow(vWorld, N, NoL);
        float microVar = 0.88 + 0.24 * vnoise3(vWorld * 46.0);
        vec3 albedo = vCol * microVar;

        // Procedural botanical venation & subtle chlorophyll variation
        float centerDist = abs(vLeafUv.x - 0.5) * 2.0; // 0 at midrib, 1 at margin
        float midrib = exp(-centerDist * centerDist * 22.0);
        if (vKind < 0.5) {
          // Parallel longitudinal sedge striations + slightly darker central keel
          float stripes = 0.93 + 0.07 * sin(vLeafUv.x * 34.0);
          albedo *= stripes * mix(1.0, 0.86, midrib);
        } else {
          // Pinnate fern/groundcover veins radiating outward from central midvein
          float diag = sin((vLeafUv.y * 9.0 - centerDist * 3.8) * 6.28318);
          float vein = smoothstep(0.55, 1.0, diag) * (1.0 - centerDist * 0.45);
          albedo *= mix(0.95, 1.06, vein * 0.45) * mix(1.0, 0.88, midrib * 0.7);
          // Slight natural darkened margin
          albedo *= mix(1.0, 0.84, smoothstep(0.76, 1.0, centerDist));
        }

        // Damp root darkening near the water & wet humus contact
        float above = vWorld.y - uWaterY;
        float dampRoot = (1.0 - smoothstep(0.0, 0.08, above));
        albedo *= mix(1.0, 0.62, dampRoot);

        float ao = clamp(vBaseAO, 0.14, 1.0);
        float aoSculpt = pow(ao, 1.55);

        vec3 direct = albedo * uSunColor * (uSunStrength * 0.82) * 0.24 * NoL * shadow * ao;

        // Sun-gated subsurface translucency (stronger near thin leaf margins, muted on thick midribs)
        float backView = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 3.0);
        float thinTrans = (clamp(dot(-N, uSunDir), 0.0, 1.0) * 0.34 + backView * 0.42) * (0.75 + 0.35 * centerDist);
        vec3 sss = albedo * vec3(1.08, 1.24, 0.36) * thinTrans * uSunColor * (shadow * 0.85 + vSky * 0.14) * ao;

        // Subtle waxy cuticle specular highlight on damp leaves
        vec3 H = normalize(V + uSunDir);
        float leafSpec = ggxD(max(dot(N, H), 0.0), 0.32) * 0.048 * shadow * NoL * ao;
        float fresnelRim = pow(1.0 - NoV, 3.2) * (0.08 + 0.24 * vSky) * ao;

        vec3 skyCol = mix(uSkyZenith, uSkyHorizon, 0.42);
        float slit = pow(clamp(vSky, 0.0, 1.0), 1.45);
        vec3 skyFill = albedo * skyCol * (0.15 + 0.46 * slit) * (0.35 + 0.65 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
        vec3 warmWall = albedo * uBounceColor * (0.09 + 0.12 * slit);
        vec3 deepAmb = albedo * vec3(0.045, 0.078, 0.056);
        vec3 indirect = (skyFill + warmWall + deepAmb) * aoSculpt;

        vec3 col = direct + sss + indirect + uSunColor * leafSpec + albedo * skyCol * fresnelRim;

        if (uDepthPass > 0.5) {
          gl_FragColor = vec4(col, vViewZ);
        } else {
          gl_FragColor = vec4(col, 1.0);
        }
      }
    `,
  });
}

export interface FoliageSystem {
  group: THREE.Group;
  material: THREE.ShaderMaterial;
  footprints: VegFootprint[];
  dispose(): void;
}

export function createFoliageSystem(
  diorama: SlotDiorama,
  emergentBoulders: { x: number; y: number; z: number; r: number }[],
  rockColliders: readonly RockCollider[],
  sedimentMounds: readonly SedimentMound[],
  shared: CanyonUniforms,
  density: number
): FoliageSystem {
  const rand = mulberry32(diorama.seed ^ 0x2f01a6e);
  const group = new THREE.Group();
  const material = createFoliageMaterial(shared);

  interface PlantSpec {
    x: number; y: number; z: number;
    sx: number; sy: number; sz: number;
    rx: number; ry: number; rz: number;
    tint: [number, number, number];
    sky: number;
    phase: number;
  }

  const groundcover: PlantSpec[] = [];
  const tussocks: PlantSpec[] = [];
  const ferns: PlantSpec[] = [];
  const footprints: VegFootprint[] = [];
  const placedCenters: { x: number; z: number }[] = [];

  const plantTint = (): [number, number, number] => [
    0.80 + rand() * 0.24,
    0.85 + rand() * 0.20,
    0.76 + rand() * 0.18,
  ];

  /**
   * Strict collision clearance against ALL boulders, wall slabs, medium rocks, large cobbles,
   * and canyon walls so foliage never emerges from inside solid rock.
   * Returns outward push direction (away from nearest rock/wall) or null if blocked.
   */
  const checkPlacement = (
    x: number,
    z: number,
    fy: number,
    reach: number
  ): { awayX: number; awayZ: number } | null => {
    if (fy < diorama.waterY + 0.025 || fy > 0.46) return null;

    // 1) Canyon wall clearance (keep root + frond reach inside open corridor)
    const wallW = diorama.wallSample(-1, z, Math.max(0, fy + 0.14)).x;
    const wallE = diorama.wallSample(1, z, Math.max(0, fy + 0.14)).x;
    const wallMargin = reach * 0.45 + 0.05;
    if (x < wallW + wallMargin || x > wallE - wallMargin) return null;

    // 2) Strict clearance from EVERY boulder, slab, medium rock & emergent stone
    let awayX = 0;
    let awayZ = 0;
    for (let i = 0; i < rockColliders.length; i++) {
      const c = rockColliders[i];
      if (c.topY < fy + 0.025) continue;
      const dx = x - c.x;
      const dz = z - c.z;
      const d = Math.hypot(dx, dz);
      // Tall boulders get extra margin so arching stems stay cleanly outside the rock silhouette
      const tallRock = c.topY > fy + 0.09;
      const minClear = c.r + (tallRock ? 0.045 + reach * 0.36 : 0.015 + reach * 0.16);
      if (d < minClear) return null;

      // Record gentle lean vector away from nearby rocks
      const prox = minClear + 0.24;
      if (d < prox && d > 1e-4) {
        const w = (1 - (d - minClear) / 0.24) * (tallRock ? 1.0 : 0.35);
        awayX += (dx / d) * w;
        awayZ += (dz / d) * w;
      }
    }

    // 3) Avoid overlapping other dense plant centers
    for (let i = 0; i < placedCenters.length; i++) {
      if (Math.hypot(x - placedCenters[i].x, z - placedCenters[i].z) < 0.14) return null;
    }

    return { awayX, awayZ };
  };

  const addGroundedCluster = (x: number, z: number, scaleBias: number): boolean => {
    const fy = diorama.floorYWithMounds(x, z, sedimentMounds);
    const s = (0.56 + rand() * 0.48) * scaleBias;
    const reach = 0.22 * s;
    const clear = checkPlacement(x, z, fy, reach);
    if (!clear) return false;

    const sky = diorama.skyFactor(x, fy + 0.2, z);
    placedCenters.push({ x, z });

    // Lean slightly away from any adjacent rock or canyon wall toward open light
    const leanMag = Math.hypot(clear.awayX, clear.awayZ);
    const leanX = leanMag > 0.01 ? (clear.awayX / leanMag) * Math.min(leanMag, 1) * 0.14 : 0;
    const leanZ = leanMag > 0.01 ? (clear.awayZ / leanMag) * Math.min(leanMag, 1) * 0.14 : 0;

    // 1) Delicate creeping groundcover rosette hugging the damp humus collar
    const gcScale = (0.85 + rand() * 0.45) * scaleBias;
    groundcover.push({
      x, y: fy - 0.002, z,
      sx: gcScale, sy: gcScale, sz: gcScale,
      rx: (rand() - 0.5) * 0.08,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.08,
      tint: [0.82 + rand() * 0.20, 0.86 + rand() * 0.18, 0.78 + rand() * 0.16],
      sky,
      phase: rand() * Math.PI * 2,
    });

    // Stamp damp organic humus + mossy soil pad on the sand beneath the root crown
    footprints.push({ x, z, r: Math.max(reach * 0.85, 0.15), weight: 0.92 });

    // 2) Main fern rosette or V-folded sedge tussock
    const isFern = rand() < 0.52;
    const target = isFern ? ferns : tussocks;
    target.push({
      x, y: fy - 0.004, z,
      sx: s,
      sy: s * (0.84 + rand() * 0.28),
      sz: s,
      rx: leanZ + (rand() - 0.5) * 0.08,
      ry: rand() * Math.PI * 2,
      rz: -leanX + (rand() - 0.5) * 0.08,
      tint: plantTint(),
      sky,
      phase: rand() * Math.PI * 2,
    });

    // 3) Optional companion smaller plant in the same cleared soil pocket
    if (rand() < 0.45) {
      const ang = rand() * Math.PI * 2;
      const px = x + Math.cos(ang) * (0.11 + rand() * 0.07);
      const pz = z + Math.sin(ang) * (0.11 + rand() * 0.07);
      const pfy = diorama.floorYWithMounds(px, pz, sedimentMounds);
      const s2 = s * (0.58 + rand() * 0.28);
      if (checkPlacement(px, pz, pfy, 0.20 * s2)) {
        placedCenters.push({ x: px, z: pz });
        (isFern ? tussocks : ferns).push({
          x: px, y: pfy - 0.004, z: pz,
          sx: s2, sy: s2 * (0.84 + rand() * 0.26), sz: s2,
          rx: leanZ * 0.8 + (rand() - 0.5) * 0.08,
          ry: rand() * Math.PI * 2,
          rz: -leanX * 0.8 + (rand() - 0.5) * 0.08,
          tint: plantTint(),
          sky,
          phase: rand() * Math.PI * 2,
        });
      }
    }
    return true;
  };

  // A) Damp cliff-base seep pockets along both grotto banks (with collision retry so banks stay lush & rock-free)
  const targetBankClusters = Math.round(48 * density);
  let placedBank = 0;
  for (let attempt = 0; attempt < targetBankClusters * 16 && placedBank < targetBankClusters; attempt++) {
    const z = diorama.streamStart + 0.7 + rand() * (diorama.length - diorama.streamStart - 2.0);
    const side: -1 | 1 = rand() < 0.56 ? 1 : -1;
    const wallX = diorama.wallSample(side, z, 0.25).x;
    const inset = 0.18 + rand() * 0.92;
    const x = wallX - side * inset;
    if (addGroundedCluster(x, z, 0.92 + rand() * 0.26)) placedBank++;
  }

  // B) Sheltered damp pockets strictly OUTSIDE & beside emergent shoreline boulders
  for (const b of emergentBoulders) {
    let added = 0;
    for (let attempt = 0; attempt < 24 && added < 2; attempt++) {
      const ang = rand() * Math.PI * 2;
      const dist = b.r + 0.16 + rand() * 0.26;
      const px = b.x + Math.cos(ang) * dist;
      const pz = b.z + Math.sin(ang) * dist;
      if (addGroundedCluster(px, pz, 0.84 + rand() * 0.24)) added++;
    }
  }

  // C) Low creeping groundcover rosettes along cleared damp shoreline pockets
  const targetGC = Math.round(32 * density);
  let placedGC = 0;
  for (let attempt = 0; attempt < targetGC * 8 && placedGC < targetGC; attempt++) {
    const z = diorama.streamStart + 0.6 + rand() * (diorama.length - diorama.streamStart - 2.0);
    const side: -1 | 1 = rand() < 0.6 ? 1 : -1;
    const wallX = diorama.wallSample(side, z, 0.2).x;
    const x = wallX - side * (0.18 + rand() * 0.58);
    const fy = diorama.floorYWithMounds(x, z, sedimentMounds);
    if (!checkPlacement(x, z, fy, 0.11)) continue;
    const ts = 0.75 + rand() * 0.55;
    groundcover.push({
      x, y: fy - 0.002, z,
      sx: ts, sy: ts, sz: ts,
      rx: (rand() - 0.5) * 0.08,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.08,
      tint: [0.80 + rand() * 0.20, 0.84 + rand() * 0.18, 0.76 + rand() * 0.16],
      sky: diorama.skyFactor(x, fy + 0.1, z),
      phase: rand() * Math.PI * 2,
    });
    footprints.push({ x, z, r: ts * 0.14, weight: 0.76 });
    placedGC++;
  }

  const meshes: THREE.InstancedMesh[] = [];
  const addBatch = (geo: THREE.BufferGeometry, list: PlantSpec[]) => {
    if (!list.length) { geo.dispose(); return; }
    const mesh = new THREE.InstancedMesh(geo, material, list.length);
    const tints = new Float32Array(list.length * 3);
    const skies = new Float32Array(list.length);
    const phases = new Float32Array(list.length);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(it.rx, it.ry, it.rz);
      dummy.scale.set(it.sx, it.sy, it.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      tints[i * 3] = it.tint[0];
      tints[i * 3 + 1] = it.tint[1];
      tints[i * 3 + 2] = it.tint[2];
      skies[i] = it.sky;
      phases[i] = it.phase;
    }
    mesh.instanceMatrix.needsUpdate = true;
    geo.setAttribute('iTint', new THREE.InstancedBufferAttribute(tints, 3));
    geo.setAttribute('iSky', new THREE.InstancedBufferAttribute(skies, 1));
    geo.setAttribute('iPhase', new THREE.InstancedBufferAttribute(phases, 1));
    mesh.frustumCulled = false;
    group.add(mesh);
    meshes.push(mesh);
  };

  addBatch(buildGroundcoverGeometry(28, rand), groundcover);
  addBatch(buildTussockGeometry(26, rand), tussocks);
  addBatch(buildFernClusterGeometry(10, rand), ferns);

  return {
    group,
    material,
    footprints,
    dispose() {
      for (const m of meshes) {
        m.geometry.dispose();
        m.dispose();
      }
      material.dispose();
    },
  };
}
