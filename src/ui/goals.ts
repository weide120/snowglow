import { Session, moodWord } from '../game/session';
import { mountainName } from '../gen/names';
import { GoalView, GOALS } from '../sim/goals';
import { HudPanel } from './hud';
import { setHtml } from './panels';

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const num = (v: number) => Math.round(v).toLocaleString('en');
const short = (v: number) => (Math.abs(v) >= 1000 ? `€ ${Math.round(v / 1000)} k` : `€ ${num(v)}`);

export const GOAL_ICON = 'M6 21V4M6 4.500h11.500l-2.700 3.700 2.700 3.800H6';

const open = (g: GoalView): string =>
  `<div class="goal"><header><b>${esc(g.title)}</b>${g.reward ? `<em>${short(g.reward)}</em>` : ''}</header><p>${esc(g.why)}</p><i><u style="width:${Math.round(g.progress * 100)}%"></u></i><span>${esc(g.text)}</span></div>`;

/** What to aim for next, what has been reached, and how each season went. */
export function goalsPanel(session: Session, seed: number): HudPanel {
  return {
    title: 'Goals',
    build(root) {
      root.innerHTML = `<div class="standing"></div><h3>Next</h3><div class="goals" data-s="next"></div><h3 data-h="done">Reached</h3><ul class="reached"></ul><h3 data-h="seasons">Years</h3><table class="seasons"></table>`;
      const standing = root.querySelector('.standing') as HTMLElement;
      const next = root.querySelector('[data-s="next"]') as HTMLElement;
      const reached = root.querySelector('.reached') as HTMLElement;
      const seasons = root.querySelector('.seasons') as HTMLElement;
      const hDone = root.querySelector('[data-h="done"]') as HTMLElement;
      const hSeasons = root.querySelector('[data-h="seasons"]') as HTMLElement;
      return () => {
        const g = session.goals;
        const all = g.view();
        const done = all.filter((x) => x.done);
        setHtml(standing, `<b>${esc(g.standing)}</b><span>${esc(mountainName(seed))} · ${done.length} of ${GOALS.length} goals reached</span>`);
        const todo = all.filter((x) => !x.done).slice(0, 4);
        setHtml(next, todo.length ? todo.map(open).join('') : '<p class="note">Every goal is reached. The mountain is yours to play with.</p>');
        hDone.hidden = reached.hidden = !done.length;
        setHtml(
          reached,
          done
            .sort((a, b) => b.day - a.day)
            .map((x) => `<li><b>${esc(x.title)}</b><span>${x.day ? `day ${x.day}` : 'already there'}${x.reward && x.day ? ` · ${short(x.reward)}` : ''}</span></li>`)
            .join(''),
        );
        // the accounts by the year, the one that is running first; under each, who came: on skis, and on foot or with a bike
        const rows = [...(g.running.days ? [{ ...g.running, now: true }] : []), ...g.seasons.slice(-5).reverse().map((s) => ({ ...s, now: false }))];
        hSeasons.hidden = seasons.hidden = !rows.length;
        setHtml(
          seasons,
          rows.length
            ? `<tr><th></th><th>Visitors</th><th>Result</th><th>Mood</th></tr>` +
                rows
                  .map((s) => {
                    const onSkis = Math.round(s.skiers ?? 0);
                    const paid = (v: number | undefined) => (v ? `tickets ${short(v)}` : '');
                    return (
                      `<tr><td>Year ${s.year}${s.now ? ' so far' : ''}</td><td>${num(s.visitors)}</td><td data-tone="${s.profit < 0 ? 'bad' : 'good'}">${s.profit < 0 ? '−' : ''}${short(Math.abs(s.profit))}</td><td>${s.visitors ? moodWord(s.mood) : '–'}</td></tr>` +
                      `<tr class="sub"><td>on skis</td><td>${num(onSkis)}</td><td colspan="2">${paid(s.skiTickets)}</td></tr>` +
                      `<tr class="sub"><td>on foot, with a bike</td><td>${num(Math.max(0, s.visitors - onSkis))}</td><td colspan="2">${paid(s.footTickets)}</td></tr>`
                    );
                  })
                  .join('')
            : '',
        );
      };
    },
  };
}
