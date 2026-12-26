import { CATALOG, CustomInput, CYLINDER_CHOICES, customSpec } from './core/catalog';
import { EngineSpec } from './core/spec';
import { DUMPS, RANGES, airsFor, fuellingsFor, Tuning, stockTuning } from './core/tuning';
import { BOXES, BoxKind } from './core/drivetrain';
import { SKINS, Skin } from './ui/cluster';
import { PAINTS, ViewMode, VIEW_MODES } from './scene/materials';
import { Lang } from './ui/i18n';

export interface State {
  engine: string;
  custom: CustomInput;
  /** Tuning kept per engine; only engines that were touched are stored. */
  tuning: Record<string, Tuning>;
  paint: string;
  view: ViewMode;
  pace: number;
  lang: Lang;
  volume: number;
  mix: [number, number, number];
  slowSound: boolean;
  limiter: boolean;
  /** Gearbox chosen for an engine; untouched engines keep the one from the factory. */
  boxes: Record<string, BoxKind>;
  dash: Skin | 'auto';
  labels: boolean;
}

const KEY = 'four-strokes';
const defaults = (): State => ({
  engine: 'v8-cross',
  custom: { layout: 'v', cylinders: 4, bankAngle: 90, bore: 80, stroke: 60, compression: 12, boost: 0, fuel: 'petrol', redline: 11000 },
  tuning: {}, paint: PAINTS[0], view: 'cut', pace: 0.05,
  lang: (navigator.language ?? 'uk').startsWith('en') ? 'en' : 'uk',
  volume: 0.8, mix: [1, 1, 1], slowSound: false, limiter: true, boxes: {}, dash: 'auto', labels: false,
});

export const stockSpec = (s: State): EngineSpec => (s.engine === 'custom' ? customSpec(s.custom) : CATALOG.find((e) => e.id === s.engine) ?? CATALOG[0]);
export const tuningOf = (s: State): Tuning => s.tuning[s.engine] ?? stockTuning(stockSpec(s));

const oneOf = <T,>(v: unknown, list: readonly T[], or: T): T => (list.includes(v as T) ? (v as T) : or);
const within = (v: unknown, [a, b]: readonly [number, number, number], or: number): number => (Number.isFinite(+(v as number)) && v !== null && v !== '' ? Math.min(b, Math.max(a, +(v as number))) : or);

/** Links and storage are untrusted: every value is checked against what the interface allows. */
export function cleanTuning(spec: EngineSpec, raw: Partial<Record<keyof Tuning, unknown>>): Tuning {
  const d = stockTuning(spec);
  return {
    exhaust: oneOf(raw.exhaust, ['stock', 'sport', 'open'], d.exhaust), intake: oneOf(raw.intake, ['stock', 'filter', 'trumpets'], d.intake),
    cam: oneOf(raw.cam, ['stock', 'sport', 'race'], d.cam), flywheel: oneOf(raw.flywheel, ['stock', 'light'], d.flywheel),
    air: oneOf(raw.air, airsFor(spec), d.air), fuelling: oneOf(raw.fuelling, fuellingsFor(spec), d.fuelling), dump: oneOf(raw.dump, DUMPS, d.dump),
    crackle: oneOf(raw.crackle, ['off', 'burble', 'pops'], d.crackle),
    boost: within(raw.boost, RANGES.boost(spec), d.boost), bore: within(raw.bore, RANGES.bore(spec), d.bore), stroke: within(raw.stroke, RANGES.stroke(spec), d.stroke),
    compression: within(raw.compression, RANGES.compression(spec), d.compression), redline: within(raw.redline, RANGES.redline(spec), d.redline),
  };
}
function cleanCustom(raw: Partial<Record<keyof CustomInput, unknown>>, d: CustomInput): CustomInput {
  const layout = oneOf(raw.layout, ['inline', 'v', 'boxer', 'radial'] as const, d.layout);
  return {
    layout, cylinders: oneOf(+(raw.cylinders as number), CYLINDER_CHOICES[layout], CYLINDER_CHOICES[layout][2]),
    bankAngle: within(raw.bankAngle, [15, 120, 1], d.bankAngle), bore: within(raw.bore, [40, 300, 1], d.bore), stroke: within(raw.stroke, [35, 350, 1], d.stroke),
    compression: within(raw.compression, [6, 24, 0.1], d.compression), boost: 0, fuel: oneOf(raw.fuel, ['petrol', 'diesel'], d.fuel), redline: within(raw.redline, [800, 18000, 100], d.redline),
  };
}

