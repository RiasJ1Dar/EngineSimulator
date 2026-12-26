/** Instrument clusters: the same readings in six dresses. */
import type { EngineSpec } from '../core/spec';
import { isExternal, isJet } from '../core/spec';
import type { Vehicle } from '../core/drivetrain';
import { begin } from './charts';
import { num } from './i18n';

export const SKINS = ['enamel', 'classic', 'sport', 'retro', 'moto', 'aero'] as const;
export type Skin = (typeof SKINS)[number];

/** Everything a cluster may show. Engines without wheels have no speed: `side` holds their power instead. */
export interface Dash {
  rpm: number; redline: number; rpmUnit: string;
  side: { value: number; top: number; text: string; unit: string; /** Road speed, not power. */ road: boolean };
  gear: string; mode: string;
  lines: [value: string, unit: string][];
  /** 0..1, or null when there is no boost to show. */
  boost: number | null;
  effort: number;
  warning: string;
  lit: boolean;
}

/** The dress that suits an engine when nobody has chosen one. */
export function skinFor(s: EngineSpec, v: Vehicle | null): Skin {
  if (s.layout === 'electric') return v ? 'retro' : 'aero';
  if (!v || isJet(s) || isExternal(s)) return 'aero';
  if (v.kind === 'moto') return 'moto';
  if (v.kind === 'race') return 'sport';
  if (v.kind === 'truck' || s.fuelling === 'carb' || s.id === 'i8' || s.id === 'boxer6-air') return 'classic';
  if (s.layout === 'wankel' || s.boost >= 1) return 'retro';
  return s.redline >= 8400 ? 'sport' : 'enamel';
}

const COND = '"Roboto Condensed Variable", sans-serif';
const SIGNAL = '#f2b705';
const ALARM = '#ff5a3c';
type G = CanvasRenderingContext2D;
const TAU = Math.PI * 2;

function text(g: G, s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'center', weight = 700): void {
  g.font = `${weight} ${size}px ${COND}`;
  g.textAlign = align; g.textBaseline = 'middle'; g.fillStyle = color;
  g.fillText(s, x, y);
}
/** Largest size up to `size` at which the words still fit. */
function fitted(g: G, s: string, x: number, y: number, size: number, room: number, color: string, align: CanvasTextAlign = 'center'): void {
  g.font = `700 ${size}px ${COND}`;
  const w = g.measureText(s).width;
  text(g, s, x, y, w > room ? Math.max(10, (size * room) / w) : size, color, align);
}
/** Round steps, never more labels than the dial has room for. */
export function scaleOf(top: number, most: number): { top: number; step: number } {
  const p = 10 ** Math.floor(Math.log10(top / most));
  const step = p * ([1, 2, 2.5, 5, 10].find((k) => top / (p * k) <= most) ?? 10);
  return { top: Math.ceil(top / step - 1e-6) * step, step };
}

interface Face { face: string; rim: string; ink: string; needle: string; red: string; track?: boolean; chrome?: boolean; sword?: boolean; green?: string }
const FACES: Record<'enamel' | 'classic' | 'aero' | 'moto', Face> = {
  enamel: { face: '#e6ede7', rim: '#9fb1a7', ink: '#15201c', needle: '#d9480f', red: '#c62f1d' },
  classic: { face: '#121514', rim: '#d9dcd8', ink: '#f4ead0', needle: '#ff6a2b', red: '#e0452c', track: true, chrome: true },
  aero: { face: '#0b0f10', rim: '#4b585d', ink: '#ffffff', needle: '#ffffff', red: '#ff4a34', sword: true, green: '#38a860' },
  moto: { face: '#101b18', rim: '#40544c', ink: '#eef5f0', needle: SIGNAL, red: '#ff4a34' },
};

