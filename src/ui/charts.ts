/** Live canvases (tachometer, strokes, p–V, sound wave) and the dyno charts. */
import { DynoPoint } from '../core/cycle';
import { Engine } from '../core/engine';
import { ElectricEngine, POLE_PAIRS } from '../core/electric';
import { Station } from '../core/jet';
import { EngineSpec, STROKES, isTwoStroke, mod, segmentsOf, shaftRatio } from '../core/spec';
import { STROKE_COLORS } from '../scene/materials';
import { h } from './dom';
import { Key, num, t } from './i18n';
import { digits, pullFactor, pullName, pullUnit, speedUnit } from './units';

const INK = '#15201c';
const MUTED = '#5a6a63';
const GRID = '#cfd8d2';
const COND = '"Roboto Condensed Variable", sans-serif';

/** Size the canvas to its box and hand out a context in CSS pixels. */
function begin(c: HTMLCanvasElement): { g: CanvasRenderingContext2D; w: number; h: number } | null {
  const w = c.clientWidth; const height = c.clientHeight;
  if (!w || !height) return null;
  const k = Math.min(devicePixelRatio, 2);
  if (c.width !== Math.round(w * k) || c.height !== Math.round(height * k)) { c.width = Math.round(w * k); c.height = Math.round(height * k); }
  const g = c.getContext('2d')!;
  g.setTransform(k, 0, 0, k, 0, 0);
  g.clearRect(0, 0, w, height);
  return { g, w, h: height };
}

export function drawTach(c: HTMLCanvasElement, e: Engine, light: boolean): void {
  const b = begin(c);
  if (!b) return;
  const { g, w } = b;
  const cx = w / 2; const cy = w / 2; const R = w / 2 - 3;
  const from = Math.PI * 0.8; const sweep = Math.PI * 1.4;
  const redline = e.spec.redline / shaftRatio(e.spec);
  const unit = redline > 1500 ? 100 : 10;
  const top = Math.ceil((redline * 1.12) / unit) * unit;
  // Slow engines show plain revolutions, fast ones thousands.
  const kilo = top > 3000;
  const at = (rpm: number) => from + sweep * Math.min(1.02, rpm / top);
  const ink = light ? '#e4f4fa' : INK;
  g.lineWidth = w * 0.035;
  g.strokeStyle = light ? 'rgba(160,220,240,.2)' : 'rgba(21,32,28,.14)';
  g.beginPath(); g.arc(cx, cy, R - w * 0.02, from, from + sweep); g.stroke();
  g.strokeStyle = '#c62f1d';
  g.beginPath(); g.arc(cx, cy, R - w * 0.02, at(redline), from + sweep); g.stroke();
  const step = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].find((s) => top / s <= (kilo ? 10 : 7)) ?? 10000;
  g.fillStyle = ink; g.strokeStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `600 ${w * 0.085}px ${COND}`;
  for (let r = 0; r <= top + 1; r += step / 2) {
    const a = at(r); const major = Math.round(r / (step / 2)) % 2 === 0;
    const r1 = R - w * 0.045; const r0 = r1 - w * (major ? 0.05 : 0.025);
    g.lineWidth = major ? 2 : 1;
    g.beginPath(); g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0); g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1); g.stroke();
    if (major) g.fillText(num(kilo ? r / 1000 : r, kilo && step < 1000 ? (step % 500 ? 2 : 1) : 0), cx + Math.cos(a) * (r0 - w * 0.065), cy + Math.sin(a) * (r0 - w * 0.065));
  }
  const a = at(e.shaftRpm);
  g.strokeStyle = '#d9480f'; g.lineWidth = w * 0.022; g.lineCap = 'round';
  g.beginPath(); g.moveTo(cx - Math.cos(a) * w * 0.05, cy - Math.sin(a) * w * 0.05); g.lineTo(cx + Math.cos(a) * (R - w * 0.1), cy + Math.sin(a) * (R - w * 0.1)); g.stroke();
  g.fillStyle = ink; g.beginPath(); g.arc(cx, cy, w * 0.04, 0, 7); g.fill();
  g.lineCap = 'butt';
}

