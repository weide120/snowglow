import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { generateWorld } from '../../src/gen/terrain';
import { scatterWorld } from '../../src/gen/scatter';
import { Resort, SaveData } from '../../src/sim/resort';
import { Session, SessionSave } from '../../src/game/session';
import { GuestState } from '../../src/sim/people';
import { SKI, XC } from '../../src/sim/network';
import { jacketOf, wearOf } from '../../src/render/guests';

// Two things are worked out for the eye alone, and so no oftener than the eye needs them:
//  1. what each person wears is looked up, not worked out again for every person in every frame;
//  2. which way someone on skis or on foot faces, and how far they lean, is worked out on the last
//     of the steps one frame takes, not on each of them.
// Here: the picture is handed the very same figures, to the last bit, as when it is all worked out every time.
let failed = 0;
const say = (ok: boolean, text: string): void => {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`);
};

// 1. clothes: every look the simulation hands out and some it does not, on skis, on a board, on foot, indoors
{
  const got = [0, 0, 0];
  const out = { setXYZ: (_: number, x: number, y: number, z: number) => void ((got[0] = x), (got[1] = y), (got[2] = z)) } as unknown as Parameters<typeof wearOf>[1];
  let wrong = 0;
  let n = 0;
  const looks = [...Array.from({ length: 997 }, (_, i) => i), 997, 1500, 123456];
  for (const look of looks) {
    for (const kind of [1, 2, SKI, XC]) {
      for (const board of [false, true]) {
        for (const at of [null, { kind: 'kinder' }, { kind: 'rink' }]) {
          wearOf({ look, kind, board, at }, out, 0);
          // the plain rule: the jacket's own colour; skis for those who have them on, a board for those who ride
          // one, and neither on foot or inside anywhere but the children's park (told by the signs of red and green)
          const c = jacketOf(look);
          const geared = (kind === SKI || kind === XC) && !(at && at.kind !== 'kinder');
          const want = [geared && !board ? c[0] : -c[0], geared && board ? -c[1] : c[1], c[2]];
          n++;
          if (!Object.is(got[0], want[0]) || !Object.is(got[1], want[1]) || !Object.is(got[2], want[2])) wrong++;
        }
      }
    }
  }
  say(wrong === 0, `what a person wears, looked up, is what the rule gives: ${n} people of ${looks.length} looks, ${wrong} wrong`);
}

// 2. a morning on a mountain, twice with the same dice: once as the game plays it, once with every step
// worked out in full as if each were shown. After each call, everyone stands, faces and leans the same.
// (On a resort that was stored with two lifts and a building of every kind: there people stop at the side
// of a run, fall, and walk between the houses.)
const stored = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'saves', 'first-public-12.json'), 'utf8')) as SaveData & { game?: SessionSave };
const seed = stored.seed;
const fields = 7;
const play = (speed: number, frame: number, everyStep: boolean): { shots: Float64Array[]; moving: number; stopped: number; steps: number; calls: number; people: number; known: boolean } => {
  let dice = 20261230;
  Math.random = (): number => {
    dice = (Math.imul(dice, 1664525) + 1013904223) | 0;
    return (dice >>> 0) / 4294967296;
  };
  const world = generateWorld(seed);
  const resort = new Resort(world, scatterWorld(world).forestDensity);
  resort.restore(stored);
  const s = new Session(resort, seed);
  if (stored.game) s.restore(stored.game);
  s.warmUp();
  s.clock.speed = 3;
  // (on to half past nine of the next morning)
  while (s.clock.hour < 9.5 || s.clock.hour > 10) s.step(1 / 30);
  s.clock.speed = speed;
  // (the people's own step, taken apart: before each of its small steps it is told that this one is shown)
  const p = s.people as unknown as { tick(h: number): void; seen: boolean; guests: { id: number; state: number; pose: number; x: number; z: number; hx: number; hz: number; lean: number }[] };
  const known = typeof p.tick === 'function' && typeof p.seen === 'boolean';
  let steps = 0;
  if (known) {
    const tick = p.tick.bind(p);
    p.tick = (h: number): void => {
      steps++;
      if (everyStep) p.seen = true;
      tick(h);
    };
  }
  const shots: Float64Array[] = [];
  let moving = 0;
  let stopped = 0;
  let people = 0;
  let calls = 0;
  for (; s.clock.hour < 12.5; calls++) {
    s.step(frame);
    if (calls % 3) continue;
    const shot = new Float64Array(p.guests.length * fields);
    p.guests.forEach((g, i) => {
      shot.set([g.id, g.state, g.pose, g.x, g.z, g.hx, g.hz + g.lean * 4], i * fields);
      if (g.state === GuestState.Ski || g.state === GuestState.Walk) moving++;
      if (g.state === GuestState.Wait || g.state === GuestState.Down) stopped++;
    });
    people = Math.max(people, p.guests.length);
    shots.push(shot);
  }
  return { shots, moving, stopped, steps, calls, people, known };
};
// (at twenty times a frame is one step, and nothing is left out; at sixty it is two, at two hundred and forty some twenty)
for (const [speed, frame, name] of [[4, 1 / 30, 'sixty'], [5, 1 / 10, 'two hundred and forty']] as const) {
  const game = play(speed, frame, false);
  const full = play(speed, frame, true);
  let differ = 0;
  let n = 0;
  if (game.shots.length !== full.shots.length) differ++;
  for (let k = 0; k < Math.min(game.shots.length, full.shots.length); k++) {
    const a = game.shots[k];
    const b = full.shots[k];
    if (a.length !== b.length) {
      differ++;
      continue;
    }
    for (let i = 0; i < a.length; i++) {
      n++;
      if (!Object.is(a[i], b[i])) differ++;
    }
  }
  say(game.known && full.known, `at ${name} times: the people's step is where this check takes hold of it`);
  say(game.shots.length >= 20 && game.moving > 2000 && game.stopped > 100 && game.steps >= game.calls * 1.9, `at ${name} times: a morning of up to ${game.people} people, ${game.steps} steps in ${game.calls} frames, looked at ${game.shots.length} times with ${game.moving} people on the move and ${game.stopped} stopped where they were`);
  say(differ === 0, `at ${name} times: where everyone is, which way they face and how they lean is the same as with every step worked out in full (${n} figures, ${differ} differ)`);
}

process.exit(failed ? 1 : 0);
