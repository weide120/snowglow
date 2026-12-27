import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { deflateSync } from 'node:zlib';
import { realGrid } from '../../src/gen/real';
import { D96, Raster, fromGrid, localGrid, readRaster, sample, toGrid, toMercator, utm, utmZone } from './dem';
import { Part, recipe } from './places';

// Makes the map file of a real place for the game (read by src/gen/real.ts):
//   pnpm dlx tsx tools/maps/get.ts   <folder of elevation files> <place>      (fetches what it is made of)
//   pnpm dlx tsx tools/maps/mkmap.ts <folder of elevation files> <place>      (writes public/maps/<place>.bin)
// The playable square (a height every 8 m; its size is the place's own) comes from the finest model
// there is for each point of it; the country round it (16 km each way, a height every 80 m) from
// whatever reaches that far. Heights are kept in tenths of a metre. North is up the map: x runs
// east, z south. More words after the place are taken as points to be found on the map
// (latitude,longitude): where they lie is printed, for siting the village.
//
// The elevation files are not kept in the project. What each place is made of is in places.ts,
// how each kind is fetched in get.ts, whose it is in src/gen/real.ts.
const [dir, id, ...marks] = process.argv.slice(2);
const { map, grid: own, parts } = recipe(id);
const grid = own ?? localGrid(map.at.lon);
const c = toGrid(map.at.lat, map.at.lon, grid);
const N = realGrid(map);
const CELL = 8;
const HALF = ((N - 1) * CELL) / 2;
const OUTER_N = 401;
const OUTER_CELL = 80;
const OUTER_HALF = 16000;

interface Layer {
  part: Part;
  r: Raster;
  /** where a latitude and longitude lie on the model's own grid */
  to(lat: number, lon: number): { x: number; y: number };
}
const zone = utm(utmZone(map.at.lon));
const layers: Layer[] = parts.map((part) => {
  const r = readRaster(`${dir}/${part.file}`);
  const on = part.source === 'bz' || part.source === 'tinitaly' ? utm(32) : part.source === 'usgs' ? zone : part.source === 'arso' ? D96 : null;
  const to = on
    ? (lat: number, lon: number) => {
        const g = toGrid(lat, lon, on);
        return { x: g.e, y: g.n };
      }
    : part.source === 'gsi'
      ? (lat: number, lon: number) => {
          const g = toMercator(lat, lon);
          return { x: g.e, y: g.n };
        }
      : (lat: number, lon: number) => ({ x: lon, y: lat });
  return { part, r, to };
});

/** Where a point of the map lies in the world. */
const world = (x: number, z: number): { lat: number; lon: number } => fromGrid(c.e + x, c.n - z, grid);

/**
 * Height at a point of the map, as the mean over a square `size` across, from the finest part
 * that has it: a few points across the square, each between the four nearest heights of the model.
 */
const heightAt = (x: number, z: number, size: number): { h: number; from: number } => {
  const p0 = world(x, z);
  const px = world(x + size, z);
  const pz = world(x, z + size);
  for (let q = 0; q < layers.length; q++) {
    const l = layers[q];
    const m0 = l.to(p0.lat, p0.lon);
    const mx = l.to(px.lat, px.lon);
    const mz = l.to(pz.lat, pz.lon);
    const k = Math.min(8, Math.max(1, Math.round(size / l.part.res)));
    let s = 0;
    let n = 0;
    for (let b = 0; b < k; b++) {
      for (let a = 0; a < k; a++) {
        const fa = (a + 0.5) / k - 0.5;
        const fb = (b + 0.5) / k - 0.5;
        const v = sample(l.r, m0.x + (mx.x - m0.x) * fa + (mz.x - m0.x) * fb, m0.y + (mx.y - m0.y) * fa + (mz.y - m0.y) * fb);
        if (v === v) {
          s += v;
          n++;
        }
      }
    }
    if (n * 2 >= k * k) return { h: s / n, from: q };
  }
  return { h: NaN, from: layers.length };
};

const inner = new Float32Array(N * N);
const from = new Uint8Array(N * N);
const used = new Array(layers.length + 1).fill(0);
let missing = 0;
for (let j = 0; j < N; j++) {
  for (let i = 0; i < N; i++) {
    const got = heightAt(i * CELL - HALF, j * CELL - HALF, CELL);
    inner[j * N + i] = got.h;
    from[j * N + i] = got.from;
    used[got.from]++;
    if (!(got.h === got.h)) missing++;
  }
}

