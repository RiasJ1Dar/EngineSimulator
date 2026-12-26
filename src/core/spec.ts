/** Engine description and everything that follows from it: crank throws, firing angles, volumes. */

export type JetKind = 'turbofan' | 'turbojet' | 'turboprop' | 'pulsejet' | 'ramjet' | 'rocket';
export type LayoutType =
  | 'inline' | 'v' | 'boxer' | 'radial' | 'w' | 'fan' | 'x' | 'h' | 'u' | 'opposed' | 'deltic' | 'axial'
  | 'toroidal' | 'wankel' | 'steam' | 'stirling' | 'electric' | JetKind;
export type Fuel = 'petrol' | 'diesel' | 'steam' | 'heat' | 'kerosene' | 'electric';
export type Blower = 'roots' | 'centrifugal' | 'twin';
/** Carburettor, injection into the intake port, or straight into the cylinder. */
export type Fuelling = 'carb' | 'port' | 'direct';
export type Dump = 'recirculate' | 'atmosphere' | 'none';
export const JET_KINDS: LayoutType[] = ['turbofan', 'turbojet', 'turboprop', 'pulsejet', 'ramjet', 'rocket'];

export interface EngineSpec {
  id: string;
  layout: LayoutType;
  cylinders: number;
  /** Angle between the banks of a V engine, degrees. */
  bankAngle: number;
  /** Millimetres. */
  bore: number;
  stroke: number;
  rod: number;
  compression: number;
  fuel: Fuel;
  /** Peak boost above atmosphere, bar. 0 = naturally aspirated. */
  boost: number;
  idle: number;
  redline: number;
  /** Speed at which the engine breathes best, rpm. */
  tuned: number;
  /** Crankshaft inertia, kg·m²; flywheel and drive are added by the model. */
  inertia: number;
  /** Exhaust character for the sound model. */
  exhaust: { length: number; unequal: number; muffler: number };
  /** Gain in cylinder filling from tuning parts, 1 = stock. */
  breathing?: number;
  /** How narrow the useful speed range is: hot cams give up the low end. 1 = stock. */
  peaky?: number;
  turbos?: number;
  /** Compressor driven by the crankshaft; 'twin' adds a turbo for the top end. */
  blower?: Blower;
  fuelling?: Fuelling;
  /** Two-stroke: 'uniflow' has exhaust valves in the head, 'loop' has ports only. */
  twoStroke?: 'uniflow' | 'loop';
  /** Piston rod between piston and crosshead, mm (ship diesels). */
  crosshead?: number;
  airCooled?: boolean;
  /** The crankshaft stands still and everything else turns round it. */
  spinning?: boolean;
  propeller?: boolean;
  /** Where the pressure goes when the throttle shuts: back to the intake, out with a hiss, or into the compressor. */
  dump?: Dump;
  /** Electric: a cage of aluminium bars instead of magnets, dragged along by the field. */
  cage?: boolean;
  /** 0..1 detonation: too much compression and boost for the fuel. */
  knock?: number;
}

export interface CylinderGeometry {
  index: number;
  /** Direction of the cylinder axis seen from the front, degrees from vertical. */
  bank: number;
  bankIndex: number;
  /** Row along the crankshaft: cylinders of one row share a crank throw. */
  row: number;
  /** Order inside the row, for placing rods side by side. */
  slot: number;
  /** Crankpin angle relative to the crankshaft zero, degrees. */
  throwAngle: number;
  /** Crank angle at which this cylinder is at firing TDC, 0..720. */
  fireAngle: number;
}

export interface EngineGeometry {
  cylinders: CylinderGeometry[];
  /** Cylinder indices in the order they fire. */
  firingOrder: number[];
  rows: number;
  bankAngles: number[];
}

export const mod = (a: number, n: number): number => ((a % n) + n) % n;

/** Firing orders of straight engines; also used for each bank of a custom V. */
const INLINE_ORDER: Record<number, number[]> = {
  1: [1],
  2: [1, 2],
  3: [1, 3, 2],
  4: [1, 3, 4, 2],
  5: [1, 2, 4, 5, 3],
  6: [1, 5, 3, 6, 2, 4],
  7: [1, 3, 5, 7, 2, 4, 6],
  8: [1, 6, 2, 5, 8, 3, 7, 4],
};

