import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mountainName } from '../../src/gen/names';
import { REAL_MAPS, REAL_REGIONS, RealMap, parseReal, realClimate, setRealGround } from '../../src/gen/real';
import { scatterWorld } from '../../src/gen/scatter';
import { SHAPES, ShapeId, World, generateWorld, shapeOf } from '../../src/gen/terrain';
import { Preview, PreviewIndex, PreviewRow, lieWord } from '../../src/ui/preview';
import { LIFT_TYPES } from '../../src/sim/liftTypes';
import { Resort, groundByGrade } from '../../src/sim/resort';

// Makes the small maps of the first screen ("Choose your mountain"): one file a mountain in
// public/previews/, and index.json, the list the screen shows.
//   pnpm dlx tsx tools/maps/previews.ts            writes them all
//   pnpm dlx tsx tools/maps/previews.ts --check    writes nothing: says whether the files still match the mountains
// Run it again when the generator, a shape's words, a real place or the starting resort changes.
//
// The generated mountains on the list are one of each form, picked from four of each by the start
// they give (tools/checks/seeds.ts): a green nursery slope, a blue or a red above it, and a first
// winter that pays. No. 7 is the mountain the game has always opened on.
const FIRST: number[] = [7, 10030, 10001, 10033, 10014, 10025, 10036, 10017, 10018, 10009];

const N = 96;
const FOREST_N = 96;
const b64 = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const metres = (v: number): string => Math.round(v).toLocaleString('en-US');
const CLASS = ['green', 'blue', 'red', 'black'];

function preview(world: World, seed: number, real: RealMap | null): Preview {
  const scatter = scatterWorld(world);
  const resort = new Resort(world, scatter.forestDensity);
  resort.buildStarter();
  const size = world.size;
  const half = size / 2;
  const u = (x: number): number => r3((x + half) / size);

  // the ground, on a coarse grid
  const heights = new Float32Array(N * N);
  let lo = Infinity;
  let hi = -Infinity;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const h = world.heightAt((i / (N - 1) - 0.5) * size, (j / (N - 1) - 0.5) * size);
      heights[j * N + i] = h;
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
    }
  }
  lo = Math.floor(lo);
  hi = Math.ceil(hi);
  const packed = new Uint16Array(N * N);
  for (let k = 0; k < packed.length; k++) packed[k] = Math.round(((heights[k] - lo) / (hi - lo)) * 65535);

  // forest: the share of each cell that is wooded, once the first runs and lift lines are cut through it
  // (a soft share, so that the map can draw the forest's edge as a smooth line)
  const cover = new Uint8Array(FOREST_N * FOREST_N);
  const lake = world.lake;
  const grid = world.grid;
  const span = size / FOREST_N;
  const taps = Math.max(2, Math.min(8, Math.round(span / world.cell)));
  for (let j = 0; j < FOREST_N; j++) {
    for (let i = 0; i < FOREST_N; i++) {
      let sum = 0;
      for (let b = 0; b < taps; b++) {
        for (let a = 0; a < taps; a++) {
          const x = ((i + (a + 0.5) / taps) / FOREST_N - 0.5) * size;
          const z = ((j + (b + 0.5) / taps) / FOREST_N - 0.5) * size;
          const k = Math.min(grid - 2, Math.max(1, Math.round((z + half) / world.cell))) * grid + Math.min(grid - 2, Math.max(1, Math.round((x + half) / world.cell)));
          sum += world.cleared[k] ? 0 : Math.min(1, scatter.forestDensity[k]);
        }
      }
      cover[j * FOREST_N + i] = Math.round((sum / (taps * taps)) * 255);
    }
  }

  const lie = groundByGrade(world);
  const easy = lie[0] + lie[1];
  const shape = world.shape as ShapeId;
  const lifts = resort.lifts.map((l) => ({ kind: LIFT_TYPES[l.type].name, pts: l.stations.flatMap((s) => [u(s.x), u(s.z)]) }));
  const runs = resort.runs
    .filter((r) => !r.trail)
    .map((r) => {
      const pts: number[] = [];
      const step = Math.max(1, Math.floor(r.count / 40));
      for (let k = 0; k < r.count; k += step) pts.push(u(r.line[k * 3]), u(r.line[k * 3 + 2]));
      pts.push(u(r.line[(r.count - 1) * 3]), u(r.line[(r.count - 1) * 3 + 2]));
      return { cls: r.cls, pts };
    });
  const classes = runs.map((r) => CLASS[r.cls]);
  const start = lifts.length
    ? `It begins with ${lifts.length === 1 ? 'one lift' : `${lifts.length} lifts`} (${lifts.map((l) => l.kind.toLowerCase()).join(', ')}) and ${runs.length === 1 ? 'one run' : `${runs.length} runs`}: ${classes.join(', ')}.`
    : 'Nothing stands here yet: the resort begins where you build a car park by the valley road. A start for a second game.';
  const top = Math.round(world.summit.y);
  const base = Math.round(world.village.y);
  return {
    key: real ? real.id : String(seed),
    title: real ? real.name : SHAPES[shape].name,
    sub: real ? `${real.where} · a real place` : `${mountainName(seed)} · no. ${seed}`,
    about: real ? real.about : SHAPES[shape].about,
    facts: [
      `${world.hamlet ? 'The valley road' : 'The village'} at ${metres(base)} m, the top at ${metres(top)} m. A square of ${(size / 1000).toFixed(size % 1000 ? 2 : 1).replace(/0$/, '').replace(/\.$/, '')} km.`,
      `The ground as it lies: ${easy} % green or blue, ${lie[2]} % red, ${lie[3] + lie[4]} % black or steeper.`,
      ...(real ? [realClimate(real)] : []),
      start,
    ],
    lie: lieWord(easy),
    empty: lifts.length === 0,
    km: r3(size / 1000),
    n: N,
    lo,
    hi,
    h: b64(new Uint8Array(packed.buffer)),
    coverN: FOREST_N,
    cover: b64(cover),
    lake: lake.rx > 0 ? [u(lake.x), u(lake.z), r3(lake.rx / size), r3(lake.rz / size), Math.round(lake.level * 10) / 10] : null,
    village: [u(world.village.x), u(world.village.z)],
    hamlet: world.hamlet ? [u(world.hamlet.x), u(world.hamlet.z)] : null,
    summit: [u(world.summit.x), u(world.summit.z), top],
    // (every sixth point of the road is plenty at this size)
    road: world.road.flatMap((v, k) => (Math.floor(k / 2) % 6 === 0 || k >= world.road.length - 2 ? [u(v)] : [])),
    lifts,
    runs,
  };
}

