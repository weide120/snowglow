import { Session } from '../game/session';
import { Backing, Council, FEST_COST, GIFTS, LEANS_MOST, Motion, PLEDGES, PLEDGE_DAYS, RENT, RENT_WORD, SEATS, SEAT_ORDER, SeatId, Vote, WILL_WORD } from '../sim/council';
import { dayInfo } from '../sim/management';
import { YEAR_DAYS } from '../sim/clock';
import { HudPanel, Tone } from './hud';
import { euro, euroShort } from './money';
import { setHtml } from './panels';

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const MARK: Record<Vote, string> = { for: '✓', against: '✗', open: '?' };
const VOTE_WORD: Record<Vote, string> = { for: 'for', against: 'against', open: 'undecided' };

/** How a seat stands to the resort, as a tone for its bar. */
export const willTone = (g: number): Tone => (g >= 58 ? 'good' : g >= 44 ? '' : g >= 30 ? 'warn' : 'bad');

/**
 * The village council: the five seats and why each thinks of the resort as it does, what they
 * ask, what has been promised, the motions that can be put and how the vote would go, the
 * investor's weight, and the land.
 */
export function councilPanel(session: Session, hooks: { toast(text: string): void; show(x: number, z: number, r: number): void; seen?(): void }): HudPanel {
  return {
    title: 'The council',
    build(root) {
      const council = session.council;
      const clock = session.clock;
      const eco = session.economy;
      root.innerHTML = `
        <p class="note first" data-s="head"></p>
        <h3>The seats</h3>
        <div class="seats" data-s="seats"></div>
        <h3 data-s="asksHead">They ask</h3>
        <div class="loans" data-s="asks"></div>
        <h3 data-s="vowsHead">Your word</h3>
        <div class="loans" data-s="vows"></div>
        <h3>Motions</h3>
        <div class="loans" data-s="motions"></div>
        <h3>Your weight</h3>
        <div data-s="weight"></div>
        <h3>Land</h3>
        <div data-s="land"></div>
        <h3 data-s="votesHead">Votes</h3>
        <div class="rows votes" data-s="votes"></div>`;
      const $ = (name: string) => root.querySelector(`[data-s="${name}"]`) as HTMLElement;
      /** which seat's reasons are spread out, which motion is being prepared, and what is put behind it */
      let openSeat: SeatId | '' = '';
      let sel = '';
      let gift = 0;
      let lean = false;
      const promised = new Set<SeatId>();
      const backing = (): Backing => ({ gift, promised: [...promised], lean });

      root.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        const pick = <K extends string>(attr: K): string | undefined => (t.closest(`[data-${attr}]`) as HTMLElement | null)?.dataset[attr];
        const seat = pick('seat');
        if (seat !== undefined) openSeat = openSeat === seat ? '' : (seat as SeatId);
        const grant = pick('grant');
        if (grant) {
          const a = council.asks.find((x) => x.key === Number(grant));
          const short = a ? eco.refusal(a.pay) : '';
          if (short) hooks.toast(short);
          else hooks.toast(council.grant(Number(grant)));
        }
        const vow = pick('vow');
        if (vow) hooks.toast(council.vow(Number(vow)));
        const refuse = pick('refuse');
        if (refuse) council.refuse(Number(refuse));
        const motion = pick('motion');
        if (motion !== undefined) {
          sel = sel === motion ? '' : motion;
          gift = 0;
          lean = false;
          promised.clear();
        }
        const g = pick('gift');
        if (g !== undefined) gift = Number(g);
        const pr = pick('promise');
        if (pr !== undefined) {
          if (promised.has(pr as SeatId)) promised.delete(pr as SeatId);
          else promised.add(pr as SeatId);
        }
        if (t.closest('[data-lean]')) lean = !lean;
        const move = pick('move');
        if (move) {
          // (the gift is paid now, the festival when it is carried: both have to be there)
          const m = council.motions().find((x) => x.id === move);
          const why = eco.refusal(GIFTS[gift] + (m?.cost ?? 0)) || council.move(move, backing());
          if (why) hooks.toast(why);
          else {
            sel = '';
            gift = 0;
            lean = false;
            promised.clear();
          }
        }
        if (t.closest('[data-withdraw]')) council.withdraw();
        const pledge = pick('pledge');
        if (pledge) council.givePledge(Number(pledge));
        if (t.closest('[data-rentup]')) {
          council.raiseRent();
          hooks.toast(`The farmers have ${euro(RENT[council.rent])} a hectare from now on`);
        }
        if (t.closest('[data-endlate]')) council.endLate();
        const show = pick('show');
        if (show) {
          const p = council.parcels.find((x) => x.id === Number(show));
          if (p) hooks.show(p.x, p.z, p.r);
        }
        update();
      });

      /** The five votes in a line, with what they add up to. */
      const tally = (m: Motion, b: Backing, weight?: number, brief = false): string => {
        const f = council.forecast(m, b, weight);
        if (brief) {
          const tone = f.yes >= 3 ? 'good' : f.no >= 3 ? 'bad' : 'warn';
          const dots = SEAT_ORDER.map((s) => `<u data-v="${f.seats[s].vote}" title="${SEATS[s].name}: ${VOTE_WORD[f.seats[s].vote]}"></u>`).join('');
          return `<div class="tally brief" data-tone="${tone}"><span class="pips">${dots}</span><span>${f.yes >= 3 ? 'would pass' : f.no >= 3 ? 'would fail' : 'hangs on the undecided'} today, ${f.yes} to ${f.no}${f.open ? `, ${f.open} undecided` : ''}</span></div>`;
        }
        if (f.referendum) {
          return `<div class="tally" data-tone="${f.share > 0.53 ? 'good' : f.share < 0.47 ? 'bad' : 'warn'}"><b>The valley votes itself</b><span>about ${Math.round(f.share * 100)} in 100 would say yes today</span></div>`;
        }
        const marks = SEAT_ORDER.map((s) => `<i data-v="${f.seats[s].vote}" title="${SEATS[s].name}: ${VOTE_WORD[f.seats[s].vote]}">${MARK[f.seats[s].vote]}<small>${SEATS[s].short}</small></i>`).join('');
        const sure = f.yes >= 3 ? 'good' : f.no >= 3 ? 'bad' : 'warn';
        const word = f.yes >= 3 ? 'It would pass' : f.no >= 3 ? 'It would fail' : 'It hangs on the undecided';
        return `<div class="tally" data-tone="${sure}"><div class="marks">${marks}</div><span>${word}: ${f.yes} for, ${f.no} against${f.open ? `, ${f.open} undecided` : ''}. Three of five carry it.</span></div>`;
      };

      const update = () => {
        hooks.seen?.();
        if (!council.on) {
          $('head').textContent = 'The village council does not sit in this game. It can be called from the ··· menu: five seats that ask, vote and hold you to your word, rent for the farmers’ meadows, and land that is closed until the council opens it.';
          for (const k of ['seats', 'asks', 'vows', 'motions', 'weight', 'land', 'votes']) setHtml($(k), '');
          root.querySelectorAll('h3').forEach((h) => ((h as HTMLElement).hidden = true));
          return;
        }
        root.querySelectorAll('h3').forEach((h) => ((h as HTMLElement).hidden = false));
        const day = clock.day;
        const sits = council.nextSitting;
        const mean = council.mean;
        $('head').textContent = `The council sits on Monday, ${sits - day === 1 ? 'tomorrow' : `in ${sits - day} days`}. The valley is ${WILL_WORD(mean)} towards the resort${mean >= 68 ? ': it speaks well of it, and a few more come for that' : mean <= 32 ? ': there are placards at the road, and some visitors stay away' : ''}.`;

        // the seats
        setHtml(
          $('seats'),
          SEAT_ORDER.map((s) => {
            const g = council.goodwill[s];
            const to = council.target(s);
            const why = council.reasons(s);
            const open = openSeat === s;
            const heading = to > g + 1.5 ? '<u class="up" title="rising">▲</u>' : to < g - 1.5 ? '<u class="down" title="falling">▼</u>' : '';
            const list = (open ? why : why.slice(0, 2)).map((r) => `<li data-sign="${r.value >= 0 ? '+' : '-'}"><em>${r.value >= 0 ? '+' : '−'}${Math.abs(r.value).toFixed(0)}</em>${esc(r.text)}</li>`).join('');
            return `<div class="seat" data-seat="${s}" data-tone="${willTone(g)}" ${open ? 'data-open' : ''}><div class="seat-top"><b>${SEATS[s].name}</b><span>${WILL_WORD(g)} · ${Math.round(g)}${heading}</span></div><i class="will"><b style="width:${g.toFixed(0)}%"></b></i>${open ? `<p class="who">${esc(SEATS[s].speaks)}. ${esc(SEATS[s].cares)}</p>` : ''}<ul class="why">${list || '<li class="nil">Nothing either way yet</li>'}</ul>${!open && why.length > 2 ? `<small class="rest">and ${why.length - 2} more ${why.length - 2 === 1 ? 'reason' : 'reasons'}</small>` : ''}</div>`;
          }).join(''),
        );

        // what they ask
        $('asksHead').hidden = !council.asks.length;
        setHtml(
          $('asks'),
          council.asks
            .map((a) => {
              const left = a.lapses - day;
              const buttons = [a.doable ? `<button data-grant="${a.key}">${a.pay > 0 ? `Pay ${euroShort(a.pay)}` : 'Do it now'}</button>` : '', a.due > 0 ? `<button data-vow="${a.key}" title="A promise is held to: kept, it is remembered well; broken, it costs far more than a refusal">Promise it ${Council.holds(a.kind) ? 'until' : 'by'} ${esc(council.dueWords(a.due))}</button>` : '', `<button data-refuse="${a.key}">Refuse</button>`].join('');
              return `<div class="loan deal" data-new><b>${esc(SEATS[a.seat].name)}: ${esc(a.title[0].toLowerCase() + a.title.slice(1))}</b><em>${left <= 0 ? 'answer today' : `${left} ${left === 1 ? 'day' : 'days'} to answer`}</em><span>${esc(a.text)}</span><div>${buttons}</div></div>`;
            })
            .join(''),
        );

        // promises and the pledge
        const vows = council.promises.map((v) => `<div class="loan deal"><b>${esc(v.title)}</b><em>${Council.holds(v.kind) ? 'until' : 'by'} ${esc(council.dueWords(v.due))}</em><span>Promised to ${esc(SEATS[v.seat].name.toLowerCase())} on day ${v.made}. Kept, it is remembered well; broken, it costs far more than a refusal would have.</span></div>`);
        if (council.pledge) vows.push(`<div class="loan deal"><b>A pledge to build ${euro(PLEDGES[council.pledge.level])}</b><em>by ${esc(council.dueWords(council.pledge.due))}</em><span>${euro(council.pledgeBuilt)} of it is built. Not kept, every seat turns against the resort and nobody takes its word for a year.</span></div>`);
        $('vowsHead').hidden = !vows.length;
        setHtml($('vows'), vows.join(''));

        // motions: what is before the council, and what could be put
        const all = council.motions();
        let html = '';
        const p = council.pending;
        if (p) {
          const m = all.find((x) => x.id === p.id);
          const behind = [p.gift ? `${euro(GIFTS[p.gift])} for the parish` : '', ...p.promised.map((s) => `a promise to ${SEATS[s].name.toLowerCase()}`), p.lean ? `your weight (${p.weight})` : ''].filter(Boolean);
          html += `<div class="loan deal" data-new><b>${esc(p.title)}</b><em>${p.referendum ? 'the valley votes' : 'votes'} ${dayInfo(p.sits).weekday}${p.sits - day === 1 ? ', tomorrow' : `, in ${p.sits - day} days`}</em><span>Before the council since day ${p.moved}${behind.length ? `, with ${behind.join(', ')} behind it` : ''}. Goodwill gained or lost before then still counts.</span>${m ? tally(m, p, p.weight) : ''}<div><button data-withdraw>Withdraw it</button></div></div>`;
        }
        if (p && all.length > 1) html += `<p class="note wait">One motion at a time: the others wait until this one is voted on.</p>`;
        for (const m of all) {
          if (p && p.id === m.id) continue;
          if (p) {
            html += `<div class="loan deal" data-waits><b>${esc(m.title)}</b><em>${m.cost ? euroShort(m.cost) : ''}</em></div>`;
            continue;
          }
          const open = sel === m.id && !m.why;
          let body = `<b>${esc(m.title)}</b><em>${m.cost ? euroShort(m.cost) : ''}</em>`;
          if (m.why) body += `<span class="why-not">${esc(m.why)}.</span>`;
          else if (!open) body += `${tally(m, { gift: 0, promised: [], lean: false }, undefined, true)}`;
          else {
            body += m.lines.map((l) => `<span>${esc(l)}</span>`).join('');
            const w = council.weight;
            const ref = lean && council.leans >= LEANS_MOST;
            const gifts = `<div class="seg small" role="group" aria-label="A gift to the parish">${GIFTS.map((v, k) => `<button data-gift="${k}" class="${gift === k ? 'on' : ''}">${v ? euroShort(v) : 'No gift'}</button>`).join('')}</div>`;
            const vowable = SEAT_ORDER.map((s) => ({ s, a: council.promisable(s) })).filter((x) => x.a);
            const vowsRow = vowable.length ? `<div class="backs">${vowable.map(({ s, a }) => `<button class="tog ${promised.has(s) ? 'on' : ''}" data-promise="${s}" title="${esc(a!.text)}">Promise ${esc(SEATS[s].name.toLowerCase())}: ${esc(a!.title[0].toLowerCase() + a!.title.slice(1))}</button>`).join('')}</div>` : '';
            const leanRow = `<div class="backs"><button class="tog ${lean ? 'on' : ''}" data-lean ${w > 0 ? '' : 'disabled'}>${w > 0 ? `Lean on it with your weight (${w})` : 'No weight to lean with'}</button></div>`;
            body += `<span class="lab">A gift to the parish, paid now and not given back</span>${gifts}${vowsRow}${leanRow}${ref ? `<span class="why-not">Leant on ${council.leans} times lately: this time the council steps aside and the whole valley votes.</span>` : lean ? `<span>Those who are outvoted mind it more when weight was used.</span>` : ''}${tally(m, backing())}<div><button data-move="${m.id}" class="go">Put it to the council${GIFTS[gift] ? ` · ${euroShort(GIFTS[gift])}` : ''}</button><button data-motion="${m.id}">Not now</button></div>`;
          }
          html += `<div class="loan deal" ${open ? 'data-open' : m.why ? '' : `data-motion="${m.id}" data-shut title="Prepare this motion"`}>${body}</div>`;
        }
        setHtml($('motions'), html || '<p class="none">Nothing to put to the council at present.</p>');

        // weight
        const w = council.weight;
        const pledges = council.canPledge
          ? `<div class="pair">${PLEDGES.slice(1)
              .map((v, k) => `<button class="tog" data-pledge="${k + 1}" title="Weight at once; a reckoning if it is not built within ${PLEDGE_DAYS} days">Pledge ${euroShort(v)} of building</button>`)
              .join('')}</div>`
          : '';
        setHtml(
          $('weight'),
          `<div class="meter" data-tone="${w >= 3 ? 'good' : ''}"><span>Weight</span><i><b style="width:${(w / 5) * 100}%"></b></i><em>${w} of 5</em></div><p class="note">The valley's biggest investor is listened to. A point for every ${euroShort(150_000)} built in the last year, three at most, and one or two more for a pledge to build within ${PLEDGE_DAYS} days. Leant on a motion, each point moves every seat a little. ${council.leans ? `Leant on the council ${council.leans === 1 ? 'once' : `${council.leans} times`} lately. ` : ''}More than ${LEANS_MOST === 2 ? 'twice' : `${LEANS_MOST} times`} in a year and the valley takes the vote from the council.${!council.canPledge && !council.pledge && council.pledgeBan > day ? ` After the broken pledge nobody takes the resort's word until day ${council.pledgeBan}.` : ''}</p>${pledges}`,
        );

        // land
        const ha = council.hectares;
        const parcels = council.parcels
          .map((x) => `<div class="row" data-tone="${x.open ? '' : 'warn'}"><i style="background:${x.kind === 'forest' ? '#3d7a52' : x.kind === 'meadow' ? '#b9c46a' : '#6aa6d8'}"></i><b>${esc(x.name)}</b><span>${x.open ? 'open to building' : 'closed: a motion opens it'}</span><button class="tog" data-show="${x.id}">Show</button></div>`)
          .join('');
        const standing = [council.late ? `<p class="note">The bars are open until two. <button class="tog" data-endlate>Back to midnight</button></p>` : '', day <= council.busUntil ? `<p class="note">The parish pays half of the ski bus for ${council.busUntil - day + 1} more days.</p>` : '', council.fest >= day ? `<p class="note">The village festival is ${council.fest === day ? 'today' : `on ${dayInfo(council.fest).weekday}`}: ${euro(FEST_COST)} paid.</p>` : ''].join('');
        setHtml(
          $('land'),
          `<p class="note">${ha.toFixed(1)} hectares of the farmers' meadows lie under pistes, trails and lift lines. At ${euro(RENT[council.rent])} a hectare (${RENT_WORD[council.rent]}) that is ${euro(council.rentYear)} a year, ${euro(council.rentYear / YEAR_DAYS)} a day.${council.rent < RENT.length - 1 ? ` <button class="tog" data-rentup title="No vote is needed to be generous">Pay ${euro(RENT[council.rent + 1])} of your own accord</button>` : ''}</p>${parcels ? `<div class="rows plots">${parcels}</div>` : ''}${standing}`,
        );

        $('votesHead').hidden = !council.results.length;
        setHtml($('votes'), council.results.map((r) => `<div class="row" data-tone="${r.tone}"><b>Day ${r.day}</b><span>${esc(r.text)}</span></div>`).join(''));
      };
      return update;
    },
  };
}
