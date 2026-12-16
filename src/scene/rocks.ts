// Fractured sandstone outcrops, emergent river boulders, densely packed multi-colored
// river cobble bars, and fine gravel.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SlotDiorama } from '../canyon/diorama';
import { clamp, fbm3, mulberry32, smoothstep } from '../canyon/noise';
import type { PbrSet } from './textures';
import { createStoneMaterial, type CanyonUniforms } from './materials';

/**
 * Angular fractured boulder: icosahedron clipped by random joint planes with smooth-min,
 * creating realistic flat facets and eroded edges.
 */
function fracturedBoulderGeo(rand: () => number, detail: number, roundness: number, squash: number): THREE.BufferGeometry {
  let geo: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo);

  const planes: [number, number, number, number][] = [];
  const nPlanes = 10 + Math.floor(rand() * 6);
  for (let i = 0; i < nPlanes; i++) {
    const x = rand() * 2 - 1;
    const y = (rand() * 2 - 1) * 0.85;
    const z = rand() * 2 - 1;
    const l = Math.hypot(x, y, z) || 1;
    planes.push([x / l, y / l, z / l, 0.48 + rand() * 0.38]);
  }
  planes.push([0, -1, 0, 0.34 + rand() * 0.18]); // flat stable resting base

  const sx = 0.85 + rand() * 0.45;
  const sz = 0.78 + rand() * 0.42;
  const seed = Math.floor(rand() * 1e6);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const ao = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    let sum = 0;
    for (const [nx, ny, nz, d] of planes) {
      const c = Math.max(x * nx + y * ny + z * nz, 0.04);
      sum += Math.exp(-(d / c) / roundness);
    }
    let rad = Math.min(-roundness * Math.log(sum), 1.15);
    rad *= 1 + 0.18 * fbm3(x * 2.1, y * 2.1, z * 2.1, seed, 3) + 0.05 * fbm3(x * 6.5, y * 6.5, z * 6.5, seed + 17, 2);
    pos.setXYZ(i, x * rad * sx, y * rad * squash, z * rad * sz);
    ao[i] = 0.38 + 0.62 * smoothstep(-0.55, 0.38, y);
  }
  geo.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Water-worn river cobble: slightly faceted, flattened, asymmetric stone (never a plain sphere). */
function riverCobbleGeo(rand: () => number, detail: number): THREE.BufferGeometry {
  let geo: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo);

  const sx = 0.82 + rand() * 0.56;
  const sy = 0.46 + rand() * 0.34;
  const sz = 0.72 + rand() * 0.48;
  const seed = Math.floor(rand() * 1e6);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const ao = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n1 = fbm3(x * 1.9 + 2, y * 1.9, z * 1.9 - 1, seed, 3);
    const n2 = fbm3(x * 4.8, y * 4.8, z * 4.8, seed + 31, 2);
    const rad = 1 + 0.24 * n1 + 0.06 * n2;
    pos.setXYZ(i, (x * rad + y * 0.08) * sx, (y * rad + 0.04 * x * z) * sy, (z * rad - y * 0.07) * sz);
    ao[i] = 0.44 + 0.56 * smoothstep(-0.65, 0.28, y);
  }
  geo.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

interface InstanceSpec {
  x: number; y: number; z: number;
  sx: number; sy: number; sz: number;
  rx: number; ry: number; rz: number;
  color: [number, number, number];
  seed: number;
  sky: number;
}

function buildInstancedBatch(
  geo: THREE.BufferGeometry,
  mat: THREE.ShaderMaterial,
  items: InstanceSpec[],
  castShadow: boolean
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, items.length);
  const colors = new Float32Array(items.length * 3);
  const seeds = new Float32Array(items.length);
  const skies = new Float32Array(items.length);
  const dummy = new THREE.Object3D();

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    dummy.position.set(it.x, it.y, it.z);
    dummy.rotation.set(it.rx, it.ry, it.rz);
    dummy.scale.set(it.sx, it.sy, it.sz);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    colors[i * 3] = it.color[0];
    colors[i * 3 + 1] = it.color[1];
    colors[i * 3 + 2] = it.color[2];
    seeds[i] = it.seed;
    skies[i] = it.sky;
  }
  mesh.instanceMatrix.needsUpdate = true;
  geo.setAttribute('iColor', new THREE.InstancedBufferAttribute(colors, 3));
  geo.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  geo.setAttribute('iSky', new THREE.InstancedBufferAttribute(skies, 1));
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

// Natural mineral rock palettes matching real Zion/Antelope riverbeds:
// slate blue-grey, pale granite, cream quartz, warm ochre sandstone, dark basalt.
const RIVER_PALETTE: [number, number, number][] = [
  [0.42, 0.47, 0.53], // slate blue-grey
  [0.64, 0.66, 0.68], // pale granite
  [0.78, 0.74, 0.68], // warm cream quartz
  [0.54, 0.45, 0.37], // warm grey-tan
  [0.68, 0.46, 0.31], // eroded sandstone cobble
  [0.29, 0.32, 0.36], // dark river basalt
  [0.52, 0.58, 0.62], // cool blue-silver river stone
];

