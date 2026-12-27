import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

// Reading elevation files without any package: GeoTIFF as the elevation services and the Copernicus
// tiles give it (plain or deflated, in strips or tiles, 32-bit float or 16-bit whole numbers), PNG
// tiles (the Japanese elevation tiles), and a plain grid of this tool's own for what it has put together.

export interface Raster {
  w: number;
  h: number;
  /** heights row by row from the top (north) */
  data: Float32Array;
  /** model coordinates of the top-left corner of the top-left pixel, and the size of a pixel */
  x0: number;
  y0: number;
  dx: number;
  dy: number;
  nodata: number;
}

export function readTiff(path: string): Raster {
  const buf = readFileSync(path);
  const le = buf[0] === 0x49;
  const u16 = (o: number) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o: number) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const f64 = (o: number) => (le ? buf.readDoubleLE(o) : buf.readDoubleBE(o));
  if (u16(2) !== 42) throw new Error('not a classic TIFF: ' + path);
  const ifd = u32(4);
  const count = u16(ifd);
  const tags = new Map<number, number[] | string>();
  const sizes: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 12: 8 };
  for (let i = 0; i < count; i++) {
    const o = ifd + 2 + i * 12;
    const tag = u16(o);
    const type = u16(o + 2);
    const n = u32(o + 4);
    const size = sizes[type];
    if (!size) continue;
    const at = size * n <= 4 ? o + 8 : u32(o + 8);
    if (type === 2) {
      tags.set(tag, buf.toString('latin1', at, at + n).replace(/\0+$/, ''));
      continue;
    }
    const vals: number[] = [];
    for (let k = 0; k < n; k++) vals.push(type === 1 ? buf[at + k] : type === 3 ? u16(at + k * 2) : type === 4 ? u32(at + k * 4) : type === 12 ? f64(at + k * 8) : u32(at + k * 8) / u32(at + k * 8 + 4));
    tags.set(tag, vals);
  }
  const num = (tag: number, def?: number): number => {
    const v = tags.get(tag);
    if (v === undefined || typeof v === 'string') {
      if (def === undefined) throw new Error('tag ' + tag + ' missing in ' + path);
      return def;
    }
    return v[0];
  };
  const arr = (tag: number): number[] => (tags.get(tag) as number[]) ?? [];
  const w = num(256);
  const h = num(257);
  const bits = num(258);
  const compression = num(259, 1);
  const predictor = num(317, 1);
  const format = num(339, 1);
  const bytes = bits / 8;
  const tiled = tags.has(322);
  const bw = tiled ? num(322) : w;
  const bh = tiled ? num(323) : num(278, h);
  const offsets = arr(tiled ? 324 : 273);
  const counts = arr(tiled ? 325 : 279);
  const across = Math.ceil(w / bw);
  const data = new Float32Array(w * h);
  const row = new Uint8Array(bw * bytes);
  const dv = new DataView(row.buffer);
  for (let b = 0; b < offsets.length; b++) {
    let raw: Uint8Array = buf.subarray(offsets[b], offsets[b] + counts[b]);
    if (compression === 8 || compression === 32946) raw = inflateSync(raw);
    else if (compression !== 1) throw new Error('compression ' + compression + ' not read');
    const bx = (b % across) * bw;
    const by = Math.floor(b / across) * bh;
    for (let j = 0; j < bh && by + j < h; j++) {
      const src = raw.subarray(j * bw * bytes, (j + 1) * bw * bytes);
      if (predictor === 3) {
        // floating point predictor: the bytes of a row are stored most significant first, plane by plane, as differences
        let prev = 0;
        for (let k = 0; k < src.length; k++) {
          prev = (prev + src[k]) & 255;
          const p = k % bw;
          const plane = (k - p) / bw;
          row[p * bytes + plane] = prev;
        }
        for (let i = 0; i < bw && bx + i < w; i++) data[(by + j) * w + bx + i] = dv.getFloat32(i * 4, false);
      } else {
        if (predictor === 2) throw new Error('predictor 2 not read');
        row.set(src);
        for (let i = 0; i < bw && bx + i < w; i++) {
          data[(by + j) * w + bx + i] = format === 3 ? dv.getFloat32(i * 4, le) : format === 2 ? dv.getInt16(i * 2, le) : dv.getUint16(i * 2, le);
        }
      }
    }
  }
  let x0: number;
  let y0: number;
  let dx: number;
  let dy: number;
  if (tags.has(34264)) {
    const m = arr(34264);
    dx = m[0];
    x0 = m[3];
    dy = m[5];
    y0 = m[7];
  } else {
    const s = arr(33550);
    const t = arr(33922);
    dx = s[0];
    dy = -s[1];
    x0 = t[3] - t[0] * dx;
    y0 = t[4] - t[1] * dy;
  }
  const nd = tags.get(42113);
  return { w, h, data, x0, y0, dx, dy, nodata: typeof nd === 'string' ? Number(nd) : -9999 };
}

