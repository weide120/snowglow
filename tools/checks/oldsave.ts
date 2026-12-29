import { readFileSync, readdirSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort, SaveData } from '../../src/sim/resort';
import { Session, SessionSave } from '../../src/game/session';

// Resorts as earlier versions of the game stored them in the browser still load: every lift, run and
// building is there, the day and the money are the same, and the resort plays on. The files in
// tools/checks/saves were written by the code of a published version (named by the file), by a resort
// with a building of every kind, a second lift and run, shaped ground and some days played.
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};
const dir = join(dirname(fileURLToPath(import.meta.url)), 'saves');
for (const file of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
  const data = JSON.parse(readFileSync(join(dir, file), 'utf8')) as SaveData & { game?: SessionSave };
  const seed = data.seed;
  const world = generateWorld(seed);
  const density = scatterWorld(world).forestDensity;
  const resort = new Resort(world, density);
  let threw = '';
  let s: Session | null = null;
  try {
    resort.restore(data);
    s = new Session(resort, seed);
    if (data.game) s.restore(data.game);
    s.warmUp();
  } catch (e) {
    threw = (e as Error).stack ?? String(e);
  }
  say(!threw && !!s, `${file}: loads${threw ? ': ' + threw.split('\n').slice(0, 3).join(' | ') : ''}`);
  if (!s) continue;
  const was = { lifts: data.lifts.length, runs: data.runs.length, trails: data.trails?.length ?? 0, buildings: data.buildings?.length ?? 0 };
  const is = { lifts: resort.lifts.length, runs: resort.runs.filter((r) => !resort.trails.includes(r)).length, trails: resort.trails.length, buildings: resort.buildings.length };
  say(is.lifts === was.lifts && is.buildings === was.buildings && is.runs + is.trails === was.runs + was.trails, `${file}: all of it is there (${JSON.stringify(is)}, stored ${JSON.stringify(was)})`);
  const g = data.game as unknown as { clock?: { day: number; hour: number }; economy?: { cash: number } };
  if (g?.clock) say(s.clock.day === g.clock.day && Math.abs(s.clock.hour - g.clock.hour) < 0.01, `${file}: the same day and hour (day ${s.clock.day}, ${s.clock.hour.toFixed(2)} h)`);
  if (g?.economy) say(Math.abs(s.economy.cash - g.economy.cash) < 1, `${file}: the same money (${Math.round(s.economy.cash)})`);
  // it plays on: three days and nights
  let err = '';
  let most = 0;
  try {
    s.clock.speed = 1;
    const until = s.clock.day + 3;
    while (s.clock.day < until) {
      s.step(1);
      most = Math.max(most, s.people.guests.length);
    }
  } catch (e) {
    err = (e as Error).stack ?? String(e);
  }
  say(!err, `${file}: plays three more days${err ? ': ' + err.split('\n').slice(0, 3).join(' | ') : ''}`);
  say(most > 0 || s.clock.green > 0.5, `${file}: visitors come (${most} at most)`);
  const days = s.economy.days.slice(-3);
  say(days.every((d) => Number.isFinite(d.cashEnd)), `${file}: the books add up to numbers (${days.map((d) => Math.round(d.cashEnd)).join(', ')})`);
  // and what it stores now loads again
  try {
    const again = JSON.parse(JSON.stringify({ ...resort.serialize(), game: s.serialize() }));
    const r2 = new Resort(world, density);
    r2.restore(again);
    const s2 = new Session(r2, seed);
    s2.restore(again.game);
    s2.warmUp();
    say(r2.lifts.length === resort.lifts.length && r2.buildings.length === resort.buildings.length && r2.runs.length === resort.runs.length, `${file}: stored again by this version, it loads again`);
  } catch (e) {
    say(false, `${file}: stored again, it does not load: ${(e as Error).message}`);
  }
}
if (failed) {
  console.log(`${failed} FAILED`);
  process.exit(1);
}
