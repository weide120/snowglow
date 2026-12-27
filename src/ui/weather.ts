import { dayInfo } from '../sim/management';
import { Session } from '../game/session';
import { CLASS_HEX } from '../render/overlays';
import { Lift, Resort, Run, runsInParts, sectionName } from '../sim/resort';
import { SNOW_GOOD, SNOW_MIN } from '../sim/people';
import { realDate } from '../sim/clock';
import { Outlook, SPELL_NAMES, WINTER_WORDS, Weather } from '../sim/weather';
import { HudPanel, Tone } from './hud';
import { setHtml } from './panels';
import { goneSince, ropedWord, snowNow } from '../sim/runwords';
import { folds } from './panels';

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Temperature with a true minus sign: −7°. */
export const deg = (t: number): string => `${Math.round(t) < 0 ? '−' : ''}${Math.abs(Math.round(t))}°`;

type Icon = Outlook['icon'] | 'moon' | 'night';

/** Line drawings on a 24 by 24 grid. */
export const WEATHER_ICON: Record<Icon, string> = {
  sun: 'M12 16.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9zM12 2.500v2.200M12 19.300v2.200M2.500 12h2.200M19.300 12h2.200M5.300 5.300l1.550 1.550M17.150 17.150l1.550 1.550M5.300 18.700l1.550-1.550M17.150 6.850l1.550-1.550',
  part: 'M8.200 9.300a4 4 0 0 1 7.300-1.900M11 2.600v1.800M4.600 5.200l1.300 1.300M17.400 5.200l-1.300 1.300M2.600 11h1.800M7.500 19.500h9.500a3.600 3.600 0 0 0 .5-7.170A5.200 5.200 0 0 0 7.600 13.400 3.100 3.100 0 0 0 7.500 19.500z',
  cloud: 'M7 18.500h10.200a4 4 0 0 0 .55-7.960A5.800 5.800 0 0 0 6.700 11.700 3.450 3.450 0 0 0 7 18.500z',
  snow: 'M7 14.500h10.200a4 4 0 0 0 .55-7.960A5.800 5.800 0 0 0 6.700 7.700 3.450 3.450 0 0 0 7 14.500zM8 18.200v.100M12 18.200v.100M16 18.200v.100M10 21.200v.100M14 21.200v.100',
  rain: 'M7 14.500h10.200a4 4 0 0 0 .55-7.960A5.800 5.800 0 0 0 6.700 7.700 3.450 3.450 0 0 0 7 14.500zM8.500 17.500l-1 3M12.500 17.500l-1 3M16.500 17.500l-1 3',
  storm: 'M7 13.500h10.200a4 4 0 0 0 .55-7.960A5.800 5.800 0 0 0 6.700 6.700 3.450 3.450 0 0 0 7 13.500zM3 17h11.500a2 2 0 1 0-1.900-2.600M6 20.500h13a1.800 1.800 0 1 1-1.700 2.400',
  wind: 'M3 9h10.500a2.600 2.600 0 1 0-2.500-3.300M3 13h15.500a2.600 2.600 0 1 1-2.500 3.300M3 17h7.500a2.200 2.200 0 1 1-2.100 2.800',
  fog: 'M7 12.500h10.200a4 4 0 0 0 .55-7.960A5.800 5.800 0 0 0 6.700 5.700 3.450 3.450 0 0 0 7 12.500zM4 16h16M6 19.500h12',
  moon: 'M19.500 14.200A8 8 0 0 1 9.800 4.500a8 8 0 1 0 9.700 9.700z',
  night: 'M15.500 9.200A5 5 0 0 1 10.300 4a5 5 0 1 0 5.200 5.200zM9 19.500h8.500a3.300 3.300 0 0 0 .45-6.570A4.800 4.800 0 0 0 9.100 14 2.800 2.800 0 0 0 9 19.500z',
};

/** At or below this in the village a day is drawn iced over, °C. */
const FROZEN = -7;

const svg = (icon: Icon) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${WEATHER_ICON[icon]}"/></svg>`;