/** [firing order, angle of the first bank]; the crank throws are derived from these. */
const KNOWN_V: Record<string, { order: number[]; first: (i: number) => number; row: (i: number) => number }> = {
  // Banks numbered 1-3-5 / 2-4-6, split crankpins give an even 120° interval.
  'v6': { order: [1, 2, 3, 4, 5, 6], first: (i) => (i % 2 ? -1 : 1), row: (i) => (i - 1) >> 1 },
  // Cross-plane crank, 1-8-4-3-6-5-7-2: two pulses in a row land in one bank — the V8 burble.
  'v8-cross': { order: [1, 8, 4, 3, 6, 5, 7, 2], first: (i) => (i % 2 ? 1 : -1), row: (i) => (i - 1) >> 1 },
  // Flat-plane crank: banks strictly alternate.
  'v8-flat': { order: [1, 8, 3, 6, 4, 5, 2, 7], first: (i) => (i <= 4 ? -1 : 1), row: (i) => (i - 1) % 4 },
  'v10': { order: [1, 6, 5, 10, 2, 7, 3, 8, 4, 9], first: (i) => (i <= 5 ? -1 : 1), row: (i) => (i - 1) % 5 },
  'v12': {
    order: [1, 7, 5, 11, 3, 9, 6, 12, 2, 8, 4, 10],
    first: (i) => (i <= 6 ? -1 : 1),
    row: (i) => (i - 1) % 6,
  },
};

/**
 * Toroidal engine: eight pistons in one ring-shaped cylinder, four on each of two rotors that take
 * turns catching up. The eight pockets between them each run two four-stroke cycles per shaft turn,
 * so the model's "crank angle" (720° per cycle) is four times the shaft angle.
 */
export const TOROID = { pistonArc: 18, meanGap: 27, plugs: [45, 225], intake: [150, 330], exhaust: [120, 300] };
/** Half of the swing of the gap between neighbouring pistons, degrees. */
export const toroidSwing = (compression: number): number => (TOROID.meanGap * (compression - 1)) / (compression + 1);
/** Mean ring radius, mm; the stroke is the arc by which a pocket grows. */
export const toroidRadius = (s: EngineSpec): number => s.stroke / ((2 * toroidSwing(s.compression) * Math.PI) / 180);
/** Free gap of a pocket at a cycle phase, degrees of ring. */
export const toroidGap = (compression: number, phase: number): number =>
  TOROID.meanGap - toroidSwing(compression) * Math.cos((phase * Math.PI) / 180);

/** Model crank turns per turn of the output shaft. */
export const shaftRatio = (s: EngineSpec): number => (s.layout === 'toroidal' ? 4 : s.layout === 'wankel' ? 2 / 3 : 1);

export const isJet = (s: Pick<EngineSpec, 'layout'>): boolean => JET_KINDS.includes(s.layout);
/** Pistons and a cycle: everything but jets and electric motors. */
export const hasCycle = (s: Pick<EngineSpec, 'layout'>): boolean => !isJet(s) && s.layout !== 'electric';
/** Heat comes from outside the cylinder. */
export const isExternal = (s: Pick<EngineSpec, 'fuel'>): boolean => s.fuel === 'steam' || s.fuel === 'heat';
/** Engines that finish a cycle in one crank turn; their tables simply hold two cycles per 720°. */
export const isTwoStroke = (s: EngineSpec): boolean => !!s.twoStroke || isExternal(s);

/**
 * Wankel dimensions, mm: the "bore" is the rotor width, the "stroke" the eccentricity and the "rod"
 * the distance from the rotor centre to an apex. Each of the three faces works like a cylinder and
 * needs three shaft turns per cycle.
 */
export function sweptVolume(s: EngineSpec): number {
  return s.layout === 'wankel'
    ? (3 * Math.sqrt(3) * s.stroke * s.rod * s.bore) / 1e9
    : (Math.PI / 4) * (s.bore / 1000) ** 2 * (s.stroke / 1000) * (s.layout === 'opposed' || s.layout === 'deltic' ? 2 : 1);
}

interface Draft { bank: number; bankIndex: number; row: number; slot: number; fireAngle: number }

function knownV(key: string, bankAngle: number): Draft[] {
  const { order, first, row } = KNOWN_V[key];
  const step = 720 / order.length;
  return order
    .map((_, k) => k + 1)
    .map((no) => {
      const side = first(no);
      return {
        bank: (side * bankAngle) / 2,
        bankIndex: side < 0 ? 0 : 1,
        row: row(no),
        slot: side < 0 ? 0 : 1,
        fireAngle: order.indexOf(no) * step,
      };
    });
}

