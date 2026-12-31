import { dateLabel, dateShort as shortDate, dayInfo } from '../sim/management';
import { QualityName } from '../quality';
import { Clock, SPEEDS, SPEED_NAMES } from '../sim/clock';
import { createWindows, homeButton, onEscape } from './windows';

/** The sky as set by hand until the weather runs it: cloud cover, wind, fresh snow on the trees (all 0..1). */
export interface SkyState {
  cloud: number;
  snow: number;
  wind: number;
}

export type Tone = '' | 'good' | 'warn' | 'bad';

/** A panel that opens under the bar. `build` fills it once and may return a function that brings its figures up to date. */
export interface HudPanel {
  title: string;
  build(root: HTMLElement): (() => void) | void;
}

/** A figure in the top bar. Clicking it opens its panel. */
export interface HudChip {
  id: string;
  label: string;
  /** an SVG path drawn on a 24 by 24 grid */
  icon: string;
  /** a chip whose picture changes (the weather) gives its present one here */
  iconNow?(): string;
  value(): string;
  /** a word after the figure where the figure alone says nothing ("3/3 runs"): left out where room is short */
  word?: string;
  tone?(): Tone;
  /** a chip that is only there some of the time (the council, when it sits) */
  hidden?(): boolean;
  panel?: HudPanel;
}

export interface HudHooks {
  clock: Clock;
  chips: HudChip[];
  sky: SkyState;
  /** show the sliders that set the sky by hand */
  skyByHand: boolean;
  quality: QualityName;
  info: string;
  /**
   * The mountain being played: its name (invented, or the real place's), what stands beside it (its
   * number and form, or where in the world it is), a few words about it, and for a real place whose
   * measurements it is made of.
   */
  /** `facts`: how steep the ground is as it lies, and for a real place its climate */
  mountain: { name: string; seed: number; line: string; about: string; facts: string; credit: string | null };
  /** is there a lake to look at */
  hasLake: boolean;
  /** the basic forms a mountain can have, for asking for one of a kind */
  shapes: { id: string; name: string }[];
  /** go to a mountain of this form that has not been seen */
  onShape(id: string): void;
  /** to the list of mountains with a map of each (the first screen) */
  onChoose(): void;
  /** the real places, by part of the world; `here` marks the one being played */
  places: { name: string; maps: { id: string; name: string; tag: string; note: string; here: boolean }[] }[];
  /** go to a real place */
  onPlace(id: string): void;
  /** is sound on */
  sound: boolean;
  /** is the music on */
  music: boolean;
  onMusic(on: boolean): void;
  /** does the village council sit; and call or dismiss it */
  councilOn(): boolean;
  onCouncil(on: boolean): void;
  onShot(name: string): void;
  onQuality(q: QualityName): void;
  /** go to another mountain: the one with this number, or any (null) */
  onMountain(seed: number | null): void;
  onHelp(): void;
  /** open the saved games: copies under a name, and files */
  onSaves(): void;
  onSound(on: boolean): void;
  /** the play counter's switch; null where the game does not count */
  count: { readonly on: boolean; setOn(on: boolean): void } | null;
}

export interface Hud {
  /** bring the bar and any open panel up to date; cheap enough for every frame, does its work a few times a second */
  update(): void;
  setFps(fps: number, detail: string, note?: string): void;
  /** a line of news that stays a few seconds */
  news(text: string, tone?: Tone): void;
  open(chipId: string): void;
  readonly root: HTMLElement;
}

