import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { D96, Grid, MERC_HALF, Raster, readPng, toGrid, toMercator, utm, utmZone, writeGrid } from './dem';
import { Part, recipe } from './places';

// Fetches the open elevation data a real place is made of, into a folder outside the project:
//   pnpm dlx tsx tools/maps/get.ts <folder of elevation files> <place>
// A file that is already there is left alone. Every address asked is printed, with what came back.
// Whose data, and on what terms: SOURCES in src/gen/real.ts and public/credits.txt.
const [dir, id] = process.argv.slice(2);
const { map, parts } = recipe(id);
const { lat, lon } = map.at;

const save = (path: string, data: Uint8Array): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
/** What an address gives; null where there is nothing (a square across the border, a tile of open sea). A line that drops is tried again. */
const ask = async (url: string): Promise<Uint8Array | null> => {
  for (let go = 0; ; go++) {
    try {
      const res = await fetch(url);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error('answer ' + res.status);
      return new Uint8Array(await res.arrayBuffer());
    } catch (e) {
      if (go >= 4) throw e;
      await pause(2000 * (go + 1));
    }
  }
};
const mb = (n: number): string => (n / 1e6).toFixed(1) + ' MB';
/** The window of a model's own grid that holds the square, however the two are turned to each other. */
const windowOn = (g: Grid, half: number, tight = false): { e0: number; e1: number; n0: number; n1: number } => {
  const c = toGrid(lat, lon, g);
  const reach = Math.ceil(tight ? half * 1.025 + 10 : half * 1.08 + 60);
  return { e0: Math.round(c.e - reach), e1: Math.round(c.e + reach), n0: Math.round(c.n - reach), n1: Math.round(c.n + reach) };
};

/** A web coverage service (South Tyrol, TINITALY): a window of the model on its own grid, zone 32. */
async function coverage(p: Part, base: string, native: number): Promise<void> {
  const w = p.window ? { e0: p.window[0], e1: p.window[1], n0: p.window[2], n1: p.window[3] } : windowOn(utm(32), p.half);
  const url = `${base}&format=image/tiff&subset=E(${w.e0},${w.e1})&subset=N(${w.n0},${w.n1})` + (p.res !== native ? `&scalefactor=${native / p.res}` : '');
  console.log(url);
  const data = await ask(url);
  if (!data || data[0] === 0x3c) throw new Error('the service gave no picture: ' + (data ? Buffer.from(data).toString('utf8', 0, 300) : 'no answer'));
  save(`${dir}/${p.file}`, data);
  console.log(`  ${mb(data.length)} -> ${p.file}`);
}

/** The United States' national model (USGS 3DEP), cut and resampled by its service on the grid zone the place lies in. */
async function usgs(p: Part): Promise<void> {
  const zone = utmZone(lon);
  const w = windowOn(utm(zone), p.half);
  const px = Math.round((w.e1 - w.e0) / p.res);
  const url = `https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?bbox=${w.e0},${w.n0},${w.e1},${w.n1}&bboxSR=${26900 + zone}&imageSR=${26900 + zone}&size=${px},${px}&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`;
  console.log(url);
  const data = await ask(url);
  if (!data || data[0] !== 0x49) throw new Error('the service gave no picture: ' + (data ? Buffer.from(data).toString('utf8', 0, 300) : 'no answer'));
  save(`${dir}/${p.file}`, data);
  console.log(`  ${mb(data.length)} -> ${p.file}`);
}

/**
 * Slovenia's laser survey (ARSO): a text file of a million heights for every square kilometre, a
 * metre apart. Each is taken down to 4 m means as it comes and not kept; where a square has no
 * file (across the border) the grid stays empty.
 */