/** Two-strokes fire once per turn; angles are within 0..360. */
function twoStrokeDraft(spec: EngineSpec): Draft[] {
  const n = spec.cylinders;
  const orders: Record<number, number[]> = { 1: [1], 2: [1, 2], 3: [1, 3, 2], 4: [1, 3, 2, 4], 5: [1, 4, 3, 2, 5], 6: [1, 5, 3, 4, 2, 6], 7: [1, 7, 2, 5, 4, 3, 6], 8: [1, 8, 3, 4, 7, 2, 5, 6] };
  const inline = (count: number) => orders[count].map((_, k) => (orders[count].indexOf(k + 1) * 360) / count);
  if (spec.layout !== 'v') return inline(n).map((fireAngle, row) => ({ bank: 0, bankIndex: 0, row, slot: 0, fireAngle }));
  const half = n / 2;
  // A 45° V16 needs paired throws 22.5° apart to fire evenly.
  const left = n === 16 ? [0, 270, 90, 180, 202.5, 112.5, 292.5, 22.5] : inline(half);
  return [0, 1].flatMap((side) => left.map((a, row) => ({
    bank: ((side ? 1 : -1) * spec.bankAngle) / 2, bankIndex: side, row, slot: side, fireAngle: mod(a + side * spec.bankAngle, 360),
  })));
}

/** Several banks sharing the crankpins of each row: spread the firings over both crank turns as evenly as possible. */
function sharedPins(rows: number, banks: number[], pin: (row: number) => number): Draft[] {
  const list = banks.flatMap((bank, slot) => Array.from({ length: rows }, (_, row) => ({ bank, bankIndex: slot, row, slot, fireAngle: mod(bank - pin(row), 360) })));
  // Cylinders that share an angle take different turns.
  const seen = new Set<number>();
  for (const d of list) { if (seen.has(d.fireAngle)) d.fireAngle += 360; seen.add(d.fireAngle); }
  return list;
}

