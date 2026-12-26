/** Clutch, gearbox and the vehicle behind them: what the engine has to push. */
import type { Engine } from './engine';
import { EngineSpec, hasCycle, isExternal, isJet } from './spec';

export type BoxKind = 'mt5' | 'mt6' | 'seq6' | 'moto6' | 'dct7' | 'dct8' | 'amt7' | 'at4' | 'at8' | 'at10' | 'cvt' | 'truck12' | 'single';
/** gate: H-pattern lever, step: one push per gear, auto: R N D. */
export type Selector = 'gate' | 'step' | 'auto';
/** What the picture shows inside the case. */
export type Works = 'layshaft' | 'twin' | 'planetary' | 'variator' | 'reducer';

export interface Box {
  ratios: number[];
  /** Index of the gear that reaches the top speed; the ones above it save fuel. */
  sprint: number;
  selector: Selector;
  works: Works;
  /** Seconds with the drive interrupted, and seconds for the clutch to take up again. */
  open: number;
  grip: number;
  /** The engine is cut for the shift instead of lifting the pedal. */
  cut?: boolean;
  /** 0..1, how loudly the gears sing. */
  whine: number;
}

export const BOXES: Record<BoxKind, Box> = {
  mt5: { ratios: [3.45, 1.95, 1.32, 0.97, 0.76], sprint: 4, selector: 'gate', works: 'layshaft', open: 0.34, grip: 0.22, whine: 0.1 },
  mt6: { ratios: [3.6, 2.1, 1.46, 1.12, 0.9, 0.74], sprint: 5, selector: 'gate', works: 'layshaft', open: 0.3, grip: 0.18, whine: 0.1 },
  seq6: { ratios: [2.9, 2.12, 1.66, 1.36, 1.15, 1], sprint: 5, selector: 'step', works: 'layshaft', open: 0.05, grip: 0.04, cut: true, whine: 1 },
  moto6: { ratios: [2.6, 1.93, 1.55, 1.3, 1.13, 1], sprint: 5, selector: 'step', works: 'layshaft', open: 0.09, grip: 0.07, cut: true, whine: 0.35 },
  dct7: { ratios: [3.9, 2.6, 1.82, 1.32, 1.04, 0.84, 0.69], sprint: 5, selector: 'auto', works: 'twin', open: 0, grip: 0.09, cut: true, whine: 0.14 },
  dct8: { ratios: [4.6, 3, 2.05, 1.52, 1.2, 1, 0.81, 0.66], sprint: 6, selector: 'auto', works: 'twin', open: 0, grip: 0.1, cut: true, whine: 0.12 },
  amt7: { ratios: [3.4, 2.24, 1.66, 1.3, 1.07, 0.9, 0.78], sprint: 6, selector: 'auto', works: 'layshaft', open: 0.13, grip: 0.08, cut: true, whine: 0.5 },
  at4: { ratios: [2.85, 1.57, 1, 0.7], sprint: 2, selector: 'auto', works: 'planetary', open: 0, grip: 0.5, whine: 0.08 },
  at8: { ratios: [4.71, 3.14, 2.11, 1.67, 1.29, 1, 0.84, 0.67], sprint: 5, selector: 'auto', works: 'planetary', open: 0, grip: 0.24, whine: 0.06 },
  at10: { ratios: [4.7, 2.99, 2.15, 1.8, 1.52, 1.28, 1, 0.85, 0.69, 0.64], sprint: 6, selector: 'auto', works: 'planetary', open: 0, grip: 0.18, whine: 0.06 },
  cvt: { ratios: [2.6, 1.85, 1.32, 0.95, 0.67, 0.45], sprint: 4, selector: 'auto', works: 'variator', open: 0, grip: 0.25, whine: 0.16 },
  truck12: { ratios: [11.7, 9.2, 7.1, 5.6, 4.4, 3.45, 2.7, 2.1, 1.63, 1.28, 1, 0.78], sprint: 11, selector: 'auto', works: 'layshaft', open: 0.32, grip: 0.3, whine: 0.22 },
  single: { ratios: [1], sprint: 0, selector: 'auto', works: 'reducer', open: 0, grip: 0.05, whine: 0.3 },
};

export interface Vehicle { kind: 'moto' | 'car' | 'race' | 'truck'; /** kg */ mass: number; /** m */ wheel: number; /** m², drag area */ drag: number; rolling: number; /** Share of the weight that can push. */ traction: number; /** m/s */ limit: number }