export function load(): State {
  const s = defaults();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<State>;
    Object.assign(s, {
      engine: oneOf(raw.engine, [...CATALOG.map((e) => e.id), 'custom'], s.engine), custom: cleanCustom(raw.custom ?? {}, s.custom),
      paint: oneOf(raw.paint, PAINTS, s.paint), view: oneOf(raw.view, VIEW_MODES, s.view), pace: oneOf(raw.pace, [1, 0.2, 0.05, 0.01], s.pace), lang: oneOf(raw.lang, ['uk', 'en'], s.lang),
      volume: within(raw.volume, [0, 1, 0.01], s.volume), mix: s.mix.map((m, i) => within(raw.mix?.[i], [0, 1.5, 0.01], m)), slowSound: raw.slowSound === true, limiter: raw.limiter !== false,
      dash: oneOf(raw.dash, ['auto', ...SKINS] as const, 'auto'), labels: raw.labels === true,
      boxes: Object.fromEntries(Object.entries(raw.boxes ?? {}).filter(([id, k]) => (id === 'custom' || CATALOG.some((e) => e.id === id)) && Object.hasOwn(BOXES, k))),
    });
    for (const [id, tune] of Object.entries(raw.tuning ?? {})) {
      const spec = id === 'custom' ? customSpec(s.custom) : CATALOG.find((e) => e.id === id);
      if (spec) s.tuning[id] = cleanTuning(spec, tune);
    }
  } catch { /* damaged storage: start from the defaults */ }
  const link = new URLSearchParams(location.hash.slice(1));
  const id = link.get('e');
  if (id && (id === 'custom' || CATALOG.some((e) => e.id === id))) {
    const raw = Object.fromEntries(link);
    s.engine = id;
    if (id === 'custom') s.custom = cleanCustom({ ...raw, bore: raw.cb, stroke: raw.cs, compression: raw.cc, redline: raw.cr }, s.custom);
    s.tuning[id] = cleanTuning(stockSpec(s), raw);
    if (VIEW_MODES.includes(raw.view as ViewMode)) s.view = raw.view as ViewMode;
    if (PAINTS.includes(`#${raw.paint}`)) s.paint = `#${raw.paint}`;
  }
  return s;
}
export function save(s: State): void { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode */ } }

export function shareLink(s: State): string {
  const q = new URLSearchParams({ e: s.engine });
  const stock = stockTuning(stockSpec(s));
  for (const [k, v] of Object.entries(tuningOf(s))) if (v !== stock[k as keyof Tuning]) q.set(k, String(v));
  if (s.engine === 'custom') {
    const c = s.custom;
    for (const [k, v] of Object.entries({ layout: c.layout, cylinders: c.cylinders, bankAngle: c.bankAngle, fuel: c.fuel, cb: c.bore, cs: c.stroke, cc: c.compression, cr: c.redline })) q.set(k, String(v));
  }
  if (s.view !== 'cut') q.set('view', s.view);
  if (s.paint !== PAINTS[0]) q.set('paint', s.paint.slice(1));
  // The Android app has no public address of its own, so its links point to the site.
  const page = location.hostname === 'localhost' && !location.port ? 'https://riasj1dar.github.io/EngineSimulator/' : location.href.split('#')[0];
  return `${page}#${q}`;
}
