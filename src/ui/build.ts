import { CLASS_HEX } from '../render/overlays';
import { gradeClass } from '../sim/resort';
import { folds } from './panels';
import { homeButton, onEscape, placeMenu } from './windows';

export type ToolId = 'inspect' | 'run' | 'lift' | 'building' | 'raise' | 'lower' | 'smooth' | 'level' | 'grade';

/** A way of colouring the mountain to answer one question: how steep, how windy, how busy. */
export interface MapMode {
  id: string;
  label: string;
  key: string;
  /** one line under the title of the legend */
  about: string;
  /** colour chips with what they mean, or the two ends of a colour ramp */
  chips?: [string, string][];
  ramp?: { css: string; low: string; high: string };
  /** a second scale, with a name and marks along it (place 0..1, text) */
  ramp2?: { label: string; css: string; low: string; high: string; ticks: [number, string][] };
}

export interface CardControl {
  id: string;
  label: string;
  kind: 'range' | 'choice';
  min?: number;
  max?: number;
  step?: number;
  value: number | string;
  unit?: string;
  /** (`title`: a line that says what the choice does, shown when it is pointed at) */
  options?: { value: string; label: string; title?: string }[];
  /** the heading it stands under: 'Operate' for what is switched from day to day, 'Fit it out' for what is bought */
  group?: string;
  /** what is to be built (a kind of lift, a kind of house): chosen before anything else on the card is read */
  first?: boolean;
}

export interface CardAction {
  id: string;
  label: string;
  primary?: boolean;
  danger?: boolean;
  disabled?: boolean;
}

/** What the panel beside the toolbar shows. The builder fills one of these whenever something changes. */
export interface CardModel {
  title: string;
  /** difficulty chip: class 0..3 */
  badge?: number;
  hint?: string;
  stats?: [string, string][];
  /** steepness along a run, drawn as a strip of piste colours */
  strip?: Float32Array;
  issues?: string[];
  notes?: string[];
  /** what a thing on the mountain is today: a dot in the colour of its state and a line of words, under its name */
  state?: { tint: string; text: string };
  /** the control that opens and shuts it: drawn under its name, always in sight */
  main?: string;
  /** the names of the figures that matter most, in order: the first four that are there come first, the rest fold under "More figures" */
  keys?: string[];
  /** what it is and how it works, and the plain facts about it (the runs it joins, what its rule does): folded under "About" */
  about?: string;
  facts?: string[];
  /** what there is to say about something being bought or changed just now */
  info?: string[];
  /** shares that add up to 100 %: where a lift's riders go */
  going?: { title: string; rows: { label: string; pct: number; tint: string }[]; foot: string };
  controls?: CardControl[];
  actions?: CardAction[];
  /** the overview shown when nothing is in hand: small screens leave it out */
  idle?: boolean;
}

export interface BuildHooks {
  /** the map views on offer */
  maps: MapMode[];
  onTool(t: ToolId): void;
  /** the card's close button: drop whatever is being drawn, picked or looked at */
  onClose(): void;
  onControl(id: string, value: number | string): void;
  onAction(id: string): void;
  onUndo(): void;
  /** a map view was picked; '' turns the map off */
  onMap(id: string): void;
}

export interface BuildUi {
  setTool(t: ToolId): void;
  /** show which map view is on ('' for none) and its legend */
  setMap(id: string, note?: string): void;
  /** what the ground under the pointer is like, shown with the legend; '' hides it */
  setReadout(text: string): void;
  setUndo(label: string): void;
  render(m: CardModel): void;
  /** a short message that fades, e.g. "Undid: Build Sonnenhang" */
  toast(text: string): void;
  /** true while the pointer is over the panels rather than the mountain */
  readonly hovering: boolean;
}

const BADGE = ['Green', 'Blue', 'Red', 'Black'];

