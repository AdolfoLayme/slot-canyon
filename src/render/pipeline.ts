import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { NOISE_GLSL, SUN_SHADOW_GLSL } from '../scene/glsl';
import type { SharedUniforms } from '../scene/materials';
import { SUN_LAYER } from '../scene/terrain';
import { blueNoiseRanks } from './blueNoise';

export { SUN_LAYER };

const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/** World position behind a pixel, from the scene depth. */
const RECONSTRUCT_GLSL = /* glsl */ `
  uniform sampler2D tDepth;
  uniform mat4 uInvProj;
  uniform mat4 uCamWorld;
  vec3 worldAt(vec2 uv) {
    float depth = texture2D(tDepth, uv).r;
    vec4 view = uInvProj * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    view /= view.w;
    return (uCamWorld * view).xyz;
  }
`;

// Ray-marched single scattering through dust lit by the sun's shadow map.
const VOLUME_FRAG = /* glsl */ `
  ${RECONSTRUCT_GLSL}
  uniform sampler2D tBlue;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uAmbientIn;
  uniform vec3 uCamPos;
  uniform float uDensity;
  uniform float uTime;
  uniform float uWind;
  uniform float uRimY;
  uniform float uLength;
  uniform float uMaxDist;
  uniform float uG;
  uniform int uSteps;
  uniform float uFrame;
  varying vec2 vUv;
  ${NOISE_GLSL}
  ${SUN_SHADOW_GLSL}
  float hg(float mu, float g) { return (1.0 - g * g) / (12.566371 * pow(1.0 + g * g - 2.0 * g * mu, 1.5)); }
  // Scattering coefficient (1/m): drifting billows plus wisps of falling sand.
  float sigma(vec3 p) {
    vec3 q = p * vec3(0.35, 0.5, 0.22) + vec3(0.0, uTime * 0.04, -uTime * (0.06 + uWind * 0.6));
    float n = fbm3(q);
    float d = 0.25 + 1.5 * smoothstep(0.4, 0.85, n);
    vec3 c = vec3(p.x * 2.4, p.y * 0.3 + uTime * 0.5, p.z * 2.4 - uTime * uWind * 0.8);
    d += 1.1 * smoothstep(0.58, 0.95, vnoise(c) * 0.6 + vnoise(c * 2.1 + 3.7) * 0.4) * (0.3 + uWind);
    // Dust is kicked up from the floor and thins towards the rim.
    d *= 0.6 + 0.8 * exp(-max(p.y, 0.0) / 6.0);
    return d * uDensity * (1.0 - smoothstep(uRimY - 6.0, uRimY + 1.0, p.y));
  }
  void main() {
    vec3 world = worldAt(vUv);
    vec3 ro = uCamPos;
    vec3 rd = world - ro;
    float dist = min(length(rd), uMaxDist);
    rd = normalize(rd);
    float mu = dot(rd, uSunDir);
    // Mostly forward scattering (g ~ 0.7) with a little back-scatter.
    float phase = mix(hg(mu, uG), hg(mu, -0.2), 0.15);
    float stepLen = dist / float(uSteps);
    float bn = texture2D(tBlue, gl_FragCoord.xy / 64.0).r;
    float jitter = fract(bn + uFrame * 0.61803399);
    vec3 inscatter = vec3(0.0);
    float trans = 1.0;
    // Shafts only form while the sun stands high enough to reach down the slot.
    float beamGate = smoothstep(0.7, 0.93, uSunDir.y);
    for (int i = 0; i < 128; i++) {
      if (i >= uSteps) break;
      float t = (float(i) + jitter) * stepLen;
      vec3 p = ro + rd * t;
      float s = sigma(p) * smoothstep(0.2, 1.5, t);
      // Jitter the shadow lookup over about two texels: the sun's disc gives
      // real beams a soft edge, and the history buffer averages the taps.
      float k = fract(jitter * 7.13 + float(i) * 0.618);
      vec2 pen = max(vec2(1.0), max(uRimY - p.y, 0.0) / max(uSunDir.y, 0.2) * 0.00465 / uSunWorldTexel);
      float vis = sunVisibilityOffset(p, vec2(cos(k * 6.2831), sin(k * 6.2831)) * pen * sqrt(fract(k * 13.7)));
      // Sunlight is dimmed by the dust it already crossed on its way down.
      float sunT = exp(-uDensity * 0.35 * max(uRimY - p.y, 0.0) / max(uSunDir.y, 0.15));
      // Dust in the shade only catches the faint light that reaches its depth.
      vec3 L = uSunColor * (vis * sunT * phase * beamGate) + uAmbientIn * exp((p.y - uRimY) / 4.0);
      float a = exp(-s * stepLen);
      // Energy-conserving integration of each step (Hillaire 2015).
      inscatter += trans * L * (1.0 - a);
      trans *= a;
    }
    gl_FragColor = vec4(inscatter, trans);
  }
`;

