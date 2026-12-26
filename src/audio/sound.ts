import workletUrl from './engine.worklet.ts?worker&url';
import { EngineGeometry, EngineSpec, eventsOf, hasCycle, isTwoStroke, sweptVolume } from '../core/spec';
import { stockFuelling } from '../core/tuning';
import { FlowKind, FlowSetup } from './jet';
import { VoiceParams, VoiceSetup } from './voice';

export type AnySetup = VoiceSetup | FlowSetup;
/** Which pipe a cylinder blows into, left or right. */
function pipeOf(s: EngineSpec, bank: number, bankIndex: number, index: number): number {
  switch (s.layout) {
    case 'inline': case 'opposed': case 'u': case 'toroidal': return s.layout === 'toroidal' ? bankIndex : 0;
    case 'wankel': return 0;
    case 'w': return s.cylinders > 8 ? bankIndex >> 1 : 0;
    case 'h': return bankIndex & 1;
    case 'steam': return 0;
    case 'v': case 'boxer': return bankIndex;
    default: return s.layout === 'deltic' ? index % 2 : bank > 180 || bank < 0 ? 1 : 0;
  }
}

export function voiceSetup(spec: EngineSpec, g: EngineGeometry): AnySetup {
  if (!hasCycle(spec)) return { flow: spec.cage ? 'mains' : (spec.layout as FlowKind), redline: spec.redline };
  const { exhaust, intake } = eventsOf(spec);
  return {
    period: isTwoStroke(spec) ? 360 : 720,
    events: [exhaust.open, exhaust.close, Math.max(0, intake.open), intake.close],
    steam: spec.fuel === 'steam', valves: spec.twoStroke !== 'loop' && !['opposed', 'deltic', 'wankel', 'toroidal'].includes(spec.layout), sealed: spec.fuel === 'heat', propeller: spec.propeller ? (spec.spinning ? 2 : 3) : 0,
    blower: spec.blower ?? null, dump: spec.dump ?? 'recirculate', fuelling: spec.fuel === 'petrol' || spec.fuel === 'diesel' ? stockFuelling(spec) : 'port', idle: spec.idle,
    fire: g.cylinders.map((c) => c.fireAngle),
    bank: g.cylinders.map((c) => pipeOf(spec, c.bank, c.bankIndex, c.index)),
    diesel: spec.fuel === 'diesel',
    turbos: spec.boost > 0 && (!spec.blower || spec.blower === 'twin') && spec.fuel !== 'steam' && spec.fuel !== 'heat' ? (spec.turbos ?? 1) : 0,
    knock: spec.knock ?? 0,
    unitVolume: sweptVolume(spec) * 1000,
    pipeLength: spec.exhaust.length,
    unequal: spec.exhaust.unequal,
    muffler: spec.exhaust.muffler,
    redline: spec.redline,
  };
}

/** Plays the voice in an audio thread and adds a small room around it. */
export class Sound {
  onCrackle: ((bank: number, strength: number) => void) | null = null;
  analyser: AnalyserNode | null = null;
  private context: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private master: GainNode | null = null;
  private setup: AnySetup | null = null;
  private volume = 0.8;
  private gears: { low: OscillatorNode; high: OscillatorNode; gain: GainNode } | null = null;

  get ready(): boolean { return this.node !== null && this.context?.state === 'running'; }