const icon = (d: string) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICONS: Record<string, string> = {
  inspect: icon('M5 3l13 8-5.6 1.4L15.6 19l-2.6 1.2-3.1-6.5L5.5 17z'),
  run: icon('M6 3c5 2 8 3 6 7s-5 5-2 8 5 3 8 3'),
  lift: icon('M3 6l18-3M12 4.5V11M7.5 11h9v4.5h-9zM7.5 15.5V19M16.5 15.5V19'),
  building: icon('M3 11.500L12 4l9 7.500M5.500 10v9.500h13V10M10 19.500v-5h4v5'),
  raise: icon('M3 19c4 0 5-7 9-7s5 7 9 7M12 9V3M9 5.5L12 3l3 2.5'),
  lower: icon('M3 12c4 0 5 7 9 7s5-7 9-7M12 3v6M9 6.5L12 9l3-2.5'),
  smooth: icon('M3 9c2-3 4-3 6 0s4 3 6 0 4-3 6 0M3 17c3-1.500 6-1.500 9 0s6 1.500 9 0'),
  level: icon('M3 15h18M7 15V9M17 15V9M7 9l-2 2M7 9l2 2M17 9l-2 2M17 9l2 2'),
  grade: icon('M3 19L21 8M3 19h18M21 8v11'),
  map: icon('M12 3l9 16H3zM8.500 12.500h7M6.500 16h11'),
  undo: icon('M8 7L4 11l4 4M4 11h10a5 5 0 010 10h-3'),
};

