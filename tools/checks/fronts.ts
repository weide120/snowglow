import { Clock } from '../../src/sim/clock';
import { DayWeather, Regime, Weather } from '../../src/sim/weather';

// How weather comes and goes. For a mountain's first two years: the first day of each kind that
// has something to show, hour by hour (cloud, what falls, wind, temperature, and what the weather
// window says is on its way); then how fast the sky ever changes in an hour, and how much falls in
// a winter against what the days' own figures say should.
const seed = Number(process.argv[2] ?? 7);
const valley = Number(process.argv[3] ?? 1030);
const clock = new Clock();
const w = new Weather(clock, seed, valley);
const at = (day: number, hour: number) => {
  clock.day = day;
  clock.hour = hour;
  w.sample();
};
const days: DayWeather[] = [];
for (let d = 1; d <= 80; d++) days.push(w.day(d));
const winter = (d: number) => (d - 1) % 40 < 20;
const summer = (d: number) => (d - 1) % 40 >= 23 && (d - 1) % 40 < 35;

const show = (title: string, d: number, from: number, to: number, step = 1): void => {
  console.log(`\n${title}: day ${d} (${days[d - 2]?.regime ?? '-'} → ${days[d - 1].regime} → ${days[d]?.regime ?? '-'}), falls ${days[d - 1].from.toFixed(1)}–${days[d - 1].to.toFixed(1)} h at ${days[d - 1].precip.toFixed(2)}`);
  for (let h = from; h <= to; h += step) {
    const day = d + Math.floor(h / 24);
    const hour = ((h % 24) + 24) % 24;
    at(day, hour);
    const bar = (v: number) => '#'.repeat(Math.round(v * 10)).padEnd(10, '.');
    console.log(`  ${h < 0 ? 'day before' : h >= 24 ? 'day after ' : '          '} ${String(Math.floor(hour)).padStart(2)}:00  cloud ${bar(w.cloud)} fall ${bar(w.precip)} wind ${String(Math.round(w.wind)).padStart(3)} km/h  ${w.temp.toFixed(0).padStart(3)}°  ${w.trend(valley + 300)}`);
  }
};
const first = (r: Regime, wint: boolean, after: Regime[] = []): number => {
  for (let d = 3; d < 79; d++) if (days[d - 1].regime === r && (wint ? winter(d) : summer(d)) && days[d - 1].precip >= (r === 'foehn' ? 0 : 0.01) && (!after.length || after.includes(days[d - 2].regime))) return d;
  return 0;
};
const snowDay = first('snow', true, ['clear', 'fair', 'cloudy']);
if (snowDay) show('a snow front', snowDay, -10, 34, 2);
const stormDay = first('storm', true);
if (stormDay) show('a winter storm', stormDay, -12, 36, 2);
const thunder = first('storm', false);
if (thunder) show('a summer thunderstorm', thunder, 8, 22, 1);
let foehn = 0;
for (let d = 3; d < 79; d++) if (days[d - 1].regime === 'foehn' && days[d - 2].regime !== 'foehn') foehn = foehn || d;
if (foehn) show('föhn', foehn, -12, 42, 3);

// how fast the sky ever changes
let dCloud = 0;
let dFall = 0;
let dWind = 0;
let jump = '';
let was = { cloud: 0, fall: 0, wind: 0 };
for (let d = 1; d <= 78; d++) {
  for (let q = 0; q < 96; q++) {
    at(d, q / 4);
    if (d > 1 || q > 0) {
      const c = Math.abs(w.cloud - was.cloud) * 4;
      if (c > dCloud) {
        dCloud = c;
        jump = `day ${d} ${Math.floor(q / 4)}:${String((q % 4) * 15).padStart(2, '0')} (${days[d - 1].regime})`;
      }
      dFall = Math.max(dFall, Math.abs(w.precip - was.fall) * 4);
      dWind = Math.max(dWind, Math.abs(w.wind - was.wind) * 4);
    }
    was = { cloud: w.cloud, fall: w.precip, wind: w.wind };
  }
}
console.log(`\nthe fastest the sky changes in two years, per hour: cloud ${dCloud.toFixed(2)} of the sky (${jump}), what falls ${dFall.toFixed(2)} of full, wind ${Math.round(dWind)} km/h`);

// as much comes down as the days say
for (const [name, a, b] of [['winter 1', 1, 20], ['May to November 1', 21, 40], ['winter 2', 41, 60]] as const) {
  let said = 0;
  let fell = 0;
  for (let d = a; d <= b; d++) {
    said += days[d - 1].precip * Math.max(0, days[d - 1].to - days[d - 1].from);
    for (let q = 0; q < 96; q++) {
      at(d, q / 4);
      fell += w.precip / 4;
    }
  }
  console.log(`${name}: the days say ${said.toFixed(1)} hours at full strength, ${fell.toFixed(1)} fell (${said > 0 ? Math.round((fell / said) * 100) : 100} %)`);
}
