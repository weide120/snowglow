// What is checked in every state of the interface (see frame.html for how to run it):
//   offscreen  a window, or a control that is not merely scrolled away, reaches past the screen
//   overlaps   two of the bar, tools, card, window, menu, news, legend, map menu lie over each other
//   covered    a control has something else over its middle
//   clipped    a button's words do not fit it, or a window is wider inside than out
//   small      a control is under 24 px either way
// "scrolls" is not a fault: it only says which windows are longer than they can show.
(() => {
  const HOSTS = '.bar, .tools, .card, .panel, .pop, .news, .legend, .mapmenu, .toast, .modal';
  const vis = (el) => {
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const shown = (el) => {
    for (let e = el; e && e !== document.body; e = e.parentElement) if (e.hidden || !vis(e)) return false;
    return true;
  };
  const R = (el) => {
    const r = el.getBoundingClientRect();
    return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)];
  };
  const audit = (label) => {
    const vw = innerWidth;
    const vh = innerHeight;
    const boxes = {};
    for (const sel of ['.bar', '.tools', '.card', '.panel', '.pop', '.news', '.legend', '.mapmenu', '.modal > div']) {
      const el = document.querySelector(sel);
      if (el && shown(el)) boxes[sel] = R(el);
    }
    const out = { label, boxes, overlaps: [], offscreen: [], covered: [], clipped: [], small: [], scrolls: [] };
    const names = Object.keys(boxes);
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const a = boxes[names[i]];
        const b = boxes[names[j]];
        const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
        const h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
        // (a menu is meant to lie over what is under it, and shuts at the next click)
        if (w > 0 && h > 0 && names[i] !== '.mapmenu' && names[j] !== '.mapmenu') out.overlaps.push(`${names[i]} over ${names[j]} by ${w}x${h}`);
      }
    }
    for (const [n, b] of Object.entries(boxes)) if (b[0] < 0 || b[1] < 0 || b[2] > vw || b[3] > vh) out.offscreen.push(`${n} [${b}] of ${vw}x${vh}`);
    for (const el of document.querySelectorAll('button, input, summary')) {
      if (!shown(el)) continue;
      const r = el.getBoundingClientRect();
      const name = (el.getAttribute('aria-label') || el.title || el.textContent || el.id || el.className).trim().replace(/\s+/g, ' ').slice(0, 26);
      // scrolled out of its window: reachable, so not a fault
      let hidden = false;
      let cut = '';
      // what of the control its windows let through
      const see = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
      for (let sc = el.parentElement; sc && sc !== document.body; sc = sc.parentElement) {
        const s = getComputedStyle(sc);
        if (!/(auto|scroll|hidden|clip)/.test(s.overflowY + s.overflowX)) continue;
        const b = sc.getBoundingClientRect();
        see.left = Math.max(see.left, b.left);
        see.top = Math.max(see.top, b.top);
        see.right = Math.min(see.right, b.right);
        see.bottom = Math.min(see.bottom, b.bottom);
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const outX = cx < b.left || cx > b.right;
        const outY = cy < b.top || cy > b.bottom;
        if (!outX && !outY) continue;
        // out of sight in a direction that scrolls is fine; in one that only cuts, the control is lost
        const scrolls = (outX && /(auto|scroll)/.test(s.overflowX)) || (outY && /(auto|scroll)/.test(s.overflowY));
        if (scrolls) hidden = true;
        else cut = sc.className ? '.' + String(sc.className).split(' ').join('.') : sc.tagName.toLowerCase();
      }
      if (cut && !hidden) out.clipped.push(`control "${name}" is cut off by ${cut}`);
      if (hidden || cut) continue;
      if (see.left < -1 || see.top < -1 || see.right > vw + 1 || see.bottom > vh + 1) {
        out.offscreen.push(`control "${name}" [${R(el)}] of ${vw}x${vh}`);
        continue;
      }
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (top && top !== el && !el.contains(top) && !top.contains(el)) {
        const host = top.closest(HOSTS);
        const own = el.closest(HOSTS);
        // (something that belongs to no part of the game is the browser's own, or a tool's)
        // (under its own window's title or docked buttons a control is only scrolled away)
        const docked = host === own && top.closest('header, footer');
        if (host && !host.classList.contains('mapmenu') && !docked) out.covered.push(`"${name}" by ${host === own ? 'its own ' + top.tagName.toLowerCase() + (top.className ? '.' + String(top.className).split(' ')[0] : '') : host.className.split(' ')[0]}`);
      }
      if (el.tagName === 'BUTTON' && !el.closest('.tools') && el.scrollWidth > el.clientWidth + 2) out.clipped.push(`"${name}" needs ${el.scrollWidth}, has ${el.clientWidth}`);
      if ((r.width < 24 || r.height < 24) && el.type !== 'range') out.small.push(`"${name}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    for (const sel of ['.card', '.panel', '.panel > .body', '.card > .scroll', '.card > .msgs', '.pop', '.legend', '.mapmenu', '.bar', '.chips']) {
      const el = document.querySelector(sel);
      if (!el || !shown(el)) continue;
      const sideways = getComputedStyle(el).overflowX;
      if (el.scrollWidth > el.clientWidth + 2 && sideways !== 'auto' && sideways !== 'scroll') out.clipped.push(`${sel} is ${el.scrollWidth} wide inside, ${el.clientWidth} outside`);
      if (el.scrollHeight > el.clientHeight + 2) out.scrolls.push(`${sel} ${el.scrollHeight} in ${el.clientHeight}`);
    }
    return out;
  };

  /**
   * Press every button and switch in every window and card once, and say what threw. Left out: what
   * leaves the mountain or the page (another mountain, start over, picture quality), and Remove.
   */
  window.pressAll = async () => {
    const g = window.game;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const errors = [];
    const onError = (e) => errors.push(String(e.message || e.reason || e));
    addEventListener('error', onError);
    addEventListener('unhandledrejection', onError);
    const skip = /another mountain|start over|^go$|low|medium|high|remove|shaped|close|put this window back/i;
    let pressed = 0;
    const lines = [];
    const sweep = async (label, scope, reopen) => {
      await reopen();
      await wait(350);
      const n = document.querySelectorAll(scope).length;
      let here = 0;
      for (let i = 0; i < n; i++) {
        // the window may have been drawn again by the last press: look the button up afresh
        const b = document.querySelectorAll(scope)[i];
        if (!b || b.disabled || !b.offsetWidth) continue;
        const name = (b.getAttribute('aria-label') || b.title || b.textContent || '').trim().replace(/\s+/g, ' ');
        if (skip.test(name) || b.closest('.shapes, [data-q]') || b.dataset.q) continue;
        const before = errors.length;
        b.click();
        here++;
        await wait(140);
        if (errors.length > before) lines.push(`${label}: "${name.slice(0, 30)}" threw: ${errors.slice(before).join(' / ')}`);
        // a press may have started something (placing a station, moving a house) or shut the window
        dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        await reopen();
        await wait(60);
      }
      pressed += here;
      lines.push(`${label}: ${here} pressed`);
    };
    for (const id of ['money', 'mood', 'weather', 'goals', 'ops']) await sweep('window ' + id, '#hud-panel .body button, #hud-panel .body summary', async () => g.hud.open(id));
    g.hud.open('');
    const pick = (kind, list) => async () => {
      if (list[0]) g.builder.select(kind, list[0].id);
    };
    if (g.resort.runs[0]) await sweep('run card', '.card .scroll button, .card > footer button', pick('run', g.resort.runs));
    if (g.resort.lifts[0]) await sweep('lift card', '.card .scroll button, .card > footer button', pick('lift', g.resort.lifts));
    if (g.resort.buildings[0]) await sweep('building card', '.card .scroll button, .card > footer button', pick('building', g.resort.buildings));
    for (const t of ['run', 'lift', 'building', 'raise', 'grade']) {
      await sweep('tool ' + t, '.card .scroll button', async () => document.querySelector(`.tools [data-tool="${t}"]`).click());
    }
    document.querySelector('.tools [data-tool="inspect"]').click();
    removeEventListener('error', onError);
    removeEventListener('unhandledrejection', onError);
    lines.unshift(`${pressed} buttons pressed, ${errors.length} errors`);
    return lines;
  };

  /** Walk through every window, tool, map view and card; return one line per distinct finding. */
  window.layoutCheck = async (only = '') => {
    const g = window.game;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const res = [];
    const A = async (label) => {
      if (only && !label.includes(only)) return;
      await wait(420);
      res.push(audit(label));
    };
    const click = (sel) => document.querySelector(sel)?.click();
    const tool = (id) => click(`.tools [data-tool="${id}"]`);
    g.hud.open('');
    tool('inspect');
    g.builder.select?.('', 0);
    await A('idle');
    for (const id of ['money', 'visitors', 'mood', 'weather', 'goals', 'ops']) {
      g.hud.open(id);
      await A('window ' + id);
    }
    g.hud.open('money');
    await wait(300);
    click('[data-seg="view"] [data-v="stats"]');
    await A('window money, statistics');
    g.hud.open('');
    click('#hud-menu');
    await A('menu');
    click('#hud-pop-close');
    for (const b of document.querySelectorAll('.tools [data-tool]')) {
      b.click();
      await A('tool ' + b.dataset.tool);
    }
    // the longest card there is: a lift being planned, with a window open beside it and news coming in
    tool('lift');
    g.hud.open('ops');
    for (let i = 0; i < 4; i++) g.hud.news('Yesterday: 532 visitors, who left content. Profit € 8,092. And a second sentence, to make the line a long one.');
    await A('tool lift + window ops + news');
    g.hud.open('');
    tool('inspect');
    click('.tools [data-map]');
    await A('map menu');
    for (const b of [...document.querySelectorAll('.mapmenu [data-mode]')]) {
      if (!b.dataset.mode) continue;
      b.click();
      await A('map ' + b.dataset.mode);
    }
    if (g.resort.runs[0]) {
      g.builder.select('run', g.resort.runs[0].id);
      await A('run card + map');
    }
    click('.legend .close');
    if (g.resort.runs[0]) {
      g.builder.select('run', g.resort.runs[0].id);
      await A('run card');
    }
    if (g.resort.lifts[0]) {
      g.builder.select('lift', g.resort.lifts[0].id);
      await A('lift card');
      g.hud.open('money');
      await A('lift card + window money');
      g.hud.open('');
    }
    if (g.resort.buildings[0]) {
      g.builder.select('building', g.resort.buildings[0].id);
      await A('building card');
    }
    tool('inspect');
    const by = new Map();
    for (const o of res) {
      for (const k of ['offscreen', 'overlaps', 'covered', 'clipped', 'small', 'scrolls']) {
        for (const s of o[k]) {
          const key = `${k}: ${s}`;
          if (!by.has(key)) by.set(key, []);
          by.get(key).push(o.label);
        }
      }
    }
    const lines = [`${innerWidth}x${innerHeight}: ${res.length} states (${res.map((o) => o.label).join(', ')})`];
    for (const [k, v] of by) lines.push(`${k}   <- ${v.length === res.length ? 'every state' : v.slice(0, 5).join(' | ') + (v.length > 5 ? ` and ${v.length - 5} more` : '')}`);
    return lines;
  };
})();
