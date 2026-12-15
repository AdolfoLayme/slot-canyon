import * as THREE from 'three';
import type { Canyon } from './canyon/generator';
import { clamp } from './canyon/noise';

export type CameraMode = 'walk' | 'orbit';

export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** Frame-rate independent exponential approach. */
export const damp = (current: number, target: number, rate: number, dt: number) => current + (target - current) * (1 - Math.exp(-rate * dt));

/**
 * First-person walk along the slot's path, or an orbit around a point on it.
 * Every motion is eased; nothing moves on its own when reduced motion is on.
 */
export class CameraRig {
  mode: CameraMode = 'walk';
  readonly curve: THREE.CatmullRomCurve3;
  readonly length: number;
  /** Distance travelled along the path, metres. */
  s = 6;
  private velocity = 0;
  private tween: { from: number; to: number; t: number; duration: number } | null = null;
  private yaw = 0; private pitch = 0.6;
  private yawT = 0; private pitchT = 0.6;
  private orbitAz = 2.4; private orbitEl = 0.5; private orbitR = 4.5;
  private orbitAzT = 2.4; private orbitElT = 0.5; private orbitRT = 4.5;
  private dragging: { x: number; y: number; id: number } | null = null;
  private pinch: { d: number } | null = null;
  private pointers = new Map<number, { x: number; y: number }>();
  private idle = 0;
  private tourDir = 1;
  private readonly keys = new Set<string>();
  tour: boolean;
  onMove?: (s: number) => void;
  /** Called on every user or scripted move request. */
  onInput?: () => void;
  private readonly tmp = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly look = new THREE.Vector3();

  /**
   * `extra` continues the walk past the end of the slot (out onto the beach);
   * `groundAt` is the ground height there, for the orbit camera.
   */
  constructor(private readonly camera: THREE.PerspectiveCamera, private readonly canyon: Canyon, public reducedMotion: boolean,
    extra: number[][] = [], private readonly groundAt?: (x: number, z: number) => number) {
    const pts = [...canyon.path(1), ...extra].map(([x, y, z]) => new THREE.Vector3(x, y, z));
    this.curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    this.curve.arcLengthDivisions = 600;
    this.length = this.curve.getLength();
    this.tour = !reducedMotion;
  }

  /** Map a canyon z to a distance along the path. */
  sForZ(z: number): number {
    const pts = this.curve.getSpacedPoints(400);
    let best = 0, bd = Infinity;
    pts.forEach((p, i) => { const d = Math.abs(p.z - z); if (d < bd) { bd = d; best = i; } });
    return (best / 400) * this.length;
  }

  goTo(s: number, instant = false) {
    const to = clamp(s, 0, this.length);
    this.velocity = 0;
    if (instant || this.reducedMotion) { this.tween = null; this.s = to; this.onMove?.(this.s); return; }
    const dist = Math.abs(to - this.s);
    this.tween = { from: this.s, to, t: 0, duration: clamp(dist / 4.5, 0.8, 7) };
  }

  setMode(mode: CameraMode) {
    if (mode === this.mode) return;
    this.mode = mode;
    if (mode === 'orbit') { this.orbitAzT = this.yaw + Math.PI * 0.85; this.orbitElT = 0.35; this.orbitRT = 4.2; }
    this.wake();
  }

  wake() { this.idle = 0; this.onInput?.(); }

  setLook(yaw: number, pitch: number) { this.yaw = this.yawT = yaw; this.pitch = this.pitchT = pitch; }

