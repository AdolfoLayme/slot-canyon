import * as THREE from 'three';
import './style.css';
import { Canyon } from './canyon/generator';
import { CameraRig, type CameraMode } from './camera';
import { CanyonAudio } from './audio';
import { QUALITY, defaultQuality, pixelRatioFor, type Quality } from './quality';
import { formatHour, hourFromSlider, phaseName, type SunState } from './sun';
import { lightAt } from './light/model';
import { bakeBlend, loadBake } from './light/bake';
import { createSharedUniforms, createFloorMaterial, createSkyMaterial, createWallMaterial } from './scene/materials';
import { loadSet } from './scene/textures';
import { Terrain } from './scene/terrain';
import { LakeScene } from './scene/lake';
import { createDust } from './scene/dust';
import { chooseSources, createSandStreams } from './scene/sandStreams';
import { CanyonPipeline } from './render/pipeline';
import { PhotoMode } from './render/photo';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const host = $<HTMLDivElement>('scene');
const loading = $<HTMLDivElement>('loading');

function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!c.getContext('webgl2');
  } catch { return false; }
}

function showFallback() {
  $<HTMLDivElement>('fallback').hidden = false;
  loading.classList.add('done');
}

if (!webglAvailable()) showFallback();
else requestAnimationFrame(() => setTimeout(() => { boot().catch(err => { console.error(err); showFallback(); }); }, 30));

