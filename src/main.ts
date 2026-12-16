// Slot Canyon — compact hyper-realistic Navajo sandstone & turquoise cave stream diorama.
import * as THREE from 'three';
import './style.css';
import { QUALITY_RES, SlotDiorama, type WallMeshData, type FloorMeshData } from './canyon/diorama';
import { loadSet } from './scene/textures';
import { createCanyonUniforms, createFloorMaterial, createWallMaterial } from './scene/materials';
import { buildContactField, createEmptyContactField, type ContactField } from './scene/contact';
import { createRockSystem, type RockSystem } from './scene/rocks';
import { createFoliageSystem, type FoliageSystem } from './scene/foliage';
import { createWaterSystem, type WaterSystem } from './scene/water';
import { createSunbeamSystem, type SunbeamSystem } from './scene/sunbeam';
import { createSkySystem } from './scene/sky';
import { RenderPipeline, type ToneMode } from './render/pipeline';
import { CanyonCamera, type ViewId } from './camera';
import { evaluateSun } from './sun';
import { defaultQuality, QUALITY_CONFIGS, type QualityTier } from './quality';
import { CanyonAudio } from './audio';

function wallBufferGeo(w: Pick<WallMeshData, 'position' | 'normal' | 'uv' | 'strata' | 'sky' | 'ao' | 'fin' | 'index'>): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(w.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(w.normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(w.uv, 2));
  g.setAttribute('aStrata', new THREE.BufferAttribute(w.strata, 1));
  g.setAttribute('aSky', new THREE.BufferAttribute(w.sky, 1));
  g.setAttribute('aAO', new THREE.BufferAttribute(w.ao, 1));
  g.setAttribute('aFin', new THREE.BufferAttribute(w.fin, 1));
  g.setIndex(new THREE.BufferAttribute(w.index, 1));
  g.computeBoundingSphere();
  return g;
}

