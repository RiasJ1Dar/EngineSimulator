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

  /** Where the supply stands in its cycle, degrees. */
  get phaseAngle(): number { return this.angle * POLE_PAIRS; }
  /** Currents of the three phases, -1..1. */
  phases(): number[] {
    const a = (this.phaseAngle * Math.PI) / 180;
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
    const brake = this.drive ? 0 : this.load * this.maxTorque * 0.55 * (rpm / (spec.redline * 0.75)) ** 2;
    const net = this.torque - drag;
    const road = this.drive ? this.drive.couple(dt, this, (rpm * Math.PI) / 30, net, spec.inertia, this.throttle) : 0;
    this.rpm = Math.max(0, rpm + (((net - brake - road) / spec.inertia) * dt * 30) / Math.PI);
    if (!this.ignition && this.rpm < 5) this.rpm = 0;
  }
}

export const CAGE_POLE_PAIRS = 2;
export const CAGE_SLOTS = 36;
/** Slip at which an induction motor pulls hardest, as a share of the field's full speed. */
const KNEE = 0.16;

/** Squirrel-cage motor: the field always runs a little ahead, and only that slip makes torque. */
export class InductionEngine extends ElectricEngine {
  /** Speed of the turning field, rpm: the pedal is the frequency of the supply. */
  field = 0;
  /** Degrees the field has turned on screen. */
  fieldAngle = 0;
  private readonly breakdown: number;

  constructor(spec: EngineSpec) {
    super(spec);
    this.breakdown = motorTorque({ ...spec, tuned: spec.redline }, 0) * 0.46;
    this.dyno = Array.from({ length: 60 }, (_, i) => this.at((spec.redline * i) / 59));
    this.maxTorque = Math.max(...this.dyno.map((d) => d.torque));
    this.maxPower = Math.max(...this.dyno.map((d) => d.power));
  }
  /** Kloss: torque against slip for a field turning at `field`. */
  private grip(field: number, rpm: number): number {
    const s = (field - rpm) / (this.spec.redline * KNEE);
    return Math.abs(s) < 1e-6 ? 0 : (2 * this.breakdown) / (s + 1 / s);
  }
  private at(rpm: number): DynoPoint {
    const torque = this.grip(this.spec.redline, rpm);
    return { rpm, torque, power: (torque * rpm * Math.PI) / 30000 };
  }
  /** 0..1: how far the rotor falls behind the field. */
  get slip(): number { return this.field > 1 ? Math.max(0, (this.field - this.rpm) / this.field) : 0; }
  override get phaseAngle(): number { return this.fieldAngle * CAGE_POLE_PAIRS; }

  override step(dt: number, timeScale = 1): void {
    super.step(dt, timeScale);
    this.fieldAngle = (this.fieldAngle + (this.pulling ? this.spec.redline : this.field) * 6 * dt * timeScale) % 720;
  }
  protected override pullStep(dt: number): void {
    this.pull += dt;
    const x = Math.min(1, this.pull / 7);
    this.rpm = this.spec.redline * x * 0.999;
    this.torque = this.grip(this.spec.redline, this.rpm);
    this.pulled.push(this.at(this.rpm));
    if (x >= 1) this.pull = -1;
  }
  protected override advance(dt: number): void {
    const { spec } = this;
    const goal = this.ignition ? spec.redline * this.throttle : 0;
    // The inverter ramps the frequency, so the rotor can follow.
    this.field += Math.sign(goal - this.field) * Math.min(Math.abs(goal - this.field), spec.redline * dt * 0.8);
    this.fuelCut = false;
    this.torque = this.ignition && this.field > 1 ? this.grip(this.field, this.rpm) : 0;
    const turns = this.rpm / spec.redline;
    const drag = this.maxTorque * (0.01 * Math.min(1, this.rpm / 20) + 0.03 * turns ** 2);
    const brake = this.load * this.maxTorque * 0.62 * turns ** 2;
    this.rpm = Math.max(0, this.rpm + (((this.torque - drag - brake) / spec.inertia) * dt * 30) / Math.PI);
    if (!this.ignition && this.rpm < 2) this.rpm = 0;
  }
}
