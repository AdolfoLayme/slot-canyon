// Caustic light from a rippled water surface, shared by the stream bed, stones and walls.
/** Moving caustic net from two drifting cell patterns, as under a rippled surface. */
export const CAUSTIC_GLSL = /* glsl */ `
vec2 hash22c(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
float cellEdge(vec2 x, float t) {
  vec2 n = floor(x), f = fract(x);
  float f1 = 8.0, f2 = 8.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j));
    vec2 o = 0.5 + 0.45 * sin(t + 6.2831 * hash22c(n + g));
    vec2 r = g + o - f;
    float d = dot(r, r);
    if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return sqrt(f2) - sqrt(f1);
}
float caustics(vec2 p, float t) {
  float a = cellEdge(p * 2.3 + vec2(t * 0.05, t * 0.32), t * 1.3);
  float b = cellEdge(p * 3.1 - vec2(t * 0.04, -t * 0.27) + 3.7, t * 1.6 + 2.0);
  float aw = fwidth(p.x * 3.1) * 1.5;
  float ca = 1.0 - smoothstep(0.0, 0.16 + aw, a);
  float cb = 1.0 - smoothstep(0.0, 0.14 + aw, b);
  float fade = 1.0 - smoothstep(0.15, 0.6, aw);
  return mix(0.35, (ca * ca + cb * cb) * 0.9 + ca * cb * 1.6, fade);
}
`;

