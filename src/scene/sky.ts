import * as THREE from 'three';

/** HDR sky dome; only ever seen through the crack, so it can stay analytic. */
export function createSky(): { mesh: THREE.Mesh; material: THREE.ShaderMaterial } {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColor: { value: new THREE.Color(1, 1, 1) },
      uGain: { value: 1 },
      uDay: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uGain;
      uniform float uDay;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 zenith = mix(vec3(0.11, 0.14, 0.32), vec3(0.16, 0.36, 0.95), uDay);
        vec3 horizon = mix(vec3(1.0, 0.5, 0.26), vec3(0.72, 0.84, 1.0), uDay);
        vec3 col = mix(horizon, zenith, pow(h, 0.42));
        float mu = max(dot(d, uSunDir), 0.0);
        col += uSunColor * (0.5 * pow(mu, 6.0) + 2.5 * pow(mu, 80.0));
        col += uSunColor * smoothstep(0.99985, 0.99995, mu) * 60.0;
        gl_FragColor = vec4(col * uGain, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;
  return { mesh, material };
}
