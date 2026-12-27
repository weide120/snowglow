import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { generateWorld } from '../../src/gen/terrain';

// How much of a mountain can be skied, band by band, and a picture of it:
//   pnpm dlx tsx tools/checks/shape.ts 7,8,9 /tmp/out
// Slope is measured over a 40 m baseline, as runs are graded.
const seeds = (process.argv[2] ?? '7').split(',').map(Number);
const outDir = process.argv[3] ?? '';

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf: Uint8Array): number => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type: string, data: Uint8Array): Uint8Array => {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
  return out;
};
const png = (w: number, h: number, rgb: Uint8Array): Uint8Array => {
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w);
  dv.setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

for (const seed of seeds) {
  const t0 = Date.now();
  const w = generateWorld(seed);
  const n = w.grid;
  const half = w.size / 2;
  const relief = w.maxH - w.village.y;
  const slope = new Float32Array(n * n);
  const B = 2.5; // cells: 20 m each way, a 40 m baseline
  const hAt = (i: number, j: number) => w.heightAt(i * w.cell - half, j * w.cell - half);
  for (let j = 3; j < n - 3; j++) for (let i = 3; i < n - 3; i++) slope[j * n + i] = Math.hypot(hAt(i + B, j) - hAt(i - B, j), hAt(i, j + B) - hAt(i, j - B)) / (2 * B * w.cell);
  // bands of the climb from the village to the summit
  const bands = [0, 0.2, 0.4, 0.6, 0.8, 1.01];
  const limits = [0.15, 0.25, 0.4, 0.6];
  const rows: string[] = [];
  let skiHigh = 0;
  let allHigh = 0;
  for (let b = 0; b < bands.length - 1; b++) {
    const cnt = [0, 0, 0, 0, 0];
    let tot = 0;
    for (let j = 40; j < n - 40; j++) {
      for (let i = 40; i < n - 40; i++) {
        const rel = (w.heights[j * n + i] - w.village.y) / relief;
        if (rel < bands[b] || rel >= bands[b + 1]) continue;
        const s = slope[j * n + i];
        cnt[s < limits[0] ? 0 : s < limits[1] ? 1 : s < limits[2] ? 2 : s < limits[3] ? 3 : 4]++;
        tot++;
      }
    }
    if (b >= 2) {
      skiHigh += cnt[0] + cnt[1] + cnt[2];
      allHigh += tot;
    }
    const km2 = (tot * w.cell * w.cell) / 1e6;
    rows.push(`   ${Math.round(w.village.y + bands[b] * relief)}–${Math.round(w.village.y + Math.min(1, bands[b + 1]) * relief)} m: ${km2.toFixed(1).padStart(5)} km² | green ${Math.round((cnt[0] / tot) * 100)}% blue ${Math.round((cnt[1] / tot) * 100)}% red ${Math.round((cnt[2] / tot) * 100)}% black ${Math.round((cnt[3] / tot) * 100)}% too steep ${Math.round((cnt[4] / tot) * 100)}%`);
  }
  // ground that can be reached from the village without crossing anything steeper than 45%
  const reach = new Uint8Array(n * n);
  {
    const vi = Math.round((w.village.x + half) / w.cell);
    const vj = Math.round((w.village.z + half) / w.cell);
    const stack = [vj * n + vi];
    reach[vj * n + vi] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      const i = k % n;
      const j = (k / n) | 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di;
        const jj = j + dj;
        if (ii < 4 || jj < 4 || ii >= n - 4 || jj >= n - 4) continue;
        const k2 = jj * n + ii;
        if (reach[k2] || slope[k2] >= 0.45) continue;
        reach[k2] = 1;
        stack.push(k2);
      }
    }
  }
  let reachTop = 0;
  const reachBand = bands.slice(0, -1).map(() => 0);
  for (let j = 40; j < n - 40; j++) {
    for (let i = 40; i < n - 40; i++) {
      if (!reach[j * n + i]) continue;
      const h = w.heights[j * n + i];
      if (h > reachTop) reachTop = h;
      const rel = (h - w.village.y) / relief;
      for (let b = 0; b < bands.length - 1; b++) if (rel >= bands[b] && rel < bands[b + 1]) reachBand[b]++;
    }
  }
  rows.push(`   joined to the village by ground under 45%: up to ${Math.round(reachTop)} m; km² by band ${reachBand.map((c) => ((c * w.cell * w.cell) / 1e6).toFixed(1)).join(' / ')}`);
  const vs = Math.hypot(w.summit.x - w.village.x, w.summit.z - w.village.z);
  console.log(`seed ${seed}${(w as any).shape ? ` (${(w as any).shape})` : ''}: village ${Math.round(w.village.y)} m at ${Math.round(w.village.x)},${Math.round(w.village.z)}; summit ${Math.round(w.maxH)} m, ${Math.round(vs)} m away (mean ${Math.round((relief / vs) * 100)}%); first lift to ${Math.round(w.heightAt(w.starter.liftTop.x, w.starter.liftTop.z))} m; skiable ground above 40% of the climb: ${((skiHigh * w.cell * w.cell) / 1e6).toFixed(1)} km² (${Math.round((skiHigh / allHigh) * 100)}%)  [${Date.now() - t0} ms]`);
  for (const r of rows) console.log(r);
  if (outDir) {
    const S = 2; // every second cell
    const m = Math.floor((n - 1) / S) + 1;
    const rgb = new Uint8Array(m * m * 3);
    const cols = [[120, 200, 120], [90, 150, 235], [230, 90, 80], [60, 60, 70], [150, 120, 100]];
    for (let y = 0; y < m; y++) {
      for (let x = 0; x < m; x++) {
        const i = Math.min(n - 4, Math.max(3, x * S));
        const j = Math.min(n - 4, Math.max(3, y * S));
        const s = slope[j * n + i];
        const c = cols[s < limits[0] ? 0 : s < limits[1] ? 1 : s < limits[2] ? 2 : s < limits[3] ? 3 : 4];
        // light from the north-west
        const sh = Math.max(0.35, Math.min(1.25, 0.85 + ((hAt(i + 1, j + 1) - hAt(i - 1, j - 1)) / (2 * w.cell)) * 0.9));
        const h = w.heights[j * n + i];
        const line = Math.floor(h / 100) !== Math.floor(hAt(i + S, j) / 100) || Math.floor(h / 100) !== Math.floor(hAt(i, j + S) / 100) ? 0.62 : 1;
        for (let q = 0; q < 3; q++) rgb[(y * m + x) * 3 + q] = Math.max(0, Math.min(255, c[q] * sh * line));
      }
    }
    const dot = (wx: number, wz: number, col: number[], r = 4) => {
      const cx = Math.round((wx + half) / w.cell / S);
      const cy = Math.round((wz + half) / w.cell / S);
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) if (x >= 0 && y >= 0 && x < m && y < m && Math.hypot(x - cx, y - cy) <= r) rgb.set(col, (y * m + x) * 3);
    };
    dot(w.village.x, w.village.z, [255, 255, 255], 6);
    dot(w.village.x, w.village.z, [0, 0, 0], 3);
    dot(w.summit.x, w.summit.z, [255, 230, 0], 5);
    dot(w.starter.liftTop.x, w.starter.liftTop.z, [255, 140, 0], 4);
    dot(w.topStation.x, w.topStation.z, [255, 0, 255], 4);
    dot(w.lake.x, w.lake.z, [0, 255, 255], 5);
    for (const r of w.starter.runs) for (let p = 0; p < r.points.length; p += 2) dot(r.points[p], r.points[p + 1], [255, 255, 255], 1);
    writeFileSync(`${outDir}/mountain-${seed}.png`, png(m, m, rgb));
  }
}