function draft(spec: EngineSpec): Draft[] {
  const n = spec.cylinders;
  if (spec.twoStroke && spec.layout === 'inline') return twoStrokeDraft(spec);
  if (spec.layout === 'inline') {
    // A 270° parallel twin; everything else fires evenly.
    if (n === 2) return [0, 270].map((fireAngle, row) => ({ bank: 0, bankIndex: 0, row, slot: 0, fireAngle }));
    const order = INLINE_ORDER[n];
    return order.map((_, k) => ({
      bank: 0, bankIndex: 0, row: k, slot: 0, fireAngle: (order.indexOf(k + 1) * 720) / n,
    }));
  }
  if (spec.layout === 'toroidal')
    // Opposite pockets reach the two spark plugs together.
    return Array.from({ length: n }, (_, j) => ({ bank: 0, bankIndex: j < n / 2 ? 0 : 1, row: 0, slot: 0, fireAngle: mod(90 - 180 * j, 720) }));
  if (!hasCycle(spec) || spec.layout === 'stirling') return [{ bank: 0, bankIndex: 0, row: 0, slot: 0, fireAngle: 0 }];
  if (spec.layout === 'wankel')
    return Array.from({ length: n }, (_, i) => {
      const rotor = Math.floor(i / 3);
      const rotors = n / 3;
      return { bank: 0, bankIndex: 0, row: rotor, slot: i % 3, fireAngle: mod(-240 * (i % 3) + (240 / rotors) * rotor, 720) };
    });
  // Two double-acting cylinders with cranks at right angles; slots are the front and rear ends.
  if (spec.layout === 'steam')
    return [0, 1].flatMap((row) => [0, 1].map((slot) => ({ bank: 0, bankIndex: row, row, slot, fireAngle: row * 90 + slot * 180 })));
  if (spec.layout === 'w' && n <= 8) {
    // VR: a straight engine whose cylinders are staggered between two narrow banks under one head.
    const order = INLINE_ORDER[n];
    return order.map((_, row) => ({ bank: row % 2 ? 7.5 : -7.5, bankIndex: row % 2, row, slot: 0, fireAngle: (order.indexOf(row + 1) * 720) / n }));
  }
  if (spec.layout === 'w') {
    // Two narrow-angle banks a side, cylinders staggered inside each.
    const order = [1, 6, 2, 5, 8, 3, 7, 4];
    return [0, 1].flatMap((side) =>
      Array.from({ length: n / 2 }, (_, row) => {
        const narrow = row % 2 ? 1 : 0;
        return { bank: (side ? 45 : -45) + (narrow ? 7.5 : -7.5), bankIndex: side * 2 + narrow, row, slot: side, fireAngle: mod(order.indexOf(row + 1) * 90 + side * 405, 720) };
      }));
  }
  // Three banks on one crank, four in a row on a flat crankshaft.
  if (spec.layout === 'fan') return sharedPins(n / 3, [-60, 0, 60], (row) => ([0, 3].includes(row) ? 0 : 180));
  if (spec.layout === 'x') return sharedPins(n / 4, [45, 135, 225, 315], (row) => [0, 120, 240, 240, 120, 0][row]);
  if (spec.layout === 'h') {
    const flat = sharedPins(n / 4, [-90, 90], (row) => [0, 120, 240, 240, 120, 0][row]);
    return [0, 1].flatMap((crank) => flat.map((d) => ({ ...d, bankIndex: crank * 2 + d.bankIndex, fireAngle: mod(d.fireAngle + crank * 30, 720) })));
  }
  if (spec.layout === 'u')
    return [0, 1].flatMap((crank) => [0, 1].map((row) => ({ bank: 0, bankIndex: crank, row, slot: 0, fireAngle: crank * 360 + row * 180 })));
  if (spec.layout === 'deltic') {
    const bankAt = [0, 40, 320];
    return [0, 1, 2].flatMap((b) => Array.from({ length: n / 3 }, (_, row) => ({ bank: 90 + b * 120, bankIndex: b, row, slot: b, fireAngle: mod(bankAt[b] + [0, 240, 120, 300, 180, 60][row], 360) })));
  }
  if (spec.twoStroke) return twoStrokeDraft(spec);
  if (spec.layout === 'radial' || spec.layout === 'axial') {
    // One crankpin per row, every second cylinder of a row fires; the rear row sits in the gaps of the front one.
    const rows = n > 9 ? 2 : 1;
    const m = n / rows;
    // The rear crankpin stands opposite the front one; of the two possible turns take the one that fills the gaps.
    const near = 180 / m - 180;
    const shift = Math.abs(mod(near, 720 / m) - 360 / m) < 1 ? near : near + 360;
    return Array.from({ length: n }, (_, k) => {
      const row = Math.floor(k / m);
      const i = k % m;
      const angle = (i * 360) / m + (i % 2 ? 360 : 0);
      return { bank: (i * 360) / m + (row * 180) / m, bankIndex: k, row, slot: 0, fireAngle: mod(angle + row * shift, 720) };
    });
  }
  const half = n / 2;
  if (spec.layout === 'boxer') {
    // Opposed pairs move mirror-like: their pins are 180° apart and they fire 360° apart.
    const fire = half === 1 ? [0] : half === 2 ? [0, 180] : Array.from({ length: half }, (_, k) => mod(k * 2, half) * (720 / n));
    return [0, 1].flatMap((side) =>
      Array.from({ length: half }, (_, row) => ({
        bank: side ? -90 : 90, bankIndex: side, row, slot: side, fireAngle: mod(fire[row] + side * 360, 720),
      })),
    );
  }
  if (spec.id.startsWith('v8-cross') && n === 8) return knownV('v8-cross', spec.bankAngle);
  if (spec.id.startsWith('v8-flat') && n === 8) return knownV('v8-flat', spec.bankAngle);
  if (n === 6 && spec.bankAngle === 60) return knownV('v6', 60);
  if (n === 10 && spec.bankAngle === 72) return knownV('v10', 72);
  if (n === 12 && spec.bankAngle === 60) return knownV('v12', 60);

  // Any other V: a straight engine per bank on shared crankpins.
  const order = INLINE_ORDER[half];
  const inner = order.map((_, k) => (half === 2 ? k * 360 : (order.indexOf(k + 1) * 720) / half));
  const taken = (offset: number) =>
    inner.some((a) => inner.some((b) => Math.abs(mod(a + offset - b + 1, 720) - 1) < 1));
  // Shared pin allows two phases a full turn apart; avoid two cylinders firing at once.
  const offset = half > 1 && taken(spec.bankAngle) ? spec.bankAngle + 360 : spec.bankAngle + (half === 1 ? 360 : 0);
  return [0, 1].flatMap((side) =>
    inner.map((a, row) => ({
      bank: ((side ? 1 : -1) * spec.bankAngle) / 2,
      bankIndex: side,
      row,
      slot: side,
      fireAngle: mod(a + side * offset, 720),
    })),
  );
}

export function buildGeometry(spec: EngineSpec): EngineGeometry {
  const cylinders = draft(spec).map((d, index) => ({
    index,
    ...d,
    // At firing TDC the crankpin points along the cylinder axis.
    throwAngle: mod(d.bank - d.fireAngle, 360),
  }));
  const firingOrder = cylinders.map((c) => c.index).sort((a, b) => cylinders[a].fireAngle - cylinders[b].fireAngle);
  const bankAngles: number[] = [];
  for (const c of cylinders) bankAngles[c.bankIndex] = c.bank;
  return { cylinders, firingOrder, rows: Math.max(...cylinders.map((c) => c.row)) + 1, bankAngles };
}

