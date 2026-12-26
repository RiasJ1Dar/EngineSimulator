/**
 * Engine sound built from the cycle itself. Nothing is sampled: each cylinder releases its own
 * exhaust pulse at its own firing angle, the pulses run through header pipes of slightly different
 * length, a resonating exhaust pipe per bank and a muffler. The rhythm of a cross-plane V8, a V-twin
 * or a radial therefore comes out by itself, from the crankshaft.
 *
 * Runs inside an AudioWorklet and allocates nothing while rendering.
 */
import { IDLE_PARAMS, Resonator, VoiceParams } from './dsp';

export type { VoiceParams } from './dsp';

export interface VoiceSetup {
  /** Firing angle and exhaust bank (0/1) of every cylinder. */
  fire: number[];
  bank: number[];
  diesel: boolean;
  /** Degrees per cycle: 720 for four strokes, 360 for two. */
  period: number;
  /** Exhaust opening, exhaust closing, intake opening and closing, degrees after firing. */
  events: [number, number, number, number];
  /** Steam puffs up the chimney: no combustion, all rush. */
  steam: boolean;
  /** Nothing leaves the cylinder: only the machinery is heard. */
  sealed: boolean;
  /** Poppet valves clatter; ports in the wall do not. */
  valves: boolean;
  /** Turning wings cut the air. */
  propeller: number;
  /** Number of turbochargers; smaller ones spin faster and whistle higher. */
  turbos: number;
  blower: 'roots' | 'centrifugal' | 'twin' | null;
  dump: 'recirculate' | 'atmosphere' | 'none';
  fuelling: 'carb' | 'port' | 'direct';
  idle: number;
  knock: number;
  /** Litres per cylinder: bigger cylinders give longer, deeper pulses. */
  unitVolume: number;
  pipeLength: number;
  unequal: number;
  muffler: number;
  redline: number;
}

const TABLE = 2048;
const wrap = (x: number): number => (x >= 720 ? x - 720 * Math.floor(x / 720) : x < 0 ? x + 720 * Math.ceil(-x / 720) : x);

/** Exhaust flow of one cylinder over the 720° cycle, starting at exhaust valve opening. */
function pulseTable(rise: number, decay: number, push: number): Float32Array {
  const t = new Float32Array(TABLE + 1);
  for (let i = 0; i <= TABLE; i++) {
    const a = (i / TABLE) * 720;
    const stroke = a > 30 && a < 245 ? Math.sin((Math.PI * (a - 30)) / 215) ** 2 : 0;
    t[i] = (1 - Math.exp(-a / rise)) * Math.exp(-a / decay) + push * stroke;
  }
  return t;
}

/** One exhaust pipe: a delay line with an inverting, darkening reflection at the open end. */
class Pipe {
  private readonly buf: Float32Array;
  private pos = 0;
  private lp = 0;
  constructor(length: number, rate: number) {
    this.buf = new Float32Array(Math.max(8, Math.round(((2 * length) / 520) * rate)));
  }
  run(x: number, reflect: number, damp: number): number {
    this.lp += (this.buf[this.pos] - this.lp) * damp;
    const y = x - reflect * this.lp;
    this.buf[this.pos] = y;
    this.pos = this.pos + 1 === this.buf.length ? 0 : this.pos + 1;
    return y;
  }
}

export class EngineVoice {
  /** Called when unburnt fuel goes off in the exhaust, so that the picture can show a flame. */
  onCrackle: ((bank: number, strength: number) => void) | null = null;

