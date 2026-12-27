/**
 * Where the windows sit, and how they are moved and shut.
 *
 * The card on the left and the window on the right hang under the top bar and never reach past the
 * foot of the screen: what does not fit scrolls inside them, with a fade where there is more. Either
 * can be dragged by its title to wherever it is out of the way, and put back with the small arrow
 * that then shows beside its × (or a double click on the title). News lines keep to the gap between
 * the two; the legend of a map view steps aside for the card; the map menu opens beside its button
 * but inside the screen. Esc shuts or cancels one thing at a time, the topmost first.
 */

const KEY = 'alpenglow.windows';
const HOME_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15V6h9M6 6l12 12"/></svg>';

/** The button that puts a moved window back; it shows only while the window is out of its place. */
export const homeButton = (): string => `<button class="home" aria-label="Put this window back in its place" title="Put this window back in its place">${HOME_ICON}</button>`;

// ── Esc: one thing at a time ──
const escapers: { rank: number; fn: () => boolean }[] = [];
let escapeBound = false;
/**
 * Say what Esc should do. Lower ranks are asked first; the first that returns true has used the
 * key. 1: a menu that is open. 2: something being built, a tool in hand, a thing picked. 3: a window.
 */
export function onEscape(rank: number, fn: () => boolean): void {
  escapers.push({ rank, fn });
  escapers.sort((a, b) => a.rank - b.rank);
  if (escapeBound) return;
  escapeBound = true;
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    // in a box one types into, Esc only lets go of the box
    if (e.target instanceof HTMLInputElement && e.target.type !== 'range') {
      e.target.blur();
      return;
    }
    for (const x of escapers) {
      if (x.fn()) {
        e.preventDefault();
        return;
      }
    }
  });
}

/** Put the map menu beside its button, as low as the button's foot, but wholly on the screen. */
export function placeMenu(menu: HTMLElement, button: HTMLElement, root: HTMLElement): void {
  if (!menu.offsetHeight) return;
  const top = parseFloat(getComputedStyle(root).getPropertyValue('--top')) || 76;
  const b = button.getBoundingClientRect();
  const y = Math.max(top, Math.min(innerHeight - menu.offsetHeight - 12, b.bottom - menu.offsetHeight + 6));
  menu.style.setProperty('--menu-top', `${Math.round(y)}px`);
}

export interface Windows {
  /** bring places, gaps and scroll fades up to date; a few times a second is enough */
  tick(): void;
}

