/** One averaged four-stroke cycle: pressure in a cylinder against crank angle, and the work it gives. */
import { EngineSpec, VALVES, eventsOf, isExternal, isTwoStroke, sweptVolume } from './spec';

export const ATM = 1.013e5;
const GAMMA_C = 1.35;
const GAMMA_E = 1.28;
const R_AIR = 287;
/** Table resolution: one entry per crank degree. */
export const STEPS = 720;

export interface CycleState {
  /** Manifold pressure, Pa absolute. */
  manifold: number;
  rpm: number;
  /** 0..1 share of the full fuel charge (diesels are governed by fuel, petrol runs at 1). */
  fuel: number;
}

export interface Cycle {
  /** Pa, index = degrees after firing TDC. */
  pressure: Float32Array;
  /** m³ for the same angles. */
  volume: Float32Array;
  /** J per cylinder per cycle. */
  work: number;
  peak: number;
  /** Pressure when the exhaust valve opens: it drives the exhaust pulse. */
  blowdown: number;
}

export function volumes(spec: EngineSpec): Float32Array {
  const swept = sweptVolume(spec);
  const clearance = swept / (spec.compression - 1);
  const v = new Float32Array(STEPS);
  // Rotary and toroidal chambers grow and shrink as a pure sine.
  const sine = ['toroidal', 'wankel', 'axial', 'stirling'].includes(spec.layout);
  const l = (2 * spec.rod) / spec.stroke;
  for (let i = 0; i < STEPS; i++) {
    const a = (i * Math.PI) / 180;
    const x = sine ? 1 - Math.cos(a) : 1 + l - (Math.cos(a) + Math.sqrt(l * l - Math.sin(a) ** 2));
    v[i] = clearance + (swept * x) / 2;
  }
  return v;
}

/** Cylinder filling against speed: best at the tuned speed, falling off on both sides. */
export function volumetricEfficiency(spec: EngineSpec, rpm: number): number {
  const x = rpm / spec.tuned - 1;
  return Math.max(0.3, 0.97 - (x < 0 ? 0.3 * (spec.peaky ?? 1) : 0.42) * x * x) * (spec.breathing ?? 1);
}

const wiebe = (x: number, m: number): number => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.exp(-5 * x ** (m + 1)));

export function computeCycle(spec: EngineSpec, s: CycleState, volume = volumes(spec)): Cycle {
  if (spec.fuel === 'steam') return steamCycle(spec, s, volume);
  if (spec.fuel === 'heat') return stirlingCycle(s, volume);
  const two = isTwoStroke(spec);
  const period = two ? 360 : 720;
  const events = eventsOf(spec);
  const p = new Float32Array(STEPS);
  const diesel = spec.fuel === 'diesel';
  const swept = volume[180] - volume[0];
  // A turbine takes its power from the exhaust, so back pressure follows boost.
  const backPressure = ATM * (1.04 + 0.12 * (s.rpm / spec.redline) ** 2) + Math.max(0, s.manifold - ATM) * (spec.blower && spec.blower !== 'twin' ? 0.1 : two ? 0.85 : spec.blower ? 0.5 : 1.05);
  const chargeTemp = 315 + 25 * spec.boost;
  // Ports stay open part of the way up, so a two-stroke traps less.
  const air = ((two ? 0.8 : 1) * volumetricEfficiency(spec, s.rpm) * s.manifold * swept) / (R_AIR * chargeTemp);
  const heat = (1 - 0.3 * (spec.knock ?? 0)) * (diesel ? (air / 20) * 42.5e6 * 0.93 * s.fuel : (air / 13.4) * 43e6 * 0.89 * s.fuel);

  // Combustion takes a fairly constant crank angle; the spark is advanced with speed.
  const start = diesel ? -8 : -(12 + 16 * Math.min(1, s.rpm / 6000));
  const duration = diesel ? 62 : 52;
  const shape = diesel ? 0.9 : 2;

  // Compression from intake valve closing (590° = -130°) through combustion and expansion.
  const at = (deg: number) => ((deg % period) + period) % period;
  const ivc = (two ? events.exhaust.close : VALVES.intake.close) - period;
  const evo = events.exhaust.open;
  let pressure = (air * R_AIR * chargeTemp) / volume[at(ivc)];
  p[at(ivc)] = pressure;
  let burned = 0;
  for (let d = ivc + 1; d <= evo; d++) {
    const v0 = volume[at(d - 1)];
    const v1 = volume[at(d)];
    const x = wiebe((d - start) / duration, shape);
    // Part of the heat goes to the walls, more of it at low speed.
    const dq = (x - burned) * heat * (0.94 - 0.1 * Math.exp(-s.rpm / 1500));
    burned = x;
    const g = d < start ? GAMMA_C : GAMMA_E;
    pressure = pressure * (v0 / v1) ** g + ((g - 1) * dq) / v1;
    p[at(d)] = pressure;
  }
  const blowdown = pressure;
  // Gas exchange: fast blowdown, then exhaust against back pressure, then intake.
  const drain = (d: number) => backPressure + (blowdown - backPressure) * Math.exp(-(d - evo) / 16);
  if (two) {
    for (let d = evo + 1; d < events.exhaust.close; d++) p[d] = drain(d);
    p.copyWithin(360, 0, 360);
  } else for (let d = evo + 1; d < VALVES.intake.close; d++) {
    if (d < 360) p[d] = drain(d);
    else if (d < 540) {
      const k = Math.min(1, (d - 360) / 30);
      p[d] = backPressure + (s.manifold * 0.97 - backPressure) * k * k * (3 - 2 * k);
    } else p[d] = p[539] + ((p[590] - p[539]) * (d - 539)) / (VALVES.intake.close - 539);
  }
  return finish(p, volume, blowdown);
}