/** Height at model coordinates, between the four nearest pixels; NaN outside or where the data has none. */
export function sample(r: Raster, x: number, y: number): number {
  const fx = (x - r.x0) / r.dx - 0.5;
  const fy = (y - r.y0) / r.dy - 0.5;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  if (i < 0 || j < 0 || i >= r.w - 1 || j >= r.h - 1) return NaN;
  const tx = fx - i;
  const ty = fy - j;
  const k = j * r.w + i;
  const a = r.data[k];
  const b = r.data[k + 1];
  const c = r.data[k + r.w];
  const d = r.data[k + r.w + 1];
  if (a === r.nodata || b === r.nodata || c === r.nodata || d === r.nodata || !(a > -500) || !(b > -500) || !(c > -500) || !(d > -500)) return NaN;
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

/** Mean height over a square of the model, `size` across, from every pixel inside it. */
export function mean(r: Raster, x: number, y: number, size: number): number {
  const steps = Math.max(1, Math.round(size / Math.abs(r.dx)));
  let s = 0;
  let n = 0;
  for (let q = 0; q < steps; q++) {
    for (let p = 0; p < steps; p++) {
      const v = sample(r, x + ((p + 0.5) / steps - 0.5) * size, y + ((q + 0.5) / steps - 0.5) * size);
      if (v === v) {
        s += v;
        n++;
      }
    }
  }
  return n ? s / n : NaN;
}

// ---------- map grids: latitude and longitude to metres east and north (transverse Mercator, ETRS89) ----------
const A_ = 6378137;
const F_ = 1 / 298.257222101;
/** A map grid: its middle line (degrees east), the scale along it, and what is added to east and north. */
export interface Grid {
  lon0: number;
  k0: number;
  fe: number;
  fn: number;
}
/** The world-wide grid zones (UTM): six degrees wide, zone 32 has its middle line at 9 degrees east. */
export const utm = (zone: number): Grid => ({ lon0: zone * 6 - 183, k0: 0.9996, fe: 500000, fn: 0 });
export const utmZone = (lon: number): number => Math.floor((lon + 180) / 6) + 1;
/** Slovenia's grid (D96/TM). */
export const D96: Grid = { lon0: 15, k0: 0.9999, fe: 500000, fn: -5000000 };
/** A grid of a place's own: true to scale and north at its middle. */
export const localGrid = (lon: number): Grid => ({ lon0: lon, k0: 1, fe: 0, fn: 0 });
const N_ = F_ / (2 - F_);
const AA = (A_ / (1 + N_)) * (1 + (N_ * N_) / 4 + N_ ** 4 / 64);
const AL = [0, N_ / 2 - (2 * N_ * N_) / 3 + (5 * N_ ** 3) / 16, (13 * N_ * N_) / 48 - (3 * N_ ** 3) / 5, (61 * N_ ** 3) / 240];
const BE = [0, N_ / 2 - (2 * N_ * N_) / 3 + (37 * N_ ** 3) / 96, (N_ * N_) / 48 + N_ ** 3 / 15, (17 * N_ ** 3) / 480];
const DE = [0, 2 * N_ - (2 * N_ * N_) / 3 - 2 * N_ ** 3, (7 * N_ * N_) / 3 - (8 * N_ ** 3) / 5, (56 * N_ ** 3) / 15];

/** Latitude and longitude (degrees) to east and north (m) on a grid. */
export function toGrid(lat: number, lon: number, g: Grid): { e: number; n: number } {
  const phi = (lat * Math.PI) / 180;
  const lam = ((lon - g.lon0) * Math.PI) / 180;
  const c = (2 * Math.sqrt(N_)) / (1 + N_);
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - c * Math.atanh(c * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(lam));
  const eta = Math.atanh(Math.sin(lam) / Math.sqrt(1 + t * t));
  let e = eta;
  let n = xi;
  for (let j = 1; j <= 3; j++) {
    e += AL[j] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
    n += AL[j] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
  }
  return { e: g.fe + g.k0 * AA * e, n: g.fn + g.k0 * AA * n };
}

/** East and north (m) back to latitude and longitude (degrees). */
export function fromGrid(e: number, n: number, g: Grid): { lat: number; lon: number } {
  const xi = (n - g.fn) / (g.k0 * AA);
  const eta = (e - g.fe) / (g.k0 * AA);
  let xi2 = xi;
  let eta2 = eta;
  for (let j = 1; j <= 3; j++) {
    xi2 -= BE[j] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    eta2 -= BE[j] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
  }
  const chi = Math.asin(Math.sin(xi2) / Math.cosh(eta2));
  let phi = chi;
  for (let j = 1; j <= 3; j++) phi += DE[j] * Math.sin(2 * j * chi);
  return { lat: (phi * 180) / Math.PI, lon: g.lon0 + (Math.atan2(Math.sinh(eta2), Math.cos(xi2)) * 180) / Math.PI };
}

// ---------- the web's map tiles: latitude and longitude to metres on the Mercator map they are cut from ----------
const MERC = 6378137;
export const MERC_HALF = Math.PI * MERC;
export function toMercator(lat: number, lon: number): { e: number; n: number } {
  return { e: (lon * Math.PI * MERC) / 180, n: MERC * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) };
}

