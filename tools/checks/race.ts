import { HOUSE_SCALE } from '../../src/gen/houses';
import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { SECONDS_PER_HOUR } from '../../src/sim/clock';
import { GATE_STEP, Race, courseGrade, courseSpot, raceCourse, racingLine, raceTime } from '../../src/sim/race';

// Race day as something that happens on the mountain, and not only a line in the books.
//   - the course the racers ski is the course that is drawn: round every gate, on the piste
//   - a field starts in order, one after the other; the best of the first run go again, slowest first
//   - the winner has the lowest time over both runs; the places add up
//   - what the loudspeakers say comes once each, in order, as the clock passes
//   - the same race from the same morning, through a save, and at any speed of the clock
//   - a rough piste costs the late starters
//   - called off, or over at night: the race is gone and the run is open again
const seed = Number(process.argv[2] ?? 7);
const world = generateWorld(seed);
const density = scatterWorld(world).forestDensity;

let failed = 0;
const say = (ok: boolean, text: string) => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const note = (text: string) => console.log(`     ${text}`);
const nth = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

const fresh = () => {
  const resort = new Resort(world, density);
  resort.buildStarter();
  const s = new Session(resort, seed);
  s.fitFleet();
  s.clock.speed = 1;
  const news: string[] = [];
  s.news = ((text: string) => news.push(text)) as typeof s.news;
  return { resort, s, news };
};
const play = (s: Session, n: number): void => {
  let d = 0;
  while (d < n) if (s.step(1).newDay) d++;
};
const until = (s: Session, hour: number): void => {
  while (s.clock.hour < hour) s.step(1);
};

if (!fresh().resort.runs.length) {
  console.log('This mountain starts with nothing built; a race is checked on the mountains that begin with a resort.');
  process.exit(0);
}

/** A game on the morning of its race, at seven. */
const toRaceDay = () => {
  const g = fresh();
  const course = g.resort.runs.find((r) => !g.resort.featureIssue(r, 'race'))!;
  g.resort.setRunFeature(course.id, 'race');
  let day = 0;
  while (!g.s.manage.offers.some((o) => o.kind === 'race') && day < 12) {
    play(g.s, 1);
    day++;
  }
  const o = g.s.manage.offers.find((x) => x.kind === 'race');
  if (!o) return null;
  g.s.manage.accept(o.id);
  play(g.s, (o.on ?? 0) - g.s.clock.day);
  until(g.s, 7);
  return { ...g, course, on: o.on ?? 0 };
};

const day = toRaceDay();
if (!day) {
  say(false, 'no race was offered in twelve days');
  process.exit(1);
}
const { s, resort, news, course } = day;
const race = s.manage.race!;

console.log('— the course —');
{
  say(!!race && race.runId === course.id && course.closed, `race day on ${course.name}: ${race?.title}`);
  const c = race.course;
  const same = raceCourse(course.count, course.width);
  say(JSON.stringify(c) === JSON.stringify(same) && c.gates.length >= 8, `${c.gates.length} gates over ${Math.round(c.finish - c.top)} m, ${GATE_STEP} m apart, the finish ${Math.round(c.finish)} m down a run of ${Math.round((course.count - 1) * 6)} m`);
  // round every gate on its outside, and between its panel and its turning pole
  let wrong = 0;
  for (const g of c.gates) {
    const off = racingLine(c, g.s) - c.mid;
    // (the panel's outer pole stands 0.42 of a building's scale from its middle; the turning pole 3.4 m out)
    if (Math.sign(off) !== g.side || Math.abs(off) <= c.swing + 0.42 * HOUSE_SCALE + 0.5 || Math.abs(off) >= c.swing + 3.4 - 0.5) wrong++;
  }
  say(wrong === 0, 'the racing line passes every gate between its panel and its outer pole, half a metre clear of both');
  // on the piste all the way
  let off = 0;
  let far = 0;
  for (let q = c.top; q <= c.finish; q += 2) {
    const o = racingLine(c, q);
    far = Math.max(far, Math.abs(o));
    if (Math.abs(o) > course.width / 2 - 1) off++;
  }
  say(off === 0, `and stays on the piste: at most ${far.toFixed(1)} m from the middle of a run ${course.width.toFixed(0)} m wide`);
  // no sudden turns: the line swings smoothly
  let kink = 0;
  for (let q = c.top + 2; q <= c.finish - 2; q += 1) kink = Math.max(kink, Math.abs(racingLine(c, q + 1) - 2 * racingLine(c, q) + racingLine(c, q - 1)));
  say(kink < 0.5, `it swings without a kink (${kink.toFixed(2)} m at most from one metre to the next)`);
}

