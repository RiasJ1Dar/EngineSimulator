import { Sound, voiceSetup } from '../audio/sound';
import { CATALOG, CYLINDER_CHOICES, GROUPS, customSpec } from '../core/catalog';
import { createEngine } from '../core/create';
import { ATM, DynoPoint } from '../core/cycle';
import { BoxKind, Drivetrain, Vehicle, boxesFor, vehicleFor } from '../core/drivetrain';
import { CAGE_POLE_PAIRS, CAGE_SLOTS, ElectricEngine, InductionEngine, POLE_PAIRS, SLOTS } from '../core/electric';
import { Engine } from '../core/engine';
import { JetEngine, Station } from '../core/jet';
import { EngineSpec, buildGeometry, displacement, hasCycle, isExternal, isJet, shaftRatio } from '../core/spec';
import { CRACKLE, DUMPS, INTAKE_LEVEL, RANGES, Tuning, airsFor, applyTuning, fuellingsFor, stockTuning, turboCount } from '../core/tuning';
import { PAINTS, VIEW_MODES } from '../scene/materials';
import { Stage } from '../scene/stage';
import { State, load, save, shareLink, stockSpec, tuningOf } from '../state';
import { drawPV, drawPhases, drawStations, drawStrokes, drawWave, dynoChart, strokeLegend } from './charts';
import { Dash, SKINS, Skin, drawCluster, skinFor } from './cluster';
import { h, segmented, slider, toggle } from './dom';
import { Key, getLang, noteFor, num, setLang, t } from './i18n';
import { Labels } from './labels';
import { airName, digits, pullFactor, pullUnit, speedUnit } from './units';

type Tab = 'engines' | 'tuning' | 'cabin' | 'gauges' | 'sound';
const TABS: Tab[] = ['engines', 'tuning', 'cabin', 'gauges', 'sound'];
/** How hard a gear goes home, by kind of box. */
const KNOCK: Partial<Record<BoxKind, number>> = { mt5: 0.5, mt6: 0.5, seq6: 1, moto6: 0.75, dct7: 0.28, dct8: 0.28, amt7: 0.6, at4: 0.2, at8: 0.12, at10: 0.1, truck12: 0.9 };
const PACES: [number, string][] = [[1, '1×'], [0.2, '1/5'], [0.05, '1/20'], [0.01, '1/100']];
const HP = 1.35962;
/** Dyno figures at the output shaft. */
const atShaft = (spec: EngineSpec, d: DynoPoint[]): DynoPoint[] => {
  const k = shaftRatio(spec);
  return k === 1 ? d : d.map((p) => ({ rpm: p.rpm / k, torque: p.torque * k, power: p.power }));
};