/** One row per cylinder in firing order: which stroke it is in, with a cursor at "now". */
export function drawStrokes(c: HTMLCanvasElement, e: Engine): void {
  const { cylinders, firingOrder } = e.geometry;
  const parts = segmentsOf(e.spec);
  const row = Math.max(9, Math.min(20, 170 / firingOrder.length));
  c.style.height = `${row * firingOrder.length + 4}px`;
  const b = begin(c);
  if (!b) return;
  const { g, w, h: height } = b;
  const left = 22; const span = w - left;
  g.font = `600 ${Math.min(13, row - 1)}px ${COND}`; g.textBaseline = 'middle'; g.textAlign = 'right';
  firingOrder.forEach((i, k) => {
    const y = 2 + k * row;
    const phase = mod(e.angle - cylinders[i].fireAngle, 720);
    // Window from 360° ago to 360° ahead; the present is in the middle.
    for (const turn of [-720, 0, 720]) for (const s of parts) {
      const x0 = Math.max(0, s.from + turn - phase + 360); const x1 = Math.min(720, s.to + turn - phase + 360);
      if (x1 <= x0) continue;
      g.fillStyle = STROKE_COLORS[s.stroke];
      g.globalAlpha = x0 <= 360 && x1 > 360 ? 1 : 0.42;
      g.fillRect(left + (x0 / 720) * span + 1, y + 1, Math.max(1, ((x1 - x0) / 720) * span - 2), row - 2);
    }
    g.globalAlpha = 1; g.fillStyle = INK;
    g.fillText(String(i + 1), left - 6, y + row / 2);
  });
  g.fillStyle = INK; g.fillRect(left + span / 2 - 1, 0, 2, height);
}

/** Indicator diagram of cylinder 1, coloured by stroke. */
export function drawPV(c: HTMLCanvasElement, e: Engine): void {
  const b = begin(c);
  if (!b) return;
  const { g, w, h: height } = b;
  const { pressure, volume, peak } = e.cycle;
  const l = 34; const btm = height - 18;
  const vMax = Math.max(...volume);
  const want = Math.max(isTwoStroke(e.spec) && !e.spec.twoStroke ? 2 : 20, peak / 1e5) * 1.08;
  const nice = [2, 5, 10, 20, 40, 60, 80, 100, 150, 200, 300, 400].find((x) => x >= want) ?? 500;
  // Square-root scale keeps the gas-exchange loop readable next to the combustion peak.
  const X = (v: number) => l + (v / vMax) * (w - l - 6);
  const Y = (p: number) => btm - Math.sqrt(Math.max(0, p / 1e5) / nice) * (btm - 8);
  g.font = `500 12px ${COND}`; g.fillStyle = MUTED; g.strokeStyle = GRID; g.lineWidth = 1; g.textBaseline = 'middle'; g.textAlign = 'right';
  for (const p of nice > 10 ? [1, nice / 10, nice / 4, nice / 2, nice] : [1, nice / 2, nice]) {
    const y = Math.round(Y(p * 1e5)) + 0.5;
    g.beginPath(); g.moveTo(l, y); g.lineTo(w, y); g.stroke();
    g.fillText(num(p, p % 1 ? 1 : 0), l - 5, y);
  }
  g.lineWidth = 2; g.lineJoin = 'round';
  for (const s of segmentsOf(e.spec)) {
    if (isTwoStroke(e.spec) && s.from >= 360) break;
    g.strokeStyle = STROKE_COLORS[s.stroke];
    g.beginPath();
    for (let d = s.from; d <= s.to; d += 2) g.lineTo(X(volume[d % 720]), Y(pressure[d % 720]));
    g.stroke();
  }
  const i = Math.floor(mod(e.angle - e.geometry.cylinders[0].fireAngle, 720)) % 720;
  g.fillStyle = INK; g.strokeStyle = '#eef2ee';
  g.beginPath(); g.arc(X(volume[i]), Y(pressure[i]), 5, 0, 7); g.fill(); g.stroke();
  g.fillStyle = MUTED; g.textAlign = 'right'; g.fillText(t('pvX'), w - 2, height - 7);
  g.textAlign = 'left'; g.fillText(t('pvY'), l + 4, 7);
}

