/** Sound of engines without cylinders: rushing gas, blade tones, a pulsing tube, a motor's inverter. */
import type { VoiceParams } from './voice';
import { IDLE_PARAMS, Resonator } from './dsp';

export type FlowKind = 'turbofan' | 'turbojet' | 'turboprop' | 'pulsejet' | 'ramjet' | 'rocket' | 'electric' | 'mains';
export interface FlowSetup { flow: FlowKind; redline: number }

interface Mix { rumble: number; roar: number; hiss: number; whine: number; /** Blades that sing, and gear between the shown speed and theirs. */ blades: number; gear: number; body: number }
const MIX: Record<Exclude<FlowKind, 'electric' | 'mains'>, Mix> = {
  turbofan: { rumble: 0.5, roar: 0.3, hiss: 0.1, whine: 0.075, blades: 22, gear: 1, body: 90 },
  turbojet: { rumble: 0.6, roar: 0.7, hiss: 0.25, whine: 0.06, blades: 17, gear: 0.9, body: 160 },
  turboprop: { rumble: 0.3, roar: 0.22, hiss: 0.12, whine: 0.07, blades: 18, gear: 0.5, body: 140 },
  pulsejet: { rumble: 0.25, roar: 0.35, hiss: 0.05, whine: 0, blades: 0, gear: 0, body: 120 },
  ramjet: { rumble: 0.7, roar: 0.9, hiss: 0.3, whine: 0, blades: 0, gear: 0, body: 110 },
  rocket: { rumble: 1.5, roar: 0.75, hiss: 0.12, whine: 0.018, blades: 7, gear: 1, body: 48 },
};

export class FlowVoice {
  onCrackle: ((bank: number, strength: number) => void) | null = null;
  private p: VoiceParams = { ...IDLE_PARAMS };
  private rpm = 0; private effort = 0; private burn = 0;
  private seed = 9371;
  private readonly low = new Float32Array(2); private readonly low2 = new Float32Array(2); private readonly mid = new Float32Array(2);
  private readonly body: Resonator[];
  private readonly tube: Resonator[];
  private readonly dc = new Float32Array(2);
  private phase = 0; private phase2 = 0; private prop = 0; private pulse = 0; private crackle = 0; private slow = 0;

  constructor(private readonly setup: FlowSetup, private readonly rate: number) {
    const f = setup.flow === 'electric' || setup.flow === 'mains' ? 300 : MIX[setup.flow].body;
    this.body = [0, 1].map((b) => new Resonator(f * (1 + b * 0.07), 0.01, rate));
    this.tube = [0, 1].map((b) => new Resonator(118 * (1 + b * 2.02), 0.009, rate));
  }
  set(p: Partial<VoiceParams>): void { Object.assign(this.p, p); }
  private random(): number {
    this.seed ^= this.seed << 13; this.seed ^= this.seed >>> 17; this.seed ^= this.seed << 5;
    return (this.seed >>> 0) / 4294967296;
  }

  render(left: Float32Array, right: Float32Array): void {
    if (this.setup.flow === 'electric') this.motor(left, right); else if (this.setup.flow === 'mains') this.mains(left, right); else this.gas(left, right, MIX[this.setup.flow]);
  }

  private follow(k: number): void {
    this.rpm += (this.p.rpm - this.rpm) * k;
    this.effort += (this.p.effort - this.effort) * k;
    this.burn += ((this.p.burning ? 1 : 0) - this.burn) * k;
  }

  private gas(left: Float32Array, right: Float32Array, m: Mix): void {
    const { p, rate, setup } = this;
    const k = 1 / (rate * 0.03);
    const tau = 2 * Math.PI;
    const out = [left, right];
    const scale = p.timeScale;
    for (let f = 0; f < left.length; f++) {
      this.follow(k);
      const n = Math.min(1.15, this.rpm / setup.redline);
      const jet = n * n * (0.25 + 0.75 * this.burn);
      // Slow swell so that the roar never sounds like a loop.
      this.slow += (this.random() * 2 - 1 - this.slow) * 0.0004;
      const swell = 1 + this.slow * 9;
      const tip = (this.rpm / 60) * m.blades * m.gear;
      this.phase = (this.phase + (tau * Math.min(tip, 9000)) / rate) % tau;
      this.phase2 = (this.phase2 + (tau * Math.min(tip * 1.62, 11000)) / rate) % tau;
      const shaft = (this.rpm / 60 / rate) * tau;
      this.prop += setup.flow === 'turboprop' ? shaft * 0.0655 * 4 : shaft;
      let whine = (Math.sin(this.phase) + 0.5 * Math.sin(this.phase2) + 0.22 * Math.sin(this.phase * 2)) * m.whine * Math.min(1, n * 1.6) * (1 - 0.35 * this.effort) * p.mechanicalLevel;
      if (setup.flow === 'turbofan') {
        // Shock waves off the fan tips at full power: a saw at shaft speed.
        const saw = Math.max(0, n - 0.78) * 4;
        whine += (((this.prop * 3) % tau) / Math.PI - 1) * 0.035 * saw + Math.sin(this.prop * 7 + Math.sin(this.prop)) * 0.03 * saw;
      }
      let beat = 0;
      if (setup.flow === 'pulsejet') {
        this.pulse += (this.rpm * scale) / 60 / rate;
        if (this.pulse >= 1) { this.pulse -= 1; }
        const t = this.pulse;
        beat = this.burn * (Math.exp(-t * 9) * (1 - Math.exp(-t * 90)) * 2.6 - 0.27) * (0.5 + 0.5 * n);
      }
      if (setup.flow === 'turboprop') beat = Math.sin(this.prop) * 0.16 * n + Math.sin(this.prop * 2) * 0.09 * n + Math.sin(this.prop * 3) * 0.04 * n;
      // Steep pressure fronts of a very loud jet tear at the air.
      const loud = setup.flow === 'rocket' ? 0.9 : setup.flow === 'turbojet' ? p.boost : 0;
      if (loud > 0.1 && this.random() < (34 * loud * jet) / rate) this.crackle = (0.4 + 0.6 * this.random()) * loud;
      this.crackle *= 1 - 260 / rate;
      for (let b = 0; b < 2; b++) {
        const white = this.random() * 2 - 1;
        const reheat = setup.flow === 'turbojet' ? 1 + 0.9 * p.boost : 1;
        this.low[b] += (white - this.low[b]) * 0.011 * (1 + n);
        this.low2[b] += (this.low[b] - this.low2[b]) * 0.012;
        this.mid[b] += (white - this.mid[b]) * (0.05 + 0.13 * n);
        const rough = this.body[b].run(this.mid[b]) * 3;
        let x = (this.low2[b] * 15 * m.rumble + rough * m.roar + this.mid[b] * m.roar * 0.42) * jet * swell * reheat;
        x += (white - this.mid[b]) * m.hiss * n * 0.32;
        x += this.crackle * white * 0.9;
        if (setup.flow === 'pulsejet') x += (beat * (1 + white * 0.35) + this.tube[b].run(beat + white * 0.2 * this.burn) * 1.6) * (0.36 + 0.3 * this.effort);
        else x += beat;
        const y = Math.tanh((x * p.exhaustLevel * 0.85 + whine) * 1.05);
        this.dc[b] += (y - this.dc[b]) * 0.0012;
        out[b][f] = Math.max(-1, Math.min(1, y - this.dc[b]));
      }
    }
  }

