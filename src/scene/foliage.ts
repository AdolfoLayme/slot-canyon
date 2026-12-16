// Instanced canyon shoreline botanicals: fine curved sedge tussocks
// and delicate crevice ferns anchored strictly to damp soil/rock banks.
import * as THREE from 'three';
import type { SlotDiorama } from '../canyon/diorama';
import { clamp, mulberry32 } from '../canyon/noise';
import type { CanyonUniforms } from './materials';

function buildTussockGeometry(blades: number, rand: () => number): THREE.BufferGeometry {
  const segs = 5;
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const sway: number[] = [];
  const indices: number[] = [];

  let vOffset = 0;
  for (let b = 0; b < blades; b++) {
    const angle = (b / blades) * Math.PI * 2 + (rand() - 0.5) * 0.5;
    const baseR = rand() * 0.035;
    const bx = Math.cos(angle) * baseR;
    const bz = Math.sin(angle) * baseR;
    const height = 0.14 + rand() * 0.18;
    const droop = 0.09 + rand() * 0.15;
    const width0 = 0.008 + rand() * 0.005;
    const sideX = -Math.sin(angle);
    const sideZ = Math.cos(angle);
    const dirX = Math.cos(angle);
    const dirZ = Math.sin(angle);
    const hueShift = (rand() - 0.5) * 0.08;

    for (let s = 0; s <= segs; s++) {
      const t = s / segs;
      const w = width0 * (1 - t * 0.92);
      const reach = droop * t * t;
      const y = height * (t - 0.24 * t * t * t);
      const cx = bx + dirX * reach;
      const cz = bz + dirZ * reach;
      const nx = dirX * 0.35;
      const ny = 0.9;
      const nz = dirZ * 0.35;
      const nl = Math.hypot(nx, ny, nz);

      // Deep shaded olive root -> fresh natural green tip
      const r = clamp(0.08 + t * 0.18 + hueShift, 0.03, 0.42);
      const g = clamp(0.15 + t * 0.29 + hueShift * 0.4, 0.07, 0.54);
      const bl = clamp(0.04 + t * 0.06, 0.02, 0.18);

      positions.push(cx - sideX * w, y, cz - sideZ * w);
      positions.push(cx + sideX * w, y, cz + sideZ * w);
      normals.push(nx / nl, ny / nl, nz / nl, nx / nl, ny / nl, nz / nl);
      colors.push(r, g, bl, r, g, bl);
      sway.push(t * t, t * t);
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
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

function buildFernClusterGeometry(fronds: number, rand: () => number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const sway: number[] = [];
  const indices: number[] = [];

  let vOffset = 0;
  for (let f = 0; f < fronds; f++) {
    const yaw = (f / fronds) * Math.PI * 2 + (rand() - 0.5) * 0.4;
    const len = 0.18 + rand() * 0.14;
    const arch = 0.09 + rand() * 0.1;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const sx = -dz, sz = dx;
    const pairs = 7;

    for (let p = 0; p < pairs; p++) {
      const t = (p + 0.5) / pairs;
      const cx = dx * len * t;
      const cz = dz * len * t;
      const cy = arch * Math.sin(t * Math.PI * 0.88) + 0.015;
      const leafLen = (0.048 + 0.025 * Math.sin(t * Math.PI)) * (1 - t * 0.35);
      const leafW = leafLen * 0.4;

      for (const side of [-1, 1]) {
        const lx = sx * side * leafLen + dx * leafLen * 0.22;
        const lz = sz * side * leafLen + dz * leafLen * 0.22;
        const ly = 0.01;
        const r = 0.09 + t * 0.15;
        const g = 0.21 + t * 0.25;
        const b = 0.05 + t * 0.05;
        positions.push(
          cx, cy, cz,
          cx + lx * 0.5 - dx * leafW * 0.5, cy + ly, cz + lz * 0.5 - dz * leafW * 0.5,
          cx + lx, cy + ly * 0.3, cz + lz,
          cx + lx * 0.5 + dx * leafW * 0.5, cy + ly, cz + lz * 0.5 + dz * leafW * 0.5
        );
        for (let k = 0; k < 4; k++) {
          normals.push(0, 1, 0);
          colors.push(r, g, b);
          sway.push(t * t);
        }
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
      attribute vec3 iTint;
      attribute float iSky;
      attribute float iPhase;
      uniform float uTime;
      uniform float uWind;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vCol;
      varying float vSky;
      varying float vViewZ;
      void main() {
        vec3 lp = position;
        float w = (0.3 + uWind * 1.1) * aSway;
        lp.x += sin(uTime * 1.8 + iPhase + lp.y * 5.0) * 0.022 * w;
        lp.z += cos(uTime * 1.4 + iPhase * 1.3) * 0.018 * w;
        vec4 wp = modelMatrix * instanceMatrix * vec4(lp, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vCol = color * iTint;
        vSky = iSky;
        vec4 mv = viewMatrix * wp;
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunStrength;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyHorizon;
      uniform vec3 uBounceColor;
      uniform float uDepthPass;
      uniform float uClipY;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vCol;
      varying float vSky;
      varying float vViewZ;

      void main() {
        if (uClipY > -50.0 && vWorld.y < uClipY) discard;
        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(cameraPosition - vWorld);

        float NoL = max(dot(N, uSunDir), 0.0);
        float backLit = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 3.0) * 0.35 + clamp(dot(-N, uSunDir), 0.0, 1.0) * 0.22;
        vec3 sss = vCol * vec3(1.15, 1.25, 0.45) * backLit * uSunColor * (0.18 + 0.42 * vSky);
        vec3 direct = vCol * uSunColor * uSunStrength * 0.14 * NoL * smoothstep(0.18, 0.85, vSky);
        vec3 skyFill = vCol * mix(uSkyZenith, uSkyHorizon, 0.42) * (0.15 + 0.42 * vSky);
        vec3 warmWall = vCol * uBounceColor * 0.12;
        vec3 col = direct + sss + skyFill + warmWall;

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
  dispose(): void;
}

export function createFoliageSystem(
  diorama: SlotDiorama,
  _emergentBoulders: { x: number; y: number; z: number; r: number }[],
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

  const tussocks: PlantSpec[] = [];
  const ferns: PlantSpec[] = [];

  // Fine riverside sedge tussocks & delicate ferns strictly tucked onto emergent banks near the cliff base
  const nPlants = Math.round(110 * density);
  for (let i = 0; i < nPlants; i++) {
    const z = diorama.streamStart + 0.6 + rand() * (diorama.length - diorama.streamStart - 2.0);
    const side: -1 | 1 = rand() < 0.65 ? 1 : -1;
    const wallX = diorama.wallSample(side, z, 0.25).x;
    const inset = 0.08 + rand() * 0.42;
    const x = wallX - side * inset;
    const fy = diorama.floorY(x, z);
    if (fy < diorama.waterY + 0.03 || fy > 0.55) continue;

    const s = 0.55 + rand() * 0.72;
    const target = rand() < 0.62 ? tussocks : ferns;
    target.push({
      x, y: fy - 0.015, z,
      sx: s, sy: s * (0.8 + rand() * 0.4), sz: s,
      rx: (rand() - 0.5) * 0.18,
      ry: rand() * Math.PI * 2,
      rz: -side * (0.08 + rand() * 0.16),
      tint: [0.82 + rand() * 0.34, 0.88 + rand() * 0.25, 0.76 + rand() * 0.22],
      sky: diorama.skyFactor(x, fy + 0.2, z),
      phase: rand() * Math.PI * 2,
    });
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

  addBatch(buildTussockGeometry(18, rand), tussocks);
  addBatch(buildFernClusterGeometry(8, rand), ferns);

  return {
    group,
    material,
    dispose() {
      for (const m of meshes) {
        m.geometry.dispose();
        m.dispose();
      }
      material.dispose();
    },
  };
}