const SKY_WORDS: Record<Icon, string> = { sun: 'Clear', part: 'Sun and cloud', cloud: 'Overcast', snow: 'Snowing', rain: 'Raining', storm: 'Storm', wind: 'Windy', fog: 'Fog in the valley', moon: 'Clear night', night: 'Cloudy night' };
const DAY_WORDS: Record<Outlook['icon'], string> = { sun: 'Clear', part: 'Sun and cloud', cloud: 'Overcast', snow: 'Snow', rain: 'Rain', storm: 'Storm', wind: 'Strong wind', fog: 'Valley fog' };

/** What the sky is doing this minute, as an icon. */
export function skyNow(w: Weather, hour: number, at: number): Icon {
  const dark = hour < 6.5 || hour > 18.2;
  if (w.precip > 0.03) return w.precip > 0.75 && w.wind > 60 ? 'storm' : w.snowingAt(at) ? 'snow' : 'rain';
  if (w.wind > 62) return 'wind';
  if (w.fog > 0.4) return 'fog';
  if (dark) return w.cloud > 0.5 ? 'night' : 'moon';
  return w.cloud < 0.22 ? 'sun' : w.cloud > 0.68 ? 'cloud' : 'part';
}

/** The highest point the resort reaches, m. */
function topOf(resort: Resort): number {
  let top = resort.world.village.y;
  for (const l of resort.lifts) top = Math.max(top, l.top.y);
  for (const r of resort.runs) top = Math.max(top, r.line[1]);
  return top;
}

/** Colour for the weather chip: red while lifts stand or runs are roped off. */
export function weatherTone(resort: Resort): Tone {
  if (resort.lifts.some((l) => l.status === 'wind' || l.sections.some((s) => s.status === 'wind'))) return 'bad';
  if (resort.runs.some((r) => r.shutLength > 0)) return 'warn';
  return '';
}

