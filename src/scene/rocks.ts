// Fractured sandstone outcrops, deeply bedded river boulders with pebble aprons,
// densely packed wet/dry cobble bars, and fine canyon gravel.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SedimentMound, SlotDiorama } from '../canyon/diorama';
import { clamp, fbm2, fbm3, mulberry32, smoothstep } from '../canyon/noise';
import type { RockFootprint } from './contact';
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
  planes.push([0, -1, 0, 0.38 + rand() * 0.16]); // broad resting base

  const sx = 0.86 + rand() * 0.44;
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
    ao[i] = 0.36 + 0.64 * smoothstep(-0.55, 0.38, y);
  }
  geo.setAttribute('aAO', new THREE.BufferAttribute(ao, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Water-worn river cobble: slightly faceted, flattened, asymmetric stone. */
function riverCobbleGeo(rand: () => number, detail: number): THREE.BufferGeometry {
  let geo: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  geo = mergeVertices(geo);

  const sx = 0.82 + rand() * 0.56;
  const sy = 0.44 + rand() * 0.32;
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
    ao[i] = 0.42 + 0.58 * smoothstep(-0.65, 0.28, y);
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
  floorY: number;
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
  const floorYs = new Float32Array(items.length);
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
    floorYs[i] = it.floorY;
  }
  mesh.instanceMatrix.needsUpdate = true;
  geo.setAttribute('iColor', new THREE.InstancedBufferAttribute(colors, 3));
  geo.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seeds, 1));
  geo.setAttribute('iSky', new THREE.InstancedBufferAttribute(skies, 1));
  geo.setAttribute('iFloorY', new THREE.InstancedBufferAttribute(floorYs, 1));
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  return mesh;
}

// Grounded mineral river-stone palette calibrated for physical dry-vs-wet darkening:
// weathered river slate, grey-taupe granite, warm canyon sandstone, iron-brown quartzite, dark basalt.
const RIVER_PALETTE: [number, number, number][] = [
  [0.34, 0.36, 0.40], // weathered river slate
  [0.44, 0.42, 0.38], // warm grey-taupe granite
  [0.50, 0.41, 0.32], // muted warm sandstone-quartzite
  [0.42, 0.32, 0.24], // river-stained warm umber stone
  [0.52, 0.32, 0.20], // eroded Navajo sandstone cobble
  [0.22, 0.24, 0.27], // dark river basalt
  [0.38, 0.40, 0.42], // cool grey river stone
];

const SANDSTONE_PALETTE: [number, number, number][] = [
  [0.62, 0.34, 0.19],
  [0.52, 0.26, 0.14],
  [0.66, 0.42, 0.25],
  [0.44, 0.22, 0.13],
];

function pickColor(palette: [number, number, number][], rand: () => number): [number, number, number] {
  const base = palette[Math.floor(rand() * palette.length)];
  const jitter = 0.86 + rand() * 0.24;
  return [clamp(base[0] * jitter, 0.08, 0.72), clamp(base[1] * jitter, 0.08, 0.72), clamp(base[2] * jitter, 0.08, 0.72)];
}

export interface RockSurfaceField {
  /** Exact highest solid rock Y at world (x, z), or -100 if open sand. */
  rockTopAt(x: number, z: number): number;
  /** True if 3D point (x, y, z) lies inside or within margin of any solid boulder/cobble. */
  inStone(x: number, y: number, z: number, margin?: number): boolean;
  /** Approximate outward horizontal normal pushing away from nearby solid rock. */
  awayFromStone(x: number, y: number, z: number): [number, number];
}

export interface RockSystem {
  group: THREE.Group;
  materials: THREE.ShaderMaterial[];
  /** Emergent boulders in the grotto for sheltered moss/fern micro-habitats. */
  emergentBoulders: { x: number; y: number; z: number; r: number }[];
  /** Exact 3D triangle-rasterized rock surface heightfield for zero-clipping dense foliage placement. */
  surface: RockSurfaceField;
  /** Footprints for the shared 2D contact AO / silt / water-meniscus texture. */
  footprints: RockFootprint[];
  /** Physical sand-banking mounds passed to diorama.buildFloor(). */
  sedimentMounds: SedimentMound[];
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
  const footprints: RockFootprint[] = [];
  const sedimentMounds: SedimentMound[] = [];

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