function dial(g: G, x: number, y: number, R: number, f: Face, value: number, max: number, red: number | null, o: { digits?: string; unit?: string; kilo?: boolean; most?: number; size?: number } = {}): void {
  const { top, step } = scaleOf(max, o.most ?? 8);
  const from = Math.PI * 0.77; const sweep = Math.PI * 1.46;
  const at = (v: number) => from + sweep * Math.min(1.02, Math.max(0, v / top));
  const ray = (a: number, r0: number, r1: number) => { g.beginPath(); g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0); g.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1); g.stroke(); };
  g.fillStyle = f.rim;
  if (f.chrome) {
    const m = g.createLinearGradient(x - R, y - R, x + R, y + R);
    [['#fdfdfb', 0], ['#8b918d', 0.35], ['#f2f3ef', 0.5], ['#6d7370', 0.72], ['#dfe2dd', 1]].forEach(([c, k]) => m.addColorStop(k as number, c as string));
    g.fillStyle = m;
  }
  g.beginPath(); g.arc(x, y, R, 0, TAU); g.fill();
  g.fillStyle = f.face;
  g.beginPath(); g.arc(x, y, R * (f.chrome ? 0.93 : 0.97), 0, TAU); g.fill();
  const edge = R * 0.89;
  if (f.green && red !== null) { g.strokeStyle = f.green; g.lineWidth = R * 0.045; g.beginPath(); g.arc(x, y, edge, at(red * 0.35), at(red * 0.88)); g.stroke(); g.strokeStyle = SIGNAL; g.beginPath(); g.arc(x, y, edge, at(red * 0.88), at(red)); g.stroke(); }
  if (red !== null) { g.strokeStyle = f.red; g.lineWidth = R * (f.track ? 0.09 : 0.075); g.beginPath(); g.arc(x, y, edge, at(red), from + sweep); g.stroke(); }
  g.strokeStyle = f.ink;
  if (f.track) { g.lineWidth = 0.8; for (const r of [0.86, 0.79]) { g.beginPath(); g.arc(x, y, R * r, from, from + sweep); g.stroke(); } }
  const small = step / (step / 10 ** Math.floor(Math.log10(step)) === 2 ? 4 : 5);
  for (let v = 0; v <= top + small / 2; v += small) {
    const major = Math.abs(v / step - Math.round(v / step)) < 0.01;
    g.lineWidth = major ? Math.max(1.5, R * 0.032) : 0.9;
    g.globalAlpha = major ? 1 : 0.7;
    ray(at(v), R * (major ? 0.75 : f.track ? 0.79 : 0.83), R * (f.track ? 0.86 : 0.89));
  }
  g.globalAlpha = 1;
  const size = o.size ?? Math.max(12, R * 0.19);
  for (let v = 0; v <= top + 1e-6; v += step) {
    const a = at(v);
    text(g, num(o.kilo ? v / 1000 : v, o.kilo && step % 1000 ? 1 : 0), x + Math.cos(a) * R * 0.59, y + Math.sin(a) * R * 0.59, size, f.ink, 'center', 600);
  }
  if (o.digits !== undefined) text(g, o.digits, x, y + R * 0.55, R * (o.digits.length > 4 ? 0.25 : 0.29), f.ink);
  if (o.unit) text(g, o.unit, x, y + R * 0.78, Math.max(12, R * 0.17), f.ink, 'center', 500);
  const a = at(value);
  g.strokeStyle = g.fillStyle = f.needle;
  if (f.sword) {
    g.beginPath();
    g.moveTo(x + Math.cos(a + 1.57) * R * 0.035, y + Math.sin(a + 1.57) * R * 0.035);
    g.lineTo(x + Math.cos(a + 0.09) * R * 0.5, y + Math.sin(a + 0.09) * R * 0.5);
    g.lineTo(x + Math.cos(a) * R * 0.82, y + Math.sin(a) * R * 0.82);
    g.lineTo(x + Math.cos(a - 0.09) * R * 0.5, y + Math.sin(a - 0.09) * R * 0.5);
    g.lineTo(x + Math.cos(a - 1.57) * R * 0.035, y + Math.sin(a - 1.57) * R * 0.035);
    g.fill();
  } else { g.lineCap = 'round'; g.lineWidth = Math.max(2, R * 0.045); ray(a, -R * 0.16, R * 0.8); g.lineCap = 'butt'; }
  g.fillStyle = f.chrome ? '#c9ccc7' : f.ink;
  g.beginPath(); g.arc(x, y, R * 0.085, 0, TAU); g.fill();
}