console.log('— the field and the runs —');
{
  const n = race.entries.length;
  const names = new Set(race.entries.map((e) => e.racer.name));
  const locals = race.entries.filter((e) => e.racer.local);
  say(n >= 10 && n <= 24 && names.size === n && locals.length === 1, `${n} racers, no name twice, one of them from the valley's own club: ${locals[0]?.racer.name}, number ${locals[0]?.racer.bib}`);
  const gaps = race.entries.slice(1).map((e, k) => (e.start[0] - race.entries[k].start[0]) * SECONDS_PER_HOUR);
  say(race.entries[0].start[0] === 10 && gaps.every((g) => Math.abs(g - race.interval) < 0.01), `the first starts at ten, the others ${race.interval.toFixed(0)} seconds apart, in the order of their numbers`);
  const t = race.entries.map((e) => e.time[0]).filter((x): x is number => x !== null);
  const fast = Math.min(...t);
  const slow = Math.max(...t);
  say(t.length >= n * 0.6 && slow / fast < 1.12 && slow > fast, `first run: ${t.length} of ${n} come down, between ${raceTime(fast)} and ${raceTime(slow)}`);
  // the best carry the low numbers, more or less
  const half = Math.floor(n / 2);
  const mean = (list: (number | null)[]) => {
    const v = list.filter((x): x is number => x !== null);
    return v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
  };
  say(mean(race.entries.slice(0, half).map((e) => e.time[0])) < mean(race.entries.slice(half).map((e) => e.time[0])), 'the low numbers are the faster half');
  // the second run
  const through = race.entries.filter((e) => e.time[0] !== null).sort((a, b) => a.time[0]! - b.time[0]!);
  const want = through.slice(0, race.second.length).reverse();
  say(race.second.length >= Math.min(8, through.length) && race.second.every((e, k) => e === want[k]) && race.second[race.second.length - 1] === through[0], `the best ${race.second.length} go again at one, the slowest of them first and the leader, ${through[0].racer.name}, last`);
  say(race.second[0].start[1] === 13 && race.entries.filter((e) => !race.second.includes(e)).every((e) => e.start[1] === null && e.total === null), 'the others do not start again');
  // the result
  const pod = race.podium;
  const totals = race.entries.filter((e) => e.total !== null).sort((a, b) => a.total! - b.total! || a.racer.bib - b.racer.bib);
  const placeOf = (e: (typeof totals)[number]) => 1 + totals.filter((x) => x.total! < e.total!).length;
  say(pod.length === Math.min(3, totals.length) && pod.every((e, k) => e === totals[k] && e.place === placeOf(e) && Math.abs(e.total! - (e.time[0]! + e.time[1]!)) < 0.011), pod.length ? `${pod[0].racer.name} wins in ${raceTime(pod[0].total!)}${pod[1] ? `, ${(pod[1].total! - pod[0].total!).toFixed(2)} ahead of ${pod[1].racer.name}` : ''}${pod[2] ? `; ${pod[2].racer.name} third` : ''}` : 'nobody finished both runs');
  const places = race.entries.map((e) => e.place).sort((a, b) => a - b);
  say(places[0] === 1 && totals.every((e) => e.place === placeOf(e)) && race.entries.every((e) => e.place >= 1 && e.place <= n) && race.entries.filter((e) => e.total === null).every((e) => e.place > totals.length), 'every racer has a place, and those with two runs come before the rest');
}