function floorBufferGeo(f: FloorMeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(f.position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(f.normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(f.uv, 2));
  g.setAttribute('aSky', new THREE.BufferAttribute(f.sky, 1));
  g.setAttribute('aAO', new THREE.BufferAttribute(f.ao, 1));
  g.setAttribute('aWet', new THREE.BufferAttribute(f.wet, 1));
  g.setIndex(new THREE.BufferAttribute(f.index, 1));
  g.computeBoundingSphere();
  return g;
}

function init(): void {
  const container = document.getElementById('scene') as HTMLElement;
  const loadingEl = document.getElementById('loading') as HTMLElement;
  const fallbackEl = document.getElementById('fallback') as HTMLElement;
  const clockEl = document.getElementById('clock') as HTMLElement;
  const fpsEl = document.getElementById('fps') as HTMLElement;
  const hintEl = document.getElementById('hint') as HTMLElement;
  const timeInput = document.getElementById('time') as HTMLInputElement;
  const timeOut = document.getElementById('time-out') as HTMLOutputElement;
  const windInput = document.getElementById('wind') as HTMLInputElement;
  const windOut = document.getElementById('wind-out') as HTMLOutputElement;
  const panelToggle = document.getElementById('panel-toggle') as HTMLButtonElement;
  const panelBody = document.getElementById('panel-body') as HTMLElement;
  const soundBtn = document.getElementById('sound') as HTMLButtonElement;
  const tonemapBtn = document.getElementById('tonemap') as HTMLButtonElement;
  const viewButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-view]')];
  const qualityButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-quality]')];

  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
  } catch {
    loadingEl.hidden = true;
    fallbackEl.hidden = false;
    return;
  }

  const params = new URLSearchParams(window.location.search);
  const isMobile = window.innerWidth < 720;
  let quality: QualityTier =
    (params.get('quality') as QualityTier) || defaultQuality(isMobile);
  if (!QUALITY_CONFIGS[quality]) quality = 'medium';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const diorama = new SlotDiorama();
  const shared = createCanyonUniforms(diorama.waterY, diorama.streamStart);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY_CONFIGS[quality].maxDpr));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.autoClear = false;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.08, 130);
  const audio = new CanyonAudio();

  const camCtrl = new CanyonCamera(camera, diorama, renderer.domElement, reducedMotion, () => {
    hintEl.classList.add('fade');
  });

  // Load real CC0 Poly Haven scanned PBR textures
  const manager = new THREE.LoadingManager();
  const aniso = Math.min(renderer.capabilities.getMaxAnisotropy(), 8);
  const wallA = loadSet('wallA', aniso, manager);
  const wallB = loadSet('wallB', aniso, manager);
  const sandTex = loadSet('sand', aniso, manager);

  const wallMat = createWallMaterial(wallA, wallB, shared);
  const floorMat = createFloorMaterial(sandTex, shared);
  const sky = createSkySystem(shared);
  scene.add(sky.mesh);

  const water: WaterSystem = createWaterSystem(diorama, shared);
  scene.add(water.mesh);

  const canyonGroup = new THREE.Group();
  scene.add(canyonGroup);

  let rocks: RockSystem | null = null;
  let foliage: FoliageSystem | null = null;
  let sunbeam: SunbeamSystem | null = null;
  let contactField: ContactField = createEmptyContactField(diorama.length);
  shared.uContactMap.value = contactField.texture;
  shared.uContactBounds.value.copy(contactField.bounds);

  const pipeline = new RenderPipeline(renderer, {
    shadowSize: QUALITY_CONFIGS[quality].shadowSize,
    bloom: QUALITY_CONFIGS[quality].bloom,
    reflections: QUALITY_CONFIGS[quality].reflections,
  });

  function rebuildDiorama(tier: QualityTier): void {
    // Dispose old meshes cleanly
    while (canyonGroup.children.length) {
      const child = canyonGroup.children.pop()!;
      if (child instanceof THREE.Mesh) child.geometry.dispose();
    }
    if (rocks) { scene.remove(rocks.group); rocks.dispose(); rocks = null; }
    if (foliage) { scene.remove(foliage.group); foliage.dispose(); foliage = null; }
    if (sunbeam) { scene.remove(sunbeam.group); sunbeam.dispose(); sunbeam = null; }
    contactField.dispose();

    const res = QUALITY_RES[tier];
    const cfg = QUALITY_CONFIGS[tier];

    rocks = createRockSystem(diorama, wallB, shared, cfg.density);
    scene.add(rocks.group);

    foliage = createFoliageSystem(diorama, rocks.emergentBoulders, rocks.surface, rocks.sedimentMounds, shared, cfg.density);
    scene.add(foliage.group);

    contactField = buildContactField(diorama.length, rocks.footprints, foliage.footprints);
    shared.uContactMap.value = contactField.texture;
    shared.uContactBounds.value.copy(contactField.bounds);

    const westMesh = new THREE.Mesh(wallBufferGeo(diorama.buildWall(-1, res)), wallMat);
    const eastMesh = new THREE.Mesh(wallBufferGeo(diorama.buildWall(1, res)), wallMat);
    const floorMesh = new THREE.Mesh(floorBufferGeo(diorama.buildFloor(res, rocks.sedimentMounds)), floorMat);
    const nearCap = new THREE.Mesh(wallBufferGeo(diorama.buildEndWall(false)), wallMat);
    const farCap = new THREE.Mesh(wallBufferGeo(diorama.buildEndWall(true)), wallMat);
    canyonGroup.add(westMesh, eastMesh, floorMesh, nearCap, farCap);

    sunbeam = createSunbeamSystem(diorama, shared, cfg.density);
    scene.add(sunbeam.group);

    pipeline.setOptions({
      bloom: cfg.bloom,
      reflections: cfg.reflections,
    });
    pipeline.invalidateShadows();
    onResize();
  }

  let timeOfDay = Number(params.get('t') ?? 0.48);
  if (Number.isNaN(timeOfDay)) timeOfDay = 0.48;
  let windLevel = 0.35;
  let toneMode: ToneMode = 'agx';

  function applySun(): void {
    const s = evaluateSun(timeOfDay);
    shared.uSunDir.value.set(...s.dir);
    shared.uSunColor.value.setRGB(...s.sunColor);
    shared.uSunStrength.value = s.sunStrength;
    shared.uSkyZenith.value.setRGB(...s.skyZenith);
    shared.uSkyHorizon.value.setRGB(...s.skyHorizon);
    shared.uBounceColor.value.setRGB(...s.bounceColor);
    shared.uShadowTint.value.setRGB(...s.shadowTint);
    shared.uBeamStrength.value = s.beamStrength;

    // Position the hero golden sun-pool where the midday ray lands on the pale dry sand floor
    const bx = diorama.centerX(diorama.beamZ) - s.dir[0] * 1.4;
    const bz = diorama.beamZ - s.dir[2] * 1.2;
    const by = diorama.floorY(bx, bz);
    shared.uBeamPos.value.set(bx, by, bz);

    clockEl.textContent = s.clock;
    timeOut.textContent = `${s.clock} · ${s.label}`;
    pipeline.invalidateShadows();
  }

  function applyWind(): void {
    shared.uWind.value = windLevel;
    windOut.textContent = windLevel < 0.25 ? 'Calma' : windLevel < 0.65 ? 'Brisa' : 'Ráfaga';
  }

  function syncViewChips(id: ViewId): void {
    for (const b of viewButtons) {
      b.setAttribute('aria-pressed', String(b.dataset.view === id));
    }
  }

  function syncQualityChips(tier: QualityTier): void {
    for (const b of qualityButtons) {
      b.setAttribute('aria-pressed', String(b.dataset.quality === tier));
    }
  }

  function onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, QUALITY_CONFIGS[quality].maxDpr);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h);
    pipeline.resize(w, h, dpr);
    sunbeam?.setPixelRatio(dpr);
  }
  window.addEventListener('resize', onResize);

  // UI event wiring
  timeInput.value = String(Math.round(timeOfDay * 1000));
  timeInput.addEventListener('input', () => {
    timeOfDay = Number(timeInput.value) / 1000;
    applySun();
  });

  windInput.value = String(Math.round(windLevel * 100));
  windInput.addEventListener('input', () => {
    windLevel = Number(windInput.value) / 100;
    applyWind();
  });

  for (const btn of viewButtons) {
    btn.addEventListener('click', () => {
      const id = btn.dataset.view as ViewId;
      camCtrl.flyToView(id);
      syncViewChips(id);
    });
  }

  for (const btn of qualityButtons) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.quality as QualityTier;
      if (next === quality) return;
      quality = next;
      syncQualityChips(quality);
      rebuildDiorama(quality);
    });
  }

  panelToggle.addEventListener('click', () => {
    const open = panelToggle.getAttribute('aria-expanded') === 'true';
    panelToggle.setAttribute('aria-expanded', String(!open));
    panelBody.hidden = open;
  });

  soundBtn.addEventListener('click', async () => {
    const on = await audio.toggle();
    soundBtn.setAttribute('aria-pressed', String(on));
    const span = soundBtn.querySelector('span');
    if (span) span.textContent = on ? 'Sonido' : 'Silencio';
  });

  tonemapBtn.addEventListener('click', () => {
    toneMode = toneMode === 'agx' ? 'aces' : 'agx';
    pipeline.setToneMode(toneMode);
    tonemapBtn.textContent = toneMode === 'agx' ? 'AgX' : 'ACES';
  });

  // Start collapsed on small screens so the 3D scene stays clean
  if (isMobile) {
    panelToggle.setAttribute('aria-expanded', 'false');
    panelBody.hidden = true;
  }

  // Build scene & apply initial view / URL overrides
  rebuildDiorama(quality);
  syncQualityChips(quality);
  applySun();
  applyWind();

  const initialView = (params.get('view') as ViewId) || 'stream';
  if (['stream', 'beam', 'curves', 'shore'].includes(initialView)) {
    camCtrl.snapToView(initialView);
    syncViewChips(initialView);
  }

  manager.onLoad = () => {
    loadingEl.classList.add('done');
    window.setTimeout(() => { loadingEl.hidden = true; }, 450);
  };
  // Fallback hide in case textures were cached immediately
  window.setTimeout(() => {
    loadingEl.classList.add('done');
    loadingEl.hidden = true;
  }, 1800);

  // Animation loop using THREE.Timer (r187 standard)
  const timer = new THREE.Timer();
  timer.connect(document);
  let frameCount = 0;
  let fpsFrames = 0;
  let fpsAccum = 0;
  let lastFps = 60;

  function renderOneFrame(dt: number, elapsed: number): void {
    shared.uTime.value = elapsed;
    camCtrl.update(dt);
    sunbeam?.update(elapsed, windLevel, shared.uSunDir.value, shared.uBeamPos.value, shared.uBeamStrength.value);
    const overlays = sunbeam ? [sunbeam.group] : [];
    const shadowExcludes: THREE.Object3D[] = [sky.mesh, water.mesh, ...overlays, ...(foliage ? foliage.shadowExcludes : [])];
    pipeline.updateShadows(scene, shared, diorama.length * 0.5, diorama.centerX(diorama.length * 0.5), shadowExcludes);
    pipeline.render(scene, camera, shared, water, diorama.waterY, overlays);
    const streamProx = Math.max(0, Math.min(1, (camera.position.z - 10) / 10));
    audio.update(windLevel, streamProx);
  }

  renderer.setAnimationLoop(() => {
    timer.update();
    const dt = timer.getDelta();
    const elapsed = timer.getElapsed();
    renderOneFrame(dt, elapsed);

    frameCount++;
    fpsFrames++;
    fpsAccum += dt;
    if (fpsAccum >= 0.5) {
      lastFps = Math.round(fpsFrames / fpsAccum);
      fpsEl.textContent = `${lastFps} fps`;
      fpsFrames = 0;
      fpsAccum = 0;
    }
  });

  // Inspection API for visual verification & benchmarking
  (window as unknown as Record<string, unknown>).__CANYON = {
    setView: (id: ViewId) => {
      camCtrl.snapToView(id);
      syncViewChips(id);
      renderOneFrame(0, shared.uTime.value);
    },
    setTime: (t: number) => {
      timeOfDay = t;
      timeInput.value = String(Math.round(t * 1000));
      applySun();
      renderOneFrame(0, shared.uTime.value);
    },
    setQuality: (q: QualityTier) => {
      quality = q;
      syncQualityChips(q);
      rebuildDiorama(q);
      renderOneFrame(0, shared.uTime.value);
    },
    info: () => ({
      frames: frameCount,
      fps: lastFps,
      quality,
      view: camCtrl.activeView,
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
    }),
  };
}

init();
