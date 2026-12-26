import { expect, it } from 'vitest';
import { CATALOG } from '../src/core/catalog';
import { createEngine } from '../src/core/create';
import { Engine } from '../src/core/engine';

const run = (e: Engine, seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) e.step(1 / 60); };

it.each(CATALOG)('$id starts, idles, revs up, takes load and stops', (s) => {
  const e = createEngine(s);
  const jet = s.group === 'jet';
  // Relative to idle; an electric motor simply stands still.
  const off = () => Math.abs(e.rpm - s.idle) / (s.idle || s.redline * 0.05);
  e.start(); run(e, 14);
  expect(off(), `idle ${e.rpm}`).toBeLessThan(0.12);
  e.throttle = 1; run(e, 15);
  expect(e.rpm, 'wot').toBeGreaterThan(s.redline * 0.93);
  expect(e.rpm, 'limiter').toBeLessThan(s.redline * 1.06);
  e.load = 1; run(e, 15);
  if (!jet) expect(e.rpm, 'load').toBeLessThan(s.redline * 0.95);
  expect(e.rpm, 'load').toBeGreaterThan(s.redline * 0.35);
  e.load = 0; e.throttle = 0; run(e, s.inertia > 1000 ? 90 : 20);
  expect(off(), `back to idle ${e.rpm}`).toBeLessThan(0.12);
  e.stop(); run(e, s.inertia > 50 ? 60 : 30);
  expect(e.rpm, 'stop').toBeLessThan(s.redline * 0.01);
});

it.each(CATALOG.filter((s) => s.group !== 'jet'))('$id does not run away with the limiter off', (s) => {
  const e = createEngine(s);
  e.limiter = false;
  e.start(); run(e, 4);
  e.throttle = 1; run(e, 25);
  expect(e.rpm).toBeGreaterThan(s.redline * 0.93);
  expect(e.rpm).toBeLessThan(s.redline * 1.25);
});
