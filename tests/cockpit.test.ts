import { describe, expect, it } from 'vitest';
import { CATALOG } from '../src/core/catalog';
import { createEngine } from '../src/core/create';
import { Drivetrain, vehicleFor } from '../src/core/drivetrain';
import { InductionEngine } from '../src/core/electric';
import { SKINS, scaleOf, skinFor } from '../src/ui/cluster';

const get = (id: string) => CATALOG.find((s) => s.id === id)!;
const run = (e: { step(dt: number): void }, seconds: number) => { for (let i = 0; i < seconds * 60; i++) e.step(1 / 60); };

describe('induction motor', () => {
  const spun = (load: number) => {
    const m = createEngine(get('induction')) as InductionEngine;
    m.ignition = true; m.throttle = 1; m.load = load;
    run(m, 6);
    return m;
  };
  it('runs just below the speed of its field and lags more under load', () => {
    const [free, loaded] = [spun(0), spun(0.7)];
    expect(free).toBeInstanceOf(InductionEngine);
    expect(free.rpm).toBeLessThan(1500);
    expect(free.rpm).toBeGreaterThan(1480);
    expect(loaded.slip).toBeGreaterThan(free.slip * 3);
    expect(loaded.rpm).toBeGreaterThan(1350);
  });
  it('makes about as much power as its nameplate says', () => {
    const m = spun(0.7);
    expect(m.power).toBeGreaterThan(5);
    expect(m.power).toBeLessThan(15);
  });
  it('drives no car', () => { expect(vehicleFor(get('induction'), 'outside', 10)).toBeNull(); });
});

describe('clusters', () => {
  it('every engine gets a dress of its own kind', () => {
    const used = new Set(CATALOG.map((s) => skinFor(s, vehicleFor(s, s.group, createEngine(s).maxPower))));
    expect([...used].sort()).toEqual([...SKINS].sort());
  });
  it.each([260, 455, 1650, 7260, 13000, 65000])('a dial up to %i has round and not too many numbers', (top) => {
    const s = scaleOf(top, 8);
    expect(s.top).toBeGreaterThanOrEqual(top);
    expect(s.top / s.step).toBeLessThanOrEqual(9);
    expect(s.top / s.step).toBeGreaterThanOrEqual(3);
  });
});

it('S holds a gear longer than D', () => {
  const shiftAt = (sport: boolean) => {
    const spec = get('v8-cross');
    const e = createEngine(spec);
    const d = new Drivetrain('at8', vehicleFor(spec, spec.group, e.maxPower)!, spec, e.maxTorque, e.maxPower);
    e.drive = d; e.start();
    run(e, 3);
    d.sport = sport; d.drive(); e.throttle = 0.35;
    for (let i = 0; i < 3600 && d.gear < 3; i++) e.step(1 / 60);
    expect(d.gear).toBe(3);
    return d.kmh;
  };
  expect(shiftAt(true)).toBeGreaterThan(shiftAt(false) * 1.2);
});