const kiloOf = (d: Dash): boolean => d.redline * 1.1 > 3000;

/** Gear, power and warnings between two dials. */
function middle(g: G, x: number, w: number, h: number, d: Dash, ink: string, dim: string): void {
  const big = d.gear !== '';
  if (big) {
    text(g, d.gear, x, h * 0.3, h * 0.42, ink);
    if (d.mode) text(g, d.mode, x + h * 0.2, h * 0.17, Math.max(12, h * 0.12), SIGNAL);
  }
  const rows = big ? d.lines.slice(0, 2) : d.lines;
  const top = big ? 0.62 : 0.24; const pitch = big ? 0.15 : 0.22;
  rows.forEach(([v, u], i) => {
    const y = h * (top + i * pitch); const size = Math.max(13, h * (big ? 0.125 : 0.17));
    g.font = `700 ${size}px ${COND}`; const a = g.measureText(v).width;
    g.font = `500 ${Math.max(12, size * 0.78)}px ${COND}`; const b = g.measureText(u).width;
    const k = Math.min(1, w / (a + b + 5));
    text(g, v, x + ((a - b - 5) * k) / 2, y, size * k, ink, 'right');
    text(g, u, x + ((a - b + 5) * k) / 2, y, Math.max(12, size * 0.78) * k, dim, 'left', 500);
  });
  if (d.warning) { g.fillStyle = '#c62f1d'; g.fillRect(x - w / 2, h * 0.87, w, h * 0.13); fitted(g, d.warning, x, h * 0.94, Math.max(12, h * 0.1), w - 8, '#fff'); }
}

function twin(g: G, w: number, h: number, d: Dash, f: Face, ink: string, dim: string): void {
  const W = Math.min(w, h * 3.5);
  const R = Math.min(h / 2 - 1, W * 0.183);
  const x0 = (w - W) / 2;
  const y = h / 2;
  dial(g, x0 + R + 2, y, R, f, d.side.value, d.side.top, null, { digits: d.side.text, unit: d.side.unit, most: d.side.top > 260 ? 5 : 7 });
  dial(g, w - x0 - R - 2, y, R, f, d.rpm, d.redline * 1.1, d.redline, { digits: num(roundRpm(d)), unit: d.rpmUnit, kilo: kiloOf(d), most: 9 });
  middle(g, w / 2, W - R * 4 - 16, h, d, ink, dim);
}
const roundRpm = (d: Dash): number => { const s = d.redline > 1500 ? 10 : 1; return Math.round(d.rpm / s) * s; };