/** One bar per part of a jet, from the intake to the nozzle. */
export function drawStations(c: HTMLCanvasElement, list: Station[], field: 'pressure' | 'temperature', full: number): void {
  c.style.height = '132px';
  const b = begin(c);
  if (!b) return;
  const { g, w, h: height } = b;
  const base = height - 18; const step = w / list.length; const wide = Math.min(46, step - 8);
  const low = field === 'temperature' ? Math.min(0, ...list.map((x) => x.temperature)) : 0;
  const Y = (v: number) => base - ((v - low) / (full - low)) * (base - 22);
  g.strokeStyle = GRID; g.lineWidth = 1; g.beginPath(); g.moveTo(0, Y(0) + 0.5); g.lineTo(w, Y(0) + 0.5); g.stroke();
  g.textAlign = 'center';
  list.forEach((x, i) => {
    const v = x[field]; const mid = step * (i + 0.5);
    g.fillStyle = STROKE_COLORS[field === 'pressure' ? 'compression' : 'power'];
    const [y0, y1] = [Math.min(Y(v), Y(0)), Math.max(Y(v), Y(0))];
    g.beginPath(); g.roundRect(mid - wide / 2, y0, wide, Math.max(1, y1 - y0), v >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4]); g.fill();
    g.fillStyle = INK; g.textBaseline = 'bottom'; g.font = `600 13px ${COND}`;
    g.fillText(num(v, field === 'pressure' && v < 10 ? 1 : 0), mid, y0 - 2);
    g.fillStyle = MUTED; g.textBaseline = 'middle'; g.font = `500 12px ${COND}`;
    g.fillText(t(`st_${x.key}`), mid, height - 7);
  });
}

const PHASE_COLORS = [STROKE_COLORS.power, STROKE_COLORS.compression, STROKE_COLORS.exhaust];
/** Currents of the three phases around the present moment. */
export function drawPhases(c: HTMLCanvasElement, e: ElectricEngine): void {
  c.style.height = '120px';
  const b = begin(c);
  if (!b) return;
  const { g, w, h: height } = b;
  const mid = height / 2; const amp = (e.ignition ? 0.12 + 0.88 * e.effort : 0) * (mid - 10);
  g.strokeStyle = GRID; g.lineWidth = 1; g.beginPath(); g.moveTo(0, mid); g.lineTo(w, mid); g.stroke();
  const now = e.angle * POLE_PAIRS;
  const at = (x: number, k: number) => mid - amp * Math.cos(((now + (x / w - 0.5) * 540 - k * 120) * Math.PI) / 180);
  g.font = `700 13px ${COND}`; g.textBaseline = 'middle'; g.lineWidth = 2; g.lineJoin = 'round';
  PHASE_COLORS.forEach((color, k) => {
    g.strokeStyle = color; g.beginPath();
    for (let x = 0; x <= w - 16; x += 2) g.lineTo(x, at(x, k));
    g.stroke();
  });
  // Letters stay at least a line apart when the curves run close together.
  const letters = [0, 1, 2].map((k) => ({ k, y: at(w - 16, k) })).sort((p, q) => p.y - q.y);
  letters[0].y = Math.min(letters[0].y, letters[1].y - 13);
  letters[2].y = Math.max(letters[2].y, letters[1].y + 13);
  g.fillStyle = INK; g.textAlign = 'left';
  for (const { k, y } of letters) g.fillText('ABC'[k], w - 11, Math.max(7, Math.min(height - 7, y)));
  g.fillStyle = INK; g.fillRect(w / 2 - 1, 0, 2, height);
  PHASE_COLORS.forEach((color, k) => { g.fillStyle = color; g.strokeStyle = '#eef2ee'; g.lineWidth = 2; g.beginPath(); g.arc(w / 2, at(w / 2, k), 5, 0, 7); g.fill(); g.stroke(); });
}

const wave = new Float32Array(2048);
export function drawWave(c: HTMLCanvasElement, analyser: AnalyserNode | null): void {
  const b = begin(c);
  if (!b) return;
  const { g, w, h: height } = b;
  g.strokeStyle = GRID; g.lineWidth = 1;
  g.beginPath(); g.moveTo(0, height / 2); g.lineTo(w, height / 2); g.stroke();
  if (!analyser) return;
  analyser.getFloatTimeDomainData(wave);
  g.strokeStyle = INK; g.lineWidth = 1.5; g.beginPath();
  for (let x = 0; x <= w; x++) g.lineTo(x, height / 2 - wave[Math.floor((x / w) * 2047)] * height * 0.75);
  g.stroke();
}

const SVG = 'http://www.w3.org/2000/svg';
function s(tag: string, a: Record<string, string | number>, text?: string): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(a)) el.setAttribute(k, String(v));
  if (text !== undefined) el.textContent = text;
  return el;
}
export interface DynoSet { stock: DynoPoint[]; tuned: DynoPoint[]; pulled: DynoPoint[] }