  /** Scatter tightly nestled collar cobbles & grit hugging a boulder's sand junction. */
  const addSeamApron = (
    cx: number,
    cz: number,
    rx: number,
    rz: number,
    inStream: boolean,
    nCollarCobbles: number,
    nCollarGravel: number
  ) => {
    const pal = inStream ? RIVER_PALETTE : SANDSTONE_PALETTE;
    for (let k = 0; k < nCollarCobbles; k++) {
      const ang = (k / Math.max(nCollarCobbles, 1)) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const radial = 0.72 + rand() * 0.44;
      const px = cx + Math.cos(ang) * rx * radial;
      const pz = cz + Math.sin(ang) * rz * radial;
      const fy = diorama.floorY(px, pz);
      const s = 0.038 + Math.pow(rand(), 1.8) * 0.075;
      const cIdx = Math.floor(rand() * cobbleGeos.length);
      cobbleBuckets[cIdx].push({
        x: px,
        y: fy - s * 0.14,
        z: pz,
        sx: s * (0.88 + rand() * 0.42),
        sy: s * (0.55 + rand() * 0.36),
        sz: s * (0.85 + rand() * 0.42),
        rx: (rand() - 0.5) * 0.26,
        ry: rand() * Math.PI * 2,
        rz: (rand() - 0.5) * 0.26,
        color: pickColor(pal, rand),
        seed: rand(),
        sky: diorama.skyFactor(px, Math.max(fy, 0), pz),
        floorY: fy,
      });
    }
    for (let k = 0; k < nCollarGravel; k++) {
      const ang = rand() * Math.PI * 2;
      const radial = 0.78 + rand() * 0.62;
      const px = cx + Math.cos(ang) * rx * radial;
      const pz = cz + Math.sin(ang) * rz * radial;
      const fy = diorama.floorY(px, pz);
      const s = 0.015 + Math.pow(rand(), 2.1) * 0.032;
      gravelItems.push({
        x: px,
        y: fy - s * 0.18,
        z: pz,
        sx: s * (0.85 + rand() * 0.45),
        sy: s * (0.50 + rand() * 0.36),
        sz: s * (0.85 + rand() * 0.45),
        rx: (rand() - 0.5) * 0.38,
        ry: rand() * Math.PI * 2,
        rz: (rand() - 0.5) * 0.38,
        color: pickColor(pal, rand),
        seed: rand(),
        sky: diorama.skyFactor(px, Math.max(fy, 0), pz),
        floorY: fy,
      });
    }
  };

  // 1) Wall-base fallen sandstone slabs & outcrops (anchoring wall-floor seams organically)
  const nWallSlabs = Math.round(52 * density);
  for (let i = 0; i < nWallSlabs; i++) {
    const z = 1.8 + rand() * (diorama.length - 3.6);
    const side: -1 | 1 = rand() < 0.5 ? -1 : 1;
    const wallX = diorama.wallSample(side, z, 0.4).x;
    const inset = 0.05 + rand() * 0.38;
    const x = wallX - side * inset;
    const fy = diorama.floorY(x, z);
    const s = 0.24 + Math.pow(rand(), 1.6) * 0.62;
    const sx = s * (0.9 + rand() * 0.45);
    const sy = s * (0.6 + rand() * 0.52);
    const sz = s * (0.9 + rand() * 0.5);
    const y = fy - sy * 0.24;
    const bIdx = Math.floor(rand() * boulderGeos.length);
    boulderBuckets[bIdx].push({
      x, y, z,
      sx, sy, sz,
      rx: (rand() - 0.5) * 0.32,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.32,
      color: pickColor(SANDSTONE_PALETTE, rand),
      seed: rand(),
      sky: diorama.skyFactor(x, fy + sy * 0.45, z),
      floorY: fy,
    });
    const inStream = z > diorama.streamStart - 0.8;
    footprints.push({
      x, z,
      rx: sx * 0.85,
      rz: sz * 0.85,
      topAboveWater: y + sy * 0.72 - diorama.waterY,
      weight: 0.85,
      inWater: inStream && fy < diorama.waterY + 0.08,
    });
    sedimentMounds.push({ x, z, rx: sx * 0.9, rz: sz * 0.9, height: clamp(s * 0.09, 0.02, 0.055) });
    addSeamApron(x, z, sx * 0.78, sz * 0.78, inStream, Math.round(4 * density), Math.round(7 * density));
  }