// Temporal accumulation: reproject last frame's result and clamp it to this
// frame's neighbourhood so moving beams do not ghost.
const TEMPORAL_FRAG = /* glsl */ `
  ${RECONSTRUCT_GLSL}
  uniform sampler2D tCurrent;
  uniform sampler2D tHistory;
  uniform mat4 uPrevViewProj;
  uniform vec2 uTexel;
  uniform float uMaxDist;
  uniform vec3 uCamPos;
  uniform float uBlend;
  varying vec2 vUv;
  void main() {
    vec4 cur = texture2D(tCurrent, vUv);
    vec4 lo = cur, hi = cur;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
      vec4 s = texture2D(tCurrent, vUv + vec2(x, y) * uTexel);
      lo = min(lo, s); hi = max(hi, s);
    }
    vec3 w = worldAt(vUv);
    vec3 d = w - uCamPos;
    float len = length(d);
    // Reproject a point part-way along the ray, where most of the fog sits.
    vec3 p = uCamPos + d / max(len, 1e-4) * min(len, uMaxDist * 0.35);
    vec4 prev = uPrevViewProj * vec4(p, 1.0);
    vec2 puv = prev.xy / prev.w * 0.5 + 0.5;
    float valid = step(0.0, puv.x) * step(puv.x, 1.0) * step(0.0, puv.y) * step(puv.y, 1.0) * step(0.0, prev.w);
    vec4 hist = clamp(texture2D(tHistory, puv), lo, hi);
    gl_FragColor = mix(cur, hist, (1.0 - uBlend) * valid);
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tPhoto;
  uniform float uPhoto;
  uniform sampler2D tVolume;
  uniform sampler2D tAdapted;
  uniform float uVolume;
  uniform float uKey;
  uniform float uManual;
  varying vec2 vUv;
  void main() {
    vec4 scene = texture2D(tScene, vUv);
    // In photo mode the live render holds only the dust; the rock is path traced.
    scene.rgb += uPhoto * texture2D(tPhoto, vUv).rgb;
    vec4 vol = texture2D(tVolume, vUv);
    vec3 c = scene.rgb * mix(1.0, vol.a, uVolume) + vol.rgb * uVolume;
    // Average-log-luminance metering, like a camera's matrix meter.
    float avg = exp(texture2D(tAdapted, vec2(0.5)).r);
    // Deep in the slot a photographer opens up, but not all the way: very dark
    // views brighten by up to two stops and keep their mood.
    float lift = clamp(pow(1e-4 / max(avg, 1e-9), 0.4), 1.0, 4.0);
    float exposure = uManual > 0.0 ? uManual : uKey / max(avg, 1e-4) * lift;
    // Clipped like a sensor, so bloom stays a faint veil instead of a flood.
    gl_FragColor = vec4(min(c * exposure, vec3(16.0)), 1.0);
  }
`;

const LUMA_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tPhoto;
  uniform float uPhoto;
  uniform sampler2D tVolume;
  uniform sampler2D tAdapted;
  varying vec2 vUv;
  void main() {
    // The glowing dust is left out: the meter reads the rock and the sky.
    vec3 c = texture2D(tScene, vUv).rgb + uPhoto * texture2D(tPhoto, vUv).rgb;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    // Meter for the rock, as a photographer would: the blown-out crack and
    // beams count as at most a stop over the current exposure.
    float prev = texture2D(tAdapted, vec2(0.5)).r;
    l = min(l, exp(prev + 0.7));
    // The meter favours the middle of the frame and the lit rock: like a
    // photographer exposing for the glow, the deep shadows are left to fall dark.
    vec2 d = vUv - 0.5;
    float w = (1.0 - 0.6 * dot(d, d) * 4.0) * pow(clamp(l / exp(prev), 0.05, 2.0), 0.2);
    gl_FragColor = vec4(log(max(l, 1e-9)) * w, w, 0.0, 1.0);
  }
