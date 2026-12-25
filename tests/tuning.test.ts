import { expect, it } from 'vitest';
import { CATALOG } from '../src/core/catalog';
import { createEngine } from '../src/core/create';
import { Tuning, applyTuning, stockTuning } from '../src/core/tuning';

const tune = (id: string, t: Partial<Tuning>) => {
  const s = CATALOG.find((x) => x.id === id)!;
  return createEngine(applyTuning(s, { ...stockTuning(s), ...t }));
};
it('stock tuning changes nothing and never knocks', () => {
  for (const s of CATALOG) {
    const e = createEngine(applyTuning(s, stockTuning(s)));
    expect(e.maxPower / createEngine(s).maxPower, s.id).toBeCloseTo(1);
    expect(e.spec.knock, s.id).toBe(0);
  }
});
it('parts do what they do on a real engine', () => {
  const stock = tune('i4', {});
  expect(tune('i4', { exhaust: 'open' }).maxPower).toBeGreaterThan(stock.maxPower);
  expect(tune('i4', { air: 'turbo1', boost: 1, compression: 9 }).maxPower).toBeGreaterThan(stock.maxPower * 1.5);
  const race = tune('i4', { cam: 'race', redline: 8500 });
  expect(race.maxPower).toBeGreaterThan(stock.maxPower);
  expect(race.dyno[8].torque).toBeLessThan(stock.dyno[8].torque);
});
it('too much compression with boost detonates and costs power', () => {
  const sane = tune('i4', { air: 'turbo2', boost: 1.5, compression: 8.5 });
  const greedy = tune('i4', { air: 'turbo2', boost: 1.5, compression: 14 });
  expect(sane.spec.knock).toBeLessThan(0.2);
  expect(greedy.spec.knock).toBe(1);
  expect(greedy.maxPower).toBeLessThan(sane.maxPower);
});
it('a dyno pull ends at the redline with a full curve', () => {
  const e = tune('v8-cross', {});
  e.startPull();
  for (let t = 0; t < 10 && e.pulling; t += 1 / 60) e.step(1 / 60);
  expect(e.pulling).toBe(false);
  expect(Math.max(...e.pulled.map((p) => p.power)) / e.maxPower).toBeCloseTo(1, 1);
});
it('every way to push air in has its own character', () => {
  const at = (air: Tuning['air']) => tune('i4', { air, boost: 0.8, compression: 9 }).dyno;
  const [none, turbo, roots, centrifugal, twin] = (['none', 'turbo1', 'roots', 'centrifugal', 'twin'] as const).map(at);
  const low = 10; const high = 54;
  expect(roots[low].torque).toBeGreaterThan(turbo[low].torque * 1.15);
  expect(centrifugal[low].torque).toBeLessThan(none[low].torque * 1.1);
  expect(centrifugal[high].torque).toBeGreaterThan(none[high].torque * 1.2);
  expect(twin[low].torque).toBeGreaterThan(turbo[low].torque);
  expect(twin[high].torque).toBeGreaterThan(roots[high].torque * 0.97);
});
it('direct injection stands more compression than a carburettor', () => {
  const knock = (fuelling: Tuning['fuelling']) => tune('i4-turbo', { fuelling, compression: 11 }).spec.knock!;
  expect(knock('direct')).toBeLessThan(knock('port'));
  expect(knock('port')).toBeLessThan(knock('carb'));
});
it('without a dump valve the boost flutters back through the compressor', () => {
  for (const dump of ['none', 'atmosphere'] as const) {
    const e = tune('i4-turbo', { dump });
    e.start(); e.load = 0.5; e.throttle = 1;
    for (let t = 0; t < 6; t += 1 / 60) e.step(1 / 60);
    e.throttle = 0;
    for (let t = 0; t < 0.2; t += 1 / 60) e.step(1 / 60);
    if (dump === 'none') expect(e.surge).toBeGreaterThan(0.3); else expect(e.surge).toBe(0);
  }
});
