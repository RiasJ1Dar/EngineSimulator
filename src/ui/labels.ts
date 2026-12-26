/** Names of the parts, on leader lines beside the model. */
import type { Pointer } from '../scene/stage';
import { h } from './dom';
import { getLang } from './i18n';

const NAMES: Record<string, [uk: string, en: string]> = {
  crank: ['Колінвал', 'Crankshaft'], rod: ['Шатун', 'Connecting rod'], piston: ['Поршень', 'Piston'], ring: ['Поршневі кільця', 'Piston rings'], cylinder: ['Циліндр', 'Cylinder'],
  valveIn: ['Впускний клапан', 'Intake valve'], valveEx: ['Випускний клапан', 'Exhaust valve'], spring: ['Пружина клапана', 'Valve spring'], cam: ['Розподілвал', 'Camshaft'], belt: ['Ремінь', 'Belt'],
  exhaust: ['Випускні труби', 'Exhaust'], intake: ['Впуск', 'Intake'], turbo: ['Турбіна', 'Turbocharger'], blades: ['Лопатки', 'Blades'], rotor: ['Ротор', 'Rotor'], magnets: ['Магніти', 'Magnets'], propeller: ['Гвинт', 'Propeller'],
  casing: ['Корпус', 'Casing'], compressor: ['Компресор', 'Compressor'], turbine: ['Турбіна', 'Turbine'], burner: ['Камера згоряння', 'Combustor'], injector: ['Форсунки', 'Injectors'], nozzle: ['Сопло', 'Nozzle'], reheat: ['Форсаж', 'Afterburner'], flaps: ['Пелюстки клапана', 'Reed valve'], cooling: ['Трубки охолодження', 'Cooling tubes'], swash: ['Похила шайба', 'Swash plate'],
  stator: ['Статор', 'Stator'], winding: ['Обмотка', 'Winding'], rotorCore: ['Осердя ротора', 'Rotor core'], cage: ['Клітка ротора', 'Rotor cage'], shaft: ['Вал', 'Shaft'], fan: ['Вентилятор', 'Fan'], housing: ['Корпус', 'Housing'], bearing: ['Підшипник', 'Bearing'], terminal: ['Клемна коробка', 'Terminal box'],
  flywheel: ['Маховик', 'Flywheel'], clutchDisc: ['Диск зчеплення', 'Clutch disc'], pressurePlate: ['Натискний диск', 'Pressure plate'], inputShaft: ['Первинний вал', 'Input shaft'], outputShaft: ['Вторинний вал', 'Output shaft'],
  gearWheel: ['Шестерня', 'Gear wheel'], collar: ['Муфта', 'Dog collar'], fork: ['Вилка', 'Shift fork'], idler: ['Задній хід', 'Reverse idler'], case: ['Картер', 'Case'],
  pumpWheel: ['Насосне колесо', 'Pump wheel'], turbineWheel: ['Турбінне колесо', 'Turbine wheel'], sunGear: ['Сонячна шестерня', 'Sun gear'], ringGear: ['Коронна шестерня', 'Ring gear'], planetGear: ['Сателіт', 'Planet gear'], carrier: ['Водило', 'Carrier'], clutchPack: ['Пакет дисків', 'Clutch pack'],
  drivePulley: ['Ведучий шків', 'Drive pulley'], drivenPulley: ['Ведений шків', 'Driven pulley'], cvtBelt: ['Сталевий пас', 'Steel belt'], differential: ['Диференціал', 'Differential'],
};

export class Labels {
  readonly el = h('div.labels', { 'aria-hidden': 'true' });
  private readonly lines = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  private readonly tags = new Map<string, { text: HTMLElement; line: SVGLineElement; dot: SVGCircleElement; width: number }>();
  constructor() { this.el.append(this.lines); }

  private rows = new Map<string, { right: boolean; y: number }>();
  private dealt = -1;
  /** Two tidy columns; the rows stay put while the parts move, until `arrangement` changes. */
  draw(points: Pointer[], w: number, height: number, top: number, bottom: number, arrangement: number): void {
    const known = points.filter((p) => NAMES[p.key]);
    if (arrangement !== this.dealt) { this.dealt = arrangement; this.deal(known, height, top, bottom); }
    const seen = new Set<string>();
    for (const p of known) {
      const row = this.rows.get(p.key);
      if (!row) continue;
      seen.add(p.key);
      const tag = this.tag(p.key);
      tag.text.classList.toggle('right', row.right);
      tag.text.style.transform = `translateY(${row.y - 11}px)`;
      const edge = tag.width + 7;
      for (const [k, v] of Object.entries({ x1: row.right ? w - edge : edge, y1: row.y, x2: p.x, y2: p.y })) tag.line.setAttribute(k, v.toFixed(1));
      tag.dot.setAttribute('cx', p.x.toFixed(1)); tag.dot.setAttribute('cy', p.y.toFixed(1));
    }
    for (const [k, tag] of this.tags) if (!seen.has(k)) { tag.text.remove(); tag.line.remove(); tag.dot.remove(); this.tags.delete(k); }
  }
  private deal(points: Pointer[], height: number, top: number, bottom: number): void {
    const row = 25;
    const fits = Math.max(2, Math.floor((height - top - bottom) / row) + 1);
    const byX = [...points].sort((a, b) => a.x - b.x);
    const half = Math.ceil(byX.length / 2);
    this.rows.clear();
    [byX.slice(0, half).slice(0, fits), byX.slice(half).slice(-fits)].forEach((list, right) => {
      list.sort((a, b) => a.y - b.y);
      const ys = list.map((p) => Math.max(top, Math.min(height - bottom, p.y)));
      for (let i = 1; i < ys.length; i++) ys[i] = Math.max(ys[i], ys[i - 1] + row);
      const over = (ys[ys.length - 1] ?? 0) - (height - bottom);
      if (over > 0) { ys[ys.length - 1] -= over; for (let i = ys.length - 2; i >= 0; i--) ys[i] = Math.min(ys[i], ys[i + 1] - row); }
      list.forEach((p, i) => this.rows.set(p.key, { right: !!right, y: ys[i] }));
    });
  }
  clear(): void { this.draw([], 1, 1, 0, 0, -1); }

  private tag(key: string): { text: HTMLElement; line: SVGLineElement; dot: SVGCircleElement; width: number } {
    const old = this.tags.get(key);
    if (old) return old;
    const text = h('span', {}, NAMES[key][getLang() === 'uk' ? 0 : 1]);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('r', '2.6');
    this.el.append(text);
    this.lines.append(line, dot);
    const tag = { text, line, dot, width: text.offsetWidth };
    this.tags.set(key, tag);
    return tag;
  }
}
