import * as THREE from 'three';
import { mulberry32 } from '../canyon/noise';
import { SUN_SHADOW_GLSL } from './glsl';
import type { SharedUniforms } from './materials';

export const MAX_COLUMNS = 4;

/**
 * Sand grains drifting down through each sunbeam. Grains live in a column
 * around the beam's axis, fall slowly under gravity, swirl in the wind and are
 * drawn as short motion-blurred streaks, so the shafts read as dusty air rather
 * than a flat glow. Grains outside the sunlight stay invisible.
 */
export function createBeamSand(shared: SharedUniforms, count = 9000) {
  const rand = mulberry32(0xbea5);
  const seeds = new Float32Array(count * 4);
  const cols = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    seeds[i * 4] = rand(); // phase along the column
    seeds[i * 4 + 1] = rand() * Math.PI * 2; // angle around the axis
    seeds[i * 4 + 2] = Math.sqrt(rand()); // radius, uniform over the disc
    seeds[i * 4 + 3] = rand(); // size, speed and sparkle
    cols[i] = i % MAX_COLUMNS;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
  geometry.setAttribute('aCol', new THREE.BufferAttribute(cols, 1));

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      ...shared,
      uStart: { value: Array.from({ length: MAX_COLUMNS }, () => new THREE.Vector3()) },
      uLen: { value: new Array(MAX_COLUMNS).fill(0) },
      uWidth: { value: new Array(MAX_COLUMNS).fill(0.4) },
      uColumns: { value: 0 },
      uViewport: { value: new THREE.Vector2(1280, 800) },
      uMotion: { value: 1 },
      uBright: { value: 1 },
    },
    vertexShader: /* glsl */ `
      #define MAX_COLUMNS ${MAX_COLUMNS}
      attribute vec4 aSeed;
      attribute float aCol;
      uniform vec3 uStart[MAX_COLUMNS];
      uniform float uLen[MAX_COLUMNS];
      uniform float uWidth[MAX_COLUMNS];
      uniform int uColumns;
      uniform vec3 uSunDir;
      uniform float uTime, uWind, uMotion;
      uniform vec2 uViewport;
      varying float vLight;
      varying vec2 vDir;
      varying float vStretch;
      varying float vTwinkle;
      varying float vSize;
      varying float vSprite;
      ${SUN_SHADOW_GLSL}
      void main() {
        int c = int(aCol + 0.5);
        if (c >= uColumns) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
        vec3 start = uStart[0]; float len = uLen[0]; float width = uWidth[0];
        for (int i = 1; i < MAX_COLUMNS; i++) if (i == c) { start = uStart[i]; len = uLen[i]; width = uWidth[i]; }
        float t = uTime * uMotion;
        // Fine grains settle at a few cm/s; heavier ones fall faster.
        float fall = (0.03 + 0.14 * aSeed.w * aSeed.w) * (0.6 + uWind);
        float along = pow(fract(aSeed.x - t * fall / max(len, 1.0)), 1.7); // most grains near eye level
        vec3 axis = uSunDir;
        vec3 side = normalize(cross(axis, vec3(0.0, 0.0, 1.0)));
        vec3 up2 = normalize(cross(side, axis));
        float ang = aSeed.y + t * (0.15 + 0.35 * aSeed.w) * (0.3 + uWind);
        float rad = aSeed.z * width * 1.35;
        vec3 wp = start + axis * along * len + (side * cos(ang) + up2 * sin(ang)) * rad;
        // Eddies: each grain wanders a little on its own, so no two paths line up.
        float ph = aSeed.y * 7.0 + aSeed.x * 13.0;
        wp += vec3(sin(t * 0.7 + ph), sin(t * 0.53 + ph * 1.7) * 0.5, cos(t * 0.61 + ph * 0.6)) * (0.05 + 0.12 * uWind);
        float vis = sunVisibility(wp);
        vec3 toCam = normalize(cameraPosition - wp);
        float mu = dot(-uSunDir, toCam);
        float g = 0.75;
        float hg = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * mu, 1.5) / 12.566;
        float ends = smoothstep(0.0, 0.08, along) * (1.0 - smoothstep(0.85, 1.0, along));
        vLight = vis * ends * (0.08 + 4.0 * hg);
        vec4 mv = viewMatrix * vec4(wp, 1.0);
        gl_Position = projectionMatrix * mv;
        // Screen-space direction of the fall, for a motion-blurred streak.
        vec4 below = projectionMatrix * viewMatrix * vec4(wp - vec3(0.0, fall * 0.12, 0.0), 1.0);
        vec2 d = (below.xy / below.w - gl_Position.xy / gl_Position.w) * uViewport * 0.5;
        float dl = length(d);
        vDir = dl > 1e-3 ? d / dl : vec2(0.0, -1.0);
        float core = (0.0012 + 0.0026 * aSeed.w * aSeed.w) * uViewport.y * projectionMatrix[1][1] * 0.5 / max(-mv.z, 0.05);
        float size = max(core, 1.0);
        float streak = clamp(dl, 0.0, 2.0);
        // Coverage below a pixel keeps the energy, so distant grains don't pop.
        vLight *= clamp(core * core, 0.15, 1.0) * smoothstep(0.2, 0.9, -mv.z) * (1.0 - smoothstep(25.0, 45.0, -mv.z));
        // Brightness follows a long-tailed spread: most grains are faint, a few glint
        // as their facets turn towards the sun.
        float rnd = fract(aSeed.w * 7.31 + aSeed.y * 0.917);
        float spark = -log(max(1.0 - rnd, 1e-3)) * 0.45;
        float turn = 0.55 + 0.45 * sin(t * (1.5 + aSeed.w * 6.0) + aSeed.y * 10.0);
        vTwinkle = spark * turn * turn;
        // Grains close to the lens are out of focus: larger, softer, dimmer per pixel.
        float blur = smoothstep(2.5, 0.6, -mv.z);
        vSize = mix(size, 2.5 + 3.0 * aSeed.w, blur);
        vTwinkle *= mix(1.0, 0.12, blur);
        gl_PointSize = clamp(max(vSize * 3.2, streak + vSize * 3.0), 3.0, 32.0);
        vStretch = clamp(streak / gl_PointSize, 0.0, 0.9);
        vSprite = gl_PointSize;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uSunColor;
      uniform float uBright;
      varying float vLight;
      varying vec2 vDir;
      varying float vStretch;
      varying float vTwinkle;
      varying float vSize;
      varying float vSprite;
      void main() {
        if (vLight < 1e-4) discard;
        vec2 p = gl_PointCoord - 0.5;
        p.y = -p.y;
        // Distance to a short segment along the fall direction: a soft capsule.
        vec2 a = vDir * vStretch * 0.5;
        float h = clamp(dot(p + a, vDir) / max(vStretch, 1e-3), 0.0, 1.0);
        vec2 q = p + a - vDir * vStretch * h;
        // Gaussian core about one grain wide; the rest of the sprite is a faint halo.
        float r = length(q) * vSprite / max(vSize, 0.8);
        float soft = exp(-r * r * 1.4);
        if (soft < 0.01) discard;
        vec3 col = uSunColor * vec3(1.0, 0.8, 0.6) * vLight * vTwinkle * 1.1;
        gl_FragColor = vec4(col * soft * uBright, 1.0);
      }`,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  return {
    points,
    material,
    setCount(n: number) { geometry.setDrawRange(0, Math.min(n, count)); },
    /** Place columns on the beams the canyon generator found for this sun. */
    setColumns(columns: { start: THREE.Vector3; length: number; width: number }[]) {
      const u = material.uniforms;
      const n = Math.min(columns.length, MAX_COLUMNS);
      for (let i = 0; i < MAX_COLUMNS; i++) {
        const c = columns[i];
        if (c) { u.uStart.value[i].copy(c.start); u.uLen.value[i] = c.length; u.uWidth.value[i] = c.width; }
      }
      u.uColumns.value = n;
    },
  };
}
