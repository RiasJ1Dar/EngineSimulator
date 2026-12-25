import { expect, it } from 'vitest';
import { CYLINDER_CHOICES, customSpec } from '../src/core/catalog';
import { Engine } from '../src/core/engine';

const run = (e: Engine, seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) e.step(1 / 60); };

it.each(['inline', 'v', 'boxer', 'radial'] as const)('%s: any cylinder count and bank angle runs', (layout) => {
  for (const cylinders of CYLINDER_CHOICES[layout])
    for (const bankAngle of layout === 'v' ? [15, 45, 60, 72, 90, 120] : [0]) {
      const e = new Engine(customSpec({
        layout, cylinders, bankAngle, bore: 86, stroke: 86, compression: 10, boost: 0, fuel: 'petrol', redline: 7000,
      }));
      expect(e.geometry.cylinders).toHaveLength(cylinders);
      e.start(); run(e, 6);
      expect(e.running, `${layout}${cylinders}@${bankAngle}`).toBe(true);
      expect(Number.isFinite(e.torque)).toBe(true);
    }
}, 20000);