  /** Magnetic hum of the poles and slots, the inverter's carrier with its sidebands, a little gear and wind. */
  /** Factory motor: the core hums at twice the supply frequency, the slots sing and the fan blows. */
  private mains(left: Float32Array, right: Float32Array): void {
    const { p, rate, setup } = this;
    const k = 1 / (rate * 0.02);
    const tau = 2 * Math.PI;
    for (let f = 0; f < left.length; f++) {
      this.follow(k);
      const turn = this.rpm / 60;
      const n = Math.min(1.2, this.rpm / setup.redline);
      this.phase = (this.phase + (tau * turn * 2) / rate) % (tau * 4);
      this.prop = (this.prop + (tau * turn * 28) / rate) % tau;
      this.phase2 = (this.phase2 + (tau * turn * 7) / rate) % tau;
      const pull = (0.35 + 0.65 * this.effort) * this.burn;
      const e = this.phase;
      const hum = (Math.sin(e * 2) * 0.12 + Math.sin(e * 4) * 0.085 + Math.sin(e * 6) * 0.05 + Math.sin(e * 12) * 0.02) * pull * Math.min(1, turn / 2);
      const slots = Math.sin(this.prop + 0.6 * Math.sin(e * 2)) * 0.03 * pull * n;
      this.mid[0] += ((this.random() * 2 - 1) - this.mid[0]) * 0.16;
      const wind = this.mid[0] * n * n * 0.42 * (1 + 0.35 * Math.sin(this.phase2));
      const y = hum * p.exhaustLevel * 1.7 + slots * p.mechanicalLevel + wind * p.intakeLevel;
      left[f] = Math.tanh(y * 1.2); right[f] = Math.tanh((y - wind * p.intakeLevel * 0.5) * 1.2);
    }
  }
  private motor(left: Float32Array, right: Float32Array): void {
    const { p, rate, setup } = this;
    const k = 1 / (rate * 0.02);
    const tau = 2 * Math.PI;
    for (let f = 0; f < left.length; f++) {
      this.follow(k);
      const n = Math.min(1.2, this.rpm / setup.redline);
      const turn = this.rpm / 60;
      this.phase = (this.phase + (tau * turn * 4) / rate) % (tau * 4);
      // The carrier steps up with speed, as traction inverters do.
      const carrier = 1400 + 2600 * Math.min(1, n * 1.8) + 5200 * Math.max(0, n - 0.55);
      this.phase2 = (this.phase2 + (tau * carrier) / rate) % tau;
      this.prop = (this.prop + (tau * Math.min(9500, turn * 23)) / rate) % tau;
      const e = this.phase;
      const pull = 0.12 + 0.88 * this.effort;
      const hum = Math.sin(e * 2) * 0.05 + Math.sin(e * 6) * 0.09 + Math.sin(e * 12) * 0.045;
      const pwm = (Math.sin(this.phase2 + 2 * Math.sin(e * 2)) * 0.035 + Math.sin(this.phase2 * 2 + Math.sin(e)) * 0.014) * this.burn;
      const gear = Math.sin(this.prop + 0.4 * Math.sin(this.phase)) * 0.06 * Math.min(1, n * 5);
      const white = this.random() * 2 - 1;
      this.mid[0] += (white - this.mid[0]) * 0.12;
      const wind = this.mid[0] * n * n * 0.16;
      const alive = Math.min(1, turn / 2);
      const y = hum * pull * alive * p.exhaustLevel * 1.6 + pwm * pull * p.mechanicalLevel + gear * (0.4 + 0.6 * pull) * p.mechanicalLevel + wind * p.intakeLevel;
      left[f] = Math.tanh(y * 1.15); right[f] = Math.tanh((y - wind * p.intakeLevel * 0.6) * 1.15);
    }
  }
}
