import { Session, moodWord } from '../game/session';
import { HIKER_NAMES, SKILL_NAMES } from '../sim/people';
import { SKI, XC } from '../sim/network';
import { Lift, Resort, runsInParts, sectionName } from '../sim/resort';
import { HudPanel, Tone } from './hud';
import { wishSection } from './wishes';

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const num = (v: number) => Math.round(v).toLocaleString('en');
export const mmss = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${String(Math.round(s % 60)).padStart(2, '0')}`);

/**
 * Folded parts of a window (a details element with a data-fold name) open as they were left:
 * which are open is remembered from one visit to the next.
 */
export function folds(root: HTMLElement): void {
  const KEY = 'alpenglow.folds';
  const read = (): Record<string, boolean> => {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? '{}') ?? {};
    } catch {
      return {};
    }
  };
  const open = read();
  root.querySelectorAll<HTMLDetailsElement>('details[data-fold]').forEach((d) => {
    const name = d.dataset.fold!;
    if (name in open) d.open = !!open[name];
    d.addEventListener('toggle', () => {
      const now = read();
      now[name] = d.open;
      try {
        localStorage.setItem(KEY, JSON.stringify(now));
      } catch {
        // (no room, or no storage: it is only a preference)
      }
    });
  });
}

/** Sets an element's HTML only when it changed, so hovering and selection are not disturbed. */
export function setHtml(el: HTMLElement, html: string): void {
  if ((el as HTMLElement & { _html?: string })._html === html) return;
  (el as HTMLElement & { _html?: string })._html = html;
  el.innerHTML = html;
}

export const meter = (label: string, value01: number, text: string, tone: Tone = ''): string =>
  `<div class="meter" data-tone="${tone}"><span>${esc(label)}</span><i><b style="width:${Math.round(Math.min(1, Math.max(0, value01)) * 100)}%"></b></i><em>${esc(text)}</em></div>`;

export const moodTone = (m: number): Tone => (m >= 70 ? 'good' : m >= 50 ? '' : m >= 35 ? 'warn' : 'bad');

/** Who is on the mountain, how they feel, and what they are saying. */
export function visitorsPanel(session: Session, resort: Resort, select: (l: Lift) => void, go?: { place(key: string): void; map(): void; lists?(): void }): HudPanel {
  return {
    title: 'Visitors',
    build(root) {
      // how many and how they feel; where they wait; what they say; where they want to go; and last who they are
      root.innerHTML = `<dl class="figs"></dl><div class="sect" data-s="feel"></div><h3>The longest waits</h3><div class="rows" data-s="lifts"></div><button class="golink" data-s="all-lifts">All lifts: Open and shut › Wind · queues</button><h3>What they are saying today</h3><ul class="say"></ul><h3 data-s="wish-head">Where they are heading</h3><div class="sect wishes" data-s="wishes"></div><button class="wish-map" data-s="wish-map">Show it on the map</button><h3>By ability</h3><div class="sect" data-s="skill"></div>`;
      root.querySelector('[data-s="all-lifts"]')!.addEventListener('click', () => go?.lists?.());
      const figs = root.querySelector('.figs') as HTMLElement;
      const feel = root.querySelector('[data-s="feel"]') as HTMLElement;
      const skill = root.querySelector('[data-s="skill"]') as HTMLElement;
      const say = root.querySelector('.say') as HTMLElement;
      const lifts = root.querySelector('[data-s="lifts"]') as HTMLElement;
      const wishes = root.querySelector('[data-s="wishes"]') as HTMLElement;
      const wishHead = root.querySelector('[data-s="wish-head"]') as HTMLElement;
      wishes.addEventListener('click', (e) => {
        const row = (e.target as HTMLElement).closest('[data-aim]') as HTMLElement | null;
        if (row) go?.place(row.dataset.aim!);
      });
      root.querySelector('[data-s="wish-map"]')!.addEventListener('click', () => go?.map());
      lifts.addEventListener('click', (e) => {
        const row = (e.target as HTMLElement).closest('[data-lift]') as HTMLElement | null;
        const l = row && resort.lifts.find((x) => x.id === Number(row.dataset.lift));
        if (l) select(l);
      });
      return () => {
        const p = session.people;
        const last = p.history[p.history.length - 1];
        setHtml(
          figs,
          `<div><dt>On the mountain</dt><dd>${num(p.guests.length)}</dd></div><div><dt>Today so far</dt><dd>${num(p.today.visitors)}</dd></div><div><dt>Expected a day</dt><dd>${num(p.expected)}</dd></div><div><dt>Yesterday</dt><dd>${last ? num(last.visitors) : '–'}</dd></div>`,
        );
        const mood = p.moodNow();
        setHtml(feel, meter('Mood now', mood / 100, p.guests.length ? moodWord(mood) : '–', moodTone(mood)) + meter('Word of mouth', p.rating / 100, `${Math.round(p.rating)} of 100`, moodTone(p.rating)));
        // skiers by how well they ski, and people on foot or on bikes by how far they go: whichever the day has
        const by = [0, 0, 0, 0];
        const afoot = [0, 0, 0, 0];
        // (and, of the skiers, who rides a board; and who came for the cross-country track)
        let boards = 0;
        let nordic = 0;
        for (const g of p.guests) {
          if (g.kind === XC) nordic++;
          else if (g.kind === SKI) {
            by[g.skill]++;
            if (g.board) boards++;
          } else afoot[g.skill]++;
        }
        const most = Math.max(1, ...by, ...afoot, nordic);
        const walked = !!p.net.foot || !!p.net.bike || afoot.some((v) => v > 0);
        const skied = !!p.net.ski || by.some((v) => v > 0) || !walked;
        setHtml(
          skill,
          (skied ? SKILL_NAMES.map((name, k) => meter(name, by[k] / most, p.demand[k] > 0 || by[k] > 0 ? `${by[k]}` : 'nothing for them')).join('') : '') +
            (boards > 0 ? meter('On snowboards', boards / most, `${boards} of them`) : '') +
            (p.net.xc || nordic > 0 ? meter('Cross-country', nordic / most, `${nordic}`) : '') +
            (walked ? HIKER_NAMES.map((name, k) => meter(name, afoot[k] / most, p.footDemand[k] + p.bikeDemand[k] > 0 || afoot[k] > 0 ? `${afoot[k]}` : 'nothing for them')).join('') : ''),
        );
        const w = p.wishes;
        const head = `Where they are heading · ${w.when}`;
        if (wishHead.textContent !== head) wishHead.textContent = head;
        setHtml(wishes, wishSection(w, (id) => resort.lifts.find((l) => l.id === id)?.name ?? ''));
        const thoughts = p.topThoughts(6);
        setHtml(say, thoughts.length ? thoughts.map((t) => `<li data-tone="${t.bad ? 'warn' : 'good'}"><b>${t.count}</b>${esc(t.text)}</li>`).join('') : '<li class="none">Nothing yet today</li>');
        setHtml(
          lifts,
          resort.lifts
            // (the lifts that stand, then the longest waits: three of them; the rest are in Open and shut)
            .filter((l) => l.status !== 'running' || (p.lifts.get(l.id)?.queued ?? 0) > 0 || l.sections.some((x) => x.status !== 'running'))
            .sort((a, b) => Number(b.status !== 'running') - Number(a.status !== 'running') || (p.lifts.get(b.id)?.waitNow ?? 0) - (p.lifts.get(a.id)?.waitNow ?? 0))
            .slice(0, 3)
            .map((l) => {
              const lr = p.lifts.get(l.id);
              const q = lr ? lr.queued : 0;
              const out = runsInParts(l) && l.status === 'running' ? l.sections.map((s, k) => (s.status === 'running' ? '' : `${sectionName(k, l.sections.length)} ${s.status === 'wind' ? 'stopped by wind' : 'shut'}`)).filter(Boolean) : [];
              const state = l.status === 'running' ? [...out, q ? `${q} waiting · ${mmss(lr!.waitNow)}` : out.length ? '' : 'no queue'].filter(Boolean).join(' · ') : l.status === 'wind' ? 'stopped by wind' : 'switched off';
              return `<button data-lift="${l.id}" data-tone="${l.status !== 'running' ? 'bad' : out.length || (lr && lr.waitNow > 300) ? 'warn' : ''}"><b>${esc(l.name)}</b><span>${state}</span><em>${lr ? num(lr.ridesToday) : 0} rides</em></button>`;
            })
            .join('') || `<p class="none">${resort.lifts.length ? 'Nobody is waiting at any lift' : 'No lifts yet'}</p>`,
        );
      };
    },
  };
}