  // 2) Hero river boulders deeply bedded in the turquoise cave grotto (wet waterline + dry crowns)
  const heroSpecs: [number, number, number][] = [
    [16.1, -0.58, 0.46],
    [17.3, 0.56, 0.38],
    [18.7, -0.18, 0.54], // mid-stream boulder splitting the turquoise current
    [19.8, -0.76, 0.56],
    [20.6, 0.52, 0.42],
    [21.9, -0.34, 0.48],
    [23.3, 0.38, 0.58],
    [24.8, -0.45, 0.52],
  ];
  for (const [z, uRel, s] of heroSpecs) {
    const cx = diorama.centerX(z);
    const hw = diorama.floorHalfWidth(z);
    const x = cx + uRel * hw;
    const fy = diorama.floorY(x, z);
    const bIdx = Math.floor(rand() * boulderGeos.length);
    const sx = s * (1.05 + rand() * 0.34);
    const sy = s * (0.76 + rand() * 0.24);
    const sz = s * (0.95 + rand() * 0.34);
    // Embed solidly into the riverbed while letting the wet shoulder & dry crown emerge naturally
    const minEmergent = fy < diorama.waterY - 0.22 ? diorama.waterY - sy * 0.32 : fy - sy * 0.06;
    const y = Math.min(fy + sy * 0.14, Math.max(fy - sy * 0.12, minEmergent));
    const topY = y + sy * 0.72;
    boulderBuckets[bIdx].push({
      x, y, z,
      sx, sy, sz,
      rx: (rand() - 0.5) * 0.18,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.18,
      color: pickColor(RIVER_PALETTE, rand),
      seed: rand(),
      sky: diorama.skyFactor(x, topY, z),
      floorY: fy + 0.03,
    });
    emergentBoulders.push({ x, y: topY, z, r: Math.max(sx, sz) * 1.12 });
    footprints.push({
      x, z,
      rx: sx * 0.86,
      rz: sz * 0.86,
      topAboveWater: topY - diorama.waterY,
      weight: 1.0,
      inWater: fy < diorama.waterY + 0.10,
    });
    sedimentMounds.push({ x, z, rx: sx * 0.92, rz: sz * 0.92, height: clamp(s * 0.11, 0.03, 0.065) });
    addSeamApron(x, z, sx * 0.82, sz * 0.82, true, Math.round(11 * density), Math.round(18 * density));
  }

  // Additional medium river rocks nestled along stream banks, wet margins & channel edges
  const nMedRocks = Math.round(76 * density);
  for (let i = 0; i < nMedRocks; i++) {
    const z = diorama.streamStart + 0.3 + rand() * (diorama.length - diorama.streamStart - 2.0);
    const cx = diorama.centerX(z);
    const hw = diorama.floorHalfWidth(z);
    const u = (rand() * 2 - 1) * 0.94;
    const x = cx + u * hw;
    const fy = diorama.floorY(x, z);
    const s = 0.15 + Math.pow(rand(), 1.85) * 0.28;
    const sx = s * (0.9 + rand() * 0.4);
    const sy = s * (0.58 + rand() * 0.34);
    const sz = s * (0.85 + rand() * 0.4);
    const y = fy - sy * 0.18;
    const bIdx = Math.floor(rand() * boulderGeos.length);
    boulderBuckets[bIdx].push({
      x, y, z,
      sx, sy, sz,
      rx: (rand() - 0.5) * 0.24,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.24,
      color: pickColor(RIVER_PALETTE, rand),
      seed: rand(),
      sky: diorama.skyFactor(x, fy + sy * 0.3, z),
      floorY: fy + 0.015,
    });
    const topAbove = y + sy * 0.68 - diorama.waterY;
    footprints.push({
      x, z,
      rx: sx * 0.85,
      rz: sz * 0.85,
      topAboveWater: topAbove,
      weight: clamp(s * 2.6, 0.48, 0.92),
      inWater: fy < diorama.waterY + 0.06 && topAbove > -0.18,
    });
    if (s > 0.22) {
      sedimentMounds.push({ x, z, rx: sx * 0.9, rz: sz * 0.9, height: clamp(s * 0.09, 0.018, 0.038) });
      addSeamApron(x, z, sx * 0.8, sz * 0.8, true, Math.round(5 * density), Math.round(8 * density));
    }
  }

