import './chooser.css';
import { Preview, PreviewIndex, PreviewRow, RUN_INK, drawPreview } from './preview';

/**
 * The first screen: choose a mountain from a list, with a small map of the one that is picked
 * beside it. Shown the first time the game is opened in a browser, and from the menu after that.
 * It draws nothing of the game itself: the maps come from small files made ahead of time
 * (public/previews/, by tools/maps/previews.ts).
 */
export interface ChooserOptions {
  /** the address the game is served from, ending in a slash */
  base: string;
  /** the mountain played last, as the list knows it (a number, or a real place's name): marked in the list */
  current: string | null;
  /** the mountains that have a resort kept in this browser, named the same way */
  kept: string[];
  /** open the game on a mountain, by its name in the list */
  onPick(key: string): void;
  /** back to the game that was being played, where there is one */
  onBack: (() => void) | null;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

export async function showChooser(o: ChooserOptions): Promise<void> {
  let index: PreviewIndex;
  try {
    const res = await fetch(`${o.base}previews/index.json`);
    if (!res.ok) throw new Error(String(res.status));
    index = (await res.json()) as PreviewIndex;
  } catch {
    // without the list there is nothing to choose from: the mountain the game has always opened on
    o.onPick('7');
    return;
  }

  const root = el('div', 'chooser');
  const head = el('header');
  head.append(el('span', 'ch-mark'), el('b', '', 'SNOWGLOW'));
  if (o.onBack) {
    const back = el('button', 'ch-back', 'Back to my resort');
    back.type = 'button';
    back.addEventListener('click', () => o.onBack?.());
    head.append(back);
  }
  const list = el('section', 'ch-list');
  list.append(el('h1', '', 'Choose your mountain'));
  list.append(el('p', 'ch-lead', 'Each mountain is a resort of its own, kept in this browser. You can begin another at any time from the game\u2019s menu, and come back to this one.'));
  const card = el('section', 'ch-card');
  const map = el('canvas', 'ch-map');
  map.setAttribute('role', 'img');
  const legend = el('p', 'ch-legend');
  const key = (ink: string, word: string, shape = 'run'): void => {
    const sw = el('i', `ch-${shape}`);
    sw.style.background = ink;
    const item = el('span');
    item.append(sw, document.createTextNode(word));
    legend.append(item);
  };
  RUN_INK.forEach((ink, i) => key(ink, ['green', 'blue', 'red', 'black'][i]));
  key('#161b26', 'lift', 'lift');
  key('#3f6f55', 'forest', 'patch');
  const title = el('h2');
  const sub = el('p', 'ch-sub');
  const about = el('p', 'ch-about');
  const facts = el('ul', 'ch-facts');
  const act = el('div', 'ch-act');
  const start = el('button', 'ch-start', 'Start here');
  start.type = 'button';
  act.append(start);
  const text = el('div', 'ch-text');
  text.append(title, sub, about, facts);
  // (on a narrow screen the list and the card take turns: this leads back to the list)
  const all = el('button', 'ch-all', '\u2039 All mountains');
  all.type = 'button';
  all.addEventListener('click', () => {
    root.classList.remove('ch-open');
    root.scrollTop = 0;
  });
  const body = el('div', 'ch-body');
  body.append(all, map, legend, text);
  card.append(body, act);
  const main = el('main');
  main.append(list, card);
  root.append(head, main);

  const files = new Map<string, Promise<Preview>>();
  const read = (k: string): Promise<Preview> => {
    let f = files.get(k);
    if (!f) {
      f = fetch(`${o.base}previews/${k}.json`).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json() as Promise<Preview>;
      });
      files.set(k, f);
    }
    return f;
  };

  const buttons = new Map<string, HTMLButtonElement>();
  let picked: Preview | null = null;
  let asked = '';
  const show = async (row: PreviewRow): Promise<void> => {
    asked = row.key;
    for (const [k, b] of buttons) b.setAttribute('aria-pressed', String(k === row.key));
    // what the list already knows, at once; the map when its file is here
    title.textContent = row.title;
    sub.textContent = row.sub;
    // (a mountain with a resort kept opens on that resort)
    start.textContent = o.kept.includes(row.key) || row.key === o.current ? 'Continue here' : 'Start here';
    start.onclick = () => o.onPick(row.key);
    let p: Preview;
    try {
      p = await read(row.key);
    } catch {
      if (asked !== row.key) return;
      picked = null;
      about.textContent = 'The map of this mountain could not be read. It can still be started.';
      facts.replaceChildren();
      return;
    }
    if (asked !== row.key) return;
    picked = p;
    about.textContent = p.about;
    facts.replaceChildren(...p.facts.map((f) => el('li', '', f)));
    map.setAttribute('aria-label', `A map of ${p.title}: the ground, its forest, the village, and the lifts and runs it begins with.`);
    drawPreview(map, p);
  };

  let first: PreviewRow | null = null;
  for (const g of index.groups) {
    list.append(el('h2', '', g.name), el('p', 'ch-note', g.note));
    const ul = el('ul');
    for (const row of g.rows) {
      const b = el('button', 'ch-row');
      b.type = 'button';
      const name = el('span', 'ch-name', row.title);
      const where = el('span', 'ch-where', row.sub);
      const tags = el('span', 'ch-tags');
      if (row.key === o.current) tags.append(el('em', 'ch-here', 'your resort'));
      else if (o.kept.includes(row.key)) tags.append(el('em', 'ch-here', 'resort kept'));
      if (row.note) tags.append(el('em', 'ch-good', row.note));
      if (row.empty) tags.append(el('em', 'ch-bare', 'begins empty'));
      tags.append(el('em', `ch-${row.lie}`, row.lie));
      b.append(name, tags, where);
      b.addEventListener('click', () => {
        root.classList.add('ch-open');
        root.scrollTop = 0;
        void show(row);
      });
      b.addEventListener('dblclick', () => start.click());
      buttons.set(row.key, b);
      const li = el('li');
      li.append(b);
      ul.append(li);
      if (!first || row.key === o.current) first = row;
    }
    list.append(ul);
  }
  // (the first on the list, unless the mountain played last is on it)
  const begin = index.groups.flatMap((g) => g.rows).find((r) => r.key === o.current) ?? index.groups[0]?.rows[0] ?? first;

  document.body.appendChild(root);
  // the canvas has its size only once it is in the page
  if (begin) await show(begin);
  addEventListener('resize', () => {
    if (picked) drawPreview(map, picked);
  });
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape') o.onBack?.();
  });
  // the other maps are fetched in the background, so that a click shows one at once
  for (const g of index.groups) for (const row of g.rows) void read(row.key).catch(() => {});
}
