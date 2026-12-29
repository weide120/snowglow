import { AUTUMN_DAYS, AUTUMN_FIRST, Clock, YEAR_DAYS, yearPart } from '../../src/sim/clock';
import { Weather } from '../../src/sim/weather';

// The autumn's snow. It lies only where and while a snowfall brings it: nothing whitens under a
// clear sky. Every autumn has its fronts for certain (the first snow on the tops, one that comes
// half-way down, one that reaches the village), on days and at hours that differ from year to
// year; they fall from the afternoon into the night. A winter sets in early or late. And a saved
// autumn goes on as the one played through.
//
//   pnpm dlx tsx tools/checks/autumn.ts [mountains=40] [years=4]
const mountains = Number(process.argv[2] ?? 40);
const years = Number(process.argv[3] ?? 4);
const valley = 1030;
const alts = [valley, valley + 500, valley + 1000, valley + 1500];
const names = ['the village', '500 m up', '1,000 m up', '1,500 m up'];
const DT = 0.25;
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

let autumns = 0;
let dry = 0;
const came = alts.map(() => 0);
const falling = alts.map(() => 0);
let frontHours = 0;
let frontOpen = 0;
let early = 0;
const plans = new Set<string>();
let thinnest = Infinity;
for (let seed = 1; seed <= mountains; seed++) {
  const clock = new Clock();
  const w = new Weather(clock, seed, valley);
  let wet = 0;
  for (let d = 1; d <= YEAR_DAYS * years + 1; d++) {
    const doy = (d - 1) % YEAR_DAYS;
    const autumn = yearPart(d) === 'autumn';
    const year = Math.floor((d - 1) / YEAR_DAYS) + 1;
    const sure = autumn ? w.autumnFronts(year).find((f) => f.day === doy - AUTUMN_FIRST) : undefined;
    for (let k = 0; k < 24 / DT; k++) {
      clock.day = d;
      clock.hour = k * DT;
      w.sample();
      const before = alts.map((a) => w.depthAt(a));
      const snowing = alts.map((a) => w.snowingAt(a));
      const fall = w.precip > 0.02;
      w.step(DT);
      if (!autumn) continue;
      if (fall) wet += DT;
      if (sure && fall && k * DT >= sure.from - 1) {
        frontHours += DT;
        if (k * DT >= 8.5 && k * DT < 16.5) frontOpen += DT;
      }
      for (let i = 0; i < alts.length; i++) {
        const more = w.depthAt(alts[i]) - before[i];
        if (more <= 0) continue;
        came[i] += more;
        if (snowing[i]) falling[i] += more;
      }
    }
    if (autumn && doy === YEAR_DAYS - 1) {
      autumns++;
      if (wet < 0.5) dry++;
      wet = 0;
      const plan = w.autumnFronts(year);
      plans.add(plan.map((f) => f.day).join('-'));
      if (w.onset(year + 1) > 0) early++;
    }
    // the first morning of a winter after the first
    if (doy === 0 && d > 1) {
      clock.day = d;
      clock.hour = 8;
      thinnest = Math.min(thinnest, w.depthAt(valley));
    }
  }
}
say(dry === 0, `${autumns} autumns on ${mountains} mountains: ${dry} without an hour of rain or snow`);
for (let i = alts.length - 1; i >= 0; i--) {
  const share = falling[i] / Math.max(0.01, came[i]);
  say(share > 0.9, `${names[i]}: of ${(came[i] / autumns).toFixed(0)} cm that come in an autumn, ${(share * 100).toFixed(0)} % come while it is snowing there`);
}
say(frontOpen / Math.max(1, frontHours) < 0.25, `the certain fronts fall for ${(frontHours / autumns).toFixed(0)} hours an autumn, ${Math.round((frontOpen / Math.max(1, frontHours)) * 100)} % of them between half past eight and half past four`);
say(early > autumns * 0.4 && early < autumns * 0.9, `${early} of ${autumns} winters set in early (the valley white a day before the autumn ends), the others late`);
say(plans.size >= 4, `the fronts come on different days from year to year: ${plans.size} different plans (${[...plans].sort().map((p) => p.split('-').map((x) => Number(x) + 1).join('-')).join(', ')})`);
say(thinnest > 5, `the thinnest start of a winter still has ${thinnest.toFixed(0)} cm in the village on its first morning`);

// the days of the autumn come in order, and the last front runs past midnight
{
  const w = new Weather(new Clock(), 7, valley);
  let ordered = true;
  let past = true;
  for (let y = 1; y <= 12; y++) {
    const f = w.autumnFronts(y);
    for (let i = 1; i < f.length; i++) if (f[i].day <= f[i - 1].day) ordered = false;
    const last = f[f.length - 1];
    if (last.day !== AUTUMN_DAYS - 1 || last.to < 26 || last.to > 30) past = false;
  }
  say(ordered && past, 'every autumn: its fronts on days of their own, the last on its last day and falling on until between two and six in the morning of winter');
}

// a saved autumn: loaded, it goes on as the one played through
{
  const run = (reload: boolean): number[] => {
    const clock = new Clock();
    let w = new Weather(clock, 7, valley);
    const from = AUTUMN_FIRST - 1;
    for (let d = from; d <= YEAR_DAYS; d++) {
      for (let k = 0; k < 24 / DT; k++) {
        clock.day = d;
        clock.hour = k * DT;
        w.sample();
        w.step(DT);
        // saved at noon of the autumn's third day, in the middle of what is owed and not yet fallen
        if (reload && d === AUTUMN_FIRST + 3 && k * DT === 12) {
          const kept = JSON.parse(JSON.stringify(w.serialize()));
          w = new Weather(clock, 7, valley);
          w.restore(kept);
        }
      }
    }
    return alts.map((a) => w.depthAt(a));
  };
  const a = run(false);
  const b = run(true);
  const off = Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  say(off < 0.6, `saved at noon in mid-autumn and loaded, the autumn ends with the same snow as the one played through (${a.map((v) => v.toFixed(0)).join('/')} cm against ${b.map((v) => v.toFixed(0)).join('/')}; a save keeps a tenth of a centimetre)`);
}
console.log(failed ? `\n${failed} FAILED` : '\nall ok');
process.exit(failed ? 1 : 0);