  // 3) Hydrologically clustered river cobble bars along shallow shorelines & submerged bed
  const nCobbles = Math.round(1500 * density);
  const clusterSeed = diorama.seed ^ 0x918273;
  for (let i = 0; i < nCobbles; i++) {
    const z = diorama.streamStart - 0.6 + rand() * (diorama.length - diorama.streamStart - 0.8);
    const cx = diorama.centerX(z);
    const hw = diorama.floorHalfWidth(z);
    let u: number;
    if (rand() < 0.70) {
      u = 0.02 + rand() * 0.92;
    } else {
      u = -0.92 + rand() * 1.84;
    }
    const x = cx + u * hw;
    // Slight natural gravel-bar clustering so cobbles read as water-sorted pockets
    const cl = fbm2(x * 0.9, z * 0.55, clusterSeed, 2);
    if (cl < -0.24 && rand() < 0.55) continue;

    const fy = diorama.floorY(x, z);
    const s = 0.042 + Math.pow(rand(), 2.15) * 0.135;
    const sx = s * (0.85 + rand() * 0.45);
    const sy = s * (0.58 + rand() * 0.36);
    const sz = s * (0.85 + rand() * 0.45);
    const cIdx = Math.floor(rand() * cobbleGeos.length);
    cobbleBuckets[cIdx].push({
      x, y: fy - sy * 0.24, z,
      sx, sy, sz,
      rx: (rand() - 0.5) * 0.24,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.24,
      color: pickColor(RIVER_PALETTE, rand),
      seed: rand(),
      sky: diorama.skyFactor(x, Math.max(fy, 0), z),
      floorY: fy,
    });
    if (s > 0.085) {
      footprints.push({
        x, z,
        rx: sx * 0.88,
        rz: sz * 0.88,
        topAboveWater: fy + sy * 0.45 - diorama.waterY,
        weight: 0.45,
        inWater: fy < diorama.waterY + 0.02 && fy > diorama.waterY - 0.12,
      });
    }
  }