// Where a finer model ends against a coarser one (a border between two countries' surveys), the two
// seldom agree to the metre: over the last 120 m of the finer one the height goes over to what the
// coarser one says, where that one reaches under it, so that no step stands along the line.
const FEATHER = 120;
{
  const reach = Math.ceil(FEATHER / CELL);
  const dist = new Float32Array(N * N).fill(1e9);
  // (pieces of one model, asked for in quarters, are one model here)
  const first = layers.map((l) => layers.findIndex((o) => o.part.source === l.part.source && o.part.res === l.part.res));
  const model = new Uint8Array(N * N);
  for (let k = 0; k < N * N; k++) model[k] = from[k] < layers.length ? first[from[k]] : layers.length;
  // distance of every point to the nearest point taken from a coarser model than its own (two sweeps)
  const coarser = (k: number, me: number): boolean => model[k] > me;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      const me = model[k];
      let d = 1e9;
      if ((i > 0 && coarser(k - 1, me)) || (j > 0 && coarser(k - N, me)) || (i < N - 1 && coarser(k + 1, me)) || (j < N - 1 && coarser(k + N, me))) d = 1;
      dist[k] = d;
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let jj = 0; jj < N; jj++) {
      for (let ii = 0; ii < N; ii++) {
        const i = pass ? N - 1 - ii : ii;
        const j = pass ? N - 1 - jj : jj;
        const k = j * N + i;
        const s = pass ? 1 : -1;
        const a = i + s >= 0 && i + s < N && model[k + s] === model[k] ? dist[k + s] + 1 : 1e9;
        const b = j + s >= 0 && j + s < N && model[k + s * N] === model[k] ? dist[k + s * N] + 1 : 1e9;
        const e = i + s >= 0 && i + s < N && j + s >= 0 && j + s < N && model[k + s * N + s] === model[k] ? dist[k + s * N + s] + 1.414 : 1e9;
        const f = i - s >= 0 && i - s < N && j + s >= 0 && j + s < N && model[k + s * N - s] === model[k] ? dist[k + s * N - s] + 1.414 : 1e9;
        dist[k] = Math.min(dist[k], a, b, e, f);
      }
    }
  }
  let eased = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      if (dist[k] > reach || from[k] >= layers.length - 1) continue;
      // what the next part that has this point says
      const p0 = world(i * CELL - HALF, j * CELL - HALF);
      let other = NaN;
      for (let q = from[k] + 1; q < layers.length && !(other === other); q++) {
        if (first[q] === model[k]) continue;
        const m = layers[q].to(p0.lat, p0.lon);
        other = sample(layers[q].r, m.x, m.y);
      }
      if (!(other === other)) continue;
      const t = dist[k] / reach;
      const w = t * t * (3 - 2 * t);
      inner[k] = inner[k] * w + other * (1 - w);
      eased++;
    }
  }
  if (eased) console.log(`eased ${eased} points along the lines where one model ends against another`);
}

const outer = new Float32Array(OUTER_N * OUTER_N);
let far = 0;
for (let j = 0; j < OUTER_N; j++) {
  for (let i = 0; i < OUTER_N; i++) {
    const { h } = heightAt(i * OUTER_CELL - OUTER_HALF, j * OUTER_CELL - OUTER_HALF, OUTER_CELL);
    if (!(h === h)) far++;
    outer[j * OUTER_N + i] = h;
  }
}
// a point of the far country with no data takes the nearest height along its row (the edge of a tile)
for (let j = 0; j < OUTER_N; j++) {
  let last = NaN;
  for (let i = 0; i < OUTER_N; i++) {
    if (outer[j * OUTER_N + i] === outer[j * OUTER_N + i]) last = outer[j * OUTER_N + i];
    else if (last === last) outer[j * OUTER_N + i] = last;
  }
  for (let i = OUTER_N - 1; i >= 0; i--) {
    if (outer[j * OUTER_N + i] === outer[j * OUTER_N + i]) last = outer[j * OUTER_N + i];
    else outer[j * OUTER_N + i] = last === last ? last : 0;
  }
}

// The file: see parseReal in src/gen/real.ts.
const count = N * N + OUTER_N * OUTER_N;
const packed = new Uint8Array(count * 2);
let lo = Infinity;
let hi = -Infinity;
const pack = (src: Float32Array, at: number, side: number, range: boolean): void => {
  const row = new Int32Array(side);
  const above = new Int32Array(side);
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const h = src[j * side + i];
      const v = Math.round(Math.max(0, h === h ? h : 0) * 10) & 0xffff;
      if (range && h < lo) lo = h;
      if (range && h > hi) hi = h;
      row[i] = v;
      const told = (i ? row[i - 1] : 0) + (j ? above[i] : 0) - (i && j ? above[i - 1] : 0);
      const diff = ((v - told) << 16) >> 16;
      const zig = ((diff << 1) ^ (diff >> 31)) & 0xffff;
      packed[at + j * side + i] = zig & 255;
      packed[count + at + j * side + i] = zig >> 8;
    }
    above.set(row);
  }
};
pack(inner, 0, N, true);
pack(outer, N * N, OUTER_N, false);
const body = deflateSync(packed, { level: 9 });
const head = Buffer.alloc(12);
head.write('ALPM', 0, 'latin1');
head.writeUInt16LE(2, 4);
head.writeUInt16LE(N, 6);
head.writeUInt16LE(OUTER_N, 8);
head.writeUInt16LE(OUTER_CELL, 10);
const outPath = `public/maps/${id}.bin`;
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, Buffer.concat([head, body]));
console.log(
  `${id}: a square of ${(HALF * 2) / 1000} km, ${Math.round(lo)}..${Math.round(hi)} m; from ${layers
    .map((l, q) => `${l.part.file} ${((used[q] / (N * N)) * 100).toFixed(1)} %`)
    .join(', ')}; without data: ${missing} points in the square, ${far} in the far country`,
);
console.log('written', outPath, 12 + body.length, 'bytes');
for (const m of marks) {
  const [la, lo2] = m.split(',').map(Number);
  const g = toGrid(la, lo2, grid);
  const x = g.e - c.e;
  const z = c.n - g.n;
  const i = Math.round((x + HALF) / CELL);
  const j = Math.round((z + HALF) / CELL);
  console.log(`at ${m}: x ${Math.round(x)}, z ${Math.round(z)}${i >= 0 && j >= 0 && i < N && j < N ? `, ${Math.round(inner[j * N + i])} m` : ' (outside the square)'}`);
}
