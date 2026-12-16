// Multi-layer grouped canyon botanicals with exact 3D rock-surface collision:
// 1) Analytic-SDF creeping moss/clover leaf-pair carpet hugging rock bases
// 2) Canvas2D botanical-atlas maidenhair fern rosettes (alphaToCoverage MSAA)
// 3) Dense fine arching hairgrass/sedge meadow bunches (per-blade 3D rock deflection)
// 4) Grouped multi-stem leafy riparian bushes with opposite 3D V-folded leaves & canopy AO
import * as THREE from 'three';
import type { SedimentMound, SlotDiorama } from '../canyon/diorama';
import { clamp, fbm2, mulberry32, smoothstep } from '../canyon/noise';
import type { VegFootprint } from './contact';
import { SHARED_GLSL, type CanyonUniforms } from './materials';
import type { RockSurfaceField } from './rocks';

// ---------------------------------------------------------------------------
// 1. Procedural 1024x512 Botanical Fern Frond Atlas (4 distinct lush variants)
// ---------------------------------------------------------------------------
function createFernAtlasTexture(rand: () => number): THREE.CanvasTexture {
  const W = 1024;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, W, H);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const drawLeaflet = (
    x0: number,
    y0: number,
    ang: number,
    len: number,
    halfW: number,
    fillStyle: string | CanvasGradient
  ) => {
    const dx = Math.cos(ang), dy = Math.sin(ang);
    const sx = -dy, sy = dx;
    const tipX = x0 + dx * len;
    const tipY = y0 + dy * len;
    const mid1X = x0 + dx * len * 0.38;
    const mid1Y = y0 + dy * len * 0.38;
    const mid2X = x0 + dx * len * 0.78;
    const mid2Y = y0 + dy * len * 0.78;

    ctx.fillStyle = fillStyle;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.bezierCurveTo(
      mid1X + sx * halfW * 1.15, mid1Y + sy * halfW * 1.15,
      mid2X + sx * halfW * 0.78, mid2Y + sy * halfW * 0.78,
      tipX, tipY
    );
    ctx.bezierCurveTo(
      mid2X - sx * halfW * 0.78, mid2Y - sy * halfW * 0.78,
      mid1X - sx * halfW * 1.15, mid1Y - sy * halfW * 1.15,
      x0, y0
    );
    ctx.closePath();
    ctx.fill();

    // Subtle lighter midvein along leaflet center
    ctx.strokeStyle = 'rgba(182, 224, 118, 0.34)';
    ctx.lineWidth = Math.max(1.0, halfW * 0.14);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + dx * len * 0.84, y0 + dy * len * 0.84);
    ctx.stroke();
  };

  for (let c = 0; c < 4; c++) {
    const cx = c * 256 + 128;
    const bend = (rand() - 0.5) * 26;
    const spineX = (t: number) => cx + bend * t * t;
    const spineY = (t: number) => H - 14 - t * (H - 30);

    // Draw tapering dark olive-brown central rachis (stem)
    for (let s = 0; s < 24; s++) {
      const t0 = s / 24, t1 = (s + 1) / 24;
      ctx.strokeStyle = `rgb(${Math.round(52 + t0 * 34)}, ${Math.round(62 + t0 * 58)}, ${Math.round(28 + t0 * 14)})`;
      ctx.lineWidth = 4.6 * (1 - t0 * 0.72);
      ctx.beginPath();
      ctx.moveTo(spineX(t0), spineY(t0));
      ctx.lineTo(spineX(t1), spineY(t1));
      ctx.stroke();
    }

    // 15..18 pairs of gracefully arching pinnate leaflets with lobed sub-pinnae
    const pairs = 15 + Math.floor(rand() * 4);
    for (let p = 0; p < pairs; p++) {
      const t = 0.08 + (p / (pairs - 1)) * 0.86;
      const env = Math.sin(Math.pow(clamp((t - 0.02) / 0.96, 0, 1), 0.72) * Math.PI);
      const pinnaLen = (26 + 82 * env) * (0.90 + rand() * 0.18);
      const pinnaW = (7.5 + 9.5 * env) * (1 - t * 0.25);

      for (const side of [-1, 1]) {
        const ts = clamp(t + (side > 0 ? 0.014 : 0) + (rand() - 0.5) * 0.008, 0.06, 0.96);
        const x0 = spineX(ts);
        const y0 = spineY(ts);
        // Angle sweeps gracefully upward toward the frond apex
        const spread = 1.28 - 0.62 * ts + (rand() - 0.5) * 0.12;
        const ang = -Math.PI / 2 + side * spread;
        const grad = ctx.createLinearGradient(
          x0, y0,
          x0 + Math.cos(ang) * pinnaLen, y0 + Math.sin(ang) * pinnaLen
        );
        const lum = Math.round(t * 28);
        grad.addColorStop(0, `rgb(${44 + lum}, ${92 + lum}, ${28 + Math.round(lum * 0.4)})`);
        grad.addColorStop(0.65, `rgb(${68 + lum}, ${134 + lum}, ${38 + Math.round(lum * 0.5)})`);
        grad.addColorStop(1, `rgb(${102 + lum}, ${166 + lum}, ${52 + Math.round(lum * 0.5)})`);

        drawLeaflet(x0, y0, ang, pinnaLen, pinnaW, grad);

        // Add subtle miniature sub-lobes along the lower 60% of large pinnae for real fern featheriness
        if (pinnaLen > 52) {
          const subCount = 3;
          for (let sub = 0; sub < subCount; sub++) {
            const st = 0.24 + sub * 0.22;
            const sx0 = x0 + Math.cos(ang) * pinnaLen * st;
            const sy0 = y0 + Math.sin(ang) * pinnaLen * st;
            const subLen = pinnaLen * (0.34 - sub * 0.06);
            drawLeaflet(sx0, sy0, ang - side * 0.42, subLen, pinnaW * 0.55, grad);
            drawLeaflet(sx0, sy0, ang + side * 0.36, subLen * 0.85, pinnaW * 0.50, grad);
          }
        }
      }
    }

    // Delicate terminal apex leaflet
    const ax = spineX(0.94), ay = spineY(0.94);
    drawLeaflet(ax, ay, -Math.PI / 2 + bend * 0.008, 22, 6.5, 'rgb(112, 178, 56)');
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------------------
// 2. Shared Foliage Mesh Accumulator (merged world-space buffers)
// ---------------------------------------------------------------------------
interface MeshBuilder {
  positions: number[];
  normals: number[];
  colors: number[];
  uvs: number[];
  sway: number[];
  ao: number[];
  kind: number[];
  indices: number[];
  vCount: number;
  addVert(
    x: number, y: number, z: number,
    nx: number, ny: number, nz: number,
    r: number, g: number, b: number,
    u: number, v: number,
    sw: number, a: number, k: number
  ): number;
  addTri(a: number, b: number, c: number): void;
  toGeometry(): THREE.BufferGeometry;
}

function createMeshBuilder(): MeshBuilder {
  const b: MeshBuilder = {
    positions: [],
    normals: [],
    colors: [],
    uvs: [],
    sway: [],
    ao: [],
    kind: [],
    indices: [],
    vCount: 0,
    addVert(x, y, z, nx, ny, nz, r, g, bl, u, v, sw, a, k) {
      const len = Math.hypot(nx, ny, nz) || 1;
      b.positions.push(x, y, z);
      b.normals.push(nx / len, ny / len, nz / len);
      b.colors.push(r, g, bl);
      b.uvs.push(u, v);
      b.sway.push(sw);
      b.ao.push(a);
      b.kind.push(k);
      return b.vCount++;
    },
    addTri(i0, i1, i2) {
      b.indices.push(i0, i1, i2);
    },
    toGeometry() {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(b.positions, 3));
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.normals, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(b.colors, 3));
      geo.setAttribute('aLeafUv', new THREE.Float32BufferAttribute(b.uvs, 2));
      geo.setAttribute('aSway', new THREE.Float32BufferAttribute(b.sway, 1));
      geo.setAttribute('aBaseAO', new THREE.Float32BufferAttribute(b.ao, 1));
      geo.setAttribute('aKind', new THREE.Float32BufferAttribute(b.kind, 1));
      geo.setIndex(b.indices);
      geo.computeBoundingSphere();
      return geo;
    },
  };
  return b;
}