  // 4) Fine river gravel & dry sandstone chips for close-up micro-texture
  const nGravel = Math.round(2450 * density);
  for (let i = 0; i < nGravel; i++) {
    const inStream = rand() < 0.78;
    const z = inStream
      ? diorama.streamStart - 1.2 + rand() * (diorama.length - diorama.streamStart - 0.4)
      : 2.0 + rand() * (diorama.streamStart - 1.5);
    const cx = diorama.centerX(z);
    const hw = diorama.floorHalfWidth(z);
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
      x, y: fy - s * 0.24, z,
      sx: s * (0.85 + rand() * 0.45),
      sy: s * (0.50 + rand() * 0.36),
      sz: s * (0.85 + rand() * 0.45),
      rx: (rand() - 0.5) * 0.36,
      ry: rand() * Math.PI * 2,
      rz: (rand() - 0.5) * 0.36,
      color: pickColor(inStream ? RIVER_PALETTE : SANDSTONE_PALETTE, rand),
      seed: rand(),
      sky: diorama.skyFactor(x, Math.max(fy, 0), z),
      floorY: fy,
    });
  }

  // Sync exact banked floor elevation onto every stone so rock-sand seam blending matches the floor mesh precisely
  const syncFloorY = (list: InstanceSpec[]) => {
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const by = diorama.floorYWithMounds(it.x, it.z, sedimentMounds);
      const delta = by - it.floorY;
      it.floorY = by;
      // Lift small cobbles & gravel slightly with the banked sand apron while keeping big boulders deeply seated
      if (it.sy < 0.14 && delta > 0) {
        it.y += delta * 0.85;
      }
    }
  };
  for (const b of boulderBuckets) syncFloorY(b);
  for (const c of cobbleBuckets) syncFloorY(c);
  syncFloorY(gravelItems);

  // Rasterize actual displaced rock triangles into a high-res 2D top-height grid (4 cm cells)
  // so every individual plant stem, blade & leaf can query exact 3D rock collision in O(1).
  const gxMin = -8.0, gxSize = 16.0;
  const gzMin = -1.0, gzSize = diorama.length + 2.0;
  const gw = 400, gh = 800; // 4 cm resolution
  const topGrid = new Float32Array(gw * gh);
  topGrid.fill(-100);

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const dummyMat = new THREE.Object3D();

  const rasterizeBatch = (geo: THREE.BufferGeometry, items: InstanceSpec[], minSize: number) => {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const idx = geo.getIndex();
    const triCount = idx ? idx.count / 3 : pos.count / 3;
    const cellX = gxSize / gw;
    const cellZ = gzSize / gh;

    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      if (Math.max(it.sx, it.sy, it.sz) < minSize) continue;
      dummyMat.position.set(it.x, it.y, it.z);
      dummyMat.rotation.set(it.rx, it.ry, it.rz);
      dummyMat.scale.set(it.sx, it.sy, it.sz);
      dummyMat.updateMatrix();
      const mat = dummyMat.matrix;

      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        vA.fromBufferAttribute(pos, i0).applyMatrix4(mat);
        vB.fromBufferAttribute(pos, i1).applyMatrix4(mat);
        vC.fromBufferAttribute(pos, i2).applyMatrix4(mat);

        const minX = Math.min(vA.x, vB.x, vC.x) - 0.025;
        const maxX = Math.max(vA.x, vB.x, vC.x) + 0.025;
        const minZ = Math.min(vA.z, vB.z, vC.z) - 0.025;
        const maxZ = Math.max(vA.z, vB.z, vC.z) + 0.025;
        const maxY = Math.max(vA.y, vB.y, vC.y);

        const ix0 = Math.max(0, Math.floor((minX - gxMin) / cellX));
        const ix1 = Math.min(gw - 1, Math.ceil((maxX - gxMin) / cellX));
        const iz0 = Math.max(0, Math.floor((minZ - gzMin) / cellZ));
        const iz1 = Math.min(gh - 1, Math.ceil((maxZ - gzMin) / cellZ));

        const denom = (vB.z - vC.z) * (vA.x - vC.x) + (vC.x - vB.x) * (vA.z - vC.z);
        const invD = Math.abs(denom) > 1e-7 ? 1 / denom : 0;

        for (let iz = iz0; iz <= iz1; iz++) {
          const wz = gzMin + (iz + 0.5) * cellZ;
          for (let ix = ix0; ix <= ix1; ix++) {
            const wx = gxMin + (ix + 0.5) * cellX;
            let py = maxY;
            if (invD !== 0) {
              const w0 = ((vB.z - vC.z) * (wx - vC.x) + (vC.x - vB.x) * (wz - vC.z)) * invD;
              const w1 = ((vC.z - vA.z) * (wx - vC.x) + (vA.x - vC.x) * (wz - vC.z)) * invD;
              const w2 = 1 - w0 - w1;
              if (w0 < -0.18 || w1 < -0.18 || w2 < -0.18) continue;
              const cw0 = clamp(w0, 0, 1), cw1 = clamp(w1, 0, 1), cw2 = clamp(w2, 0, 1);
              const s = cw0 + cw1 + cw2 || 1;
              py = (vA.y * cw0 + vB.y * cw1 + vC.y * cw2) / s;
            }
            const gIdx = iz * gw + ix;
            if (py > topGrid[gIdx]) topGrid[gIdx] = py;
          }
        }
      }
    }
  };

  for (let i = 0; i < boulderGeos.length; i++) rasterizeBatch(boulderGeos[i], boulderBuckets[i], 0.05);
  for (let i = 0; i < cobbleGeos.length; i++) rasterizeBatch(cobbleGeos[i], cobbleBuckets[i], 0.055);

  const sampleGrid = (x: number, z: number): number => {
    const fx = ((x - gxMin) / gxSize) * gw - 0.5;
    const fz = ((z - gzMin) / gzSize) * gh - 0.5;
    const ix = clamp(Math.round(fx), 0, gw - 1);
    const iz = clamp(Math.round(fz), 0, gh - 1);
    return topGrid[iz * gw + ix];
  };

  const surface: RockSurfaceField = {
    rockTopAt(x, z) {
      return sampleGrid(x, z);
    },
    inStone(x, y, z, margin = 0.015) {
      // Check center + 4-neighbor small cross (conservative 3.5 cm horizontal safety envelope)
      const h = margin * 1.4;
      const t0 = sampleGrid(x, z);
      if (t0 > y - margin) return true;
      if (sampleGrid(x + h, z) > y - margin) return true;
      if (sampleGrid(x - h, z) > y - margin) return true;
      if (sampleGrid(x, z + h) > y - margin) return true;
      if (sampleGrid(x, z - h) > y - margin) return true;
      return false;
    },
    awayFromStone(x, y, z) {
      let ax = 0, az = 0;
      const step = 0.08;
      for (let a = 0; a < 8; a++) {
        const ang = (a / 8) * Math.PI * 2;
        const dx = Math.cos(ang), dz = Math.sin(ang);
        if (sampleGrid(x + dx * step, z + dz * step) > y - 0.02) {
          ax -= dx;
          az -= dz;
        }
      }
      const len = Math.hypot(ax, az);
      return len > 1e-4 ? [ax / len, az / len] : [0, 0];
    },
  };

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
    surface,
    footprints,
    sedimentMounds,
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
