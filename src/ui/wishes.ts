import { Resort } from '../sim/resort';
import { Aim, AimKind, HARD_WAY, HardAim, WishDay, hardToReach, liftAims, soughtAims } from '../sim/wishes';

/**
 * Where people were making for, in words and figures: the list on a lift's card, the lines of
 * the map view, the "wanted but hard to reach" list. All three read the same day's tally through
 * the functions here, so they cannot disagree.
 */

const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const num = (v: number) => Math.round(v).toLocaleString('en');
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const mins = (s: number) => (s < 90 ? `${Math.round(s / 5) * 5} s` : `${Math.round(s / 60)} min`);

/** One colour for each kind of place, the same on the card, in the list and on the map. */
export const AIM_HEX: Record<AimKind | 'rest', string> = {
  run: '#6fb7ff',
  trail: '#b8d977',
  eat: '#ffb44d',
  village: '#d59cff',
  view: '#5fe0c8',
  fun: '#ff8fb1',
  home: '#b9c2d0',
  rest: '#77808f',
};
export const AIM_WORD: Record<AimKind, string> = {
  run: 'a run',
  trail: 'a path',
  eat: 'a table',
  village: 'the village on the mountain',
  view: 'a view',
  fun: 'something to see or do',
  home: 'the way home',
};

export const aimLabel = (a: Aim): string => cap(a.name);

/** Whole per cents that add up to 100: the largest remainders are rounded up. */
export function percents(parts: number[]): number[] {
  const sum = parts.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return parts.map(() => 0);
  const raw = parts.map((p) => (p / sum) * 100);
  const out = raw.map(Math.floor);
  let left = 100 - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k++, left--) out[order[k % order.length][1]]++;
  return out;
}

export interface GoingRow {
  label: string;
  kind: AimKind | 'rest';
  /** whole per cent; a card's rows add up to 100 */
  pct: number;
  n: number;
  key: string;
}

export interface Going {
  title: string;
  rows: GoingRow[];
  foot: string;
}

/** Where a lift's riders went on to: the few biggest shares and the rest in one line, adding up to 100 %. */
export function goingRows(day: WishDay, lift: number, most = 4): GoingRow[] {
  const all = liftAims(day, lift).rows;
  const rows: GoingRow[] = all.slice(0, all.length > most + 1 ? most : most + 1).map((r) => ({ label: aimLabel(r.aim), kind: r.aim.kind, pct: 0, n: r.n, key: r.aim.key }));
  const rest = all.slice(rows.length).reduce((a, r) => a + r.n, 0);
  if (rest > 0) rows.push({ label: `${all.length - rows.length} other places`, kind: 'rest', pct: 0, n: rest, key: '' });
  const pct = percents(rows.map((r) => r.n));
  rows.forEach((r, i) => (r.pct = pct[i]));
  return rows;
}

/** The list for a lift's card. */
export function liftGoing(w: { day: WishDay; when: 'today' | 'yesterday' }, lift: number): Going {
  const a = liftAims(w.day, lift);
  const rows = goingRows(w.day, lift);
  let foot: string;
  if (!a.riders) foot = w.day.journeys >= 150 ? `Nobody rode it to get anywhere ${w.when}: nothing people are making for lies beyond it that they cannot reach more easily.` : `Nobody who rode it has got anywhere yet ${w.when}.`;
  else foot = `Counted from ${num(a.riders)} riders ${w.when}: what each skied, sat down at or went home by after getting off.${a.shied >= 5 ? ` Its queue sent ${num(a.shied)} elsewhere who would have ridden.` : ''}`;
  return { title: 'Where its riders go', rows, foot };
}

/** A hard-to-reach place in a line. */
/** How people get from the lift to the place, where that is not simply "at its top": a walk across, a run joined part-way down. */
export function howThere(aim: Aim, afoot: number, part: number): string[] {
  const out: string[] = [];
  if (afoot >= 60) out.push(`about ${Math.round(afoot / 10) * 10} m on foot from the lift`);
  if (aim.kind === 'run' && part >= 0.2) out.push(part >= 0.9 ? 'joined part-way down' : `${Math.round(part * 100)} % join it part-way down`);
  return out;
}

export function hardLine(h: HardAim, liftName: (id: number) => string): string {
  const parts = [`${num(h.rode)} came by lift`];
  if (h.queue >= 60) parts.push(`${mins(h.queue)} in queues on the way`);
  if (h.way >= HARD_WAY) parts.push(`${Math.round(h.way / 60)} min from joining the first queue`);
  if (h.legs >= 1.5) parts.push(`${h.legs.toFixed(1)} lifts each`);
  const name = liftName(h.lift);
  if (name) parts.push(h.liftShare >= 0.9 ? `all but a few by the ${name}` : h.liftShare >= 0.6 ? `${percents([h.liftShare, 1 - h.liftShare])[0]} % by the ${name}` : `by several lifts, most by the ${name}`);
  parts.push(...howThere(h.aim, h.afoot, h.part));
  return parts.join(' · ');
}

/** What a second way there would win back, in words. */
export const hardGain = (h: HardAim): string => (h.lost >= 90 ? `about ${num(h.lost / 60)} hours of queueing a day, all told` : `about ${num(h.lost)} minutes of queueing a day, all told`);

