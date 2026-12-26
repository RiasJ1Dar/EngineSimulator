import { EngineSpec, sweptVolume } from './spec';

/** Older and simpler engines breathe through a carburettor, the latest inject straight into the cylinder. */
const CARB = ['single', 'single-2t', 'saw', 'v2', 'i8', 'v8-cross-blower', 'flat12', 'boxer6-air', 'radial5', 'radial9', 'radial18', 'rotary9', 'square4', 'w12-fan', 'h24', 'x24', 'i4-carb', 'axial7'];
const DIRECT = ['i3', 'i4-turbo', 'i4-miller', 'i6', 'v6', 'v6-turbo', 'v8-cross-turbo', 'boxer6', 'v12', 'v10', 'i5'];

export const GROUPS = ['moto', 'car', 'heavy', 'air', 'jet', 'rotary', 'outside', 'rare'] as const;
export type Group = (typeof GROUPS)[number];
export interface Entry extends EngineSpec { group: Group; name: [uk: string, en: string] }

type Sizes = [bore: number, stroke: number, compression: number, rod?: number];
type Speeds = [idle: number, redline: number, tuned: number, inertia: number];
type Pipes = [length: number, unequal: number, muffler: number];

const make = (
  group: Group, id: string, name: [string, string], layout: EngineSpec['layout'], cylinders: number,
  [bore, stroke, compression, rod = stroke * 1.65]: Sizes, [idle, redline, tuned, inertia]: Speeds, [length, unequal, muffler]: Pipes, more: Partial<EngineSpec> = {},
): Entry => ({
  fuelling: CARB.includes(id) ? 'carb' : DIRECT.includes(id) ? 'direct' : undefined,
  group, id, name, layout, cylinders, bankAngle: layout === 'boxer' ? 180 : 0, bore, stroke, rod, compression, fuel: 'petrol', boost: 0,
  idle, redline, tuned, inertia, exhaust: { length, unequal, muffler }, ...more,
});
const V = (bankAngle: number, more: Partial<EngineSpec> = {}): Partial<EngineSpec> => ({ bankAngle, ...more });

