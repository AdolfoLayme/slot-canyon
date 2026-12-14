import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { NOISE_GLSL, SUN_SHADOW_GLSL } from '../scene/glsl';
import type { SharedUniforms } from '../scene/materials';

export const SUN_LAYER = 1;

const VOLUME_FRAG = /* glsl */ `
  uniform sampler2D tDepth;
  uniform mat4 uInvProj;
  uniform mat4 uCamWorld;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uHaze;
  uniform vec3 uCamPos;
  uniform float uDensity;
  uniform float uTime;
  uniform float uWind;
  uniform float uRimY;
  uniform float uMaxDist;
  uniform int uSteps;
  uniform float uFrame;
  varying vec2 vUv;
  ${NOISE_GLSL}
  ${SUN_SHADOW_GLSL}
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  float dust(vec3 p) {
    // Slow billows of suspended dust drifting down-canyon with the wind.
    vec3 q = p * vec3(0.32, 0.45, 0.2) + vec3(0.0, uTime * 0.03, -uTime * (0.05 + uWind * 0.55));
    float n = vnoise(q) * 0.65 + vnoise(q * 2.7 + 7.0) * 0.35;
    float d = 0.05 + 1.6 * smoothstep(0.45, 0.9, n);
    // Curtains of falling sand: thin, vertically stretched wisps that slide downwards.
    vec3 c = vec3(p.x * 2.6, p.y * 0.35 + uTime * 0.55, p.z * 2.6 - uTime * uWind * 0.8);
    float wisp = vnoise(c) * 0.6 + vnoise(c * vec3(2.1, 1.3, 2.1) + 3.7) * 0.4;
    d += 1.3 * smoothstep(0.55, 0.95, wisp) * (0.4 + uWind);
    d *= 0.55 + 0.45 * exp(-max(p.y, 0.0) / 7.0);
    // Dust hangs in the still air of the slot, thinning towards the rim.
    return d * (1.0 - smoothstep(uRimY - 9.0, uRimY - 1.0, p.y));
  }
  void main() {
    float depth = texture2D(tDepth, vUv).r;
    vec4 view = uInvProj * vec4(vUv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
    view /= view.w;
    vec3 world = (uCamWorld * view).xyz;
    vec3 ro = uCamPos;
    vec3 rd = world - ro;
    float dist = min(length(rd), uMaxDist);
    rd = normalize(rd);
    // Light travels along -uSunDir; forward scattering towards the sun.
    float mu = dot(rd, uSunDir);
    float g1 = 0.6, g2 = 0.05;
    float hg = 0.55 * (1.0 - g1*g1) / pow(1.0 + g1*g1 - 2.0*g1*mu, 1.5) + 0.45 * (1.0 - g2*g2) / pow(1.0 + g2*g2 - 2.0*g2*mu, 1.5);
    hg /= 12.566;
    float stepLen = dist / float(uSteps);
    float jitter = ign(gl_FragCoord.xy + uFrame * 5.588);
    vec3 inscatter = vec3(0.0);
    float trans = 1.0;
    for (int i = 0; i < 96; i++) {
      if (i >= uSteps) break;
      float t = (float(i) + jitter) * stepLen;
      vec3 p = ro + rd * t;
      // Fade grains right at the lens: at half resolution they smear into fog.
      float dens = uDensity * dust(p) * smoothstep(0.4, 3.0, t);
      float vis = sunVisibility(p);
      // Red sandstone dust scatters warm.
      vec3 s = (uSunColor * vis * hg * vec3(1.0, 0.8, 0.6) + uHaze) * dens;
      float att = exp(-dens * stepLen * 0.08);
      inscatter += trans * s * stepLen;
      trans *= att;
    }
    gl_FragColor = vec4(inscatter, trans);
  }
`;

const BLUR_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec4 s = texture2D(tInput, vUv) * 0.25;
    s += texture2D(tInput, vUv + vec2(uTexel.x, 0.0)) * 0.125;
    s += texture2D(tInput, vUv - vec2(uTexel.x, 0.0)) * 0.125;
    s += texture2D(tInput, vUv + vec2(0.0, uTexel.y)) * 0.125;
    s += texture2D(tInput, vUv - vec2(0.0, uTexel.y)) * 0.125;
    s += texture2D(tInput, vUv + uTexel) * 0.0625;
    s += texture2D(tInput, vUv - uTexel) * 0.0625;
    s += texture2D(tInput, vUv + vec2(uTexel.x, -uTexel.y)) * 0.0625;
    s += texture2D(tInput, vUv + vec2(-uTexel.x, uTexel.y)) * 0.0625;
    gl_FragColor = s;
  }
`;

const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tScene;
  uniform sampler2D tVolume;
  uniform float uExposure;
  uniform float uVolume;
  varying vec2 vUv;
  void main() {
    vec4 scene = texture2D(tScene, vUv);
    vec4 vol = texture2D(tVolume, vUv);
    vec3 c = scene.rgb * mix(1.0, vol.a, uVolume) + vol.rgb * uVolume;
    // Clamp so the blown-out sky crack cannot flood the bloom.
    gl_FragColor = vec4(min(c * uExposure, vec3(6.0)), 1.0);
  }
`;

const QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export interface PipelineOptions {
  volumeScale: number;
  volumeSteps: number;
  bloom: boolean;
  shadow: [number, number];
  samples: number;
}