  attach(el: HTMLElement) {
    el.addEventListener('pointerdown', e => {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) };
        this.dragging = null;
      } else {
        this.dragging = { x: e.clientX, y: e.clientY, id: e.pointerId };
      }
      el.setPointerCapture(e.pointerId);
      this.wake();
    });
    el.addEventListener('pointermove', e => {
      if (!this.pointers.has(e.pointerId)) return;
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (this.pinch && this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        this.zoom((this.pinch.d - d) * 0.02);
        this.pinch.d = d;
      } else if (this.dragging && this.dragging.id === e.pointerId) {
        const dx = e.clientX - this.dragging.x, dy = e.clientY - this.dragging.y;
        this.dragging.x = e.clientX; this.dragging.y = e.clientY;
        const k = 2.6 / Math.max(el.clientHeight, 300);
        if (this.mode === 'walk') {
          this.yawT += dx * k; this.pitchT = clamp(this.pitchT + dy * k, -0.6, 1.35);
        } else {
          this.orbitAzT -= dx * k * 1.4; this.orbitElT = clamp(this.orbitElT + dy * k, -0.3, 1.3);
        }
      }
      this.wake();
    });
    const end = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.pinch = null;
      if (this.dragging?.id === e.pointerId) this.dragging = null;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.sign(e.deltaY) * Math.min(Math.abs(e.deltaY), 120) / 60); this.wake(); }, { passive: false });
    window.addEventListener('keydown', e => {
      if ((e.target as HTMLElement)?.closest?.('input, button, select')) return;
      this.keys.add(e.key.toLowerCase()); this.wake();
    });
    window.addEventListener('keyup', e => this.keys.delete(e.key.toLowerCase()));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** Scroll: walk forward/back, or dolly the orbit. */
  private zoom(amount: number) {
    if (this.mode === 'orbit') { this.orbitRT = clamp(this.orbitRT + amount * 0.6, 1.5, 9); return; }
    this.tween = null;
    this.velocity = clamp(this.velocity - amount * 1.3, -6, 6);
  }

  update(dt: number) {
    this.idle += dt;
    // Keyboard walking.
    const fwd = (this.keys.has('w') || this.keys.has('arrowup') ? 1 : 0) - (this.keys.has('s') || this.keys.has('arrowdown') ? 1 : 0);
    const turn = (this.keys.has('a') || this.keys.has('arrowleft') ? 1 : 0) - (this.keys.has('d') || this.keys.has('arrowright') ? 1 : 0);
    if (fwd) { this.tween = null; this.velocity = damp(this.velocity, fwd * 2.4, 4, dt); }
    if (turn) { if (this.mode === 'walk') this.yawT += turn * dt * 1.2; else this.orbitAzT += turn * dt * 1.2; }

    if (this.tween) {
      this.tween.t += dt / this.tween.duration;
      const k = easeInOutCubic(Math.min(this.tween.t, 1));
      this.s = this.tween.from + (this.tween.to - this.tween.from) * k;
      if (this.tween.t >= 1) this.tween = null;
      this.onMove?.(this.s);
    } else {
      if (this.tour && !this.reducedMotion && this.idle > 5 && !fwd) {
        this.velocity = damp(this.velocity, 0.55 * this.tourDir, 0.6, dt);
        this.yawT = damp(this.yawT, Math.sin(performance.now() * 0.00009) * 0.5, 0.3, dt);
        this.pitchT = damp(this.pitchT, 0.6 + Math.sin(performance.now() * 0.00013) * 0.25, 0.3, dt);
        if (this.s > this.length - 2) this.tourDir = -1;
        if (this.s < 2) this.tourDir = 1;
      } else if (!fwd) {
        this.velocity *= Math.exp(-dt * 3.2);
      }
      if (Math.abs(this.velocity) > 1e-4) {
        this.s = clamp(this.s + this.velocity * dt, 0, this.length);
        this.onMove?.(this.s);
      }
    }

    const rate = this.reducedMotion ? 30 : 7;
    this.yaw = damp(this.yaw, this.yawT, rate, dt);
    this.pitch = damp(this.pitch, this.pitchT, rate, dt);
    this.orbitAz = damp(this.orbitAz, this.orbitAzT, rate, dt);
    this.orbitEl = damp(this.orbitEl, this.orbitElT, rate, dt);
    this.orbitR = damp(this.orbitR, this.orbitRT, rate, dt);
    this.apply();
  }

  private apply() {
    const u = clamp(this.s / this.length, 0, 1);
    const p = this.curve.getPointAt(u, this.tmp);
    this.curve.getTangentAt(u, this.tangent);
    const heading = Math.atan2(this.tangent.x, this.tangent.z);
    const cam = this.camera;
    if (this.mode === 'walk') {
      cam.position.copy(p);
      const h = heading + this.yaw;
      // Stepping out of the slot, the gaze drops from the crack to the water.
      const t = clamp((p.z - (this.canyon.length - 14)) / 17, 0, 1);
      const pitch = this.pitch * (1 - 0.85 * t * t * (3 - 2 * t));
      this.look.set(Math.sin(h) * Math.cos(pitch), Math.sin(pitch), Math.cos(h) * Math.cos(pitch));
      cam.lookAt(this.look.add(cam.position));
      return;
    }
    const focus = this.look.copy(p);
    focus.y += 0.6;
    const a = heading + this.orbitAz;
    const x = focus.x + Math.sin(a) * Math.cos(this.orbitEl) * this.orbitR;
    const z = focus.z + Math.cos(a) * Math.cos(this.orbitEl) * this.orbitR;
    let y = focus.y + Math.sin(this.orbitEl) * this.orbitR;
    if (z > this.canyon.length - 0.5 && this.groundAt) {
      // Out of the slot: only keep the camera above the ground.
      cam.position.set(x, Math.max(y, this.groundAt(x, z) + 0.35), z);
      cam.lookAt(focus);
      return;
    }
    const floor = this.canyon.floorY(z);
    y = clamp(y, floor + 0.35, this.canyon.height - 1.5);
    const b = this.canyon.bounds(clamp(z, 0, this.canyon.length), y);
    cam.position.set(clamp(x, b.left + 0.3, b.right - 0.3), y, clamp(z, 1, this.canyon.length - 1));
    cam.lookAt(focus);
  }
}
