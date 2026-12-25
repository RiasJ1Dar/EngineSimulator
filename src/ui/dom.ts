type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** Tiny element builder: h('button.primary', { onclick }, 'Go'). */
export function h<K extends string>(tag: K, props: Props = {}, ...children: Child[]): HTMLElement {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'style') el.style.cssText = v as string;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(...children.filter((c): c is Node | string => !!c || c === ''));
  return el;
}

let counter = 0;
/** One choice out of a few, as a row of buttons backed by radio inputs. */
export function segmented<T extends string | number>(label: string, options: [T, string][], value: T, on: (v: T) => void, hide = false): HTMLElement {
  const name = `seg${++counter}`;
  return h('fieldset.seg', {}, h(`legend${hide ? '.sr' : ''}`, {}, label),
    h('div.seg-row', {}, ...options.map(([v, text]) => {
      const input = h('input', { type: 'radio', name, value: v, onchange: () => on(v) }) as HTMLInputElement;
      input.checked = v === value;
      return h('label', {}, input, h('span', {}, text));
    })));
}

export function slider(
  label: string, range: readonly [number, number, number], value: number, show: (v: number) => string, on: (v: number) => void, commit?: (v: number) => void,
): HTMLElement & { set(v: number): void } {
  const [min, max, step] = range;
  const out = h('output', {}, show(value));
  const input = h('input', { type: 'range', min, max, step, 'aria-label': label }) as HTMLInputElement;
  const fill = () => input.style.setProperty('--fill', `${((+input.value - min) / (max - min)) * 100}%`);
  input.value = String(value);
  fill();
  input.addEventListener('input', () => { out.textContent = show(+input.value); fill(); on(+input.value); });
  if (commit) input.addEventListener('change', () => commit(+input.value));
  const el = h('label.slider', {}, h('span', {}, label), out, input) as unknown as HTMLElement & { set(v: number): void };
  el.set = (v) => { input.value = String(v); out.textContent = show(v); fill(); };
  return el;
}

export function toggle(label: string, value: boolean, on: (v: boolean) => void, hint?: string): HTMLElement {
  const input = h('input', { type: 'checkbox', role: 'switch', onchange: () => on(input.checked) }) as HTMLInputElement;
  input.checked = value;
  return h('label.toggle', {}, h('span', {}, label, hint ? h('small', {}, hint) : null), input);
}
