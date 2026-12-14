// Generated ambience: gusting wind through the slot plus a soft rock echo.
// Nothing is created until start() runs from a user's click.

type Ctx = AudioContext;

function noiseBuffer(ctx: Ctx, seconds: number, brown: boolean): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
  }
  return buf;
}

/** Impulse response of a narrow sandstone corridor: a few slap-backs, then a dark tail. */
export function slotImpulse(ctx: Ctx, seconds = 2.6): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / ctx.sampleRate;
      lp += (Math.random() * 2 - 1 - lp) * 0.18; // darken the tail
      d[i] = lp * Math.exp(-t * 2.6) * 0.6;
    }
    for (const [time, gain] of [[0.045, 0.5], [0.11, 0.32], [0.19, 0.22], [0.31, 0.14], [0.47, 0.08]]) {
      const at = Math.floor((time + c * 0.007) * ctx.sampleRate);
      for (let k = 0; k < 90; k++) d[at + k] += (Math.random() * 2 - 1) * gain * Math.exp(-k / 18);
    }
  }
  return buf;
}

export class CanyonAudio {
  private ctx: Ctx | null = null;
  private master: GainNode | null = null;
  private windGain: GainNode | null = null;
  private band: BiquadFilterNode | null = null;
  private whistle: BiquadFilterNode | null = null;
  private whistleGain: GainNode | null = null;
  private wind = 0.4;
  private timer = 0;
  running = false;

  get started() { return this.ctx !== null; }

  async start(): Promise<void> {
    if (!this.ctx) this.build();
    const ctx = this.ctx!;
    if (ctx.state === 'suspended') await ctx.resume();
    this.master!.gain.cancelScheduledValues(ctx.currentTime);
    this.master!.gain.setTargetAtTime(0.85, ctx.currentTime, 0.8);
    this.running = true;
    this.schedule();
  }

  async stop(): Promise<void> {
    if (!this.ctx || !this.master) return;
    this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.25);
    this.running = false;
    window.clearTimeout(this.timer);
  }

  async toggle(): Promise<boolean> {
    if (this.running) await this.stop(); else await this.start();
    return this.running;
  }

  setWind(v: number) {
    this.wind = v;
    if (!this.ctx || !this.windGain || !this.band) return;
    const t = this.ctx.currentTime;
    this.windGain.gain.setTargetAtTime(0.12 + v * 0.75, t, 0.4);
    this.band.frequency.setTargetAtTime(260 + v * 520, t, 0.6);
  }

  private build() {
    const Ctor: typeof AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctor();
    this.ctx = ctx;
    const master = ctx.createGain(); master.gain.value = 0; this.master = master;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -18; comp.ratio.value = 3;
    master.connect(comp).connect(ctx.destination);

    const reverb = ctx.createConvolver(); reverb.buffer = slotImpulse(ctx);
    const wet = ctx.createGain(); wet.gain.value = 0.55;
    const dry = ctx.createGain(); dry.gain.value = 0.7;
    reverb.connect(wet).connect(master);
    dry.connect(master);

    // Broadband wind, band-passed and swept by gusts.
    const src = ctx.createBufferSource(); src.buffer = noiseBuffer(ctx, 6, false); src.loop = true;
    const band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.Q.value = 0.7; this.band = band;
    const windGain = ctx.createGain(); this.windGain = windGain;
    src.connect(band).connect(windGain);
    windGain.connect(dry); windGain.connect(reverb);

    // Low rumble of air moving through the corridor.
    const rumble = ctx.createBufferSource(); rumble.buffer = noiseBuffer(ctx, 5, true); rumble.loop = true;
    const low = ctx.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 140;
    const rumbleGain = ctx.createGain(); rumbleGain.gain.value = 0.35;
    rumble.connect(low).connect(rumbleGain).connect(dry);
    rumbleGain.connect(reverb);

    // A faint resonant whistle over the crack, mostly in the echo.
    const hiss = ctx.createBufferSource(); hiss.buffer = noiseBuffer(ctx, 4, false); hiss.loop = true;
    const whistle = ctx.createBiquadFilter(); whistle.type = 'bandpass'; whistle.Q.value = 18; whistle.frequency.value = 900; this.whistle = whistle;
    const whistleGain = ctx.createGain(); whistleGain.gain.value = 0; this.whistleGain = whistleGain;
    hiss.connect(whistle).connect(whistleGain).connect(reverb);

    src.start(); rumble.start(); hiss.start();
    this.setWind(this.wind);
  }

  /** Random gusts, re-scheduled every few seconds. */
  private schedule() {
    if (!this.running || !this.ctx || !this.windGain || !this.band || !this.whistle || !this.whistleGain) return;
    const t = this.ctx.currentTime, v = this.wind;
    const gust = Math.random();
    const peak = 0.12 + v * (0.5 + gust * 0.6);
    this.windGain.gain.setTargetAtTime(peak, t, 0.9 + Math.random());
    this.band.frequency.setTargetAtTime(220 + v * 420 + gust * 380, t, 1.1);
    this.whistle.frequency.setTargetAtTime(650 + Math.random() * 700, t, 1.5);
    this.whistleGain.gain.setTargetAtTime(gust > 0.7 ? 0.05 * v : 0.0, t, 0.8);
    this.timer = window.setTimeout(() => this.schedule(), 2200 + Math.random() * 2600);
  }
}