/** The sky now, the snow on the ground, the days ahead, and what they mean for lifts and runs. */
export function weatherPanel(session: Session, resort: Resort, hooks: { selectRun(r: Run): void; selectLift(l: Lift): void; lists?(view: 'snow' | 'lifts'): void }): HudPanel {
  return {
    title: 'Weather and snow',
    build(root) {
      const w = session.weather;
      const clock = session.clock;
      const valley = resort.world.village.y;
      root.innerHTML = `
        <div class="wx-now" data-s="now"></div>
        <p class="note wx-trend" data-s="trend" hidden></p>
        <p class="note wx-stop" data-s="stop" hidden></p>
        <dl class="figs" data-s="figs"></dl>
        <h3>The days ahead</h3>
        <div class="wx-days" data-s="days"></div>
        <p class="note" data-s="daynote"></p>
        <h3>Lifts the wind stops</h3>
        <div class="rows" data-s="lifts"></div>
        <button class="golink" data-lists="lifts">All lifts: Open and shut › Wind · queues</button>
        <h3>Runs short of snow</h3>
        <div class="rows" data-s="runs"></div>
        <button class="golink" data-lists="snow" data-s="allruns">All runs: Open and shut › Snow</button>
        <h3>Snow on the ground</h3>
        <div class="wx-snow" data-s="snow"></div>
        <p class="note" data-s="snowline"></p>
        <details class="how" data-fold="wx.how"><summary>How this works</summary><p data-s="snownote"></p></details>`;
      folds(root);
      const $ = (name: string) => root.querySelector(`[data-s="${name}"]`) as HTMLElement;
      root.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        const lists = (t.closest('[data-lists]') as HTMLElement | null)?.dataset.lists;
        if (lists) {
          hooks.lists?.(lists as 'snow' | 'lifts');
          return;
        }
        const run = (t.closest('[data-run]') as HTMLElement | null)?.dataset.run;
        if (run) {
          const r = resort.runs.find((x) => x.id === Number(run));
          if (r) hooks.selectRun(r);
        }
        const lift = (t.closest('[data-lift]') as HTMLElement | null)?.dataset.lift;
        if (lift) {
          const l = resort.lifts.find((x) => x.id === Number(lift));
          if (l) hooks.selectLift(l);
        }
      });

      const update = () => {
        const top = topOf(resort);
        const mid = session.midAltitude;
        const icon = skyNow(w, clock.hour, mid);
        const falling = w.snowfall(mid);
        const rainTo = w.rainTo;
        let fall = 'Dry';
        if (falling > 0) fall = `Snow, ${falling < 1 ? 'light' : `${falling.toFixed(1)} cm an hour`}${rainTo > valley ? `, rain below ${Math.round(rainTo / 50) * 50} m` : ''}`;
        else if (rainTo > 0) fall = `Rain${rainTo < 4000 ? ` up to ${Math.round(rainTo / 50) * 50} m` : ''}`;
        setHtml($('now'), `${svg(icon)}<div><b>${deg(w.tempAt(valley))}</b><span>${SKY_WORDS[icon]} · ${fall.toLowerCase() === 'dry' ? 'dry' : fall}</span></div>`);
        // the block wears its weather: tinted by the sky, snowed on while it snows, iced over in bitter cold
        const nowEl = $('now');
        if (nowEl.dataset.sky !== icon) nowEl.dataset.sky = icon;
        nowEl.classList.toggle('snowy', falling > 0);
        nowEl.classList.toggle('wet', falling <= 0 && rainTo > 0);
        nowEl.classList.toggle('frozen', w.tempAt(valley) <= FROZEN);
        // what is on its way: weather comes slowly here, so it can be said ahead
        const trend = w.trend(mid);
        $('trend').hidden = !trend;
        if ($('trend').textContent !== trend) $('trend').textContent = trend;
        // skiing has stopped for lack of snow: say so for as long as it lasts
        const stop = session.skiingStopped ? `Skiing has stopped: no way down has the ${SNOW_MIN} cm of snow it needs. ${session.snowHope()}` : '';
        $('stop').hidden = !stop;
        if ($('stop').textContent !== stop) $('stop').textContent = stop;
        const fz = w.freezing;
        setHtml(
          $('figs'),
          `<div><dt>Village · ${Math.round(valley)} m</dt><dd>${deg(w.tempAt(valley))}</dd></div><div><dt>Top · ${Math.round(top)} m</dt><dd>${deg(w.tempAt(top))}</dd></div><div><dt>Gusts on open ground</dt><dd>${Math.round(w.wind)} km/h</dd></div><div><dt>Freezing level</dt><dd>${fz < valley ? 'below the valley' : `${Math.round(fz / 50) * 50} m`}</dd></div>`,
        );

        // the days ahead
        const days = w.outlook(5, mid);
        const stops = (o: Outlook) => resort.lifts.filter((l) => o.wind * l.exposure > resort.windLimit(l));
        setHtml(
          $('days'),
          days
            .map((o, k) => {
              const st = stops(o).length;
              const what = o.snow >= 1 ? `<i class="sn">${Math.round(o.snow)} cm</i>` : o.rainTo > valley ? `<i class="rn">rain</i>` : '<i>&nbsp;</i>';
              // a day that already belongs to the next season is weeks away, not tomorrow: it is given its date and set apart
              const next = o.winter !== clock.winter;
              // (the day of the week matters: more come at a weekend and in a holiday week)
              const cal = dayInfo(o.day);
              const label = next ? realDate(o.day) : k === 0 ? 'Today' : cal.weekday.slice(0, 3);
              const busy = next || cal.kind === 'weekday' ? '' : cal.holiday ? 'busy hol' : 'busy';
              const look = [next ? 'next' : '', o.snow >= 1 ? (o.snow >= 10 ? 'snowy deep' : 'snowy') : o.rainTo > valley ? 'wet' : '', o.spell === 'cold' || o.high <= FROZEN ? 'frozen' : ''].filter(Boolean).join(' ');
              return `<div class="${look}" data-sky="${o.icon}" title="${next ? '' : `${cal.weekday}${cal.holiday ? `, ${cal.holiday}` : ''} · `}${DAY_WORDS[o.icon]}${o.spell ? ` · ${SPELL_NAMES[o.spell]}` : ''}"><span class="${busy}">${label}</span>${svg(o.icon)}<b>${deg(o.high)}</b><em>${deg(o.low)}</em><u data-tone="${st ? 'bad' : ''}">${Math.round(o.wind / 5) * 5}</u>${what}</div>`;
            })
            .join(''),
        );
        const notes: string[] = [];
        // the season turns inside the outlook: say that weeks pass there
        const turn = days.findIndex((o) => o.winter !== clock.winter);
        if (turn > 0) {
          const when = turn === 1 ? 'tonight' : `in ${turn} days`;
          notes.push(clock.winter ? `The twenty days of winter end ${when}: the cards with a date are for May, when a day stands for two weeks of thaw.` : `December comes ${when}: the cards with a date are for the new winter.`);
        }
        // named spells of weather, said once each
        const named = new Set<string>();
        days.forEach((o, k) => {
          if (!o.spell || named.has(o.spell) || o.winter !== clock.winter) return;
          named.add(o.spell);
          const len = days.filter((x) => x.spell === o.spell).length;
          notes.push(`${k === 0 ? (o.spellStarts ? 'Today' : 'Still') : k === 1 ? 'Tomorrow' : `In ${k} days`}: ${SPELL_NAMES[o.spell].toLowerCase()}${len > 1 ? `, ${len} days of it in view` : ''}.`);
        });
        days.forEach((o, k) => {
          if (o.winter !== clock.winter) return;
          const st = stops(o);
          const when = k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : `In ${k} days`;
          if (st.length) notes.push(`${when} gusts to ${Math.round(o.wind / 5) * 5} km/h would stop ${st.length === resort.lifts.length && st.length > 1 ? 'every lift' : st.map((l) => l.name).join(', ')}.`);
          else if (o.rainTo > valley + 100) notes.push(`${when} it rains up to ${Math.round(o.rainTo / 100) * 100} m: the snow below wastes fast.`);
        });
        const bent = clock.winter ? w.winterKind() : 'ordinary';
        $('daynote').textContent = (bent !== 'ordinary' ? `This is ${WINTER_WORDS[bent]}. ` : '') + (notes.length ? notes.slice(0, 4).join(' ') : 'Temperatures are for the village, by day and at dawn; the third figure is the strongest gusts in km/h, then the new snow half-way up. No lift is forecast to stop.');

        // snow on the ground at three heights
        const levels: [string, number][] = [['Village', valley], ['Half-way', (valley + top) / 2], ['Top', top]];
        const deepest = Math.max(60, ...levels.map(([, a]) => w.depthAt(a)));
        setHtml(
          $('snow'),
          levels
            .map(([name, alt]) => {
              const d = w.depthAt(alt);
              const f = w.freshAt(alt);
              const tone = d < SNOW_MIN ? 'bad' : d < SNOW_GOOD ? 'warn' : '';
              return `<div data-tone="${tone}"><span>${name} · ${Math.round(alt)} m</span><div class="gauge"><i style="width:${Math.min(100, (d / deepest) * 100).toFixed(1)}%"></i><i class="new" style="left:${Math.min(100, (Math.max(0, d - f) / deepest) * 100).toFixed(1)}%;width:${Math.min(100, (Math.min(f, d) / deepest) * 100).toFixed(1)}%"></i></div><b>${d < 0.5 ? 'bare' : `${Math.round(d)} cm`}</b></div>`;
            })
            .join(''),
        );
        const line = w.snowLine;
        const lineText = line <= 0 ? 'Snow lies down to the valley floor.' : line > 9000 ? 'No snow lies anywhere on the mountain.' : `Snow lies above about ${Math.round(line / 50) * 50} m.`;
        $('snowline').textContent = lineText;
        $('snownote').textContent = clock.winter
          ? `A run needs ${SNOW_MIN} cm to open and ${SNOW_GOOD} cm to ski well. The lighter part of each bar is snow from the last day or two. More falls higher up, and it melts from the valley upward; sunny faces and wind-blown crests hold less than shaded faces and lee hollows. The Snow map shows where it lies.`
          : `The pistes are footpaths until December; the snow comes back from the tops down through the autumn.`;

        setHtml(
          $('runs'),
          resort.runs.some((r) => r.use === 'ski' && !r.closed && (r.shutLength > 0 || r.thin > 0.3 || goneSince(r) > 0))
            ? resort.runs
                .filter((r) => r.use === 'ski' && !r.closed && (r.shutLength > 0 || r.thin > 0.3 || goneSince(r) > 0))
                .sort((a, b) => a.snow - b.snow)
                // (the four worst: the whole list is in Open and shut)
                .slice(0, 4)
                .map((r) => {
                  const shut = r.shutLength > 0;
                  const depth = r.snow >= 1 ? `${Math.round(r.snow)} cm at its thinnest, ${Math.round(r.snowMean)} cm on average` : `bare in places, ${Math.round(r.snowMean)} cm on average`;
                  const extra = shut ? `${ropedWord(r)} roped off` : goneSince(r) > 0 ? `too little on ${snowNow(r).where}` : r.thin > 0.3 ? 'thin cover' : '';
                  const gun = r.cannons ? (r.snowOn ? `${r.making ? 'making snow' : 'cannons'}${r.made >= 1 ? ` · ${Math.round(r.made)} cm` : ''}` : 'cannons paused') : '';
                  return `<div class="row" data-run="${r.id}" data-tone="${shut ? 'bad' : r.thin > 0.3 ? 'warn' : ''}"><i style="background:${CLASS_HEX[r.cls]}"></i><b>${esc(r.name)}</b><span>${depth}${extra ? ` · ${extra}` : ''}${gun ? ` · ${gun}` : ''}</span></div>`;
                })
                .join('')
            : `<p class="none">${resort.runs.some((r) => r.use === 'ski') ? 'Every run that is skied has snow enough' : resort.runs.length ? 'No run is skied today' : 'No runs yet'}</p>`,
        );

        const shortRuns = resort.runs.filter((r) => r.use === 'ski' && !r.closed && (r.shutLength > 0 || r.thin > 0.3 || goneSince(r) > 0)).length;
        $('allruns').textContent = shortRuns > 4 ? `And ${shortRuns - 4} more: Open and shut › Snow` : 'All runs: Open and shut › Snow';
        setHtml(
          $('lifts'),
          resort.lifts.some((l) => l.status === 'wind' || l.windNow > resort.windLimit(l) || l.sections.some((x) => x.status === 'wind') || days.some((o) => o.wind * l.exposure > resort.windLimit(l)))
            ? resort.lifts
                .filter((l) => l.status === 'wind' || l.windNow > resort.windLimit(l) || l.sections.some((x) => x.status === 'wind') || days.some((o) => o.wind * l.exposure > resort.windLimit(l)))
                .map((l) => {
                  const limit = resort.windLimit(l);
                  const now = Math.round(l.windNow);
                  const lost = days.filter((o) => o.wind * l.exposure > limit).length;
                  const still = runsInParts(l) && l.status === 'running' ? l.sections.map((s, k) => (s.status === 'wind' ? sectionName(k, l.sections.length) : '')).filter(Boolean) : [];
                  const state = l.status === 'wind' ? 'stopped by the wind' : l.status === 'closed' ? 'closed' : still.length ? `${still.join(' and ')} stopped by the wind` : now > limit ? 'running past its limit' : 'running';
                  return `<div class="row" data-run="" data-lift="${l.id}" data-tone="${l.status === 'wind' || now > limit ? 'bad' : lost ? 'warn' : ''}"><i style="background:#c9d3de"></i><b>${esc(l.name)}</b><span>${now} of ${Math.round(limit)} km/h · ${state}</span>${lost ? `<em class="warn">${lost} of 5 days</em>` : ''}</div>`;
                })
                .join('')
            : `<p class="none">${resort.lifts.length ? 'None, today or in the days in view' : 'No lifts yet'}</p>`,
        );
      };
      return update;
    },
  };
}