export function createWindows(root: HTMLElement): Windows {
  /** a small screen: windows keep their places, nothing is dragged */
  const small = matchMedia('(max-width: 720px), (max-height: 520px)');
  /** a phone held upright: windows rise from the foot of the screen, the card hangs under the bar at full width */
  const upright = matchMedia('(max-width: 720px)');
  let places: Record<string, [number, number]> = {};
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    for (const id of ['card', 'panel']) {
      const p = kept?.[id];
      if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) places[id] = [p[0], p[1]];
    }
  } catch {
    places = {};
  }
  const keep = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(places));
    } catch {
      /* not kept, then */
    }
  };
  const $ = (sel: string) => root.querySelector(sel) as HTMLElement | null;
  const idOf = (win: HTMLElement) => (win.classList.contains('card') ? 'card' : 'panel');
  let top = 76;

  /** Put a window where it was dragged to, kept on the screen and under the bar; or back in its place. */
  const apply = (win: HTMLElement | null): void => {
    if (!win) return;
    const p = places[idOf(win)];
    if (!p || small.matches) {
      if (win.classList.contains('moved')) {
        win.classList.remove('moved');
        win.style.left = win.style.top = win.style.right = win.style.bottom = '';
        win.style.removeProperty('--wtop');
      }
      return;
    }
    const w = win.offsetWidth;
    if (!w) return;
    const x = Math.round(Math.max(8, Math.min(innerWidth - w - 8, p[0])));
    // never so low that there is no room left to read it in
    const y = Math.round(Math.max(top, Math.min(innerHeight - 380, p[1])));
    win.classList.add('moved');
    win.style.left = `${x}px`;
    win.style.top = `${y}px`;
    win.style.right = 'auto';
    win.style.bottom = 'auto';
    win.style.setProperty('--wtop', `${y}px`);
  };

  // ── dragging by the title ──
  let drag: { win: HTMLElement; head: HTMLElement; id: string; dx: number; dy: number; x0: number; y0: number; moved: boolean } | null = null;
  root.addEventListener('pointerdown', (e) => {
    const t = e.target as HTMLElement;
    // the window that is touched comes to the front of the other
    const touched = t.closest?.('.card, .panel') as HTMLElement | null;
    if (touched) for (const w of root.querySelectorAll<HTMLElement>('.card, .panel')) w.style.zIndex = w === touched ? '2' : '';
    if (small.matches || e.button !== 0) return;
    const head = t.closest?.('.card > header, .panel > header') as HTMLElement | null;
    if (!head || t.closest('button, input, a')) return;
    const win = head.parentElement as HTMLElement;
    const r = win.getBoundingClientRect();
    drag = { win, head, id: idOf(win), dx: e.clientX - r.left, dy: e.clientY - r.top, x0: e.clientX, y0: e.clientY, moved: false };
    head.setPointerCapture(e.pointerId);
  });
  root.addEventListener('pointermove', (e) => {
    if (!drag) return;
    // a click that wobbles is not a drag
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 5) return;
    drag.moved = true;
    drag.win.classList.add('dragging');
    places[drag.id] = [e.clientX - drag.dx, e.clientY - drag.dy];
    apply(drag.win);
  });
  const drop = (e: PointerEvent) => {
    if (!drag) return;
    if (drag.head.hasPointerCapture(e.pointerId)) drag.head.releasePointerCapture(e.pointerId);
    drag.win.classList.remove('dragging');
    if (drag.moved) keep();
    drag = null;
  };
  root.addEventListener('pointerup', drop);
  root.addEventListener('pointercancel', drop);
  const home = (win: HTMLElement) => {
    delete places[idOf(win)];
    apply(win);
    keep();
    tick();
  };
  root.addEventListener('dblclick', (e) => {
    const t = e.target as HTMLElement;
    const head = t.closest?.('.card > header, .panel > header') as HTMLElement | null;
    if (head && !t.closest('button, input, a')) home(head.parentElement as HTMLElement);
  });
  root.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest?.('.home') as HTMLElement | null;
    const win = b?.closest('.card, .panel') as HTMLElement | null;
    if (win) home(win);
  });

  // a menu to pick one thing from shuts when the click lands anywhere else
  addEventListener(
    'pointerdown',
    (e) => {
      const menu = $('.mapmenu.show');
      const t = e.target as HTMLElement;
      if (menu && !t.closest?.('.mapmenu, [data-map]')) menu.classList.remove('show');
    },
    true,
  );

  // ── where there is more to scroll to, the edge fades ──
  const fade = (el: Element | null): void => {
    if (!(el instanceof HTMLElement) || !el.clientHeight) return;
    // a row that slides sideways (the tools and the figures on a narrow screen) fades at its ends instead
    const sideways = el.classList.contains('tools') || el.classList.contains('chips');
    // (upright beside a wide screen the tools do not slide: their tips reach out of them and must not be cut)
    const slides = !sideways || getComputedStyle(el).overflowX === 'auto';
    const more = slides && (sideways ? el.scrollWidth - el.scrollLeft - el.clientWidth > 6 : el.scrollHeight - el.scrollTop - el.clientHeight > 6);
    const less = slides && (sideways ? el.scrollLeft > 6 : el.scrollTop > 6);
    const [a, b] = sideways ? ['more-x', 'less-x'] : ['more', 'less'];
    if (el.classList.contains(a) !== more) el.classList.toggle(a, more);
    if (el.classList.contains(b) !== less) el.classList.toggle(b, less);
  };
  root.addEventListener('scroll', (e) => fade(e.target as Element), true);

  const shown = (el: HTMLElement | null): el is HTMLElement => !!el && el.offsetWidth > 0 && el.offsetHeight > 0;

  const tick = (): void => {
    const bar = $('.bar');
    if (bar) {
      const t = Math.round(bar.getBoundingClientRect().bottom) + 8;
      if (t !== top) {
        top = t;
        root.style.setProperty('--top', `${t}px`);
      }
    }
    const card = $('.card');
    const panel = $('#hud-panel');
    const pop = $('#hud-pop');
    apply(card);
    apply(panel);

    // news keeps to the gap between what hangs on the left and what hangs on the right
    let l = 12;
    let r = 12;
    let low = false;
    let newsTop = '';
    const tools = $('.tools');
    if (!upright.matches) {
      // (on a low screen the tools lie along the foot, not down the side)
      if (shown(tools) && !small.matches) l = Math.max(l, tools.getBoundingClientRect().right + 10);
      const free = l;
      if (shown(card) && !card.classList.contains('moved')) l = Math.max(l, card.getBoundingClientRect().right + 12);
      for (const w of [panel, pop]) if (shown(w) && !w.classList.contains('moved')) r = Math.max(r, innerWidth - w.getBoundingClientRect().left + 12);
      // too narrow a gap to read in: the lines go to the foot of the screen instead
      if (innerWidth - l - r < 210) {
        low = true;
        l = free;
        r = 12;
      }
    } else if (shown(card)) {
      // the card hangs under the bar at full width, so the lines go under the card
      const c = card.getBoundingClientRect();
      if (c.bottom < innerHeight * 0.6) newsTop = `${Math.round(c.bottom + 6)}px`;
      else if (c.right + 220 < innerWidth) l = c.right + 8;
      else low = true;
    }
    const news = $('.news');
    if (news && news.classList.contains('low') !== low) news.classList.toggle('low', low);
    root.style.setProperty('--news-l', `${Math.round(l)}px`);
    root.style.setProperty('--news-r', `${Math.round(r)}px`);
    if (newsTop) root.style.setProperty('--news-top', newsTop);
    else root.style.removeProperty('--news-top');

    // the legend sits at the foot of the left side; if the card reaches down to it, it stands beside the card
    const legend = $('.legend');
    if (legend) {
      let x = '';
      if (!small.matches && shown(legend) && shown(card)) {
        const c = card.getBoundingClientRect();
        const g = legend.getBoundingClientRect();
        const home0 = 76;
        // (once beside the card it stays there until the card is well clear: a line more or less in either must not send it back and forth)
        const aside = root.style.getPropertyValue('--legend-l') !== '';
        const overlaps = c.bottom > g.top - (aside ? 56 : 8) && c.top < g.bottom && c.left < home0 + g.width + 8 && c.right > home0 - 8;
        if (overlaps && c.right + 12 + g.width <= innerWidth - 8) x = `${Math.round(c.right + 12)}px`;
      }
      if (x) root.style.setProperty('--legend-l', x);
      else root.style.removeProperty('--legend-l');
    }
    const menu = $('.mapmenu.show');
    const mapButton = $('.tools [data-map]');
    if (menu && mapButton) placeMenu(menu, mapButton, root);

    // a small screen: the card ends above the legend of a map view
    const foot = small.matches && shown(legend) ? legend.offsetHeight + 8 : 0;
    if (foot) root.style.setProperty('--card-foot', `${foot}px`);
    else root.style.removeProperty('--card-foot');

    for (const el of root.querySelectorAll('.panel > .body, .card > .scroll, .card > .msgs, .tools, .bar .chips')) fade(el);
  };

  addEventListener('resize', tick);
  return { tick };
}