/** Steam works by pressure alone: admission, expansion after the cut-off, exhaust, cushioning. */
function steamCycle(spec: EngineSpec, s: CycleState, volume: Float32Array): Cycle {
  const p = new Float32Array(STEPS);
  const { intake, exhaust } = eventsOf(spec);
  // The faster it runs, the more pressure is lost in the passages.
  const chest = ATM + (s.manifold - ATM) * s.fuel * (1 - 0.35 * Math.min(1.2, s.rpm / spec.redline));
  const back = ATM * (1.15 + 0.35 * s.fuel * (s.rpm / spec.redline));
  for (let d = 0; d < 360; d++) {
    if (d <= intake.close) p[d] = chest;
    else if (d <= exhaust.open) p[d] = Math.max(back, chest * (volume[intake.close] / volume[d]) ** 1.12);
    else if (d < exhaust.close) p[d] = back + (p[exhaust.open] - back) * Math.exp(-(d - exhaust.open) / 12);
    else p[d] = Math.min(chest, back * (volume[exhaust.close] / volume[d]) ** 1.12);
  }
  p.copyWithin(360, 0, 360);
  return finish(p, volume, p[exhaust.open]);
}

/** Gas pushed to and fro between a hot and a cold end by a displacer that runs a quarter turn ahead. */
function stirlingCycle(s: CycleState, volume: Float32Array): Cycle {
  const p = new Float32Array(STEPS);
  const cold = 330;
  const hot = cold + 620 * s.fuel;
  const displaced = (volume[180] - volume[0]) * 1.25;
  const dead = volume[0];
  let mean = 0;
  for (let d = 0; d < 360; d++) {
    const warm = (displaced * (1 + Math.sin((d * Math.PI) / 180))) / 2;
    const cool = displaced - warm + volume[d] - dead;
    p[d] = 1 / (warm / hot + cool / cold + (2 * dead) / (hot + cold));
    mean += p[d] / 360;
  }
  // At speed the gas has less time to take up heat.
  for (let d = 0; d < 360; d++) p[d] = p[d + 360] = s.manifold * (1 + (p[d] / mean - 1) * (1 - 0.3 * Math.min(1.5, s.rpm / 2000)));
  return finish(p, volume, s.manifold);
}

function finish(p: Float32Array, volume: Float32Array, blowdown: number): Cycle {
  let work = 0;
  let peak = 0;
  for (let i = 0; i < STEPS; i++) {
    const j = (i + 1) % STEPS;
    work += ((p[i] + p[j]) / 2) * (volume[j] - volume[i]);
    if (p[i] > peak) peak = p[i];
  }
  return { pressure: p, volume, work, peak, blowdown };
}

/** Mean friction torque, N·m (Chen–Flynn style correlation). */
export function frictionTorque(spec: EngineSpec, rpm: number, peak: number): number {
  // A rotor's seals sweep far more than its eccentricity suggests.
  const travel = spec.layout === 'wankel' ? spec.rod * 0.8 : spec.stroke;
  const speed = (2 * travel * rpm) / 60000;
  const fmep = (0.35 + 0.0045 * (peak / 1e5) + 0.075 * speed + 0.0014 * speed * speed) * 1e5
    // Turning the compressor costs crankshaft power.
    + (spec.blower ? boostAt(spec, rpm) * (spec.blower === 'twin' ? 0.15e5 : 0.4e5) : 0);
  const swept = sweptVolume(spec) * spec.cylinders;
  // Balanced rods, rollers and low speed make external engines run very freely.
  return (fmep * swept * (isExternal(spec) ? 0.4 : 1)) / (4 * Math.PI);
}

/** Steady boost available at full load, bar. */
export function boostAt(spec: EngineSpec, rpm: number): number {
  const n = rpm / spec.redline;
  // A Roots pump moves the same air every turn; a centrifugal wheel builds pressure with speed squared.
  const roots = Math.min(1, 0.45 + n * 1.1);
  if (spec.blower === 'roots') return spec.boost * roots;
  if (spec.blower === 'centrifugal') return spec.boost * Math.min(1.1, n * n);
  const turbo = 1 / (1 + Math.exp(-(n - 0.3) / 0.055));
  return spec.boost * (spec.blower ? Math.max(0.65 * roots, turbo) : turbo);
}

/** Pressure ahead of the cylinders at full throttle; for steam this is the boiler. */
export const fullManifold = (spec: EngineSpec, rpm: number): number =>
  isExternal(spec) ? ATM + spec.boost * 1e5 : ATM * 0.98 + boostAt(spec, rpm) * 1e5;

export interface DynoPoint { rpm: number; torque: number; power: number }

/** Full-throttle curve: torque in N·m, power in kW. */
export function dynoCurve(spec: EngineSpec, points = 60): DynoPoint[] {
  const v = volumes(spec);
  return Array.from({ length: points }, (_, i) => {
    const rpm = spec.idle + ((spec.redline - spec.idle) * i) / (points - 1);
    const c = computeCycle(spec, { manifold: fullManifold(spec, rpm), rpm, fuel: 1 }, v);
    const torque = (c.work * spec.cylinders) / (4 * Math.PI) - frictionTorque(spec, rpm, c.peak);
    return { rpm, torque, power: (torque * rpm * Math.PI) / 30000 };
  });
}
