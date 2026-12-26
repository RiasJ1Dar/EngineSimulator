import { describe, expect, test } from 'vitest';
import { CATALOG } from '../src/core/catalog';
import { createEngine } from '../src/core/create';
import { BOXES, BoxKind, Drivetrain, boxesFor, vehicleFor } from '../src/core/drivetrain';
import { Engine } from '../src/core/engine';

function car(id: string, kind?: BoxKind): { e: Engine; d: Drivetrain } {
  const spec = CATALOG.find((s) => s.id === id)!;
  const e = createEngine(spec);
  const v = vehicleFor(spec, spec.group, e.maxPower)!;
  const d = new Drivetrain(kind ?? boxesFor(spec, v)[0], v, spec, e.maxTorque, e.maxPower);
  e.drive = d;
  e.start();
  run(e, 3);
  return { e, d };
}
function run(e: Engine, seconds: number, each?: () => boolean | void): number {
  let t = 0;
  for (; t < seconds; t += 1 / 60) { e.step(1 / 60); if (each?.()) break; }
  return t;
}
const roads = CATALOG.filter((s) => vehicleFor(s, s.group, createEngine(s).maxPower));

describe('drivetrain', () => {
  test('aircraft, ships and trains have no gearbox; cars, bikes and lorries do', () => {
    const ids = roads.map((s) => s.id);
    for (const id of ['radial9', 'ship6', 'steam', 'turbofan', 'saw', 'v16-diesel']) expect(ids).not.toContain(id);
    for (const id of ['i4', 'v2', 'i6-diesel', 'electric', 'toroidal', 'wankel2']) expect(ids).toContain(id);
  });

  test.each(roads.map((s) => s.id))('%s pulls away, reaches a sane speed and stops again', (id) => {
    const { e, d } = car(id);
    e.throttle = 1;
    d.drive();
    let low = Infinity;
    run(e, 60, () => { low = Math.min(low, e.rpm); });
    if (id !== 'electric') expect(low).toBeGreaterThan(e.spec.idle * 0.6);
    const heavy = d.vehicle.kind === 'truck';
    expect(d.kmh).toBeGreaterThan(heavy ? 60 : 110);
    expect(d.kmh).toBeLessThan(470);
    expect(e.rpm).toBeLessThan(e.spec.redline * 1.05);
    if (!heavy) { expect(d.sprint).toBeGreaterThan(1.2); expect(d.sprint).toBeLessThan(25); }
    e.throttle = 0; d.brake = 1;
    expect(run(e, 25, () => d.speed === 0)).toBeLessThan(20);
    run(e, 2);
    expect(e.running).toBe(true);
  }, 20000);

  test.each(Object.keys(BOXES).filter((k) => k !== 'single') as BoxKind[])('%s goes up and down through its gears', (kind) => {
    const { e, d } = car(kind === 'moto6' ? 'i4-bike' : kind === 'truck12' ? 'i6-diesel' : 'v8-cross', kind);
    e.throttle = 0.9;
    d.drive();
    let most = 0;
    run(e, 45, () => { most = Math.max(most, d.gear); });
    if (!d.stepless) expect(most).toBeGreaterThanOrEqual(d.box.sprint);
    else expect(d.variator).toBeLessThan(1.2);
    e.throttle = 0; d.brake = 0.5;
    run(e, 40);
    expect(d.speed).toBe(0);
    if (!d.stepless) expect(d.gear).toBe(1);
  }, 20000);

  test('in gear the crank and the wheels turn together', () => {
    const { e, d } = car('i4', 'mt6');
    d.select(1); e.throttle = 0.6;
    run(e, 2.5);
    d.select(2);
    run(e, 1.5);
    expect(Math.abs(e.rpm - d.matched()) / e.rpm).toBeLessThan(0.01);
  });

  test('the box refuses a gear that would over-rev, and reverse on the move', () => {
    const { e, d } = car('v10', 'mt6');
    e.throttle = 1; d.drive();
    run(e, 14);
    const g = d.gear;
    expect(d.select(1)).toBe(false);
    expect(d.notice).toBe('overrev');
    expect(d.select(-1)).toBe(false);
    expect(d.gear).toBe(g);
  });

  test('reverse goes backwards and neutral rolls to a stop', () => {
    const { e, d } = car('i4', 'mt5');
    d.select(-1); e.throttle = 0.5;
    run(e, 3);
    expect(d.speed).toBeLessThan(-2);
    d.neutral(); e.throttle = 0;
    run(e, 150);
    expect(d.speed).toBe(0);
  });

  test.each(['v8-cross', 'i4-bike', 'i6-diesel', 'electric'])('%s soon stops in neutral or with the engine off', (id) => {
    for (const off of [false, true]) {
      const { e, d } = car(id);
      d.speed = 100 / 3.6;
      if (off) { d.drive(); e.stop(); }
      const t = run(e, 60, () => d.speed === 0);
      expect(t).toBeGreaterThan(4);
      expect(t).toBeLessThan(18);
    }
  });

  test.each(['v8-cross', 'i4', 'i4-bike', 'i6-diesel', 'electric'])('%s slows down in gear no later than in neutral', (id) => {
    const to = (gear: boolean): number => {
      const { e, d } = car(id);
      d.speed = 80 / 3.6;
      if (gear) d.drive();
      return run(e, 60, () => d.kmh < 25);
    };
    // A lorry loses a little while its box is between gears.
    expect(to(true)).toBeLessThanOrEqual(to(false) + 1);
  });

  test('an automatic still creeps in D with the foot off the gas', () => {
    const { e, d } = car('v8-cross', 'at8');
    d.drive();
    run(e, 20);
    expect(d.kmh).toBeGreaterThan(3);
  });

  test('without a gear the engine revs freely', () => {
    const { e, d } = car('i4');
    e.throttle = 1;
    run(e, 2);
    expect(e.rpm).toBeGreaterThan(e.spec.redline * 0.9);
    expect(d.speed).toBe(0);
  });
});