console.log('— on the course through the day —');
{
  const c = race.course;
  let most = 0;
  let seen = 0;
  let outside = 0;
  let jump = 0;
  const last = new Map<string, number>();
  const firstSeen = new Map<number, number>();
  for (let h = 9.9; h < race.over; h += 1 / SECONDS_PER_HOUR) {
    const live = race.onCourse(h).filter((x) => x.state !== 'out');
    most = Math.max(most, live.filter((x) => x.state === 'racing').length);
    for (const x of live) {
      seen++;
      if (x.s < c.top - 0.01 || x.s > c.finish + 15.5 || Math.abs(x.off) > course.width / 2) outside++;
      const key = `${x.run}:${x.entry.racer.bib}`;
      const was = last.get(key);
      // a second of skiing: nobody moves more than about thirty metres, or goes back up
      if (was !== undefined && (x.s - was > 32 || x.s < was - 0.01)) jump++;
      last.set(key, x.s);
      if (x.run === 0 && !firstSeen.has(x.entry.racer.bib)) firstSeen.set(x.entry.racer.bib, h);
    }
  }
  say(seen > 300 && outside === 0, `${seen} readings a second apart: every racer is between the start and the run-out, on the piste`);
  say(jump === 0, 'nobody jumps or goes back up the hill');
  say(most >= 1 && most <= 2, `never more than ${most} racing at once`);
  const order = [...firstSeen.keys()];
  say(order.every((b, k) => b === k + 1), 'they come out of the hut in the order of their numbers');
  // the fastest part is the bottom
  const e0 = race.entries.find((e) => e.time[0] !== null)!;
  const at = (sec: number) => race.onCourse(e0.start[0] + sec / SECONDS_PER_HOUR).find((x) => x.entry === e0)!.s;
  const T = e0.time[0]!;
  const v0 = (at(T * 0.1) - at(0.001)) / (T * 0.1);
  const v1 = (at(T * 0.99) - at(T * 0.89)) / (T * 0.1);
  say(v1 > v0 && v1 * 3.6 > 45 && v1 * 3.6 < 92, `out of the gate at ${(v0 * 3.6).toFixed(0)} km/h, into the finish at ${(v1 * 3.6).toFixed(0)} km/h`);
  // where they are is on the run as it lies
  const p = courseSpot(course, c.finish, c.mid);
  const mid = Math.round(c.finish / 6);
  say(Math.hypot(p.x - course.line[mid * 3], p.z - course.line[mid * 3 + 2]) < c.mid + 7, 'the finish line is where the arch stands on the run');
  // the board
  const b1 = race.board(race.end1 + 0.01);
  const ranked = b1.filter((r) => r.rank > 0);
  say(ranked.every((r, k) => r.rank === 1 + ranked.filter((x) => x.time! < r.time!).length && (k === 0 || r.time! >= ranked[k - 1].time!)) && ranked[0].gap === 0 && b1.length === race.entries.length, `the board after the first run: ${ranked.length} with a time in order, ${b1.filter((r) => r.note === 'out').length} out`);
  const mid2 = race.board(13 + ((race.second.length / 2) * race.interval) / SECONDS_PER_HOUR);
  say(mid2.some((r) => r.note === 'to come') && mid2.some((r) => r.rank > 0) && mid2.filter((r) => r.rank > 0).every((r) => r.time !== null) && mid2.length === race.entries.length, 'half-way through the second run: some with both runs, some still to come, all of the field on it');
  const end = race.board(race.over);
  say(end.filter((r) => r.rank > 0).every((r) => r.entry.place === r.rank) && end.length === race.entries.length, 'at the end the board is the result');
  say(race.crowd(8) === 0 && race.crowd(10.5) === 1 && race.crowd(12.3) < 1 && race.crowd(race.prizes + 0.1) === 1 && race.crowd(race.over + 0.5) === 0, 'the crowd gathers before ten, thins for lunch, is back for the second run and the podium, and goes home');
}

