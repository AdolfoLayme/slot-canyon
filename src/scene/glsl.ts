// Shared GLSL snippets.

export const NOISE_GLSL = /* glsl */ `
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float n000 = hash13(i), n100 = hash13(i + vec3(1,0,0)), n010 = hash13(i + vec3(0,1,0)), n110 = hash13(i + vec3(1,1,0));
  float n001 = hash13(i + vec3(0,0,1)), n101 = hash13(i + vec3(1,0,1)), n011 = hash13(i + vec3(0,1,1)), n111 = hash13(i + vec3(1,1,1));
  return mix(mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y), mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y), u.z);
}
float fbm3(vec3 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return s / 0.9375;
}
`;

/** Sun visibility from our own light-space depth map. */
export const SUN_SHADOW_GLSL = /* glsl */ `
uniform sampler2D uSunDepth;
uniform mat4 uSunMatrix;
uniform vec2 uSunTexel;
uniform float uSunBias; // depth bias, in depth-buffer units
uniform vec2 uSunWorldTexel; // metres per shadow-map texel
uniform float uSunRange; // metres from near to far plane
float sunDepthAt(vec2 uv) { return texture2D(uSunDepth, uv).r; }
float sunVisibility(vec3 wp) {
  vec4 s = uSunMatrix * vec4(wp, 1.0);
  vec3 c = s.xyz / s.w;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  return step(c.z - uSunBias, sunDepthAt(c.xy));
}
/** Single tap, shifted by \`o\` texels: jittered per step, it softens beam edges over frames. */
float sunVisibilityOffset(vec3 wp, vec2 o) {
  vec4 s = uSunMatrix * vec4(wp, 1.0);
  vec3 c = s.xyz / s.w;
  c.xy += o * uSunTexel;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  return step(c.z - uSunBias, sunDepthAt(c.xy));
}
/**
 * Contact-hardening sun shadow (PCSS). The sun is half a degree wide, so a
 * crack 25 m overhead throws a penumbra over 20 cm wide while a groove right
 * next to the surface stays crisp.
 */
float sunVisibilityPCF(vec3 wp) {
  vec4 s = uSunMatrix * vec4(wp, 1.0);
  vec3 c = s.xyz / s.w;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  vec2 o[12];
  o[0]=vec2(-0.326,-0.406); o[1]=vec2(-0.840,-0.074); o[2]=vec2(-0.696,0.457); o[3]=vec2(-0.203,0.621);
  o[4]=vec2(0.962,-0.195); o[5]=vec2(0.473,-0.480); o[6]=vec2(0.519,0.767); o[7]=vec2(0.185,-0.893);
  o[8]=vec2(0.507,0.064); o[9]=vec2(0.896,0.412); o[10]=vec2(-0.322,-0.933); o[11]=vec2(-0.792,-0.598);
  // Blocker search over 0.3 m.
  vec2 search = 0.3 / uSunWorldTexel;
  float blockers = 0.0, nb = 0.0;
  for (int i = 0; i < 12; i++) {
    float d = sunDepthAt(c.xy + o[i] * search * uSunTexel);
    if (d < c.z - uSunBias) { blockers += d; nb += 1.0; }
  }
  if (nb < 0.5) return 1.0;
  float gap = (c.z - blockers / nb) * uSunRange;
  // Penumbra radius: occluder distance times half the sun's angular size.
  vec2 radius = clamp(gap * 0.00465 / uSunWorldTexel, vec2(1.0), search);
  float sum = 0.0;
  for (int i = 0; i < 12; i++) sum += step(c.z - uSunBias, sunDepthAt(c.xy + o[i] * radius * uSunTexel));
  return sum / 12.0;
}
`;

/** Cotangent frame from screen derivatives (no tangent attribute needed). */
export const TBN_GLSL = /* glsl */ `
mat3 cotangentFrame(vec3 N, vec3 p, vec2 uv) {
  vec3 dp1 = dFdx(p), dp2 = dFdy(p);
  vec2 duv1 = dFdx(uv), duv2 = dFdy(uv);
  vec3 dp2perp = cross(dp2, N), dp1perp = cross(N, dp1);
  vec3 T = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 B = dp2perp * duv1.y + dp1perp * duv2.y;
  float invmax = inversesqrt(max(dot(T, T), dot(B, B)) + 1e-12);
  return mat3(T * invmax, B * invmax, N);
}
`;

/** Triplanar sampling in world space (no UV seams on the folded walls). */
export const TRIPLANAR_GLSL = /* glsl */ `
vec3 triWeights(vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0));
  return w / (w.x + w.y + w.z);
}
vec4 triSample(sampler2D t, vec3 p, vec3 n) {
  vec3 w = triWeights(n);
  return texture(t, p.zy) * w.x + texture(t, p.xz) * w.y + texture(t, p.xy) * w.z;
}
/** Height for vertex displacement, from a mip that matches the mesh spacing. */
float triHeight(sampler2D t, vec3 p, vec3 n) {
  vec3 w = triWeights(n);
  return textureLod(t, p.zy, 4.0).r * w.x + textureLod(t, p.xz, 4.0).r * w.y + textureLod(t, p.xy, 4.0).r * w.z;
}
/** Whiteout-blended triplanar normal map. */
vec3 triNormal(sampler2D t, vec3 p, vec3 n, float strength) {
  vec3 w = triWeights(n);
  vec3 tx = texture(t, p.zy).xyz * 2.0 - 1.0;
  vec3 ty = texture(t, p.xz).xyz * 2.0 - 1.0;
  vec3 tz = texture(t, p.xy).xyz * 2.0 - 1.0;
  tx.xy *= strength; ty.xy *= strength; tz.xy *= strength;
  tx = vec3(tx.xy + n.zy, abs(tx.z) * n.x);
  ty = vec3(ty.xy + n.xz, abs(ty.z) * n.y);
  tz = vec3(tz.xy + n.xy, abs(tz.z) * n.z);
  return normalize(tx.zyx * w.x + ty.xzy * w.y + tz.xyz * w.z);
}
`;

/**
 * Does a ray towards the sun stay inside the slot all the way up to the rim?
 * The shadow map cannot tell a wall from its own back, so light that would
 * have to pass through the rock is ruled out here against the slot's shape.
 */
export const SLOT_GLSL = /* glsl */ `
uniform sampler2D uBounds;
uniform float uLength;
uniform float uRimY;
float slotOpen(vec3 p, vec3 sunDir) {
  if (sunDir.y < 0.03) return 0.0;
  float reach = max(uRimY - p.y, 0.0) / sunDir.y;
  float open = 1.0;
  for (int i = 1; i <= 14; i++) {
    float k = float(i) / 14.0;
    vec3 q = p + sunDir * (reach * k * k + 0.12);
    if (q.y > uRimY - 0.5) break;
    vec2 b = texture2D(uBounds, vec2(clamp(q.z / uLength, 0.0, 1.0), clamp(q.y / uRimY, 0.0, 1.0))).xy;
    float out1 = max(b.x - q.x, q.x - b.y);
    open = min(open, 1.0 - smoothstep(0.12, 0.3, out1));
  }
  return open;
}
`;