`;

const ADAPT_FRAG = /* glsl */ `
  uniform sampler2D tLuma;
  uniform sampler2D tPrev;
  uniform float uLevel;
  uniform float uRate;
  varying vec2 vUv;
  void main() {
    // Average the whole frame explicitly (a 16 x 16 grid of the metering
    // image); a mip chain is not always generated for float targets.
    vec2 m = vec2(0.0);
    for (int j = 0; j < 16; j++) for (int i = 0; i < 16; i++) m += texture2D(tLuma, (vec2(float(i), float(j)) + 0.5) / 16.0).rg;
    m /= 256.0;
    float cur = m.x / max(m.y, 1e-4);
    float prev = texture2D(tPrev, vec2(0.5)).r;
    gl_FragColor = vec4(mix(prev, cur, uRate), 0.0, 0.0, 1.0);
  }
`;

// Depth of field: gather over a golden-angle disc sized by the circle of confusion.
const DOF_FRAG = /* glsl */ `
  uniform sampler2D tColor;
  uniform sampler2D tDepth;
  uniform vec2 uTexel;
  uniform float uFocus;
  uniform float uAperture; // CoC in pixels for an object at infinity
  uniform float uNear;
  uniform float uFar;
  varying vec2 vUv;
  float linearDepth(vec2 uv) {
    float z = texture2D(tDepth, uv).r * 2.0 - 1.0;
    return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
  }
  float coc(float d) { return clamp(uAperture * abs(1.0 - uFocus / d), 0.0, 16.0); }
  void main() {
    float d0 = linearDepth(vUv);
    float c0 = coc(d0);
    vec3 sum = texture2D(tColor, vUv).rgb;
    float wsum = 1.0;
    if (c0 > 0.6) {
      for (int i = 1; i < 24; i++) {
        float fi = float(i);
        float r = sqrt(fi / 24.0);
        float a = fi * 2.39996323;
        vec2 uv = vUv + vec2(cos(a), sin(a)) * r * c0 * uTexel;
        float ds = linearDepth(uv);
        // Sharp background behind us must not bleed into a blurred foreground.
        float cs = ds > d0 ? min(coc(ds), c0) : coc(ds);
        float w = clamp(cs - r * c0 + 1.0, 0.0, 1.0);
        sum += texture2D(tColor, uv).rgb * w;
        wsum += w;
      }
    }
    gl_FragColor = vec4(sum / wsum, 1.0);
  }