async function arso(p: Part): Promise<void> {
  // (every square kilometre is 27 MB to read: no more of them than the playable square touches)
  const w = windowOn(D96, p.half, true);
  const k0 = Math.floor(w.e0 / 1000);
  const k1 = Math.floor(w.e1 / 1000);
  const m0 = Math.floor(w.n0 / 1000);
  const m1 = Math.floor(w.n1 / 1000);
  const step = 4;
  const per = 1000 / step;
  const gw = (k1 - k0 + 1) * per;
  const gh = (m1 - m0 + 1) * per;
  const sum = new Float32Array(gw * gh);
  const cnt = new Uint8Array(gw * gh);
  const top = (m1 + 1) * 1000;
  let got = 0;
  let bytes = 0;
  // (each square's means are kept as they come, and which squares have no file, so that a fetch cut short goes on where it stopped)
  const keep = `${dir}/${dirname(p.file)}/arso_squares`;
  mkdirSync(keep, { recursive: true });
  const nonePath = `${keep}/none.json`;
  const none: string[] = existsSync(nonePath) ? JSON.parse(readFileSync(nonePath, 'utf8')) : [];
  console.log(`https://gis.arso.gov.si/lidar/dmr1/b_37/D96TM/TM1_<east km>_<north km>.asc for east ${k0}..${k1}, north ${m0}..${m1}`);
  for (let m = m0; m <= m1; m++) {
    for (let k = k0; k <= k1; k++) {
      const name = `TM1_${k}_${m}`;
      if (none.includes(name)) continue;
      const i0 = (k - k0) * per;
      const j0 = (m1 - m) * per;
      if (existsSync(`${keep}/${name}.f32`)) {
        const b = readFileSync(`${keep}/${name}.f32`);
        const sq = new Float32Array(b.buffer, b.byteOffset, per * per);
        for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) if (sq[j * per + i] === sq[j * per + i]) (sum[(j0 + j) * gw + i0 + i] = sq[j * per + i] * 16), (cnt[(j0 + j) * gw + i0 + i] = 16);
        got++;
        continue;
      }
      let data: Uint8Array | null = null;
      for (const block of [37, 36]) {
        data = await ask(`https://gis.arso.gov.si/lidar/dmr1/b_${block}/D96TM/TM1_${k}_${m}.asc`);
        if (data) break;
      }
      if (!data) {
        none.push(name);
        writeFileSync(nonePath, JSON.stringify(none));
        continue;
      }
      got++;
      bytes += data.length;
      // lines of east;north;height
      let o = 0;
      const num = (): number => {
        let v = 0;
        let frac = 0;
        let neg = false;
        for (; o < data!.length; o++) {
          const ch = data![o];
          if (ch === 45) neg = true;
          else if (ch === 46) frac = 1;
          else if (ch >= 48 && ch <= 57) {
            v = v * 10 + (ch - 48);
            if (frac) frac *= 10;
          } else break;
        }
        o++;
        return (neg ? -v : v) / (frac || 1);
      };
      while (o < data.length) {
        const e = num();
        const n = num();
        const h = num();
        while (o < data.length && (data[o] === 10 || data[o] === 13)) o++;
        const i = Math.floor((e - k0 * 1000) / step);
        const j = Math.floor((top - 1e-6 - n) / step);
        if (i < 0 || j < 0 || i >= gw || j >= gh || !(h > -100)) continue;
        sum[j * gw + i] += h;
        cnt[j * gw + i]++;
      }
      const sq = new Float32Array(per * per);
      for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) sq[j * per + i] = cnt[(j0 + j) * gw + i0 + i] >= 8 ? sum[(j0 + j) * gw + i0 + i] / cnt[(j0 + j) * gw + i0 + i] : NaN;
      writeFileSync(`${keep}/${name}.f32`, Buffer.from(sq.buffer));
      console.log(`  ${name}: ${mb(data.length)} (${got} squares so far)`);
      await pause(250);
    }
  }
  const data = new Float32Array(gw * gh);
  for (let q = 0; q < data.length; q++) data[q] = cnt[q] >= 8 ? sum[q] / cnt[q] : NaN;
  // (the survey's points stand on whole metres: the mean of sixteen of them lies half a metre short of the middle of its 4 m square)
  const r: Raster = { w: gw, h: gh, data, x0: k0 * 1000 - 0.5, y0: top - 0.5, dx: step, dy: -step, nodata: NaN };
  mkdirSync(dirname(`${dir}/${p.file}`), { recursive: true });
  writeGrid(`${dir}/${p.file}`, r);
  console.log(`  ${got} squares of ${(k1 - k0 + 1) * (m1 - m0 + 1)} had a file; ${mb(bytes)} read, ${mb(data.byteLength)} kept -> ${p.file}`);
}