console.log('— over the loudspeakers —');
{
  const before = news.length;
  until(s, 9.2);
  say(!news.slice(before).some((n) => race.events.some((e) => e.text === n)), 'nothing is said before a quarter past nine');
  until(s, race.over + 0.2);
  const heard = news.slice(before).filter((n) => race.events.some((e) => e.text === n));
  for (const e of race.events) note(`${String(Math.floor(e.hour)).padStart(2, '0')}:${String(Math.floor((e.hour % 1) * 60)).padStart(2, '0')}  ${e.text}`);
  say(heard.length === race.events.length && heard.every((t, k) => t === race.events[k].text), `${heard.length} announcements, each once and in order`);
  say(race.events.length >= 6 && race.events.length <= 18, 'enough to follow the race, not a stream');
  const win = race.podium[0];
  say(!win || race.events.some((e) => e.text.includes(`${win.racer.name}`) && e.text.includes('wins')), 'the winner is named');
  say(race.events.some((e) => e.text.includes('valley’s own ski club')), 'and the valley’s own racer is spoken of');
  say(race.events.every((e, k) => k === 0 || e.hour >= race.events[k - 1].hour) && race.events[0].hour >= 9.2 && race.events[race.events.length - 1].hour <= race.over, 'all of it between the inspection and the prize-giving');
}

console.log('— with the clock running fast —');
{
  const g = toRaceDay()!;
  const heard: string[] = [];
  g.s.news = ((text: string) => heard.push(text)) as typeof g.s.news;
  g.s.clock.speed = 5;
  const r = g.s.manage.race!;
  while (g.s.clock.hour < r.over + 0.2) g.s.step(0.05);
  const said = heard.filter((t) => r.events.some((e) => e.text === t));
  const key = r.events.filter((e) => e.key).map((e) => e.text);
  say(said.length === key.length && key.length >= 2 && key.length <= 3 && said.every((t, k) => t === key[k]), `at the fastest clock only ${said.length} lines are said: the field, the standing after the first run, the winner`);
}

console.log('— the same race —');
{
  const held = s.manage.contracts.find((c) => c.kind === 'race');
  const again = new Race({ seed, day: s.clock.day, run: course, surface: held?.surface ?? 1, watched: race.watched, organiser: held?.who ?? '', grade: held?.grade });
  say(JSON.stringify(again.entries) === JSON.stringify(race.entries) && JSON.stringify(again.events) === JSON.stringify(race.events), 'worked out again from the same morning, it is the same race');
  // a save keeps the run's line less exactly: the race must not turn on that
  const coarse = { ...course, line: Array.from(course.line, (v, k) => (k % 3 === 1 ? Math.round(v * 100) / 100 + 0.004 : v)) };
  const kept = new Race({ seed, day: s.clock.day, run: coarse, surface: held?.surface ?? 1, watched: race.watched, organiser: held?.who ?? '', grade: held?.grade });
  say(held?.grade === courseGrade(course) && JSON.stringify(kept.entries) === JSON.stringify(race.entries), `the steepness is read once in the morning (${((held?.grade ?? 0) * 100).toFixed(1)} %): the run's heights rounded to a centimetre give the same race to the hundredth`);
  const other = new Race({ seed, day: s.clock.day + 7, run: course, surface: 1, watched: race.watched, organiser: 'The valley ski club' });
  say(JSON.stringify(other.entries.map((e) => e.racer.name)) !== JSON.stringify(race.entries.map((e) => e.racer.name)), 'another day brings another field');
  // through a save, in the middle of the first run
  const g = toRaceDay()!;
  until(g.s, 10.6);
  const data = JSON.parse(JSON.stringify({ resort: g.resort.serialize(), session: g.s.serialize() }));
  const w2 = generateWorld(seed);
  const r2 = new Resort(w2, scatterWorld(w2).forestDensity);
  r2.restore(data.resort);
  const s2 = new Session(r2, seed);
  s2.restore(data.session);
  const a = g.s.manage.race!;
  const b = s2.manage.race;
  say(!!b && JSON.stringify(b.entries) === JSON.stringify(a.entries) && JSON.stringify(b.board(10.6)) === JSON.stringify(a.board(10.6)) && JSON.stringify(b.onCourse(10.6)) === JSON.stringify(a.onCourse(10.6)), 'saved at twenty to eleven and loaded: the same racer on the same metre of the course, the same board');
  const heard: string[] = [];
  s2.news = ((text: string) => heard.push(text)) as typeof s2.news;
  s2.clock.speed = 1;
  until(s2, 12);
  const due = a.events.filter((e) => e.hour > 10.6 && e.hour <= 12).map((e) => e.text);
  say(due.every((t) => heard.includes(t)) && !heard.some((t) => a.events.some((e) => e.hour <= 10.6 && e.text === t)), `the loaded game carries on with the announcements from there (${due.length} before noon), and repeats none`);
  // called off in the middle of it
  const cash = g.s.economy.cash;
  g.s.manage.cancel(g.s.manage.contracts.find((c) => c.kind === 'race')!.id);
  say(g.s.manage.race === null && !g.course.closed && g.s.economy.cash < cash, 'called off half-way: no race, the run is open again, and the fine is paid');
}

