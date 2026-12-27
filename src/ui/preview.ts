/**
 * The small map of a mountain on the first screen. What it is drawn from is made ahead of time by
 * tools/maps/previews.ts and kept in public/previews/: the ground on a coarse grid, where forest
 * and water lie, the village, and the lifts and runs a new game begins with.
 */
export interface Preview {
  /** its name in the list and in the address: a number, or a real place's name */
  key: string;
  title: string;
  sub: string;
  about: string;
  facts: string[];
  /** how steep it is as a whole: gentle, mixed, steep */
  lie: string;
  /** nothing stands on it yet */
  empty: boolean;
  /** the side of the square, km */
  km: number;
  /** points along a side of the height grid; the lowest and the highest of them, m; the heights between those two as 16-bit numbers, low byte first, base64 */
  n: number;
  lo: number;
  hi: number;
  h: string;
  /** cells along a side of the forest grid; a byte each, base64: the share of the cell that is wooded, 0 to 255 */
  coverN: number;
  cover: string;
  /** the lake, where there is one: its middle and half-widths as shares of the square, and the level of its water, m */
  lake: [number, number, number, number, number] | null;
  /** places, as shares of the square from its north-west corner */
  village: [number, number];
  hamlet: [number, number] | null;
  /** (and its altitude, m) */
  summit: [number, number, number];
  road: number[];
  lifts: { kind: string; pts: number[] }[];
  /** `cls`: 0 green to 3 black */
  runs: { cls: number; pts: number[] }[];
}
export interface PreviewRow {
  key: string;
  title: string;
  sub: string;
  lie: string;
  empty: boolean;
  note?: string;
}
export interface PreviewIndex {
  groups: { name: string; note: string; rows: PreviewRow[] }[];
}

/** How steep a mountain is as a whole, in a word, from the share of its ground that is green or blue as it lies (the marks of `realLie`). */
export const lieWord = (easy: number): string => (easy >= 45 ? 'gentle' : easy >= 25 ? 'mixed' : 'steep');

export const RUN_INK = ['#2f9e55', '#2d6fd6', '#d63c3c', '#1d222b'];