/**
 * Japan's elevation tiles (GSI): pictures of 256 points a side on the web's Mercator map, a height
 * in the three colours of each point (hundredths of a metre; the sea and what is not surveyed carry
 * a mark of their own and are taken as sea level).
 */
async function gsi(p: Part): Promise<void> {
  const z = p.zoom!;
  const c = toMercator(lat, lon);
  const reach = (p.half * 1.04 + 60) / Math.cos((lat * Math.PI) / 180);
  const tile = (2 * MERC_HALF) / 2 ** z;
  const tx0 = Math.floor((c.e - reach + MERC_HALF) / tile);
  const tx1 = Math.floor((c.e + reach + MERC_HALF) / tile);
  const ty0 = Math.floor((MERC_HALF - (c.n + reach)) / tile);
  const ty1 = Math.floor((MERC_HALF - (c.n - reach)) / tile);
  const gw = (tx1 - tx0 + 1) * 256;
  const gh = (ty1 - ty0 + 1) * 256;
  const data = new Float32Array(gw * gh);
  let bytes = 0;
  let got = 0;
  console.log(`https://cyberjapandata.gsi.go.jp/xyz/dem_png/${z}/<x>/<y>.png for x ${tx0}..${tx1}, y ${ty0}..${ty1}`);
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const raw = await ask(`https://cyberjapandata.gsi.go.jp/xyz/dem_png/${z}/${tx}/${ty}.png`);
      if (!raw) continue; // (all sea)
      got++;
      bytes += raw.length;
      const png = readPng(Buffer.from(raw));
      for (let j = 0; j < 256; j++) {
        for (let i = 0; i < 256; i++) {
          const q = (j * 256 + i) * 3;
          const v = png.rgb[q] * 65536 + png.rgb[q + 1] * 256 + png.rgb[q + 2];
          data[((ty - ty0) * 256 + j) * gw + (tx - tx0) * 256 + i] = v === 8388608 ? 0 : (v > 8388608 ? v - 16777216 : v) * 0.01;
        }
      }
    }
  }
  const px = tile / 256;
  const r: Raster = { w: gw, h: gh, data, x0: tx0 * tile - MERC_HALF, y0: MERC_HALF - ty0 * tile, dx: px, dy: -px, nodata: NaN };
  mkdirSync(dirname(`${dir}/${p.file}`), { recursive: true });
  writeGrid(`${dir}/${p.file}`, r);
  console.log(`  ${got} tiles of ${(tx1 - tx0 + 1) * (ty1 - ty0 + 1)}, ${mb(bytes)} read -> ${p.file}`);
}

async function copernicus(p: Part): Promise<void> {
  const name = `Copernicus_DSM_COG_10_${p.tile}_DEM`;
  const url = `https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`;
  console.log(url);
  const data = await ask(url);
  if (!data) throw new Error('no such tile');
  save(`${dir}/${p.file}`, data);
  console.log(`  ${mb(data.length)} -> ${p.file}`);
}

async function main(): Promise<void> {
for (const p of parts) {
  if (existsSync(`${dir}/${p.file}`)) {
    console.log(`${p.file}: already here`);
    continue;
  }
  if (p.source === 'bz') await coverage(p, 'https://geoservices9.civis.bz.it/geoserver/ows?service=WCS&version=2.0.1&request=GetCoverage&coverageId=p_bz-Elevation__DigitalTerrainModel-2.5m', 2.5);
  else if (p.source === 'tinitaly') await coverage(p, 'https://tinitaly.pi.ingv.it/TINItaly_1_1/wcs?service=WCS&version=2.0.1&request=GetCoverage&coverageId=TINItaly_1_1__tinitaly_dem', 10);
  else if (p.source === 'usgs') await usgs(p);
  else if (p.source === 'arso') await arso(p);
  else if (p.source === 'gsi') await gsi(p);
  else await copernicus(p);
}
}
main().catch((e) => {
  console.error(String(e));
  process.exit(1);
});
