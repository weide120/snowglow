// The play counter, both ends of it: what the game sends and when (src/count.ts), what the service
// takes, refuses and keeps (tools/count/worker.js), and the figures read out of its table.
//   pnpm dlx tsx tools/checks/count.ts
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { IDLE, PlayTime, wanted } from '../../src/count';
// @ts-expect-error (the service is plain script: it is pasted into Cloudflare as it stands)
import service from '../count/worker.js';

let bad = 0;
const ok = (what: string, good: boolean, more = ''): void => {
  console.log(`${good ? 'ok  ' : 'FAIL'} ${what}${more ? `: ${more}` : ''}`);
  if (!good) bad++;
};
const here = new URL('../count/', import.meta.url);
const { dayOf, read } = service;

// ---- the time played ----
{
  const t = new PlayTime();
  for (let i = 0; i < 60; i++) t.pass(5, true);
  ok('five minutes in view count as five', t.minutes === 5, String(t.minutes));
  for (let i = 0; i < 60; i++) t.pass(5, false);
  ok('a window out of view counts nothing', t.minutes === 5);
  for (let i = 0; i < 2000; i++) t.pass(5, true);
  ok('a game left standing stops counting after ten minutes', t.seconds === IDLE, `${t.seconds} s`);
  t.touch();
  t.pass(5, true);
  ok('and goes on at the next touch', t.seconds === IDLE + 5);
  t.pass(8 * 3600, true);
  ok('a computer that slept has not played', t.seconds === IDLE + 5);
}
ok('on by itself', wanted(null, false));
ok('off where the browser asks not to be followed', !wanted(null, true));
ok("the player's word goes first", !wanted('off', false) && wanted('on', true));

// ---- what the service takes ----
const FOO = 'https://snowglow.foo';
const ITCH = 'https://html-classic.itch.zone';
const say = (o: object): string => JSON.stringify({ visit: 'a'.repeat(24), minutes: 0, build: 'cP0FDv5w', ...o });
ok('a message from snowglow.foo', read(say({}), FOO)?.place === 'snowglow.foo');
ok('a message from itch.io', read(say({}), ITCH)?.place === 'itch.io');
const refused: [string, string, string | null][] = [
  ['from anywhere else', say({}), 'https://example.com'],
  ['from nowhere', say({}), null],
  ['from a name every object has', say({}), 'constructor'],
  ['not a message', 'hello', FOO],
  ['null', 'null', FOO],
  ['too long', say({ more: 'x'.repeat(300) }), FOO],
  ['a visit that is no number of ours', say({ visit: "'; DROP TABLE visits" }), FOO],
  ['minutes below nothing', say({ minutes: -1 }), FOO],
  ['minutes that are not whole', say({ minutes: 1.5 }), FOO],
  ['more than a day', say({ minutes: 1441 }), FOO],
  ['a build with a space', say({ build: 'a b' }), FOO],
];
for (const [what, text, from] of refused) ok(`refused: ${what}`, read(text, from) === null);
ok('the day goes by the clocks of central Europe', dayOf(new Date('2026-12-31T23:30:00Z')) === '2027-01-01' && dayOf(new Date('2027-06-30T21:30:00Z')) === '2027-06-30');

// ---- what it keeps ----
const db = new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('setup.sql', here), 'utf8'));
const env = {
  DB: {
    prepare: (sql: string) => ({
      bind: (...a: (string | number)[]) => ({
        run: async () => {
          // (numbered places, as the service writes them)
          db.prepare(sql).run(Object.fromEntries(a.map((v, i) => [String(i + 1), v])) as never);
        },
      }),
    }),
  },
};
const send = async (body: string, origin: string, country: string | undefined): Promise<number> => {
  const r = new Request('https://count.test/', { method: 'POST', body, headers: { origin, 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'a browser' } });
  if (country) Object.defineProperty(r, 'cf', { value: { country } });
  return (await service.fetch(r, env)).status;
};
const one = '1'.repeat(24);
const two = '2'.repeat(24);
const codes = [
  await send(say({ visit: one }), FOO, 'AT'),
  await send(say({ visit: one, minutes: 10 }), FOO, 'AT'),
  await send(say({ visit: one, minutes: 5 }), FOO, 'AT'),
  await send(say({ visit: two, minutes: 42 }), ITCH, undefined),
  await send(say({ visit: '3'.repeat(24) }), 'https://example.com', 'AT'),
];
ok('every message gets the same answer, a refused one too', codes.every((c) => c === 204), codes.join(' '));
const rows = db.prepare('SELECT * FROM visits ORDER BY visit').all() as Record<string, unknown>[];
ok('one line a visit', rows.length === 2, String(rows.length));
ok('a late message does not take minutes back', rows[0].minutes === 10);
ok('a country that is not known is said to be so', rows[0].country === 'AT' && rows[1].country === '??');
ok('six things are kept and no others', Object.keys(rows[0]).sort().join() === 'build,country,day,minutes,place,visit', Object.keys(rows[0]).join(', '));
ok('neither the address nor the browser is among them', !/203\.0|a browser/.test(JSON.stringify(rows)));
const day = db.prepare('SELECT * FROM by_day').all() as Record<string, unknown>[];
ok('the figures of the day', day.length === 1 && day[0].visits === 2 && day[0].minutes === 52 && day[0].over_30_min === 1 && day[0].longest === 42 && day[0].at_foo === 1 && day[0].at_itch === 1, JSON.stringify(day[0]));
const get = await service.fetch(new Request('https://count.test/'), env);
ok('whoever looks is shown no figures', get.status === 200 && !/\d/.test(await get.text()));

console.log(bad ? `\n${bad} wrong` : '\nall as it should be');
process.exit(bad ? 1 : 0);