/** What the engine drives on the road, or null when it has no road: aircraft, ships, trains, a chainsaw. */
export function vehicleFor(spec: EngineSpec, group: string, power: number): Vehicle | null {
  if (isJet(spec) || isExternal(spec) || spec.cage || spec.propeller || spec.crosshead || group === 'air') return null;
  if (['saw', 'v16-diesel', 'v16-2t', 'deltic', 'axial7'].includes(spec.id) || power > 1500) return null;
  if (group === 'moto' || spec.id === 'square4') return { kind: 'moto', mass: (spec.id === 'single-2t' ? 95 : 185) + 75, wheel: 0.31, drag: 0.36, rolling: 0.015, traction: 0.95, limit: 95 };
  if (group === 'heavy') return { kind: 'truck', mass: spec.id === 'v12-tank' ? 26000 : 16000, wheel: 0.5, drag: 5.5, rolling: 0.007, traction: 0.5, limit: 29 };
  if (hasCycle(spec) && spec.idle >= 3000) return { kind: 'race', mass: 740, wheel: 0.33, drag: 1.05, rolling: 0.014, traction: 1.3, limit: 105 };
  return { kind: 'car', mass: Math.min(1950, Math.max(940, 860 + power * 2.2)), wheel: 0.32, drag: 0.64, rolling: 0.012, traction: power > 250 ? 0.95 : 0.7, limit: 120 };
}

/** Boxes that make sense for this vehicle; the first one is what it leaves the factory with. */
export function boxesFor(spec: EngineSpec, v: Vehicle | null): BoxKind[] {
  if (!v) return [];
  if (spec.layout === 'electric') return ['single'];
  if (v.kind === 'moto') return ['moto6', 'cvt', 'dct7'];
  if (v.kind === 'truck') return ['truck12', 'at8', 'mt6'];
  const all: BoxKind[] = ['mt5', 'mt6', 'seq6', 'dct7', 'dct8', 'amt7', 'at4', 'at8', 'at10', 'cvt'];
  const stock: Partial<Record<string, BoxKind>> = {
    'v8-cross': 'at8', 'i4-carb': 'mt5', i8: 'mt5', 'i4-miller': 'cvt', 'v8-cross-pickup': 'at10', 'v8-cross-blower': 'at8', 'v8-cross-turbo': 'at8', w16: 'dct7', 'v8-flat': 'dct7', 'v6-turbo': 'dct7', v10: 'amt7', 'boxer6-air': 'mt5', i3: 'mt5', 'i4-roots': 'mt5', 'i4-twin': 'mt5', wankel1: 'mt5', v6: 'at8',
  };
  const first = v.kind === 'race' ? 'seq6' : stock[spec.id] ?? 'mt6';
  return [first, ...all.filter((b) => b !== first)];
}

export type Notice = 'stopFirst' | 'overrev' | '';
const G = 9.81;
const AIR = 1.2;
/** A real car rolls out of gear for minutes. Here it stops in seconds: m/s², and 1/s on top of it. */
const COAST = [1.2, 0.06];
const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));

export class Drivetrain {
  readonly box: Box;
  /** Whole reduction of the final drive. */
  readonly final: number;
  /** -1 reverse, 0 neutral, 1.. forward. */
  gear = 0;
  /** The box picks the gears itself. */
  auto = false;
  /** S instead of D: holds the gears longer and shifts faster. */
  sport = false;
  /** Vehicle speed, m/s; negative backwards. */
  speed = 0;
  /** 0..1 pedals and the slope of the road. */
  brake = 0;
  hill = 0;
  /** 0 = clutch open, 1 = biting fully; for the picture and the sound. */
  clutch = 1;
  /** Clutch slip, rad/s. */
  slip = 0;
  /** What the gas pedal really does while the box shifts. */
  foot = 0;
  /** Metres since the engine was chosen. */
  distance = 0;
  /** Seconds from standstill to 100 km/h, last run. */
  sprint = 0;
  notice: Notice = '';
  /** Counts gear changes: the sound and the picture watch it. */
  shifts = 0;
  /** Current reduction of a variator inside the box. */
  variator: number;
  private gap = 0;
  private grip = 1;
  private rest = 9;
  private noticeLeft = 0;
  private up = true;
  private running = -1;

  constructor(readonly kind: BoxKind, readonly vehicle: Vehicle, private readonly spec: EngineSpec, private readonly maxTorque: number, power: number) {
    this.box = BOXES[kind];
    this.variator = this.box.ratios[0];
    const top = Math.min(vehicle.limit, topSpeed(vehicle, power * 1000 * 0.9));
    const wheel = (top * 1.03) / vehicle.wheel;
    this.final = (spec.redline * Math.PI) / 30 / wheel / this.box.ratios[this.box.sprint];
  }

