/** Bolt-on parts and machining. Everything is available for every engine; nothing is locked. */
import { Blower, Dump, EngineSpec, Fuelling, hasCycle, isExternal, isJet } from './spec';

/** How the air gets in: by itself, pushed by exhaust turbines or by a compressor on a belt. */
export const AIRS = ['none', 'turbo1', 'turbo2', 'turbo4', 'roots', 'centrifugal', 'twin'] as const;
export type Air = (typeof AIRS)[number];
export const FUELLINGS: Fuelling[] = ['carb', 'port', 'direct'];
export const DUMPS: Dump[] = ['recirculate', 'atmosphere', 'none'];

export interface Tuning {
  exhaust: 'stock' | 'sport' | 'open';
  intake: 'stock' | 'filter' | 'trumpets';
  cam: 'stock' | 'sport' | 'race';
  flywheel: 'stock' | 'light';
  air: Air;
  fuelling: Fuelling;
  dump: Dump;
  boost: number;
  bore: number;
  stroke: number;
  compression: number;
  redline: number;
  crackle: 'off' | 'burble' | 'pops';
}

const TURBOS: Record<Air, number> = { none: 0, turbo1: 1, turbo2: 2, turbo4: 4, roots: 0, centrifugal: 0, twin: 1 };
export const turboCount = (t: Pick<Tuning, 'air'>): number => TURBOS[t.air];
const stockAir = (s: EngineSpec): Air => {
  if (isExternal(s) || !s.boost) return 'none';
  if (s.blower) return s.blower;
  const n = s.turbos ?? (s.layout === 'v' ? 2 : 1);
  return n >= 4 ? 'turbo4' : n === 2 ? 'turbo2' : 'turbo1';
};
/** What fits the engine: a compressor needs somewhere to sit, a spinning rotary cannot carry one at all. */
export function airsFor(s: EngineSpec): readonly Air[] {
  if (!hasCycle(s) || isExternal(s) || s.spinning || s.twoStroke === 'loop') return ['none'];
  switch (s.layout) {
    case 'wankel': return ['none', 'turbo1', 'turbo2'];
    case 'toroidal': case 'axial': return ['none', 'turbo1', 'turbo2', 'turbo4'];
    case 'h': case 'u': case 'opposed': case 'deltic': return ['none', 'turbo1', 'turbo2', 'centrifugal'];
    case 'radial': return ['none', 'turbo1', 'turbo2', 'centrifugal'];
    case 'fan': case 'x': return ['none', 'turbo1', 'turbo2', 'turbo4', 'centrifugal'];
    default: return s.crosshead ? ['none', 'turbo1', 'turbo2', 'turbo4'] : AIRS;
  }
}
/** Diesels always inject straight into the cylinder. */
export function fuellingsFor(s: EngineSpec): readonly Fuelling[] {
  if (s.fuel !== 'petrol' || s.layout === 'toroidal') return [stockFuelling(s)];
  return s.spinning ? ['carb'] : s.layout === 'wankel' || s.layout === 'axial' || s.layout === 'u' || s.layout === 'h' ? ['carb', 'port'] : FUELLINGS;
}
export const stockFuelling = (s: EngineSpec): Fuelling => s.fuelling ?? (s.fuel === 'diesel' ? 'direct' : 'port');

export const stockTuning = (s: EngineSpec): Tuning => ({
  exhaust: 'stock', intake: 'stock', cam: 'stock', flywheel: 'stock',
  air: stockAir(s), fuelling: stockFuelling(s), dump: 'recirculate',
  boost: s.boost || 0.8,
  bore: s.bore, stroke: s.stroke, compression: s.compression, redline: s.redline,
  crackle: 'burble',
});

