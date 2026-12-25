/** Engines without cylinders: a gas path whose speed follows the fuel and whose thrust follows the speed. */
import { ATM, DynoPoint } from './cycle';
import { Engine } from './engine';
import { EngineSpec, JetKind } from './spec';

export type StationKey = 'inlet' | 'fan' | 'compressor' | 'combustor' | 'turbine' | 'afterburner' | 'nozzle' | 'valves' | 'tube' | 'shock' | 'diffuser' | 'pumps' | 'chamber' | 'throat';
export interface Station { key: StationKey; pressure: number; temperature: number }

interface Traits {
  /** Thrust in kN of the reference engine, and the bore (mm) and pressure ratio it has. */
  thrust: number; bore: number; ratio: number;
  /** Exponent of thrust against speed. */
  rise: number;
  /** Mean speed of the jet, m/s: half of it times thrust is the power of the jet. */
  jet: number;
  /** °C at idle and at full power. */
  heat: [number, number];
  /** Seconds to follow the lever when slow, and when fast. */
  lag: [number, number];
}
const TRAITS: Record<JetKind, Traits> = {
  turbofan: { thrust: 160, bore: 1980, ratio: 40, rise: 2.1, jet: 290, heat: [550, 1600], lag: [2.6, 0.9] },
  turbojet: { thrust: 53, bore: 820, ratio: 13, rise: 2.6, jet: 900, heat: [500, 950], lag: [2.2, 0.7] },
  turboprop: { thrust: 30, bore: 500, ratio: 12, rise: 1.6, jet: 160, heat: [500, 1050], lag: [1.8, 0.7] },
  pulsejet: { thrust: 3, bore: 550, ratio: 2.2, rise: 1.8, jet: 380, heat: [600, 900], lag: [0.5, 0.3] },
  ramjet: { thrust: 60, bore: 750, ratio: 25, rise: 1.7, jet: 1100, heat: [900, 2000], lag: [1.2, 0.9] },
  rocket: { thrust: 850, bore: 920, ratio: 97, rise: 1.5, jet: 2800, heat: [2600, 3300], lag: [0.7, 0.35] },
};
const traits = (s: EngineSpec): Traits => TRAITS[s.layout as JetKind];

export function thrustAt(spec: EngineSpec, rpm: number): number {
  const q = traits(spec);
  return q.thrust * (spec.bore / q.bore) ** 2 * (0.7 + 0.3 * Math.sqrt(spec.compression / q.ratio)) * Math.min(1.2, rpm / spec.redline) ** q.rise * (spec.breathing ?? 1);
}

export class JetEngine extends Engine {
  /** Hottest gas, °C. */
  heat = 20;
  /** High-pressure spool, a fraction of its maximum. */
  core = 0;
  /** 0..1 reheat behind the turbine. */
  reheat = 0;

  constructor(spec: EngineSpec) {
    super(spec);
    // For a jet "torque" is thrust in kN and "power" the power of the jet itself, kW.
    this.dyno = Array.from({ length: 60 }, (_, i) => this.point(spec.idle + ((spec.redline - spec.idle) * i) / 59));
    this.maxTorque = this.dyno[59].torque;
    this.maxPower = this.dyno[59].power;
  }
  /** Only a plain turbojet has room behind the turbine for it. */
  get hasReheat(): boolean { return this.spec.layout === 'turbojet'; }

  private point(rpm: number): DynoPoint {
    const torque = thrustAt(this.spec, rpm);
    return { rpm, torque, power: (torque * traits(this.spec).jet) / 2 };
  }
  override get power(): number { return this.point(this.rpm).power * (1 + 0.8 * this.reheat); }
  override get effort(): number { return this.ignition ? Math.max(0, Math.min(1, (this.rpm - this.spec.idle * 0.8) / (this.spec.redline - this.spec.idle * 0.8))) : 0; }

