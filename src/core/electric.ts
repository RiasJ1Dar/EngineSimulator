/** Permanent-magnet motor: full torque from standstill, constant power above its base speed. */
import { DynoPoint } from './cycle';
import { Engine } from './engine';
import { EngineSpec } from './spec';

export const POLE_PAIRS = 4;
export const SLOTS = 48;

/** Rotor bore × stack length sets the torque; the inverter's voltage sets the speed where it starts to fade. */
export function motorTorque(s: EngineSpec, rpm: number): number {
  const rotor = (Math.PI / 4) * (s.bore / 1000) ** 2 * (s.stroke / 1000);
  const peak = 2 * 62000 * rotor;
  return peak * Math.min(1, s.tuned / Math.max(1, rpm)) * (1 - 0.12 * Math.max(0, rpm / s.redline) ** 3);
}

export class ElectricEngine extends Engine {
  constructor(spec: EngineSpec) {
    super(spec);
    this.dyno = Array.from({ length: 60 }, (_, i) => this.point((spec.redline * i) / 59));
    this.maxTorque = Math.max(...this.dyno.map((d) => d.torque));
    this.maxPower = Math.max(...this.dyno.map((d) => d.power));
  }
  private point(rpm: number): DynoPoint {
    const torque = motorTorque(this.spec, rpm);
    return { rpm, torque, power: (torque * rpm * Math.PI) / 30000 };
  }
  override get running(): boolean { return this.ignition; }
  override get effort(): number { return this.ignition ? Math.min(1, Math.abs(this.torque) / this.maxTorque) : 0; }
  override start(): void { this.ignition = true; }

  /** Currents of the three phases, -1..1. */
  phases(): number[] {
    const a = (this.angle * POLE_PAIRS * Math.PI) / 180;
    const amp = this.ignition ? 0.12 + 0.88 * this.effort : 0;
    return [0, 1, 2].map((k) => amp * Math.cos(a - (k * 2 * Math.PI) / 3));
  }

  protected override pullStep(dt: number): void {
    this.pull += dt;
    const x = Math.min(1, this.pull / 7);
    this.rpm = this.spec.redline * x;
    this.torque = motorTorque(this.spec, this.rpm);
    this.pulled.push(this.point(this.rpm));
    if (x >= 1) this.pull = -1;
  }
  protected override advance(dt: number): void {
    const { spec, rpm } = this;
    const full = motorTorque(spec, rpm);
    this.fuelCut = this.limiter && this.ignition && this.throttle > 0.1 && rpm > spec.redline * 0.995;
    // Lifting off turns the motor into a generator.
    const wanted = !this.ignition ? 0 : this.throttle > 0.01 ? full * this.throttle * (this.limiter ? Math.min(1, Math.max(0, (spec.redline - rpm) / (spec.redline * 0.02))) : Math.min(1, Math.max(0, (spec.redline * 1.2 - rpm) / 300))) : -full * 0.22 * Math.min(1, rpm / 600);
    this.torque += (wanted - this.torque) * Math.min(1, dt / 0.03);
    const drag = this.maxTorque * (0.004 * Math.min(1, rpm / 50) + 0.012 * (rpm / spec.redline) ** 2) * (this.ignition ? 1 : 4);
    const brake = this.load * this.maxTorque * 0.55 * (rpm / (spec.redline * 0.75)) ** 2;
    this.rpm = Math.max(0, rpm + (((this.torque - drag - brake) / spec.inertia) * dt * 30) / Math.PI);
    if (!this.ignition && this.rpm < 5) this.rpm = 0;
  }
}