const check = process.argv.includes('--check');
const dir = 'public/previews';
if (!check) mkdirSync(dir, { recursive: true });
const index: PreviewIndex = { groups: [] };
let stale = 0;
const put = (file: string, data: unknown): void => {
  const text = JSON.stringify(data) + '\n';
  if (check) {
    const same = existsSync(file) && readFileSync(file, 'utf8') === text;
    if (!same) stale++;
    console.log(`${same ? 'ok   ' : 'STALE'} ${file}`);
  } else {
    writeFileSync(file, text);
    console.log(`${file}  ${(text.length / 1024).toFixed(1)} KB`);
  }
};
const row = (p: Preview): PreviewRow => ({ key: p.key, title: p.title, sub: p.sub, lie: p.lie, empty: p.empty, ...(p.key === String(FIRST[0]) ? { note: 'a good first mountain' } : {}) });

const made: Preview[] = [];
for (const seed of FIRST) {
  if (shapeOf(seed) === 'real') throw new Error(`${seed} is a real place's number`);
  const p = preview(generateWorld(seed), seed, null);
  made.push(p);
  put(`${dir}/${p.key}.json`, p);
}
index.groups.push({ name: 'Generated mountains', note: 'One of each form. Any number makes a mountain: more of them are in the game\u2019s menu.', rows: made.map(row) });
for (const region of REAL_REGIONS) {
  const rows: PreviewRow[] = [];
  for (const map of REAL_MAPS.filter((m) => m.region === region.id)) {
    const buf = readFileSync(`public/maps/${map.id}.bin`);
    setRealGround(map.seed, await parseReal(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer));
    const p = preview(generateWorld(map.seed), map.seed, map);
    rows.push(row(p));
    put(`${dir}/${p.key}.json`, p);
  }
  if (rows.length) index.groups.push({ name: `Real places: ${region.name}`, note: 'Measured ground. Real mountains are steeper than the generated ones.', rows });
}
put(`${dir}/index.json`, index);
if (check) {
  console.log(stale ? `${stale} file(s) no longer match: run the tool without --check` : 'all match');
  process.exit(stale ? 1 : 0);
}