/** Torque and power get a chart each: two units never share an axis. */
export function dynoChart(field: 'torque' | 'power', d: DynoSet, tunedDiffers: boolean, spec: EngineSpec): HTMLElement {
  const W = 320; const H = 132; const L = 36; const B = H - 18;
  const f = field === 'power' ? 1.35962 : pullFactor(spec);
  const unit = field === 'power' ? t('hp') : pullUnit(spec);
  const name = t(field === 'power' ? 'power' : pullName(spec));
  const speed = speedUnit(spec);
  const all = [...d.stock, ...d.tuned];
  const xMax = Math.max(...all.map((p) => p.rpm)); const xMin = Math.min(...all.map((p) => p.rpm));
  const raw = Math.max(...all.map((p) => p[field])) * f * 1.06;
  const mag = 10 ** Math.floor(Math.log10(raw / 3));
  const step = [1, 2, 2.5, 5, 10].map((x) => x * mag).find((x) => raw / x <= 4) ?? 10 * mag;
  const yMax = Math.ceil(raw / step) * step;
  const X = (r: number) => L + ((r - xMin) / (xMax - xMin)) * (W - L - 6);
  const Y = (v: number) => B - (Math.max(0, v * f) / yMax) * (B - 8);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${name}, ${unit}` });
  for (let v = 0; v <= yMax + 1e-9; v += step) {
    const y = B - (v / yMax) * (B - 8);
    svg.append(s('line', { x1: L, x2: W, y1: y, y2: y, class: 'grid' }), s('text', { x: L - 5, y: y + 3.5, 'text-anchor': 'end' }, num(v, step < 1 ? 1 : 0)));
  }
  const xs = [10, 20, 50, 100, 200, 500, 1000, 2000, 3000, 5000].find((q) => (xMax - xMin) / q <= 6) ?? 10000;
  const fine = digits(raw); const near = xMax > 1500 ? 50 : 1;
  for (let r = Math.ceil(xMin / xs) * xs; r <= xMax; r += xs) svg.append(s('text', { x: X(r) > W - 16 ? W : X(r), y: H - 5, 'text-anchor': X(r) > W - 16 ? 'end' : 'middle' }, num(r)));
  const path = (pts: DynoPoint[], cls: string) => {
    if (pts.length > 1) svg.append(s('path', { class: cls, d: pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.rpm).toFixed(1)} ${Y(p[field]).toFixed(1)}`).join('') }));
  };
  if (tunedDiffers) path(d.stock, 'line stock');
  path(d.tuned, 'line tuned');
  path(d.pulled, 'line pulled');
  const cross = s('line', { y1: 8, y2: B, class: 'cross', visibility: 'hidden' });
  const dot = s('circle', { r: 4, class: 'dot', visibility: 'hidden' });
  svg.append(cross, dot);
  const best = d.tuned.reduce((a, p) => (p[field] > a[field] ? p : a));
  const read = h('output', {});
  const rest = () => { read.textContent = `${num(best[field] * f, fine)} ${unit} ${t('at')} ${num(Math.round(best.rpm / near) * near)} ${speed}`; cross.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); };
  rest();
  svg.addEventListener('pointermove', (ev) => {
    const box = svg.getBoundingClientRect();
    const rpm = xMin + ((((ev as PointerEvent).clientX - box.left) / box.width) * W - L) / (W - L - 6) * (xMax - xMin);
    const p = d.tuned.reduce((a, q) => (Math.abs(q.rpm - rpm) < Math.abs(a.rpm - rpm) ? q : a));
    for (const [k, v] of [['x1', X(p.rpm)], ['x2', X(p.rpm)], ['visibility', 'visible']]) cross.setAttribute(String(k), String(v));
    for (const [k, v] of [['cx', X(p.rpm)], ['cy', Y(p[field])], ['visibility', 'visible']]) dot.setAttribute(String(k), String(v));
    read.textContent = `${num(p[field] * f, fine)} ${unit} ${t('at')} ${num(p.rpm)} ${speed}`;
  });
  svg.addEventListener('pointerleave', rest);
  const fig = h('figure.chart', {}, h('figcaption', {}, h('b', {}, `${name}, ${unit}`), read));
  fig.append(svg);
  return fig;
}

export const strokeLegend = (spec: EngineSpec): HTMLElement =>
  h('ul.legend', {}, ...STROKES.filter((k) => segmentsOf(spec).some((s) => s.stroke === k)).map((k) => h('li', {}, h('i', { style: `background:${STROKE_COLORS[k]}` }), t(`stroke_${k}` as Key))));