const SANDSTONE_PALETTE: [number, number, number][] = [
  [0.68, 0.38, 0.21],
  [0.58, 0.28, 0.15],
  [0.75, 0.48, 0.29],
  [0.48, 0.23, 0.14],
];

function pickColor(palette: [number, number, number][], rand: () => number): [number, number, number] {
  const base = palette[Math.floor(rand() * palette.length)];
  const jitter = 0.88 + rand() * 0.24;
  return [clamp(base[0] * jitter, 0.08, 0.92), clamp(base[1] * jitter, 0.08, 0.92), clamp(base[2] * jitter, 0.08, 0.92)];
}

export interface RockSystem {
  group: THREE.Group;
  materials: THREE.ShaderMaterial[];
  /** Emergent boulders in the grotto for moss/fern placement nearby. */
  emergentBoulders: { x: number; y: number; z: number; r: number }[];
  dispose(): void;
}

export function createRockSystem(
  diorama: SlotDiorama,
  rockTex: PbrSet,
  shared: CanyonUniforms,
  density: number
): RockSystem {
  const rand = mulberry32(diorama.seed ^ 0x51a7c0b);
  const group = new THREE.Group();
  const matBoulder = createStoneMaterial(rockTex, shared, false);
  const matGravel = createStoneMaterial(rockTex, shared, true);
  const emergentBoulders: { x: number; y: number; z: number; r: number }[] = [];

  const boulderGeos = [
    fracturedBoulderGeo(rand, 3, 0.09, 0.72),
    fracturedBoulderGeo(rand, 3, 0.11, 0.58),
    fracturedBoulderGeo(rand, 3, 0.08, 0.84),
  ];
  const cobbleGeos = [
    riverCobbleGeo(rand, 2),
    riverCobbleGeo(rand, 2),
    riverCobbleGeo(rand, 2),
  ];
  const gravelGeo = riverCobbleGeo(rand, 1);

  const boulderBuckets: InstanceSpec[][] = boulderGeos.map(() => []);
  const cobbleBuckets: InstanceSpec[][] = cobbleGeos.map(() => []);
  const gravelItems: InstanceSpec[] = [];

  // 1) Wall-base fallen sandstone slabs & outcrops (anchoring wall-floor seams organically)
  const nWallSlabs = Math.round(52 * density);
  for (let i = 0; i < nWallSlabs; i++) {
    const z = 1.8 + rand() * (diorama.length - 3.6);
    const side: -1 | 1 = rand() < 0.5 ? -1 : 1;
    const wallX = diorama.wallSample(side, z, 0.4).x;
    const inset = 0.05 + rand() * 0.38;
    const x = wallX - side * inset;
    const fy = diorama.floorY(x, z);
    const s = 0.24 + Math.pow(rand(), 1.6) * 0.65;
    const bIdx = Math.floor(rand() * boulderGeos.length);
    boulderBuckets[bIdx].push({
      x, y: fy - s * 0.22, z,
      sx: s * (0.9 + rand() * 0.45),
      sy: s * (0.6 + rand() * 0.55),
      sz: s * (0.9 + rand() * 0.5),
      rx: (rand() - 0.5) * 0.35,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.35,
      color: pickColor(SANDSTONE_PALETTE, rand),
      seed: rand(),
      sky: diorama.skyFactor(x, fy + s * 0.5, z),
    });
  }

  // 2) Hero river boulders in the turquoise cave grotto (some breaking the water surface!)
  const heroSpecs: [number, number, number][] = [
    [16.2, -0.55, 0.42],
    [17.4, 0.62, 0.34],
    [18.8, -0.15, 0.48], // mid-stream boulder breaking the current
    [19.9, -0.78, 0.52],
    [20.7, 0.55, 0.38],
    [22.1, -0.32, 0.44],
    [23.4, 0.38, 0.56],
    [24.8, -0.45, 0.50],
  ];
  for (const [z, uRel, s] of heroSpecs) {
    const cx = diorama.centerX(z);
    const hw = diorama.floorHalfWidth(z);
    const x = cx + uRel * hw;
    const fy = diorama.floorY(x, z);
    const bIdx = Math.floor(rand() * boulderGeos.length);
    const sy = s * (0.68 + rand() * 0.24);
    const y = fy + sy * 0.32;
    boulderBuckets[bIdx].push({
      x, y, z,
      sx: s * (1.05 + rand() * 0.35),
      sy,
      sz: s * (0.95 + rand() * 0.35),
      rx: (rand() - 0.5) * 0.22,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.22,
      color: pickColor(RIVER_PALETTE, rand),
      seed: rand(),
      sky: diorama.skyFactor(x, y + sy * 0.4, z),
    });
    emergentBoulders.push({ x, y: y + sy * 0.4, z, r: s });
  }

  // Additional medium river rocks scattered along stream banks & channel edges
  const nMedRocks = Math.round(68 * density);
  for (let i = 0; i < nMedRocks; i++) {
    const z = diorama.streamStart + 0.4 + rand() * (diorama.length - diorama.streamStart - 2.2);
    const cx = diorama.centerX(z);
    const hw = diorama.floorHalfWidth(z);
    const u = (rand() * 2 - 1) * 0.94;
    const x = cx + u * hw;
    const fy = diorama.floorY(x, z);
    const s = 0.14 + Math.pow(rand(), 1.9) * 0.26;
    const bIdx = Math.floor(rand() * boulderGeos.length);
    boulderBuckets[bIdx].push({
      x, y: fy - s * 0.12, z,
      sx: s * (0.9 + rand() * 0.4),
      sy: s * (0.55 + rand() * 0.35),
      sz: s * (0.85 + rand() * 0.4),
      rx: (rand() - 0.5) * 0.3,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.3,
      color: pickColor(RIVER_PALETTE, rand),
      seed: rand(),
      sky: diorama.skyFactor(x, fy + s * 0.2, z),
    });
  }

  // 3) Densely packed multi-colored river cobble bars along the shallow shoreline
  const nCobbles = Math.round(1450 * density);
  for (let i = 0; i < nCobbles; i++) {
    const z = diorama.streamStart - 0.6 + rand() * (diorama.length - diorama.streamStart - 1.0);
    const cx = diorama.centerX(z);
    const hw = diorama.floorHalfWidth(z);
    // Concentrate 72% of cobbles on the shallow right sandbar & waterline, 28% submerged across the bed
    let u: number;
    if (rand() < 0.72) {
      u = 0.04 + rand() * 0.90;
    } else {
      u = -0.92 + rand() * 1.84;
    }
    const x = cx + u * hw;
    const fy = diorama.floorY(x, z);
    const s = 0.042 + Math.pow(rand(), 2.2) * 0.135;
    const cIdx = Math.floor(rand() * cobbleGeos.length);
    cobbleBuckets[cIdx].push({
      x, y: fy - s * 0.18, z,
      sx: s * (0.85 + rand() * 0.45),
      sy: s * (0.65 + rand() * 0.4),
      sz: s * (0.85 + rand() * 0.45),
      rx: (rand() - 0.5) * 0.28,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.28,
      color: pickColor(RIVER_PALETTE, rand),
      seed: rand(),
      sky: diorama.skyFactor(x, Math.max(fy, 0), z),
    });
  }

  // 4) Fine river gravel & dry sandstone chips for close-up micro-texture
  const nGravel = Math.round(2400 * density);
  for (let i = 0; i < nGravel; i++) {
    const inStream = rand() < 0.78;
    const z = inStream
      ? diorama.streamStart - 1.2 + rand() * (diorama.length - diorama.streamStart - 0.4)
      : 2.0 + rand() * (diorama.streamStart - 1.5);
    const cx = diorama.centerX(z);
    const hw = diorama.floorHalfWidth(z);
    // In dry slot, sandstone grit collects along wall edges; in stream, gravel blankets the cobble bar & bed
    let u: number;
    if (!inStream) {
      const side = rand() < 0.5 ? -1 : 1;
      u = side * (0.62 + rand() * 0.38);
    } else if (rand() < 0.62) {
      u = -0.05 + rand() * 1.0;
    } else {
      u = (rand() * 2 - 1) * 0.96;
    }
    const x = cx + u * hw;
    const fy = diorama.floorY(x, z);
    const s = 0.014 + Math.pow(rand(), 2.4) * 0.038;
    gravelItems.push({
      x, y: fy - s * 0.22, z,
      sx: s * (0.85 + rand() * 0.45),
      sy: s * (0.55 + rand() * 0.4),
      sz: s * (0.85 + rand() * 0.45),
      rx: (rand() - 0.5) * 0.4,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.4,
      color: pickColor(inStream ? RIVER_PALETTE : SANDSTONE_PALETTE, rand),
      seed: rand(),
      sky: diorama.skyFactor(x, Math.max(fy, 0), z),
    });
  }

  const meshes: THREE.InstancedMesh[] = [];
  for (let i = 0; i < boulderGeos.length; i++) {
    if (boulderBuckets[i].length) {
      const m = buildInstancedBatch(boulderGeos[i], matBoulder, boulderBuckets[i], true);
      group.add(m);
      meshes.push(m);
    }
  }
  for (let i = 0; i < cobbleGeos.length; i++) {
    if (cobbleBuckets[i].length) {
      const m = buildInstancedBatch(cobbleGeos[i], matBoulder, cobbleBuckets[i], false);
      group.add(m);
      meshes.push(m);
    }
  }
  if (gravelItems.length) {
    const m = buildInstancedBatch(gravelGeo, matGravel, gravelItems, false);
    group.add(m);
    meshes.push(m);
  }

  return {
    group,
    materials: [matBoulder, matGravel],
    emergentBoulders,
    dispose() {
      for (const m of meshes) {
        m.geometry.dispose();
        m.dispose();
      }
      matBoulder.dispose();
      matGravel.dispose();
    },
  };
}
