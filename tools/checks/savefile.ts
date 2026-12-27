import { GRID, generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort } from '../../src/sim/resort';
import { Session } from '../../src/game/session';
import { ResortSave, Store, dropSave, fileNameOf, getSave, listSaves, packSave, putSave, readSave, sameShape, shapeOf } from '../../src/game/savefile';

// A resort written to a file and read back is the same resort; a file that is not a save, is
// damaged, is from a newer version, or belongs to a mountain of another shape is turned down
// with a reason; named copies are listed, replaced by name, and deleted.
const seed = Number(process.argv[2] ?? 7);
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

const make = (sd: number) => {
  const world = generateWorld(sd);
  const forest = scatterWorld(world).forestDensity;
  const resort = new Resort(world, forest);
  return { world, forest, resort };
};
const a = make(seed);
a.resort.buildStarter();
const s = new Session(a.resort, seed);
s.fitFleet();
s.clock.speed = 1;
while (!(s.clock.day === 3 && s.clock.hour >= 12)) s.step(2);
const data: ResortSave = { ...a.resort.serialize(), game: s.serialize() };
const shape = shapeOf(a.world.baseHeights, GRID);
const file = packSave({ name: '  My first resort  ', seed, mountain: 'Monte Prova', shape, summary: { when: s.clock.label, day: s.clock.day, bank: Math.round(s.economy.cash), lifts: a.resort.lifts.length, runs: a.resort.runs.length, buildings: 0 }, data, now: new Date('2030-01-01T12:00:00Z') });
const text = JSON.stringify(file);
say(file.name === 'My first resort', `the name is trimmed: "${file.name}"`);
say(/^Snowglow - My first resort\.snowglow\.json$/.test(fileNameOf(file)) && fileNameOf({ ...file, name: 'Graugrat, winter 1/2: day 3' }) === 'Snowglow - Graugrat winter 1-2- day 3.snowglow.json', `the file is called "${fileNameOf(file)}"`);
console.log(`     the file is ${(text.length / 1024).toFixed(0)} kB`);

// read back and played on: the same resort as the one that was never saved
const r = readSave(text);
say('file' in r, 'the file reads back');
if ('file' in r) {
  const b = make(seed);
  say(sameShape(r.file.shape, shapeOf(b.world.baseHeights, GRID)), 'the mountain made afresh has the shape the file remembers');
  b.resort.restore(r.file.data);
  const s2 = new Session(b.resort, seed);
  s2.restore(r.file.data.game);
  const again = JSON.stringify({ ...b.resort.serialize(), game: s2.serialize() });
  say(again === JSON.stringify(data), `saved again at once it is the same, byte for byte (${again.length} characters)`);
  s.clock.speed = 1;
  s2.clock.speed = 1;
  while (!(s.clock.day === 4 && s.clock.hour >= 12)) s.step(2);
  while (!(s2.clock.day === 4 && s2.clock.hour >= 12)) s2.step(2);
  // (the people on the mountain at the moment of saving are not in the file: they arrive again, so the two days differ a little)
  say(Math.abs(s.economy.cash - s2.economy.cash) < 0.02 * s.economy.cash && s2.people.guests.length > 0.7 * s.people.guests.length, `a day later the one played on has € ${Math.round(s.economy.cash)} and ${s.people.guests.length} people on the mountain, the loaded one € ${Math.round(s2.economy.cash)} and ${s2.people.guests.length}`);
}

// what is turned down, and why
const why = (t: string): string => {
  const x = readSave(t);
  return 'error' in x ? x.error : '';
};
say(why('hello') !== '', `not a save: "${why('hello')}"`);
say(why('{"app":"other"}') !== '', `another program's file: "${why('{"app":"other"}')}"`);
say(/newer/.test(why(JSON.stringify({ ...file, format: 99 }))), `a newer format: "${why(JSON.stringify({ ...file, format: 99 }))}"`);
say(/damaged/.test(why(JSON.stringify({ ...file, data: { ...data, lifts: undefined } }))), `a part missing: "${why(JSON.stringify({ ...file, data: { ...data, lifts: undefined } }))}"`);
say(/damaged/.test(why(JSON.stringify({ ...file, seed: seed + 1 }))), 'a file whose number does not match its resort is damaged');
const other = make(seed + 1);
say(!sameShape(shape, shapeOf(other.world.baseHeights, GRID)), 'another mountain does not pass for this one');
const nudged = shape.map((v, k) => v + (k % 2 ? 0.4 : -0.4));
say(sameShape(shape, nudged), 'half a metre of difference in the arithmetic still passes');
say(!sameShape(shape, shape.map((v, k) => (k === 40 ? v + 30 : v))), 'a mountain reshaped at one place does not');

// named copies
const mem = new Map<string, string>();
let room = Infinity;
const st: Store = {
  getItem: (k) => mem.get(k) ?? null,
  setItem: (k, v) => {
    let used = 0;
    for (const [key, val] of mem) if (key !== k) used += val.length;
    if (used + v.length > room) throw new Error('full');
    mem.set(k, v);
  },
  removeItem: (k) => void mem.delete(k),
};
const e1 = putSave(st, file);
putSave(st, { ...file, name: 'Second' });
say(listSaves(st).length === 2, `two copies are listed: ${listSaves(st).map((e) => e.name).join(', ')}`);
const e3 = putSave(st, { ...file, summary: { ...file.summary, day: 9 } });
say(listSaves(st).length === 2 && e3.id === e1.id && listSaves(st)[0].summary.day === 9, 'a copy kept under a name already there replaces it and moves to the top');
say(getSave(st, e1.id)?.data.lifts.length === data.lifts.length, 'a copy reads back whole');
dropSave(st, e1.id);
say(listSaves(st).length === 1 && getSave(st, e1.id) === null, 'a deleted copy is gone from the list and from storage');
room = 1000;
let threw = false;
try {
  putSave(st, { ...file, name: 'Third' });
} catch {
  threw = true;
}
say(threw && listSaves(st).length === 1 && [...mem.keys()].length === 2, 'with no room left the copy is refused and nothing half-written stays behind');
console.log(failed ? `${failed} failed` : 'all held');
process.exit(failed ? 1 : 0);
