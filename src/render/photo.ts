import * as THREE from 'three';
import { PhysicalCamera, WebGLPathTracer } from 'three-gpu-pathtracer';
import type { Terrain } from '../scene/terrain';
import { SAND_ALBEDO, skyRadiance, strataAlbedo, type LightState } from '../light/model';

/**
 * Photo mode: the rock and sand are path traced (sun, sky and every bounce
 * between the walls, progressively refined), and the volumetric beams and
 * dust from the live renderer are laid over the result.
 */
export class PhotoMode {
  private readonly tracer: WebGLPathTracer;
  private readonly scene = new THREE.Scene();
  readonly camera = new PhysicalCamera(72, 1, 0.05, 900);
  private readonly sun = new THREE.DirectionalLight(0xffffff, 1);
  private env: THREE.DataTexture | null = null;
  private building: Promise<void> | null = null;
  ready = false;

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.tracer = new WebGLPathTracer(renderer);
    this.tracer.renderToCanvas = false;
    this.tracer.bounces = 12;
    this.tracer.minSamples = 1;
    this.tracer.renderDelay = 0;
    this.tracer.fadeDuration = 0;
    this.tracer.tiles.set(2, 2);
    this.tracer.multipleImportanceSampling = true;
    this.scene.add(this.sun);
  }

  get samples(): number { return this.tracer.samples; }
  get texture(): THREE.Texture { return (this.tracer as unknown as { _pathTracer: { target: THREE.WebGLRenderTarget } })._pathTracer.target.texture; }
  get compiling(): boolean { return (this.tracer as unknown as { isCompiling: boolean }).isCompiling; }

  /** Copy the surfaces as the live view shows them, coloured by the same bedding palette. */
  async build(terrain: Terrain, light: LightState, camera: THREE.PerspectiveCamera, focus: number, fNumber: number) {
    this.ready = false;
    for (const child of [...this.scene.children]) if (child !== this.sun) { this.scene.remove(child); (child as THREE.Mesh).geometry?.dispose(); }
    const rock = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
    for (const mesh of terrain.visibleMeshes()) {
      const src = mesh.geometry;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', src.getAttribute('position'));
      g.setAttribute('normal', src.getAttribute('normal'));
      g.setIndex(src.getIndex());
      const strata = src.getAttribute('aStrata') as THREE.BufferAttribute;
      const groove = src.getAttribute('aGroove') as THREE.BufferAttribute;
      const pos = src.getAttribute('position') as THREE.BufferAttribute;
      const n = pos.count;
      const colors = new Float32Array(n * 3);
      const isFloor = mesh.userData.surface === 2;
      for (let i = 0; i < n; i++) {
        const a = isFloor ? SAND_ALBEDO : strataAlbedo(strata.getX(i) + 1.2 * Math.sin(pos.getZ(i) * 0.05 + strata.getX(i) * 0.12));
        const k = isFloor ? 1 : 1 - 0.2 * groove.getX(i);
        colors[i * 3] = a[0] * k; colors[i * 3 + 1] = a[1] * k; colors[i * 3 + 2] = a[2] * k;
      }
      g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      this.scene.add(new THREE.Mesh(g, rock));
    }

    // Sun: irradiance in the same units the live renderer uses.
    const s = light.sun.direction;
    this.sun.position.set(s[0], s[1], s[2]).multiplyScalar(100);
    this.sun.target.position.set(0, 0, 0);
    this.sun.color.setRGB(light.sun.color[0], light.sun.color[1], light.sun.color[2]);
    this.sun.intensity = light.sunIrr[1] / Math.max(light.sun.color[1], 1e-3);

    // Sky: the bake's radiance model as an equirectangular map.
    const w = 256, h = 128;
    const data = new Float32Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      // three.js equirect layout: u = atan(z, x) / 2pi + 0.5, v = asin(y) / pi + 0.5.
      const phi = ((x + 0.5) / w - 0.5) * Math.PI * 2, lat = ((y + 0.5) / h - 0.5) * Math.PI;
      const d: [number, number, number] = [Math.cos(lat) * Math.cos(phi), Math.sin(lat), Math.cos(lat) * Math.sin(phi)];
      const L = skyRadiance(d, light);
      data.set([L[0], L[1], L[2], 1], (y * w + x) * 4);
    }
    this.env?.dispose();
    this.env = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
    this.env.mapping = THREE.EquirectangularReflectionMapping;
    this.env.needsUpdate = true;
    this.scene.environment = this.env;
    this.scene.background = this.env;

    this.camera.position.copy(camera.position);
    this.camera.quaternion.copy(camera.quaternion);
    this.camera.fov = camera.fov;
    this.camera.aspect = camera.aspect;
    this.camera.near = camera.near; this.camera.far = camera.far;
    this.camera.focusDistance = focus;
    this.camera.fStop = fNumber;
    this.camera.apertureBlades = 6;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();

    this.building = this.tracer.setSceneAsync(this.scene, this.camera).then(() => { this.ready = true; });
    await this.building;
  }

  /** Trace one more sample pass (a tile at a time). */
  step() {
    if (!this.ready) return;
    const target = this.renderer.getRenderTarget();
    this.tracer.renderSample();
    this.renderer.setRenderTarget(target);
  }

  dispose() { this.ready = false; this.tracer.reset(); }
}
