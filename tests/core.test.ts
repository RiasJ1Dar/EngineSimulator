import { describe, expect, it } from 'vitest';
import { CATALOG } from '../src/core/catalog';
import { dynoCurve } from '../src/core/cycle';
import { cranksOf, endsOf, isMultiCrank, pinAngle } from '../src/core/multicrank';
import { EngineSpec, TOROID, buildGeometry, displacement, hasCycle, isTwoStroke, mod, pinDistance, shaftRatio, toroidGap } from '../src/core/spec';

const get = (id: string): EngineSpec => CATALOG.find((s) => s.id === id)!;
const order = (id: string) => buildGeometry(get(id)).firingOrder.map((i) => i + 1).join('-');
const intervals = (s: EngineSpec) => {
  const f = buildGeometry(s).cylinders.map((c) => c.fireAngle).sort((a, b) => a - b);
  return f.map((a, i) => (i + 1 < f.length ? f[i + 1] : f[0] + 720) - a);
};

describe('crankshaft', () => {
  it('uses the real firing orders', () => {
    expect(order('i4')).toBe('1-3-4-2');
    expect(order('i6')).toBe('1-5-3-6-2-4');
    expect(order('v8-cross')).toBe('1-8-4-3-6-5-7-2');
    expect(order('v12')).toBe('1-7-5-11-3-9-6-12-2-8-4-10');
    expect(order('radial9')).toBe('1-3-5-7-9-2-4-6-8');
  });
  it('derives the known crank shapes from them', () => {
    const throws = (id: string) => [...new Set(buildGeometry(get(id)).cylinders.map((c) => c.throwAngle))].sort((a, b) => a - b);
    expect(throws('i4')).toEqual([0, 180]);
    expect(throws('v8-cross')).toEqual([45, 135, 225, 315]);
    expect(throws('v8-flat')).toEqual([135, 315]);
    expect(throws('v12')).toHaveLength(3);
    expect(throws('radial9')).toEqual([0]);
  });
  it('shares crankpins inside V rows and opposes them in boxers', () => {
    for (const s of CATALOG.filter((x) => x.layout === 'v' && !x.id.startsWith('v6') && !x.twoStroke)) {
      const g = buildGeometry(s);
      for (const c of g.cylinders) expect(c.throwAngle).toBeCloseTo(g.cylinders.find((o) => o.row === c.row)!.throwAngle);
    }
    for (const s of CATALOG.filter((x) => x.layout === 'boxer')) {
      const g = buildGeometry(s);
      for (const c of g.cylinders.filter((x) => x.slot === 0)) {
        const o = g.cylinders.find((x) => x.row === c.row && x.slot === 1)!;
        expect(mod(c.throwAngle - o.throwAngle, 360)).toBeCloseTo(180);
      }
    }
  });
  it('fires evenly except where real engines do not', () => {
    for (const s of CATALOG) {
      if (!hasCycle(s) || ['i2', 'v2', 'v2-naked', 'v4-proto', 'toroidal', 'steam', 'stirling'].includes(s.id)) continue;
      const cycle = isTwoStroke(s) ? 360 : 720;
      const f = buildGeometry(s).cylinders.map((c) => c.fireAngle).sort((a, b) => a - b);
      f.forEach((a, i) => expect((i + 1 < f.length ? f[i + 1] : f[0] + cycle) - a, s.id).toBeCloseTo(cycle / s.cylinders));
    }
    expect(intervals(get('v2')).sort()).toEqual([315, 405]);
    expect(intervals(get('i2')).sort()).toEqual([270, 450]);
  });
  it('puts every piston at TDC when it fires', () => {
    for (const s of CATALOG.filter((x) => hasCycle(x) && !isMultiCrank(x) && !['toroidal', 'wankel', 'steam', 'axial', 'stirling'].includes(x.layout))) for (const c of buildGeometry(s).cylinders) {
      const a = ((c.fireAngle + c.throwAngle - c.bank) * Math.PI) / 180;
      expect(pinDistance(a, s.stroke / 2, s.rod)).toBeCloseTo(s.stroke / 2 + s.rod);
    }
  });
});

describe('engines with several crankshafts', () => {
  it.each(CATALOG.filter(isMultiCrank))('$id: every piston hangs on one crankshaft that really could be made', (s) => {
    const cranks = cranksOf(s);
    // All pistons of a row that share a crankpin must agree where it is, at any time.
    const pins = new Map<string, Set<number>>();
    for (const c of buildGeometry(s).cylinders) for (const e of endsOf(s, c)) {
      const key = `${e.crank}/${c.row}`;
      if (!pins.has(key)) pins.set(key, new Set());
      pins.get(key)!.add(Math.round(mod(pinAngle(e, cranks[e.crank], c, 0), 360)) % 360);
    }
    for (const [key, set] of pins) expect(set.size, `${s.id} ${key} ${[...set]}`).toBe(1);
  });
  it('fires the Deltic every 20 degrees', () => {
    expect(new Set(buildGeometry(get('deltic')).cylinders.map((c) => c.fireAngle)).size).toBe(18);
  });
});

describe('toroidal engine', () => {
  const s = get('toroidal');
  it('fires sixteen times per shaft turn, two opposite pockets at once', () => {
    const f = buildGeometry(s).cylinders.map((c) => c.fireAngle);
    expect(new Set(f).size).toBe(4);
    expect(f.length * shaftRatio(s) * 360 / 720).toBe(16);
  });
  it('squeezes every pocket next to a spark plug, and its pistons never touch', () => {
    for (const c of buildGeometry(s).cylinders) {
      const centre = mod(c.fireAngle / 4 + 22.5 + 45 * c.index, 180);
      expect(centre).toBeCloseTo(TOROID.plugs[0]);
    }
    expect(toroidGap(s.compression, 0)).toBeGreaterThan(2);
    expect(toroidGap(s.compression, 180) / toroidGap(s.compression, 0)).toBeCloseTo(s.compression);
  });
});

describe('performance', () => {
  it('gives believable figures for a 2.0 inline four', () => {
    const s = get('i4');
    expect(displacement(s)).toBeCloseTo(2, 1);
    const d = dynoCurve(s);
    const torque = Math.max(...d.map((p) => p.torque));
    const power = Math.max(...d.map((p) => p.power));
    expect(torque).toBeGreaterThan(170); expect(torque).toBeLessThan(225);
    expect(power).toBeGreaterThan(95); expect(power).toBeLessThan(140);
  });
});
