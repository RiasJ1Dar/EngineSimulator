/** Live engine: crank speed from gas, friction and load torque, with starter, idle control and limiter. */
import { ATM, Cycle, DynoPoint, boostAt, computeCycle, dynoCurve, frictionTorque, fullManifold, volumes } from './cycle';
import type { Drivetrain } from './drivetrain';
import { EngineGeometry, EngineSpec, buildGeometry, cyclePhase, isExternal, shaftRatio } from './spec';

const PULL_SECONDS = 9;

export class Engine {
  readonly geometry: EngineGeometry;
  dyno: DynoPoint[];
  maxTorque: number;
  maxPower: number;
  protected readonly volume: Float32Array;

  /** Controls. */
  throttle = 0;
  load = 0;
  limiter = true;
  ignition = false;

  /** Gearbox and vehicle; null for engines that never see a road. */
  drive: Drivetrain | null = null;

  rpm = 0;
  /** Crank angle shown on screen, 0..720. The sound keeps its own phase. */
  angle = 0;
  boost = 0;
  manifold = ATM;
  /** Mean brake torque at the flywheel, N·m. */
  torque = 0;
  fuelCut = false;
  /** 0..1: air kicking back through the compressor after the throttle slammed shut. */
  surge = 0;
  /** Turns of that kick, for the picture and the gauge. */
  surgePhase = 0;
  private lastThrottle = 0;
  cycle: Cycle;
  protected cranking = 0;
  private idleAir = 0.1;

  constructor(readonly spec: EngineSpec) {
    this.geometry = buildGeometry(spec);
    this.volume = volumes(spec);
    this.dyno = dynoCurve(spec);
    this.maxTorque = Math.max(...this.dyno.map((d) => d.torque));
    this.maxPower = Math.max(...this.dyno.map((d) => d.power));
    this.cycle = computeCycle(spec, { manifold: ATM, rpm: 200, fuel: 0 }, this.volume);
  }

  get running(): boolean { return this.ignition && this.rpm > this.spec.idle * 0.45; }
  get starting(): boolean { return this.cranking > 0; }
  /** What a tachometer and a dyno on the output shaft would read. */
  get shaftRpm(): number { return this.rpm / shaftRatio(this.spec); }
  get shaftTorque(): number { return this.torque * shaftRatio(this.spec); }
  /** kW at the flywheel. */
  get power(): number { return (this.torque * this.rpm * Math.PI) / 30000; }
  /** 0..1, how hard the cylinders are working. */
  get effort(): number {
    return this.fuelCut || this.drive?.cut || !this.ignition ? 0 : Math.min(1, Math.max(0, isExternal(this.spec) ? 1 : (this.manifold / ATM - 0.2) / (0.8 + this.spec.boost)) * this.fuel);
  }
  protected fuel = 0;
  /** Dyno pull in progress: seconds since it began. */
  protected pull = -1;
  readonly pulled: { rpm: number; torque: number; power: number }[] = [];

  start(): void { this.ignition = true; this.cranking = 2.5; }
  stop(): void { this.ignition = false; this.cranking = 0; }

  /** Carry the running state over to a retuned engine. */
  adopt(old: Engine): void {
    this.throttle = old.throttle; this.load = old.load; this.limiter = old.limiter; this.ignition = old.ignition;
    this.rpm = Math.min(old.rpm, this.spec.redline); this.angle = old.angle; this.manifold = old.manifold; this.idleAir = old.idleAir;
  }

  get pulling(): boolean { return this.pull >= 0; }
  /** Full-throttle dyno pull: the brake lets the speed climb steadily from idle to the redline. */
  startPull(): void { this.ignition = true; this.cranking = 0; this.pulled.length = 0; this.pull = 0; this.drive?.neutral(); }
  cancelPull(): void { this.pull = -1; }

  step(dt: number, timeScale = 1): void {
    // One thermodynamic cycle per frame is plenty; the dynamics run in finer steps.
    const burning = this.ignition && !this.fuelCut && !this.drive?.cut && (isExternal(this.spec) || this.rpm > this.spec.idle * 0.09);
    this.cycle = computeCycle(
      this.spec, { manifold: this.manifold, rpm: this.rpm, fuel: burning ? this.fuel : 0 }, this.volume,
    );
    if (this.pull >= 0) this.pullStep(dt);
    const n = this.pull >= 0 ? 0 : Math.max(1, Math.ceil(dt / 0.004));
    for (let i = 0; i < n; i++) this.advance(dt / n);
    this.angle = (this.angle + this.rpm * 6 * dt * timeScale) % 720;
  }

  protected pullStep(dt: number): void {
    const { spec } = this;
    this.pull += dt;
    const x = Math.min(1, this.pull / PULL_SECONDS);
    this.fuelCut = false;
    this.fuel = 1;
    this.rpm = spec.idle + (spec.redline - spec.idle) * x;
    this.boost = isExternal(spec) ? spec.boost : boostAt(spec, this.rpm);
    this.manifold = fullManifold(spec, this.rpm);
    this.torque = (this.cycle.work * spec.cylinders) / (4 * Math.PI) - frictionTorque(spec, this.rpm, this.cycle.peak);
    if (this.pull > 0.1) this.pulled.push({ rpm: this.rpm, torque: this.torque, power: this.power });
    if (x >= 1) this.pull = -1;
  }

