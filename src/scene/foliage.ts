// Photorealistic canyon shoreline botanicals: feathery fibrous micro-moss tufts,
// multi-tiered arching maidenhair ferns with curved rachis & cupped pinnae,
// and riparian sedge tussocks rooted in damp humus collars.
import * as THREE from 'three';
import type { SedimentMound, SlotDiorama } from '../canyon/diorama';
import { clamp, mulberry32, smoothstep } from '../canyon/noise';
import type { VegFootprint } from './contact';
import { SHARED_GLSL, type CanyonUniforms } from './materials';

/**
 * Fibrous creeping bryophyte / micro-moss tuft: dozens of tiny overlapping leafy
 * shoots and miniature dark-olive root-crown sprigs hugging damp soil & stone seams
 * (never a smooth solid blob).
 */
function buildMossTuftGeometry(shoots: number, rand: () => number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const sway: number[] = [];
  const baseAO: number[] = [];
  const fuzz: number[] = [];
  const indices: number[] = [];

  let vOffset = 0;
  for (let s = 0; s < shoots; s++) {
    const ang = rand() * Math.PI * 2;
    const rad = Math.pow(rand(), 0.7) * 0.14;
    const bx = Math.cos(ang) * rad;
    const bz = Math.sin(ang) * rad;
    // Shorter shoots toward the outer margin so the tuft feathers seamlessly into damp humus
    const edgeFade = 1 - smoothstep(0.06, 0.15, rad);
    const len = (0.018 + rand() * 0.028) * (0.55 + 0.55 * edgeFade);
    const w = 0.0045 + rand() * 0.004;
    const lean = 0.35 + rand() * 0.65;
    const isLitter = rand() < 0.24;

    const dirX = Math.cos(ang + (rand() - 0.5) * 1.1);
    const dirZ = Math.sin(ang + (rand() - 0.5) * 1.1);
    const sideX = -dirZ;
    const sideZ = dirX;

    const midX = bx + dirX * len * lean * 0.48;
    const midZ = bz + dirZ * len * lean * 0.48;
    const midY = -0.006 + len * (isLitter ? 0.28 : 0.72);
    const tipX = bx + dirX * len * lean;
    const tipZ = bz + dirZ * len * lean;
    const tipY = -0.006 + len * (isLitter ? 0.12 : 0.88);

    const nx = dirX * 0.28;
    const nz = dirZ * 0.28;
    const nl = Math.hypot(nx, 0.92, nz) || 1;

    let r0: number, g0: number, b0: number;
    let r1: number, g1: number, b1: number;
    if (isLitter) {
      // Tiny dark damp fallen twig / decayed leaf litter anchoring the root crown
      r0 = 0.065; g0 = 0.048; b0 = 0.028;
      r1 = 0.125; g1 = 0.090; b1 = 0.048;
    } else {
      const v = rand() * 0.035;
      r0 = 0.030 + v * 0.5; g0 = 0.060 + v; b0 = 0.016;
      r1 = 0.065 + v; g1 = 0.135 + v * 1.3; b1 = 0.028 + v * 0.3;
    }

    positions.push(
      bx - sideX * w * 0.45, -0.010, bz - sideZ * w * 0.45,
      midX - sideX * w, midY, midZ - sideZ * w,
      tipX, tipY, tipZ,
      midX + sideX * w, midY, midZ + sideZ * w
    );
    normals.push(
      0, 1, 0,
      nx / nl, 0.92 / nl, nz / nl,
      nx / nl, 0.88 / nl, nz / nl,
      nx / nl, 0.92 / nl, nz / nl
    );
    colors.push(r0, g0, b0, r1, g1, b1, r1 * 1.08, g1 * 1.08, b1, r1, g1, b1);
    sway.push(0.0, 0.06, 0.14, 0.06);
    baseAO.push(0.20, 0.58, 0.88, 0.58);
    fuzz.push(isLitter ? 0.0 : 0.65, isLitter ? 0.0 : 0.85, isLitter ? 0.0 : 1.0, isLitter ? 0.0 : 0.85);
    indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
    vOffset += 4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
  geo.setAttribute('aBaseAO', new THREE.Float32BufferAttribute(baseAO, 1));
  geo.setAttribute('aFuzz', new THREE.Float32BufferAttribute(fuzz, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Dense riparian sedge tussock with dark earthy basal sheath crown,
 * arched tapered blades, and a natural fraction of dried ochre outer blades.
 */
function buildTussockGeometry(blades: number, rand: () => number): THREE.BufferGeometry {
  const segs = 6;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const sway: number[] = [];
  const baseAO: number[] = [];
  const fuzz: number[] = [];
  const indices: number[] = [];

  let vOffset = 0;
  for (let b = 0; b < blades; b++) {
    const outer = b >= blades * 0.50;
    const dried = outer && rand() < 0.36;
    const angle = (b / blades) * Math.PI * 2 + (rand() - 0.5) * 0.55;
    const baseR = (outer ? 0.016 : 0.004) + rand() * 0.032;
    const bx = Math.cos(angle) * baseR;
    const bz = Math.sin(angle) * baseR;
    const height = (outer ? 0.10 : 0.16) + rand() * 0.15;
    const droop = (outer ? 0.14 : 0.08) + rand() * 0.13;
    const width0 = 0.007 + rand() * 0.004;
    const sideX = -Math.sin(angle);
    const sideZ = Math.cos(angle);
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const hueShift = (rand() - 0.5) * 0.035;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const w = width0 * (1 - t * 0.94);
      const reach = droop * Math.pow(t, 1.75);
      // Tuck base -0.028 m deep into the dark humus/soil crown
      const y = -0.028 + height * (t * 1.12 - 0.36 * t * t * t);
      const cx = bx + dirX * reach;
      const cz = bz + dirZ * reach;

      const ty = height * (1.12 - 1.08 * t * t);
      const tr = droop * 1.75 * Math.pow(Math.max(t, 0.01), 0.75);
      const nx = dirX * ty - dirX * 0.12;
      const ny = Math.max(tr, 0.25);
      const nz = dirZ * ty - dirZ * 0.12;
      const nl = Math.hypot(nx, ny, nz) || 1;

      const sheath = 1 - smoothstep(0.06, 0.32, t);
      let r: number, g: number, bl: number;
      if (dried) {
        r = clamp(0.15 + t * 0.12 + hueShift, 0.05, 0.30);
        g = clamp(0.115 + t * 0.095 + hueShift * 0.5, 0.04, 0.23);
        bl = clamp(0.048 + t * 0.032, 0.02, 0.11);
      } else {
        r = clamp(0.042 + t * 0.088 + hueShift, 0.025, 0.19);
        g = clamp(0.088 + t * 0.145 + hueShift * 0.4, 0.05, 0.29);
        bl = clamp(0.024 + t * 0.030, 0.015, 0.09);
      }
      r = r * (1 - sheath) + 0.075 * sheath;
      g = g * (1 - sheath) + 0.055 * sheath;
      bl = bl * (1 - sheath) + 0.028 * sheath;

      const aoVal = 0.14 + 0.86 * smoothstep(0.0, 0.58, t);
      positions.push(cx - sideX * w, y, cz - sideZ * w);
      positions.push(cx + sideX * w, y, cz + sideZ * w);
      normals.push(
        (nx / nl - sideX * 0.25), ny / nl, (nz / nl - sideZ * 0.25),
        (nx / nl + sideX * 0.25), ny / nl, (nz / nl + sideZ * 0.25)
      );
      colors.push(r, g, bl, r, g, bl);
      sway.push(t * t, t * t);
      baseAO.push(aoVal, aoVal);
      fuzz.push(0.0, 0.0);
    }

    for (let s = 0; s < segs; s++) {
      const row0 = vOffset + s * 2;
      const row1 = row0 + 2;
      indices.push(row0, row0 + 1, row1, row0 + 1, row1 + 1, row1);
    }
    vOffset += (segs + 1) * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
  geo.setAttribute('aBaseAO', new THREE.Float32BufferAttribute(baseAO, 1));
  geo.setAttribute('aFuzz', new THREE.Float32BufferAttribute(fuzz, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Multi-tiered canyon maidenhair/riparian fern rosette with visible curved dark rachis
 * anchored into the root crown and cupped 3D pinnate leaflets.
 */
function buildFernClusterGeometry(fronds: number, rand: () => number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const sway: number[] = [];
  const baseAO: number[] = [];
  const fuzz: number[] = [];
  const indices: number[] = [];

  let vOffset = 0;
  for (let f = 0; f < fronds; f++) {
    const tier = f < 3 ? 0 : f < fronds - 3 ? 1 : 2;
    const yaw = (f / fronds) * Math.PI * 2 + (rand() - 0.5) * 0.48;
    const len = tier === 0 ? 0.12 + rand() * 0.06 : tier === 1 ? 0.21 + rand() * 0.10 : 0.17 + rand() * 0.08;
    const arch = tier === 0 ? 0.11 + rand() * 0.05 : tier === 1 ? 0.105 + rand() * 0.065 : 0.05 + rand() * 0.035;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const sx = -dz, sz = dx;
    const aged = tier === 2 && rand() < 0.72;

    const spinePos = (t: number): [number, number, number] => {
      const r = len * Math.pow(t, 0.95);
      const y = -0.024 + arch * Math.sin(t * Math.PI * 0.84) + (tier === 0 ? 0.04 * t : 0.012 * t);
      return [dx * r, y, dz * r];
    };

    // Slender dark-brown central stem (rachis) anchored deeply into the damp humus crown
    const stemSegs = 8;
    const stemStart = vOffset;
    for (let s = 0; s <= stemSegs; s++) {
      const t = s / stemSegs;
      const [cx, cy, cz] = spinePos(t);
      const w = 0.0034 * (1 - t * 0.72);
      const aoV = 0.14 + 0.86 * smoothstep(0.0, 0.48, t);
      positions.push(cx - sx * w, cy, cz - sz * w, cx + sx * w, cy, cz + sz * w);
      normals.push(0, 1, 0, 0, 1, 0);
      colors.push(0.065, 0.050, 0.025, 0.065, 0.050, 0.025);
      sway.push(t * t, t * t);
      baseAO.push(aoV, aoV);
      fuzz.push(0.0, 0.0);
    }
    for (let s = 0; s < stemSegs; s++) {
      const r0 = stemStart + s * 2;
      const r1 = r0 + 2;
      indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
    }
    vOffset += (stemSegs + 1) * 2;

    // Overlapping curved, slightly cupped pinnate leaflets
    const pairs = tier === 0 ? 7 : 10;
    for (let p = 0; p < pairs; p++) {
      const t = 0.16 + ((p + 0.4) / pairs) * 0.82;
      const [cx, cy, cz] = spinePos(t);
      const env = Math.sin(clamp((t - 0.10) / 0.90, 0, 1) * Math.PI);
      const leafLen = (0.025 + 0.045 * env) * (tier === 0 ? 0.78 : 1.0);
      const leafW = leafLen * 0.36;
      const aoV = 0.18 + 0.82 * smoothstep(0.12, 0.70, t);

      for (const side of [-1, 1]) {
        const lx = sx * side * leafLen + dx * leafLen * 0.26;
        const lz = sz * side * leafLen + dz * leafLen * 0.26;
        const midY = 0.008;
        const tipY = -0.0055;

        const baseR = aged ? 0.11 : 0.042;
        const baseG = aged ? 0.115 : 0.098;
        const baseB = aged ? 0.036 : 0.024;
        const tipR = aged ? 0.175 : 0.095;
        const tipG = aged ? 0.155 : 0.195;
        const tipB = aged ? 0.048 : 0.038;

        const r0 = baseR + (tipR - baseR) * t * 0.5;
        const g0 = baseG + (tipG - baseG) * t * 0.5;
        const b0 = baseB + (tipB - baseB) * t * 0.5;
        const r1 = baseR + (tipR - baseR) * t;
        const g1 = baseG + (tipG - baseG) * t;
        const b1 = baseB + (tipB - baseB) * t;

        const nxL = sx * side * 0.22 + dx * 0.14;
        const nzL = sz * side * 0.22 + dz * 0.14;
        const nl = Math.hypot(nxL, 0.94, nzL) || 1;
        positions.push(
          cx, cy, cz,
          cx + lx * 0.48 - dx * leafW * 0.5, cy + midY, cz + lz * 0.48 - dz * leafW * 0.5,
          cx + lx, cy + tipY, cz + lz,
          cx + lx * 0.48 + dx * leafW * 0.5, cy + midY, cz + lz * 0.48 + dz * leafW * 0.5
        );
        normals.push(
          0, 1, 0,
          nxL / nl, 0.94 / nl, nzL / nl,
          (nxL * 1.4) / nl, 0.85 / nl, (nzL * 1.4) / nl,
          nxL / nl, 0.94 / nl, nzL / nl
        );
        colors.push(r0, g0, b0, r1, g1, b1, r1 * 1.06, g1 * 1.06, b1, r1, g1, b1);
        sway.push(t * t, t * t, t * t * 1.1, t * t);
        baseAO.push(aoV * 0.85, aoV, aoV, aoV);
        fuzz.push(0.0, 0.0, 0.0, 0.0);

        indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
        vOffset += 4;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 1));
  geo.setAttribute('aBaseAO', new THREE.Float32BufferAttribute(baseAO, 1));
  geo.setAttribute('aFuzz', new THREE.Float32BufferAttribute(fuzz, 1));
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
      attribute float aSway;
      attribute float aBaseAO;
      attribute float aFuzz;
      attribute vec3 iTint;
      attribute float iSky;
      attribute float iPhase;
      uniform float uTime;
      uniform float uWind;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vCol;
      varying float vSky;
      varying float vBaseAO;
      varying float vFuzz;
      varying float vViewZ;
      void main() {
        vec3 lp = position;
        float w = (0.28 + uWind * 1.05) * aSway;
        lp.x += sin(uTime * 1.7 + iPhase + lp.y * 5.0) * 0.018 * w;
        lp.z += cos(uTime * 1.35 + iPhase * 1.3) * 0.014 * w;
        vec4 wp = modelMatrix * instanceMatrix * vec4(lp, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vCol = color * iTint;
        vSky = iSky;
        vBaseAO = aBaseAO;
        vFuzz = aFuzz;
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
      varying float vSky;
      varying float vBaseAO;
      varying float vFuzz;
      varying float vViewZ;

      void main() {
        if (uClipY > -50.0 && vWorld.y < uClipY) discard;
        vec3 Ng = normalize(vNormal);
        vec3 N = gl_FrontFacing ? Ng : -Ng;
        vec3 V = normalize(cameraPosition - vWorld);
        float NoV = max(dot(N, V), 0.02);
        float NoL = max(dot(N, uSunDir), 0.0);

        float shadow = sampleSunShadow(vWorld, N, NoL);
        float fineVar = 0.82 + 0.36 * vnoise3(vWorld * 42.0);
        vec3 albedo = vCol * fineVar;

        // Damp root darkening near the water & wet humus contact
        float above = vWorld.y - uWaterY;
        float dampRoot = (1.0 - smoothstep(0.0, 0.09, above)) * (1.0 - vFuzz * 0.4);
        albedo *= mix(1.0, 0.60, dampRoot);

        float ao = clamp(vBaseAO, 0.12, 1.0);
        float aoSculpt = pow(ao, 1.60);

        vec3 direct = albedo * uSunColor * uSunStrength * 0.22 * NoL * shadow * ao;

        // Subsurface translucency gated by real sunlight & sky visibility
        float backView = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 3.0);
        float thinTrans = clamp(dot(-N, uSunDir), 0.0, 1.0) * 0.32 + backView * 0.42;
        vec3 sss = albedo * vec3(1.08, 1.22, 0.36) * thinTrans * uSunColor * (shadow * 0.85 + vSky * 0.14) * (1.0 - vFuzz) * ao;

        vec3 H = normalize(V + uSunDir);
        float leafSpec = ggxD(max(dot(N, H), 0.0), 0.34) * 0.04 * (1.0 - vFuzz) * shadow * NoL * ao;
        float mossRim = pow(1.0 - NoV, 2.6) * vFuzz * (0.14 + 0.42 * vSky) * ao;

        vec3 skyCol = mix(uSkyZenith, uSkyHorizon, 0.40);
        float slit = pow(clamp(vSky, 0.0, 1.0), 1.5);
        vec3 skyFill = albedo * skyCol * (0.13 + 0.44 * slit) * (0.35 + 0.65 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
        vec3 warmWall = albedo * uBounceColor * (0.08 + 0.11 * slit);
        vec3 deepAmb = albedo * vec3(0.035, 0.068, 0.048);
        vec3 indirect = (skyFill + warmWall + deepAmb) * aoSculpt;

        vec3 col = direct + sss + indirect + uSunColor * leafSpec + albedo * vec3(0.88, 1.08, 0.50) * mossRim;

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

  const mossTufts: PlantSpec[] = [];
  const tussocks: PlantSpec[] = [];
  const ferns: PlantSpec[] = [];
  const footprints: VegFootprint[] = [];

  const plantTint = (): [number, number, number] => [
    0.78 + rand() * 0.26,
    0.84 + rand() * 0.22,
    0.74 + rand() * 0.18,
  ];

  const addGroundedCluster = (x: number, z: number, leanSide: number, scaleBias: number) => {
    const fy = diorama.floorYWithMounds(x, z, sedimentMounds);
    if (fy < diorama.waterY + 0.02 || fy > 0.48) return;
    const sky = diorama.skyFactor(x, fy + 0.2, z);

    // 1) Feathery fibrous micro-moss & root-crown litter collar right where stems meet the humus
    const tuftScale = (0.75 + rand() * 0.55) * scaleBias;
    mossTufts.push({
      x, y: fy - 0.004, z,
      sx: tuftScale,
      sy: tuftScale * (0.85 + rand() * 0.35),
      sz: tuftScale,
      rx: (rand() - 0.5) * 0.14,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.14,
      tint: [0.82 + rand() * 0.24, 0.86 + rand() * 0.20, 0.78 + rand() * 0.16],
      sky,
      phase: rand() * Math.PI * 2,
    });

    // Stamp damp organic humus + mossy soil ring onto the sand floor underneath
    footprints.push({ x, z, r: Math.max(tuftScale * 0.19, 0.16), weight: 0.94 });

    // 2) Plant a fern rosette or sedge tussock rooted straight into the dark humus collar
    const s = (0.56 + rand() * 0.56) * scaleBias;
    const isFern = rand() < 0.50;
    const target = isFern ? ferns : tussocks;
    target.push({
      x, y: fy - 0.005, z,
      sx: s,
      sy: s * (0.82 + rand() * 0.32),
      sz: s,
      rx: (rand() - 0.5) * 0.14,
      ry: rand() * Math.PI * 2,
      rz: -leanSide * (0.06 + rand() * 0.14),
      tint: plantTint(),
      sky,
      phase: rand() * Math.PI * 2,
    });

    if (rand() < 0.52) {
      const ang = rand() * Math.PI * 2;
      const px = x + Math.cos(ang) * (0.07 + rand() * 0.09);
      const pz = z + Math.sin(ang) * (0.07 + rand() * 0.09);
      const pfy = diorama.floorYWithMounds(px, pz, sedimentMounds);
      if (pfy >= diorama.waterY + 0.018 && pfy <= 0.48) {
        const s2 = s * (0.56 + rand() * 0.34);
        (isFern ? tussocks : ferns).push({
          x: px, y: pfy - 0.005, z: pz,
          sx: s2, sy: s2 * (0.82 + rand() * 0.30), sz: s2,
          rx: (rand() - 0.5) * 0.16,
          ry: rand() * Math.PI * 2,
          rz: -leanSide * (0.06 + rand() * 0.14),
          tint: plantTint(),
          sky,
          phase: rand() * Math.PI * 2,
        });
      }
    }
  };

  // A) Damp cliff-base seep pockets along both grotto banks
  const nBankClusters = Math.round(54 * density);
  for (let i = 0; i < nBankClusters; i++) {
    const z = diorama.streamStart + 0.6 + rand() * (diorama.length - diorama.streamStart - 2.0);
    const side: -1 | 1 = rand() < 0.62 ? 1 : -1;
    const wallX = diorama.wallSample(side, z, 0.25).x;
    const inset = 0.06 + rand() * 0.36;
    const x = wallX - side * inset;
    addGroundedCluster(x, z, side, 0.92 + rand() * 0.24);
  }

  // B) Sheltered damp pockets tucked directly behind emergent shoreline boulders
  for (const b of emergentBoulders) {
    const pockets = 1 + Math.floor(rand() * 2);
    for (let k = 0; k < pockets; k++) {
      const ang = rand() * Math.PI * 2;
      const px = b.x + Math.cos(ang) * (b.r * (0.82 + rand() * 0.34));
      const pz = b.z + Math.sin(ang) * (b.r * (0.82 + rand() * 0.34));
      addGroundedCluster(px, pz, Math.sign(px - diorama.centerX(pz)) || 1, 0.78 + rand() * 0.26);
    }
  }

  // C) Standalone low feathery moss & root-litter tufts along wet cliff margins
  const nExtraTufts = Math.round(42 * density);
  for (let i = 0; i < nExtraTufts; i++) {
    const z = diorama.streamStart + 0.5 + rand() * (diorama.length - diorama.streamStart - 1.8);
    const side: -1 | 1 = rand() < 0.6 ? 1 : -1;
    const wallX = diorama.wallSample(side, z, 0.2).x;
    const x = wallX - side * (0.04 + rand() * 0.48);
    const fy = diorama.floorYWithMounds(x, z, sedimentMounds);
    if (fy < diorama.waterY + 0.01 || fy > 0.34) continue;
    const ts = 0.65 + rand() * 0.65;
    mossTufts.push({
      x, y: fy - 0.004, z,
      sx: ts,
      sy: ts * (0.7 + rand() * 0.4),
      sz: ts,
      rx: (rand() - 0.5) * 0.14,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.14,
      tint: [0.78 + rand() * 0.24, 0.82 + rand() * 0.20, 0.74 + rand() * 0.16],
      sky: diorama.skyFactor(x, fy + 0.1, z),
      phase: rand() * Math.PI * 2,
    });
    footprints.push({ x, z, r: ts * 0.17, weight: 0.78 });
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

  addBatch(buildMossTuftGeometry(44, rand), mossTufts);
  addBatch(buildTussockGeometry(32, rand), tussocks);
  addBatch(buildFernClusterGeometry(12, rand), ferns);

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