/** Rows of lamps that light up towards the redline, a speed bar and a big gear. */
function sport(g: G, w: number, h: number, d: Dash): void {
  const W = Math.min(w - 4, h * 4.4); const x0 = (w - W) / 2;
  const share = d.rpm / d.redline;
  const n = 15; const gap = 4; const lw = (W - gap * (n - 1)) / n;
  const blink = share > 0.985 && Math.floor(performance.now() / 60) % 2 === 0;
  for (let i = 0; i < n; i++) {
    const on = share > 0.6 + (0.385 * i) / n && !blink && d.lit;
    g.fillStyle = on ? (i < 5 ? '#35d07f' : i < 10 ? '#ffcf33' : '#ff4a34') : '#26352f';
    g.beginPath(); g.roundRect(x0 + i * (lw + gap), 2, lw, h * 0.085, 3); g.fill();
  }
  const { top, step } = scaleOf(d.redline * 1.04, 16);
  const y = h * 0.17; const bh = h * 0.15;
  g.fillStyle = '#22302b'; g.fillRect(x0, y, W, bh);
  g.fillStyle = share > 0.97 ? '#ff4a34' : '#dfeae3'; g.fillRect(x0, y, W * Math.min(1, d.rpm / top), bh);
  g.fillStyle = '#ff4a34'; g.fillRect(x0 + W * (d.redline / top), y + bh, W * (1 - d.redline / top), 3);
  const kilo = kiloOf(d);
  for (let v = 0; v <= top + 1; v += step) {
    const x = x0 + (W * v) / top;
    g.fillStyle = '#1c2925'; if (v && v < top) g.fillRect(x - 1, y, 2, bh);
    if (Math.round(v / step) % 2 === 0) text(g, num(kilo ? v / 1000 : v), Math.min(x0 + W - 6, Math.max(x0 + 4, x)), y + bh + h * 0.075, Math.max(12, h * 0.09), '#a9bbb2', 'center', 600);
  }
  const mid = h * 0.7; const box = h * 0.27;
  g.fillStyle = share > 0.95 && d.lit ? '#ff4a34' : SIGNAL;
  g.beginPath(); g.roundRect(w / 2 - box, mid - box, box * 2, box * 2, 8); g.fill();
  if (d.gear) text(g, d.gear, w / 2, mid + 2, h * 0.5, '#15201c');
  else { fitted(g, d.lines[0]?.[0] ?? '', w / 2, mid - 5, h * 0.3, box * 1.8, '#15201c'); fitted(g, d.lines[0]?.[1] ?? '', w / 2, mid + h * 0.17, 13, box * 1.8, '#15201c'); }
  const side = W / 2 - box - 12;
  fitted(g, d.side.text, x0, mid - h * 0.06, h * 0.36, side, '#ffffff', 'left');
  text(g, d.side.unit + (d.mode ? `  ${d.mode}` : ''), x0, mid + h * 0.19, Math.max(12, h * 0.11), '#a9bbb2', 'left', 600);
  if (d.warning) { g.fillStyle = '#c62f1d'; g.fillRect(x0 + W - side, mid - h * 0.12, side, h * 0.24); fitted(g, d.warning, x0 + W - side / 2, mid, Math.max(13, h * 0.13), side - 8, '#fff'); } else {
    fitted(g, num(roundRpm(d)), x0 + W, mid - h * 0.06, h * 0.25, side, '#ffffff', 'right');
    fitted(g, (d.lines[d.gear ? 0 : 1] ?? ['', '']).join(' '), x0 + W, mid + h * 0.19, Math.max(12, h * 0.115), side, '#a9bbb2', 'right');
  }
}

const SEGMENTS: Record<string, string> = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', N: 'eabcf', R: 'eg', D: 'bcdeg', '-': 'g', ' ': '' };
/** Seven-segment digits of a vacuum fluorescent display; dark segments stay faintly visible. */
function seven(g: G, s: string, x: number, y: number, h: number, color: string, ghost: string): number {
  const w = h * 0.52; const t = h * 0.1; const step = w + h * 0.2;
  const slant = -0.1;
  let at = x;
  for (const ch of s) {
    const on = SEGMENTS[ch.toUpperCase()] ?? 'g';
    const seg = (k: string, x0: number, y0: number, x1: number, y1: number) => {
      g.strokeStyle = on.includes(k) ? color : ghost; g.lineWidth = t; g.lineCap = 'butt';
      const px = (u: number, v: number): [number, number] => [at + u * w - v * h * slant * -1 + h * 0.1, y + v * h];
      const [a, b] = [px(x0, y0), px(x1, y1)]; const dx = b[0] - a[0]; const dy = b[1] - a[1]; const l = Math.hypot(dx, dy); const c = (t * 0.62) / l;
      g.beginPath(); g.moveTo(a[0] + dx * c, a[1] + dy * c); g.lineTo(b[0] - dx * c, b[1] - dy * c); g.stroke();
    };
    seg('a', 0, 0, 1, 0); seg('b', 1, 0, 1, 0.5); seg('c', 1, 0.5, 1, 1); seg('d', 0, 1, 1, 1); seg('e', 0, 0.5, 0, 1); seg('f', 0, 0, 0, 0.5); seg('g', 0, 0.5, 1, 0.5);
    at += step;
  }
  return at - x;
}