  protected advance(dt: number): void {
    const { spec } = this;
    const { rpm, drive } = this;
    // While the gear changes the box works the pedal.
    const throttle = drive ? drive.pedal(this.throttle, rpm) : this.throttle;
    if (this.limiter && rpm > spec.redline) this.fuelCut = true;
    else if (!this.limiter || rpm < spec.redline * 0.975) this.fuelCut = false;

    // Idle control: an integrator opens the bypass until the target speed holds.
    const error = (spec.idle - rpm) / spec.idle;
    if (this.ignition) this.idleAir = clamp(this.idleAir + error * dt * 0.5, 0, 0.5);
    const governed = this.ignition ? clamp(this.idleAir + error * 0.5, 0, 0.7) : 0;
    const pedal = Math.max(throttle, governed);

    // Without a dump valve the trapped boost beats its way back through the compressor.
    if (spec.boost && (spec.turbos ?? 1) > 0 && spec.dump === 'none' && this.lastThrottle - throttle > 0.25 && this.boost > spec.boost * 0.3) this.surge = this.boost / spec.boost;
    this.lastThrottle += (throttle - this.lastThrottle) * Math.min(1, dt / 0.08);
    if (throttle > 0.3) this.surge = 0;
    this.surge = Math.max(0, this.surge - dt * 0.95);
    this.surgePhase += dt * (9 + 13 * this.surge);

    // Turbo: boost follows gas flow with a lag.
    const target = this.fuelCut || !this.ignition ? 0 : boostAt(spec, rpm) * pedal;
    this.boost += (target - this.boost) * Math.min(1, dt / (spec.blower && spec.blower !== 'twin' ? 0.05 : target > this.boost ? 0.6 / Math.sqrt(spec.turbos ?? 1) : spec.dump === 'none' ? 0.55 : 0.2));

    if (isExternal(spec)) {
      // A regulator on a boiler at constant pressure, or a burner under the hot end.
      this.boost = spec.boost;
      this.manifold = fullManifold(spec, rpm);
      this.fuel = pedal;
    } else if (spec.fuel === 'diesel') {
      this.manifold = ATM * 0.98 + this.boost * 1e5;
      this.fuel = pedal;
    } else {
      // Manifold vacuum: the faster the engine pumps, the harder a closed throttle chokes it.
      const open = pedal ** 1.6 * 1.2 + 0.012;
      const flow = rpm / spec.redline + 0.02;
      const vacuum = open / Math.sqrt(open * open + 0.12 * flow * flow);
      const goal = ATM * Math.max(0.2, 0.98 * vacuum) + this.boost * 1e5;
      this.manifold += (goal - this.manifold) * Math.min(1, dt / (spec.fuelling === 'carb' ? 0.09 : 0.04));
      // Below the idle bypass the injectors taper off: engine braking on a closed throttle.
      this.fuel = clamp(pedal / 0.06, 0, 1);
    }

    const gas = (this.cycle.work * spec.cylinders) / (4 * Math.PI);
    const friction = frictionTorque(spec, rpm, this.cycle.peak) * Math.min(1, rpm / (spec.idle * 0.015));
    this.torque = rpm > 1 ? gas - friction : 0;

    // The load is a fan-type brake: full load holds the engine near two thirds of the redline.
    const brake = drive ? 0 : this.load * this.maxTorque * 1.25 * (rpm / (spec.redline * 0.75)) ** 2;
    let starter = 0;
    if (this.cranking > 0) {
      this.cranking = rpm > spec.idle * 0.6 ? 0 : this.cranking - dt;
      starter = clamp((spec.idle * 0.4 - rpm) / (spec.idle * 0.12), 0, 1) * (friction + this.maxTorque * 0.35);
    }
    const now = (rpm * Math.PI) / 30;
    const inertia = spec.inertia * 2.2;
    const road = drive ? drive.couple(dt, this, now, this.torque + starter, inertia, throttle) : 0;
    // Limiter off: past the redline the valves float and the engine stops breathing, so it cannot run away.
    const floating = this.maxTorque * 1.3 * (Math.max(0, rpm / spec.redline - 1.03) / 0.15) ** 2;
    const omega = now + ((this.torque + starter - brake - road - floating) / inertia) * dt;
    this.rpm = Math.max(0, (omega * 30) / Math.PI);
    if (this.rpm < spec.idle * 0.01 && !this.cranking && !this.ignition) this.rpm = 0;
  }

  /** Gas pressure in a cylinder at the shown crank angle, Pa. */
  pressureIn(index: number): number {
    return this.cycle.pressure[Math.floor(cyclePhase(this.angle, this.geometry.cylinders[index])) % 720];
  }
}

const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
