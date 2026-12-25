/** Engines with more than one crankshaft: where the cranks lie and which pistons hang on them. */
import { CylinderGeometry, EngineSpec } from './spec';

export interface CrankShaft { x: number; y: number; /** 1 = clockwise like the output shaft, -1 = the other way. */ turn: 1 | -1 }
export interface End {
  crank: number;
  /** Direction from the crankshaft along the cylinder, degrees clockwise from up. */
  axis: number;
  /** Degrees by which this piston reaches its dead centre later than the cylinder's firing point. */
  lag: number;
  kind: 'intake' | 'exhaust' | 'both';
}

export const isMultiCrank = (s: EngineSpec): boolean => s.layout === 'h' || s.layout === 'u' || s.layout === 'opposed' || s.layout === 'deltic';

/** Half the length of a cylinder with two pistons, crank centre to the middle of the chamber, mm. */
export const halfSpan = (s: EngineSpec): number =>
  s.stroke / 2 + s.rod + s.bore * 0.34 + s.stroke / (s.compression - 1);

export function cranksOf(s: EngineSpec): CrankShaft[] {
  const d = halfSpan(s) * 2;
  switch (s.layout) {
    case 'opposed': return [{ x: 0, y: -d / 2, turn: 1 }, { x: 0, y: d / 2, turn: 1 }];
    // An upside-down triangle; one crank has to turn backwards for the phasing to close.
    case 'deltic': return [{ x: -d / 2, y: d * 0.2887, turn: -1 }, { x: d / 2, y: d * 0.2887, turn: -1 }, { x: 0, y: -d * 0.5774, turn: 1 }];
    case 'h': { const g = s.bore * 1.05; return [{ x: 0, y: g, turn: 1 }, { x: 0, y: -g, turn: 1 }]; }
    default: { const g = Math.max(s.bore * 0.68, s.stroke * 0.8); return [{ x: -g, y: 0, turn: 1 }, { x: g, y: 0, turn: -1 }]; }
  }
}

/** Pistons of a cylinder, one or two. */
export function endsOf(s: EngineSpec, c: CylinderGeometry): End[] {
  if (s.layout === 'opposed') return [{ crank: 0, axis: 0, lag: -6, kind: 'exhaust' }, { crank: 1, axis: 180, lag: 6, kind: 'intake' }];
  if (s.layout === 'deltic') {
    // Each crank carries the intake piston of one bank and the exhaust piston of the next, which leads by 20°.
    const axis = [90, 210, 330][c.bankIndex];
    return [{ crank: c.bankIndex, axis, lag: 10, kind: 'intake' }, { crank: (c.bankIndex + 1) % 3, axis: axis + 180, lag: -10, kind: 'exhaust' }];
  }
  return [{ crank: s.layout === 'h' ? c.bankIndex >> 1 : c.bankIndex, axis: c.bank, lag: 0, kind: 'both' }];
}

/** Crankpin direction when the output shaft stands at `angle`. */
export const pinAngle = (e: End, shaft: CrankShaft, c: CylinderGeometry, angle: number): number =>
  e.axis + shaft.turn * (angle - c.fireAngle - e.lag);