export class CanyonPipeline {
  readonly renderer: THREE.WebGLRenderer;
  readonly sunCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  private sunTarget!: THREE.WebGLRenderTarget;
  private sceneTarget!: THREE.WebGLRenderTarget;
  private volumeTarget!: THREE.WebGLRenderTarget;
  private blurTarget!: THREE.WebGLRenderTarget;
  private compositeTarget!: THREE.WebGLRenderTarget;
  private readonly depthOverride = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });
  private readonly volume: FullScreenQuad;
  private readonly blur: FullScreenQuad;
  private readonly composite: FullScreenQuad;
  private readonly bloom: UnrealBloomPass;
  private readonly output = new OutputPass();
  private opts: PipelineOptions;
  private width = 1;
  private height = 1;
  private frame = 0;
  exposure = 1;
  volumeAmount = 1;

  constructor(renderer: THREE.WebGLRenderer, private readonly shared: SharedUniforms, opts: PipelineOptions) {
    this.renderer = renderer;
    this.opts = opts;
    this.sunCamera.layers.set(SUN_LAYER);
    const volumeMaterial = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: VOLUME_FRAG,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        ...shared,
        tDepth: { value: null },
        uInvProj: { value: new THREE.Matrix4() },
        uCamWorld: { value: new THREE.Matrix4() },
        uHaze: { value: new THREE.Color() },
        uCamPos: { value: new THREE.Vector3() },
        uDensity: { value: 0.06 },
        uMaxDist: { value: 70 },
        uSteps: { value: opts.volumeSteps },
        uFrame: { value: 0 },
      },
    });
    this.volume = new FullScreenQuad(volumeMaterial);
    this.blur = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: BLUR_FRAG, uniforms: { tInput: { value: null }, uTexel: { value: new THREE.Vector2() } } }));
    this.composite = new FullScreenQuad(new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: COMPOSITE_FRAG, uniforms: { tScene: { value: null }, tVolume: { value: null }, uExposure: { value: 1 }, uVolume: { value: 1 } } }));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.14, 0.4, 1.8);
    this.createTargets();
    this.setShadowSize(opts.shadow);
  }

  get volumeUniforms() { return (this.volume.material as THREE.ShaderMaterial).uniforms; }

  private createTargets() {
    this.sceneTarget?.dispose(); this.volumeTarget?.dispose(); this.blurTarget?.dispose(); this.compositeTarget?.dispose();
    const depthTexture = new THREE.DepthTexture(1, 1, THREE.FloatType);
    this.sceneTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture, samples: this.opts.samples });
    this.volumeTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.blurTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.compositeTarget = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.setSize(this.width, this.height);
  }

  setOptions(opts: PipelineOptions) {
    const rebuild = opts.samples !== this.opts.samples;
    const shadow = opts.shadow[0] !== this.opts.shadow[0] || opts.shadow[1] !== this.opts.shadow[1];
    this.opts = opts;
    this.volumeUniforms.uSteps.value = opts.volumeSteps;
    if (rebuild) this.createTargets(); else this.setSize(this.width, this.height);
    if (shadow) this.setShadowSize(opts.shadow);
  }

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
    const vw = Math.max(1, Math.round(w * this.opts.volumeScale)), vh = Math.max(1, Math.round(h * this.opts.volumeScale));
    this.volumeTarget.setSize(vw, vh);
    this.blurTarget.setSize(vw, vh);
    (this.blur.material as THREE.ShaderMaterial).uniforms.uTexel.value.set(1 / vw, 1 / vh);
    this.bloom.setSize(w, h);
  }

  /** Fit the sun's orthographic camera around the slot and render its depth. */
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
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    const r = this.renderer;
    this.frame++;
    r.setRenderTarget(this.sceneTarget);
    r.clear();
    r.render(scene, camera);

    const u = this.volumeUniforms;
    u.tDepth.value = this.sceneTarget.depthTexture;
    u.uInvProj.value.copy(camera.projectionMatrixInverse);
    u.uCamWorld.value.copy(camera.matrixWorld);
    u.uCamPos.value.setFromMatrixPosition(camera.matrixWorld);
    u.uFrame.value = this.frame % 64;
    if (this.volumeAmount > 0) {
      r.setRenderTarget(this.volumeTarget);
      this.volume.render(r);
      const bu = (this.blur.material as THREE.ShaderMaterial).uniforms;
      bu.tInput.value = this.volumeTarget.texture;
      r.setRenderTarget(this.blurTarget);
      this.blur.render(r);
      // Second pass at a wider footprint hides the per-pixel ray jitter.
      bu.tInput.value = this.blurTarget.texture;
      r.setRenderTarget(this.volumeTarget);
      this.blur.render(r);
    }

    const c = (this.composite.material as THREE.ShaderMaterial).uniforms;
    c.tScene.value = this.sceneTarget.texture;
    c.tVolume.value = this.volumeTarget.texture;
    c.uExposure.value = this.exposure;
    c.uVolume.value = this.volumeAmount;
    r.setRenderTarget(this.compositeTarget);
    this.composite.render(r);

    if (this.opts.bloom) this.bloom.render(r, this.compositeTarget, this.compositeTarget, 0, false);
    this.output.renderToScreen = true;
    this.output.render(r, null as unknown as THREE.WebGLRenderTarget, this.compositeTarget, 0, false);
  }
}