/** Every engine is open from the start. Dimensions are typical for the type, not a specific product. */
export const CATALOG: Entry[] = [
  make('moto', 'single', ['Одноциліндровий', 'Big single'], 'inline', 1, [95, 63, 12, 112], [1500, 9000, 6800, 0.012], [1.1, 0, 0.25]),
  make('moto', 'single-2t', ['Двотактний, 125 см³', 'Two-stroke 125'], 'inline', 1, [54, 54.5, 9, 105], [1800, 12500, 9800, 0.0022], [0.95, 0, 0.2], { twoStroke: 'loop', airCooled: true }),
  make('moto', 'saw', ['Гоночна бензопила, 2 такти', 'Hot saw, two-stroke'], 'inline', 1, [80, 60, 10, 112], [2400, 13500, 10800, 0.004], [0.55, 0, 0], { twoStroke: 'loop', airCooled: true }),
  make('moto', 'i2', ['Паралельний твін, 270°', 'Parallel twin, 270°'], 'inline', 2, [92, 68, 11.5, 125], [1250, 9000, 6200, 0.025], [1.2, 0.1, 0.3]),
  make('moto', 'i3-bike', ['Рядна трійка, мотоцикл', 'Inline three, bike'], 'inline', 3, [78, 52, 13, 98], [1300, 13500, 9800, 0.012], [1.1, 0.12, 0.25]),
  make('moto', 'i4-bike', ['Літрова четвірка, мотоцикл', 'Superbike four'], 'inline', 4, [80, 49.7, 13.2, 99], [1200, 14500, 10800, 0.012], [1.1, 0.06, 0.2]),
  make('moto', 'v2', ['V-twin, 45°', 'V-twin, 45°'], 'v', 2, [100, 111, 10, 190], [800, 5600, 3300, 0.09], [1.3, 0.45, 0.2], V(45)),
  make('moto', 'v2-naked', ['V-twin, 90°', 'V-twin, 90°'], 'v', 2, [94, 66, 12.5, 124], [1250, 10500, 7600, 0.02], [1.2, 0.3, 0.2], V(90)),
  make('moto', 'v4-proto', ['Гоночний V4, 90°', 'Prototype V4, 90°'], 'v', 4, [81, 48.5, 14, 100], [1800, 17500, 12800, 0.008], [0.9, 0.25, 0], V(90)),

  make('car', 'i3', ['Рядна трійка, турбо', 'Inline three, turbo'], 'inline', 3, [72, 82, 10, 137], [900, 6500, 3600, 0.09], [1.8, 0.1, 0.6], { boost: 0.8 }),
  make('car', 'i4', ['Рядна четвірка', 'Inline four'], 'inline', 4, [86, 86, 10.5, 145], [850, 7000, 4600, 0.12], [1.9, 0.1, 0.5]),
  make('car', 'i4-carb', ['Карбюраторна четвірка, 1970-ті', 'Carburettor four, 1970s'], 'inline', 4, [79, 80, 8.5, 134], [850, 5800, 3400, 0.13], [1.9, 0.12, 0.5]),
  make('car', 'i4-roots', ['Четвірка з компресором', 'Supercharged four'], 'inline', 4, [82, 85, 9, 142], [850, 6800, 4500, 0.12], [1.8, 0.1, 0.4], { boost: 0.6, blower: 'roots' }),
  make('car', 'i4-twin', ['Четвірка, компресор і турбіна', 'Twincharged four'], 'inline', 4, [76.5, 75.6, 9.7, 135], [850, 6800, 4200, 0.11], [1.8, 0.1, 0.4], { boost: 1.4, blower: 'twin', turbos: 1 }),
  make('car', 'i4-miller', ['Четвірка Аткінсона — Міллера', 'Atkinson–Miller four'], 'inline', 4, [80.5, 88.3, 13.5, 145], [950, 5600, 3700, 0.12], [2.1, 0.08, 0.75], { breathing: 0.82 }),
  make('car', 'i4-turbo', ['Рядна четвірка, турбо', 'Inline four, turbo'], 'inline', 4, [82.5, 92.8, 9.6, 148], [850, 6800, 4000, 0.12], [1.9, 0.12, 0.4], { boost: 1.3 }),
  make('car', 'i4-high', ['Обертова четвірка', 'High-revving four'], 'inline', 4, [87, 84, 11.7, 144], [900, 9000, 6600, 0.09], [1.6, 0.08, 0.25]),
  make('car', 'i4-diesel', ['Дизельна четвірка', 'Diesel four'], 'inline', 4, [83, 92, 16.5, 145], [800, 4800, 2500, 0.2], [2.2, 0.1, 0.65], { fuel: 'diesel', boost: 1.5 }),
  make('car', 'i5', ['Рядна п’ятірка, турбо', 'Inline five, turbo'], 'inline', 5, [82.5, 92.8, 10, 144], [850, 7000, 4300, 0.15], [1.9, 0.35, 0.35], { boost: 1.1 }),
  make('car', 'i6', ['Рядна шістка', 'Inline six'], 'inline', 6, [84, 89.6, 11, 140], [750, 7600, 5000, 0.17], [2, 0.08, 0.4]),
  make('car', 'i6-turbo', ['Рядна шістка, велика турбіна', 'Inline six, big turbo'], 'inline', 6, [86, 86, 8.8, 142], [850, 7400, 4600, 0.17], [2, 0.1, 0.25], { boost: 1.4 }),
  make('car', 'i6-twin', ['Рядна шістка, дві турбіни', 'Inline six, twin turbo'], 'inline', 6, [86, 73.7, 8.6, 122], [900, 8000, 5000, 0.16], [1.9, 0.1, 0.3], { boost: 1, turbos: 2 }),
  make('car', 'i8', ['Рядна вісімка, 1930-ті', 'Straight eight, 1930s'], 'inline', 8, [84, 111, 6.5, 200], [500, 4300, 2500, 0.45], [2.6, 0.12, 0.6]),
  make('car', 'vr6', ['VR6, 15°', 'VR6, 15°'], 'w', 6, [84, 95.9, 11.3, 164], [700, 6500, 4300, 0.17], [1.9, 0.4, 0.4], V(15)),
  make('car', 'v6', ['V6, 60°', 'V6, 60°'], 'v', 6, [94, 83, 11.3, 147], [700, 7000, 4700, 0.17], [1.9, 0.25, 0.45], V(60)),
  make('car', 'v6-turbo', ['V6, дві турбіни', 'V6, twin turbo'], 'v', 6, [95.5, 88.4, 9, 165], [750, 7000, 4500, 0.16], [1.8, 0.25, 0.35], V(60, { boost: 1.1 })),
  make('car', 'v8-cross', ['V8, хрестоподібний вал', 'V8, cross-plane'], 'v', 8, [103, 92, 10.9, 155], [650, 6600, 4400, 0.28], [1.7, 0.6, 0.2], V(90)),
  make('car', 'v8-flat', ['V8, плаский вал', 'V8, flat-plane'], 'v', 8, [94, 81, 12.5, 140], [950, 9000, 6200, 0.13], [1.4, 0.08, 0.15], V(90)),
  make('car', 'v8-cross-pickup', ['V8 пікапа', 'Pickup V8'], 'v', 8, [99.5, 92, 11, 155], [600, 5800, 3600, 0.32], [2.4, 0.5, 0.6], V(90)),
  make('car', 'v8-cross-turbo', ['V8, дві турбіни', 'V8, twin turbo'], 'v', 8, [86, 86, 8.6, 143], [650, 7200, 4400, 0.22], [1.8, 0.35, 0.3], V(90, { boost: 1.2 })),
  make('car', 'v8-cross-blower', ['V8 з компресором', 'Supercharged V8'], 'v', 8, [103.9, 90.9, 9.5, 158], [800, 6500, 4300, 0.3], [1.5, 0.6, 0.05], V(90, { boost: 0.8, blower: 'roots' })),
  make('car', 'v8-flat-race', ['Гоночний V8, 18 000 об/хв', 'Open-wheel V8, 18,000 rpm'], 'v', 8, [98, 39.7, 13, 102], [3800, 18000, 14800, 0.02], [0.75, 0.05, 0], V(90)),
  make('car', 'v10', ['V10, 72°', 'V10, 72°'], 'v', 10, [88, 79, 12, 138], [900, 9000, 6600, 0.13], [1.5, 0.1, 0.15], V(72)),
  make('car', 'v10-race', ['Гоночний V10, 19 000 об/хв', 'Grand prix V10, 19,000 rpm'], 'v', 10, [98, 39.7, 13.5, 102], [4000, 19000, 15800, 0.024], [0.7, 0.05, 0], V(72)),
  make('car', 'v12', ['V12, 60°', 'V12, 60°'], 'v', 12, [89, 80, 11.5, 140], [850, 8500, 6000, 0.2], [1.6, 0.08, 0.18], V(60)),
  make('car', 'flat12', ['Плаский V12, 180°', 'Flat twelve, 180°'], 'v', 12, [82, 78, 9.6, 136], [900, 7600, 5600, 0.2], [1.5, 0.1, 0.2], V(180)),
  make('car', 'w16', ['W16, чотири турбіни', 'W16, quad turbo'], 'w', 16, [86, 86, 9, 143], [800, 7000, 4500, 0.4], [1.9, 0.2, 0.35], V(90, { boost: 1.4, turbos: 4 })),
  make('car', 'boxer4', ['Опозитна четвірка, турбо', 'Flat four, turbo'], 'boxer', 4, [99.5, 79, 9.5, 131], [800, 7000, 4200, 0.14], [1.8, 1, 0.3], { boost: 0.9 }),
  make('car', 'boxer6', ['Опозитна шістка', 'Flat six'], 'boxer', 6, [102, 81.5, 12.5, 140], [900, 9000, 6100, 0.13], [1.5, 0.15, 0.2]),
  make('car', 'boxer6-air', ['Опозитна шістка, повітряна', 'Air-cooled flat six'], 'boxer', 6, [100, 76.4, 11.3, 127], [900, 6900, 4800, 0.13], [1.5, 0.25, 0.3], { airCooled: true }),

  // Rotor width, eccentricity, apex radius. Three chambers per rotor; speeds are those of the cycle, 2/3 of the shaft.
  make('rotary', 'wankel1', ['Ванкель, один ротор', 'Wankel, one rotor'], 'wankel', 3, [80, 15, 10, 105], [900, 5700, 4500, 0.05], [1, 0, 0.1]),
  make('rotary', 'wankel2', ['Ванкель, два ротори', 'Wankel, two rotors'], 'wankel', 6, [80, 15, 10, 105], [620, 6000, 5000, 0.09], [1.5, 0.05, 0.2]),
  make('rotary', 'wankel2-turbo', ['Ванкель, два ротори, турбо', 'Wankel, two rotors, turbo'], 'wankel', 6, [80, 15, 9, 105], [620, 5700, 4300, 0.09], [1.5, 0.05, 0.2], { boost: 0.8 }),
  make('rotary', 'wankel3', ['Ванкель, три ротори', 'Wankel, three rotors'], 'wankel', 9, [80, 15, 9, 105], [600, 5500, 4300, 0.12], [1.5, 0.05, 0.15], { boost: 0.7 }),
  make('rotary', 'wankel4', ['Ванкель, чотири ротори', 'Wankel, four rotors'], 'wankel', 12, [80, 15, 10, 105], [1100, 6300, 5400, 0.13], [1.2, 0.05, 0]),

  make('heavy', 'i6-diesel', ['Дизель вантажівки, R6', 'Truck diesel, inline 6'], 'inline', 6, [130, 160, 17.5, 255], [600, 2200, 1300, 2.6], [3, 0.15, 0.5], { fuel: 'diesel', boost: 2 }),
  make('heavy', 'v6-2t', ['Двотактний дизель вантажівки, V6', 'Two-stroke truck diesel, V6'], 'v', 6, [108, 127, 17, 223], [500, 2300, 1600, 1.2], [2.2, 0.3, 0.1], V(60, { fuel: 'diesel', twoStroke: 'uniflow', boost: 0.35, blower: 'roots' })),
  make('heavy', 'v12-tank', ['Танковий дизель, V12', 'Tank diesel, V12'], 'v', 12, [150, 180, 15, 320], [600, 2100, 1300, 4], [1.2, 0.15, 0.05], V(60, { fuel: 'diesel' })),
  make('heavy', 'v16-diesel', ['Дизель тепловоза, V16', 'Locomotive diesel, V16'], 'v', 16, [170, 190, 16, 340], [450, 1900, 1200, 16], [3.4, 0.2, 0.35], V(45, { fuel: 'diesel', boost: 2.2 })),
  make('heavy', 'v16-2t', ['Двотактний тепловозний, V16', 'Two-stroke locomotive, V16'], 'v', 16, [230, 254, 16, 580], [300, 950, 650, 90], [3.6, 0.2, 0.3], V(45, { fuel: 'diesel', twoStroke: 'uniflow', boost: 1 })),
  make('outside', 'steam', ['Парова машина паровоза', 'Steam locomotive'], 'steam', 4, [560, 710, 13, 2600], [20, 300, 120, 900], [1.5, 0.1, 0], { fuel: 'steam', boost: 14 }),

  make('heavy', 'ship6', ['Судновий дизель, 6 циліндрів', 'Marine diesel, 6 cylinders'], 'inline', 6, [500, 2000, 17, 2000], [30, 127, 90, 14000], [6, 0.1, 0.4], { fuel: 'diesel', twoStroke: 'uniflow', boost: 2.6, crosshead: 2350 }),
  make('heavy', 'ship8', ['Судновий гігант, 8 циліндрів', 'Container ship giant, 8 cylinders'], 'inline', 8, [960, 2500, 16, 2500], [25, 102, 75, 130000], [8, 0.1, 0.4], { fuel: 'diesel', twoStroke: 'uniflow', boost: 2.6, crosshead: 2950 }),

  make('air', 'radial5', ['Зірка, 5 циліндрів', 'Radial, 5 cylinders'], 'radial', 5, [105, 110, 6.5, 215], [500, 2600, 1700, 1.2], [0.8, 0.3, 0.05], { propeller: true }),
  make('air', 'radial9', ['Авіаційна зірка, 9', 'Aircraft radial, 9'], 'radial', 9, [146, 140, 6.7, 300], [450, 2500, 1700, 5], [0.9, 0.35, 0.05], { propeller: true, boost: 0.25, blower: 'centrifugal' }),
  make('air', 'radial18', ['Дворядна зірка, 18', 'Twin-row radial, 18'], 'radial', 18, [146, 152, 6.7, 330], [450, 2800, 1800, 11], [1, 0.35, 0.05], { propeller: true, boost: 0.5, blower: 'centrifugal' }),
  make('air', 'rotary9', ['Ротативний, 1-ша світова', 'Spinning rotary, WW1'], 'radial', 9, [110, 150, 5, 270], [400, 1300, 1100, 9], [0.15, 0.3, 0], { spinning: true, propeller: true }),
  make('air', 'w12-fan', ['W12 «віялом», 1920-ті', 'Broad-arrow W12, 1920s'], 'fan', 12, [140, 130, 6, 245], [500, 2600, 1800, 4], [0.7, 0.2, 0.05], { propeller: true }),
  make('air', 'x24', ['X24, чотири ряди', 'X24, four banks'], 'x', 24, [127, 140, 6, 260], [500, 3000, 2000, 8], [0.6, 0.2, 0.05], { propeller: true, boost: 0.5, blower: 'centrifugal' }),
  make('air', 'h24', ['H24, два колінвали', 'H24, two crankshafts'], 'h', 24, [127, 121, 7, 215], [600, 3700, 2600, 8], [0.6, 0.2, 0.05], { propeller: true, boost: 0.6, blower: 'centrifugal' }),
  make('air', 'jumo', ['Зустрічні поршні, 6 × 2', 'Opposed pistons, 6 × 2'], 'opposed', 6, [105, 160, 17, 270], [450, 2300, 1600, 5], [0.8, 0.15, 0.1], { fuel: 'diesel', twoStroke: 'uniflow', boost: 0.5, blower: 'centrifugal', propeller: true }),

  // Bore is the intake (or nozzle) diameter, compression the pressure ratio.
  make('jet', 'turbofan', ['Турбовентиляторний', 'Turbofan'], 'turbofan', 1, [1980, 1000, 40], [650, 2600, 2400, 1], [1, 0, 0], { fuel: 'kerosene' }),
  make('jet', 'turbojet', ['Турбореактивний з форсажем', 'Turbojet with afterburner'], 'turbojet', 1, [820, 1000, 13], [3200, 11200, 11000, 1], [1, 0, 0], { fuel: 'kerosene' }),
  make('jet', 'turboprop', ['Турбогвинтовий', 'Turboprop'], 'turboprop', 1, [500, 1000, 12], [9000, 21000, 20000, 1], [1, 0, 0], { fuel: 'kerosene' }),
  make('jet', 'pulsejet', ['Пульсуючий', 'Pulsejet'], 'pulsejet', 1, [550, 1000, 2.2], [2100, 2800, 2700, 1], [1, 0, 0], { fuel: 'kerosene' }),
  make('jet', 'ramjet', ['Прямотечійний', 'Ramjet'], 'ramjet', 1, [750, 1000, 25], [1500, 3700, 3500, 1], [1, 0, 0], { fuel: 'kerosene' }),
  make('jet', 'rocket', ['Рідинний ракетний', 'Liquid-fuel rocket'], 'rocket', 1, [920, 1000, 97], [14000, 36000, 36000, 1], [1, 0, 0], { fuel: 'kerosene' }),

  make('outside', 'stirling', ['Двигун Стірлінга', 'Stirling engine'], 'stirling', 1, [80, 50, 2.4, 140], [150, 1500, 700, 0.02], [0.5, 0, 0.6], { fuel: 'heat', boost: 4 }),
  // Bore is the rotor diameter, stroke the length of the stack, tuned the base speed.
  make('outside', 'electric', ['Електродвигун', 'Electric motor'], 'electric', 1, [160, 134, 1], [0, 16000, 6500, 0.045], [0.5, 0, 0.6], { fuel: 'electric' }),
  make('outside', 'induction', ['Асинхронний електромотор', 'Induction motor'], 'electric', 1, [130, 140, 1], [0, 1500, 1500, 0.035], [0.5, 0, 0.6], { fuel: 'electric', cage: true }),

  make('rare', 'square4', ['Квадратна четвірка', 'Square four'], 'u', 4, [65, 75, 7, 125], [900, 6000, 4200, 0.05], [1.2, 0.1, 0.3]),
  make('rare', 'deltic', ['«Дельтик»: 18 циліндрів, 36 поршнів', 'Deltic: 18 cylinders, 36 pistons'], 'deltic', 18, [130, 184, 15, 330], [600, 2000, 1400, 30], [1.8, 0.15, 0.2], { fuel: 'diesel', twoStroke: 'uniflow', boost: 0.6, blower: 'centrifugal' }),
  make('rare', 'axial7', ['Аксіальний, похила шайба', 'Axial, swashplate'], 'axial', 7, [82, 90, 9, 180], [700, 4500, 3000, 0.2], [1.2, 0.2, 0.3]),
  // Speeds are those of the cycle; the output shaft turns four times slower.
  make('rare', 'toroidal', ['Тороїдальний, 8 поршнів', 'Toroidal, 8 pistons'], 'toroidal', 8, [80, 100, 10, 200], [1400, 8800, 5400, 0.16], [1.3, 0.12, 0.2]),
];

