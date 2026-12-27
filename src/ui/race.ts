import { Session } from '../game/session';
import { BoardRow, PHASE_WORD, Race, raceTime } from '../sim/race';
import { HudPanel, hhmm } from './hud';
import { setHtml } from './panels';

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The race in a few words, for the figure in the top bar. */
export function raceWord(race: Race, hour: number): string {
  const ph = race.phase(hour);
  if (ph === 'run1') return `Run 1 · ${race.entries.length - race.waiting(hour)}/${race.entries.length}`;
  if (ph === 'run2') return hour < race.end2 ? `Run 2 · ${race.second.length - race.waiting(hour)}/${race.second.length}` : 'Decided';
  if (ph === 'before' || ph === 'inspection') return 'Race at 10';
  if (ph === 'break') return 'Run 2 at 13';
  return ph === 'ceremony' ? 'Podium' : 'Race over';
}

/**
 * Race day: what is happening now, who is on the course with the clock running, and the board
 * as it stands: after the first run by that run's time, in the second by both together.
 */
export function racePanel(session: Session, hooks: { show(race: Race): void }): HudPanel {
  return {
    title: 'Race day',
    build(root) {
      root.innerHTML = `
        <p class="note first" data-s="head"></p>
        <div class="race-now" data-s="now"></div>
        <h3 data-s="boardHead">The board</h3>
        <div class="race-board" data-s="board"></div>
        <p class="note" data-s="foot"></p>
        <div class="pair"><button class="tog" data-a="show">Show the finish</button></div>`;
      const $ = (name: string) => root.querySelector(`[data-s="${name}"]`) as HTMLElement;
      root.addEventListener('click', (e) => {
        if ((e.target as HTMLElement).closest('[data-a="show"]') && session.manage.race) hooks.show(session.manage.race);
      });
      const row = (r: BoardRow, second: boolean): string => {
        const e = r.entry;
        const time = r.time === null ? '' : raceTime(r.time);
        const right = r.note === 'out' ? 'out' : r.note === 'on course' ? 'on course' : r.note === 'to come' ? (second ? `${time} · to come` : '') : r.note === 'did not qualify' ? time : r.rank === 1 ? time : `+${r.gap.toFixed(2)}`;
        return `<div class="r${e.racer.local ? ' own' : ''}${r.note ? ' dim' : ''}" data-note="${r.note}"><i>${r.rank || ''}</i><u>${e.racer.bib}</u><b>${esc(e.racer.name)}</b><span>${e.racer.local ? 'ski club' : e.racer.team}</span><em>${right}</em></div>`;
      };
      return () => {
        const race = session.manage.race;
        const pair = root.querySelector('.pair') as HTMLElement;
        if (!race) {
          $('head').textContent = 'No race today. A race is offered where a run has a race course laid out on it (the run’s card), a weekend or so ahead; the offer comes as news and waits under Money, Contracts.';
          for (const k of ['now', 'board', 'foot']) setHtml($(k), '');
          $('boardHead').hidden = true;
          pair.hidden = true;
          return;
        }
        pair.hidden = false;
        $('boardHead').hidden = false;
        const hour = session.clock.hour;
        const ph = race.phase(hour);
        const next = ph === 'before' || ph === 'inspection' ? 'the first run starts at 10:00' : ph === 'run1' ? `the second run is at 13:00` : ph === 'break' ? 'the second run starts at 13:00' : ph === 'run2' && hour < race.end2 ? 'the leader of the first run goes last' : ph === 'over' ? 'the run opens to everybody again tomorrow' : ph === 'ceremony' ? `${race.podium.map((e) => e.racer.name).join(', ')} on the podium at the foot of the run` : `the race is decided, and the prize-giving is at ${hhmm(race.prizes)}`;
        $('head').textContent = `${race.title}, on ${race.runName}. ${PHASE_WORD[ph][0].toUpperCase()}${PHASE_WORD[ph].slice(1)}: ${next}.`;
        // who is on the course
        const live = race.onCourse(hour).filter((x) => x.state !== 'out');
        const second = hour >= 13;
        setHtml(
          $('now'),
          live
            .map((x) => {
              const e = x.entry;
              // in the second run the clock that matters is both runs together
              const base = x.run === 1 ? (e.time[0] ?? 0) : 0;
              return `<div class="on${e.racer.local ? ' own' : ''}"><u>${e.racer.bib}</u><b>${esc(e.racer.name)}</b><span>${e.racer.local ? 'of the valley’s own ski club' : e.racer.team}</span><em>${raceTime(base + x.clock)}</em></div>`;
            })
            .join('') || (ph === 'run1' || (ph === 'run2' && hour < race.end2) ? '<p class="none">The course is clear: the next racer is in the start hut.</p>' : ''),
        );
        const rows = race.board(hour);
        $('boardHead').textContent = second ? 'The board: both runs together' : rows.some((r) => r.rank) ? 'The board: first run' : 'The start list';
        setHtml($('board'), rows.map((r) => row(r, second)).join(''));
        const there = Math.round(race.watched * race.crowd(hour));
        $('foot').textContent = `${there ? `About ${there.toLocaleString('en')} people along the course and round the finish. ` : ''}${race.runName} is shut to the public for the day; the rest of the mountain is open as usual.`;
      };
    },
  };
}