  private readonly n: number;
  private readonly sharp: Float32Array;
  private readonly broad: Float32Array;
  private readonly delays: Float32Array;
  private readonly tone: Float32Array;
  private readonly gain: Float32Array;
  private readonly last: Float32Array;
  private readonly pipes: Pipe[];
  private readonly body: Resonator[][];
  private readonly intakeBody: Resonator[];
  private readonly ticks: Resonator[];
  private readonly knock: Resonator[];
  private phase = 0;
  private p: VoiceParams = { ...IDLE_PARAMS };
  private rpm = 0; private effort = 0; private throttle = 0; private boost = 0; private burn = 0; private crank = 0;
  private muffle = 0.5;
  private exhaustLevel = 1; private intakeLevel = 1; private mechanicalLevel = 1;
  private readonly lp1 = new Float32Array(2); private readonly lp2 = new Float32Array(2);
  private readonly dc = new Float32Array(2); private readonly dcIn = new Float32Array(2);
  private readonly hiss = new Float32Array(2);
  private readonly pop = new Float32Array(2); private readonly popDecay = new Float32Array(2);
  private popBudget = 0;
  private valveNoise = 0; private inHp = 0;
  private turboPhase = 0; private flutter = 0; private rush = 0; private wheel = 1; private blowOff = 0; private surge = 0; private surgePhase = 0; private surgeNoise = 0;
  private lobePhase = 0; private gearPhase = 0; private propPhase = 0; private needle = 0; private prevThrottle = 0; private boNoise = 0;
  private starterPhase = 0;
  private seed = 22222;
  private readonly level: number;
  /** Many cylinders knocking at once must not drown the exhaust. */
  private readonly crowd: number;

  constructor(private readonly setup: VoiceSetup, private readonly rate: number) {
    this.n = setup.fire.length;
    // Blowdown takes a roughly fixed time, so it spans more of the cycle at speed.
    const two = setup.period === 360;
    this.sharp = setup.steam ? pulseTable(14, 60, 0.1) : pulseTable(3, 20, two ? 0.05 : 0.16);
    this.broad = setup.steam ? pulseTable(18, 70, 0.1) : pulseTable(11, two ? 40 : 46, two ? 0.12 : 0.4);
    this.delays = new Float32Array(this.n);
    this.tone = new Float32Array(this.n);
    this.gain = new Float32Array(this.n).fill(1);
    this.last = new Float32Array(this.n);
    for (let i = 0; i < this.n; i++) {
      this.delays[i] = 0.0009 + setup.unequal * 0.0042 * this.random();
      this.tone[i] = 1 - setup.unequal * 0.3 * this.random();
      this.last[i] = wrap(-setup.fire[i]) % setup.period;
    }
    // Ship cylinders would ring below hearing; keep them in the audible bass.
    const size = Math.min(2.6, Math.cbrt(setup.unitVolume / 0.5));
    this.wheel = (0.85 + 0.15 * setup.turbos) / Math.max(0.8, size) ** 0.8;
    this.pipes = [0, 1].map((b) => new Pipe(setup.pipeLength * (1 + b * 0.037), rate));
    this.body = [0, 1].map((b) => [
      new Resonator((92 + b * 5) / size, 0.012, rate),
      new Resonator((215 + b * 11) / size, 0.007, rate),
      new Resonator((520 + b * 23) / size, 0.0035, rate),
    ]);
    this.intakeBody = [new Resonator(190 / size, 0.01, rate), new Resonator(430 / size, 0.005, rate)];
    this.ticks = [new Resonator(2700 / Math.sqrt(size), 0.0016, rate, true), new Resonator(4600 / Math.sqrt(size), 0.0011, rate, true)];
    this.knock = [new Resonator(840 / size, 0.004, rate, true), new Resonator(1750 / size, 0.0025, rate, true), new Resonator(3100 / size, 0.0014, rate, true)];
    this.crowd = Math.min(1, 2.2 / Math.sqrt(this.n * (setup.period === 360 ? 2 : 1)));
    this.level = (0.75 / Math.sqrt(Math.max(1, (this.n * (setup.period === 360 ? 1.6 : 1)) / 2))) * (setup.sealed ? 0.12 : 1);
  }

  set(p: Partial<VoiceParams>): void { Object.assign(this.p, p); }

  /** xorshift: cheap and repeatable. */
  private random(): number {
    this.seed ^= this.seed << 13; this.seed ^= this.seed >>> 17; this.seed ^= this.seed << 5;
    return (this.seed >>> 0) / 4294967296;
  }

