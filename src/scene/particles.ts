// Shared GLSL for the particle systems: light from the sun's shadow map,
// forward scattering, sizes from the virtual lens, and a soft fade near rock.
import { NOISE_GLSL, SUN_SHADOW_GLSL } from './glsl';

export const PARTICLE_VERT_GLSL = /* glsl */ `
${NOISE_GLSL}
${SUN_SHADOW_GLSL}
uniform sampler2D uBounds;
uniform float uLength;
uniform float uRimY;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uTime;
uniform float uWind;
uniform float uMotion;
uniform float uViewportH;
uniform float uFocus;
uniform float uAperture; // circle of confusion at infinity, in pixels
uniform float uBright;
varying vec3 vColor;
varying float vBokeh;

/** Walls (x left, x right) and floor height at a point of the slot. */
vec3 slotBounds(float z, float y) {
  return texture2D(uBounds, vec2(clamp(z / uLength, 0.0, 1.0), clamp(y / uRimY, 0.0, 1.0))).xyz;
}
float hgPhase(float mu, float g) { return (1.0 - g * g) / (12.566371 * pow(1.0 + g * g - 2.0 * g * mu, 1.5)); }

/**
 * Project a grain of radius \`radius\` (m) with scattering strength \`power\`,
 * sizing it like the lens would: sub-pixel grains keep their energy, grains
 * near the camera grow into soft bokeh discs whose brightness spreads out.
 */
void placeGrain(vec3 wp, float radius, float power, vec3 ambient) {
  vec3 b = slotBounds(wp.z, wp.y);
  // Soft particles: fade out as a grain nears the rock, so none pops through it.
  float gap = min(min(wp.x - b.x, b.y - wp.x), wp.y - b.z);
  float soft = smoothstep(0.0, 0.12, gap);
  float vis = sunVisibility(wp);
  vec3 toCam = normalize(cameraPosition - wp);
  float mu = dot(-uSunDir, toCam);
  float phase = mix(hgPhase(mu, 0.7), hgPhase(mu, -0.2), 0.15);
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(-mv.z, 0.02);
  float px = 2.0 * radius * uViewportH * projectionMatrix[1][1] * 0.5 / depth;
  float coc = uAperture * abs(1.0 - uFocus / depth);
  float size = max(max(px, coc), 1.0);
  gl_PointSize = min(size + 1.0, 64.0);
  // Energy is conserved: a bigger disc is a dimmer one.
  float energy = (px * px + 0.3) / (size * size);
  vBokeh = smoothstep(2.5, 8.0, size);
  vColor = (uSunColor * vec3(1.0, 0.84, 0.68) * (vis * phase * smoothstep(0.7, 0.93, uSunDir.y)) + ambient) * power * energy * soft * uBright
    * smoothstep(0.08, 0.3, depth) * (1.0 - smoothstep(26.0, 40.0, depth))
    // Grains belong to the slot: none drift out over the beach.
    * (1.0 - smoothstep(uLength - 6.0, uLength - 1.0, wp.z));
}
`;

export const PARTICLE_FRAG_GLSL = /* glsl */ `
varying vec3 vColor;
varying float vBokeh;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float r = length(c) * 2.0;
  if (r > 1.0) discard;
  // Small grains are soft points; large out-of-focus ones are flat discs with a rim.
  float point = exp(-r * r * 4.0);
  float disc = (1.0 - smoothstep(0.82, 1.0, r)) * (0.85 + 0.25 * smoothstep(0.6, 0.95, r));
  gl_FragColor = vec4(vColor * mix(point, disc, vBokeh), 1.0);
}
`;