  /** Pressure (bar) and temperature (°C) along the engine. */
  stations(): Station[] {
    const { spec } = this;
    const n = Math.min(1.1, this.core);
    const pr = 1 + (spec.compression - 1) * n ** 2.4;
    const cold = (ratio: number) => 288 * Math.max(1, ratio) ** 0.31 - 273;
    const hot = Math.max(cold(pr), this.heat);
    const at = (key: StationKey, pressure: number, temperature: number): Station => ({ key, pressure, temperature });
    switch (spec.layout) {
      case 'rocket': return [at('pumps', pr * 1.6, 20), at('chamber', pr, this.heat), at('throat', 1 + (pr - 1) * 0.56, this.heat * 0.88), at('nozzle', Math.max(0.6, pr / 160), this.heat * 0.42)];
      case 'ramjet': return [at('inlet', 0.3, -50), at('shock', 0.3 + (pr - 0.3) * 0.5, cold(pr * 0.5)), at('diffuser', pr, cold(pr)), at('combustor', pr * 0.93, hot), at('nozzle', 0.5, hot * 0.5)];
      case 'pulsejet': { const beat = this.beat(); return [at('valves', 1 - 0.25 * beat, 15), at('chamber', 1 + (pr - 1) * Math.max(-0.3, beat), 200 + (this.heat - 200) * n), at('tube', 1 + (pr - 1) * 0.4 * Math.max(-0.4, beat), this.heat * 0.8 * n + 15), at('nozzle', 1, this.heat * 0.7 * n + 15)]; }
      default: {
        const fan = spec.layout === 'turbofan' ? 1 + 0.6 * (this.rpm / spec.redline) ** 2 : 1;
        const list = [at('inlet', 1, 15)];
        if (spec.layout === 'turbofan') list.push(at('fan', fan, cold(fan)));
        list.push(at('compressor', pr, cold(pr)), at('combustor', pr * 0.95, hot), at('turbine', Math.max(1.05, pr * 0.22), 20 + (hot - 20) * 0.6));
        if (this.hasReheat) list.push(at('afterburner', Math.max(1.03, pr * 0.2), 20 + (hot - 20) * 0.58 + this.reheat * 1100));
        list.push(at('nozzle', 1, 20 + (hot - 20) * 0.45 + this.reheat * 850));
        return list;
      }
    }
  }
  /** Pressure wave in a pulsejet, -1..1, once per "revolution". */
  beat(): number { return Math.cos((this.angle * Math.PI) / 180) * Math.min(1, this.core * 1.4); }

  protected override pullStep(dt: number): void {
    const { spec } = this;
    this.pull += dt;
    const x = Math.min(1, this.pull / 9);
    this.rpm = spec.idle + (spec.redline - spec.idle) * x;
    this.core = 0.55 + 0.45 * x;
    this.torque = thrustAt(spec, this.rpm);
    const [low, high] = traits(spec).heat;
    this.heat = low + (high - low) * x;
    if (this.pull > 0.1) this.pulled.push(this.point(this.rpm));
    if (x >= 1) this.pull = -1;
  }

  protected override advance(dt: number): void {
    const { spec } = this;
    const { lag, heat } = traits(spec);
    this.cranking = Math.max(0, this.cranking - dt);
    this.fuelCut = false;
    const goal = this.ignition ? spec.idle + (spec.redline - spec.idle) * Math.min(1, this.throttle / (this.hasReheat ? 0.9 : 1)) ** 0.8 : 0;
    // Heavy spools: slow away from idle, quicker once there is airflow.
    const n = this.rpm / spec.redline;
    const pace = goal > this.rpm ? lag[0] + (lag[1] - lag[0]) * Math.min(1, n * 1.4) : this.ignition ? lag[1] * 1.6 : lag[0] * 1.6;
    this.rpm += (goal - this.rpm) * Math.min(1, dt / pace);
    if (!this.ignition && this.rpm < spec.idle * 0.02) this.rpm = 0;
    const core = this.ignition ? 0.55 + 0.45 * Math.max(0, (this.rpm - spec.idle) / (spec.redline - spec.idle)) : 0;
    this.core += (core * Math.min(1, 0.25 + (this.rpm / spec.idle) * 0.75) - this.core) * Math.min(1, dt / (this.ignition ? pace * 0.6 : 3));
    const burning = this.ignition && this.rpm > spec.idle * 0.25;
    // Extra fuel runs ahead of the airflow, so the gas gets hottest while the engine spools up.
    const rush = Math.max(0, goal - this.rpm) / spec.redline;
    this.heat += ((burning ? heat[0] + (heat[1] - heat[0]) * (this.effort + rush * 0.25) : 20) - this.heat) * Math.min(1, dt / (burning ? 0.5 : 5));
    const lit = this.hasReheat && burning && this.throttle > 0.92 && n > 0.88;
    this.reheat += ((lit ? 1 : 0) - this.reheat) * Math.min(1, dt / 0.35);
    this.torque = thrustAt(spec, this.rpm) * (1 + 0.5 * this.reheat);
    this.manifold = ATM;
  }
}