/** Early digital: a rising bar of cells over glowing digits. */
function retro(g: G, w: number, h: number, d: Dash): void {
  const W = Math.min(w, h * 3.7); const x0 = (w - W) / 2;
  g.fillStyle = '#07100f'; g.beginPath(); g.roundRect(x0, 0, W, h, 8); g.fill();
  const teal = '#4ff0d0'; const ghost = 'rgba(79,240,208,.09)'; const amber = '#ffb23e';
  const { top, step } = scaleOf(d.redline * 1.08, 10);
  const n = 40; const pad = 12; const cell = (W - pad * 2) / n;
  // The bar climbs: low revs are short, the redline stands tall.
  const base = h * 0.47;
  const tall = (k: number) => h * (0.1 + 0.27 * Math.sqrt(k));
  for (let i = 0; i < n; i++) {
    const k = (i + 0.5) / n; const v = k * top;
    const on = d.lit && d.rpm > v;
    g.fillStyle = v > d.redline ? (on ? ALARM : 'rgba(255,90,60,.2)') : on ? teal : ghost;
    g.fillRect(x0 + pad + i * cell, base - tall(k), cell - 2, tall(k));
  }
  const kilo = kiloOf(d);
  for (let v = 0; v <= top + 1; v += step) if (Math.round(v / step) % (top / step > 6 ? 2 : 1) === 0) text(g, num(kilo ? v / 1000 : v), Math.min(x0 + W - pad - 4, x0 + pad + 3 + ((W - pad * 2 - 6) * v) / top), base + h * 0.075, Math.max(12, h * 0.09), '#8fcfc0', 'center', 600);
  const y = h * 0.63; const dh = h * 0.28;
  const s = d.side.text.replace(/\D/g, '').slice(0, 6).padStart(3, ' ');
  const used = seven(g, s, x0 + pad, y, dh, teal, ghost);
  text(g, d.side.unit, x0 + pad + used + 6, y + dh - 6, Math.max(12, h * 0.1), '#8fcfc0', 'left', 600);
  const right = x0 + W - pad;
  if (d.gear) {
    seven(g, d.gear, right - dh * 0.72 * d.gear.length, y, dh, amber, 'rgba(255,178,62,.1)');
    if (d.mode) text(g, d.mode, right - dh * 0.72 * d.gear.length - 12, y + 7, Math.max(12, h * 0.1), amber, 'right');
  }
  const x = right - (d.gear ? dh * 0.72 * d.gear.length + (d.mode ? 28 : 12) : 0);
  if (d.warning) { if (Math.floor(performance.now() / 220) % 2) fitted(g, d.warning, x, y + dh * 0.62, Math.max(13, h * 0.12), W * 0.3, ALARM, 'right'); } else {
    d.lines.slice(0, 2).forEach((l, i) => text(g, l.join(' '), x, y + dh * (0.26 + i * 0.52), Math.max(12, h * 0.1), i ? '#8fcfc0' : teal, 'right', 600));
  }
}