  get top(): number { return this.box.ratios.length; }
  get kmh(): number { return Math.abs(this.speed) * 3.6; }
  get shifting(): boolean { return this.gap > 0; }
  /** Spark cut that lets a dog box change gear under full power. */
  get cut(): boolean { return !!this.box.cut && this.up && (this.gap > 0 || this.grip < 0.6); }
  get stepless(): boolean { return this.box.works === 'variator'; }

  ratio(gear = this.gear): number {
    if (!gear) return 0;
    const { ratios } = this.box;
    if (gear < 0) return -ratios[0] * 1.05;
    return this.stepless && this.auto ? this.variator : ratios[Math.min(gear, ratios.length) - 1];
  }
  /** Crank speed that matches the road in a gear, rpm. */
  matched(gear = this.gear): number { return ((this.speed / this.vehicle.wheel) * this.ratio(gear) * this.final * 30) / Math.PI; }
  /** Speed at the redline in a gear, km/h. */
  speedAt(gear: number): number { return (((this.spec.redline * Math.PI) / 30 / (this.box.ratios[gear - 1] * this.final)) * this.vehicle.wheel) * 3.6; }

  /** Lever or button. Returns false, with a notice, when the box refuses. */
  select(gear: number, auto = this.auto): boolean {
    const g = clamp(Math.round(gear), -1, this.top);
    const wrongWay = (g < 0 && this.speed > 1.5) || (g > 0 && this.speed < -1.5);
    if (wrongWay) return this.refuse('stopFirst');
    if (g > 0 && g !== this.gear && this.matched(g) > this.spec.redline * 1.06) return this.refuse('overrev');
    this.auto = g > 0 && auto;
    if (g !== this.gear) this.change(g);
    return true;
  }
  /** R, N or D of an automatic: D starts in the gear that suits the speed. */
  drive(): boolean {
    let g = 1;
    while (g < this.top && this.matched(g) > this.spec.redline * 0.55) g++;
    return this.select(g, true);
  }
  neutral(): void { this.auto = false; if (this.gear) this.change(0); }

  private refuse(n: Notice): false { this.notice = n; this.noticeLeft = 2.2; return false; }
  private change(g: number): void {
    this.up = g > this.gear;
    // Out of neutral there is nothing to interrupt, only the clutch to let in.
    this.gap = g && this.gear ? this.box.open : 0;
    this.gear = g;
    this.grip = this.box.works === 'planetary' && g > 1 ? 0.35 : 0;
    this.rest = 0;
    this.shifts++;
  }

  /** The foot, or the box itself, on the gas while the gear changes. */
  pedal(throttle: number, rpm: number): number { return (this.foot = this.footwork(throttle, rpm)); }
  private footwork(throttle: number, rpm: number): number {
    if (!this.gap) return throttle;
    if (this.up) return this.box.cut ? throttle : 0;
    // Blip: bring the engine up to the speed of the lower gear.
    return rpm < this.matched() * 0.98 ? 0.75 : 0;
  }

