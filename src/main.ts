import * as THREE from 'three';
import './style.css';
import { Canyon, type WallGeometry, type FloorGeometry } from './canyon/generator';
import { CameraRig, type CameraMode } from './camera';
import { CanyonAudio } from './audio';
import { QUALITY, defaultQuality, pixelRatioFor, type Quality } from './quality';
import { formatHour, hourFromSlider, phaseName, sunAt, type SunState } from './sun';
import { createSharedUniforms, createFloorMaterial, createWallMaterial } from './scene/materials';
import { loadSet } from './scene/textures';
import { createSky } from './scene/sky';
import { createDust } from './scene/dust';
import { createBeamSand } from './scene/beamSand';
import { CanyonPipeline, SUN_LAYER } from './render/pipeline';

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
else requestAnimationFrame(() => setTimeout(boot, 30));

function boot() {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: new URLSearchParams(location.search).has('capture') });
  } catch { showFallback(); return; }
  const params = new URLSearchParams(location.search);
  const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  let quality: Quality = (params.get('quality') as Quality) in QUALITY ? (params.get('quality') as Quality) : defaultQuality(window.innerWidth, window.devicePixelRatio, coarse);

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.setPixelRatio(pixelRatioFor(quality, window.devicePixelRatio));
  host.appendChild(renderer.domElement);
  renderer.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); showFallback(); });

  const canyon = new Canyon({ seed: Number(params.get('seed')) || undefined });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(64, 1, 0.05, 900);
  const shared = createSharedUniforms(canyon.height, canyon.length);
  const manager = new THREE.LoadingManager();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const wallA = loadSet('wallA', aniso, manager), wallB = loadSet('wallB', aniso, manager), sand = loadSet('sand', aniso, manager);
  const wallMaterial = createWallMaterial(wallA, wallB, shared);
  const floorMaterial = createFloorMaterial(sand, shared);

  const sky = createSky();
  scene.add(sky.mesh);

  // --- geometry --------------------------------------------------------
  const wallMeshes: THREE.Mesh[] = [];
  let floorMesh: THREE.Mesh | null = null;
  function wallGeometry(w: WallGeometry) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(w.position, 3));
    g.setAttribute('aUv', new THREE.BufferAttribute(w.uv, 2));
    g.setAttribute('aStrata', new THREE.BufferAttribute(w.strata, 1));
    g.setAttribute('aSky', new THREE.BufferAttribute(w.sky, 1));
    g.setAttribute('aGroove', new THREE.BufferAttribute(w.groove, 1));
    g.setIndex(new THREE.BufferAttribute(w.index, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
  function floorGeometry(f: FloorGeometry) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(f.position, 3));
    g.setAttribute('aUv', new THREE.BufferAttribute(f.uv, 2));
    g.setAttribute('aSky', new THREE.BufferAttribute(f.sky, 1));
    g.setIndex(new THREE.BufferAttribute(f.index, 1));
    g.computeVertexNormals();
    return g;
  }
  const box = new THREE.Box3();
  function buildGeometry() {
    for (const m of wallMeshes) { scene.remove(m); m.geometry.dispose(); }
    wallMeshes.length = 0;
    for (const w of canyon.buildWalls(QUALITY[quality].wall)) {
      const mesh = new THREE.Mesh(wallGeometry(w), wallMaterial);
      mesh.layers.enable(SUN_LAYER);
      scene.add(mesh);
      wallMeshes.push(mesh);
    }
    if (!floorMesh) {
      floorMesh = new THREE.Mesh(floorGeometry(canyon.buildFloor(3, 22)), floorMaterial);
      scene.add(floorMesh);
    }
    box.makeEmpty();
    for (let z = 0; z <= canyon.length; z += 2) {
      for (const y of [-1, canyon.height + 2.2]) {
        const b = canyon.bounds(z, Math.min(y, canyon.height));
        box.expandByPoint(new THREE.Vector3(b.left - 1.4, y, z));
        box.expandByPoint(new THREE.Vector3(b.right + 1.4, y, z));
      }
    }
  }
  buildGeometry();

  const dust = createDust(canyon, shared, QUALITY.high.dust);
  scene.add(dust.points);
  dust.setCount(QUALITY[quality].dust);
  const beamSand = createBeamSand(shared, QUALITY.high.beamSand);
  scene.add(beamSand.points);
  beamSand.setCount(QUALITY[quality].beamSand);

  // Warm pools of bounce light where beams land on the sand.
  const poolLights = Array.from({ length: 5 }, () => {
    const l = new THREE.PointLight(0xffb070, 0, 9, 2);
    scene.add(l);
    return l;
  });

  const pipeline = new CanyonPipeline(renderer, shared, { ...QUALITY[quality], samples: quality === 'low' ? 0 : 4 });

  // --- light -------------------------------------------------------------
  const timeInput = $<HTMLInputElement>('time'), windInput = $<HTMLInputElement>('wind'), pathInput = $<HTMLInputElement>('path');
  let sun: SunState = sunAt(12);
  let spots: { z: number; x: number; start: number; end: number }[] = [];
  const sunDir = new THREE.Vector3();
  let sunDirty = true;
  let beamDust = 1;

  function updateLight() {
    const hour = hourFromSlider(Number(timeInput.value) / 1000);
    sun = sunAt(hour);
    sunDir.set(...sun.direction);
    const sunColor = new THREE.Color(...sun.color);
    const el = sun.elevation;
    const day = THREE.MathUtils.smoothstep(Math.sin(el), -0.02, 0.4);
    const sunIrr = 7.5 * sun.intensity;
    shared.uSunDir.value.copy(sunDir);
    shared.uSunColor.value.copy(sunColor).multiplyScalar(sunIrr);
    const skyTint = new THREE.Color(0.55, 0.68, 1.0).lerp(new THREE.Color(1.0, 0.62, 0.42), 1 - day);
    shared.uSkyIrr.value.copy(skyTint).multiplyScalar(0.35 + 1.25 * day);
    shared.uBounce.value = sunIrr * (0.13 + 0.3 * Math.sin(Math.max(el, 0)));
    shared.uBounceTop.value.setRGB(1.0, 0.7, 0.32).multiply(sunColor);
    shared.uBounceDeep.value.setRGB(1.0, 0.33, 0.1).multiply(sunColor);
    shared.uFill.value.setRGB(0.035, 0.012, 0.016).lerp(new THREE.Color(0.09, 0.03, 0.02), 1 - day);
    const skyU = sky.material.uniforms;
    skyU.uSunDir.value.copy(sunDir);
    skyU.uSunColor.value.copy(sunColor).multiplyScalar(0.6 + 1.4 * sun.intensity);
    skyU.uDay.value = day;
    skyU.uGain.value = 0.8 + 1.6 * day;
    const vu = pipeline.volumeUniforms;
    // Low sun skims the upper walls; only a high sun drives long shafts through the dust.
    beamDust = 0.35 + 0.65 * THREE.MathUtils.smoothstep(el, 0.17, 0.85);
    updateWind();
    vu.uHaze.value.copy(shared.uBounceDeep.value).multiplyScalar(shared.uBounce.value * 0.004);
    // Exposure follows the light reaching the slot, like a photographer metering the walls.
    const level = shared.uBounce.value * 0.32 + (0.35 + 1.25 * day) * 0.05 + 0.03;
    pipeline.exposure = Math.min(3.1 / level, 7.5);

    spots = canyon.beamSpots(sun.direction, 0.5);
    const ranked = [...spots].sort((a, b) => (b.end - b.start) - (a.end - a.start));
    poolLights.forEach((l, i) => {
      const s = ranked[i];
      if (!s) { l.intensity = 0; return; }
      l.position.set(s.x, canyon.floorY(s.z) + 0.5, s.z);
      l.color.copy(sunColor).multiply(new THREE.Color(1.0, 0.62, 0.36));
      l.intensity = sunIrr * Math.min(1.4, 0.35 + (s.end - s.start) * 0.4) * 0.9;
    });
    // Falling sand rides the widest beams, from the floor up to the crack.
    beamSand.setColumns(ranked.slice(0, 4).map(s => {
      const floor = canyon.floorY(s.z);
      const len = (canyon.height - floor) / Math.max(sunDir.y, 0.2);
      return { start: new THREE.Vector3(s.x, floor + 0.05, s.z), length: len, width: 0.22 + Math.min(s.end - s.start, 1.5) * 0.25 };
    }));
    $('time-out').textContent = `${formatHour(hour)} · ${phaseName(hour)}`;
    $('clock').textContent = formatHour(hour);
    nextBeam.disabled = prevBeam.disabled = spots.length === 0;
    sunDirty = true;
  }

  function updateWind() {
    const v = Number(windInput.value) / 100;
    shared.uWind.value = v;
    pipeline.volumeUniforms.uDensity.value = (0.24 + v * 0.36) * beamDust;
    dust.material.uniforms.uBright.value = 0.6 + v * 0.8;
    beamSand.material.uniforms.uBright.value = 0.5 + v * 0.9;
    audio.setWind(v);
    $('wind-out').textContent = v < 0.08 ? 'Still' : v < 0.4 ? 'Breeze' : v < 0.75 ? 'Gusty' : 'Strong';
  }

  // --- camera + input -----------------------------------------------------
  const rig = new CameraRig(camera, canyon, reduceQuery.matches);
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
    dust.material.uniforms.uMotion.value = reduceQuery.matches ? 0.3 : 1;
    beamSand.material.uniforms.uMotion.value = reduceQuery.matches ? 0.3 : 1;
    syncTour();
  });
  if (reduceQuery.matches) { dust.material.uniforms.uMotion.value = 0.3; beamSand.material.uniforms.uMotion.value = 0.3; }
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
    const agx = renderer.toneMapping !== THREE.AgXToneMapping;
    // AgX keeps more highlight detail but reads paler; ACES is closer to slide-film photos of the slot.
    renderer.toneMapping = agx ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
    toneButton.textContent = agx ? 'AgX' : 'ACES';
  });

  function setQuality(q: Quality) {
    if (q === quality) return;
    quality = q;
    document.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach(o => o.setAttribute('aria-pressed', String(o.dataset.quality === q)));
    buildGeometry();
    dust.setCount(QUALITY[q].dust);
    beamSand.setCount(QUALITY[q].beamSand);
    pipeline.setOptions({ ...QUALITY[q], samples: q === 'low' ? 0 : 4 });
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
    camera.fov = camera.aspect < 0.8 ? 76 : 64;
    camera.updateProjectionMatrix();
    pipeline.setSize(w, h);
    dust.material.uniforms.uViewportH.value = h * renderer.getPixelRatio();
    beamSand.material.uniforms.uViewport.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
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
    time += dt;
    shared.uTime.value = time;
    rig.update(dt);
    if (sunDirty) { pipeline.updateSun(scene, sunDir, box); sunDirty = false; }
    pipeline.render(scene, camera);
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
      setTime(v: number) { timeInput.value = String(Math.round(v * 1000)); updateLight(); },
      goToZ(z: number) { rig.goTo(rig.sForZ(z), true); },
      look: (yaw: number, pitch: number) => rig.setLook(yaw, pitch),
      setTour: (on: boolean) => { rig.tour = on; syncTour(); },
      setMode: (m: CameraMode) => document.querySelector<HTMLButtonElement>(`[data-mode="${m}"]`)?.click(),
      spots: () => spots,
      canyon,
      renderer,
      shared,
      pipeline,
      scene,
      camera,
    },
  });
}