  render(left: Float32Array, right: Float32Array): void {
    const { p, setup, rate, n } = this;
    const frames = left.length;
    const slow = 1 - Math.exp(-frames / (rate * 0.03));
    const muffleTarget = p.muffler ?? setup.muffler;
    this.muffle += (muffleTarget - this.muffle) * slow;
    this.exhaustLevel += (p.exhaustLevel - this.exhaustLevel) * slow;
    this.intakeLevel += (p.intakeLevel - this.intakeLevel) * slow;
    this.mechanicalLevel += (p.mechanicalLevel - this.mechanicalLevel) * slow;

    // Lifting off the pedal quickly dumps the boost.
    if (setup.turbos && this.prevThrottle - p.throttle > 0.25 && this.boost > 0.3) {
      if (setup.dump === 'none') { if (this.surge < 0.05) { this.surge = this.boost; this.surgePhase = 0; } }
      else this.blowOff = this.boost * (setup.dump === 'atmosphere' ? 2.1 : 0.3);
    }
    if (p.throttle > 0.3) this.surge = 0;
    this.prevThrottle += (p.throttle - this.prevThrottle) * Math.min(1, slow * 0.5);
    const [evo, evc, ivo, ivc] = setup.events;
    const { period } = setup;
    const open = ivc - ivo;
    const pops = p.crackle * (setup.fuelling === 'carb' ? 1.25 : 1);
    const overrun = p.crackle > 0 && !setup.diesel && !setup.steam && !setup.sealed && !p.burning && p.throttle < 0.08 && this.rpm > setup.redline * 0.42;
    this.popBudget = overrun ? this.popBudget + (1 - this.popBudget) * slow : this.popBudget * (1 - slow);

    const step = 1 / (rate * 0.012);
    const cut = 380 + 7800 * (1 - this.muffle) ** 2;
    const reflect = 0.62 - this.muffle * 0.3;
    for (let f = 0; f < frames; f++) {
      this.rpm += (p.rpm - this.rpm) * step;
      this.effort += (p.effort - this.effort) * step;
      this.throttle += (p.throttle - this.throttle) * step;
      this.boost += (p.boost - this.boost) * step * 0.4;
      this.burn += ((p.burning ? 1 : 0) - this.burn) * step;
      this.crank += ((p.cranking ? 1 : 0) - this.crank) * step;

      const degrees = (this.rpm * 6 * p.timeScale) / rate;
      this.phase = wrap(this.phase + degrees);
      const speed = Math.min(1, this.rpm / setup.redline);
      const alive = Math.min(1, this.rpm / (setup.idle * 0.16));
      const fast = Math.min(1, (degrees * rate) / (setup.redline * 6));
      // Motored engines still breathe, just quietly.
      const strength = (0.1 + this.burn * (0.26 + 0.74 * this.effort)) * alive * (setup.steam ? 1.5 : 1) * (1 - 0.72 * (1 - this.crowd) * (1 - speed));
      const white = this.random() * 2 - 1;

      let e0 = 0; let e1 = 0; let intake = 0; let tick = 0; let bang = 0;
      for (let i = 0; i < n; i++) {
        const q = wrap(this.phase - setup.fire[i]) % period;
        const before = this.last[i];
        this.last[i] = q;
        if (q < before) {
          // Firing TDC. No two burns are alike, least of all at idle.
          const spread = this.burn * (0.22 - 0.17 * this.effort);
          this.gain[i] = 1 - spread * this.random() * 1.6;
          bang += setup.steam || setup.sealed ? 0 : this.burn * (setup.diesel ? (1.25 - 0.5 * this.effort) * (0.5 + this.random()) : 0.1 + 0.16 * this.effort + setup.knock * this.effort * (0.6 + 1.8 * this.random()));
        }
        // Rods of a sealed engine knock softly as they change direction.
        if (setup.sealed && ((before < 90 && q >= 90) || (before < 270 && q >= 270))) tick += 0.5 + 0.7 * this.effort;
        // Direct injectors click just before firing.
        if (setup.fuelling === 'direct' && before < period - 60 && q >= period - 60) this.needle += 0.35 * this.burn;
        // Valves landing on their seats.
        if (setup.valves && ((before < evc && q >= evc) || (before < ivc && q >= ivc))) tick += 0.55 + 0.45 * this.random();
        if (before < evo && q >= evo && this.popBudget > 0.3 && this.random() < (0.05 + 0.17 * pops) * this.popBudget) {
          const b = setup.bank[i];
          const s = (0.35 + 0.65 * this.random()) * (0.45 + 0.55 * p.crackle);
          this.pop[b] = s;
          this.popDecay[b] = Math.exp(-1 / (rate * (0.003 + 0.006 * this.random())));
          this.onCrackle?.(b, s);
        }
        // Header length shifts each pulse by a fixed time, not a fixed angle.
        const a = wrap(q - evo - this.delays[i] * degrees * rate + 2 * period) % period;
        const x = (a / 720) * TABLE;
        const k = x | 0;
        const m = x - k;
        const s = this.sharp[k] + (this.sharp[k + 1] - this.sharp[k]) * m;
        const w = this.broad[k] + (this.broad[k + 1] - this.broad[k]) * m;
        const v = (s + (w - s) * fast) * this.gain[i] * this.tone[i];
        if (setup.bank[i]) e1 += v; else e0 += v;
        const c = q - ivo;
        if (c > 0 && c < open) intake -= Math.sin((Math.PI * c) / open) ** 2 * this.gain[i];
      }

      let l = 0; let r = 0;
      for (let b = 0; b < 2; b++) {
        const flow = (b ? e1 : e0) * strength;
        // Turbulence rides on the flow, so the hiss pulses together with the engine.
        this.hiss[b] += (white - this.hiss[b]) * (0.18 + 0.4 * speed);
        const rough = this.hiss[b] * flow * (setup.steam ? 1.9 : 0.22 + 0.5 * speed) * (b ? -1 : 1);
        let popped = 0;
        if (this.pop[b] > 0.001) {
          popped = this.pop[b] * (0.55 + 1.1 * white) * 2.4;
          this.pop[b] *= this.popDecay[b];
        }
        const x = flow + rough + popped;
        // Remove the steady flow: only pressure changes are heard.
        this.dc[b] += (x - this.dc[b]) * ((2 * Math.PI * 28) / rate);
        const tube = this.pipes[b].run(x - this.dc[b], reflect, 0.42);
        const driven = Math.tanh(tube * (0.9 + 1.3 * this.effort));
        const res = this.body[b];
        const chamber = res[0].run(driven) * 1.5 + res[1].run(driven) * 1.1 + res[2].run(driven) * 0.8 * (1 - this.muffle * 0.6);
        const mixed = driven * (0.75 - 0.45 * this.muffle) + chamber;
        const g = 1 - Math.exp((-2 * Math.PI * (cut * (0.45 + 0.55 * Math.max(this.effort, speed * 0.6)))) / rate);
        this.lp1[b] += (mixed - this.lp1[b]) * g;
        this.lp2[b] += (this.lp1[b] - this.lp2[b]) * Math.min(1, g * 1.6);
        const out = this.lp2[b] * this.level * this.exhaustLevel * (1.15 - 0.45 * this.muffle) * (0.85 + 0.35 * speed) * (1 + 1.6 * (1 - this.crowd));
        l += out * (b ? 0.62 : 1);
        r += out * (b ? 1 : 0.62);
      }

      // Intake roar: opens up with the throttle.
      this.inHp += (intake - this.inHp) * ((2 * Math.PI * 45) / rate);
      const suck = (intake - this.inHp) * (1 + 0.35 * white * speed) * alive;
      const roar = (this.intakeBody[0].run(suck) * 1.5 + this.intakeBody[1].run(suck)) * (0.05 + (setup.fuelling === 'carb' ? 0.85 : 0.6) * this.throttle) * this.level * this.intakeLevel;

      // Valve gear and combustion knock.
      this.valveNoise = this.valveNoise * 0.93 + tick * 0.5;
      const hit = tick * 0.6 + this.needle + this.valveNoise * white * 0.4;
      this.needle = 0;
      const valves = (this.ticks[0].run(hit) + this.ticks[1].run(hit) * 0.7) * (0.9 + (setup.diesel ? 0.2 : 1.4) * speed) * alive;
      const thump = bang * (1 + white * 0.5);
      const knock = (this.knock[0].run(thump) * 3 + this.knock[1].run(thump) * 4 + this.knock[2].run(thump) * 3) * (setup.diesel ? 0.2 : 0.16) * this.crowd * this.crowd ** 0.5;
      let mech = (valves * 0.16 + knock) * this.mechanicalLevel * 0.9;

      if (setup.turbos) {
        // Air rushing through the wheel around the note of its blades, not a clean beep; big wheels sing lower.
        this.flutter += (white - this.flutter) * 0.002;
        this.rush += (white - this.rush) * 0.12;
        this.turboPhase += (2 * Math.PI * (900 + 3100 * this.boost) * this.wheel * (1 + 1.2 * this.flutter)) / rate;
        if (this.turboPhase > 6.283185) this.turboPhase -= 6.283185;
        mech += Math.sin(this.turboPhase) * this.boost * this.boost * (0.006 + 0.075 * this.rush) * this.intakeLevel;
        if (this.blowOff > 0.001) {
          this.boNoise += (white - this.boNoise) * 0.35;
          mech += (white - this.boNoise) * this.blowOff * 0.2 * this.intakeLevel;
          this.blowOff *= 1 - 5.5 / rate;
        }
        if (this.surge > 0.03) {
          // Stu-tu-tu: each kick of air back through the wheel is a short chirping puff.
          this.surgePhase += (11 + 15 * this.surge) / rate;
          const t = this.surgePhase % 1;
          const puff = Math.exp(-t * 7) * (1 - Math.exp(-t * 60));
          this.surgeNoise += (white - this.surgeNoise) * (0.12 + 0.2 * this.surge);
          mech += (this.surgeNoise * 0.75 + Math.sin(this.turboPhase * 0.35) * 0.16) * puff * this.surge * 2.3 * this.intakeLevel;
          this.surge *= 1 - 1.7 / rate;
        }
      }
      if (setup.blower) {
        // Three lobes on two rotors at twice crank speed: the howl of a Roots; a centrifugal sings through its gears.
        const turn = (this.rpm / 60 / rate) * 6.283185 * p.timeScale;
        const load = (0.25 + 0.75 * this.effort) * alive * this.intakeLevel;
        if (setup.blower !== 'centrifugal') {
          this.lobePhase = (this.lobePhase + turn * 12) % 6.283185;
          const w = Math.sin(this.lobePhase);
          mech += (w + 0.5 * Math.sin(this.lobePhase * 2) + 0.3 * w * w * w) * 0.055 * load * (0.3 + 0.7 * speed);
        } else {
          this.gearPhase = (this.gearPhase + turn * 31) % 6.283185;
          mech += (Math.sin(this.gearPhase) + 0.35 * Math.sin(this.gearPhase * 2)) * 0.035 * load * speed;
        }
      }
      if (setup.propeller) {
        this.propPhase = (this.propPhase + (this.rpm / 60 / rate) * 6.283185 * p.timeScale * setup.propeller) % 6.283185;
        const w = Math.max(0, Math.sin(this.propPhase));
        mech += (w * w * w - 0.21) * 0.24 * speed * alive * this.exhaustLevel + this.hiss[0] * w * 0.12 * speed;
      }
      if (this.crank > 0.002) {
        this.starterPhase += (2 * Math.PI * (210 + this.rpm * 1.5)) / rate;
        if (this.starterPhase > 6.283185) this.starterPhase -= 6.283185;
        const s = Math.sin(this.starterPhase);
        mech += (s + 0.6 * Math.sin(this.starterPhase * 2) + 0.35 * s * s * s + white * 0.25) * this.crank * 0.075 * this.mechanicalLevel;
      }

      if (setup.sealed) mech = mech * 4.5 + this.hiss[0] * (0.012 + 0.03 * this.effort) * this.burn;
      const centre = roar + mech;
      left[f] = Math.tanh((l + centre) * 0.8);
      right[f] = Math.tanh((r + centre) * 0.8);
      // A last DC guard keeps the soft clipping symmetric.
      this.dcIn[0] += (left[f] - this.dcIn[0]) * 0.0012; left[f] -= this.dcIn[0];
      this.dcIn[1] += (right[f] - this.dcIn[1]) * 0.0012; right[f] -= this.dcIn[1];
    }
  }
}