const svg = (path: string): string => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
const ICONS = {
  eye: svg('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>'),
  gear: svg('<path d="M6 4v16M12 4v16M18 4v8M6 12h12"/><circle cx="6" cy="4" r="1.4"/><circle cx="12" cy="4" r="1.4"/><circle cx="18" cy="4" r="1.4"/><circle cx="6" cy="20" r="1.4"/><circle cx="12" cy="20" r="1.4"/>'),
  wide: svg('<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>'),
  menu: svg('<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.6"/><circle cx="8" cy="17" r="2.6"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  down: svg('<path d="M6 9l6 6 6-6"/>'),
};
const icon = (k: keyof typeof ICONS): HTMLElement => { const i = h('i.icon'); i.innerHTML = ICONS[k]; return i; };

const canvas = (cls: string): HTMLCanvasElement => h(`canvas.${cls}`) as HTMLCanvasElement;

/** Cylinders that fire together are joined with a plus. */
const firingText = ({ firingOrder, cylinders }: Engine['geometry']): string =>
  firingOrder.map((i, k) => (k ? (cylinders[i].fireAngle === cylinders[firingOrder[k - 1]].fireAngle ? '+' : '–') : '') + (i + 1)).join('');

export class App {
  private readonly s: State = load();
  private engine!: Engine;
  private stage!: Stage;
  private readonly sound = new Sound();
  private tab: Tab = 'engines';
  private paused = false;
  private explode = 0;
  private pedal = false;
  private braking = false;
  private hill = 0;
  private boxView = false;
  private boxPop!: HTMLElement;
  private vehicle: Vehicle | null = null;
  private shifts = 0;
  private skin: Skin = 'enamel';
  private readonly labels = new Labels();
  private pop: { box: HTMLElement; by: HTMLElement } | null = null;
  private throttle = 0;
  private load = 0;
  private pedalPos = 0;
  private last = 0;
  private tick = 0;
  private pullSeen = false;
  private query = '';
  private kind: (typeof GROUPS)[number] | 'all' = 'all';
  private stockDyno: Engine['dyno'] = [];
  /** Peak power of every engine in the list, worked out while nothing else happens. */
  private readonly peaks = new Map<string, number>();
  /** Scale of the jet charts: the hottest and the highest pressure at full power. */
  private full = { temperature: 1, pressure: 1 };

  private layout!: HTMLElement;
  private readonly host = h('div.canvas-host');
  private readonly dash = canvas('dash');
  private readonly strokes = canvas('strokes');
  private readonly pv = canvas('pv');
  private readonly wave = canvas('wave');
  private panel!: HTMLElement;
  private pedalEl!: HTMLElement;
  private controls!: HTMLElement;
  private startBtn!: HTMLElement;
  private flag!: HTMLElement;
  private slots: { gear: number | 'D' | 'S' | 'N'; el: HTMLElement }[] = [];
  private knob: HTMLElement | null = null;
  private dynoBox: HTMLElement | null = null;
  private pullBtn: HTMLButtonElement | null = null;

  constructor(private readonly root: HTMLElement) {}

  start(): void {
    setLang(this.s.lang);
    try { this.stage = new Stage(this.host); }
    catch { this.root.append(h('p.fatal', {}, t('noWebgl'))); return; }
    this.engine = createEngine(applyTuning(stockSpec(this.s), tuningOf(this.s)));
    this.render();
    this.rebuild(true);
    this.sound.setVolume(this.s.volume);
    this.sound.onCrackle = (bank, strength) => this.stage.model?.crackle(bank, strength);
    this.keyboard();
    document.addEventListener('visibilitychange', () => (document.hidden ? this.sound.suspend() : this.sound.resume()));
    requestAnimationFrame((n) => { this.last = n; this.frame(n); });
  }

  // --- State changes ------------------------------------------------------------------------------

  /** Build the engine again from the current choice; a running engine keeps running while it is tuned. */
  private rebuild(fresh: boolean): void {
    const spec = applyTuning(stockSpec(this.s), tuningOf(this.s));
    const old = this.engine;
    this.engine = createEngine(spec);
    this.engine.limiter = this.s.limiter;
    this.fitBox(old);
    if (!fresh) this.engine.adopt(old);
    this.stockDyno = this.stockDynoOf(stockSpec(this.s));
    this.stage.materials.setPaint(this.s.paint);
    if (!this.engine.drive) this.boxView = false;
    this.stage.show(this.engine, tuningOf(this.s), fresh, this.boxView);
    if (fresh) this.renderControls();
    this.stage.setMode(this.s.view);
    this.sound.load(voiceSetup(spec, this.engine.geometry));
    this.full = this.scaleOfJet(spec);
    this.refreshDyno();
    save(this.s);
  }

  private get boxKinds(): BoxKind[] { return boxesFor(stockSpec(this.s), this.vehicle); }
  private get boxKind(): BoxKind { const all = this.boxKinds; const own = this.s.boxes[this.s.engine]; return own && all.includes(own) ? own : all[0]; }
  /** Put the chosen gearbox and its vehicle behind the engine; the car keeps rolling when only a part was changed. */
  private fitBox(old: Engine): void {
    const e = this.engine;
    const { spec } = e;
    // The vehicle belongs to the engine as it left the factory, not to its tuning.
    const group = CATALOG.find((c) => c.id === this.s.engine)?.group ?? 'car';
    const stock = stockSpec(this.s);
    this.vehicle = vehicleFor(stock, group, Math.max(...this.stockDynoOf(stock).map((d) => d.power)));
    this.skin = this.s.dash === 'auto' ? skinFor(stock, this.vehicle) : this.s.dash;
    e.drive = this.vehicle ? new Drivetrain(this.boxKind, this.vehicle, spec, e.maxTorque, e.maxPower) : null;
    if (e.drive && old?.drive && old.spec.id === spec.id) e.drive.adopt(old.drive);
    if (e.drive) this.shifts = e.drive.shifts;
  }
  private stockCache: { key: string; dyno: Engine['dyno'] } = { key: '', dyno: [] };
  private stockDynoOf(spec: EngineSpec): Engine['dyno'] {
    const key = JSON.stringify(spec);
    if (this.stockCache.key !== key) this.stockCache = { key, dyno: createEngine(spec).dyno };
    return this.stockCache.dyno;
  }

  private scaleOfJet(spec: EngineSpec): { temperature: number; pressure: number } {
    if (!isJet(spec)) return { temperature: 1, pressure: 1 };
    const e = createEngine(spec) as JetEngine;
    e.ignition = true; e.throttle = 1; e.rpm = spec.redline; e.core = 1; e.heat = 0;
    for (let i = 0; i < 40; i++) e.step(0.1);
    const all = e.stations();
    return { temperature: Math.max(...all.map((x: Station) => x.temperature)) * 1.08, pressure: Math.max(...all.map((x: Station) => x.pressure)) * 1.05 };
  }

  private choose(id: string): void {
    const was = this.engine.ignition;
    this.s.engine = id;
    this.rebuild(true);
    if (was) this.engine.start();
    if (id === 'custom') this.tab = 'tuning'; else this.sheet(false);
    this.renderPanel();
  }

  private tune(change: Partial<Tuning>, redraw = false): void {
    this.s.tuning[this.s.engine] = { ...tuningOf(this.s), ...change };
    this.rebuild(false);
    if (redraw) this.renderPanel();
  }

  private toggleEngine(): void {
    void this.sound.unlock().then(() => this.sound.load(voiceSetup(this.engine.spec, this.engine.geometry)));
    if (this.engine.ignition) { this.engine.cancelPull(); this.engine.stop(); } else this.engine.start();
  }

  private setView(v: State['view']): void {
    this.s.view = v;
    this.layout.dataset.view = v;
    this.layout.querySelector('.chip-view span')!.textContent = t(v);
    this.stage.setMode(v);
    this.layout.querySelectorAll<HTMLInputElement>('.views input').forEach((i) => { i.checked = i.value === v; });
    save(this.s);
  }

  private get locked(): boolean { return this.throttle > 0; }
  /** Gas that stays without a finger on it. */
  private setGas(v: number): void { this.throttle = v < 0.04 ? 0 : Math.min(1, v); this.showGas(); }
  private lockGas(on: boolean): void { this.setGas(on ? 1 : 0); }
  private showGas(): void {
    const v = this.pedal ? 1 : this.throttle;
    const p = this.pedalEl;
    p.classList.toggle('down', v > 0);
    p.style.setProperty('--level', String(v));
    p.setAttribute('aria-valuenow', String(Math.round(this.throttle * 100)));
    p.querySelector('small')!.textContent = v ? `${num(v * 100)}\u00a0%` : t('gasHint');
  }

  private shift(by: 1 | -1): void {
    const d = this.engine.drive;
    if (!d) return;
    // A step by hand takes an automatic out of D until D is pressed again.
    if (d.gear < 0) { if (by > 0) d.neutral(); } else if (d.gear + by >= (d.box.works === 'reducer' ? 0 : by < 0 && d.gear > 1 ? 1 : 0)) d.select(d.gear + by, false);
  }
  private pickGear(g: number | 'D' | 'S' | 'N'): void {
    const d = this.engine.drive;
    if (!d) return;
    if (g === 'N') d.neutral(); else if (g === 'D' || g === 'S') { d.sport = g === 'S'; if (!d.auto) d.drive(); } else d.select(g, false);
  }

  private setPaused(p: boolean): void {
    this.paused = p;
    this.layout.classList.toggle('paused', p);
    this.layout.querySelector('.pause')?.setAttribute('aria-pressed', String(p));
    const chip = this.layout.querySelector('.chip-pace span');
    if (chip) chip.textContent = p ? t('pause') : PACES.find(([v]) => v === this.s.pace)![1];
  }

  private keyboard(): void {
    addEventListener('keydown', (e) => {
      const at = e.target as HTMLElement;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || at.closest('input[type=search]')) return;
      if (e.code === 'Escape') { if (this.pop) this.closePop(true); else this.sheet(false); return; }
      if (e.code === 'Space' && !at.closest('button, summary')) { e.preventDefault(); this.pedal = true; }
      else if (e.code === 'KeyL') this.lockGas(!this.locked);
      else if (e.code === 'KeyS') this.toggleEngine();
      else if (e.code === 'KeyB') this.braking = true;
      else if (e.code === 'KeyE') this.shift(1);
      else if (e.code === 'KeyQ') this.shift(-1);
      else if (e.code === 'KeyN') this.pickGear('N');
      else if (e.code === 'KeyP') this.setPaused(!this.paused);
      else if (/^Digit[1-4]$/.test(e.code)) this.setView(VIEW_MODES[+e.code[5] - 1]);
    });
    addEventListener('keyup', (e) => { if (e.code === 'Space') this.pedal = false; if (e.code === 'KeyB') this.braking = false; });
    addEventListener('popstate', () => this.sheet(false));
    addEventListener('blur', () => { this.pedal = this.braking = false; });
    addEventListener('pointerdown', (e) => { if (this.pop && !this.pop.box.contains(e.target as Node) && !this.pop.by.contains(e.target as Node)) this.closePop(); }, true);
  }

  // --- Layout -------------------------------------------------------------------------------------

  private render(): void {
    document.title = `${t('title')} — ${t('subtitle')}`;
    this.pop = null;
    this.labels.clear();
    const open = !!this.layout?.classList.contains('open');
    this.flag = h('span.sr', { role: 'status' });
    this.startBtn = h('button.start', { type: 'button', onclick: () => this.toggleEngine() }, t('start'));
    this.controls = h('div.controls');
    this.panel = h('div.panel-body', { id: 'panel', role: 'tabpanel' });
    this.layout = h('main.layout', { 'data-view': this.s.view },
      h('section.stage', { 'aria-label': t('view') },
        this.view3d(), this.labels.el,
        h('header.plate', {}, h('h1', {}, t('title')), h('p.engine-name')),
        this.chips()),
      h('section.console', {},
        h('button.cluster', { type: 'button', 'aria-label': t('dashPick'), onclick: () => this.sheet(true, 'cabin', '.skins') }, this.dash),
        this.controls,
        h('button.pick', { type: 'button', 'aria-label': t('pick'), onclick: () => this.sheet(true, 'engines') }, h('span.engine-name'), icon('down')),
        this.startBtn,
        h('button.more', { type: 'button', onclick: () => this.sheet(true, this.tab === 'engines' ? 'tuning' : this.tab) }, icon('menu'), h('span', {}, t('menu'))),
        this.flag),
      h('aside.panel', {},
        h('nav.tabs', {}, h('div.tab-row', { role: 'tablist' }, ...TABS.map((k) => h('button', {
          type: 'button', role: 'tab', id: `tab-${k}`, 'aria-controls': 'panel', 'aria-selected': String(k === this.tab), onclick: () => { this.tab = k; this.renderPanel(); },
          onkeydown: (e: KeyboardEvent) => {
            const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
            if (!step) return;
            e.preventDefault();
            this.tab = TABS[(TABS.indexOf(k) + step + TABS.length) % TABS.length];
            this.renderPanel();
            this.layout.querySelector<HTMLElement>(`#tab-${this.tab}`)!.focus();
          },
        }, t(k)))), (() => { const b = h('button.close', { type: 'button', 'aria-label': t('close'), onclick: () => this.sheet(false) }, icon('close')); return b; })()),
        this.panel));
    this.layout.classList.toggle('open', open);
    this.root.replaceChildren(this.layout);
    this.stage.margin = this.s.labels ? 1.25 : 1;
    this.renderControls();
    this.setPaused(this.paused);
    this.renderPanel();
  }

  /** On a phone everything but the engine and the pedals waits in a sheet; on a wide screen it is always there. */
  private sheet(open: boolean, tab?: Tab, at?: string): void {
    const was = this.layout.classList.contains('open');
    // The phone's Back button closes the sheet instead of leaving the app.
    if (open && !was) history.pushState({ sheet: true }, '');
    else if (!open && was && history.state?.sheet) history.back();
    this.layout.classList.toggle('open', open);
    if (tab && (tab !== this.tab || open !== was)) { this.tab = tab; this.renderPanel(); }
    if (at) this.panel.querySelector(at)?.scrollIntoView({ block: 'start' });
    if (open && !was) this.layout.querySelector<HTMLElement>(`#tab-${this.tab}`)!.focus({ preventScroll: true });
    else if (!open && was) this.layout.querySelector<HTMLElement>('.more')!.focus({ preventScroll: true });
  }

  /** A few small buttons over the picture; what they open lies above them. */
  private chips(): HTMLElement {
    const explode = slider(t('explode'), [0, 1, 0.01], this.explode, (v) => `${num(v * 100)}\u00a0%`, (v) => { this.explode = v; this.stage.setExplode(v); });
    const turn = slider(t('turn'), [0, 720, 1], 0, (v) => `${num(v)}°`, (v) => { this.engine.angle = v % 720; });
    turn.classList.add('turn');
    const look = h('div.pop', { id: 'pop-view', hidden: true },
      this.wrap('views', segmented(t('view'), VIEW_MODES.map((m) => [m, t(m)] as [State['view'], string]), this.s.view, (v) => this.setView(v), true)),
      explode,
      toggle(t('labels'), this.s.labels, (v) => { this.s.labels = v; if (!v) this.labels.clear(); this.stage.margin = v ? 1.25 : 1; this.stage.frame(); save(this.s); }),
      h('button.quiet', { type: 'button', onclick: () => this.stage.frame() }, t('recenter')));
    const pace = h('div.pop', { id: 'pop-pace', hidden: true },
      segmented(t('speed'), PACES, this.s.pace, (v) => { this.s.pace = v; this.setPaused(false); save(this.s); }),
      h('button.pause', { type: 'button', 'aria-pressed': 'false', onclick: () => this.setPaused(!this.paused) }, t('pause')), turn);
    const chip = (cls: string, i: keyof typeof ICONS, text: string, pop: HTMLElement) => {
      const b = h(`button.chip.${cls}`, { type: 'button', 'aria-expanded': 'false', 'aria-controls': pop.id, onclick: () => { if (this.pop?.box === pop) this.closePop(); else { this.closePop(); this.pop = { box: pop, by: b }; pop.hidden = false; b.setAttribute('aria-expanded', 'true'); } } }, icon(i), h('span', {}, text));
      return b;
    };
    this.boxPop = h('div.pop', { id: 'pop-box', hidden: true });
    const box = chip('chip-box', 'gear', t('box'), this.boxPop);
    const wide = h('button.chip.chip-wide', { type: 'button', 'aria-pressed': 'false', 'aria-label': t('wide'), onclick: () => {
      const on = this.layout.classList.toggle('alone');
      wide.setAttribute('aria-pressed', String(on));
      wide.setAttribute('aria-label', t(on ? 'narrow' : 'wide'));
    } }, icon('wide'));
    return h('div.tools', {}, look, pace, this.boxPop, h('div.chips', {}, chip('chip-view', 'eye', t(this.s.view), look), chip('chip-pace', 'clock', '', pace), box, wide));
  }
  /** Kinds of gearbox this vehicle may have. */
  private boxButtons(): HTMLElement {
    return h('div.boxes', { role: 'group', 'aria-label': t('gearbox') }, ...this.boxKinds.map((k) => h('button.boxkind', { type: 'button', 'aria-pressed': String(k === this.boxKind), onclick: () => {
      this.s.boxes[this.s.engine] = k;
      this.closePop(true);
      this.rebuild(false);
      this.renderControls();
      this.renderPanel();
    } }, t(`box_${k}`))));
  }
  private closePop(focus = false): void {
    if (!this.pop) return;
    this.pop.box.hidden = true;
    this.pop.by.setAttribute('aria-expanded', 'false');
    if (focus) this.pop.by.focus();
    this.pop = null;
  }

  /** Pedals, and the lever that suits the gearbox; an engine without a road gets a load slider. */
  private renderControls(): void {
    if (!this.controls) return;
    const d = this.engine.drive;
    this.slots = [];
    this.knob = null;
    this.braking = false;
    const box = this.layout?.querySelector<HTMLElement>('.chip-box');
    if (box) box.hidden = !d;
    if (d) this.boxPop.replaceChildren(toggle(t('boxView'), this.boxView, (v) => { this.boxView = v; this.stage.setBox(this.engine, v); }), this.boxButtons());
    const gas = this.gasPedal();
    if (!d) {
      const load = slider(t('load'), [0, 1, 0.01], this.load, (v) => `${num(v * 100)}\u00a0%`, (v) => { this.load = v; });
      load.classList.add('load');
      this.controls.replaceChildren(load, gas);
      this.controls.dataset.kind = 'plain';
      return;
    }
    const slot = (gear: number | 'D' | 'S' | 'N', text: string, name: string, cls = '') => {
      const el = h(`button.slot${cls}`, { type: 'button', 'aria-label': name, 'aria-pressed': 'false', 'data-gear': gear, onclick: () => this.pickGear(gear) }, text);
      this.slots.push({ gear, el });
      return el;
    };
    const step = (by: 1 | -1) => h(`button.step.${by > 0 ? 'up' : 'dn'}`, { type: 'button', 'aria-label': t(by > 0 ? 'gearUp' : 'gearDown'), onclick: () => this.shift(by) }, by > 0 ? '+' : '−', h('small', {}, t(by > 0 ? 'higher' : 'lower')));
    const n = d.top;
    const gears = (g: number) => slot(g, String(g), `${g}, ${t('gearN')}`);
    let lever: HTMLElement;
    if (d.box.selector === 'gate') {
      const cols = Math.ceil(n / 2);
      this.knob = h('i.knob', { 'aria-hidden': 'true' });
      lever = h('div.shifter.gate', { style: `--cols:${cols + 1}` }, this.knob, slot(-1, 'R', t('reverse')),
        ...Array.from({ length: cols }, (_, i) => gears(i * 2 + 1)), slot('N', 'N', t('neutral'), '.rail'), h('i'),
        ...Array.from({ length: cols }, (_, i) => (i * 2 + 2 <= n ? gears(i * 2 + 2) : h('i'))));
      // The lever can be pulled from slot to slot as well as tapped.
      lever.addEventListener('pointermove', (e) => {
        const p = e as PointerEvent;
        if (!p.buttons) return;
        const over = (document.elementFromPoint(p.clientX, p.clientY) as HTMLElement | null)?.closest<HTMLElement>('.slot');
        const to = this.slots.find((x) => x.el === over)?.gear;
        if (to !== undefined && String(to) !== lever.dataset.over) { lever.dataset.over = String(to); this.pickGear(to); }
      });
      lever.addEventListener('pointerdown', (e) => { lever.dataset.over = (e.target as HTMLElement).dataset?.gear ?? ''; (e.target as HTMLElement).releasePointerCapture?.((e as PointerEvent).pointerId); });
    } else if (d.box.selector === 'step') lever = h('div.shifter.steps', {}, step(1), slot('N', 'N', t('neutral')), step(-1));
    else lever = h('div.shifter.auto', {}, slot(-1, 'R', t('reverse')), slot('N', 'N', t('neutral')), slot('D', 'D', t('driveAuto')), ...(n > 1 ? [slot('S', 'S', t('driveSport')), step(-1), step(1)] : []));
    lever.setAttribute('role', 'group');
    lever.setAttribute('aria-label', t('shifter'));
    const brake = h('button.pedal.brake', { type: 'button', 'aria-label': t('brake') }, h('b', {}, t('brake')));
    const hold = (on: boolean) => () => { this.braking = on; brake.classList.toggle('down', on); };
    brake.addEventListener('pointerdown', (e) => { brake.setPointerCapture((e as PointerEvent).pointerId); hold(true)(); });
    for (const k of ['pointerup', 'pointercancel', 'lostpointercapture', 'keyup', 'blur']) brake.addEventListener(k, hold(false));
    brake.addEventListener('keydown', (e) => { if (['Enter', ' '].includes((e as KeyboardEvent).key)) hold(true)(); });
    brake.addEventListener('contextmenu', (e) => e.preventDefault());
    this.controls.dataset.kind = d.box.selector;
    this.controls.replaceChildren(lever, brake, gas);
    this.shownGear = '';
    this.showGear();
  }

  /** Hold for full gas, tap to lock it, drag to leave it anywhere in between. */
  private gasPedal(): HTMLElement {
    const pedal = h('div.pedal.gas', { role: 'slider', tabindex: 0, 'aria-label': t('gas'), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-description': t('gasHow'), title: t('gasHow') }, h('b', {}, t('gas')), h('small'));
    let [since, from, dragged, held] = [0, 0, false, false];
    pedal.addEventListener('pointerdown', (e) => {
      const p = e as PointerEvent;
      pedal.setPointerCapture(p.pointerId);
      since = performance.now(); from = p.clientY; dragged = false; held = this.locked;
      this.pedal = true;
      this.showGas();
    });
    pedal.addEventListener('pointermove', (e) => {
      const p = e as PointerEvent;
      if (!p.buttons || (!dragged && Math.abs(p.clientY - from) < 12)) return;
      dragged = true;
      this.pedal = false;
      const r = pedal.getBoundingClientRect();
      this.setGas(1 - (p.clientY - r.top - 8) / (r.height - 16));
    });
    const up = (e: Event) => {
      if (e.type === 'pointerup' && this.pedal && !dragged && performance.now() - since < 260) this.throttle = held ? 0 : 1;
      this.pedal = false;
      this.showGas();
    };
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) pedal.addEventListener(n, up);
    pedal.addEventListener('contextmenu', (e) => e.preventDefault());
    pedal.addEventListener('keydown', (e) => {
      const { key } = e as KeyboardEvent;
      const to = { ArrowUp: this.throttle + 0.05, ArrowRight: this.throttle + 0.05, ArrowDown: this.throttle - 0.05, ArrowLeft: this.throttle - 0.05, Home: 0, End: 1, Enter: this.locked ? 0 : 1 }[key];
      if (to === undefined) return;
      e.preventDefault();
      this.setGas(to);
    });
    this.pedalEl = pedal;
    this.showGas();
    return pedal;
  }

  private view3d(): HTMLElement {
    this.host.tabIndex = 0;
    this.host.setAttribute('role', 'application');
    this.host.setAttribute('aria-label', t('orbit'));
    this.host.onkeydown = (e) => {
      const move = ({ ArrowLeft: [-8, 0], ArrowRight: [8, 0], ArrowUp: [0, -6], ArrowDown: [0, 6], '+': [0, 0, 0.88], '=': [0, 0, 0.88], '-': [0, 0, 1.14] } as Record<string, [number, number, number?]>)[e.key];
      if (move) { e.preventDefault(); this.stage.orbit(...move); }
    };
    return this.host;
  }

  private wrap(cls: string, el: HTMLElement): HTMLElement { el.classList.add(cls); return el; }

  private renderPanel(): void {
    this.layout.querySelectorAll('[role=tab]').forEach((b) => {
      b.setAttribute('aria-selected', String(b.id === `tab-${this.tab}`));
      b.setAttribute('tabindex', b.id === `tab-${this.tab}` ? '0' : '-1');
    });
    this.panel.setAttribute('aria-labelledby', `tab-${this.tab}`);
    this.dynoBox = null;
    this.pullBtn = null;
    const same = this.panel.dataset.tab === this.tab;
    const top = same ? this.panel.scrollTop : 0;
    this.panel.dataset.tab = this.tab;
    this.panel.replaceChildren(...{ engines: () => this.enginesTab(), tuning: () => this.tuningTab(), cabin: () => this.cabinTab(), gauges: () => this.gaugesTab(), sound: () => this.soundTab() }[this.tab]());
    this.panel.scrollTop = top;
    // Open the long list where the current engine is.
    if (!same && this.tab === 'engines') this.panel.querySelector('.engine[aria-pressed=true]')?.scrollIntoView({ block: 'start' });
    this.layout.querySelectorAll('.engine-name').forEach((x) => { x.textContent = this.engineName(); });
    this.refreshDyno();
  }

  private nameOf(id: string): string { const e = CATALOG.find((x) => x.id === id); return e ? e.name[getLang() === 'uk' ? 0 : 1] : t('custom'); }
  private engineName(): string { return this.nameOf(this.s.engine); }

  private enginesTab(): HTMLElement[] {
    const waiting: (() => void)[] = [];
    const row = (id: string, spec: EngineSpec) => {
      const fires = hasCycle(spec) ? buildGeometry(spec).cylinders.map((c) => c.fireAngle) : [];
      const facts = h('span', {});
      const fill = () => {
        const size = hasCycle(spec) ? `${num(displacement(spec), displacement(spec) < 0.1 ? 2 : displacement(spec) < 100 ? 1 : 0)} ${t('litre')} · ` : '';
        const hp = this.peaks.get(id);
        facts.textContent = id === 'custom' ? t('customHint') : `${size}${hp === undefined ? '…' : num(hp)} ${t('hp')} · ${num(spec.redline / shaftRatio(spec))} ${speedUnit(spec)}`;
      };
      fill();
      if (id !== 'custom' && !this.peaks.has(id)) waiting.push(() => { this.peaks.set(id, createEngine(spec).maxPower * HP); fill(); });
      const chosen = id === this.s.engine;
      const note = chosen ? noteFor(spec) : '';
      return [h('button.engine', { type: 'button', 'data-id': id, 'aria-pressed': String(chosen), onclick: () => this.choose(id) },
        h('b', {}, this.nameOf(id)), facts,
        // The firing rhythm over two crank turns: what you will hear.
        h('i.rhythm', { 'aria-hidden': 'true' }, ...fires.map((f) => h('u', { style: `left:${(f / 720) * 100}%` })))), note ? h('p.note', {}, note) : null];
    };
    const list = GROUPS.map((g) => h('section.group', { 'data-kind': g }, h('h2', {}, t(`g_${g}`)), ...CATALOG.filter((s) => s.group === g).flatMap((s) => row(s.id, s))));
    list.push(h('section.group', { 'data-kind': 'own' }, h('h2', {}, t('g_own')), ...row('custom', customSpec(this.s.custom))));
    // A few milliseconds per engine: between frames nobody notices.
    const next = () => { if (this.tab !== 'engines' || !list[0].isConnected) return; const work = waiting.shift(); if (work) { work(); setTimeout(next, 30); } };
    setTimeout(next, 300);
    return [this.finder(list), h('div.engines', {}, ...list)];
  }

  /** Search and kinds above the list; they hide rows in place, so typing never loses the field. */
  private finder(list: HTMLElement[]): HTMLElement {
    const plain = (s: string) => s.toLowerCase().replace(/[-\s’'«»,]+/g, ' ').trim();
    // Both languages, the group and the way it breathes: "turbo" finds every turbocharged engine.
    const words = new Map(CATALOG.map((s) => [s.id, plain([...s.name, t(`g_${s.group}`), s.fuel === 'diesel' ? 'дизель diesel' : '', (s.turbos ?? (s.boost && !s.blower && !isExternal(s) ? 1 : 0)) ? 'турбо турбіна turbo' : '', s.blower ? 'компресор blower supercharger' : ''].join(' '))]));
    const empty = h('p.empty', { hidden: true }, t('nothing'), h('button.quiet', { type: 'button', onclick: () => { this.query = field.value = ''; this.kind = 'all'; apply(); field.focus(); } }, t('clear')));
    const field = h('input', { type: 'search', placeholder: t('findHint'), 'aria-label': t('find'), autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'search', oninput: () => { this.query = field.value; apply(); this.panel.scrollTop = 0; } }) as HTMLInputElement;
    field.value = this.query;
    const kinds = (['all', ...GROUPS] as const).map((k) => h('button.kind', { type: 'button', 'data-kind': k, onclick: () => { this.kind = k; apply(); this.panel.scrollTop = 0; } }, t(`f_${k}`)));
    const apply = () => {
      const asked = plain(this.query).split(' ').filter(Boolean);
      let shown = 0;
      for (const g of list) {
        let here = 0;
        for (const b of g.querySelectorAll<HTMLElement>('.engine')) {
          const text = words.get(b.dataset.id!) ?? plain(t('custom'));
          const on = (this.kind === 'all' || g.dataset.kind === this.kind) && asked.every((w) => text.includes(w));
          b.hidden = !on;
          const note = b.nextElementSibling;
          if (note instanceof HTMLElement && note.matches('.note')) note.hidden = !on;
          here += +on;
        }
        g.hidden = !here;
        shown += here;
      }
      empty.hidden = shown > 0;
      kinds.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === this.kind)));
    };
    apply();
    return h('div.finder', {}, field, h('div.kinds', { role: 'group', 'aria-label': t('kinds') }, ...kinds), empty);
  }

  private tuningTab(): HTMLElement[] {
    const stock = stockSpec(this.s);
    const tn = tuningOf(this.s);
    const mm = (v: number) => `${num(v, v % 1 ? 1 : 0)} ${t('mm')}`;
    const none = () => {};
    const jet = isJet(stock); const cycle = hasCycle(stock); const outside = isExternal(stock);
    const burns = cycle && !outside;
    const petrol = stock.fuel === 'petrol';
    const electric = stock.layout === 'electric'; const wankel = stock.layout === 'wankel';
    const airs = airsFor(stock); const feeds = fuellingsFor(stock);
    const turbos = turboCount(tn) > 0;
    const bar = (v: number) => `${num(v, v >= 5 ? 1 : 2)} ${t('bar')}`;
    const out: (HTMLElement | null | false)[] = [
      this.s.engine === 'custom' && this.builder(),
      h('p.warning', { hidden: !this.engine.spec.knock }, t('knockHint')),
      h('div.dyno'),
      airs.length > 1 && segmented(t('air'), airs.map((a) => [a, t(`air_${a}`)]), tn.air, (air) => this.tune({ air }, true)),
      burns && tn.air !== 'none' && slider(t('boostSet'), RANGES.boost(stock), tn.boost, bar, none, (boost) => this.tune({ boost })),
      burns && turbos && petrol && segmented(t('dump'), DUMPS.map((d) => [d, t(`dump_${d}`)]), tn.dump, (dump) => this.tune({ dump })),
      feeds.length > 1 && segmented(t('fuelling'), feeds.map((f) => [f, t(`fuel_${f}`)]), tn.fuelling, (fuelling) => this.tune({ fuelling })),
      burns && !stock.spinning && segmented(t('exhaust'), [['stock', t('ex_stock')], ['sport', t('ex_sport')], ['open', t('ex_open')]], tn.exhaust, (exhaust) => this.tune({ exhaust })),
      burns && !stock.crosshead && !stock.spinning && segmented(t('intake'), [['stock', t('in_stock')], ['filter', t('in_filter')], ['trumpets', t('in_trumpets')]], tn.intake, (intake) => this.tune({ intake })),
      burns && segmented(t(stock.layout === 'toroidal' || wankel || stock.twoStroke === 'loop' ? 'ports' : 'cam'), [['stock', t('cam_stock')], ['sport', t('cam_sport')], ['race', t('cam_race')]], tn.cam, (cam) => this.tune({ cam })),
      outside && slider(t(stock.fuel === 'steam' ? 'boilerSet' : 'meanSet'), RANGES.boost(stock), tn.boost, bar, none, (boost) => this.tune({ boost })),
      slider(t(jet ? (stock.layout === 'rocket' ? 'nozzleSize' : 'intakeSize') : electric ? 'rotorSize' : wankel ? 'rotorWidth' : 'bore'), RANGES.bore(stock), tn.bore, mm, none, (bore) => this.tune({ bore })),
      !jet && slider(t(electric ? 'stackSize' : wankel ? 'eccentric' : 'stroke'), RANGES.stroke(stock), tn.stroke, mm, none, (stroke) => this.tune({ stroke })),
      !electric && stock.fuel !== 'steam' && slider(t(jet ? 'ratioSet' : 'compression'), RANGES.compression(stock), tn.compression, (v) => `${num(v, 1)} : 1`, none, (compression) => this.tune({ compression })),
      slider(t(stock.layout === 'ramjet' ? 'topSpeed' : 'redline'), RANGES.redline(stock), tn.redline, (v) => `${num(v / shaftRatio(stock))} ${speedUnit(stock)}`, none, (redline) => this.tune({ redline })),
      !jet && toggle(t('limiter'), this.s.limiter, (v) => { this.s.limiter = this.engine.limiter = v; save(this.s); }),
      !jet && stock.fuel !== 'steam' && !stock.propeller && segmented(t('flywheel'), [['stock', t('fw_stock')], ['light', t('fw_light')]], tn.flywheel, (flywheel) => this.tune({ flywheel })),
      petrol && segmented(t('crackle'), [['off', t('cr_off')], ['burble', t('cr_burble')], ['pops', t('cr_pops')]], tn.crackle, (crackle) => this.tune({ crackle })),
      h('fieldset.seg', {}, h('legend', {}, t('paint')), h('div.paints', {}, ...PAINTS.map((p, i) => {
        const input = h('input', { type: 'radio', name: 'paint', 'aria-label': `${t('paint')} ${i + 1}`, style: `background:${p}`, onchange: () => { this.s.paint = p; this.stage.materials.setPaint(p); this.setView('closed'); } }) as HTMLInputElement;
        input.checked = p === this.s.paint;
        return input;
      }))),
      h('button.wide', { type: 'button', onclick: () => { delete this.s.tuning[this.s.engine]; this.rebuild(false); this.renderPanel(); } }, t('reset')),
    ];
    const list = out.filter((x): x is HTMLElement => !!x);
    this.dynoBox = list.find((x) => x.classList.contains('dyno'))!;
    return list;
  }

  /** Gearbox and dials. */
  private cabinTab(): HTMLElement[] {
    const d = this.engine.drive;
    const pick = (skin: Skin | 'auto') => { this.s.dash = skin; this.skin = skin === 'auto' ? skinFor(stockSpec(this.s), this.vehicle) : skin; save(this.s); show(); };
    const cards = (['auto', ...SKINS] as const).map((k) => h('button.skin', { type: 'button', 'data-skin': k, onclick: () => pick(k) }, k === 'auto' ? null : h('canvas'), h('span', {}, t(`dash_${k}`))));
    const show = () => cards.forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.skin === this.s.dash)));
    show();
    // Pictures of the clusters with the needles somewhere interesting.
    requestAnimationFrame(() => cards.forEach((c) => { const pic = c.querySelector('canvas'); if (pic) drawCluster(pic, c.dataset.skin as Skin, { ...this.reading(), rpm: (this.engine.spec.redline / shaftRatio(this.engine.spec)) * 0.72, warning: '', lit: true }); }));
    const dash = h('section.skins', {}, h('h2', {}, t('dash')), h('div.skin-grid', {}, ...cards));
    if (!d) return [dash, h('p.note', {}, t('noRoad'))];
    const gears = d.box.ratios.map((r, i) => h('tr', {}, h('td', {}, String(i + 1)), h('td', {}, num(r, 2)), h('td', {}, `${num(d.speedAt(i + 1))} ${t('kmh')}`)));
    return [
      h('section', {}, h('h2', {}, t('gearbox')), h('p.note', {}, t('gearboxHint'))),
      this.boxButtons(),
      slider(t('hill'), [0, 1, 0.01], this.hill, (v) => `${num(v * 16)}\u00a0%`, (v) => { this.hill = v; }),
      dash,
      h('details', {}, h('summary', {}, t('topSpeedOf')), h('table', {}, h('tbody', {}, ...gears)), h('p.note', {}, `${t('final')}: ${num(d.final, 2)}`)),
    ];
  }

  /** Layout of the user's own engine; bore, stroke and the rest are tuned like on any other. */
  private builder(): HTMLElement {
    const c = this.s.custom;
    const set = (x: Partial<typeof c>) => {
      Object.assign(c, x);
      const choices = CYLINDER_CHOICES[c.layout];
      if (!choices.includes(c.cylinders)) c.cylinders = choices.reduce((a, b) => (Math.abs(b - c.cylinders) < Math.abs(a - c.cylinders) ? b : a));
      if (x.fuel) {
        Object.assign(c, x.fuel === 'diesel' ? { compression: 17, redline: 4500 } : { compression: 11, redline: 8000 });
        delete this.s.tuning.custom;
      }
      const on = this.engine.ignition;
      this.rebuild(true);
      if (on) this.engine.start();
      this.renderPanel();
    };
    return h('div.builder', {},
      segmented(t('layout'), (['inline', 'v', 'boxer', 'radial'] as const).map((l) => [l, t(l)]), c.layout, (layout) => set({ layout })),
      segmented(t('cylinders'), CYLINDER_CHOICES[c.layout].map((n) => [n, String(n)]), c.cylinders, (cylinders) => set({ cylinders })),
      c.layout === 'v' ? slider(t('bank'), [15, 120, 1], c.bankAngle, (v) => `${v}°`, () => {}, (bankAngle) => set({ bankAngle })) : '',
      segmented(t('fuel'), [['petrol', t('petrol')], ['diesel', t('diesel')]], c.fuel, (fuel) => set({ fuel })));
  }

  private gaugesTab(): (HTMLElement | string)[] {
    const { spec, geometry } = this.engine;
    this.dynoBox = h('div.dyno');
    this.pullBtn = h('button.wide.primary', { type: 'button', onclick: () => {
      void this.sound.unlock();
      this.engine.startPull();
      this.pullSeen = true;
      this.pullBtn!.disabled = true;
      this.pullBtn!.textContent = t('pulling');
    } }, t('pull')) as HTMLButtonElement;
    const jet = isJet(spec); const cycle = hasCycle(spec);
    const note = noteFor(spec);
    const fact = (name: string, value: string) => [h('dt', {}, name), h('dd', {}, value)];
    const live = cycle
      ? [h('section', {}, h('h2', {}, t(isExternal(spec) ? 'cycleTitleOut' : 'cycleTitle')), strokeLegend(spec), this.strokes), h('section', {}, h('h2', {}, t('pvTitle')), this.pv)]
      : jet ? [h('section', {}, h('h2', {}, t('heatTitle')), this.strokes), h('section', {}, h('h2', {}, t('pressTitle')), this.pv)]
        : [h('section', {}, h('h2', {}, t('phasesTitle')), this.strokes)];
    if (cycle) this.pv.style.height = '';
    const table = atShaft(spec, this.engine.dyno).filter((_, i) => i % 6 === 5);
    const [dT, dP] = [digits(this.engine.maxTorque), digits(this.engine.maxPower * HP)];
    return [
      note ? h('p.note', {}, note) : '',
      ...live,
      h('section', {}, h('h2', {}, jet ? t('thrust') : `${t('torque')} / ${t('power')}`), this.dynoBox, this.pullBtn),
      h('dl.facts', {},
        ...(cycle ? [...(isExternal(spec) ? [] : fact(t('order'), firingText(geometry))), ...fact(t('displacement'), `${num(displacement(spec), displacement(spec) < 100 ? 2 : 0)} ${t('litre')}`)] : []),
        ...(cycle && spec.layout !== 'wankel' ? fact(`${t('bore')} × ${t('stroke').toLowerCase()}`, `${num(spec.bore, spec.bore % 1 ? 1 : 0)} × ${num(spec.stroke, spec.stroke % 1 ? 1 : 0)} ${t('mm')}`) : []),
        ...(spec.layout === 'wankel' ? fact(t('rotorsMany'), num(spec.cylinders / 3)) : []),
        ...(jet ? [...fact(t(spec.layout === 'rocket' ? 'nozzleSize' : 'intakeSize'), `${num(spec.bore)} ${t('mm')}`), ...fact(t('ratioSet'), `${num(spec.compression, 1)} : 1`)] : []),
        ...(spec.layout === 'electric' ? fact(t('poles'), spec.cage ? `${CAGE_POLE_PAIRS * 2} / ${CAGE_SLOTS}` : `${POLE_PAIRS * 2} / ${SLOTS}`) : []),
        ...(cycle && spec.fuel !== 'steam' ? fact(t('compression'), `${num(spec.compression, 1)} : 1`) : [])),
      h('details', {}, h('summary', {}, t('table')), h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, speedUnit(spec)), h('th', {}, pullUnit(spec)), h('th', {}, t('hp')))),
        h('tbody', {}, ...table.map((p) => h('tr', {}, h('td', {}, num(p.rpm)), h('td', {}, num(p.torque * pullFactor(spec), dT)), h('td', {}, num(p.power * HP, dP))))))),
    ];
  }

  private soundTab(): HTMLElement[] {
    const pct = (v: number) => `${num(v * 100)} %`;
    const mix = (i: number, k: Key) => slider(t(k), [0, 1.5, 0.01], this.s.mix[i], pct, (v) => { this.s.mix[i] = v; }, () => save(this.s));
    const share = h('button.wide', { type: 'button', onclick: async () => {
      const url = shareLink(this.s);
      try {
        if (navigator.share && matchMedia('(pointer: coarse)').matches) return await navigator.share({ title: `${t('title')}: ${this.engineName()}`, url });
        await navigator.clipboard.writeText(url);
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
        prompt(t('share'), url);
        return;
      }
      share.textContent = t('copied');
      setTimeout(() => { share.textContent = t('share'); }, 1800);
    } }, t('share'));
    return [
      h('section', {}, h('h2', {}, t('wave')), this.wave),
      slider(t('volume'), [0, 1, 0.01], this.s.volume, pct, (v) => { this.s.volume = v; this.sound.setVolume(v); }, () => save(this.s)),
      mix(0, 'exLevel'), mix(1, 'inLevel'), mix(2, 'meLevel'),
      toggle(t('slowSound'), this.s.slowSound, (v) => { this.s.slowSound = v; save(this.s); }, t('slowSoundHint')),
      segmented('Мова / Language', [['uk', 'Українська'], ['en', 'English']], this.s.lang, (l) => { this.s.lang = l; setLang(l); save(this.s); this.render(); }),
      share,
      h('p.keys', {}, t('keys')),
    ];
  }

  private refreshDyno(): void {
    if (!this.dynoBox) return;
    const touched = JSON.stringify(tuningOf(this.s)) !== JSON.stringify(stockTuning(stockSpec(this.s)));
    const { spec } = this.engine;
    const set = { stock: atShaft(spec, this.stockDyno), tuned: atShaft(spec, this.engine.dyno), pulled: atShaft(spec, this.engine.pulled) };
    this.dynoBox.replaceChildren(
      ...(touched || set.pulled.length ? [h('ul.legend.lines', {},
        touched && h('li', {}, h('i.stock'), t('stockLine')), h('li', {}, h('i.tuned'), t('tunedLine')),
        set.pulled.length > 0 && h('li', {}, h('i.pulled'), t('measured')))] : []),
      dynoChart('torque', set, touched, spec), ...(isJet(spec) ? [] : [dynoChart('power', set, touched, spec)]));
    const w = this.panel.querySelector<HTMLElement>('.warning');
    if (w) w.hidden = !this.engine.spec.knock;
  }

  // --- Every frame ----------------------------------------------------------------------------------

  private frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    const e = this.engine;
    const pressed = this.pedal ? 1 : this.throttle;
    this.pedalPos += (pressed - this.pedalPos) * Math.min(1, dt / 0.07);
    e.throttle = this.pedalPos < 0.005 ? 0 : this.pedalPos;
    e.load = this.load;
    const d = e.drive;
    if (d) { d.brake += ((this.braking ? 1 : 0) - d.brake) * Math.min(1, dt / 0.08); if (d.brake < 0.01) d.brake = 0; d.hill = this.hill; }
    const pace = this.paused ? 0 : this.s.pace;
    e.step(dt, pace);
    this.stage.render(e, dt, pace);
    if (this.s.labels) this.labels.draw(this.stage.pointers(e), this.host.clientWidth, this.host.clientHeight, 52, 84, this.stage.arrangement);
    const foot = d ? d.foot : e.throttle;

    const tn = tuningOf(this.s);
    const [exhaustLevel, intakeLevel, mechanicalLevel] = this.s.mix;
    const boostMax = Math.max(0.1, e.spec.boost);
    this.sound.update({
      rpm: e.rpm, effort: e.pulling ? 1 : e.effort, throttle: e.pulling ? 1 : foot, boost: e instanceof JetEngine ? e.reheat : e.spec.boost ? Math.min(1, e.boost / boostMax) : 0,
      cranking: e.starting, burning: e.pulling || (!hasCycle(e.spec) || isExternal(e.spec) ? e.running || (e.ignition && isJet(e.spec) && e.rpm > e.spec.idle * 0.25) : e.running && !e.fuelCut && !d?.cut && !(foot === 0 && e.rpm > e.spec.idle * 1.35)),
      timeScale: this.s.slowSound ? pace : 1, crackle: CRACKLE[tn.crackle],
      exhaustLevel, intakeLevel: intakeLevel * INTAKE_LEVEL[tn.intake], mechanicalLevel,
    });
    if (d) this.gearNoise(d, e, this.s.slowSound ? pace : 1, mechanicalLevel); else this.sound.whine(0, 0, 0);
    this.instruments(++this.tick);
  };

  private gearNoise(d: Drivetrain, e: Engine, pace: number, level: number): void {
    const load = d.gear ? 0.25 + 0.75 * e.effort : 0.12;
    const gears = Math.abs(d.gear ? d.matched() : e.rpm) / 60;
    // Straight-cut teeth howl; reverse has them in every box.
    const loud = d.gear < 0 && d.box.works === 'layshaft' ? Math.max(0.5, d.box.whine) : d.box.whine;
    this.sound.whine(gears * 23 * pace, gears * 31 * pace, d.shifting ? 0 : 0.05 * loud * load * level * Math.min(1, gears / 40));
    if (d.shifts !== this.shifts) { this.shifts = d.shifts; this.sound.clunk((KNOCK[d.kind] ?? 0) * level * (d.gear ? 1 : 0.6)); }
  }

  /** What the dials say right now. */
  private reading(): Dash {
    const e = this.engine; const { spec, drive: d } = e;
    const k = shaftRatio(spec);
    const on = e.running;
    const [dT, dP] = [digits(e.maxTorque), digits(e.maxPower * HP)];
    const zero = (x: number) => (Math.abs(x) < (e.maxTorque < 10 ? 0.05 : 0.5) ? 0 : x);
    const power = on ? Math.max(0, e.power * HP) : 0;
    const torque: [string, string] = [num(on ? zero(e.shaftTorque) * pullFactor(spec) : 0, dT), pullUnit(spec)];
    const air: [string, string] = [
      e instanceof JetEngine ? num(e.heat) : e instanceof InductionEngine ? num(e.slip * 100, 1) : e instanceof ElectricEngine ? num(e.effort * 100) : num(spec.boost ? Math.max(0, e.boost) : e.rpm > 5 ? e.manifold / ATM : 1, 2),
      e instanceof InductionEngine ? `%, ${t('slip').toLowerCase()}` : airName(spec),
    ];
    const watts: [string, string] = [num(zero(power), dP), t('hp')];
    const knocking = !!spec.knock && e.effort > 0.6 && on;
    return {
      rpm: e.shaftRpm, redline: spec.redline / k, rpmUnit: speedUnit(spec), lit: e.ignition || e.rpm > 5,
      side: d ? { value: d.kmh, top: Math.max(60, d.speedAt(d.box.sprint + 1) * 1.08), text: num(d.kmh), unit: t('kmh'), road: true } : { value: power, top: e.maxPower * HP * 1.08, text: watts[0], unit: watts[1], road: false },
      gear: !d ? '' : d.gear < 0 ? 'R' : !d.gear ? 'N' : d.stepless && d.auto ? (d.sport ? 'S' : 'D') : String(d.gear),
      mode: d?.auto ? (d.stepless ? '' : d.sport ? 'S' : 'D') : d && d.gear > 0 && d.box.selector === 'auto' && d.top > 1 ? 'M' : '',
      lines: d ? [watts, torque, air] : [torque, watts, air],
      boost: spec.boost ? e.boost / spec.boost : null, effort: e instanceof ElectricEngine || on ? e.effort : 0,
      warning: d?.notice ? t(d.notice) : e.fuelCut && e.ignition ? t('fuelCut') : knocking ? t('knock') : e.surge > 0.15 ? t('surge') : e instanceof JetEngine && e.reheat > 0.4 ? t('reheat') : '',
    };
  }

  private shownGear = '';
  private showGear(): void {
    const d = this.engine.drive;
    const key = d ? `${d.kind}${d.gear}${d.auto}${d.sport}${this.slots.length}` : '';
    if (!d || key === this.shownGear) return;
    this.shownGear = key;
    const on = d.auto ? (d.sport && d.top > 1 ? 'S' : 'D') : d.gear || 'N';
    for (const s of this.slots) {
      const here = s.gear === on;
      s.el.setAttribute('aria-pressed', String(here));
      if (here && this.knob) { this.knob.style.left = `${s.el.offsetLeft + s.el.offsetWidth / 2}px`; this.knob.style.top = `${s.el.offsetTop + s.el.offsetHeight / 2}px`; }
    }
  }

  private instruments(tick: number): void {
    const e = this.engine;
    const now = this.reading();
    drawCluster(this.dash, this.skin, now);
    if (this.tab === 'gauges') {
      if (e instanceof JetEngine) { const at = e.stations(); drawStations(this.strokes, at, 'temperature', this.full.temperature); drawStations(this.pv, at, 'pressure', this.full.pressure); }
      else if (e instanceof ElectricEngine) drawPhases(this.strokes, e);
      else { drawStrokes(this.strokes, e); drawPV(this.pv, e); }
    }
    if (this.tab === 'sound') drawWave(this.wave, this.sound.analyser);
    if (tick % 6) return;
    if (this.flag.textContent !== now.warning) this.flag.textContent = now.warning;
    this.showGas();
    this.showGear();
    this.startBtn.textContent = t(e.ignition ? 'stop' : 'start');
    this.startBtn.classList.toggle('on', e.ignition);
    if (e.ignition && !e.running && !e.starting && e.rpm < e.spec.idle * 0.025) e.stop();
    if (e.pulling) this.refreshDyno();
    else if (this.pullSeen) {
      this.pullSeen = false;
      this.refreshDyno();
      if (this.pullBtn) { this.pullBtn.disabled = false; this.pullBtn.textContent = t('pull'); }
    }
  }
}