/** One big tachometer with the gear in its heart. */
function moto(g: G, w: number, h: number, d: Dash): void {
  const W = Math.min(w, h * 3.1); const x0 = (w - W) / 2; const R = h / 2 - 1; const x = w / 2;
  dial(g, x, h / 2, R, FACES.moto, d.rpm, d.redline * 1.08, d.redline, { kilo: kiloOf(d), most: 9, size: Math.max(12, R * 0.17) });
  g.fillStyle = '#1c2925'; g.beginPath(); g.arc(x, h / 2, R * 0.36, 0, TAU); g.fill();
  g.strokeStyle = '#40544c'; g.lineWidth = 2; g.stroke();
  const core = d.gear || (d.lines[0]?.[0] ?? '');
  fitted(g, core, x, h / 2 + 1, d.gear ? R * 0.6 : R * 0.36, R * 0.62, d.gear === 'N' ? '#4fd08a' : '#ffffff');
  text(g, `${num(roundRpm(d))}`, x, h / 2 + R * 0.62, Math.max(13, R * 0.23), '#eef5f0');
  text(g, d.rpmUnit, x, h / 2 + R * 0.82, Math.max(12, R * 0.15), '#a9bbb2', 'center', 500);
  const room = W / 2 - R - 12;
  fitted(g, d.side.text, x0 + room, h * 0.4, h * 0.4, room, '#ffffff', 'right');
  text(g, d.side.unit, x0 + room, h * 0.68, Math.max(12, h * 0.12), '#a9bbb2', 'right', 600);
  if (d.mode) text(g, d.mode, x0 + room, h * 0.86, 14, SIGNAL, 'right');
  const left = x + R + 12;
  if (d.warning) { g.fillStyle = '#c62f1d'; g.fillRect(left, h * 0.38, room, h * 0.24); fitted(g, d.warning, left + room / 2, h / 2, 16, room - 6, '#fff'); } else d.lines.slice(0, 3).forEach(([v, u], i) => { fitted(g, v, left, h * (0.16 + i * 0.32), h * 0.17, room, '#ffffff', 'left'); fitted(g, u, left, h * (0.29 + i * 0.32), Math.max(12, h * 0.09), room, '#a9bbb2', 'left'); });
}

/** Three round instruments of a cockpit: for engines with no road under them. */
function aero(g: G, w: number, h: number, d: Dash): void {
  const W = Math.min(w, h * 3.5); const R = Math.min(h / 2 - 1, W / 6 - 4); const x0 = (w - W) / 2;
  const f = FACES.aero; const y = h / 2;
  dial(g, x0 + R + 2, y, R, f, d.rpm, d.redline * 1.1, d.redline, { digits: num(roundRpm(d)), unit: d.rpmUnit, kilo: kiloOf(d), most: kiloOf(d) || d.redline < 900 ? 6 : 4 });
  dial(g, w - x0 - R - 2, y, R, f, d.side.value, d.side.top, null, { digits: d.side.text, unit: d.side.unit, most: 5, kilo: d.side.top > 5000 });
  if (d.gear) { middle(g, w / 2, R * 1.9, h, d, '#ffffff', '#a9bbb2'); return; }
  dial(g, w / 2, y, R, { ...f, green: undefined }, d.effort * 100, 100, null, { digits: d.lines[2]?.[0], unit: d.lines[2]?.[1].split(',')[0], most: 5 });
  if (d.warning) { g.fillStyle = '#c62f1d'; g.fillRect(w / 2 - R, h * 0.4, R * 2, h * 0.2); fitted(g, d.warning, w / 2, h / 2, 16, R * 2 - 6, '#fff'); }
}

export function drawCluster(c: HTMLCanvasElement, skin: Skin, d: Dash): void {
  const b = begin(c);
  if (!b) return;
  const { g, w, h } = b;
  switch (skin) {
    case 'enamel': return twin(g, w, h, d, FACES.enamel, '#ffffff', '#a9bbb2');
    case 'classic': return twin(g, w, h, d, FACES.classic, '#f4ead0', '#b9b39c');
    case 'sport': return sport(g, w, h, d);
    case 'retro': return retro(g, w, h, d);
    case 'moto': return moto(g, w, h, d);
    case 'aero': return aero(g, w, h, d);
  }
}
