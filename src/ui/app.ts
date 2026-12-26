import { Sound, voiceSetup } from '../audio/sound';
import { CATALOG, CYLINDER_CHOICES, GROUPS, customSpec } from '../core/catalog';
import { createEngine } from '../core/create';
import { ATM, DynoPoint } from '../core/cycle';
import { ElectricEngine, POLE_PAIRS, SLOTS } from '../core/electric';
import { Engine } from '../core/engine';
import { JetEngine, Station } from '../core/jet';
import { EngineSpec, buildGeometry, displacement, hasCycle, isExternal, isJet, shaftRatio } from '../core/spec';
import { CRACKLE, DUMPS, INTAKE_LEVEL, RANGES, Tuning, airsFor, applyTuning, fuellingsFor, stockTuning, turboCount } from '../core/tuning';
import { PAINTS, VIEW_MODES } from '../scene/materials';
import { Stage } from '../scene/stage';
import { State, load, save, shareLink, stockSpec, tuningOf } from '../state';
import { drawPV, drawPhases, drawStations, drawStrokes, drawTach, drawWave, dynoChart, strokeLegend } from './charts';
import { h, segmented, slider, toggle } from './dom';
import { Key, getLang, noteFor, num, setLang, t } from './i18n';
import { airName, digits, pullFactor, pullName, pullUnit, speedText, speedUnit } from './units';

