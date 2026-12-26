import { expect, it } from 'vitest';
import { voiceSetup } from '../src/audio/sound';
import { FlowVoice } from '../src/audio/jet';
import { EngineVoice, VoiceParams, VoiceSetup } from '../src/audio/voice';
import { CATALOG } from '../src/core/catalog';
import { EngineSpec, buildGeometry, hasCycle } from '../src/core/spec';
import { applyTuning, stockTuning } from '../src/core/tuning';

const RATE = 48000;
const voice = (spec: EngineSpec) => {
  const s = voiceSetup(spec, buildGeometry(spec));
  return 'flow' in s ? new FlowVoice(s, RATE) : new EngineVoice(s, RATE);
};
function render(spec: EngineSpec, params: Partial<VoiceParams>, seconds = 1, after?: Partial<VoiceParams>): Float32Array {
  const v = voice(spec);
  v.set(params);
  const out = new Float32Array(RATE * seconds);
  const l = new Float32Array(128); const r = new Float32Array(128);
  for (let k = 0; k < RATE / 2; k += 128) v.render(l, r);
  if (after) v.set(after);
  for (let k = 0; k + 128 <= out.length; k += 128) { v.render(l, r); out.set(l, k); }
  return out;
}
const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
/** Strength of one frequency (Goertzel). */
function tone(x: Float32Array, f: number): number {
  let re = 0; let im = 0;
  for (let i = 0; i < x.length; i++) { const a = (2 * Math.PI * f * i) / RATE; re += x[i] * Math.cos(a); im += x[i] * Math.sin(a); }
  return (2 * Math.hypot(re, im)) / x.length;
}
const get = (id: string) => CATALOG.find((s) => s.id === id)!;
const wot = (rpm: number): Partial<VoiceParams> => ({ rpm, effort: 1, throttle: 1, burning: true });

it.each(CATALOG)('$id: clean, audible, louder under load', (s) => {
  // Slow engines need a longer listen to catch whole cycles.
  const seconds = s.idle < 200 ? 3 : 1;
  const idle = render(s, { rpm: s.idle || 300, effort: 0.15, burning: true }, seconds);
  const full = render(s, { ...wot(s.redline * 0.8), boost: s.boost ? 1 : 0 }, seconds);
  for (const x of [idle, full]) {
    expect(x.every((v) => Number.isFinite(v) && Math.abs(v) <= 1.05)).toBe(true);
    expect(Math.abs(x.reduce((a, b) => a + b, 0) / x.length)).toBeLessThan(0.02);
  }
  // A motor or a Stirling engine really is quiet.
  const quiet = !hasCycle(s) || s.fuel === 'heat';
  expect(rms(idle)).toBeGreaterThan(quiet ? 0.004 : 0.02);
  expect(rms(full)).toBeGreaterThan(rms(idle) * 1.15);
  expect(rms(full)).toBeLessThan(0.6);
});
it('is silent when the engine stands still', () => {
  expect(rms(render(get('i4'), { rpm: 0 }))).toBeLessThan(1e-3);
});
it('fires at the right pitch', () => {
  // A four at 3000 rpm fires 100 times a second.
  const x = render(get('i4'), wot(3000));
  expect(tone(x, 100)).toBeGreaterThan(6 * tone(x, 87));
});
it('gives the cross-plane V8 its burble and keeps the flat-plane V8 smooth', () => {
  // At 3000 rpm each bank of a flat-plane V8 fires evenly at 100 Hz; a cross-plane bank fires
  // unevenly (90-180-270-180), which adds the 50 and 150 Hz components in between.
  const ratio = (id: string) => { const x = render(get(id), wot(3000)); return (tone(x, 50) + tone(x, 150)) / tone(x, 100); };
  expect(ratio('v8-cross')).toBeGreaterThan(2 * ratio('v8-flat'));
});
it('crackles on the overrun only when asked to', () => {
  const s = get('v8-cross');
  const count = (crackle: number) => {
    let n = 0;
    const v = new EngineVoice(voiceSetup(s, buildGeometry(s)) as VoiceSetup, RATE);
    v.onCrackle = () => { n++; };
    v.set({ rpm: 5500, throttle: 0, burning: false, crackle });
    const b = new Float32Array(128);
    for (let k = 0; k < RATE; k += 128) v.render(b, b);
    return n;
  };
  expect(count(1)).toBeGreaterThan(3);
  expect(count(0)).toBe(0);
});
it('flutters without a dump valve, hisses with one and whines with a compressor', () => {
  const s = get('i4-turbo');
  const lift = (dump: 'none' | 'atmosphere' | 'recirculate') =>
    render(applyTuning(s, { ...stockTuning(s), dump }), { ...wot(5000), boost: 1 }, 1, { throttle: 0, effort: 0, burning: false, boost: 0, crackle: 0 });
  const [none, open, quiet] = [lift('none'), lift('atmosphere'), lift('recirculate')].map((x) => rms(x.subarray(0, RATE / 3)));
  expect(none).toBeGreaterThan(quiet * 1.05);
  expect(open).toBeGreaterThan(quiet * 1.05);
  const i4 = get('i4');
  const howl = (air: 'none' | 'roots') => tone(render(applyTuning(i4, { ...stockTuning(i4), air, boost: 0.6 }), wot(4000)), (4000 / 60) * 12);
  expect(howl('roots')).toBeGreaterThan(1.5 * howl('none'));
});
it('a truck diesel at full boost does not beep: no clean tone up high', () => {
  const x = render(get('i6-diesel'), { ...wot(2200), boost: 1 });
  let most = 0;
  for (let f = 5000; f <= 10000; f += 5) most = Math.max(most, tone(x, f));
  expect(most).toBeLessThan(0.006);
});
