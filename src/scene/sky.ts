// Clean desert sky dome visible through the narrow canyon crack and mirrored in the grotto stream.
import * as THREE from 'three';
import type { CanyonUniforms } from './materials';

export interface SkySystem {
  mesh: THREE.Mesh;
  dispose(): void;
}

export function createSkySystem(shared: CanyonUniforms): SkySystem {
  const geo = new THREE.SphereGeometry(95, 32, 20);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uSkyZenith: shared.uSkyZenith,
      uSkyHorizon: shared.uSkyHorizon,
      uTime: shared.uTime,
      uDepthPass: shared.uDepthPass,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyZenith;
      uniform vec3 uSkyHorizon;
      uniform float uTime;
      uniform float uDepthPass;
      varying vec3 vDir;

      float h2(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      float n2(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(h2(i), h2(i + vec2(1.0, 0.0)), u.x),
          mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        vec3 d = normalize(vDir);
        float elev = clamp(d.y, 0.0, 1.0);
        vec3 sky = mix(uSkyHorizon, uSkyZenith, pow(elev, 0.55)) * 2.1;

        // Soft desert cirrus clouds drifting gently across the blue sky slit
        vec2 cloudUV = d.xz / (elev + 0.25) * 1.4 + vec2(uTime * 0.008, uTime * 0.004);
        float c = n2(cloudUV) * 0.55 + n2(cloudUV * 2.3 + 4.1) * 0.3 + n2(cloudUV * 5.2) * 0.15;
        float cloudMask = smoothstep(0.58, 0.84, c) * smoothstep(0.05, 0.35, elev);
        sky = mix(sky, vec3(2.4, 2.35, 2.28), cloudMask * 0.65);

        // Solar halo & crisp sun disc
        float mu = max(dot(d, uSunDir), 0.0);
        sky += uSunColor * (pow(mu, 16.0) * 1.4 + pow(mu, 420.0) * 12.0);

        if (uDepthPass > 0.5) {
          gl_FragColor = vec4(sky, 95.0);
        } else {
          gl_FragColor = vec4(sky, 1.0);
        }
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  return {
    mesh,
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