  /** Browsers only allow sound after a tap or key press, so call this from one. */
  async unlock(): Promise<void> {
    if (this.context) return void this.context.resume();
    const context = new AudioContext({ latencyHint: 'interactive' });
    this.context = context;
    await context.audioWorklet.addModule(workletUrl);
    const node = new AudioWorkletNode(context, 'engine', { numberOfInputs: 0, outputChannelCount: [2] });
    node.port.onmessage = ({ data }) => this.onCrackle?.(data.bank, data.strength);
    this.master = new GainNode(context, { gain: this.volume });
    const room = new ConvolverNode(context, { buffer: roomImpulse(context) });
    const wet = new GainNode(context, { gain: 0.16 });
    const limiter = new DynamicsCompressorNode(context, { threshold: -8, knee: 8, ratio: 8, attack: 0.003, release: 0.16 });
    this.analyser = new AnalyserNode(context, { fftSize: 2048 });
    node.connect(this.master);
    node.connect(room).connect(wet).connect(this.master);
    // Gear teeth: a bright pair of tones, one tooth contact apart.
    const gain = new GainNode(context, { gain: 0 });
    const tone = new BiquadFilterNode(context, { type: 'lowpass', frequency: 5200 });
    const low = new OscillatorNode(context, { type: 'triangle', frequency: 100 });
    const high = new OscillatorNode(context, { type: 'sawtooth', frequency: 160 });
    const soft = new GainNode(context, { gain: 0.28 });
    low.connect(gain); high.connect(soft).connect(gain);
    gain.connect(tone).connect(this.master);
    low.start(); high.start();
    this.gears = { low, high, gain };
    this.master.connect(limiter).connect(this.analyser).connect(context.destination);
    this.node = node;
    if (this.setup) node.port.postMessage({ setup: this.setup });
  }

  load(setup: AnySetup): void {
    this.setup = setup;
    this.node?.port.postMessage({ setup });
  }
  update(params: Partial<VoiceParams>): void { this.node?.port.postMessage({ params }); }
  /** Whine of the gear wheels: contacts per second of the two meshes, and how loud. */
  whine(first: number, second: number, level: number): void {
    const { gears, context } = this;
    if (!gears || !context) return;
    const now = context.currentTime;
    gears.low.frequency.setTargetAtTime(Math.min(9000, Math.max(20, first)), now, 0.02);
    gears.high.frequency.setTargetAtTime(Math.min(9000, Math.max(20, second)), now, 0.02);
    gears.gain.gain.setTargetAtTime(first > 30 ? level : 0, now, 0.03);
  }
  /** A gear going home: a dull knock in the case and the click of the dogs. 0..1. */
  clunk(strength: number): void {
    const { context, master } = this;
    if (!context || !master || strength <= 0) return;
    const now = context.currentTime;
    const body = new OscillatorNode(context, { frequency: 150 });
    body.frequency.exponentialRampToValueAtTime(62, now + 0.09);
    const thud = new GainNode(context, { gain: 0.34 * strength });
    thud.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    body.connect(thud).connect(master);
    body.start(now); body.stop(now + 0.18);
    const noise = new AudioBufferSourceNode(context, { buffer: (this.click ??= clickBuffer(context)) });
    const edge = new BiquadFilterNode(context, { type: 'bandpass', frequency: 2300, Q: 1.4 });
    noise.connect(edge).connect(new GainNode(context, { gain: 0.5 * strength })).connect(master);
    noise.start(now + 0.012);
  }
  private click: AudioBuffer | null = null;
  setVolume(v: number): void {
    this.volume = v;
    if (this.master && this.context) this.master.gain.setTargetAtTime(v, this.context.currentTime, 0.03);
  }
  suspend(): void { void this.context?.suspend(); }
  resume(): void { void this.context?.resume(); }
}

function clickBuffer(context: BaseAudioContext): AudioBuffer {
  const b = context.createBuffer(1, Math.round(context.sampleRate * 0.05), context.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp((-i / context.sampleRate) * 130);
  return b;
}

/** A short workshop echo, made from filtered noise. */
function roomImpulse(context: BaseAudioContext): AudioBuffer {
  const length = Math.round(context.sampleRate * 0.7);
  const buffer = context.createBuffer(2, length, context.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / context.sampleRate;
      lp += ((Math.random() * 2 - 1) - lp) * (0.5 * Math.exp(-t * 5) + 0.06);
      d[i] = t < 0.008 ? 0 : lp * Math.exp(-t * 9);
    }
  }
  return buffer;
}
