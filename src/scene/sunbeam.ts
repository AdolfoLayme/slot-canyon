// Volumetric golden Antelope sunbeam, microscopic sunlit dust motes,
// and a whisper-fine falling sand trickle drifting off an upper canyon ledge.
import * as THREE from 'three';
import type { SlotDiorama } from '../canyon/diorama';
import { mulberry32 } from '../canyon/noise';
import type { CanyonUniforms } from './materials';

export interface SunbeamSystem {
  group: THREE.Group;
  setPixelRatio(dpr: number): void;
  update(time: number, wind: number, sunDir: THREE.Vector3, beamPos: THREE.Vector3, beamStrength: number): void;
  dispose(): void;
}

export function createSunbeamSystem(
  diorama: SlotDiorama,
  shared: CanyonUniforms,
  density: number
): SunbeamSystem {
  const group = new THREE.Group();
  const rand = mulberry32(diorama.seed ^ 0xbeef42);

  // 1) Multi-layered soft volumetric light shaft with Fresnel edge fade & animated dust wisps
  const beamGroup = new THREE.Group();
  const beamHeight = diorama.height + 1.5;

  const beamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: shared.uTime,
      uWind: shared.uWind,
      uSunColor: shared.uSunColor,
      uBeamStrength: shared.uBeamStrength,
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormal;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uWind;
      uniform vec3 uSunColor;
      uniform float uBeamStrength;
      varying vec2 vUv;
      varying vec3 vWorld;
      varying vec3 vNormal;

      float hash(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 34.5);
        return fract(p.x * p.y);
      }
      float n2(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorld);
        float edgeView = pow(abs(dot(normalize(vNormal), V)), 1.75);
        float vFade = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.72, vUv.y);

        float driftY = uTime * (0.14 + uWind * 0.18);
        float driftX = uTime * (0.04 + uWind * 0.12);
        float rays = n2(vec2(vUv.x * 16.0 + driftX, vUv.y * 2.2 + driftY * 0.4));
        float wisp = n2(vec2(vUv.x * 9.0 - driftX * 0.7, vUv.y * 6.5 + driftY));
        float curtain = 0.58 + 0.42 * (rays * 0.65 + wisp * 0.35);

        vec3 col = mix(vec3(1.12, 0.64, 0.24), uSunColor * vec3(1.30, 1.04, 0.78), smoothstep(0.08, 0.85, vUv.y));
        float alpha = edgeView * vFade * curtain * 0.21 * uBeamStrength;
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });

  const coreGeo = new THREE.CylinderGeometry(0.18, 0.58, beamHeight, 32, 1, true);
  coreGeo.translate(0, beamHeight * 0.5 - 0.35, 0);
  const outerGeo = new THREE.CylinderGeometry(0.36, 1.05, beamHeight, 32, 1, true);
  outerGeo.translate(0, beamHeight * 0.5 - 0.35, 0);

  const coreMesh = new THREE.Mesh(coreGeo, beamMat);
  const outerMesh = new THREE.Mesh(outerGeo, beamMat);
  coreMesh.renderOrder = 20;
  outerMesh.renderOrder = 21;
  beamGroup.add(coreMesh, outerMesh);
  group.add(beamGroup);

  // 2) Microscopic suspended dust motes & whisper-fine falling sand veil inside the sunbeam
  const nMotes = Math.round(2800 * density);
  const motePos = new Float32Array(nMotes * 3);
  // aSeed: [phase, sizePxFactor, fallSpeed, kind (0 = suspended dust, 1 = fine falling sand)]
  const moteSeed = new Float32Array(nMotes * 4);

  const baseCx = diorama.centerX(diorama.beamZ);
  for (let i = 0; i < nMotes; i++) {
    const isSandTrickle = i < nMotes * 0.36;
    if (isSandTrickle) {
      // Narrow gossamer veil of microscopic desert sand grains trickling off one upper rim lip
      const r = Math.pow(rand(), 1.15) * 0.22;
      const a = rand() * Math.PI * 2;
      motePos[i * 3] = baseCx - 0.14 + Math.cos(a) * r;
      motePos[i * 3 + 1] = rand() * 11.5;
      motePos[i * 3 + 2] = diorama.beamZ + Math.sin(a) * r;
      moteSeed[i * 4] = rand() * 6.283;
      moteSeed[i * 4 + 1] = 0.42 + rand() * 0.45; // whisper-fine 1..2.4 px grain
      moteSeed[i * 4 + 2] = 0.72 + rand() * 0.85; // steady fine trickle
      moteSeed[i * 4 + 3] = 1.0;
    } else {
      // Microscopic drifting dust motes visible only inside the sunlit beam core
      const r = Math.pow(rand(), 0.75) * 1.15;
      const a = rand() * Math.PI * 2;
      motePos[i * 3] = baseCx + Math.cos(a) * r;
      motePos[i * 3 + 1] = 0.25 + rand() * 11.8;
      motePos[i * 3 + 2] = diorama.beamZ + Math.sin(a) * r;
      moteSeed[i * 4] = rand() * 6.283;
      moteSeed[i * 4 + 1] = 0.48 + Math.pow(rand(), 1.6) * 0.65; // ultra-delicate pinprick
      moteSeed[i * 4 + 2] = 0.03 + rand() * 0.09;
      moteSeed[i * 4 + 3] = 0.0;
    }
  }

  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeed, 4));

  const moteMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: shared.uTime,
      uWind: shared.uWind,
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uBeamPos: shared.uBeamPos,
      uBeamStrength: shared.uBeamStrength,
      uDpr: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed;
      uniform float uTime;
      uniform float uWind;
      uniform vec3 uSunDir;
      uniform vec3 uBeamPos;
      uniform float uBeamStrength;
      uniform float uDpr;
      varying float vBright;
      varying float vKind;
      void main() {
        float phase = aSeed.x;
        float sizeScale = aSeed.y;
        float fall = aSeed.z;
        float kind = aSeed.w;
        vec3 p = position;
        float t = uTime;

        p.y = mod(p.y - t * fall * (0.7 + uWind * 0.85) + 12.0, 11.8) + 0.16;
        float swirl = mix(0.06 + uWind * 0.15, 0.015 + uWind * 0.04, kind);
        p.x += sin(t * 0.72 + phase + p.y * 0.55) * swirl;
        p.z += cos(t * 0.58 + phase * 1.4 + p.y * 0.45) * swirl;

        // Illuminate strictly inside the tilted sunbeam cone
        vec3 rel = p - uBeamPos;
        float along = max(dot(rel, uSunDir), 0.0);
        vec3 axisPt = uBeamPos + uSunDir * along;
        float radial = length(p - axisPt);
        float coneR = mix(0.56, 0.22, clamp(along / 13.0, 0.0, 1.0));
        float inBeam = exp(-pow(radial / coneR, 2.4));
        float twinkle = 0.60 + 0.40 * sin(t * 3.4 + phase * 4.0);

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float dist = max(-mv.z, 0.35);
        // Fade out gently before touching the camera lens so no chunky blobs ever cross the frame
        float nearFade = smoothstep(0.65, 2.1, dist);
        float farFade = 1.0 - smoothstep(10.0, 18.0, dist);

        vBright = inBeam * twinkle * uBeamStrength * nearFade * farFade;
        vKind = kind;
        float basePx = (sizeScale * 3.2 * uDpr) / pow(dist, 0.78);
        gl_PointSize = clamp(basePx, 1.0, (kind > 0.5 ? 2.6 : 3.4) * uDpr);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunColor;
      varying float vBright;
      varying float vKind;
      void main() {
        if (vBright < 0.015) discard;
        vec2 c = gl_PointCoord * 2.0 - 1.0;
        // Subtle vertical micro-streak on falling sand grains, soft pinprick on suspended dust
        vec2 sc = vKind > 0.5 ? vec2(c.x * 1.65, c.y * 0.85) : c;
        float r2 = dot(sc, sc);
        if (r2 > 1.0) discard;
        float core = exp(-r2 * mix(4.8, 3.6, vKind));
        vec3 warmSand = vec3(1.0, 0.72, 0.38);
        vec3 dustCol = mix(warmSand, uSunColor * 1.25, core * 0.65);
        vec3 col = mix(dustCol, warmSand * 1.15, vKind);
        float a = core * vBright * mix(0.42, 0.32, vKind);
        gl_FragColor = vec4(col * a, a);
      }
    `,
  });

  const motes = new THREE.Points(moteGeo, moteMat);
  motes.renderOrder = 22;
  motes.frustumCulled = false;
  group.add(motes);

  const up = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion();

  return {
    group,
    setPixelRatio(dpr) {
      moteMat.uniforms.uDpr.value = dpr;
    },
    update(_time, _wind, sunDir, beamPos, beamStrength) {
      beamGroup.position.copy(beamPos);
      quat.setFromUnitVectors(up, sunDir);
      beamGroup.quaternion.copy(quat);
      beamGroup.visible = beamStrength > 0.03;
    },
    dispose() {
      coreGeo.dispose();
      outerGeo.dispose();
      beamMat.dispose();
      moteGeo.dispose();
      moteMat.dispose();
    },
  };
}