type Tab = 'engines' | 'tuning' | 'gauges' | 'sound';
const TABS: Tab[] = ['engines', 'tuning', 'gauges', 'sound'];
const PACES: [number, string][] = [[1, '1×'], [0.2, '1/5'], [0.05, '1/20'], [0.01, '1/100']];
const HP = 1.35962;
/** Dyno figures at the output shaft. */
const atShaft = (spec: EngineSpec, d: DynoPoint[]): DynoPoint[] => {
  const k = shaftRatio(spec);
  return k === 1 ? d : d.map((p) => ({ rpm: p.rpm / k, torque: p.torque * k, power: p.power }));
};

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
  private readonly tach = canvas('tach');
  private readonly strokes = canvas('strokes');
  private readonly pv = canvas('pv');
  private readonly wave = canvas('wave');
  private panel!: HTMLElement;
  private pedalEl!: HTMLElement;
  private throttleSlider!: ReturnType<typeof slider>;
  private startBtn!: HTMLElement;
  private live: { rpm: HTMLElement; unit: HTMLElement; torque: HTMLElement; pull: HTMLElement; power: HTMLElement; air: HTMLElement; airName: HTMLElement; flag: HTMLElement } | null = null;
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
    if (!fresh) this.engine.adopt(old);
    this.stockDyno = createEngine(stockSpec(this.s)).dyno;
    this.stage.materials.setPaint(this.s.paint);
    this.stage.show(this.engine, tuningOf(this.s), fresh);
    this.stage.setMode(this.s.view);
    this.sound.load(voiceSetup(spec, this.engine.geometry));
    this.full = this.scaleOfJet(spec);
    this.refreshDyno();
    save(this.s);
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
    if (id === 'custom') this.tab = 'tuning';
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
    this.stage.setMode(v);
    this.layout.querySelectorAll<HTMLInputElement>('.views input').forEach((i) => { i.checked = i.value === v; });
    save(this.s);
  }

  private get locked(): boolean { return this.throttle >= 0.995; }
  /** A locked pedal is the throttle slider at its end, so the two always agree. */
  private lockGas(on: boolean): void {
    this.throttle = on ? 1 : 0;
    this.throttleSlider.set(this.throttle);
  }

  private setPaused(p: boolean): void {
    this.paused = p;
    this.layout.classList.toggle('paused', p);
    const b = this.layout.querySelector('.pause');
    b?.setAttribute('aria-pressed', String(p));
  }

  private keyboard(): void {
    addEventListener('keydown', (e) => {
      const at = e.target as HTMLElement;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || at.closest('input[type=search]')) return;
      if (e.code === 'Space' && !at.closest('button, summary')) { e.preventDefault(); this.pedal = true; }
      else if (e.code === 'KeyL') this.lockGas(!this.locked);
      else if (e.code === 'KeyS') this.toggleEngine();
      else if (e.code === 'KeyP') this.setPaused(!this.paused);
      else if (/^Digit[1-4]$/.test(e.code)) this.setView(VIEW_MODES[+e.code[5] - 1]);
    });
    addEventListener('keyup', (e) => { if (e.code === 'Space') this.pedal = false; });
    addEventListener('blur', () => { this.pedal = false; });
  }

  // --- Layout -------------------------------------------------------------------------------------

  private render(): void {
    document.title = `${t('title')} — ${t('subtitle')}`;
    const live = {
      rpm: h('b.rpm', {}, '0'), unit: h('span', {}, t('rpm')), torque: h('b', {}, '0'), pull: h('span', {}, t('nm')), power: h('b', {}, '0'), air: h('b', {}, '0'),
      airName: h('span', {}, ''), flag: h('strong.flag', { role: 'status' }),
    };
    this.live = live;
    const explode = slider(t('explode'), [0, 1, 0.01], this.explode, () => '', (v) => { this.explode = v; this.stage.setExplode(v); });
    explode.classList.add('explode');
    const turn = slider(t('turn'), [0, 720, 1], 0, (v) => `${num(v)}°`, (v) => { this.engine.angle = v % 720; });
    turn.classList.add('turn');

    this.startBtn = h('button.start', { type: 'button', onclick: () => this.toggleEngine() }, t('start'));
    const pedal = h('button.pedal', { type: 'button', 'aria-label': t('gas') }, h('b', {}, t('gas')), h('small', {}, t('gasHint')));
    // Hold for a blip, tap to lock it down, tap again to let go.
    let since = 0;
    const press = (on: boolean) => () => { this.pedal = on; };
    pedal.addEventListener('pointerdown', (e) => { pedal.setPointerCapture((e as PointerEvent).pointerId); since = performance.now(); press(true)(); });
    pedal.addEventListener('pointerup', () => { if (this.pedal && performance.now() - since < 260) this.lockGas(!this.locked); });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) pedal.addEventListener(n, press(false));
    this.pedalEl = pedal;
    pedal.addEventListener('contextmenu', (e) => e.preventDefault());
    pedal.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') press(true)(); });
    pedal.addEventListener('keyup', press(false));

    // On an upright phone the panel folds away and leaves the engine the whole screen.
    const fold = h('button.fold', { type: 'button', 'aria-controls': 'panel', onclick: () => this.fold(!this.layout.classList.contains('folded')) });
    fold.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M5 9l7 7 7-7" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    this.panel = h('div.panel-body', { id: 'panel', role: 'tabpanel' });
    this.layout = h('main.layout', { 'data-view': this.s.view },
      h('section.stage', { 'aria-label': t('view') },
        this.view3d(),
        h('header.plate', {}, h('h1', {}, t('title')), h('p.engine-name')),
        h('div.hud', {},
          this.tach,
          h('div.readout.main', {}, live.rpm, live.unit),
          h('div.readouts', {},
            h('div.readout', {}, live.torque, live.pull),
            h('div.readout', {}, live.power, h('span', {}, t('hp'))),
            h('div.readout', {}, live.air, live.airName)),
          live.flag),
        h('div.tools', {},
          this.wrap('views', segmented(t('view'), VIEW_MODES.map((m) => [m, t(m)] as [State['view'], string]), this.s.view, (v) => this.setView(v), true)),
          h('div.tool-row', {}, explode, h('button.quiet', { type: 'button', onclick: () => this.stage.frame(this.engine.spec.layout) }, t('recenter'))))),
      h('section.dock', {},
        this.startBtn,
        h('div.dock-mid', {},
          (this.throttleSlider = slider(t('throttle'), [0, 1, 0.01], this.throttle, (v) => `${num(v * 100)}\u00a0%`, (v) => { this.throttle = v; })),
          slider(t('load'), [0, 1, 0.01], this.load, (v) => `${num(v * 100)}\u00a0%`, (v) => { this.load = v; }),
          h('div.pace', {},
            segmented(t('speed'), PACES, this.s.pace, (v) => { this.s.pace = v; this.setPaused(false); save(this.s); }),
            h('button.pause', { type: 'button', 'aria-pressed': 'false', onclick: () => this.setPaused(!this.paused) }, t('pause'))),
          turn),
        pedal),
      h('aside.panel', {},
        h('nav.tabs', { role: 'tablist' }, ...TABS.map((k) => h('button', {
          type: 'button', role: 'tab', id: `tab-${k}`, 'aria-controls': 'panel', 'aria-selected': String(k === this.tab), onclick: () => {
            this.tab = k;
            this.fold(false);
            this.renderPanel();
          },
          onkeydown: (e: KeyboardEvent) => {
            const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
            if (!step) return;
            e.preventDefault();
            this.tab = TABS[(TABS.indexOf(k) + step + TABS.length) % TABS.length];
            this.renderPanel();
            this.layout.querySelector<HTMLElement>(`#tab-${this.tab}`)!.focus();
          },
        }, t(k))), fold),
        this.panel));
    this.root.replaceChildren(this.layout);
    this.setPaused(this.paused);
    this.fold(false);
    this.renderPanel();
  }

  private fold(on: boolean): void {
    this.layout.classList.toggle('folded', on);
    const b = this.layout.querySelector('.fold')!;
    b.setAttribute('aria-expanded', String(!on));
    b.setAttribute('aria-label', t(on ? 'unfold' : 'fold'));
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
    this.panel.replaceChildren(...{ engines: () => this.enginesTab(), tuning: () => this.tuningTab(), gauges: () => this.gaugesTab(), sound: () => this.soundTab() }[this.tab]());
    this.panel.scrollTop = top;
    // Open the long list where the current engine is.
    if (!same && this.tab === 'engines') this.panel.querySelector('.engine[aria-pressed=true]')?.scrollIntoView({ block: 'start' });
    this.layout.querySelector('.engine-name')!.textContent = this.engineName();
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
        ...(spec.layout === 'electric' ? fact(t('poles'), `${POLE_PAIRS * 2} / ${SLOTS}`) : []),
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
    const pace = this.paused ? 0 : this.s.pace;
    e.step(dt, pace);
    this.stage.render(e, dt, pace);

    const tn = tuningOf(this.s);
    const [exhaustLevel, intakeLevel, mechanicalLevel] = this.s.mix;
    const boostMax = Math.max(0.1, e.spec.boost);
    this.sound.update({
      rpm: e.rpm, effort: e.pulling ? 1 : e.effort, throttle: e.pulling ? 1 : e.throttle, boost: e instanceof JetEngine ? e.reheat : e.spec.boost ? Math.min(1, e.boost / boostMax) : 0,
      cranking: e.starting, burning: e.pulling || (!hasCycle(e.spec) || isExternal(e.spec) ? e.running || (e.ignition && isJet(e.spec) && e.rpm > e.spec.idle * 0.25) : e.running && !e.fuelCut && !(e.throttle === 0 && e.rpm > e.spec.idle * 1.35)),
      timeScale: this.s.slowSound ? pace : 1, crackle: CRACKLE[tn.crackle],
      exhaustLevel, intakeLevel: intakeLevel * INTAKE_LEVEL[tn.intake], mechanicalLevel,
    });
    this.instruments(++this.tick);
  };

  private instruments(tick: number): void {
    const e = this.engine;
    this.pedalEl.classList.toggle('down', this.pedal || this.locked);
    drawTach(this.tach, e, this.s.view === 'xray');
    if (this.tab === 'gauges') {
      if (e instanceof JetEngine) { const at = e.stations(); drawStations(this.strokes, at, 'temperature', this.full.temperature); drawStations(this.pv, at, 'pressure', this.full.pressure); }
      else if (e instanceof ElectricEngine) drawPhases(this.strokes, e);
      else { drawStrokes(this.strokes, e); drawPV(this.pv, e); }
    }
    if (this.tab === 'sound') drawWave(this.wave, this.sound.analyser);
    if (tick % 6) return;
    const l = this.live!;
    l.rpm.textContent = speedText(e.shaftRpm, e.spec.redline / shaftRatio(e.spec));
    l.unit.textContent = speedUnit(e.spec);
    l.pull.textContent = `${pullUnit(e.spec)}${isJet(e.spec) ? `, ${t(pullName(e.spec)).toLowerCase()}` : ''}`;
    const [dT, dP] = [digits(e.maxTorque), digits(e.maxPower * HP)];
    const zero = (x: number) => (Math.abs(x) < (e.maxTorque < 10 ? 0.05 : 0.5) ? 0 : x);
    this.pedalEl.lastElementChild!.textContent = t(this.locked ? 'gasHeld' : 'gasHint');
    this.pedalEl.setAttribute('aria-pressed', String(this.locked));
    const on = e.running;
    l.torque.textContent = num(on ? zero(e.shaftTorque) * pullFactor(e.spec) : 0, dT);
    l.power.textContent = num(on ? zero(e.power * HP) : 0, dP);
    if (e instanceof JetEngine) l.air.textContent = num(e.heat);
    else if (e instanceof ElectricEngine) l.air.textContent = num(e.effort * 100);
    else l.air.textContent = num(e.spec.boost ? Math.max(0, e.boost) : e.rpm > 5 ? e.manifold / ATM : 1, 2);
    l.airName.textContent = airName(e.spec);
    const knocking = !!e.spec.knock && e.effort > 0.6 && on;
    l.flag.textContent = e.fuelCut && e.ignition ? t('fuelCut') : knocking ? t('knock') : e.surge > 0.15 ? t('surge') : e instanceof JetEngine && e.reheat > 0.4 ? t('reheat') : '';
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