type Range = readonly [number, number, number];
export const RANGES = {
  bore: (s: EngineSpec): Range => [Math.round(s.bore * 0.8), Math.round(s.bore * 1.25), 0.5],
  stroke: (s: EngineSpec): Range => [Math.round(s.stroke * 0.7), Math.round(s.stroke * 1.4), 0.5],
  compression: (s: EngineSpec): Range =>
    isJet(s) ? [Math.max(1.5, Math.round(s.compression * 0.4)), Math.round(s.compression * 2), s.compression > 10 ? 1 : 0.1]
      : s.fuel === 'steam' ? [8, 20, 0.5] : s.fuel === 'heat' ? [1.5, 4, 0.1] : s.fuel === 'diesel' ? [13, 24, 0.1] : [4.5, 16, 0.1],
  boost: (s: EngineSpec): Range => (s.fuel === 'steam' ? [5, 25, 0.5] : s.fuel === 'heat' ? [1, 20, 0.5] : [0.1, 3, 0.05]),
  redline: (s: EngineSpec): Range => {
    const step = s.redline > 1000 ? 100 : s.redline > 200 ? 10 : 1;
    return [Math.round((s.redline * 0.6) / step) * step, Math.round((s.redline * 1.7) / step) * step, step];
  },
};

const EXHAUST = { stock: { gain: 0, muffler: 1 }, sport: { gain: 0.02, muffler: 0.45 }, open: { gain: 0.035, muffler: 0 } };
const INTAKE = { stock: 0, filter: 0.012, trumpets: 0.03 };
const CAM = {
  stock: { gain: 0, tuned: 1, peaky: 1, idle: 1 },
  sport: { gain: 0.03, tuned: 1.12, peaky: 1.35, idle: 1.12 },
  race: { gain: 0.06, tuned: 1.28, peaky: 1.9, idle: 1.35 },
};
/** A venturi strangles the flow a little; fuel sprayed into the cylinder cools the charge. */
const FUELLING: Record<Fuelling, number> = { carb: -0.035, port: 0, direct: 0.015 };
export const CRACKLE = { off: 0, burble: 0.35, pops: 1 };
export const INTAKE_LEVEL = { stock: 1, filter: 1.5, trumpets: 2.3 };

/** Cylinder pressure the fuel tolerates before it detonates, as compression × boost. */
export function knockLevel(s: Pick<EngineSpec, 'fuel' | 'compression' | 'boost' | 'bore' | 'fuelling' | 'layout'>): number {
  if (s.fuel !== 'petrol') return 0;
  const cooled = s.fuelling === 'direct' ? 1.3 : s.fuelling === 'carb' ? -0.5 : 0;
  // A rotor's chamber is long and thin; its size is not that of the housing width.
  const bore = s.layout === 'wankel' ? 90 : s.bore;
  const severity = s.compression * (1 + s.boost) ** 0.62 * (bore / 90) ** 0.12 - cooled;
  return Math.min(1, Math.max(0, (severity - 16.6) / 5));
}

export function applyTuning(stock: EngineSpec, t: Tuning): EngineSpec {
  const cam = CAM[t.cam];
  const boost = t.air !== 'none' || isExternal(stock) ? t.boost : 0;
  const blower: Blower | undefined = t.air === 'roots' || t.air === 'centrifugal' || t.air === 'twin' ? t.air : undefined;
  const fuelGain = stock.fuel === 'petrol' ? FUELLING[t.fuelling] - FUELLING[stockFuelling(stock)] : 0;
  const spec: EngineSpec = {
    ...stock,
    bore: t.bore,
    stroke: t.stroke,
    // Keep the rod long enough for the stroke.
    rod: stock.layout === 'wankel' ? stock.rod : Math.max(stock.rod, t.stroke * 1.45),
    compression: t.compression,
    boost,
    turbos: turboCount(t),
    blower,
    fuelling: t.fuelling,
    dump: t.dump,
    redline: t.redline,
    idle: t.cam === 'stock' ? stock.idle : Math.round((stock.idle * cam.idle) / 10) * 10,
    tuned: Math.min(stock.tuned * cam.tuned, t.redline),
    inertia: stock.inertia * (t.flywheel === 'light' ? 0.6 : 1),
    breathing: (stock.breathing ?? 1) + cam.gain + EXHAUST[t.exhaust].gain + INTAKE[t.intake] + fuelGain,
    peaky: cam.peaky,
    exhaust: { ...stock.exhaust, muffler: stock.exhaust.muffler * EXHAUST[t.exhaust].muffler },
  };
  spec.knock = knockLevel(spec);
  return spec;
}