export const hhmm = (h: number) => {
  const m = Math.floor(h * 60 + 1e-6);
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

const SPEED_ICON = [
  '<svg viewBox="0 0 24 24"><path d="M7 5h3.500v14H7zM13.500 5H17v14h-3.500z"/></svg>',
  '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>',
  '<svg viewBox="0 0 24 24"><path d="M4 5l8 7-8 7zM13 5l8 7-8 7z"/></svg>',
  '<svg viewBox="0 0 24 24"><path d="M2 6l6 6-6 6zM9 6l6 6-6 6zM16 6l6 6-6 6z"/></svg>',
  '<svg viewBox="0 0 24 24"><path d="M1 7l5 5-5 5zM7 7l5 5-5 5zM13 7l5 5-5 5zM19 7l4 5-4 5z"/></svg>',
  '<svg viewBox="0 0 24 24"><path d="M3 6l7.500 6L3 18zM11 6l7.500 6-7.500 6zM19.500 6h2v12h-2z"/></svg>',
];

/** The game's frame: date, clock and speed, the headline figures with their panels, news, and a menu. */
export function createHud(h: HudHooks): Hud {
  const root = document.createElement('div');
  root.className = 'hud';
  root.innerHTML = `
    <header class="bar">
      <div class="brand"><span class="mark"></span><b>SNOWGLOW</b></div>
      <div class="when"><b id="hud-clock">08:00</b><span id="hud-date" class="long"></span><span id="hud-date-short" class="short"></span></div>
      <div class="seg speed" role="group" aria-label="Game speed">
        ${SPEEDS.map((_, i) => `<button data-speed="${i}" title="${SPEED_NAMES[i]}" aria-label="${SPEED_NAMES[i]}">${SPEED_ICON[i]}</button>`).join('')}
      </div>
      <div class="chips" id="hud-chips"></div>
      <div class="meta"><span id="hud-fps">-- fps</span><button id="hud-menu" class="dots" aria-label="Menu" aria-expanded="false"><svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg></button></div>
    </header>
    <aside class="panel" id="hud-panel" hidden></aside>
    <div class="news" id="hud-news" aria-live="polite"></div>
    <div class="pop" id="hud-pop" hidden>
      <button class="close" id="hud-pop-close" aria-label="Close the menu">×</button>
      <b>Game</b>
      <div class="grid">
        <button id="hud-saves" title="Keep a copy of this resort under a name, write it to a file, or load one">Save and load</button>
        <button id="hud-help">How to play</button>
        <button id="hud-sound" aria-pressed="false">Sound</button>
        <button id="hud-music" aria-pressed="false" title="Music that follows the hour, the weather and what happens on the mountain">Music</button>
        <button id="hud-council" aria-pressed="false" title="Five seats that speak for the valley: they ask, vote on what you want from the village, and hold you to your word. With it come a rent for the farmers' meadows and land that is closed until the council opens it.">Village council</button>
      </div>
      <b>Views</b>
      <div class="grid">
        <button data-shot="tycoon">Overview</button>
        <button data-shot="village">Village</button>
        <button data-shot="forest">Forest edge</button>
        <button data-shot="summit">Top station</button>
        <button data-shot="lake">Lake</button>
      </div>
      <b>Picture quality</b>
      <div class="seg" role="group" aria-label="Quality">
        <button data-q="low">Low</button>
        <button data-q="medium">Medium</button>
        <button data-q="high">High</button>
      </div>
      <div class="sky" id="hud-sky">
        <b>Sky</b>
        <label>Cloud<input id="hud-cloud" type="range" min="0" max="1" step="0.01" /></label>
        <label>Wind<input id="hud-wind" type="range" min="0" max="1" step="0.01" /></label>
        <label title="Snow on the trees. Wind and sun strip it as the day goes on.">Fresh snow<input id="hud-snow" type="range" min="0" max="1" step="0.01" /></label>
      </div>
      <b>This mountain</b>
      <p class="mount"><strong id="hud-mount"></strong><span id="hud-mount-no"></span></p>
      <p class="about" id="hud-mount-about"></p>
      <p class="about" id="hud-mount-facts"></p>
      <p class="about credit" id="hud-mount-credit" hidden></p>
      <b>Another mountain</b>
      <div class="go">
        <button id="hud-choose" title="The list of mountains, with a small map of each. This resort is kept, and waits under its number.">Choose from the maps</button>
      </div>
      <b>Generated mountains</b>
      <div class="go">
        <button id="hud-other" title="A mountain you have not seen. This resort is kept, and waits under its number.">Another mountain</button>
        <input id="hud-seed" type="number" min="1" max="99999" step="1" inputmode="numeric" aria-label="Mountain number" placeholder="No." />
        <button id="hud-go">Go</button>
      </div>
      <div class="shapes" id="hud-shapes" role="group" aria-label="Another mountain of a chosen shape"></div>
      <b>Real places</b>
      <div class="places" id="hud-places"></div>
      <p class="keys"><kbd>Space</kbd> pause · <kbd>,</kbd> <kbd>.</kbd> slower, faster · <kbd>F</kbd> hide the panels</p>
      <p class="info" id="hud-info"></p>
      <div class="count" id="hud-count" hidden>
        <div class="grid"><button id="hud-count-on" aria-pressed="false"></button></div>
        <p class="about">Tells the maker that the game was played, for how many minutes, and from which country. Not who you are, and nothing about your resort.</p>
      </div>
      <details class="credits" id="hud-credits"><summary>Credits and licences</summary><pre></pre></details>
    </div>`;
  document.body.appendChild(root);
  const windows = createWindows(root);

  const $ = <T extends HTMLElement>(sel: string) => root.querySelector(sel) as T;
  const clockEl = $('#hud-clock');
  const dateEl = $('#hud-date');
  const dateShort = $('#hud-date-short');
  const whenEl = dateEl.parentElement as HTMLElement;
  const fps = $('#hud-fps');
  const chipsEl = $('#hud-chips');
  const panel = $('#hud-panel');
  const newsEl = $('#hud-news');
  const pop = $('#hud-pop');
  const menu = $('#hud-menu');
  const cloud = $<HTMLInputElement>('#hud-cloud');
  const snow = $<HTMLInputElement>('#hud-snow');
  const wind = $<HTMLInputElement>('#hud-wind');
  $('#hud-info').textContent = h.info;
  $('#hud-sky').hidden = !h.skyByHand;
  $('#hud-mount').textContent = h.mountain.name;
  $('#hud-mount-no').textContent = h.mountain.line;
  $('#hud-mount-about').textContent = h.mountain.about;
  $('#hud-mount-facts').textContent = h.mountain.facts;
  $('#hud-mount-credit').hidden = !h.mountain.credit;
  $('#hud-mount-credit').textContent = h.mountain.credit ?? '';
  // whose work the game holds besides its own: the file that goes with every build, read when asked for
  const creditsEl = $<HTMLDetailsElement>('#hud-credits');
  let creditsRead = false;
  creditsEl.addEventListener('toggle', () => {
    if (!creditsEl.open || creditsRead) return;
    const pre = creditsEl.querySelector('pre')!;
    creditsRead = true;
    fetch('./credits.txt')
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => {
        // the file is wrapped to be read as a file; here each paragraph runs to the panel's width
        pre.textContent = t
          .trim()
          .split(/\n\s*\n/)
          .map((p) => p.replace(/\s*\n\s*/g, ' '))
          .join('\n\n');
      })
      .catch(() => {
        creditsRead = false;
        pre.textContent = 'The credits could not be read. They are in the file credits.txt beside the game.';
      });
  });
  // (a real place is given no lake)
  $('[data-shot="lake"]').hidden = !h.hasLake;
  const shapesEl = $('#hud-shapes');
  shapesEl.innerHTML = '<span>Shaped as</span>' + h.shapes.map((s) => `<button data-shape="${s.id}">${s.name}</button>`).join('');
  shapesEl.querySelectorAll<HTMLElement>('[data-shape]').forEach((b) => b.addEventListener('click', () => h.onShape(b.dataset.shape!)));
  // the real places, by part of the world: measured ground, each the size it needs
  const placesEl = $('#hud-places');
  placesEl.innerHTML = h.places
    .map(
      (g) =>
        `<div class="shapes" role="group" aria-label="${g.name}"><span>${g.name}</span>${g.maps
          .map((m) => `<button data-place="${m.id}" title="${m.note}"${m.here ? ' aria-current="true"' : ''}>${m.name}<i>${m.tag}</i></button>`)
          .join('')}</div>`,
    )
    .join('');
  placesEl.querySelectorAll<HTMLElement>('[data-place]').forEach((b) =>
    b.addEventListener('click', () => {
      if (b.getAttribute('aria-current') !== 'true') h.onPlace(b.dataset.place!);
    }),
  );
  const seedIn = $<HTMLInputElement>('#hud-seed');
  const soundBtn = $<HTMLButtonElement>('#hud-sound');
  let soundOn = h.sound;
  const syncSound = () => {
    soundBtn.textContent = soundOn ? 'Sound: on' : 'Sound: off';
    soundBtn.setAttribute('aria-pressed', String(soundOn));
  };
  syncSound();
  soundBtn.addEventListener('click', () => {
    soundOn = !soundOn;
    syncSound();
    h.onSound(soundOn);
  });
  // the play counter: said openly, and switched off here
  const count = h.count;
  if (count) {
    $('#hud-count').hidden = false;
    const countBtn = $<HTMLButtonElement>('#hud-count-on');
    const syncCount = () => {
      countBtn.textContent = count.on ? 'Count my play time: on' : 'Count my play time: off';
      countBtn.setAttribute('aria-pressed', String(count.on));
    };
    syncCount();
    countBtn.addEventListener('click', () => {
      count.setOn(!count.on);
      syncCount();
    });
  }
  const musicBtn = $<HTMLButtonElement>('#hud-music');
  let musicOn = h.music;
  const syncMusic = () => {
    musicBtn.textContent = musicOn ? 'Music: on' : 'Music: off';
    musicBtn.setAttribute('aria-pressed', String(musicOn));
  };
  syncMusic();
  musicBtn.addEventListener('click', () => {
    musicOn = !musicOn;
    syncMusic();
    h.onMusic(musicOn);
  });
  const councilBtn = $<HTMLButtonElement>('#hud-council');
  let councilShown: boolean | null = null;
  const syncCouncil = () => {
    const on = h.councilOn();
    if (on === councilShown) return;
    councilShown = on;
    councilBtn.textContent = on ? 'Village council: on' : 'Village council: off';
    councilBtn.setAttribute('aria-pressed', String(on));
  };
  syncCouncil();
  councilBtn.addEventListener('click', () => {
    h.onCouncil(!h.councilOn());
    syncCouncil();
  });
  const closeMenu = () => {
    pop.hidden = true;
    menu.setAttribute('aria-expanded', 'false');
  };
  $('#hud-pop-close').addEventListener('click', closeMenu);
  $('#hud-help').addEventListener('click', () => {
    closeMenu();
    h.onHelp();
  });
  $('#hud-saves').addEventListener('click', () => {
    closeMenu();
    h.onSaves();
  });
  $('#hud-other').addEventListener('click', () => h.onMountain(null));
  $('#hud-choose').addEventListener('click', () => h.onChoose());
  const goSeed = () => {
    const n = Math.floor(Number(seedIn.value));
    if (n >= 1 && n <= 99999 && n !== h.mountain.seed) h.onMountain(n);
  };
  $('#hud-go').addEventListener('click', goSeed);
  seedIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') goSeed();
    e.stopPropagation();
  });

  // the headline figures
  const chipEls = new Map<string, { root: HTMLButtonElement; value: HTMLElement; path: SVGPathElement; icon: string }>();
  for (const c of h.chips) {
    const b = document.createElement('button');
    b.className = 'chip';
    b.dataset.chip = c.id;
    b.title = c.label;
    b.innerHTML = `<svg viewBox="0 0 24 24"><path d="${c.icon}"/></svg><span></span>${c.word ? `<small>${c.word}</small>` : ''}`;
    b.addEventListener('click', () => open(openId === c.id ? '' : c.id));
    chipsEl.appendChild(b);
    chipEls.set(c.id, { root: b, value: b.querySelector('span')!, path: b.querySelector('path')!, icon: c.icon });
  }

  let openId = '';
  let refreshPanel: (() => void) | void;
  const open = (id: string) => {
    const chip = h.chips.find((c) => c.id === id && c.panel);
    // one window at a time on that side of the screen
    if (chip) closeMenu();
    openId = chip ? id : '';
    panel.hidden = !chip;
    panel.innerHTML = '';
    refreshPanel = undefined;
    for (const [cid, el] of chipEls) el.root.classList.toggle('on', cid === openId);
    if (!chip) {
      windows.tick();
      return;
    }
    const head = document.createElement('header');
    head.innerHTML = `<h2></h2>${homeButton()}<button class="close" aria-label="Close">×</button>`;
    head.querySelector('h2')!.textContent = chip.panel!.title;
    head.querySelector('.close')!.addEventListener('click', () => open(''));
    const body = document.createElement('div');
    body.className = 'body';
    panel.append(head, body);
    refreshPanel = chip.panel!.build(body);
    refreshPanel?.();
    windows.tick();
  };

  let lastSpeed = h.clock.speed || 2;
  const syncSpeed = () => root.querySelectorAll<HTMLElement>('[data-speed]').forEach((b) => b.classList.toggle('on', Number(b.dataset.speed) === h.clock.speed));
  const setSpeed = (i: number) => {
    h.clock.speed = Math.max(0, Math.min(SPEEDS.length - 1, i));
    if (h.clock.speed > 0) lastSpeed = h.clock.speed;
    syncSpeed();
  };
  root.querySelectorAll<HTMLElement>('[data-speed]').forEach((b) => b.addEventListener('click', () => setSpeed(Number(b.dataset.speed))));

  const syncMenu = () => {
    cloud.value = String(h.sky.cloud);
    wind.value = String(h.sky.wind);
    if (document.activeElement !== snow) snow.value = String(h.sky.snow);
    root.querySelectorAll<HTMLElement>('[data-q]').forEach((b) => b.classList.toggle('on', b.dataset.q === h.quality));
  };
  menu.addEventListener('click', () => {
    if (pop.hidden) open('');
    pop.hidden = !pop.hidden;
    menu.setAttribute('aria-expanded', String(!pop.hidden));
    syncMenu();
    windows.tick();
  });
  cloud.addEventListener('input', () => (h.sky.cloud = Number(cloud.value)));
  snow.addEventListener('input', () => (h.sky.snow = Number(snow.value)));
  wind.addEventListener('input', () => (h.sky.wind = Number(wind.value)));
  root.querySelectorAll<HTMLElement>('[data-shot]').forEach((b) => b.addEventListener('click', () => h.onShot(b.dataset.shot!)));
  root.querySelectorAll<HTMLElement>('[data-q]').forEach((b) => b.addEventListener('click', () => h.onQuality(b.dataset.q as QualityName)));

  addEventListener('keydown', (e) => {
    if ((e.target instanceof HTMLInputElement && e.target.type !== 'range') || e.metaKey || e.ctrlKey) return;
    if (e.code === 'Space') {
      setSpeed(h.clock.speed === 0 ? lastSpeed : 0);
      e.preventDefault();
    } else if (e.key === '.') setSpeed(Math.max(1, h.clock.speed + 1));
    else if (e.key === ',') setSpeed(Math.max(1, h.clock.speed - 1));
    else if (e.key === 'f' || e.key === 'F') root.classList.toggle('hidden');
  });
  // Esc: the menu first; the window on the right only when there is nothing left to cancel
  onEscape(1, () => {
    if (pop.hidden) return false;
    closeMenu();
    return true;
  });
  onEscape(3, () => {
    if (!openId) return false;
    open('');
    return true;
  });

  // Where the bar would not hold everything it gives way a step at a time: the frame rate first, then
  // the long date for the short one, then the words after the bare figures, then the game's name.
  // It is measured, not guessed from the screen's width: a long sum of money or a chip that comes
  // and goes (the council, a race) changes what fits.
  const bar = root.querySelector('.bar') as HTMLElement;
  const FIT = ['fit1', 'fit2', 'fit3', 'fit4'];
  let fitFor = '';
  const fitBar = () => {
    let text = '';
    for (const el of chipEls.values()) text += el.root.hidden ? '-' : `${el.value.textContent?.length ?? 0},`;
    const key = `${innerWidth}|${dateEl.textContent?.length ?? 0}|${text}`;
    if (key === fitFor) return;
    fitFor = key;
    bar.classList.remove(...FIT);
    for (const step of FIT) {
      if (bar.scrollWidth <= bar.clientWidth + 1) break;
      bar.classList.add(step);
    }
  };
  let nextAt = 0;
  let shownSpeed = -1;
  const update = () => {
    const now = performance.now();
    if (now < nextAt) return;
    nextAt = now + 250;
    clockEl.textContent = hhmm(h.clock.hour);
    const date = dateLabel(h.clock);
    if (dateEl.textContent !== date) {
      const info = dayInfo(h.clock.day);
      dateEl.textContent = date;
      dateShort.textContent = shortDate(h.clock);
      // a weekend or a holiday week is a different day's business: the date says so
      whenEl.dataset.day = info.kind;
      whenEl.title = info.kind === 'weekday' ? `${info.weekday}: a quiet day` : `${info.weekday}${info.holiday ? `, ${info.holiday}` : ''}: more people think of coming`;
    }
    if (shownSpeed !== h.clock.speed) {
      shownSpeed = h.clock.speed;
      syncSpeed();
    }
    syncCouncil();
    for (const c of h.chips) {
      const el = chipEls.get(c.id)!;
      const v = c.value();
      if (el.value.textContent !== v) el.value.textContent = v;
      const tone = c.tone?.() ?? '';
      if (el.root.dataset.tone !== tone) el.root.dataset.tone = tone;
      const hide = c.hidden?.() ?? false;
      if (el.root.hidden !== hide) el.root.hidden = hide;
      const icon = c.iconNow?.();
      if (icon && icon !== el.icon) {
        el.icon = icon;
        el.path.setAttribute('d', icon);
      }
    }
    fitBar();
    refreshPanel?.();
    windows.tick();
    if (!pop.hidden && document.activeElement !== snow) snow.value = String(h.sky.snow);
  };
  syncSpeed();

  return {
    root,
    update,
    open,
    setFps(v, detail, note = '') {
      fps.textContent = `${Math.round(v)} fps${note}`;
      fps.title = detail;
    },
    news(text, tone = '') {
      const line = document.createElement('div');
      line.className = 'line';
      if (tone) line.dataset.tone = tone;
      line.textContent = text;
      newsEl.prepend(line);
      while (newsEl.children.length > 4) newsEl.lastElementChild!.remove();
      setTimeout(() => line.classList.add('gone'), 9000);
      setTimeout(() => line.remove(), 9600);
    },
  };
}