// ---------- PNG (eight bits, red green blue, with or without alpha; not interlaced) ----------
export function readPng(buf: Buffer): { w: number; h: number; rgb: Uint8Array } {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG');
  let o = 8;
  let w = 0;
  let h = 0;
  let ch = 3;
  const parts: Buffer[] = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString('latin1', o + 4, o + 8);
    if (type === 'IHDR') {
      w = buf.readUInt32BE(o + 8);
      h = buf.readUInt32BE(o + 12);
      const depth = buf[o + 16];
      const colour = buf[o + 17];
      if (depth !== 8 || (colour !== 2 && colour !== 6) || buf[o + 20] !== 0) throw new Error(`PNG of a kind not read: depth ${depth}, colour ${colour}`);
      ch = colour === 6 ? 4 : 3;
    } else if (type === 'IDAT') parts.push(buf.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const stride = w * ch;
  const rgb = new Uint8Array(w * h * 3);
  const cur = new Uint8Array(stride);
  const prev = new Uint8Array(stride);
  for (let j = 0; j < h; j++) {
    const f = raw[j * (stride + 1)];
    const line = raw.subarray(j * (stride + 1) + 1, (j + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= ch ? cur[i - ch] : 0;
      const b = prev[i];
      const c = i >= ch ? prev[i - ch] : 0;
      let v = line[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = v & 255;
    }
    for (let i = 0; i < w; i++) {
      rgb[(j * w + i) * 3] = cur[i * ch];
      rgb[(j * w + i) * 3 + 1] = cur[i * ch + 1];
      rgb[(j * w + i) * 3 + 2] = cur[i * ch + 2];
    }
    prev.set(cur);
  }
  return { w, h, rgb };
}

// ---------- this tool's own grid file: the heights as 32-bit floats, and beside it a few lines saying where they lie ----------
export function writeGrid(path: string, r: Raster): void {
  writeFileSync(path, Buffer.from(r.data.buffer, r.data.byteOffset, r.data.byteLength));
  writeFileSync(path + '.json', JSON.stringify({ w: r.w, h: r.h, x0: r.x0, y0: r.y0, dx: r.dx, dy: r.dy, nodata: r.nodata }));
}
export function readGrid(path: string): Raster {
  const head = JSON.parse(readFileSync(path + '.json', 'utf8'));
  const b = readFileSync(path);
  return { ...head, data: new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4) };
}
/** An elevation file of either kind. */
export const readRaster = (path: string): Raster => (existsSync(path + '.json') ? readGrid(path) : readTiff(path));