// ---------------------------------------------------------------------------
// 3. Analytic-SDF Paired Carpet Leaf Geometry
// ---------------------------------------------------------------------------
function buildCarpetPairGeo(): THREE.BufferGeometry {
  // Two opposite gently arched leaf cards per instance; fragment shader clips each
  // card to a silky smooth rounded-ovate botanical leaf silhouette with alphaToCoverage.
  const rows = [0, 0.35, 0.72, 1.0];
  const pos: number[] = [];
  const nor: number[] = [];
  const aP: number[] = []; // [u (0..1), s (-1/+1), leafIdx (0/1)]
  const idx: number[] = [];

  for (let leaf = 0; leaf < 2; leaf++) {
    const side = leaf === 0 ? 1 : -1;
    const baseV = leaf * rows.length * 2;
    for (let r = 0; r < rows.length; r++) {
      const u = rows[r];
      const elev = 0.62 - 0.32 * u; // gentle natural arch
      const reach = 0.08 + u * 0.92;
      const y = 0.04 + Math.sin(u * Math.PI * 0.75) * 0.38 + u * 0.16;
      const halfW = 0.44 * (0.38 + 0.62 * Math.sin(Math.pow(u, 0.7) * Math.PI));
      const nx = -side * Math.sin(elev) * 0.32;
      const ny = Math.cos(elev);
      for (const s of [-1, 1]) {
        pos.push(side * reach, y, side * s * halfW);
        nor.push(nx, ny, side * s * 0.22);
        aP.push(u, s, leaf);
      }
    }
    for (let r = 0; r < rows.length - 1; r++) {
      const i0 = baseV + r * 2;
      const i1 = i0 + 1;
      const i2 = i0 + 2;
      const i3 = i0 + 3;
      idx.push(i0, i1, i2, i1, i3, i2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('aP', new THREE.Float32BufferAttribute(aP, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

// ---------------------------------------------------------------------------
// 4. Shaders: Solid Botanical (Hairgrass + Stems), Fern Atlas, Creeping Carpet
// ---------------------------------------------------------------------------
const FOLIAGE_LIGHT_GLSL = /* glsl */ `
vec3 shadeBotanical(vec3 wp, vec3 N, vec3 albedo, float ao, float skyVis, float transBoost, float specAmp) {
  vec3 V = normalize(cameraPosition - wp);
  float NoV = max(dot(N, V), 0.02);
  float NoL = max(dot(N, uSunDir), 0.0);
  float shadow = sampleSunShadow(wp, N, NoL);

  float aoS = pow(clamp(ao, 0.12, 1.0), 1.55);
  vec3 direct = albedo * uSunColor * (uSunStrength * 0.84) * 0.25 * NoL * shadow * ao;

  // Thin-leaf diffuse transmission + forward scatter
  float backView = pow(clamp(dot(-V, uSunDir), 0.0, 1.0), 3.0);
  float farSide = clamp(dot(-N, uSunDir), 0.0, 1.0);
  vec3 trans = albedo * vec3(1.12, 1.28, 0.36) * (farSide * 0.42 + backView * 0.48) * transBoost
             * uSunColor * (shadow * 0.92 + skyVis * 0.14) * ao;

  vec3 H = normalize(V + uSunDir);
  float spec = ggxD(max(dot(N, H), 0.0), 0.34) * specAmp * shadow * NoL * ao;
  float rim = pow(1.0 - NoV, 3.0) * (0.08 + 0.22 * skyVis) * ao;

  vec3 skyCol = mix(uSkyZenith, uSkyHorizon, 0.42);
  float slit = pow(clamp(skyVis, 0.0, 1.0), 1.4);
  vec3 skyFill = albedo * skyCol * (0.16 + 0.46 * slit) * (0.34 + 0.66 * clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 warmWall = albedo * uBounceColor * (0.09 + 0.12 * slit);
  vec3 deepAmb = albedo * vec3(0.042, 0.075, 0.052);
  vec3 indirect = (skyFill + warmWall + deepAmb) * aoS;

  return direct + trans + indirect + uSunColor * spec + albedo * skyCol * rim;
}
`;

function createSolidBotanicalMaterial(shared: CanyonUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexColors: true,
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      attribute vec2 aLeafUv;
      attribute float aSway;
      attribute float aBaseAO;
      attribute float aKind;
      uniform float uTime;
      uniform float uWind;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vCol;
      varying vec2 vLeafUv;
      varying float vBaseAO;
      varying float vKind;
      varying float vViewZ;
      void main() {
        vec3 p = position;
        float ph = p.x * 3.7 + p.z * 2.9;
        float w = (0.22 + uWind * 0.85) * aSway;
        p.x += sin(uTime * 1.7 + ph + p.y * 4.5) * 0.014 * w;
        p.z += cos(uTime * 1.35 + ph * 1.2) * 0.011 * w;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vCol = color;
        vLeafUv = aLeafUv;
        vBaseAO = aBaseAO;
        vKind = aKind;
        vec4 mv = viewMatrix * wp;
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${SHARED_GLSL}
      ${FOLIAGE_LIGHT_GLSL}
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vCol;
      varying vec2 vLeafUv;
      varying float vBaseAO;
      varying float vKind;
      varying float vViewZ;

      void main() {
        if (uClipY > -50.0 && vWorld.y < uClipY) discard;
        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;

        float microVar = 0.88 + 0.24 * vnoise3(vWorld * 44.0);
        vec3 albedo = vCol * microVar;

        float centerDist = abs(vLeafUv.x - 0.5) * 2.0;
        float midrib = exp(-centerDist * centerDist * 24.0);
        if (vKind < 0.5) {
          // Hairgrass / sedge: fine parallel longitudinal striations + recessed center keel
          float stripes = 0.94 + 0.06 * sin(vLeafUv.x * 32.0);
          albedo *= stripes * mix(1.0, 0.86, midrib);
        } else if (vKind < 1.5) {
          // Stem-plant broad leaf: pale midrib, faint pinnate veins, slightly darker thin margin
          float diag = sin((vLeafUv.y * 10.0 - centerDist * 4.0) * 6.28318);
          float vein = smoothstep(0.5, 1.0, diag) * (1.0 - centerDist * 0.45);
          albedo = mix(albedo, albedo * vec3(1.12, 1.15, 0.92), midrib * 0.32);
          albedo *= mix(0.95, 1.06, vein * 0.45) * mix(1.0, 0.82, smoothstep(0.75, 1.0, centerDist));
        }

        // Damp base darkening near water
        float above = vWorld.y - uWaterY;
        albedo *= mix(1.0, 0.66, 1.0 - smoothstep(0.0, 0.075, above));

        float skyVis = clamp(0.45 + 0.35 * smoothstep(uStreamStart, uStreamStart + 8.0, vWorld.z), 0.25, 0.92);
        vec3 col = shadeBotanical(vWorld, N, albedo, vBaseAO, skyVis, vKind > 1.5 ? 0.15 : 1.0, vKind > 1.5 ? 0.02 : 0.05);

        if (uDepthPass > 0.5) {
          gl_FragColor = vec4(col, vViewZ);
        } else {
          gl_FragColor = vec4(col, 1.0);
        }
      }
    `,
  });
}

function createFernAtlasMaterial(atlasTex: THREE.CanvasTexture, shared: CanyonUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    alphaToCoverage: true,
    vertexColors: true,
    uniforms: {
      ...shared,
      tFernAtlas: { value: atlasTex },
    },
    vertexShader: /* glsl */ `
      attribute vec2 aLeafUv;
      attribute float aSway;
      attribute float aBaseAO;
      uniform float uTime;
      uniform float uWind;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vCol;
      varying vec2 vUv;
      varying float vBaseAO;
      varying float vViewZ;
      void main() {
        vec3 p = position;
        float ph = p.x * 3.1 + p.z * 2.7;
        float w = (0.20 + uWind * 0.85) * aSway;
        p.x += sin(uTime * 1.55 + ph + p.y * 4.0) * 0.015 * w;
        p.z += cos(uTime * 1.25 + ph * 1.3) * 0.012 * w;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vCol = color;
        vUv = aLeafUv;
        vBaseAO = aBaseAO;
        vec4 mv = viewMatrix * wp;
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${SHARED_GLSL}
      ${FOLIAGE_LIGHT_GLSL}
      uniform sampler2D tFernAtlas;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vCol;
      varying vec2 vUv;
      varying float vBaseAO;
      varying float vViewZ;

      void main() {
        if (uClipY > -50.0 && vWorld.y < uClipY) discard;
        vec4 tex = texture(tFernAtlas, vUv, -0.5);
        // Smooth coverage alpha for 4x MSAA alphaToCoverage (crisp feathery fern edges, zero halos!)
        float alpha = smoothstep(0.18, 0.56, tex.a);
        if (alpha < 0.04) discard;

        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;

        vec3 albedo = tex.rgb * vCol * (0.86 + 0.28 * vnoise3(vWorld * 38.0));
        float skyVis = clamp(0.45 + 0.35 * smoothstep(uStreamStart, uStreamStart + 8.0, vWorld.z), 0.25, 0.92);
        vec3 col = shadeBotanical(vWorld, N, albedo, vBaseAO, skyVis, 1.15, 0.055);

        if (uDepthPass > 0.5) {
          if (alpha < 0.45) discard;
          gl_FragColor = vec4(col, vViewZ);
        } else {
          gl_FragColor = vec4(col, alpha);
        }
      }
    `,
  });
}

function createCarpetMaterial(shared: CanyonUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    alphaToCoverage: true,
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      attribute vec3 aP;
      attribute vec3 iCol;
      attribute float iAO;
      attribute float iSeed;
      uniform float uTime;
      uniform float uWind;
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vCol;
      varying vec2 vLeafP;
      varying float vAO;
      varying float vViewZ;
      void main() {
        vec3 lp = position;
        float sway = aP.x * aP.x * (0.04 + uWind * 0.14);
        lp.x += sin(uTime * 1.9 + iSeed * 6.283) * sway;
        vec4 wp = modelMatrix * instanceMatrix * vec4(lp, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
        vCol = iCol;
        vLeafP = aP.xy;
        vAO = iAO * mix(0.68, 1.0, aP.x);
        vec4 mv = viewMatrix * wp;
        vViewZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      ${SHARED_GLSL}
      ${FOLIAGE_LIGHT_GLSL}
      varying vec3 vWorld;
      varying vec3 vNormal;
      varying vec3 vCol;
      varying vec2 vLeafP;
      varying float vAO;
      varying float vViewZ;

      void main() {
        if (uClipY > -50.0 && vWorld.y < uClipY) discard;
        // Smooth analytic rounded-ovate leaf silhouette SDF clip
        float u = vLeafP.x;
        float s = abs(vLeafP.y);
        float maxS = pow(max(sin(pow(clamp(u, 0.0, 1.0), 0.72) * 3.14159), 0.0), 0.78);
        float fw = max(fwidth(s), 0.04);
        float alpha = smoothstep(maxS + fw, maxS - fw, s) * smoothstep(0.0, 0.08, u);
        if (alpha < 0.05) discard;

        vec3 N = normalize(vNormal);
        if (!gl_FrontFacing) N = -N;

        // Subtle midrib & fresh chlorophyll leaf edge
        float midrib = exp(-s * s * 18.0);
        vec3 albedo = vCol * mix(0.92, 1.12, u) * mix(1.0, 1.08, midrib * 0.45);
        float skyVis = clamp(0.45 + 0.35 * smoothstep(uStreamStart, uStreamStart + 8.0, vWorld.z), 0.25, 0.92);
        vec3 col = shadeBotanical(vWorld, N, albedo, vAO, skyVis, 0.95, 0.045);

        if (uDepthPass > 0.5) {
          if (alpha < 0.45) discard;
          gl_FragColor = vec4(col, vViewZ);
        } else {
          gl_FragColor = vec4(col, alpha);
        }
      }
    `,
  });
}

// ---------------------------------------------------------------------------
// 5. Public FoliageSystem Builder (Dense Groups + Exact 3D inStone Collision)
// ---------------------------------------------------------------------------
export interface FoliageSystem {
  group: THREE.Group;
  material: THREE.ShaderMaterial;
  /** Alpha-cutout meshes excluded from opaque overrideMaterial depth shadow pass. */
  shadowExcludes: THREE.Object3D[];
  footprints: VegFootprint[];
  dispose(): void;
}

export function createFoliageSystem(
  diorama: SlotDiorama,
  emergentBoulders: { x: number; y: number; z: number; r: number }[],
  surface: RockSurfaceField,
  sedimentMounds: readonly SedimentMound[],
  shared: CanyonUniforms,
  density: number
): FoliageSystem {
  const rand = mulberry32(diorama.seed ^ 0x2f01a6e);
  const group = new THREE.Group();

  const solidMat = createSolidBotanicalMaterial(shared);
  const fernAtlas = createFernAtlasTexture(rand);
  const fernMat = createFernAtlasMaterial(fernAtlas, shared);
  const carpetMat = createCarpetMaterial(shared);

  const solidB = createMeshBuilder();
  const fernB = createMeshBuilder();
  const footprints: VegFootprint[] = [];

  interface CarpetInst {
    x: number; y: number; z: number;
    scale: number;
    yaw: number;
    tiltX: number; tiltZ: number;
    col: [number, number, number];
    ao: number;
    seed: number;
  }
  const carpetItems: CarpetInst[] = [];

  /** True if 3D point (x, y, z) is inside open canyon corridor (not inside walls or solid stone). */
  const isPointClear = (x: number, y: number, z: number, stoneMargin = 0.022): boolean => {
    if (z < diorama.streamStart + 0.3 || z > diorama.length - 1.2) return false;
    const wW = diorama.wallSample(-1, z, Math.max(0, y)).x + 0.045;
    const wE = diorama.wallSample(1, z, Math.max(0, y)).x - 0.045;
    if (x < wW || x > wE) return false;
    return !surface.inStone(x, y, z, stoneMargin);
  };

  /** Add a lush dense bunch of fine curving V-folded hairgrass/sedge blades (per-blade 3D rock check!). */
  const addHairgrassBunch = (cx: number, cz: number, scale: number, bladeCount: number) => {
    const baseFy = diorama.floorYWithMounds(cx, cz, sedimentMounds);
    if (baseFy < diorama.waterY + 0.015 || baseFy > 0.50) return;
    if (!isPointClear(cx, baseFy + 0.02, cz, 0.025)) return;

    const [awayX, awayZ] = surface.awayFromStone(cx, baseFy + 0.08, cz);
    const segs = 8;
    let addedBlades = 0;

    for (let b = 0; b < bladeCount; b++) {
      const outer = b >= bladeCount * 0.45;
      const dried = outer && rand() < 0.18;
      const ang = (b / bladeCount) * Math.PI * 2 + (rand() - 0.5) * 0.65;
      const r0 = Math.pow(rand(), 0.75) * 0.055 * scale;
      const bx = cx + Math.cos(ang) * r0;
      const bz = cz + Math.sin(ang) * r0;
      const by = diorama.floorYWithMounds(bx, bz, sedimentMounds);
      if (by < diorama.waterY + 0.008 || !isPointClear(bx, by + 0.012, bz, 0.02)) continue;

      // Gently deflect outward if a boulder sits immediately beside this bunch
      let dx = Math.cos(ang) + awayX * 0.55;
      let dz = Math.sin(ang) + awayZ * 0.55;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl;

      const height = ((outer ? 0.12 : 0.18) + rand() * 0.14) * scale;
      const droop = ((outer ? 0.11 : 0.065) + rand() * 0.095) * scale;
      const width0 = (0.0040 + rand() * 0.0022) * Math.min(scale, 1.15);

      // Exact 3D collision check along this individual blade's mid & tip!
      const checkPt = (t: number): [number, number, number] => {
        const reach = droop * (0.35 * t + 0.65 * t * t);
        const py = by - 0.012 + height * (1.26 * t - 0.50 * t * t * t);
        return [bx + dx * reach, py, bz + dz * reach];
      };
      const [mx, my, mz] = checkPt(0.5);
      const [tx, ty, tz] = checkPt(0.95);
      if (!isPointClear(mx, my, mz, 0.024) || !isPointClear(tx, ty, tz, 0.024)) continue;

      const sideX = -dz, sideZ = dx;
      const hue = (rand() - 0.5) * 0.03;
      const startV = solidB.vCount;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const [px, py, pz] = checkPt(t);
        const w = width0 * Math.pow(1 - t * 0.96, 0.85);
        const dr = droop * (0.35 + 1.3 * t);
        const dy = height * (1.26 - 1.50 * t * t);
        const nx = -dx * dy, ny = Math.max(dr, 0.08), nz = -dz * dy;
        const nl = Math.hypot(nx, ny, nz) || 1;
        const nux = nx / nl, nuy = ny / nl, nuz = nz / nl;
        const fold = 0.0014 * (1 - t * 0.85);

        const sheath = 1 - smoothstep(0.05, 0.25, t);
        let r: number, g: number, bl: number;
        if (dried) {
          r = clamp(0.17 + t * 0.12 + hue, 0.05, 0.34);
          g = clamp(0.13 + t * 0.09 + hue * 0.5, 0.04, 0.26);
          bl = clamp(0.05 + t * 0.03, 0.02, 0.12);
        } else {
          r = clamp(0.045 + t * 0.095 + hue, 0.025, 0.21);
          g = clamp(0.098 + t * 0.165 + hue * 0.4, 0.05, 0.34);
          bl = clamp(0.024 + t * 0.030, 0.015, 0.09);
        }
        r = r * (1 - sheath) + 0.068 * sheath;
        g = g * (1 - sheath) + 0.050 * sheath;
        bl = bl * (1 - sheath) + 0.024 * sheath;

        // Deeper canopy AO for inner core blades, brighter tips on outer arching blades
        const aoV = (outer ? 0.24 : 0.16) + (outer ? 0.76 : 0.72) * smoothstep(0.0, 0.58, t);
        solidB.addVert(px - sideX * w + nux * fold, py + nuy * fold, pz - sideZ * w + nuz * fold, nux - sideX * 0.38, nuy, nuz - sideZ * 0.38, r, g, bl, 0.0, t, t * t, aoV, 0.0);
        solidB.addVert(px, py, pz, nux, nuy, nuz, r * 0.86, g * 0.88, bl * 0.86, 0.5, t, t * t, aoV * 0.92, 0.0);
        solidB.addVert(px + sideX * w + nux * fold, py + nuy * fold, pz + sideZ * w + nuz * fold, nux + sideX * 0.38, nuy, nuz + sideZ * 0.38, r, g, bl, 1.0, t, t * t, aoV, 0.0);
      }
      for (let s = 0; s < segs; s++) {
        const r0 = startV + s * 3;
        const r1 = r0 + 3;
        solidB.addTri(r0, r0 + 1, r1);
        solidB.addTri(r0 + 1, r1 + 1, r1);
        solidB.addTri(r0 + 1, r0 + 2, r1 + 1);
        solidB.addTri(r0 + 2, r1 + 2, r1 + 1);
      }
      addedBlades++;
    }
    if (addedBlades > 4) {
      footprints.push({ x: cx, z: cz, r: 0.14 * scale, weight: 0.88 });
    }
  };

  /** Add a lush rosette of 10-15 curved Canvas2D maidenhair fern fronds (per-frond 3D collision!). */
  const addFernRosette = (cx: number, cz: number, scale: number, frondCount: number) => {
    const baseFy = diorama.floorYWithMounds(cx, cz, sedimentMounds);
    if (baseFy < diorama.waterY + 0.018 || baseFy > 0.52) return;
    if (!isPointClear(cx, baseFy + 0.025, cz, 0.028)) return;

    const [awayX, awayZ] = surface.awayFromStone(cx, baseFy + 0.10, cz);
    const segs = 6;
    let added = 0;

    for (let f = 0; f < frondCount; f++) {
      const tier = f < 3 ? 0 : f < frondCount - 3 ? 1 : 2;
      const yaw = (f / frondCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
      let dx = Math.cos(yaw) + awayX * 0.65;
      let dz = Math.sin(yaw) + awayZ * 0.65;
      const dl = Math.hypot(dx, dz) || 1;
      dx /= dl; dz /= dl;

      const len = (tier === 0 ? 0.14 + rand() * 0.05 : tier === 1 ? 0.23 + rand() * 0.10 : 0.19 + rand() * 0.08) * scale;
      const arch = (tier === 0 ? 0.13 + rand() * 0.04 : tier === 1 ? 0.115 + rand() * 0.06 : 0.065 + rand() * 0.035) * scale;
      const halfW = len * (0.31 + rand() * 0.07);

      const frondPt = (t: number): [number, number, number] => {
        const reach = len * Math.pow(t, 0.94);
        const py = baseFy - 0.012 + arch * Math.sin(t * Math.PI * 0.84) + (tier === 0 ? 0.05 * t * scale : 0.012 * t * scale);
        return [cx + dx * reach, py, cz + dz * reach];
      };

      // Check 3 points along frond (plus side edges) against exact 3D rock surface
      const sx = -dz, sz = dx;
      const [p1x, p1y, p1z] = frondPt(0.45);
      const [p2x, p2y, p2z] = frondPt(0.88);
      if (
        !isPointClear(p1x, p1y, p1z, 0.028) ||
        !isPointClear(p2x, p2y, p2z, 0.028) ||
        !isPointClear(p1x + sx * halfW * 0.55, p1y, p1z + sz * halfW * 0.55, 0.02) ||
        !isPointClear(p1x - sx * halfW * 0.55, p1y, p1z - sz * halfW * 0.55, 0.02)
      ) {
        continue;
      }

      const cell = Math.floor(rand() * 4);
      const u0 = cell * 0.25 + 0.004;
      const u1 = (cell + 1) * 0.25 - 0.004;
      const uMid = (u0 + u1) * 0.5;
      const aged = tier === 2 && rand() < 0.45;
      const tr = aged ? 0.86 : 0.62 + rand() * 0.20;
      const tg = aged ? 0.74 : 0.68 + rand() * 0.20;
      const tb = aged ? 0.52 : 0.58 + rand() * 0.16;

      const startV = fernB.vCount;
      for (let s = 0; s <= segs; s++) {
        const t = s / segs;
        const [px, py, pz] = frondPt(t);
        const cup = 0.012 * Math.sin(t * Math.PI) * scale;
        const aoV = (tier === 2 ? 0.30 : 0.22) + 0.78 * smoothstep(0.0, 0.62, t);
        const nyL = 0.92, sideTilt = 0.28;
        const vCoord = 0.02 + t * 0.96;

        fernB.addVert(px - sx * halfW, py + cup, pz - sz * halfW, -sx * sideTilt, nyL, -sz * sideTilt, tr, tg, tb, u0, vCoord, t * t, aoV, 1.0);
        fernB.addVert(px, py, pz, 0, 1, 0, tr * 0.92, tg * 0.94, tb * 0.92, uMid, vCoord, t * t, aoV * 0.92, 1.0);
        fernB.addVert(px + sx * halfW, py + cup, pz + sz * halfW, sx * sideTilt, nyL, sz * sideTilt, tr, tg, tb, u1, vCoord, t * t, aoV, 1.0);
      }
      for (let s = 0; s < segs; s++) {
        const r0 = startV + s * 3;
        const r1 = r0 + 3;
        fernB.addTri(r0, r0 + 1, r1);
        fernB.addTri(r0 + 1, r1 + 1, r1);
        fernB.addTri(r0 + 1, r0 + 2, r1 + 1);
        fernB.addTri(r0 + 2, r1 + 2, r1 + 1);
      }
      added++;
    }
    if (added > 2) {
      footprints.push({ x: cx, z: cz, r: 0.19 * scale, weight: 0.94 });
    }
  };

  /**
   * Grouped multi-stem riparian bush with opposite 3D V-folded leaves:
   * 8-14 curved stems rising together in a lush cluster with deep inner canopy AO.
   */
  const addLeafyStemBush = (cx: number, cz: number, scale: number, stemCount: number) => {
    const baseFy = diorama.floorYWithMounds(cx, cz, sedimentMounds);
    if (baseFy < diorama.waterY + 0.02 || baseFy > 0.48) return;
    if (!isPointClear(cx, baseFy + 0.03, cz, 0.028)) return;

    const [awayX, awayZ] = surface.awayFromStone(cx, baseFy + 0.12, cz);
    const leafU = [0.22, 0.56, 0.84, 1.0];
    const leafW = [0.68, 1.0, 0.62, 0.06];
    let addedStems = 0;

    for (let st = 0; st < stemCount; st++) {
      const ang = (st / stemCount) * Math.PI * 2 + (rand() - 0.5) * 0.55;
      const rad = Math.pow(rand(), 0.65) * 0.085 * scale;
      const bx = cx + Math.cos(ang) * rad;
      const bz = cz + Math.sin(ang) * rad;
      const by = diorama.floorYWithMounds(bx, bz, sedimentMounds);
      if (by < diorama.waterY + 0.012 || !isPointClear(bx, by + 0.018, bz, 0.022)) continue;

      const stemH = (0.14 + (1 - rad / (0.10 * scale + 1e-4)) * 0.12 + rand() * 0.08) * scale;
      let leanX = Math.cos(ang) * (0.04 + rand() * 0.06) * scale + awayX * 0.055 * scale;
      let leanZ = Math.sin(ang) * (0.04 + rand() * 0.06) * scale + awayZ * 0.055 * scale;
      const topX = bx + leanX, topY = by + stemH, topZ = bz + leanZ;
      if (!isPointClear(topX, topY, topZ, 0.032)) continue;

      // Slender curved stem (5 segments, 2-strip cross)
      const stSegs = 5;
      const sxS = -Math.sin(ang), szS = Math.cos(ang);
      const stStart = solidB.vCount;
      for (let k = 0; k <= stSegs; k++) {
        const t = k / stSegs;
        const px = bx + leanX * t * t;
        const py = by - 0.012 + stemH * t;
        const pz = bz + leanZ * t * t;
        const rS = 0.0024 * (1 - t * 0.45);
        const aoS = 0.22 + 0.68 * t;
        solidB.addVert(px - sxS * rS, py, pz - szS * rS, -sxS, 0.3, -szS, 0.07, 0.09, 0.035, 0, t, t * t, aoS, 2.0);
        solidB.addVert(px + sxS * rS, py, pz + szS * rS, sxS, 0.3, szS, 0.07, 0.09, 0.035, 1, t, t * t, aoS, 2.0);
      }
      for (let k = 0; k < stSegs; k++) {
        const r0 = stStart + k * 2;
        solidB.addTri(r0, r0 + 1, r0 + 2);
        solidB.addTri(r0 + 1, r0 + 3, r0 + 2);
      }

      // 6-8 decussate (90°-alternating opposite) leaf pairs along the stem
      const nodes = 6 + Math.floor(rand() * 3);
      let nodeYaw = rand() * Math.PI * 2;
      const warmTip = rand() < 0.35;

      for (let n = 0; n < nodes; n++) {
        const nt = 0.20 + (n / (nodes - 1)) * 0.78;
        const nx0 = bx + leanX * nt * nt;
        const ny0 = by - 0.008 + stemH * nt;
        const nz0 = bz + leanZ * nt * nt;
        nodeYaw += Math.PI * 0.5 + (rand() - 0.5) * 0.25;

        const leafLen = (0.022 + 0.018 * Math.sin(nt * Math.PI * 0.85)) * scale * (0.85 + rand() * 0.25);
        const leafHalfW = leafLen * 0.34;
        const elev = 0.92 - nt * 0.55; // steeper rosette near tip, open outward lower down
        const curl = 0.24;

        // Deep canopy AO in bush interior/base -> bright fresh foliage at outer upper canopy
        const radialOut = clamp(rad / (0.09 * scale + 1e-4), 0, 1);
        const canopyAO = clamp(0.24 + 0.52 * nt + 0.28 * radialOut, 0.20, 1.0);

        for (const side of [-1, 1]) {
          const lyaw = nodeYaw + (side < 0 ? Math.PI : 0);
          const ldx = Math.cos(lyaw) * Math.sin(elev);
          const ldy = Math.cos(elev);
          const ldz = Math.sin(lyaw) * Math.sin(elev);
          const lTipX = nx0 + ldx * leafLen;
          const lTipY = ny0 + ldy * leafLen - curl * leafLen;
          const lTipZ = nz0 + ldz * leafLen;
          if (!isPointClear(lTipX, lTipY, lTipZ, 0.022)) continue;

          const ex = -Math.sin(lyaw), ez = Math.cos(lyaw);
          // Up normal perpendicular to leaf direction and side axis
          const ux = -Math.cos(lyaw) * Math.cos(elev);
          const uy = Math.sin(elev);
          const uz = -Math.sin(lyaw) * Math.cos(elev);

          const rBase = 0.045 + nt * (warmTip ? 0.085 : 0.055);
          const gBase = 0.105 + nt * (warmTip ? 0.105 : 0.145);
          const bBase = 0.026 + nt * 0.028;

          const vApex0 = solidB.addVert(nx0, ny0, nz0, ux, uy, uz, rBase * 0.85, gBase * 0.85, bBase * 0.85, 0.5, 0.0, nt * nt, canopyAO * 0.88, 1.0);
          let prev: [number, number, number] | null = null;

          for (let r = 0; r < leafU.length; r++) {
            const u = leafU[r];
            const hw = leafHalfW * leafW[r];
            const drop = curl * leafLen * u * u;
            const px = nx0 + ldx * leafLen * u - ux * drop;
            const py = ny0 + ldy * leafLen * u - uy * drop;
            const pz = nz0 + ldz * leafLen * u - uz * drop;
            const fold = 0.28 * hw;
            const lum = 0.88 + 0.22 * u;

            const vL = solidB.addVert(px - ex * hw + ux * fold, py + uy * fold, pz - ez * hw + uz * fold, ux - ex * 0.28, uy, uz - ez * 0.28, rBase * lum, gBase * lum, bBase * lum, 0.0, u, nt * nt, canopyAO, 1.0);
            const vC = solidB.addVert(px, py, pz, ux, uy, uz, rBase * lum * 0.94, gBase * lum * 0.96, bBase * lum * 0.94, 0.5, u, nt * nt, canopyAO * 0.95, 1.0);
            const vR = solidB.addVert(px + ex * hw + ux * fold, py + uy * fold, pz + ez * hw + uz * fold, ux + ex * 0.28, uy, uz + ez * 0.28, rBase * lum, gBase * lum, bBase * lum, 1.0, u, nt * nt, canopyAO, 1.0);

            if (!prev) {
              solidB.addTri(vApex0, vL, vC);
              solidB.addTri(vApex0, vC, vR);
            } else {
              solidB.addTri(prev[0], prev[1], vC);
              solidB.addTri(prev[0], vC, vL);
              solidB.addTri(prev[1], prev[2], vR);
              solidB.addTri(prev[1], vR, vC);
            }
            prev = [vL, vC, vR];
          }
        }
      }
      addedStems++;
    }
    if (addedStems > 2) {
      footprints.push({ x: cx, z: cz, r: 0.17 * scale, weight: 0.92 });
    }
  };

  /** Add a dense creeping carpet patch of analytic-SDF rounded leaf pairs wrapping around nearby stones. */
  const addCarpetPatch = (cx: number, cz: number, radius: number, count: number) => {
    let added = 0;
    for (let i = 0; i < count; i++) {
      const ang = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.62) * radius;
      const x = cx + Math.cos(ang) * dist;
      const z = cz + Math.sin(ang) * dist;
      const fy = diorama.floorYWithMounds(x, z, sedimentMounds);
      if (fy < diorama.waterY + 0.012 || fy > 0.50) continue;

      const isUpper = rand() < 0.64;
      const lift = isUpper ? 0.008 + rand() * 0.016 : 0.001 + rand() * 0.007;
      const scale = 0.014 + rand() * 0.014;
      const yaw = rand() * Math.PI * 2;
      const y = fy + lift;

      // 3-point inStone check (stem base + both opposite leaf tips)
      const lx = Math.cos(yaw) * scale;
      const lz = Math.sin(yaw) * scale;
      if (
        !isPointClear(x, y + 0.005, z, 0.018) ||
        !isPointClear(x + lx, y + scale * 0.5, z + lz, 0.015) ||
        !isPointClear(x - lx, y + scale * 0.5, z - lz, 0.015)
      ) {
        continue;
      }

      const edgeT = clamp(dist / Math.max(radius, 0.05), 0, 1);
      const fresh = isUpper ? 0.72 + rand() * 0.34 : 0.42 + rand() * 0.25;
      const ao = clamp((isUpper ? 0.62 : 0.26) + (1 - edgeT) * 0.18 + rand() * 0.18, 0.20, 1.0);
      carpetItems.push({
        x, y, z,
        scale,
        yaw,
        tiltX: (rand() - 0.5) * 0.36,
        tiltZ: (rand() - 0.5) * 0.36,
        col: [
          clamp((0.055 + rand() * 0.045) * fresh, 0.02, 0.18),
          clamp((0.145 + rand() * 0.085) * fresh, 0.05, 0.30),
          clamp((0.032 + rand() * 0.022) * fresh, 0.01, 0.09),
        ],
        ao,
        seed: rand(),
      });
      added++;
    }
    if (added > 6) {
      footprints.push({ x: cx, z: cz, r: radius * 0.95, weight: 0.85 });
    }
  };

  /**
   * Place a complete multi-species grouped riparian plant drift:
   * dense creeping leaf carpet underneath + overlapping fern rosettes + fine hairgrass bunches + leafy bushes.
   */
  const addRiparianGroup = (gx: number, gz: number, scale: number) => {
    const fy = diorama.floorYWithMounds(gx, gz, sedimentMounds);
    if (fy < diorama.waterY + 0.015 || fy > 0.48) return;

    // 1) Dense creeping carpet blanket anchoring the entire group seamlessly into wet humus
    addCarpetPatch(gx, gz, 0.38 * scale, Math.round(88 * density));

    // 2) Core group of 3-4 overlapping ferns & leafy bushes for lush volumetric density
    const nCore = 3 + (rand() < 0.45 ? 1 : 0);
    for (let k = 0; k < nCore; k++) {
      const a = (k / nCore) * Math.PI * 2 + rand() * 0.8;
      const r = (k === 0 ? 0.02 : 0.09 + rand() * 0.12) * scale;
      const px = gx + Math.cos(a) * r;
      const pz = gz + Math.sin(a) * r;
      const s = scale * (0.78 + rand() * 0.34);
      if (rand() < 0.50) {
        addFernRosette(px, pz, s, Math.round((11 + rand() * 4) * clamp(density, 0.65, 1.15)));
      } else {
        addLeafyStemBush(px, pz, s, Math.round((10 + rand() * 5) * clamp(density, 0.65, 1.15)));
      }
    }

    // 3) 2-3 fine hairgrass/sedge tufts framing the group & tucking neatly into adjacent stone seams
    const nGrass = 2 + (rand() < 0.6 ? 1 : 0);
    for (let k = 0; k < nGrass; k++) {
      const a = rand() * Math.PI * 2;
      const r = (0.08 + rand() * 0.18) * scale;
      addHairgrassBunch(
        gx + Math.cos(a) * r,
        gz + Math.sin(a) * r,
        scale * (0.75 + rand() * 0.35),
        Math.round((28 + rand() * 14) * clamp(density, 0.6, 1.15))
      );
    }
  };

  // A) Lush grouped drifts along BOTH grotto stream banks (balanced left & right shores!)
  const habitatSeed = diorama.seed ^ 0x6b2f11;
  const nBankDrifts = Math.round(48 * density);
  for (let i = 0; i < nBankDrifts; i++) {
    const z = diorama.streamStart + 0.8 + (i / Math.max(nBankDrifts, 1)) * (diorama.length - diorama.streamStart - 2.2) + (rand() - 0.5) * 0.55;
    const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
    const wallX = diorama.wallSample(side, z, 0.25).x;
    const hw = diorama.floorHalfWidth(z);
    for (let tries = 0; tries < 8; tries++) {
      const inset = 0.14 + rand() * Math.min(hw * 0.65, 1.05);
      const x = wallX - side * inset;
      const fy = diorama.floorYWithMounds(x, z, sedimentMounds);
      if (fy < diorama.waterY + 0.015 || fy > 0.48) continue;
      if (!isPointClear(x, fy + 0.025, z, 0.024)) continue;
      const lush = 0.82 + 0.34 * clamp(fbm2(x * 0.7, z * 0.5, habitatSeed, 2) + 0.5, 0, 1);
      addRiparianGroup(x, z, lush);
      break;
    }
  }

  // B) Sheltered lush plant groups tucked RIGHT BESIDE emergent shoreline boulders (zero clipping!)
  for (const b of emergentBoulders) {
    for (let sideIdx = 0; sideIdx < 3; sideIdx++) {
      const ang = (sideIdx / 3) * Math.PI * 2 + rand() * 0.9;
      for (let step = 0; step < 5; step++) {
        const dist = b.r * 0.92 + 0.10 + step * 0.08;
        const px = b.x + Math.cos(ang) * dist;
        const pz = b.z + Math.sin(ang) * dist;
        const fy = diorama.floorYWithMounds(px, pz, sedimentMounds);
        if (fy < diorama.waterY + 0.018 || fy > 0.46) continue;
        if (!isPointClear(px, fy + 0.025, pz, 0.026)) continue;
        addRiparianGroup(px, pz, 0.78 + rand() * 0.26);
        break;
      }
    }
  }

  // C) Extra dense creeping carpet ribbons hugging damp shoreline crevices & rock seams on both banks
  const nCarpets = Math.round(46 * density);
  for (let i = 0; i < nCarpets; i++) {
    const z = diorama.streamStart + 0.6 + rand() * (diorama.length - diorama.streamStart - 1.8);
    const side: -1 | 1 = i % 2 === 0 ? -1 : 1;
    const wallX = diorama.wallSample(side, z, 0.2).x;
    const x = wallX - side * (0.12 + rand() * 0.92);
    const fy = diorama.floorYWithMounds(x, z, sedimentMounds);
    if (fy < diorama.waterY + 0.012 || fy > 0.42) continue;
    addCarpetPatch(x, z, 0.26 + rand() * 0.20, Math.round(62 * density));
  }

  const disposables: THREE.BufferGeometry[] = [];
  const shadowExcludes: THREE.Object3D[] = [];

  // Build merged solid botanical mesh (hairgrass + multi-stem leafy bushes)
  if (solidB.indices.length > 0) {
    const geo = solidB.toGeometry();
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, solidMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  // Build merged feathery fern atlas mesh
  if (fernB.indices.length > 0) {
    const geo = fernB.toGeometry();
    disposables.push(geo);
    const mesh = new THREE.Mesh(geo, fernMat);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    shadowExcludes.push(mesh);
  }

  // Build instanced creeping leaf-pair carpet
  let carpetMesh: THREE.InstancedMesh | null = null;
  if (carpetItems.length > 0) {
    const cGeo = buildCarpetPairGeo();
    disposables.push(cGeo);
    carpetMesh = new THREE.InstancedMesh(cGeo, carpetMat, carpetItems.length);
    const cols = new Float32Array(carpetItems.length * 3);
    const aos = new Float32Array(carpetItems.length);
    const seeds = new Float32Array(carpetItems.length);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < carpetItems.length; i++) {
      const it = carpetItems[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(it.tiltX, it.yaw, it.tiltZ);
      dummy.scale.set(it.scale, it.scale, it.scale);
      dummy.updateMatrix();
      carpetMesh.setMatrixAt(i, dummy.matrix);
      cols[i * 3] = it.col[0];
      cols[i * 3 + 1] = it.col[1];
      cols[i * 3 + 2] = it.col[2];
      aos[i] = it.ao;
      seeds[i] = it.seed;
    }
    carpetMesh.instanceMatrix.needsUpdate = true;
    cGeo.setAttribute('iCol', new THREE.InstancedBufferAttribute(cols, 3));
    cGeo.setAttribute('iAO', new THREE.InstancedBufferAttribute(aos, 1));
    cGeo.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    carpetMesh.castShadow = false;
    carpetMesh.receiveShadow = true;
    carpetMesh.frustumCulled = false;
    group.add(carpetMesh);
    shadowExcludes.push(carpetMesh);
  }

  return {
    group,
    material: solidMat,
    shadowExcludes,
    footprints,
    dispose() {
      for (const g of disposables) g.dispose();
      carpetMesh?.dispose();
      solidMat.dispose();
      fernMat.dispose();
      carpetMat.dispose();
      fernAtlas.dispose();
    },
  };
}