/** The map view's note: what the lines are, the places most sought, and the ones that are hard to reach. */
export function wishNote(w: { day: WishDay; when: 'today' | 'yesterday' }, liftName: (id: number) => string): string {
  if (!w.day.journeys) return 'Nobody has ridden a lift to anywhere yet today. Each line will run from the station where people got on to the place they went: the run they skied next, the table they rode up hungry for, the village, a view, the way home.';
  const top = soughtAims(w.day).slice(0, 3).map((t) => `${aimLabel(t.aim)} (${num(t.came)})`);
  const hard = hardToReach(w.day).slice(0, 2).map((h) => `${aimLabel(h.aim)} (${hardLine(h, liftName)})`);
  return `Each line runs from the station where people got on to the place they went, thicker the more of them: ${w.when}${w.when === 'today' ? ' so far' : ''}, ${num(w.day.journeys)} journeys by lift. Most sought: ${top.join(', ')}. ${hard.length ? `Wanted but hard to reach: ${hard.join('; ')}.` : 'Nothing people make for is hard to reach.'}`;
}

/** What the tally says about the place under the pointer: a place people make for, or a lift's station. */
export function wishAt(w: { day: WishDay; when: 'today' | 'yesterday' }, resort: Resort, x: number, z: number): string {
  let best: { d: number; text: string } | null = null;
  for (const t of w.day.aims.values()) {
    const d = Math.hypot(t.aim.x - x, t.aim.z - z);
    if (d > 70 || (best && d >= best.d)) continue;
    let by = '';
    if (t.rode) {
      const lifts = [...t.lifts].sort((a, b) => b[1] - a[1]).slice(0, 2);
      by = `, ${num(t.rode)} by lift (${lifts.map(([id, n]) => `${resort.lifts.find((l) => l.id === id)?.name ?? 'a lift since removed'} ${Math.round((n / t.rode) * 100)} %`).join(', ')})${t.queued / t.rode >= 30 ? `, ${mins(t.queued / t.rode)} in queues on the way` : ''}${howThere(t.aim, t.afoot / t.rode, t.part / t.rode)
        .map((p) => `, ${p}`)
        .join('')}`;
    }
    best = { d, text: `${aimLabel(t.aim)}: ${num(t.came)} came ${w.when}${by}` };
  }
  for (const l of resort.lifts) {
    l.stations.forEach((s) => {
      const d = Math.hypot(s.x - x, s.z - z);
      if (d > 50 || (best && d >= best.d)) return;
      const rows = goingRows(w.day, l.id, 3);
      best = { d, text: rows.length ? `${l.name}: ${rows.map((r) => `${r.pct} % ${r.kind === 'rest' ? 'elsewhere' : `to ${r.label}`}`).join(', ')}` : `${l.name}: nobody has ridden it to anywhere ${w.when}` };
    });
  }
  return best ? (best as { text: string }).text : 'Point at a lift station or at the end of a line.';
}

export interface WishLine {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  n: number;
  tint: string;
}
export interface WishSpot {
  x: number;
  z: number;
  n: number;
  tint: string;
}

/** The lines and the marks of the map view: from each station people got on at to each place they went. */
export function wishLines(day: WishDay, resort: Resort): { lines: WishLine[]; spots: WishSpot[] } {
  const lines: WishLine[] = [];
  let most = 0;
  for (const f of day.flows.values()) most = Math.max(most, f.n);
  for (const f of day.flows.values()) {
    // (a handful among thousands is not a wish to build for)
    if (f.n < Math.max(2, most * 0.015)) continue;
    const st = resort.lifts.find((l) => l.id === f.lift)?.stations[f.station];
    const t = day.aims.get(f.key);
    if (!st || !t) continue;
    lines.push({ ax: st.x, az: st.z, bx: t.aim.x, bz: t.aim.z, n: f.n, tint: AIM_HEX[t.aim.kind] });
  }
  lines.sort((a, b) => b.n - a.n);
  const spots: WishSpot[] = [...day.aims.values()].filter((t) => t.rode > 0).map((t) => ({ x: t.aim.x, z: t.aim.z, n: t.rode, tint: AIM_HEX[t.aim.kind] }));
  spots.sort((a, b) => b.n - a.n);
  return { lines, spots };
}

/** The part of the Visitors window: the places most sought, and the ones that are hard to reach. */
export function wishSection(w: { day: WishDay; when: 'today' | 'yesterday' }, liftName: (id: number) => string): string {
  if (!w.day.journeys) return '<p class="none">Nobody has ridden a lift to anywhere yet today</p>';
  const sought = soughtAims(w.day).slice(0, 5);
  const most = Math.max(1, ...sought.map((t) => t.came));
  let out = `<div class="wish-rows">${sought
    .map(
      (t) =>
        `<button data-aim="${esc(t.aim.key)}"><i style="background:${AIM_HEX[t.aim.kind]}"></i><b>${esc(aimLabel(t.aim))}</b><u><s style="width:${Math.round((t.came / most) * 100)}%;background:${AIM_HEX[t.aim.kind]}"></s></u><em>${num(t.came)}</em></button>`,
    )
    .join('')}</div>`;
  const hard = hardToReach(w.day).slice(0, 4);
  out += '<h4>Wanted but hard to reach</h4>';
  out += hard.length
    ? `<div class="wish-hard">${hard
        .map((h) => `<button data-aim="${esc(h.aim.key)}" data-lift="${h.lift}"><b>${esc(aimLabel(h.aim))}</b><span>${esc(hardLine(h, liftName))}</span><em>Another way there could win back ${esc(hardGain(h))}</em></button>`)
        .join('')}</div>`
    : `<p class="none">Nothing people make for costs them a long queue or a long way round ${w.when}</p>`;
  return out;
}
