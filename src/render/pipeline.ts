// Compact 4-stage HDR rendering pipeline:
// 1) 2048x2048 Directional Sun Depth Map (baked on demand when sun moves)
// 2) Planar water reflection pass (mirrored camera across y = waterY)
// 3) Opaque refraction + linear view-depth pass (for underwater pebbles & Beer-Lambert depth)
// 4) Main HDR pass + subtle selective bloom + AgX / ACES tone mapping + subtle grain & vignette
import * as THREE from 'three';
import type { CanyonUniforms } from '../scene/materials';
import type { WaterSystem } from '../scene/water';

export type ToneMode = 'agx' | 'aces';

export interface PipelineOptions {
  shadowSize: number;
  bloom: boolean;
  reflections: boolean;
}

export class RenderPipeline {
  readonly renderer: THREE.WebGLRenderer;
  private shadowRT: THREE.WebGLRenderTarget;
  private shadowCam: THREE.OrthographicCamera;
  private shadowMat: THREE.MeshDepthMaterial;
  private reflectRT: THREE.WebGLRenderTarget;
  private refractRT: THREE.WebGLRenderTarget;
  private hdrRT: THREE.WebGLRenderTarget;
  private bloomA: THREE.WebGLRenderTarget;
  private bloomB: THREE.WebGLRenderTarget;

  private postScene = new THREE.Scene();
  private postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private postQuad: THREE.Mesh;
  private extractMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private compositeMat: THREE.ShaderMaterial;

  private reflectCam = new THREE.PerspectiveCamera();
  private reflectMatrix = new THREE.Matrix4();
  private biasMatrix = new THREE.Matrix4().set(
    0.5, 0, 0, 0.5,
    0, 0.5, 0, 0.5,
    0, 0, 0.5, 0.5,
    0, 0, 0, 1
  );

  private shadowDirty = true;
  private width = 1;
  private height = 1;
  private options: PipelineOptions;