`;

// Lens vignetting, tone mapping (AgX or ACES), display encoding and film grain.
const FINAL_FRAG = /* glsl */ `
  uniform sampler2D tColor;
  uniform int uTone;
  uniform float uVignette;
  uniform float uGrain;
  uniform float uTime;
  uniform vec2 uAspect;
  uniform float uHalfFov;
  varying vec2 vUv;
  #include <tonemapping_pars_fragment>
  uniform vec2 uLook; // AgX look: power, saturation
  // AgX (Sobotka) as three.js implements it, with the look step it leaves out,
  // so the punchy, slide-film saturation of slot photos can be dialled in.
  vec3 agxLook(vec3 color) {
    const mat3 inset = mat3(
      vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
      vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
      vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
    const mat3 outset = mat3(
      vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
      vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
      vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
    const float minEv = -12.47393, maxEv = 4.026069;
    color = inset * (LINEAR_SRGB_TO_LINEAR_REC2020 * color);
    color = clamp((log2(max(color, 1e-10)) - minEv) / (maxEv - minEv), 0.0, 1.0);
    color = agxDefaultContrastApprox(color);
    float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color = pow(max(color, 0.0), vec3(uLook.x));
    float l2 = pow(max(luma, 0.0), uLook.x);
    color = max(l2 + uLook.y * (color - l2), 0.0);
    color = outset * color;
    color = pow(max(vec3(0.0), color), vec3(2.2));
    return clamp(LINEAR_REC2020_TO_LINEAR_SRGB * color, 0.0, 1.0);
  }
  float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  void main() {
    vec3 c = texture2D(tColor, vUv).rgb;
    // Natural cos^4 fall-off of a wide lens, partly corrected as cameras do.
    vec2 ndc = (vUv * 2.0 - 1.0) * uAspect;
    float tanT = length(ndc) * tan(uHalfFov);
    float cosT = 1.0 / sqrt(1.0 + tanT * tanT);
    c *= mix(1.0, cosT * cosT * cosT * cosT, uVignette);
    if (uTone == 1) {
      c = agxLook(c);
    } else {
      c = ACESFilmicToneMapping(c);
    }
    c = clamp(c, 0.0, 1.0);
    vec3 srgb = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    // Fine luminance grain, strongest in the mid-tones like film.
    float g = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0) + hash12(gl_FragCoord.xy * 1.37 + fract(uTime * 3.17) * 211.0) - 1.0;
    float lum = dot(srgb, vec3(0.333));
    srgb += g * uGrain * (0.35 + 1.3 * lum * (1.0 - lum));
    gl_FragColor = vec4(clamp(srgb, 0.0, 1.0), 1.0);
  }
`;

/** Scene colour plus linear view depth, for the water to look through. */
const COPY_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tDepth;
  uniform float uNear;
  uniform float uFar;
  varying vec2 vUv;
  void main() {
    float z = texture2D(tDepth, vUv).r * 2.0 - 1.0;
    float viewZ = 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear));
    gl_FragColor = vec4(texture2D(tScene, vUv).rgb, viewZ);
  }
`;

/** What the pipeline needs to draw a water surface after the opaque scene. */
export interface WaterLayer {
  scene: THREE.Scene;
  material: THREE.ShaderMaterial;
  y: number;
}

export interface PipelineOptions {
  volumeScale: number;
  volumeSteps: number;
  bloom: boolean;
  shadow: [number, number];
  samples: number;
}

const mat = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
  new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false });