const TOOLS: { id: ToolId; label: string; key: string; group: number }[] = [
  { id: 'inspect', label: 'Look around', key: 'V', group: 0 },
  { id: 'run', label: 'Lay a run', key: 'R', group: 1 },
  { id: 'lift', label: 'Build a lift', key: 'L', group: 1 },
  { id: 'building', label: 'Build a hut or a lodge', key: 'H', group: 1 },
  { id: 'raise', label: 'Raise ground', key: '', group: 2 },
  { id: 'lower', label: 'Lower ground', key: '', group: 2 },
  { id: 'smooth', label: 'Smooth ground', key: '', group: 2 },
  { id: 'level', label: 'Level ground', key: '', group: 2 },
  { id: 'grade', label: 'Grade a ramp', key: '', group: 2 },
];

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The build toolbar and the panel beside it. */
export function createBuildUi(h: BuildHooks): BuildUi {
  const root = document.querySelector('.hud') as HTMLElement;
  const bar = document.createElement('nav');
  bar.className = 'tools';
  bar.setAttribute('aria-label', 'Build tools');
  // in groups, so that a narrow screen can bring the map views and Undo forward of the earth-moving tools
  let html = '';
  for (const g of [0, 1, 2]) {
    html += `<div class="grp${g === 2 ? ' earth' : ''}">`;
    for (const t of TOOLS) if (t.group === g) html += `<button data-tool="${t.id}" aria-label="${t.label}"><span class="ico">${ICONS[t.id]}</span><span class="tip">${t.label}${t.key ? `<kbd>${t.key}</kbd>` : ''}</span></button>`;
    html += '</div>';
  }
  html += '<div class="grp">';
  html += `<button data-map aria-label="Map views" aria-haspopup="true"><span class="ico">${ICONS.map}</span><span class="tip">Map views<kbd>M</kbd></span></button>`;
  html += `<button data-undo aria-label="Undo"><span class="ico">${ICONS.undo}</span><span class="tip" id="undo-tip">Undo</span></button>`;
  html += '</div>';
  bar.innerHTML = html;
  root.appendChild(bar);

  const card = document.createElement('section');
  card.className = 'card';
  card.setAttribute('aria-live', 'polite');
  root.appendChild(card);

  const toastEl = document.createElement('div');
  toastEl.className = 'toast';
  root.appendChild(toastEl);

  // the card can be shut; it comes back with the next tool, the next thing clicked, or the pointer tool itself
  let dismissed = false;
  bar.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) =>
    b.addEventListener('click', () => {
      dismissed = false;
      h.onTool(b.dataset.tool as ToolId);
    }),
  );
  card.addEventListener('click', (e) => {
    if (!(e.target as HTMLElement).closest('.close')) return;
    dismissed = true;
    h.onClose();
  });
  // map views: a small menu beside the button, and a legend while one is on
  const menu = document.createElement('div');
  menu.className = 'mapmenu';
  menu.setAttribute('role', 'menu');
  menu.innerHTML =
    '<header><b>Map views</b><button class="close" aria-label="Close">×</button></header>' +
    h.maps.map((m) => `<button role="menuitemradio" data-mode="${m.id}">${esc(m.label)}<kbd>${m.key}</kbd></button>`).join('') +
    '<button role="menuitemradio" data-mode="">No map</button>';
  menu.querySelector('.close')!.addEventListener('click', () => menu.classList.remove('show'));
  root.appendChild(menu);
  const legend = document.createElement('aside');
  legend.className = 'legend';
  legend.setAttribute('aria-live', 'polite');
  root.appendChild(legend);
  let mapId = '';
  let mapNote = '';
  let readout = '';
  let legendHead = '';
  const drawLegend = () => {
    const m = h.maps.find((x) => x.id === mapId);
    let out = '';
    if (m) {
      out += `<header><b>${esc(m.label)}</b><button class="close" aria-label="Close this map view">×</button></header><p>${esc(mapNote || m.about)}</p>`;
      if (m.chips) out += `<div class="chips">${m.chips.map((c) => `<span><i style="background:${c[0]}"></i>${esc(c[1])}</span>`).join('')}</div>`;
      if (m.ramp) out += `<div class="ramp"><span>${esc(m.ramp.low)}</span><i style="background:${m.ramp.css}"></i><span>${esc(m.ramp.high)}</span></div>`;
      if (m.ramp2) out += `<div class="ramp2"><b>${esc(m.ramp2.label)}</b><div class="ramp"><span>${esc(m.ramp2.low)}</span><i style="background:${m.ramp2.css}">${m.ramp2.ticks.map((t) => `<u style="left:${(t[0] * 100).toFixed(1)}%">${esc(t[1])}</u>`).join('')}</i><span>${esc(m.ramp2.high)}</span></div></div>`;
    }
    // The legend is rebuilt only when the map view or its note changes. The line about the ground
    // under the pointer has a place of its own that is always there while a map is up, so the
    // window keeps its size (and its close button stays put) whatever the pointer is doing.
    if (out !== legendHead || !legend.firstChild) {
      legendHead = out;
      legend.innerHTML = `${out}<div class="readout"></div>`;
    }
    const line = legend.querySelector('.readout') as HTMLElement;
    const text = readout || (m ? 'Point at the mountain for the figures at that spot.' : '');
    if (line.textContent !== text) line.textContent = text;
    line.classList.toggle('idle', readout === '');
    line.hidden = text === '';
    legend.classList.toggle('show', out !== '' || text !== '');
  };
  legend.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).closest('.close')) h.onMap('');
  });
  const mapButton = bar.querySelector('[data-map]') as HTMLElement;
  mapButton.addEventListener('click', () => {
    menu.classList.toggle('show');
    placeMenu(menu, mapButton, root);
  });
  onEscape(1, () => {
    if (!menu.classList.contains('show')) return false;
    menu.classList.remove('show');
    return true;
  });
  menu.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) =>
    b.addEventListener('click', () => {
      menu.classList.remove('show');
      h.onMap(b.dataset.mode!);
    }),
  );
  bar.querySelector('[data-undo]')!.addEventListener('click', () => h.onUndo());

  let hovering = false;
  for (const el of [bar, card, menu, legend]) {
    el.addEventListener('pointerenter', () => (hovering = true));
    el.addEventListener('pointerleave', () => (hovering = false));
  }

  let structure = '';
  let toastTimer = 0;

  const drawStrip = (canvas: HTMLCanvasElement, steep: Float32Array) => {
    const w = canvas.width;
    const g = canvas.getContext('2d')!;
    g.clearRect(0, 0, w, canvas.height);
    for (let x = 0; x < w; x++) {
      const i0 = Math.floor((x / w) * steep.length);
      const i1 = Math.max(i0 + 1, Math.floor(((x + 1) / w) * steep.length));
      let s = 0;
      for (let i = i0; i < i1 && i < steep.length; i++) s = Math.max(s, steep[i]);
      g.fillStyle = CLASS_HEX[gradeClass(s)];
      g.fillRect(x, 0, 1, canvas.height);
    }
  };

  return {
    get hovering() {
      return hovering;
    },
    setTool(t) {
      bar.querySelectorAll<HTMLElement>('[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
    },
    setMap(id, note = '') {
      mapId = id;
      mapNote = note;
      mapButton.classList.toggle('on', id !== '');
      menu.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === id));
      drawLegend();
    },
    setReadout(text) {
      if (text === readout) return;
      readout = text;
      drawLegend();
    },
    setUndo(label) {
      const b = bar.querySelector('[data-undo]') as HTMLButtonElement;
      b.disabled = !label;
      bar.querySelector('#undo-tip')!.innerHTML = label ? `Undo: ${esc(label)}<kbd>Z</kbd>` : 'Nothing to undo';
    },
    toast(text) {
      toastEl.textContent = text;
      toastEl.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => toastEl.classList.remove('show'), 2600);
    },
    render(m) {
      // A thing that stands on the mountain (it has a state): what it is today, its switch and what is
      // wrong with it come first, under its name; then the four figures that matter most; the other
      // figures, and what it is and how it works, fold away. A card for something being planned has
      // no state, and is drawn as one list with its messages by the buttons.
      const thing = !!m.state;
      const stats = m.stats ?? [];
      const keyed = m.keys ? m.keys.map((k) => stats.find((s) => s[0] === k)).filter((s): s is [string, string] => !!s).slice(0, 4) : [];
      const rest = m.keys ? stats.filter((s) => !keyed.includes(s)) : stats;
      const main = thing && m.main ? (m.controls ?? []).find((c) => c.id === m.main && c.kind === 'choice') : undefined;
      // (what is switched from day to day before what is bought)
      const rank = (c: CardControl): number => (c.first ? -1 : c.group === 'Operate' ? 1 : c.group ? 2 : 0);
      const controls = (m.controls ?? []).filter((c) => c !== main).sort((a, b) => rank(a) - rank(b));
      const folded = m.about !== undefined || m.facts !== undefined;
      // Rebuild the panel only when its shape changes, so sliders keep their grip while values update.
      const key = [
        m.title,
        m.badge === undefined ? '' : 'b',
        m.hint ? 'h' : '',
        thing ? 't' : '',
        main ? main.id + (main.options ?? []).map((o) => o.value).join('/') : '',
        keyed.map((s) => s[0]).join(','),
        rest.map((s) => s[0]).join(','),
        m.strip ? 's' : '',
        m.going ? 'g' : '',
        folded ? 'a' : '',
        controls.map((c) => c.id + (c.first ? '^' : '') + (c.group ?? '') + (c.options ?? []).map((o) => o.value).join('/')).join(','),
        (m.actions ?? []).map((a) => a.id + (a.primary ? '!' : '') + (a.danger ? '-' : '')).join(','),
      ].join('|');
      if (key !== structure) {
        structure = key;
        const choice = (c: CardControl, cls: string): string => `<div class="seg${cls}" data-choice="${c.id}">${(c.options ?? []).map((o) => `<button data-value="${o.value}"${o.title ? ` title="${esc(o.title)}"` : ''}>${esc(o.label)}</button>`).join('')}</div>`;
        const figures = (rows: [string, string][], cls = ''): string => `<dl${cls ? ` class="${cls}"` : ''}>${rows.map((s) => `<div><dt>${esc(s[0])}</dt><dd></dd></div>`).join('')}</dl>`;
        // the title; what it is today and its switch; what is wrong; then what scrolls; then the buttons, always in sight
        let out = `<header><h2>${esc(m.title)}</h2>${m.badge === undefined ? '' : '<span class="badge"></span>'}${homeButton()}<button class="close" aria-label="Close">×</button></header>`;
        if (thing) out += `<div class="top"><p class="state"><i></i><span></span></p>${main ? choice(main, ' main') : ''}</div><div class="alerts"><ul class="issues"></ul><ul class="notes"></ul></div>`;
        const control = (c: CardControl): string => {
          if (c.kind === 'range') return `<label class="ctl"><span>${esc(c.label)}</span><input type="range" data-ctl="${c.id}" min="${c.min}" max="${c.max}" step="${c.step ?? 1}" value="${c.value}"/><output></output></label>`;
          // three long words or four short ones get a line of their own; four long ones sit two by two, more than four in threes
          const opts = c.options ?? [];
          const letters = opts.reduce((n, o) => n + o.label.length, 0);
          const many = opts.length > 3 || (opts.length === 3 && letters >= 20);
          const seg = !many ? '' : opts.length === 3 ? ' row' : opts.length === 4 ? (letters <= 20 ? ' row' : ' wrap pairs') : ' wrap';
          return `<div class="ctl${many ? ' tall' : ''}"><span>${esc(c.label)}</span>${choice(c, seg)}</div>`;
        };
        out += '<div class="scroll">';
        // (what is to be built is chosen first: the rest of the card is about that choice)
        for (const c of controls) if (c.first) out += control(c);
        if (m.hint) out += '<p class="hint"></p>';
        if (m.strip) out += '<canvas class="strip" width="260" height="8" aria-hidden="true"></canvas>';
        if (keyed.length) out += figures(keyed, 'keys');
        if (m.going) out += '<section class="going"></section>';
        if (rest.length) out += m.keys ? `<details class="fold" data-fold="card.more"><summary>More figures</summary>${figures(rest)}</details>` : figures(rest);
        let group = '';
        for (const c of controls) {
          if (c.first) continue;
          if ((c.group ?? '') !== group) {
            group = c.group ?? '';
            if (group) out += `<h4 class="grp">${esc(group)}</h4>`;
          }
          out += control(c);
        }
        if (folded) out += '<details class="fold" data-fold="card.about"><summary>About</summary><p class="about"></p><ul class="info facts"></ul></details>';
        out += '</div>';
        if (m.actions?.length) out += `<footer>${m.actions.map((a) => `<button data-act="${a.id}" class="${a.primary ? 'primary' : ''}${a.danger ? ' danger' : ''}">${esc(a.label)}</button>`).join('')}</footer>`;
        // what there is to say about a purchase comes last, by its button, so the switches above stay put as it comes and goes
        out += `<div class="msgs">${thing ? '' : '<ul class="issues"></ul><ul class="notes"></ul>'}<ul class="info live"></ul></div>`;
        card.innerHTML = out;
        folds(card);
        card.querySelectorAll<HTMLInputElement>('[data-ctl]').forEach((el) => el.addEventListener('input', () => h.onControl(el.dataset.ctl!, Number(el.value))));
        card.querySelectorAll<HTMLElement>('[data-choice]').forEach((seg) =>
          seg.querySelectorAll<HTMLElement>('button').forEach((b) => b.addEventListener('click', () => h.onControl(seg.dataset.choice!, b.dataset.value!))),
        );
        card.querySelectorAll<HTMLElement>('[data-act]').forEach((b) => b.addEventListener('click', () => h.onAction(b.dataset.act!)));
      }
      if (!m.idle) dismissed = false;
      card.classList.toggle('idle', !!m.idle);
      card.classList.toggle('gone', dismissed && !!m.idle);
      const badge = card.querySelector('.badge') as HTMLElement | null;
      if (badge && m.badge !== undefined) {
        badge.textContent = BADGE[m.badge];
        badge.style.setProperty('--c', CLASS_HEX[m.badge]);
      }
      const hint = card.querySelector('.hint');
      if (hint) hint.textContent = m.hint ?? '';
      const state = card.querySelector('.state') as HTMLElement | null;
      if (state && m.state) {
        (state.firstElementChild as HTMLElement).style.background = m.state.tint;
        const words = state.lastElementChild as HTMLElement;
        if (words.textContent !== m.state.text) words.textContent = m.state.text;
      }
      const about = card.querySelector('.about');
      if (about && about.textContent !== (m.about ?? '')) about.textContent = m.about ?? '';
      const dds = card.querySelectorAll('dd');
      [...keyed, ...rest].forEach((s, i) => {
        if (dds[i] && dds[i].textContent !== s[1]) dds[i].textContent = s[1];
      });
      const strip = card.querySelector('.strip') as HTMLCanvasElement | null;
      if (strip && m.strip) drawStrip(strip, m.strip);
      const list = (sel: string, items: string[] | undefined) => {
        const el = card.querySelector(sel) as HTMLElement | null;
        if (!el) return;
        const want = (items ?? []).map((t) => `<li>${esc(t)}</li>`).join('');
        if (el.innerHTML !== want) el.innerHTML = want;
      };
      list('.issues', m.issues);
      list('.notes', m.notes);
      list('.live', m.info);
      list('.facts', m.facts);
      const going = card.querySelector('.going') as HTMLElement | null;
      if (going && m.going) {
        const g = m.going;
        const want = `<h4>${esc(g.title)}</h4>${g.rows.map((r) => `<div class="go"><span>${esc(r.label)}</span><i><b style="width:${r.pct}%;background:${r.tint}"></b></i><em>${r.pct} %</em></div>`).join('')}<p>${esc(g.foot)}</p>`;
        if (going.dataset.html !== want) {
          going.dataset.html = want;
          going.innerHTML = want;
        }
      }
      for (const c of m.controls ?? []) {
        if (c.kind === 'range') {
          const el = card.querySelector(`[data-ctl="${c.id}"]`) as HTMLInputElement;
          if (document.activeElement !== el) el.value = String(c.value);
          (el.nextElementSibling as HTMLElement).textContent = `${c.value}${c.unit ?? ''}`;
        } else {
          // the words on a choice may change (a price that follows a slider) without the card being rebuilt
          card.querySelectorAll<HTMLElement>(`[data-choice="${c.id}"] button`).forEach((b) => {
            b.classList.toggle('on', b.dataset.value === c.value);
            const label = c.options?.find((o) => o.value === b.dataset.value)?.label;
            if (label !== undefined && b.textContent !== label) b.textContent = label;
          });
        }
      }
      for (const a of m.actions ?? []) {
        const b = card.querySelector(`[data-act="${a.id}"]`) as HTMLButtonElement;
        b.disabled = !!a.disabled;
        if (b.textContent !== a.label) b.textContent = a.label;
      }
    },
  };
}