console.log('— a dead heat —');
{
  // (hundredths are few: over a few dozen races two racers end level)
  let tie: Race | null = null;
  let top: Race | null = null;
  for (let d = 1; d <= 400 && !(tie && top); d++) {
    const r = new Race({ seed, day: 2000 + d, run: course, surface: 1, watched: 400, organiser: 'x' });
    const fin = r.entries.filter((e) => e.total !== null);
    if (!tie && fin.some((e) => fin.some((x) => x !== e && x.total === e.total))) tie = r;
    const pod = r.podium;
    if (!top && pod.length > 1 && pod[0].total === pod[1].total) top = r;
  }
  if (!tie) say(false, 'no two racers level in 400 races');
  else {
    const fin = tie.entries.filter((e) => e.total !== null).sort((a, b) => a.total! - b.total! || a.racer.bib - b.racer.bib);
    const k = fin.findIndex((e, i) => i > 0 && e.total === fin[i - 1].total);
    const a = fin[k - 1];
    const b = fin[k];
    const next = fin[k + 1];
    const board = tie.board(tie.over);
    say(a.place === b.place && a.place === k && (!next || next.total === b.total || next.place === k + 2), `${a.racer.name} and ${b.racer.name} both in ${raceTime(a.total!)}: both are ${nth(a.place)}${next && next.total !== b.total ? `, and the next is ${nth(next.place)}` : ''}`);
    say(board.filter((r) => r.rank > 0).every((r) => r.rank === r.entry.place), 'and the board says the same as the result');
  }
  if (top) say(top.events.some((e) => /shares the win/.test(e.text)), `level at the very top (${top.podium[0].racer.name} and ${top.podium[1].racer.name}): the loudspeakers say the win is shared`);
  else note('no dead heat for the win in 400 races');
}

console.log('— a rough piste —');
{
  const tally = (surface: number) => {
    let out = 0;
    let late = 0;
    let n = 0;
    for (let d = 1; d <= 60; d++) {
      const r = new Race({ seed, day: 1000 + d, run: course, surface, watched: 400, organiser: 'x' });
      const k = r.entries.length;
      out += r.entries.filter((e) => e.time[0] === null).length / k;
      const t = (list: typeof r.entries) => {
        const v = list.map((e) => e.time[0]).filter((x): x is number => x !== null);
        return v.reduce((x, y) => x + y, 0) / Math.max(1, v.length);
      };
      late += t(r.entries.slice(Math.floor(k / 2))) / t(r.entries.slice(0, Math.floor(k / 2)));
      n++;
    }
    return { out: out / n, late: late / n };
  };
  const smooth = tally(1);
  const rough = tally(0.66);
  say(rough.out > smooth.out * 1.3 && rough.late > smooth.late + 0.004, `groomed to 100 %: ${(smooth.out * 100).toFixed(1)} in 100 go out and the late half is ${((smooth.late - 1) * 100).toFixed(1)} % slower; at 66 %: ${(rough.out * 100).toFixed(1)} go out and the late half is ${((rough.late - 1) * 100).toFixed(1)} % slower`);
}

console.log('— at night —');
{
  const took0 = s.economy.today.inc.sponsor ?? 0;
  play(s, 1);
  const took = s.economy.days[s.economy.days.length - 1].inc.sponsor ?? 0;
  const win = race.podium[0];
  say(s.manage.race === null && !course.closed && took > took0 && news.some((n) => n.startsWith('The race is run') && (!win || n.includes(win.racer.name))), `the race is over: the run is open, the fee and the spectators' money are in, and the day's news names the winner`);
  until(s, 12);
  say(resort.runs.find((r) => r.id === course.id)!.closed === false && s.manage.race === null, 'the next day is an ordinary one');
}

console.log(failed ? `\n${failed} FAILED` : '\nall held');
process.exit(failed ? 1 : 0);