async function boot() {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: new URLSearchParams(location.search).has('capture') });
  } catch { showFallback(); return; }
  const params = new URLSearchParams(location.search);
  const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  let quality: Quality = (params.get('quality') as Quality) in QUALITY ? (params.get('quality') as Quality) : defaultQuality(window.innerWidth, window.devicePixelRatio, coarse);

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Tone mapping, exposure and display encoding happen in the pipeline's last pass.
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setPixelRatio(pixelRatioFor(quality, window.devicePixelRatio));
  host.appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); showFallback(); });

  const canyon = new Canyon({ seed: Number(params.get('seed')) || undefined });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(64, 1, 0.05, 900);
  const shared = createSharedUniforms(canyon.height, canyon.length);
  const manager = new THREE.LoadingManager();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const wallA = loadSet('wallA', aniso, manager), wallB = loadSet('wallB', aniso, manager), sandSet = loadSet('sand', aniso, manager);
  const bake = await loadBake(canyon.seed, canyon.length, canyon.height).catch(() => null);
  shared.uHasBake.value = bake ? 1 : 0;
  shared.uBakeCount.value = bake?.hours.length ?? 1;
  const wallMaterial = createWallMaterial(wallA, wallB, bake?.walls[0] ?? null, shared);
  const wallMaterialR = createWallMaterial(wallA, wallB, bake?.walls[1] ?? null, shared);
  const floorMaterial = createFloorMaterial(sandSet, bake?.floor ?? null, shared);

  const sky = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), createSkyMaterial(shared));
  sky.frustumCulled = false;
  sky.renderOrder = -1;
  scene.add(sky);

  // --- geometry --------------------------------------------------------
  const terrain = new Terrain(canyon, [wallMaterial, wallMaterialR], floorMaterial);
  scene.add(terrain.group);
  terrain.setDetail(QUALITY[quality].terrain);
  const box = new THREE.Box3();
  for (let z = 0; z <= canyon.length; z += 2) {
    for (const y of [-1, canyon.height + 2.2]) {
      const b = canyon.bounds(z, Math.min(y, canyon.height));
      box.expandByPoint(new THREE.Vector3(b.left - 1.4, y, z));
      box.expandByPoint(new THREE.Vector3(b.right + 1.4, y, z));
    }
  }

  // Where the slot opens out: beach, sandstone cove and a clear lake.
  const lakeScene = new LakeScene(canyon, wallA, sandSet, shared);
  scene.add(lakeScene.basin);
  shared.uLakeY.value = lakeScene.lake.waterY;

  const dust = createDust(canyon, shared, QUALITY.high.dust);
  scene.add(dust.points);
  dust.setCount(QUALITY[quality].dust);
  const sand = createSandStreams(canyon, shared, QUALITY.high.sand);
  scene.add(sand.points);
  sand.setCount(QUALITY[quality].sand);
  const particles = [dust, sand];

  const pipeline = new CanyonPipeline(renderer, shared, { ...QUALITY[quality], samples: 4 });
  pipeline.water = { scene: lakeScene.waterScene, material: lakeScene.waterMaterial, y: lakeScene.lake.waterY };
  pipeline.hideInReflection = [dust.points, sand.points];

  // --- light -------------------------------------------------------------
  const timeInput = $<HTMLInputElement>('time'), windInput = $<HTMLInputElement>('wind'), pathInput = $<HTMLInputElement>('path');
  let sun: SunState = lightAt(12).sun;
  let spots: { z: number; x: number; start: number; end: number }[] = [];
  const sunDir = new THREE.Vector3();
  let sunDirty = true;
  let beamDust = 1;

  function updateLight() {
    const hour = hourFromSlider(Number(timeInput.value) / 1000);
    const L = lightAt(hour);
    sun = L.sun;
    sunDir.set(...sun.direction);
    const sunColor = new THREE.Color(...sun.color);
    const el = sun.elevation;
    shared.uSunDir.value.copy(sunDir);
    shared.uSunColor.value.setRGB(...L.sunIrr);
    shared.uSkyZenith.value.setRGB(...L.skyZenith);
    shared.uSkyHorizon.value.setRGB(...L.skyHorizon);
    shared.uSunTint.value.copy(sunColor);
    shared.uSunStrength.value = sun.intensity;
    const blend = bakeBlend(hour);
    shared.uBakeBlend.value.set(blend.k0, blend.k1, blend.t);
    shared.uAmbient.value.setRGB(0.5, 0.2, 0.1).multiplyScalar(0.06 * L.sunIrr[1] + 0.02);
    // Low sun skims the upper walls; only a high sun drives long shafts through the dust.
    beamDust = 0.35 + 0.65 * THREE.MathUtils.smoothstep(el, 0.17, 0.85);
    // Dust in the shade glows faintly with the slot's own bounce light and the sky.
    const amb = pipeline.volumeUniforms.uAmbientIn.value;
    amb.setRGB(L.sunIrr[0] * 0.6 + L.skyZenith[0] * 2, L.sunIrr[1] * 0.3 + L.skyZenith[1] * 2, L.sunIrr[2] * 0.15 + L.skyZenith[2] * 2).multiplyScalar(0.0012);
    for (const p of particles) p.material.uniforms.uAmbient.value.copy(amb).multiplyScalar(0.5);
    updateWind();

    lakeScene.setSun(sun.direction);
    spots = canyon.beamSpots(sun.direction, 0.5);
    placeStreams();
    $('time-out').textContent = `${formatHour(hour)} · ${phaseName(hour)}`;
    $('clock').textContent = formatHour(hour);
    nextBeam.disabled = prevBeam.disabled = spots.length === 0;
    sunDirty = true;
  }

  // Sand pours through the widest beams, then from ledges near the camera;
  // the wind decides how many streams are falling.
  let streamZ = -1e9;
  function placeStreams() {
    const v = Number(windInput.value) / 100;
    const ranked = [...spots].sort((a, b) => (b.end - b.start) - (a.end - a.start)).slice(0, 2);
    streamZ = camera.position.z;
    sand.setSources(chooseSources(canyon, ranked.map(s => ({ z: (s.start + s.end) / 2, x: s.x })), streamZ, Math.round(2 + v * 10)));
  }

  function updateWind() {
    const v = Number(windInput.value) / 100;
    if (spots) placeStreams();
    shared.uWind.value = v;
    pipeline.volumeUniforms.uDensity.value = (0.0004 + v * 0.0016) * beamDust;
    dust.material.uniforms.uBright.value = 0.7 + v * 0.6;
    audio.setWind(v);
    $('wind-out').textContent = v < 0.08 ? 'Still' : v < 0.4 ? 'Breeze' : v < 0.75 ? 'Gusty' : 'Strong';
  }

  // --- camera + input -----------------------------------------------------
  const lake = lakeScene.lake;
  const rig = new CameraRig(camera, canyon, reduceQuery.matches, lake.walk(canyon.walkEnd + 1), (x, z) => lake.heightAt(x, z));
  rig.attach(renderer.domElement);
  rig.onMove = s => { pathInput.value = String(Math.round((s / rig.length) * 1000)); };
  const initialZ = Number(params.get('z'));
  rig.goTo(initialZ ? rig.sForZ(initialZ) : 6, true);
  if (params.get('tour') === '0') rig.tour = false;

  const audio = new CanyonAudio();
  const soundButton = $<HTMLButtonElement>('sound');
  soundButton.addEventListener('click', async () => {
    const on = await audio.toggle();
    soundButton.setAttribute('aria-pressed', String(on));
    soundButton.querySelector('span')!.textContent = on ? 'Sound on' : 'Sound off';
  });

  const tourButton = $<HTMLButtonElement>('tour');
  function syncTour() {
    tourButton.setAttribute('aria-pressed', String(rig.tour && !rig.reducedMotion));
    tourButton.disabled = rig.reducedMotion;
    tourButton.title = rig.reducedMotion ? 'Off while your system asks for reduced motion' : 'Slowly walk the canyon when idle';
  }
  tourButton.addEventListener('click', () => { rig.tour = !rig.tour; rig.wake(); syncTour(); });
  reduceQuery.addEventListener('change', () => {
    rig.reducedMotion = reduceQuery.matches;
    if (reduceQuery.matches) rig.tour = false;
    for (const p of particles) p.material.uniforms.uMotion.value = reduceQuery.matches ? 0.3 : 1;
    syncTour();
  });
  if (reduceQuery.matches) for (const p of particles) p.material.uniforms.uMotion.value = 0.3;
  syncTour();

  timeInput.addEventListener('input', updateLight);
  windInput.addEventListener('input', updateWind);
  pathInput.addEventListener('input', () => { rig.goTo((Number(pathInput.value) / 1000) * rig.length); rig.wake(); });
  const nextBeam = $<HTMLButtonElement>('next-beam'), prevBeam = $<HTMLButtonElement>('prev-beam');
  function jumpBeam(dir: 1 | -1) {
    if (!spots.length) return;
    const here = rig.s;
    const targets = spots.map(s => rig.sForZ(s.z) - 2.5);
    const next = dir > 0 ? targets.find(t => t > here + 1) ?? targets[0] : [...targets].reverse().find(t => t < here - 1) ?? targets[targets.length - 1];
    rig.goTo(next);
    rig.wake();
  }
  nextBeam.addEventListener('click', () => jumpBeam(1));
  prevBeam.addEventListener('click', () => jumpBeam(-1));

  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(b => b.addEventListener('click', () => {
    rig.setMode(b.dataset.mode as CameraMode);
    document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach(o => o.setAttribute('aria-pressed', String(o === b)));
    $('hint').textContent = rig.mode === 'walk' ? 'Drag to look · Scroll or W/S to walk' : 'Drag to orbit · Scroll to zoom';
  }));

  const toneButton = $<HTMLButtonElement>('tonemap');
  toneButton.addEventListener('click', () => {
    pipeline.toneMapping = pipeline.toneMapping === 'agx' ? 'aces' : 'agx';
    toneButton.textContent = pipeline.toneMapping === 'agx' ? 'AgX' : 'ACES';
  });

  function setQuality(q: Quality) {
    if (q === quality) return;
    quality = q;
    document.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach(o => o.setAttribute('aria-pressed', String(o.dataset.quality === q)));
    terrain.setDetail(QUALITY[q].terrain);
    dust.setCount(QUALITY[q].dust);
    sand.setCount(QUALITY[q].sand);
    pipeline.setOptions({ ...QUALITY[q], samples: 4 });
    resize();
    sunDirty = true;
  }
  document.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach(b => {
    b.setAttribute('aria-pressed', String(b.dataset.quality === quality));
    b.addEventListener('click', () => setQuality(b.dataset.quality as Quality));
  });

  const panelToggle = $<HTMLButtonElement>('panel-toggle'), panelBody = $<HTMLDivElement>('panel-body');
  panelToggle.addEventListener('click', () => {
    const open = panelToggle.getAttribute('aria-expanded') !== 'true';
    panelToggle.setAttribute('aria-expanded', String(open));
    panelBody.hidden = !open;
    resize();
  });
  if (window.innerWidth < 640 && !params.has('panel')) { panelToggle.setAttribute('aria-expanded', 'false'); panelBody.hidden = true; }

  // --- sizing ----------------------------------------------------------
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    renderer.setPixelRatio(pixelRatioFor(quality, window.devicePixelRatio));
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    // Wide lens like the classic slot photos: about 16 mm full-frame, wider still on a phone held upright.
    camera.fov = camera.aspect < 0.8 ? 90 : 72;
    camera.updateProjectionMatrix();
    pipeline.setSize(w, h);
    for (const p of particles) p.material.uniforms.uViewportH.value = h * renderer.getPixelRatio();
  }
  new ResizeObserver(resize).observe(host);
  window.addEventListener('resize', resize);
  // Re-check the pixel ratio when the window moves between screens or the page zooms.
  let dprQuery: MediaQueryList | null = null;
  const watchDpr = () => {
    dprQuery?.removeEventListener('change', onDpr);
    dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    dprQuery.addEventListener('change', onDpr);
  };
  function onDpr() { resize(); watchDpr(); }
  watchDpr();
  resize();

  // Auto-focus: distance to the rock along the centre of the view.
  const fwd = new THREE.Vector3();
  function focusDistance(): number {
    camera.getWorldDirection(fwd);
    const p = camera.position;
    for (let t = 0.3; t < 40; t *= 1.08) {
      const x = p.x + fwd.x * t, y = p.y + fwd.y * t, z = p.z + fwd.z * t;
      if (z > canyon.length) return Math.max(t, 60);
      if (y > canyon.height || z < 0) return Math.max(t, 3);
      if (y < canyon.floorY(z)) return t;
      const b = canyon.bounds(z, y);
      if (x < b.left || x > b.right) return t;
    }
    return 40;
  }

  // --- photo mode ---------------------------------------------------------
  // Path traces the rock from where you stand; any movement returns to live view.
  const photoButton = $<HTMLButtonElement>('photo'), photoStatus = $('photo-status');
  let photo: PhotoMode | null = null;
  let photoOn = false;
  const surfaceMaterials = [wallMaterial, wallMaterialR, floorMaterial, sky.material as THREE.ShaderMaterial];
  async function enterPhoto() {
    if (photoOn) return;
    photoOn = true;
    photoButton.setAttribute('aria-pressed', 'true');
    photoStatus.hidden = false;
    photoStatus.textContent = 'Building scene…';
    try {
      photo ??= new PhotoMode(renderer);
      await photo.build(terrain, lightAt(hourFromSlider(Number(timeInput.value) / 1000)), camera, pipeline.focus, pipeline.fNumber);
    } catch (err) {
      console.error(err);
      exitPhoto();
      photoStatus.hidden = false;
      photoStatus.textContent = 'Photo mode not supported here';
      return;
    }
    if (!photoOn) return;
    for (const m of surfaceMaterials) m.colorWrite = false;
    pipeline.photo = photo.texture;
    pipeline.dofEnabled = false;
    pipeline.reset();
  }
  function exitPhoto() {
    if (!photoOn) return;
    photoOn = false;
    photoButton.setAttribute('aria-pressed', 'false');
    photoStatus.hidden = true;
    for (const m of surfaceMaterials) m.colorWrite = true;
    pipeline.photo = null;
    pipeline.dofEnabled = true;
    photo?.dispose();
  }
  photoButton.addEventListener('click', () => { if (photoOn) exitPhoto(); else void enterPhoto(); });
  rig.onInput = () => exitPhoto();

  const hint = $('hint');
  renderer.domElement.addEventListener('pointerdown', () => hint.classList.add('hidden'), { once: true });

  // --- loop --------------------------------------------------------------
  const fpsOut = $('fps');
  let last = performance.now(), acc = 0, frames = 0, fps = 0, time = 0, rendered = 0;
  updateLight();
  let frozen = false;
  function frame(now: number) {
    if (frozen) return;
    requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    acc += dt; frames++;
    if (acc >= 0.5) { fps = frames / acc; fpsOut.textContent = `${Math.round(fps)} fps`; acc = 0; frames = 0; }
    // A photo freezes the moment, like a shutter.
    if (!photoOn) time += dt;
    shared.uTime.value = time;
    if (!photoOn) rig.update(dt);
    shared.uCamPos.value.copy(camera.position);
    terrain.update(camera.position.z);
    if (sunDirty) { pipeline.updateSun(scene, sunDir, box); sunDirty = false; }
    if (photoOn && photo?.ready) {
      photo.step();
      photoStatus.textContent = photo.compiling ? 'Compiling…' : `Path tracing · ${photo.samples} samples`;
    }
    if (!photoOn) pipeline.focus = focusDistance();
    if (Math.abs(camera.position.z - streamZ) > 8) placeStreams();
    for (const p of particles) {
      p.material.uniforms.uFocus.value = pipeline.focus;
      p.material.uniforms.uAperture.value = pipeline.cocPixels(camera);
    }
    // The water pass (and its mirrored view) only runs with the lake in sight.
    pipeline.waterActive = lakeScene.ready && camera.position.z > canyon.length - 45;
    // Out in open daylight a photographer would open up a stop or so over the slot's metering.
    pipeline.exposureComp = 1.2 * THREE.MathUtils.smoothstep(camera.position.z, canyon.length - 10, canyon.length + 4);
    pipeline.render(scene, camera, dt);
    rendered++;
    if (rendered === 3) loading.classList.add('done');
  }
  requestAnimationFrame(frame);

  // Hooks for the capture script and for poking at the scene from devtools.
  Object.assign(window, {
    __canyon: {
      get ready() { return rendered > 2; },
      get frames() { return rendered; },
      get fps() { return fps; },
      quality: () => quality,
      setQuality,
      /** Stop the loop so a capture can be taken from a still canvas. */
      freeze(on: boolean) { const was = frozen; frozen = on; if (was && !on) { last = performance.now(); requestAnimationFrame(frame); } },
      setTime(v: number) { timeInput.value = String(Math.round(v * 1000)); updateLight(); pipeline.reset(); },
      goToZ(z: number) { rig.goTo(rig.sForZ(z), true); pipeline.reset(); },
      look: (yaw: number, pitch: number) => { rig.setLook(yaw, pitch); pipeline.reset(); },
      setTour: (on: boolean) => { rig.tour = on; syncTour(); },
      enterPhoto,
      exitPhoto,
      get photoSamples() { return photo?.samples ?? 0; },
      setMode: (m: CameraMode) => document.querySelector<HTMLButtonElement>(`[data-mode="${m}"]`)?.click(),
      spots: () => spots,
      canyon,
      terrain,
      lake: lakeScene,
      renderer,
      shared,
      pipeline,
      scene,
      camera,
    },
  });
}