/** Distance from the crank axis to the wrist pin, same units as the inputs. */
export function pinDistance(angleFromAxis: number, crankRadius: number, rod: number): number {
  const s = Math.sin(angleFromAxis) * crankRadius;
  return crankRadius * Math.cos(angleFromAxis) + Math.sqrt(rod * rod - s * s);
}

/** Position in the four-stroke cycle: 0 = firing TDC, 0..720. */
export const cyclePhase = (crank: number, c: CylinderGeometry): number => mod(crank - c.fireAngle, 720);

export type Stroke = 'power' | 'exhaust' | 'intake' | 'compression';
export const STROKES: Stroke[] = ['power', 'exhaust', 'intake', 'compression'];
export const strokeAt = (phase: number): Stroke => STROKES[Math.floor(mod(phase, 720) / 180)];

/** Valve events in cycle degrees after firing TDC. */
export const VALVES = {
  exhaust: { open: 130, close: 375 },
  intake: { open: 345, close: 590 },
};

export type Events = typeof VALVES;
const UNIFLOW: Events = { exhaust: { open: 108, close: 250 }, intake: { open: 142, close: 218 } };
const LOOP: Events = { exhaust: { open: 98, close: 262 }, intake: { open: 122, close: 238 } };
/** A steam cylinder end: admission up to the cut-off, release just before the dead centre. */
const STEAM: Events = { exhaust: { open: 165, close: 325 }, intake: { open: -10, close: 80 } };
/** A Stirling engine has no valves: the same gas stays inside. */
const SEALED: Events = { exhaust: { open: 400, close: 401 }, intake: { open: 400, close: 401 } };
/** What opens when. Two-stroke angles repeat every 360°. */
export const eventsOf = (s: EngineSpec): Events =>
  s.fuel === 'heat' ? SEALED : s.fuel === 'steam' ? STEAM : s.twoStroke === 'uniflow' ? UNIFLOW : s.twoStroke === 'loop' ? LOOP : VALVES;

export interface Segment { from: number; to: number; stroke: Stroke }
/** The strokes of the 720° table, for colouring charts. */
export function segmentsOf(s: EngineSpec): Segment[] {
  if (!isTwoStroke(s)) return STROKES.map((stroke, k) => ({ from: k * 180, to: k * 180 + 180, stroke }));
  const e = eventsOf(s);
  const one: Segment[] = s.fuel === 'heat'
    ? [{ from: 0, to: 180, stroke: 'power' }, { from: 180, to: 360, stroke: 'compression' }]
    : s.fuel === 'steam'
    ? [{ from: 0, to: 180, stroke: 'power' }, { from: 180, to: 360, stroke: 'exhaust' }]
    : [{ from: 0, to: e.exhaust.open, stroke: 'power' }, { from: e.exhaust.open, to: e.intake.open, stroke: 'exhaust' },
      { from: e.intake.open, to: e.exhaust.close, stroke: 'intake' }, { from: e.exhaust.close, to: 360, stroke: 'compression' }];
  return [0, 360].flatMap((o) => one.map((x) => ({ ...x, from: x.from + o, to: x.to + o })));
}

/** Map a phase onto the four-stroke one with the same colour: the strokes keep their look everywhere. */
export function visualPhase(s: EngineSpec, phase: number): number {
  if (!isTwoStroke(s)) return phase;
  const p = mod(phase, 360);
  if (s.fuel === 'steam') return p;
  if (s.fuel === 'heat') return p < 180 ? p : p + 360;
  const e = eventsOf(s);
  const marks = [0, e.exhaust.open, e.intake.open, e.exhaust.close, 360];
  const k = p < marks[1] ? 0 : p < marks[2] ? 1 : p < marks[3] ? 2 : 3;
  return (k + (p - marks[k]) / (marks[k + 1] - marks[k])) * 180;
}

/** 0..1 lift with smooth flanks. */
export function valveLift(phase: number, kind: 'intake' | 'exhaust', events: Events = VALVES): number {
  const { open, close } = events[kind];
  const period = events === VALVES ? 720 : 360;
  const p = mod(phase, period);
  const x = ((open < 0 && p > period + open ? p - period : p) - open) / (close - open);
  return x <= 0 || x >= 1 ? 0 : Math.sin(Math.PI * x) ** 1.6;
}

/** Displacement in litres, counted the usual way: one chamber per rotor, both ends of a steam cylinder. */
export const displacement = (s: EngineSpec): number => sweptVolume(s) * 1000 * (s.layout === 'wankel' ? s.cylinders / 3 : s.cylinders);
