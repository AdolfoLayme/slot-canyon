// Curated photographic camera presets + smooth damped free look/walk exploration.
import * as THREE from 'three';
import type { SlotDiorama } from './canyon/diorama';
import { clamp } from './canyon/noise';

export type ViewId = 'stream' | 'beam' | 'curves' | 'shore';

export interface CameraPreset {
  id: ViewId;
  label: string;
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export function buildPresets(diorama: SlotDiorama): CameraPreset[] {
  const cx16 = diorama.centerX(15.8);
  const cx24 = diorama.centerX(24.5);
  const cx4 = diorama.centerX(4.2);
  const cx7 = diorama.centerX(7.5);
  const cx6 = diorama.centerX(6.1);
  const cx10 = diorama.centerX(9.6);
  const cx17 = diorama.centerX(17.0);
  const cx21 = diorama.centerX(21.4);

  return [
    {
      id: 'stream',
      label: 'Río en la cueva',
      pos: [cx16 + 0.65, 1.48, 15.8],
      target: [cx24 - 0.1, 2.6, 24.5],
      fov: 52,
    },
    {
      id: 'beam',
      label: 'Haz de luz',
      pos: [cx4 - 0.16, 1.52, 4.2],
      target: [cx7 + 0.05, 1.95, 7.5],
      fov: 50,
    },
    {
      id: 'curves',
      label: 'Mirando arriba',
      pos: [cx6 - 0.05, 1.25, 6.1],
      target: [cx10 + 0.15, 9.8, 9.6],
      fov: 54,
    },
    {
      id: 'shore',
      label: 'Orilla y piedras',
      pos: [cx17 + 0.95, 0.58, 17.0],
      target: [cx21 - 0.25, 0.35, 21.4],
      fov: 46,
    },
  ];
}

export class CanyonCamera {
  readonly camera: THREE.PerspectiveCamera;
  readonly presets: CameraPreset[];
  activeView: ViewId = 'stream';

  private pos = new THREE.Vector3();
  private targetPos = new THREE.Vector3();
  private yaw = 0;
  private pitch = 0;
  private targetYaw = 0;
  private targetPitch = 0;
  private targetFov = 48;

  private flight: {
    t: number;
    dur: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromYaw: number;
    toYaw: number;
    fromPitch: number;
    toPitch: number;
    fromFov: number;
    toFov: number;
  } | null = null;

  private keys = new Set<string>();
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private diorama: SlotDiorama;
  private reducedMotion: boolean;
  private onInteract?: () => void;

  constructor(
    camera: THREE.PerspectiveCamera,
    diorama: SlotDiorama,
    dom: HTMLElement,
    reducedMotion: boolean,
    onInteract?: () => void
  ) {
    this.camera = camera;
    this.diorama = diorama;
    this.reducedMotion = reducedMotion;
    this.onInteract = onInteract;
    this.presets = buildPresets(diorama);
    this.snapToView('stream');
    this.bindEvents(dom);
  }

  private lookAngles(from: THREE.Vector3, to: THREE.Vector3): { yaw: number; pitch: number } {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const horiz = Math.hypot(dx, dz) || 1e-4;
    return {
      yaw: Math.atan2(dx, dz),
      pitch: clamp(Math.atan2(dy, horiz), -1.35, 1.38),
    };
  }

  snapToView(id: ViewId): void {
    const p = this.presets.find(x => x.id === id) ?? this.presets[0];
    this.activeView = p.id;
    this.flight = null;
    this.pos.set(...p.pos);
    this.targetPos.copy(this.pos);
    const { yaw, pitch } = this.lookAngles(this.pos, new THREE.Vector3(...p.target));
    this.yaw = this.targetYaw = yaw;
    this.pitch = this.targetPitch = pitch;
    this.targetFov = p.fov;
    this.camera.fov = p.fov;
    this.camera.updateProjectionMatrix();
    this.applyToCamera();
  }

  flyToView(id: ViewId): void {
    if (this.reducedMotion) {
      this.snapToView(id);
      return;
    }
    const p = this.presets.find(x => x.id === id) ?? this.presets[0];
    this.activeView = p.id;
    const toPos = new THREE.Vector3(...p.pos);
    const { yaw, pitch } = this.lookAngles(toPos, new THREE.Vector3(...p.target));
    // Shortest angular delta for yaw
    let dyaw = yaw - this.yaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    this.flight = {
      t: 0,
      dur: 1.55,
      fromPos: this.pos.clone(),
      toPos,
      fromYaw: this.yaw,
      toYaw: this.yaw + dyaw,
      fromPitch: this.pitch,
      toPitch: pitch,
      fromFov: this.camera.fov,
      toFov: p.fov,
    };
  }