export type CustomLayout = 'inline' | 'v' | 'boxer' | 'radial';
export interface CustomInput {
  layout: CustomLayout;
  cylinders: number;
  bankAngle: number;
  bore: number;
  stroke: number;
  compression: number;
  boost: number;
  fuel: 'petrol' | 'diesel';
  redline: number;
}

export const CYLINDER_CHOICES: Record<CustomLayout, number[]> = {
  inline: [1, 2, 3, 4, 5, 6, 7, 8],
  v: [2, 4, 6, 8, 10, 12, 14, 16],
  boxer: [2, 4, 6, 8, 10, 12],
  radial: [3, 5, 7, 9, 14, 18],
};

/** Fill in what the builder does not ask about, scaled from bore and stroke. */
export function customSpec(c: CustomInput): EngineSpec {
  const spec: EngineSpec = {
    ...c,
    id: 'custom',
    rod: c.stroke * (c.layout === 'radial' ? 2.05 : 1.68),
    idle: Math.round(Math.max(420, Math.min(1500, c.redline * 0.125)) / 10) * 10,
    tuned: c.redline * 0.64,
    inertia: 0,
    exhaust: { length: 1.7, unequal: c.layout === 'v' ? 0.4 : 0.15, muffler: 0.3 },
  };
  spec.inertia = 0.012 + 0.045 * (sweptVolume(spec) * 1000 * c.cylinders) ** 1.35 * (6500 / c.redline);
  return spec;
}