export class CanyonPipeline {
  readonly renderer: THREE.WebGLRenderer;
  readonly sunCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  private sunTarget!: THREE.WebGLRenderTarget;
  private sceneTarget!: THREE.WebGLRenderTarget;
  private rawTarget!: THREE.WebGLRenderTarget;
  private history: THREE.WebGLRenderTarget[] = [];
  private compositeTarget!: THREE.WebGLRenderTarget;
  private dofTarget!: THREE.WebGLRenderTarget;
  private readonly lumaTarget: THREE.WebGLRenderTarget;
  private readonly adapt = [0, 1].map(() => new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType, depthBuffer: false }));
  private readonly depthOverride = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });
  private readonly volume: FullScreenQuad;
  private readonly temporal: FullScreenQuad;
  private readonly luma: FullScreenQuad;
  private readonly adaptQuad: FullScreenQuad;
  private readonly composite: FullScreenQuad;
  private readonly dof: FullScreenQuad;
  private readonly final: FullScreenQuad;
  private readonly bloom: UnrealBloomPass;
  private readonly copy: FullScreenQuad;
  private refractTarget!: THREE.WebGLRenderTarget;
  private reflectTarget!: THREE.WebGLRenderTarget;
  private readonly mirror = new THREE.PerspectiveCamera();
  /** Water drawn over the opaque scene, when the stream is in view. */
  water: WaterLayer | null = null;
  waterActive = false;
  /** Objects left out of the mirrored view (particles that only live in the slot). */
  hideInReflection: THREE.Object3D[] = [];
  private readonly prevViewProj = new THREE.Matrix4();
  private opts: PipelineOptions;
  private width = 1;
  private height = 1;
  private frame = 0;
  private historyIndex = 0;
  private resetHistory = true;
  /** Frames left in which the meter jumps straight to the new level. */
  private resetExposure = 6;
  private adaptIndex = 0;
  /** Exposure compensation in stops. */
  exposureComp = 1.0;
  /** Fixed exposure multiplier; 0 means automatic metering. */
  manualExposure = 0;
  volumeAmount = 1;
  /** Seconds to adapt half-way to a new light level. */
  adaptHalfLife = 0.6;
  dofEnabled = true;
  /** Focus distance in metres. */
  focus = 6;
  /** f-number of the virtual lens. */
  fNumber = 11;
  vignette = 0.55;
  grain = 0.018;
  toneMapping: 'agx' | 'aces' = 'agx';
  /** Path-traced image that replaces the rasterised rock (photo mode). */
  photo: THREE.Texture | null = null;
  /** AgX look: Blender's "Punchy" (power 1.35, saturation 1.4) by default. */
  look = new THREE.Vector2(1.5, 1.3);

  constructor(renderer: THREE.WebGLRenderer, private readonly shared: SharedUniforms, opts: PipelineOptions) {
    this.renderer = renderer;
    this.opts = opts;
    this.sunCamera.layers.set(SUN_LAYER);

    const ranks = blueNoiseRanks(64);
    const bn = new Uint8Array(64 * 64 * 4);
    ranks.forEach((r, i) => { const v = Math.floor((r / 4096) * 256); bn[i * 4] = bn[i * 4 + 1] = bn[i * 4 + 2] = v; bn[i * 4 + 3] = 255; });
    const blue = new THREE.DataTexture(bn, 64, 64);
    blue.wrapS = blue.wrapT = THREE.RepeatWrapping;
    blue.needsUpdate = true;

    const recon = () => ({ tDepth: { value: null }, uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() } });
    this.volume = new FullScreenQuad(mat(VOLUME_FRAG, {
      ...shared, ...recon(),
      tBlue: { value: blue },
      uAmbientIn: { value: new THREE.Color() },
      uDensity: { value: 0.05 },
      uMaxDist: { value: 60 },
      uG: { value: 0.7 },
      uSteps: { value: opts.volumeSteps },
      uFrame: { value: 0 },
    }));
    this.temporal = new FullScreenQuad(mat(TEMPORAL_FRAG, {
      ...recon(),
      tCurrent: { value: null }, tHistory: { value: null },
      uPrevViewProj: { value: new THREE.Matrix4() },
      uTexel: { value: new THREE.Vector2() },
      uMaxDist: { value: 60 },
      uBlend: { value: 1 },
    }));
    this.luma = new FullScreenQuad(mat(LUMA_FRAG, { tScene: { value: null }, tPhoto: { value: null }, uPhoto: { value: 0 }, tVolume: { value: null }, tAdapted: { value: null } }));
    this.adaptQuad = new FullScreenQuad(mat(ADAPT_FRAG, { tLuma: { value: null }, tPrev: { value: null }, uLevel: { value: 7 }, uRate: { value: 1 } }));
    this.composite = new FullScreenQuad(mat(COMPOSITE_FRAG, { tScene: { value: null }, tPhoto: { value: null }, uPhoto: { value: 0 }, tVolume: { value: null }, tAdapted: { value: null }, uVolume: { value: 1 }, uKey: { value: 0.18 }, uManual: { value: 0 } }));
    this.dof = new FullScreenQuad(mat(DOF_FRAG, { tColor: { value: null }, tDepth: { value: null }, uTexel: { value: new THREE.Vector2() }, uFocus: { value: 6 }, uAperture: { value: 0 }, uNear: { value: 0.05 }, uFar: { value: 900 } }));
    this.final = new FullScreenQuad(mat(FINAL_FRAG, {
      tColor: { value: null }, toneMappingExposure: { value: 1 }, uTone: { value: 1 }, uVignette: { value: 0.55 },
      uGrain: { value: 0.018 }, uTime: { value: 0 }, uLook: { value: new THREE.Vector2(1.35, 1.4) }, uAspect: { value: new THREE.Vector2(1, 1) }, uHalfFov: { value: 0.6 },
    }));
    this.copy = new FullScreenQuad(mat(COPY_FRAG, { tScene: { value: null }, tDepth: { value: null }, uNear: { value: 0.05 }, uFar: { value: 900 } }));
    this.lumaTarget = new THREE.WebGLRenderTarget(128, 128, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.025, 0.35, 3.0);
    this.createTargets();
    this.setShadowSize(opts.shadow);
  }

  get volumeUniforms() { return (this.volume.material as THREE.ShaderMaterial).uniforms; }

  private createTargets() {
    for (const t of [this.sceneTarget, this.rawTarget, this.compositeTarget, this.dofTarget, this.refractTarget, this.reflectTarget, ...this.history]) t?.dispose();
    const depthTexture = new THREE.DepthTexture(1, 1, THREE.FloatType);
    this.sceneTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture, samples: this.opts.samples });
    const half = { type: THREE.HalfFloatType, depthBuffer: false };
    this.rawTarget = new THREE.WebGLRenderTarget(1, 1, half);
    this.history = [new THREE.WebGLRenderTarget(1, 1, half), new THREE.WebGLRenderTarget(1, 1, half)];
    this.compositeTarget = new THREE.WebGLRenderTarget(1, 1, half);
    this.dofTarget = new THREE.WebGLRenderTarget(1, 1, half);
    this.refractTarget = new THREE.WebGLRenderTarget(1, 1, half);
    this.reflectTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    this.setSize(this.width, this.height);
  }

  setOptions(opts: PipelineOptions) {
    const rebuild = opts.samples !== this.opts.samples;
    const shadow = opts.shadow[0] !== this.opts.shadow[0] || opts.shadow[1] !== this.opts.shadow[1];
    this.opts = opts;
    this.volumeUniforms.uSteps.value = opts.volumeSteps;
    if (rebuild) this.createTargets(); else this.setSize(this.width, this.height);
    if (shadow) this.setShadowSize(opts.shadow);
    this.resetHistory = true;
  }

  /** Forget accumulated fog and exposure, after a jump of the camera or the light. */
  reset() { this.resetHistory = true; this.resetExposure = 6; }

  private setShadowSize([w, h]: [number, number]) {
    const max = this.renderer.capabilities.maxTextureSize;
    const sw = Math.min(w, max), sh = Math.min(h, max);
    this.sunTarget?.dispose();
    const depthTexture = new THREE.DepthTexture(sw, sh, THREE.FloatType);
    depthTexture.minFilter = depthTexture.magFilter = THREE.NearestFilter;
    this.sunTarget = new THREE.WebGLRenderTarget(sw, sh, { depthTexture, type: THREE.UnsignedByteType });
    this.sunTarget.texture.generateMipmaps = false;
    this.shared.uSunDepth.value = depthTexture;
    this.shared.uSunTexel.value.set(1 / sw, 1 / sh);
  }

  /** Size in CSS pixels times the renderer's pixel ratio. */
  setSize(width: number, height: number) {
    this.width = Math.max(1, width); this.height = Math.max(1, height);
    const pr = this.renderer.getPixelRatio();
    const w = Math.max(1, Math.round(this.width * pr)), h = Math.max(1, Math.round(this.height * pr));
    this.sceneTarget.setSize(w, h);
    this.compositeTarget.setSize(w, h);
    this.dofTarget.setSize(w, h);
    this.refractTarget.setSize(w, h);
    this.reflectTarget.setSize(Math.max(1, Math.round(w * 0.5)), Math.max(1, Math.round(h * 0.5)));
    const vw = Math.max(1, Math.round(w * this.opts.volumeScale)), vh = Math.max(1, Math.round(h * this.opts.volumeScale));
    this.rawTarget.setSize(vw, vh);
    for (const t of this.history) t.setSize(vw, vh);
    (this.temporal.material as THREE.ShaderMaterial).uniforms.uTexel.value.set(1 / vw, 1 / vh);
    (this.dof.material as THREE.ShaderMaterial).uniforms.uTexel.value.set(1 / w, 1 / h);
    this.bloom.setSize(w, h);
    this.resetHistory = true;
  }

  /** Fit the sun's orthographic camera around the whole slot and render its depth. */
  updateSun(scene: THREE.Scene, sunDir: THREE.Vector3, box: THREE.Box3) {
    const center = box.getCenter(new THREE.Vector3());
    const cam = this.sunCamera;
    cam.position.copy(center).addScaledVector(sunDir, 200);
    cam.up.set(0, 0, 1);
    if (Math.abs(sunDir.z) > 0.98) cam.up.set(1, 0, 0);
    cam.lookAt(center);
    cam.updateMatrixWorld(true);
    const inv = cam.matrixWorldInverse;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const p = new THREE.Vector3();
    for (let i = 0; i < 8; i++) {
      p.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(inv);
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    cam.left = minX; cam.right = maxX; cam.bottom = minY; cam.top = maxY;
    cam.near = Math.max(0.1, -maxZ - 40); cam.far = -minZ + 5;
    cam.updateProjectionMatrix();
    this.shared.uSunBias.value = 0.025 / (cam.far - cam.near);
    this.shared.uSunRange.value = cam.far - cam.near;
    const img = (this.shared.uSunDepth.value as THREE.DepthTexture).image as { width: number; height: number };
    this.shared.uSunWorldTexel.value.set((cam.right - cam.left) / img.width, (cam.top - cam.bottom) / img.height);
    const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.shared.uSunMatrix.value.copy(bias).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    const r = this.renderer;
    const prevOverride = scene.overrideMaterial, prevBg = scene.background;
    scene.overrideMaterial = this.depthOverride;
    scene.background = null;
    r.setRenderTarget(this.sunTarget);
    r.clear(true, true, false);
    r.render(scene, cam);
    r.setRenderTarget(null);
    scene.overrideMaterial = prevOverride;
    scene.background = prevBg;
    this.resetHistory = true;
  }

  /** Blur circle, in pixels, of a point at infinity for the virtual lens (24 mm-high sensor). */
  cocPixels(camera: THREE.PerspectiveCamera): number {
    if (!this.dofEnabled) return 0;
    const focal = 0.012 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
    const cocInf = (focal * focal) / (this.fNumber * Math.max(this.focus - focal, 0.01));
    return (cocInf / 0.024) * this.height * this.renderer.getPixelRatio();
  }

  /** Mirror the view in the water plane (oblique near plane, after three's Reflector). */
  private renderReflection(scene: THREE.Scene, camera: THREE.PerspectiveCamera, water: WaterLayer) {
    const u = water.material.uniforms;
    const camPos = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);
    if (camPos.y <= water.y + 0.01) { u.uHasReflect.value = 0; return; }
    const normal = new THREE.Vector3(0, 1, 0);
    const planePos = new THREE.Vector3(camPos.x, water.y, camPos.z);
    const rot = new THREE.Matrix4().extractRotation(camera.matrixWorld);
    const view = planePos.clone().sub(camPos).reflect(normal).negate().add(planePos);
    const look = new THREE.Vector3(0, 0, -1).applyMatrix4(rot).add(camPos);
    const target = planePos.clone().sub(look).reflect(normal).negate().add(planePos);
    const m = this.mirror;
    m.position.copy(view);
    m.up.set(0, 1, 0).applyMatrix4(rot).reflect(normal);
    m.lookAt(target);
    m.near = camera.near; m.far = camera.far;
    m.updateMatrixWorld();
    m.projectionMatrix.copy(camera.projectionMatrix);
    const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    u.uReflectMatrix.value.copy(bias).multiply(m.projectionMatrix).multiply(m.matrixWorldInverse);
    // Clip everything under the water out of the mirrored view.
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, planePos).applyMatrix4(m.matrixWorldInverse);
    const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const e = m.projectionMatrix.elements;
    const q = new THREE.Vector4((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - 0.003; e[14] = clip.w;
    m.projectionMatrixInverse.copy(m.projectionMatrix).invert();
    const hidden = this.hideInReflection.filter(o => o.visible);
    for (const o of hidden) o.visible = false;
    const r = this.renderer;
    r.setRenderTarget(this.reflectTarget);
    r.clear();
    r.render(scene, m);
    for (const o of hidden) o.visible = true;
    u.tReflect.value = this.reflectTarget.texture;
    u.uHasReflect.value = 1;
  }

  /** Draw the water over the opaque scene, looking through a copy of it. */
  private renderWater(camera: THREE.PerspectiveCamera, water: WaterLayer) {
    const r = this.renderer;
    const c = (this.copy.material as THREE.ShaderMaterial).uniforms;
    c.tScene.value = this.sceneTarget.texture;
    c.tDepth.value = this.sceneTarget.depthTexture;
    c.uNear.value = camera.near; c.uFar.value = camera.far;
    r.setRenderTarget(this.refractTarget);
    this.copy.render(r);
    const u = water.material.uniforms;
    u.tRefract.value = this.refractTarget.texture;
    u.uResolution.value.set(this.sceneTarget.width, this.sceneTarget.height);
    r.setRenderTarget(this.sceneTarget);
    const auto = r.autoClear;
    r.autoClear = false;
    r.render(water.scene, camera);
    r.autoClear = auto;
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt = 1 / 60) {
    const r = this.renderer;
    const set = (q: FullScreenQuad) => (q.material as THREE.ShaderMaterial).uniforms;
    this.frame++;
    const water = this.waterActive ? this.water : null;
    if (water) this.renderReflection(scene, camera, water);
    r.setRenderTarget(this.sceneTarget);
    r.clear();
    r.render(scene, camera);
    if (water) this.renderWater(camera, water);

    // --- volumetric light -------------------------------------------------
    for (const q of [this.volume, this.temporal]) {
      const u = set(q);
      u.tDepth.value = this.sceneTarget.depthTexture;
      u.uInvProj.value.copy(camera.projectionMatrixInverse);
      u.uCamWorld.value.copy(camera.matrixWorld);
      u.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
    }
    this.volumeUniforms.uFrame.value = this.frame % 1024;
    r.setRenderTarget(this.rawTarget);
    this.volume.render(r);
    const tu = set(this.temporal);
    const src = this.history[this.historyIndex], dst = this.history[1 - this.historyIndex];
    tu.tCurrent.value = this.rawTarget.texture;
    tu.tHistory.value = src.texture;
    tu.uPrevViewProj.value.copy(this.prevViewProj);
    tu.uBlend.value = this.resetHistory ? 1 : 0.12;
    r.setRenderTarget(dst);
    this.temporal.render(r);
    this.historyIndex = 1 - this.historyIndex;
    this.resetHistory = false;
    this.prevViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);

    // --- metering -----------------------------------------------------------
    const lu = set(this.luma);
    lu.tScene.value = this.sceneTarget.texture;
    lu.tVolume.value = dst.texture;
    lu.tPhoto.value = this.photo;
    lu.uPhoto.value = this.photo ? 1 : 0;
    lu.tAdapted.value = this.adapt[this.adaptIndex].texture;
    r.setRenderTarget(this.lumaTarget);
    this.luma.render(r);
    const au = set(this.adaptQuad);
    au.tLuma.value = this.lumaTarget.texture;
    au.tPrev.value = this.adapt[this.adaptIndex].texture;
    au.uRate.value = this.resetExposure > 0 ? 1 : 1 - Math.pow(0.5, dt / this.adaptHalfLife);
    this.resetExposure = Math.max(0, this.resetExposure - 1);
    this.adaptIndex = 1 - this.adaptIndex;
    r.setRenderTarget(this.adapt[this.adaptIndex]);
    this.adaptQuad.render(r);

    // --- composite, lens, bloom, tone ---------------------------------------
    const c = set(this.composite);
    c.tScene.value = this.sceneTarget.texture;
    c.tVolume.value = dst.texture;
    c.tPhoto.value = this.photo;
    c.uPhoto.value = this.photo ? 1 : 0;
    c.tAdapted.value = this.adapt[this.adaptIndex].texture;
    c.uVolume.value = this.volumeAmount;
    c.uKey.value = 0.12 * Math.pow(2, this.exposureComp);
    c.uManual.value = this.manualExposure;
    r.setRenderTarget(this.compositeTarget);
    this.composite.render(r);

    let color = this.compositeTarget;
    if (this.dofEnabled) {
      const d = set(this.dof);
      d.uAperture.value = this.cocPixels(camera);
      d.uFocus.value = this.focus;
      d.uNear.value = camera.near; d.uFar.value = camera.far;
      d.tColor.value = this.compositeTarget.texture;
      d.tDepth.value = this.sceneTarget.depthTexture;
      r.setRenderTarget(this.dofTarget);
      this.dof.render(r);
      color = this.dofTarget;
    }
    if (this.opts.bloom) this.bloom.render(r, color, color, 0, false);

    const f = set(this.final);
    f.tColor.value = color.texture;
    f.uTone.value = this.toneMapping === 'agx' ? 1 : 0;
    f.uVignette.value = this.vignette;
    f.uGrain.value = this.grain;
    f.uLook.value.copy(this.look);
    f.uTime.value = this.frame * 0.016;
    f.uAspect.value.set(camera.aspect, 1);
    f.uHalfFov.value = THREE.MathUtils.degToRad(camera.fov) / 2;
    r.setRenderTarget(null);
    this.final.render(r);
  }
}
