// Generated ambient desert wind + gentle cave stream murmur (starts only after deliberate click).
export class CanyonAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private windGain: GainNode | null = null;
  private streamGain: GainNode | null = null;
  private running = false;

  get isPlaying(): boolean {
    return this.running;
  }

  async toggle(): Promise<boolean> {
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return false;
      this.ctx = new Ctx();
      this.buildGraph(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    this.running = !this.running;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.running ? 0.34 : 0.0, this.ctx.currentTime, 0.25);
    }
    return this.running;
  }

  update(wind: number, streamProximity: number): void {
    if (!this.ctx || !this.running) return;
    const now = this.ctx.currentTime;
    this.windGain?.gain.setTargetAtTime(0.08 + wind * 0.26, now, 0.2);
    this.streamGain?.gain.setTargetAtTime(0.05 + streamProximity * 0.28, now, 0.25);
  }

  private buildGraph(ctx: AudioContext): void {
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + w * 0.029;
        b1 = 0.985 * b1 + w * 0.032;
        b2 = 0.950 * b2 + w * 0.048;
        data[i] = (b0 + b1 + b2 + w * 0.04) * 0.6;
      }
    }

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);
    this.master = master;

    // Soft resonant canyon wind
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 280;
    windFilter.Q.value = 2.4;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.16;
    windSrc.connect(windFilter).connect(windGain).connect(master);
    windSrc.start();
    this.windGain = windGain;

    // Gentle echoing cave stream murmur
    const streamSrc = ctx.createBufferSource();
    streamSrc.buffer = buf;
    streamSrc.loop = true;
    const streamFilter = ctx.createBiquadFilter();
    streamFilter.type = 'bandpass';
    streamFilter.frequency.value = 920;
    streamFilter.Q.value = 0.9;
    const streamGain = ctx.createGain();
    streamGain.gain.value = 0.18;
    streamSrc.connect(streamFilter).connect(streamGain).connect(master);
    streamSrc.start();
    this.streamGain = streamGain;
  }

  dispose(): void {
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.running = false;
  }
}