  constructor(renderer: THREE.WebGLRenderer, options: PipelineOptions) {
    this.renderer = renderer;
    this.options = { ...options };

    // 1) Sun shadow depth target (tightly frames the compact 30m x 15m diorama = ~1.5 cm/texel!)
    const s = options.shadowSize;
    const depthTex = new THREE.DepthTexture(s, s);
    depthTex.type = THREE.UnsignedIntType;
    depthTex.minFilter = THREE.NearestFilter;
    depthTex.magFilter = THREE.NearestFilter;
    this.shadowRT = new THREE.WebGLRenderTarget(s, s, {
      depthTexture: depthTex,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
    });
    this.shadowCam = new THREE.OrthographicCamera(-17, 17, 17, -17, 0.5, 48);
    this.shadowMat = new THREE.MeshDepthMaterial();
    this.shadowMat.side = THREE.DoubleSide;

    // 2-4) Color / HDR / Bloom targets (4x hardware MSAA on main HDR target for crisp foliage & rock edges)
    const halfFloat = THREE.HalfFloatType;
    this.reflectRT = new THREE.WebGLRenderTarget(512, 512, { type: halfFloat });
    this.refractRT = new THREE.WebGLRenderTarget(512, 512, { type: halfFloat });
    this.hdrRT = new THREE.WebGLRenderTarget(512, 512, { type: halfFloat, samples: 4 });
    this.bloomA = new THREE.WebGLRenderTarget(256, 256, { type: halfFloat });
    this.bloomB = new THREE.WebGLRenderTarget(256, 256, { type: halfFloat });

    const quadVert = /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `;

    this.extractMat = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      uniforms: { tInput: { value: null }, uThreshold: { value: 1.15 } },
      fragmentShader: /* glsl */ `
        uniform sampler2D tInput;
        uniform float uThreshold;
        varying vec2 vUv;
        void main() {
          vec3 c = texture(tInput, vUv).rgb;
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          float soft = smoothstep(uThreshold * 0.75, uThreshold * 1.45, lum);
          gl_FragColor = vec4(c * soft * 0.75, 1.0);
        }
      `,
    });

    this.blurMat = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      uniforms: { tInput: { value: null }, uStep: { value: new THREE.Vector2() } },
      fragmentShader: /* glsl */ `
        uniform sampler2D tInput;
        uniform vec2 uStep;
        varying vec2 vUv;
        void main() {
          vec3 sum = texture(tInput, vUv).rgb * 0.227027;
          sum += (texture(tInput, vUv + uStep * 1.3846).rgb + texture(tInput, vUv - uStep * 1.3846).rgb) * 0.316216;
          sum += (texture(tInput, vUv + uStep * 3.2307).rgb + texture(tInput, vUv - uStep * 3.2307).rgb) * 0.070270;
          gl_FragColor = vec4(sum, 1.0);
        }
      `,
    });

    this.compositeMat = new THREE.ShaderMaterial({
      vertexShader: quadVert,
      uniforms: {
        tHdr: { value: null },
        tBloom: { value: null },
        uBloomStrength: { value: 0.2 },
        uExposure: { value: 0.88 },
        uToneMode: { value: 0 }, // 0 = AgX, 1 = ACES
        uTime: { value: 0 },
        uTexel: { value: new THREE.Vector2(1 / 1280, 1 / 800) },
      },
      fragmentShader: /* glsl */ `
        uniform sampler2D tHdr;
        uniform sampler2D tBloom;
        uniform float uBloomStrength;
        uniform float uExposure;
        uniform float uToneMode;
        uniform float uTime;
        uniform vec2 uTexel;
        varying vec2 vUv;

        // Clean AgX tone curve (Troy Sobotka / Blender AgX approximation)
        vec3 agxDefaultContrastApprox(vec3 x) {
          vec3 x2 = x * x;
          vec3 x4 = x2 * x2;
          return + 15.5 * x4 * x2
                 - 40.14 * x4 * x
                 + 31.96 * x4
                 - 6.868 * x2 * x
                 + 0.4298 * x2
                 + 0.1191 * x
                 - 0.00232;
        }
        vec3 toneAgX(vec3 val) {
          const mat3 agxMat = mat3(
            0.842479062253094, 0.0423282422610123, 0.0423756549057051,
            0.0784335999999992, 0.878468636469772, 0.0784336,
            0.0792237451477643, 0.0791661274605434, 0.879142973793104
          );
          const mat3 agxInv = mat3(
            1.19687900512017, -0.0528968517574562, -0.0529716355144438,
            -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
            -0.0990297440797205, -0.0989611768448433, 1.15107367264116
          );
          val = agxMat * max(val, vec3(0.0));
          val = clamp(log2(max(val, vec3(1e-6))), -12.47393, 4.026069);
          val = (val + 12.47393) / (4.026069 + 12.47393);
          val = agxDefaultContrastApprox(val);
          val = agxInv * val;
          // Subtle punchy filmic look (preserve rich Navajo oranges & turquoise saturation)
          float luma = dot(val, vec3(0.2126, 0.7152, 0.0722));
          val = mix(vec3(luma), val, 1.14);
          return clamp(val, 0.0, 1.0);
        }

        vec3 toneACES(vec3 x) {
          return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
        }

        vec3 tonemap(vec3 hdr) {
          vec3 x = hdr * uExposure;
          return uToneMode < 0.5 ? toneAgX(x) : toneACES(x);
        }

        void main() {
          vec3 bloom = texture(tBloom, vUv).rgb * uBloomStrength;
          vec3 c = tonemap(texture(tHdr, vUv).rgb + bloom);

          // Subtle contrast-adaptive sharpening (CAS) for crisp rock & botanical clarity without ringing
          vec3 n = tonemap(texture(tHdr, vUv + vec2(0.0, uTexel.y)).rgb + bloom);
          vec3 s = tonemap(texture(tHdr, vUv - vec2(0.0, uTexel.y)).rgb + bloom);
          vec3 e = tonemap(texture(tHdr, vUv + vec2(uTexel.x, 0.0)).rgb + bloom);
          vec3 w = tonemap(texture(tHdr, vUv - vec2(uTexel.x, 0.0)).rgb + bloom);
          vec3 mn = min(c, min(min(n, s), min(e, w)));
          vec3 mx = max(c, max(max(n, s), max(e, w)));
          vec3 amp = clamp(min(mn, 1.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0);
          vec3 sharpW = sqrt(amp) * -0.14;
          vec3 mapped = clamp((c + (n + s + e + w) * sharpW) / (1.0 + 4.0 * sharpW), 0.0, 1.0);

          // Gentle photographic lens vignette
          vec2 d = vUv - 0.5;
          float vig = 1.0 - dot(d, d) * 0.36;
          mapped *= clamp(vig, 0.76, 1.0);

          // sRGB encoding + sub-LSB blue-like triangular dither strictly post-gamma (zero visible grain!)
          mapped = pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / 2.2));
          float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
          mapped = clamp(mapped + dither / 255.0, 0.0, 1.0);
          gl_FragColor = vec4(mapped, 1.0);
        }
      `,
    });

    this.postQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.compositeMat);
    this.postScene.add(this.postQuad);
  }

  invalidateShadows(): void {
    this.shadowDirty = true;
  }

  setOptions(opts: Partial<PipelineOptions>): void {
    Object.assign(this.options, opts);
    this.compositeMat.uniforms.uBloomStrength.value = this.options.bloom ? 0.24 : 0.0;
  }

  setToneMode(mode: ToneMode): void {
    this.compositeMat.uniforms.uToneMode.value = mode === 'agx' ? 0 : 1;
  }

  resize(width: number, height: number, dpr: number): void {
    this.width = Math.max(1, Math.floor(width * dpr));
    this.height = Math.max(1, Math.floor(height * dpr));
    this.hdrRT.setSize(this.width, this.height);
    this.refractRT.setSize(this.width, this.height);
    this.compositeMat.uniforms.uTexel.value.set(1 / this.width, 1 / this.height);
    const rw = Math.max(256, Math.floor(this.width * 0.5));
    const rh = Math.max(256, Math.floor(this.height * 0.5));
    this.reflectRT.setSize(rw, rh);
    const bw = Math.max(128, Math.floor(this.width * 0.25));
    const bh = Math.max(128, Math.floor(this.height * 0.25));
    this.bloomA.setSize(bw, bh);
    this.bloomB.setSize(bw, bh);
  }

  updateShadows(
    scene: THREE.Scene,
    shared: CanyonUniforms,
    centerZ: number,
    centerX: number,
    excludeFromShadow: readonly THREE.Object3D[] = []
  ): void {
    if (!this.shadowDirty) return;
    this.shadowDirty = false;
    const sunDir = shared.uSunDir.value;
    this.shadowCam.position.set(centerX + sunDir.x * 25, 7.5 + sunDir.y * 25, centerZ + sunDir.z * 25);
    this.shadowCam.lookAt(centerX, 4.5, centerZ);
    this.shadowCam.updateMatrixWorld();
    this.shadowCam.updateProjectionMatrix();

    // Hide transparent/volumetric objects (sky dome, water surface, light-beam cylinders & dust)
    // so only solid rock, sand, boulders and foliage cast physical sun shadows.
    const prevVis = excludeFromShadow.map(o => o.visible);
    for (let i = 0; i < excludeFromShadow.length; i++) excludeFromShadow[i].visible = false;

    const prevOverride = scene.overrideMaterial;
    scene.overrideMaterial = this.shadowMat;
    this.renderer.setRenderTarget(this.shadowRT);
    this.renderer.clear();
    this.renderer.render(scene, this.shadowCam);
    this.renderer.setRenderTarget(null);
    scene.overrideMaterial = prevOverride;

    for (let i = 0; i < excludeFromShadow.length; i++) excludeFromShadow[i].visible = prevVis[i];

    shared.uSunDepth.value = this.shadowRT.depthTexture;
    shared.uSunMatrix.value.multiplyMatrices(this.shadowCam.projectionMatrix, this.shadowCam.matrixWorldInverse);
    shared.uSunTexel.value.set(1 / this.shadowRT.width, 1 / this.shadowRT.height);
  }

  render(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    shared: CanyonUniforms,
    water: WaterSystem,
    waterY: number,
    overlays: THREE.Object3D[]
  ): void {
    // Hide water & volumetric overlays during opaque refraction & reflection passes
    water.mesh.visible = false;
    for (const o of overlays) o.visible = false;

    // Pass A: Planar reflection (mirror camera across y = waterY)
    let hasReflect = false;
    if (this.options.reflections && camera.position.y > waterY + 0.03) {
      hasReflect = true;
      this.reflectCam.copy(camera);
      this.reflectCam.position.y = 2 * waterY - camera.position.y;
      const target = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).add(camera.position);
      target.y = 2 * waterY - target.y;
      this.reflectCam.up.set(0, -1, 0);
      this.reflectCam.lookAt(target);
      this.reflectCam.up.set(0, 1, 0);
      this.reflectCam.updateMatrixWorld();
      this.reflectCam.updateProjectionMatrix();

      this.reflectMatrix.copy(this.biasMatrix)
        .multiply(this.reflectCam.projectionMatrix)
        .multiply(this.reflectCam.matrixWorldInverse);

      shared.uClipY.value = waterY - 0.01;
      shared.uDepthPass.value = 0;
      this.renderer.setRenderTarget(this.reflectRT);
      this.renderer.setClearColor(0x000000, 1);
      this.renderer.clear();
      this.renderer.render(scene, this.reflectCam);
      shared.uClipY.value = -100;
    }

    // Pass B: Opaque refraction + linear view-Z in alpha (clear alpha = 100 so sky has large depth)
    shared.uDepthPass.value = 1;
    this.renderer.setRenderTarget(this.refractRT);
    this.renderer.setClearColor(0x000000, 100);
    this.renderer.clear();
    this.renderer.render(scene, camera);
    shared.uDepthPass.value = 0;
    this.renderer.setClearColor(0x000000, 1);

    // Pass C: Main HDR scene pass (with crystal turquoise water + golden volumetric sunbeam + dust!)
    water.mesh.visible = true;
    water.setTargets(this.refractRT.texture, this.reflectRT.texture, this.reflectMatrix, hasReflect, this.width, this.height);
    for (const o of overlays) o.visible = true;

    this.renderer.setRenderTarget(this.hdrRT);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    // Pass D: Subtle selective bloom (extract -> horizontal blur -> vertical blur)
    if (this.options.bloom) {
      this.postQuad.material = this.extractMat;
      this.extractMat.uniforms.tInput.value = this.hdrRT.texture;
      this.renderer.setRenderTarget(this.bloomA);
      this.renderer.render(this.postScene, this.postCam);

      this.postQuad.material = this.blurMat;
      this.blurMat.uniforms.tInput.value = this.bloomA.texture;
      this.blurMat.uniforms.uStep.value.set(1.5 / this.bloomA.width, 0);
      this.renderer.setRenderTarget(this.bloomB);
      this.renderer.render(this.postScene, this.postCam);

      this.blurMat.uniforms.tInput.value = this.bloomB.texture;
      this.blurMat.uniforms.uStep.value.set(0, 1.5 / this.bloomB.height);
      this.renderer.setRenderTarget(this.bloomA);
      this.renderer.render(this.postScene, this.postCam);
    }

    // Pass E: Final AgX / ACES composite to screen
    this.compositeMat.uniforms.tHdr.value = this.hdrRT.texture;
    this.compositeMat.uniforms.tBloom.value = this.bloomA.texture;
    this.compositeMat.uniforms.uTime.value = shared.uTime.value;
    this.postQuad.material = this.compositeMat;
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCam);
  }

  dispose(): void {
    this.shadowRT.dispose();
    this.shadowMat.dispose();
    this.reflectRT.dispose();
    this.refractRT.dispose();
    this.hdrRT.dispose();
    this.bloomA.dispose();
    this.bloomB.dispose();
    this.extractMat.dispose();
    this.blurMat.dispose();
    this.compositeMat.dispose();
    this.postQuad.geometry.dispose();
  }
}