  private clampToCanyon(v: THREE.Vector3): void {
    v.z = clamp(v.z, this.diorama.walkStart, this.diorama.walkEnd);
    const wX = this.diorama.wallSample(-1, v.z, Math.max(0.5, v.y)).x + 0.42;
    const eX = this.diorama.wallSample(1, v.z, Math.max(0.5, v.y)).x - 0.42;
    if (wX < eX) {
      v.x = clamp(v.x, wX, eX);
    } else {
      v.x = this.diorama.centerX(v.z);
    }
    const minFloor = Math.max(this.diorama.floorY(v.x, v.z) + 0.42, this.diorama.waterY + 0.35);
    v.y = clamp(v.y, minFloor, 6.5);
  }

  private bindEvents(dom: HTMLElement): void {
    dom.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.flight = null;
      this.onInteract?.();
      dom.setPointerCapture(e.pointerId);
    });
    dom.addEventListener('pointermove', e => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.targetYaw -= dx * 0.0042;
      this.targetPitch = clamp(this.targetPitch + dy * 0.0038, -1.35, 1.38);
    });
    const endDrag = () => { this.dragging = false; };
    dom.addEventListener('pointerup', endDrag);
    dom.addEventListener('pointercancel', endDrag);

    dom.addEventListener('wheel', e => {
      e.preventDefault();
      this.flight = null;
      this.onInteract?.();
      const step = clamp(e.deltaY * 0.0035, -1.2, 1.2);
      const fwdX = Math.sin(this.targetYaw);
      const fwdZ = Math.cos(this.targetYaw);
      this.targetPos.x += fwdX * step;
      this.targetPos.z += fwdZ * step;
      this.clampToCanyon(this.targetPos);
    }, { passive: false });

    window.addEventListener('keydown', e => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement) return;
      this.keys.add(e.key.toLowerCase());
    });
    window.addEventListener('keyup', e => {
      this.keys.delete(e.key.toLowerCase());
    });
  }

  update(dt: number): void {
    const step = Math.min(dt, 0.05);
    if (this.flight) {
      this.flight.t += step;
      const u = clamp(this.flight.t / this.flight.dur, 0, 1);
      const ease = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      this.pos.lerpVectors(this.flight.fromPos, this.flight.toPos, ease);
      this.targetPos.copy(this.pos);
      this.yaw = this.flight.fromYaw + (this.flight.toYaw - this.flight.fromYaw) * ease;
      this.targetYaw = this.yaw;
      this.pitch = this.flight.fromPitch + (this.flight.toPitch - this.flight.fromPitch) * ease;
      this.targetPitch = this.pitch;
      const fov = this.flight.fromFov + (this.flight.toFov - this.flight.fromFov) * ease;
      this.targetFov = fov;
      if (Math.abs(this.camera.fov - fov) > 0.01) {
        this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
      }
      if (u >= 1) this.flight = null;
      this.applyToCamera();
      return;
    }

    // Keyboard WASD / arrow walking along the canyon
    let moveFwd = 0;
    let moveRight = 0;
    if (this.keys.has('w') || this.keys.has('arrowup')) moveFwd += 1;
    if (this.keys.has('s') || this.keys.has('arrowdown')) moveFwd -= 1;
    if (this.keys.has('d') || this.keys.has('arrowright')) moveRight += 1;
    if (this.keys.has('a') || this.keys.has('arrowleft')) moveRight -= 1;
    if (moveFwd !== 0 || moveRight !== 0) {
      const speed = 3.2 * step;
      const fx = Math.sin(this.targetYaw);
      const fz = Math.cos(this.targetYaw);
      const rx = -fz;
      const rz = fx;
      this.targetPos.x += (fx * moveFwd + rx * moveRight) * speed;
      this.targetPos.z += (fz * moveFwd + rz * moveRight) * speed;
      this.clampToCanyon(this.targetPos);
    }

    const damp = 1 - Math.exp(-8.5 * step);
    this.pos.lerp(this.targetPos, damp);
    this.yaw += (this.targetYaw - this.yaw) * damp;
    this.pitch += (this.targetPitch - this.pitch) * damp;
    if (Math.abs(this.camera.fov - this.targetFov) > 0.02) {
      this.camera.fov += (this.targetFov - this.camera.fov) * damp;
      this.camera.updateProjectionMatrix();
    }
    this.applyToCamera();
  }

  private applyToCamera(): void {
    this.camera.position.copy(this.pos);
    const cosP = Math.cos(this.pitch);
    this.camera.lookAt(
      this.pos.x + Math.sin(this.yaw) * cosP,
      this.pos.y + Math.sin(this.pitch),
      this.pos.z + Math.cos(this.yaw) * cosP
    );
  }
}