  /**
   * One step of the road. The clutch passes the torque that would make both sides turn alike,
   * but no more than its springs and the tyres can hold; returns what it takes from the crank, N·m.
   */
  couple(dt: number, engine: Engine, omega: number, torque: number, inertia: number, throttle: number): number {
    const { vehicle: v, spec } = this;
    if (this.box.works === 'reducer') this.foot = throttle;
    this.rest += dt;
    if ((this.noticeLeft -= dt) <= 0) this.notice = '';
    if (this.gap > 0) this.gap = Math.max(0, this.gap - dt);
    else this.grip = Math.min(1, this.grip + dt / this.box.grip);
    if (this.auto) this.choose(dt, engine.rpm, this.sport ? 0.45 + 0.55 * throttle : throttle);

    const R = this.ratio() * this.final;
    const weight = v.mass * G;
    const way = Math.abs(this.speed) > 0.02 ? Math.sign(this.speed) : 0;
    const hold = v.rolling * weight + this.brake * weight * Math.min(1.1, v.traction + 0.25) + this.hill * 0.16 * weight;
    const air = 0.5 * AIR * v.drag * this.speed * Math.abs(this.speed);
    const resist = hold * way + air;
    let taken = 0;
    let push = 0;
    this.clutch = 0;
    if (R && !this.gap) {
      const road = (this.speed / v.wheel) * R;
      const direct = this.box.works === 'reducer';
      const idle = (spec.idle * Math.PI) / 30;
      let bite = this.grip;
      if (!direct && road < idle * 1.15) {
        // Pulling away: the higher the engine revs, the harder the clutch bites, so it never stalls.
        const goal = idle + ((spec.redline * Math.PI) / 30 - idle) * (0.1 + 0.34 * throttle);
        const pull = clamp((omega - idle * 1.04) / (goal - idle * 1.04), 0, 1);
        const creep = this.box.selector === 'auto' && !this.brake && omega > idle * 0.85 ? 0.03 : 0;
        bite *= throttle > 0.01 ? Math.max(creep, pull * pull) : creep;
      }
      this.clutch = bite;
      const turning = (v.mass * v.wheel * v.wheel) / (R * R);
      const same = ((omega - road) / dt + torque / inertia + ((resist * v.wheel) / R) / turning) / (1 / inertia + 1 / turning);
      const tyres = (v.traction * weight * v.wheel) / Math.abs(R);
      const most = Math.min(this.maxTorque * 1.7 * bite, tyres);
      taken = clamp(same, -most, most);
      push = (taken * R * (taken > 0 ? 0.92 : 1 / 0.92)) / v.wheel;
      this.slip = Math.abs(omega - road);
    } else this.slip = 0;

    const before = this.speed;
    let next = before + ((push - air) / v.mass) * dt;
    // Brakes and rolling only ever slow the wheels down; they never push them back.
    // Out of gear, engine off, or foot off the gas; an automatic may still creep at idle.
    const loose = !this.gap && (!this.clutch || !engine.ignition || (throttle < 0.01 && Math.abs(this.matched()) > spec.idle * 1.3));
    const slow = (hold / v.mass + (loose ? COAST[0] + COAST[1] * Math.abs(before) : 0)) * dt;
    next = Math.abs(next) <= slow ? 0 : next - Math.sign(next) * slow;
    this.speed = next;
    this.distance += Math.abs(next) * dt;
    this.time(dt);
    return taken;
  }

  private time(dt: number): void {
    const v = Math.abs(this.speed);
    if (v < 0.2) this.running = 0;
    else if (this.running >= 0) {
      this.running += dt;
      if (v >= 27.78) { this.sprint = this.running; this.running = -1; }
    }
  }

  private choose(dt: number, rpm: number, throttle: number): void {
    const { idle, redline } = this.spec;
    const span = redline - idle;
    if (this.stepless) {
      const { ratios } = this.box;
      const wheels = (Math.abs(this.speed) / this.vehicle.wheel) * this.final * (30 / Math.PI);
      const wanted = (idle + span * (0.16 + 0.72 * throttle)) / Math.max(1e-3, wheels);
      const goal = clamp(wanted, ratios[ratios.length - 1], ratios[0]);
      this.variator += (goal - this.variator) * Math.min(1, dt / 0.35);
      return;
    }
    if (this.gap || this.grip < 1 || this.rest < (this.sport ? 0.2 : 0.35) + this.box.open + this.box.grip) return;
    const upAt = idle + span * (0.27 + 0.68 * throttle);
    const g = this.gear;
    const road = this.matched(g);
    if (g < this.top && road > upAt && this.matched(g + 1) > idle * 1.25) this.select(g + 1, true);
    else if (g > 1 && (road < idle * 1.3 || (this.matched(g - 1) < idle + span * (0.1 + 0.62 * throttle) && this.matched(g - 1) < upAt * 0.9))) {
      if (rpm < redline) this.select(g - 1, true);
    }
  }

  /** Keep rolling while the engine or the box is changed for another. */
  adopt(old: Drivetrain): void {
    this.speed = old.speed; this.distance = old.distance; this.sprint = old.sprint; this.hill = old.hill; this.brake = old.brake; this.sport = old.sport && this.box.selector === 'auto';
    const auto = this.box.selector === 'auto' && old.gear > 0;
    if (old.gear < 0) this.gear = -1;
    else if (old.gear > 0) {
      let g = Math.min(old.gear, this.top);
      while (g < this.top && this.matched(g) > this.spec.redline) g++;
      this.gear = g;
      this.auto = auto && (old.auto || old.kind !== this.kind);
    }
  }
}

/** Speed at which the air takes all the power, m/s. */
function topSpeed(v: Vehicle, watts: number): number {
  let [a, b] = [1, 200];
  for (let i = 0; i < 40; i++) {
    const x = (a + b) / 2;
    if (0.5 * AIR * v.drag * x ** 3 + v.rolling * v.mass * G * x < watts) a = x; else b = x;
  }
  return a;
}
