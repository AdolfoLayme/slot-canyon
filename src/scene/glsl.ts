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
float sunDepthAt(vec2 uv) { return texture2D(uSunDepth, uv).r; }
float sunVisibility(vec3 wp) {
  vec4 s = uSunMatrix * vec4(wp, 1.0);
  vec3 c = s.xyz / s.w;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  return step(c.z - 0.0008, sunDepthAt(c.xy));
}
float sunVisibilityPCF(vec3 wp) {
  vec4 s = uSunMatrix * vec4(wp, 1.0);
  vec3 c = s.xyz / s.w;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float sum = 0.0;
  // 12-tap Poisson disc, 1.6 texel radius: soft-ish penumbra from the sun's 0.5 deg disc.
  vec2 o[12];
  o[0]=vec2(-0.326,-0.406); o[1]=vec2(-0.840,-0.074); o[2]=vec2(-0.696,0.457); o[3]=vec2(-0.203,0.621);
  o[4]=vec2(0.962,-0.195); o[5]=vec2(0.473,-0.480); o[6]=vec2(0.519,0.767); o[7]=vec2(0.185,-0.893);
  o[8]=vec2(0.507,0.064); o[9]=vec2(0.896,0.412); o[10]=vec2(-0.322,-0.933); o[11]=vec2(-0.792,-0.598);
  for (int i = 0; i < 12; i++) sum += step(c.z - 0.0009, sunDepthAt(c.xy + o[i] * uSunTexel * 1.6));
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

/** Shared light uniforms for the canyon surfaces. */
export const CANYON_LIGHT_GLSL = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;     // already scaled by intensity
uniform vec3 uSkyIrr;       // irradiance from a fully open sky
uniform vec3 uBounceTop;    // first-bounce colour near the rim
uniform vec3 uBounceDeep;   // many-bounce colour deep in the slot
uniform float uBounce;      // light admitted through the crack
uniform float uRimY;
uniform float uTime;
uniform float uWind;
uniform vec3 uFill;
uniform sampler2D uBounds;
uniform float uLength;

vec3 canyonIndirect(vec3 wp, vec3 nWorld, float sky) {
  float below = max(uRimY - wp.y, 0.0);
  float depth = clamp(below / uRimY, 0.0, 1.0);
  // Light arrives from the sunlit rock around the crack overhead: surfaces
  // turned towards it glow, undersides of overhangs fall into shade.
  vec4 rim = texture2D(uBounds, vec2(clamp(wp.z / uLength, 0.0, 1.0), 0.97));
  vec3 toCrack = normalize(vec3((rim.x + rim.y) * 0.5 - wp.x, max(uRimY - wp.y, 0.5), 0.0));
  float facing = max(dot(nWorld, toCrack), 0.0);
  vec3 bounceCol = mix(uBounceTop, uBounceDeep, smoothstep(0.0, 0.8, depth));
  float open = sqrt(clamp(sky * 9.0, 0.0, 1.0));
  float fall = 0.14 + 0.86 * exp(-below / 10.0) + 0.9 * exp(-below / 2.5);
  vec3 bounce = bounceCol * uBounce * fall * (0.04 + 0.96 * pow(facing, 2.6)) * (0.45 + 0.55 * open);
  // Many-bounce fill: a dim, cooler red that reads violet next to the glow.
  vec3 fill = uFill * uBounce * (0.5 + 0.5 * max(nWorld.y, 0.0));
  // Cool skylight catches ridges that face the crack: the pink-white edges in photos.
  vec3 skyLight = uSkyIrr * min(sky * 4.0, 1.0) * (0.15 + 1.6 * pow(facing, 3.0));
  return bounce + fill + skyLight;
}
`;
