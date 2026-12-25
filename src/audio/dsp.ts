/** What all voices share. */
export interface VoiceParams {
  rpm: number;
  /** 0..1 cylinder load. */
  effort: number;
  throttle: number;
  /** 0..1 of peak boost. */
  boost: number;
  cranking: boolean;
  burning: boolean;
  /** Playback speed of the cycle: 1 = real time. */
  timeScale: number;
  /** null = the engine's own muffler; 0 = open pipes, 1 = very quiet. */
  muffler: number | null;
  /** 0 = off, 0.35 = burble, 1 = loud pops. */
  crackle: number;
  exhaustLevel: number;
  intakeLevel: number;
  mechanicalLevel: number;
}

export const IDLE_PARAMS: VoiceParams = {
  rpm: 0, effort: 0, throttle: 0, boost: 0, cranking: false, burning: false, timeScale: 1,
  muffler: null, crackle: 0.35, exhaustLevel: 1, intakeLevel: 1, mechanicalLevel: 1,
};

/**
 * Damped mode of a pipe, chamber or casting. `struck` modes answer a click with a ring of the same
 * height; the others are band-pass filters with unit gain at their centre.
 */
export class Resonator {
  private readonly a1: number; private readonly a2: number; private readonly b: number; private readonly z: number;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(freq: number, decay: number, rate: number, struck = false) {
    const r = Math.exp(-1 / (decay * rate));
    const w = (2 * Math.PI * Math.min(freq, rate * 0.45)) / rate;
    this.a1 = 2 * r * Math.cos(w);
    this.a2 = -r * r;
    this.b = struck ? Math.sin(w) : (1 - r * r) / 2;
    this.z = struck ? 0 : 1;
  }
  run(x: number): number {
    const y = this.b * (x - this.z * this.x2) + this.a1 * this.y1 + this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x;
    this.y2 = this.y1; this.y1 = y;
    return y;
  }
}