const bytesOf = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Draw a mountain's map on a square canvas: relief lit from the north-west, contours every 100 m, forest, water, then the road, the runs and the lifts. */
export function drawPreview(canvas: HTMLCanvasElement, p: Preview): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const side = Math.max(240, Math.round((canvas.clientWidth || 420) * dpr));
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // the ground and its fall, on the grid
  const n = p.n;
  const raw = bytesOf(p.h);
  const hs = new Float32Array(n * n);
  for (let k = 0; k < n * n; k++) hs[k] = p.lo + ((raw[k * 2] | (raw[k * 2 + 1] << 8)) / 65535) * (p.hi - p.lo);
  const cellM = (p.km * 1000) / (n - 1);
  const gx = new Float32Array(n * n);
  const gz = new Float32Array(n * n);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const i0 = Math.max(0, i - 1);
      const i1 = Math.min(n - 1, i + 1);
      const j0 = Math.max(0, j - 1);
      const j1 = Math.min(n - 1, j + 1);
      gx[j * n + i] = (hs[j * n + i1] - hs[j * n + i0]) / ((i1 - i0) * cellM);
      gz[j * n + i] = (hs[j1 * n + i] - hs[j0 * n + i]) / ((j1 - j0) * cellM);
    }
  }
  const cover = bytesOf(p.cover);
  const cn = p.coverN;
  const lake = p.lake;
  const forestAt = (ci: number, cj: number): number => {
    return cover[Math.min(cn - 1, Math.max(0, cj)) * cn + Math.min(cn - 1, Math.max(0, ci))] / 255;
  };

  // light from the north-west, a little above half way up
  const L = [-0.5, 0.72, -0.48];
  const ll = Math.hypot(L[0], L[1], L[2]);
  const img = ctx.createImageData(side, side);
  const out = img.data;
  const above = new Int32Array(side);
  for (let py = 0; py < side; py++) {
    const fy = ((py + 0.5) / side) * (n - 1);
    const j0 = Math.min(n - 2, Math.floor(fy));
    const ty = fy - j0;
    const cy = ((py + 0.5) / side) * cn - 0.5;
    const cj = Math.floor(cy);
    const tcy = cy - cj;
    let before = 0;
    for (let px = 0; px < side; px++) {
      const fx = ((px + 0.5) / side) * (n - 1);
      const i0 = Math.min(n - 2, Math.floor(fx));
      const tx = fx - i0;
      const k = j0 * n + i0;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      const h = hs[k] * w00 + hs[k + 1] * w10 + hs[k + n] * w01 + hs[k + n + 1] * w11;
      const sx = gx[k] * w00 + gx[k + 1] * w10 + gx[k + n] * w01 + gx[k + n + 1] * w11;
      const sz = gz[k] * w00 + gz[k + 1] * w10 + gz[k + n] * w01 + gz[k + n + 1] * w11;
      const slope = Math.hypot(sx, sz);
      const lit = Math.max(0, (-sx * L[0] + L[1] - sz * L[2]) / (ll * Math.sqrt(1 + slope * slope)));
      const t = smooth(0.3, 0.98, lit);
      // snow: blue in the shade, white in the sun
      let r = 148 + (255 - 148) * t;
      let g = 168 + (253 - 168) * t;
      let b = 206 + (249 - 206) * t;
      // rock where it is too steep to hold snow
      const rock = smooth(0.75, 1.15, slope);
      if (rock > 0) {
        const d = 0.55 + 0.6 * t;
        r += (132 * d - r) * rock;
        g += (124 * d - g) * rock;
        b += (120 * d - b) * rock;
      }
      // forest, darker on the shaded side
      const cx = ((px + 0.5) / side) * cn - 0.5;
      const ci = Math.floor(cx);
      const tcx = cx - ci;
      const share = forestAt(ci, cj) * (1 - tcx) * (1 - tcy) + forestAt(ci + 1, cj) * tcx * (1 - tcy) + forestAt(ci, cj + 1) * (1 - tcx) * tcy + forestAt(ci + 1, cj + 1) * tcx * tcy;
      // (its edge where half a cell is wooded: a clean line, a little soft)
      const f = smooth(0.34, 0.52, share);
      if (f > 0) {
        const d = 0.6 + 0.55 * t;
        const a = 0.9 * f * (1 - rock);
        r += (52 * d - r) * a;
        g += (92 * d - g) * a;
        b += (70 * d - b) * a;
      }
      // contours every 100 m, the fifth a little stronger
      const band = Math.floor(h / 100);
      if (px > 0 && py > 0 && (band !== before || band !== above[px])) {
        const strong = Math.max(band, before, above[px]) % 5 === 0;
        const dim = strong ? 0.8 : 0.9;
        r *= dim;
        g *= dim;
        b *= dim;
      }
      before = band;
      above[px] = band;
      // water lies flat over all of it
      if (lake) {
        const wet = smooth(lake[4] + 1.5, lake[4] - 0.5, h) * (((px + 0.5) / side - lake[0]) ** 2 / (lake[2] * lake[2]) + ((py + 0.5) / side - lake[1]) ** 2 / (lake[3] * lake[3]) < 1.7 ? 1 : 0);
        r += (112 - r) * wet;
        g += (164 - g) * wet;
        b += (212 - b) * wet;
      }
      const o = (py * side + px) * 4;
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const s = side;
  const line = (pts: number[], width: number, ink: string): void => {
    if (pts.length < 4) return;
    ctx.beginPath();
    ctx.moveTo(pts[0] * s, pts[1] * s);
    for (let k = 2; k < pts.length; k += 2) ctx.lineTo(pts[k] * s, pts[k + 1] * s);
    ctx.lineWidth = width * dpr;
    ctx.strokeStyle = ink;
    ctx.stroke();
  };
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // the valley road
  line(p.road, 3.2, 'rgba(255,255,255,0.85)');
  line(p.road, 1.6, '#7a7f8a');
  // runs: white underneath, so that they read on forest and on snow
  for (const run of p.runs) line(run.pts, 5.2, 'rgba(255,255,255,0.92)');
  for (const run of p.runs) line(run.pts, 3, RUN_INK[run.cls] ?? RUN_INK[3]);
  // lifts: a dark line with a mark at each station
  for (const lift of p.lifts) {
    line(lift.pts, 3.4, 'rgba(255,255,255,0.9)');
    line(lift.pts, 1.5, '#161b26');
    for (let k = 0; k < lift.pts.length; k += 2) {
      ctx.fillStyle = '#161b26';
      ctx.fillRect(lift.pts[k] * s - 2.6 * dpr, lift.pts[k + 1] * s - 2.6 * dpr, 5.2 * dpr, 5.2 * dpr);
    }
  }

  // names: the village, the old village on the mountain, the top
  ctx.font = `600 ${11 * dpr}px ui-rounded, "SF Pro Rounded", "Avenir Next", "Segoe UI", system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  const label = (text: string, x: number, y: number): void => {
    const w = ctx.measureText(text).width;
    // keep it on the map
    const left = x + 9 * dpr + w > s - 4 * dpr ? x - 9 * dpr - w : x + 9 * dpr;
    ctx.lineWidth = 3.5 * dpr;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.strokeText(text, left, y);
    ctx.fillStyle = '#1b2230';
    ctx.fillText(text, left, y);
  };
  const dot = (x: number, y: number, ink: string): void => {
    ctx.beginPath();
    ctx.arc(x, y, 4.6 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 3 * dpr, 0, Math.PI * 2);
    ctx.fillStyle = ink;
    ctx.fill();
  };
  {
    const [x, y] = [p.summit[0] * s, p.summit[1] * s];
    ctx.beginPath();
    ctx.moveTo(x, y - 6 * dpr);
    ctx.lineTo(x + 5.5 * dpr, y + 4 * dpr);
    ctx.lineTo(x - 5.5 * dpr, y + 4 * dpr);
    ctx.closePath();
    ctx.lineWidth = 2.4 * dpr;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.fillStyle = '#1b2230';
    ctx.fill();
    label(`${p.summit[2].toLocaleString('en-US')} m`, x, y);
  }
  if (p.hamlet) {
    dot(p.hamlet[0] * s, p.hamlet[1] * s, '#b0432f');
    label('The old village', p.hamlet[0] * s, p.hamlet[1] * s);
    dot(p.village[0] * s, p.village[1] * s, '#566070');
    label('The valley road', p.village[0] * s, p.village[1] * s);
  } else {
    dot(p.village[0] * s, p.village[1] * s, '#b0432f');
    label('Village', p.village[0] * s, p.village[1] * s);
  }

  // a kilometre, for scale: in the first corner that has no name in it
  const km = s / p.km;
  const wide = km + 44 * dpr;
  const named = [p.summit, p.village, ...(p.hamlet ? [p.hamlet] : [])].map((m) => [m[0] * s, m[1] * s]);
  const clear = (left: boolean, low: boolean): boolean =>
    named.every(([mx, my]) => !((left ? mx < wide + 120 * dpr : mx > s - wide - 120 * dpr) && (low ? my > s - 46 * dpr : my < 46 * dpr)));
  const corners: [boolean, boolean][] = [[true, true], [false, true], [true, false], [false, false]];
  const [left, low] = corners.find(([l, w]) => clear(l, w)) ?? corners[0];
  const x0 = left ? 12 * dpr : s - 12 * dpr - wide;
  const y0 = low ? s - 14 * dpr : 24 * dpr;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(x0, y0 - 4 * dpr);
  ctx.lineTo(x0, y0);
  ctx.lineTo(x0 + km, y0);
  ctx.lineTo(x0 + km, y0 - 4 * dpr);
  ctx.lineWidth = 4 * dpr;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.stroke();
  ctx.lineWidth = 1.6 * dpr;
  ctx.strokeStyle = '#1b2230';
  ctx.stroke();
  ctx.lineWidth = 3.5 * dpr;
  ctx.strokeStyle = 'rgba(255,255,255,0.92)';
  ctx.strokeText('1 km', x0 + km + 7 * dpr, y0 - 2 * dpr);
  ctx.fillStyle = '#1b2230';
  ctx.fillText('1 km', x0 + km + 7 * dpr, y0 - 2 * dpr);
}
