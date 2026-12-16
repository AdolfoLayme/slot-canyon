// Volumetric golden Antelope sunbeam, bokeh dust motes glowing strictly inside
// the shaft, and a delicate falling sand stream drifting off an upper canyon ledge.
import * as THREE from 'three';
import type { SlotDiorama } from '../canyon/diorama';
import { mulberry32 } from '../canyon/noise';
import type { CanyonUniforms } from './materials';

export interface SunbeamSystem {
  group: THREE.Group;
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

  // 1) Multi-layered soft volumetric light shaft (crossed curved ribbons + core cone
  //    with animated 3D wispy dust curtains & view-angle Fresnel edge fade so no hard edges ever show).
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
        // Smooth view-angle falloff hides cylinder/ribbon silhouettes completely
        float edgeView = pow(abs(dot(normalize(vNormal), V)), 1.65);

        // Vertical fade: intensifies near the narrow upper sky slit & gently splashes onto sand floor
        float vFade = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.72, vUv.y);

        // Animated fine dust curtains drifting downward & sideways with wind
        float driftY = uTime * (0.14 + uWind * 0.18);
        float driftX = uTime * (0.04 + uWind * 0.12);
        float rays = n2(vec2(vUv.x * 16.0 + driftX, vUv.y * 2.2 + driftY * 0.4));
        float wisp = n2(vec2(vUv.x * 9.0 - driftX * 0.7, vUv.y * 6.5 + driftY));
        float curtain = 0.58 + 0.42 * (rays * 0.65 + wisp * 0.35);

        // Warm golden-amber core transitioning to soft luminous apricot haze
        vec3 col = mix(vec3(1.15, 0.65, 0.25), uSunColor * vec3(1.35, 1.08, 0.82), smoothstep(0.08, 0.85, vUv.y));
        float alpha = edgeView * vFade * curtain * 0.24 * uBeamStrength;
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });

  // Concentric tapered cylinders for smooth volumetric radial density (inner hot core + outer soft halo)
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

  // 2) 3,200 bokeh dust motes & falling sand grains illuminated strictly inside the golden shaft!
  const nMotes = Math.round(3200 * density);
  const motePos = new Float32Array(nMotes * 3);
  const moteSeed = new Float32Array(nMotes * 3); // [phase, size, fallSpeed]

  const baseCx = diorama.centerX(diorama.beamZ);
  for (let i = 0; i < nMotes; i++) {
    const isSandTrickle = i < nMotes * 0.28;
    if (isSandTrickle) {
      // Delicate falling curtains of fine desert sand pouring off an upper rim ledge
      const r = Math.pow(rand(), 0.7) * 0.42;
      const a = rand() * Math.PI * 2;
      motePos[i * 3] = baseCx + Math.cos(a) * r;
      motePos[i * 3 + 1] = rand() * 11.5;
      motePos[i * 3 + 2] = diorama.beamZ + Math.sin(a) * r;
      moteSeed[i * 3] = rand() * 6.283;
      moteSeed[i * 3 + 1] = 0.65 + rand() * 1.1;
      moteSeed[i * 3 + 2] = 0.55 + rand() * 0.95; // faster downward trickle
    } else {
      // Drifting golden dust motes distributed along the sunbeam column & nearby air
      const r = Math.pow(rand(), 0.55) * 1.55;
      const a = rand() * Math.PI * 2;
      motePos[i * 3] = baseCx + Math.cos(a) * r;
      motePos[i * 3 + 1] = 0.2 + rand() * 12.0;
      motePos[i * 3 + 2] = diorama.beamZ + Math.sin(a) * r;
      moteSeed[i * 3] = rand() * 6.283;
      moteSeed[i * 3 + 1] = 0.8 + rand() * 2.1;
      moteSeed[i * 3 + 2] = 0.04 + rand() * 0.14;
    }
  }

  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeed, 3));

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
    },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform float uWind;
      uniform vec3 uSunDir;
      uniform vec3 uBeamPos;
      uniform float uBeamStrength;
      varying float vBright;
      varying float vBlur;
      void main() {
        float phase = aSeed.x;
        float fall = aSeed.z;
        vec3 p = position;
        float t = uTime;
        // Loop vertical fall cleanly from y=12 down to floor y=0.15
        p.y = mod(p.y - t * fall * (0.7 + uWind * 0.9) + 12.0, 11.8) + 0.18;
        float swirl = 0.08 + uWind * 0.18;
        p.x += sin(t * 0.75 + phase + p.y * 0.5) * swirl;
        p.z += cos(t * 0.62 + phase * 1.4 + p.y * 0.4) * swirl;

        // Distance from the tilted sunbeam axis (passing through uBeamPos along uSunDir)
        vec3 rel = p - uBeamPos;
        float along = max(dot(rel, uSunDir), 0.0);
        vec3 axisPt = uBeamPos + uSunDir * along;
        float radial = length(p - axisPt);
        float coneR = mix(0.68, 0.24, clamp(along / 13.0, 0.0, 1.0));
        float inBeam = exp(-pow(radial / coneR, 2.2));
        float twinkle = 0.55 + 0.45 * sin(t * 3.8 + phase * 4.0);

        vBright = inBeam * twinkle * uBeamStrength;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float dist = max(-mv.z, 0.35);
        vBlur = smoothstep(2.6, 0.6, dist);
        gl_PointSize = clamp((aSeed.y * 9.5) / dist * (1.0 + vBlur * 1.4), 1.0, 16.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunColor;
      varying float vBright;
      varying float vBlur;
      void main() {
        if (vBright < 0.015) discard;
        vec2 c = gl_PointCoord * 2.0 - 1.0;
        float r2 = dot(c, c);
        if (r2 > 1.0) discard;
        float circle = exp(-r2 * mix(4.2, 1.8, vBlur));
        vec3 col = mix(vec3(1.0, 0.72, 0.38), uSunColor * 1.6, circle);
        float a = circle * vBright * 0.85;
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
