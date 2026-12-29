import * as THREE from 'three/webgpu';
import { HOUSE_SCALE } from '../gen/houses';
import { MeshBuilder, RGB, SURF, V3, rgb, scaleRgb } from './meshBuilder';
import { icicles, snowQuilt } from './roofSnow';

/** Buildings are drawn larger than life, in step with the trees. */
export const BUILDING_SCALE = HOUSE_SCALE;

const PLASTER = [rgb('#f2e8d3'), rgb('#ecdcbc'), rgb('#f5eedf')];
export const STONE = rgb('#aba092');
export const TIMBER = [rgb('#80502f'), rgb('#9c6236'), rgb('#b97c40'), rgb('#6b4229')];
export const ROOF = [rgb('#51443d'), rgb('#6a3f30'), rgb('#454648')];
const SHUTTER = [rgb('#3e7a4a'), rgb('#b23a2e'), rgb('#2f5f8a'), rgb('#c79a3a')];
export const GLASS = rgb('#2c4257');
export const SNOW = rgb('#f5f8fc');
export const FRAME = rgb('#f0ece2');
export const BEAM = rgb('#4a3222');

const M = () => new THREE.Matrix4();

/** Gable roof with its ridge along z, plus a snow slab that melts away in summer. */
/** Set while a building with panels on its roof is being modelled: the shared roofs then carry them. `avoid`: a chimney on the roof, in the house's own x and z. */
export const roofOpts: { solar: boolean; avoid: [number, number] | null } = { solar: false, avoid: null };
const PANEL = rgb('#16284a');
const PANEL_EDGE = rgb('#aeb6bd');

/** Rows of dark panels on rails, clear of the roof's snow: laid in the local x-z plane at height y. `turn`: their long side runs along z. */
export function solarPanels(b: MeshBuilder, x0: number, x1: number, z0: number, z1: number, y: number, turn = false, skip?: (x: number, z: number) => boolean): void {
  const gap = 0.07;
  const lx = turn ? 1.05 : 1.75;
  const lz = turn ? 1.75 : 1.05;
  const nx = Math.floor((x1 - x0 + gap) / (lx + gap));
  const nz = Math.floor((z1 - z0 + gap) / (lz + gap));
  if (nx < 1 || nz < 1) return;
  const ox = (x0 + x1) / 2 - (nx * (lx + gap) - gap) / 2;
  const oz = (z0 + z1) / 2 - (nz * (lz + gap) - gap) / 2;
  // (painted, not glass: glass lying this flat mirrors the sky and is lost against the snow)
  b.surf = SURF.paint;
  for (let i = 0; i < nx; i++) {
    for (let k = 0; k < nz; k++) {
      const ax = ox + i * (lx + gap);
      const az = oz + k * (lz + gap);
      if (skip?.(ax + lx / 2, az + lz / 2)) continue;
      b.box([ax, y, az], [ax + lx, y + 0.05, az + lz], PANEL_EDGE, PANEL);
    }
  }
  // the rails they are bolted to, on short feet
  b.surf = SURF.steel;
  const ex = ox + nx * (lx + gap) - gap;
  const ez = oz + nz * (lz + gap) - gap;
  if (turn) {
    for (let k = 0; k < nz; k++) {
      for (const f of [0.25, 0.75]) {
        const z = oz + k * (lz + gap) + lz * f;
        b.box([ox, y - 0.07, z - 0.03], [ex, y, z + 0.03], PANEL_EDGE);
        for (const x of [ox + 0.1, (ox + ex) / 2, ex - 0.1]) b.box([x - 0.03, 0, z - 0.03], [x + 0.03, y - 0.07, z + 0.03], PANEL_EDGE);
      }
    }
  } else {
    for (let i = 0; i < nx; i++) {
      for (const f of [0.25, 0.75]) {
        const x = ox + i * (lx + gap) + lx * f;
        b.box([x - 0.03, y - 0.07, oz], [x + 0.03, y, ez], PANEL_EDGE);
        for (const z of [oz + 0.1, (oz + ez) / 2, ez - 0.1]) b.box([x - 0.03, 0, z - 0.03], [x + 0.03, y - 0.07, z + 0.03], PANEL_EDGE);
      }
    }
  }
  b.surf = SURF.plain;
}

export function gableRoof(b: MeshBuilder, w: number, d: number, wallTop: number, pitch: number, eave: number, gable: number, col: RGB): number {
  const ridge = wallTop + (w / 2) * Math.tan(pitch);
  const L = (w / 2 + eave) / Math.cos(pitch);
  const thick = 0.42;
  for (const side of [0, 1]) {
    const m = M().makeTranslation(0, ridge + 0.14, 0);
    if (side) m.multiply(M().makeRotationY(Math.PI));
    m.multiply(M().makeRotationZ(-pitch));
    b.push(m);
    b.surf = SURF.roof;
    b.box([-0.05, -thick, -(d / 2 + gable)], [L, 0, d / 2 + gable], scaleRgb(col, 0.8), col);
    // fascia board along the eave and bargeboards up the gables
    b.surf = SURF.plain;
    b.box([L - 0.08, -thick - 0.14, -(d / 2 + gable)], [L + 0.1, 0.04, d / 2 + gable], BEAM);
    for (const s of [-1, 1]) b.box([-0.05, -thick - 0.1, s * (d / 2 + gable) - 0.07], [L, 0.06, s * (d / 2 + gable) + 0.07], BEAM);
    if (roofOpts.solar && L > 3.0 && d > 2.4) {
      // (a chimney keeps its place: the panels go round it)
      const av = roofOpts.avoid;
      const sg = side ? -1 : 1;
      const cx = av ? (sg * av[0]) / Math.cos(pitch) : 0;
      const cz = av ? sg * av[1] : 0;
      solarPanels(b, 0.5, L - 0.45, -d / 2 + 0.15, d / 2 - 0.15, 0.6, false, av ? (x, z) => Math.abs(x - cx) < 1.5 && Math.abs(z - cz) < 1.15 : undefined);
    }
    b.pop();
  }
  // the winter's snow on both slopes, hanging a hand's breadth over the eaves, and icicles below it
  for (const s of [-1, 1]) {
    const x = s * (L + 0.1) * Math.cos(pitch);
    const y = ridge + 0.14 - (L + 0.1) * Math.sin(pitch);
    const z = d / 2 + gable - 0.04;
    snowQuilt(b, [[x, y, -z], [x, y, z], [0, ridge + 0.14, z], [0, ridge + 0.14, -z]], [s * Math.sin(pitch), Math.cos(pitch), 0], [true, true, false, true], roofOpts.solar ? 0.42 : undefined);
    const e: V3 = [s * (L * Math.cos(pitch) - 0.12), ridge + 0.14 - L * Math.sin(pitch) - 0.4, 0];
    icicles(b, [e[0], e[1], -z + 0.3], [e[0], e[1], z - 0.3], w * 3 + s + d);
  }
  // ridge cap
  b.surf = SURF.plain;
  b.box([-0.16, ridge + 0.08, -(d / 2 + gable)], [0.16, ridge + 0.26, d / 2 + gable], scaleRgb(col, 0.7));
  return ridge;
}

/** Window on a wall whose outward normal is (nx, 0, nz): frame, glass, glazing bars, sill, shutters. */
export function windowAt(b: MeshBuilder, x: number, y: number, z: number, nx: number, nz: number, ww: number, wh: number, lit: number, shutter: RGB | null): void {
  const tx = -nz;
  const tz = nx;
  const e = 0.07;
  const n: [number, number, number] = [nx, 0, nz];
  const p = (u: number, v: number, off: number): [number, number, number] => [x + tx * u + nx * off, y + v, z + tz * u + nz * off];
  const rect = (u0: number, v0: number, u1: number, v1: number, off: number, col: RGB, glow = 0) =>
    b.quad(p(u0, v0, off), p(u1, v0, off), p(u1, v1, off), p(u0, v1, off), col, n, 0, glow);
  b.surf = SURF.plain;
  rect(-ww / 2 - 0.13, -0.13, ww / 2 + 0.13, wh + 0.13, e, FRAME);
  b.surf = SURF.glass;
  rect(-ww / 2, 0, ww / 2, wh, e * 1.6, GLASS, lit);
  // glazing bars
  b.surf = SURF.plain;
  rect(-0.035, 0, 0.035, wh, e * 2.1, FRAME);
  rect(-ww / 2, wh * 0.5 - 0.03, ww / 2, wh * 0.5 + 0.03, e * 2.1, FRAME);
  // sill: a ledge that catches snow
  b.quad(p(-ww / 2 - 0.2, -0.13, e), p(ww / 2 + 0.2, -0.13, e), p(ww / 2 + 0.2, -0.13, 0.26), p(-ww / 2 - 0.2, -0.13, 0.26), FRAME, [0, 1, 0], 0.85);
  rect(-ww / 2 - 0.2, -0.23, ww / 2 + 0.2, -0.13, 0.26, scaleRgb(FRAME, 0.8));
  if (shutter) {
    b.surf = SURF.planks;
    for (const s of [-1, 1]) {
      const u0 = s * (ww / 2 + 0.16);
      const u1 = s * (ww / 2 + 0.16 + ww * 0.44);
      rect(Math.min(u0, u1), -0.05, Math.max(u0, u1), wh + 0.05, e * 1.5, shutter);
    }
  }
  b.surf = SURF.plain;
}

export interface ChaletOpts {
  w: number;
  d: number;
  timberFloors: number;
  balcony: boolean;
}

/** Alpine chalet: stone plinth, plaster ground floor, timber above, wide low gable roof. Front faces +z. */
export function addChalet(b: MeshBuilder, rnd: () => number, o: ChaletOpts): void {
  const { w, d } = o;
  const h1 = 3.0;
  const hF = 2.75;
  const stoneWalls = rnd() < 0.25;
  const plaster = stoneWalls ? STONE : PLASTER[Math.floor(rnd() * PLASTER.length)];
  const timber = TIMBER[Math.floor(rnd() * TIMBER.length)];
  const roofCol = ROOF[Math.floor(rnd() * ROOF.length)];
  const shutter = rnd() < 0.7 ? SHUTTER[Math.floor(rnd() * SHUTTER.length)] : null;
  const wallTop = h1 + hF * o.timberFloors;
  const pitch = 0.44 + rnd() * 0.1;
  const ov = 0.22;

  // plinth (sunk into the ground so slopes never show a gap) and ground floor
  b.surf = SURF.stone;
  b.box([-w / 2 - 0.12, -2.5, -d / 2 - 0.12], [w / 2 + 0.12, 0.75, d / 2 + 0.12], STONE, STONE, 0.7);
  b.surf = stoneWalls ? SURF.stone : SURF.plaster;
  b.box([-w / 2, 0.75, -d / 2], [w / 2, h1, d / 2], plaster);
  // timber storeys, with corner posts standing proud
  b.surf = SURF.boards;
  b.box([-w / 2 - ov, h1, -d / 2 - ov], [w / 2 + ov, wallTop, d / 2 + ov], timber, scaleRgb(timber, 0.8));
  b.surf = SURF.planks;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const x = sx * (w / 2 + ov);
      const z = sz * (d / 2 + ov);
      b.box([x - 0.17, h1 - 0.1, z - 0.17], [x + 0.17, wallTop, z + 0.17], scaleRgb(timber, 0.72));
    }
  }
  // a beam marks the change from plaster to timber
  b.surf = SURF.plain;
  b.box([-w / 2 - ov - 0.05, h1 - 0.14, -d / 2 - ov - 0.05], [w / 2 + ov + 0.05, h1 + 0.1, d / 2 + ov + 0.05], BEAM);
  // gables in vertical planks
  const ridge = wallTop + (w / 2 + ov) * Math.tan(pitch);
  b.surf = SURF.planks;
  for (const s of [-1, 1]) {
    const z = s * (d / 2 + ov);
    b.tri([-w / 2 - ov, wallTop, z], [w / 2 + ov, wallTop, z], [0, ridge, z], timber, timber, scaleRgb(timber, 0.9), [0, 0, s]);
  }
  roofOpts.avoid = [w * 0.22, -d * 0.15];
  gableRoof(b, w + ov * 2, d + ov * 2, wallTop, pitch, 1.35, 1.5, roofCol);
  roofOpts.avoid = null;
  // purlins carry the roof out over the gables
  b.surf = SURF.plain;
  for (const fx of [-1, -0.5, 0, 0.5, 1]) {
    const x = fx * (w / 2 + ov);
    const y = wallTop + (w / 2 + ov - Math.abs(x)) * Math.tan(pitch) - 0.16;
    b.box([x - 0.14, y - 0.3, -(d / 2 + ov + 1.38)], [x + 0.14, y, d / 2 + ov + 1.38], BEAM);
  }

  // chimney with a cap and a snow hat
  const cx = w * 0.22;
  const cz = -d * 0.15;
  const cTop = ridge + 0.9;
  b.surf = SURF.stone;
  b.box([cx - 0.45, wallTop, cz - 0.45], [cx + 0.45, cTop, cz + 0.45], STONE);
  b.surf = SURF.plain;
  b.box([cx - 0.58, cTop, cz - 0.58], [cx + 0.58, cTop + 0.14, cz + 0.58], scaleRgb(STONE, 0.7));
  b.forceSnow = 2;
  b.box([cx - 0.55, cTop + 0.14, cz - 0.55], [cx + 0.55, cTop + 0.42, cz + 0.55], SNOW);
  b.forceSnow = null;

  // windows
  const lit = () => (rnd() < 0.62 ? 0.55 + rnd() * 0.45 : 0);
  const cols = Math.max(2, Math.round(w / 3.2));
  const doorCol = Math.floor(cols / 2);
  for (let f = 0; f <= o.timberFloors; f++) {
    const y = f === 0 ? 1.15 : h1 + hF * (f - 1) + 0.85;
    const off = f === 0 ? 0 : ov;
    for (let c = 0; c < cols; c++) {
      const x = ((c + 0.5) / cols - 0.5) * (w - 1.2);
      if (!(f === 0 && c === doorCol)) windowAt(b, x, y, d / 2 + off, 0, 1, 1.05, 1.25, lit(), f > 0 ? shutter : null);
      windowAt(b, x, y, -d / 2 - off, 0, -1, 1.05, 1.25, lit(), f > 0 ? shutter : null);
    }
    const rows = Math.max(2, Math.round(d / 3.6));
    for (let c = 0; c < rows; c++) {
      const z = ((c + 0.5) / rows - 0.5) * (d - 1.6);
      windowAt(b, w / 2 + off, y, z, 1, 0, 1.05, 1.25, lit(), f > 0 ? shutter : null);
      windowAt(b, -w / 2 - off, y, z, -1, 0, 1.05, 1.25, lit(), f > 0 ? shutter : null);
    }
  }
  windowAt(b, 0, wallTop + 0.5, d / 2 + ov, 0, 1, 0.9, 1.0, lit(), null);

  // front door: frame, planked leaf, stone step, a lamp that glows after dusk
  const dx = ((doorCol + 0.5) / cols - 0.5) * (w - 1.2);
  const fz = d / 2;
  b.surf = SURF.plain;
  b.quad([dx - 0.78, 0.75, fz + 0.05], [dx + 0.78, 0.75, fz + 0.05], [dx + 0.78, 2.95, fz + 0.05], [dx - 0.78, 2.95, fz + 0.05], FRAME, [0, 0, 1]);
  b.surf = SURF.planks;
  b.quad([dx - 0.62, 0.75, fz + 0.1], [dx + 0.62, 0.75, fz + 0.1], [dx + 0.62, 2.8, fz + 0.1], [dx - 0.62, 2.8, fz + 0.1], scaleRgb(timber, 0.75), [0, 0, 1]);
  b.surf = SURF.stone;
  b.box([dx - 1.1, -1.5, fz], [dx + 1.1, 0.72, fz + 1.0], scaleRgb(STONE, 0.92), STONE, 0.8);
  b.box([dx - 1.4, -1.5, fz + 1.0], [dx + 1.4, 0.36, fz + 1.6], scaleRgb(STONE, 0.92), STONE, 0.8);
  b.surf = SURF.plain;
  b.box([dx + 0.98, 2.2, fz + 0.04], [dx + 1.2, 2.56, fz + 0.26], rgb('#f3e2b4'), rgb('#3a3a3a'), 0, 1);

  if (o.balcony) {
    // balconies across the front: deck on brackets, plank balustrade, posts up to the eave
    const z0 = d / 2 + ov;
    const depth = 1.4;
    for (let f = 1; f <= o.timberFloors; f++) {
      const y = h1 + hF * (f - 1) + 0.12;
      b.surf = SURF.boards;
      b.box([-w / 2 - ov, y - 0.16, z0], [w / 2 + ov, y, z0 + depth], scaleRgb(timber, 0.8), timber, 0.9);
      b.surf = SURF.planks;
      b.box([-w / 2 - ov, y + 0.12, z0 + depth - 0.1], [w / 2 + ov, y + 0.92, z0 + depth - 0.02], scaleRgb(timber, 1.08));
      for (const s of [-1, 1]) b.box([s * (w / 2 + ov) - 0.04, y + 0.12, z0], [s * (w / 2 + ov) + 0.04, y + 0.92, z0 + depth], scaleRgb(timber, 1.08));
      b.surf = SURF.plain;
      b.box([-w / 2 - ov - 0.06, y + 0.92, z0 + depth - 0.16], [w / 2 + ov + 0.06, y + 1.04, z0 + depth + 0.06], BEAM, BEAM, 0.85);
      const n = Math.max(2, Math.round(w / 3.4));
      for (let k = 0; k <= n; k++) {
        const x = -w / 2 - ov + ((w + ov * 2) * k) / n;
        const xx = Math.min(w / 2 + ov - 0.1, Math.max(-w / 2 - ov + 0.1, x));
        b.beam([xx, y - 0.16, z0 + depth - 0.12], [xx, y - 1.05, z0 + 0.02], 0.085, BEAM);
        if (f === o.timberFloors) b.box([xx - 0.09, y, z0 + depth - 0.18], [xx + 0.09, wallTop + 0.25, z0 + depth], BEAM);
      }
    }
  }

  // a woodpile under the eaves on one side
  if (rnd() < 0.6) {
    const side = rnd() < 0.5 ? -1 : 1;
    const x0 = side * (w / 2 + 0.05);
    const x1 = side * (w / 2 + 0.75);
    const len = Math.min(3.6, d * 0.4);
    b.surf = SURF.boards;
    b.box([Math.min(x0, x1), -1, -len / 2 - d * 0.1], [Math.max(x0, x1), 1.7, len / 2 - d * 0.1], rgb('#9a7650'), rgb('#b08a60'), 0.9);
  }
  b.surf = SURF.plain;
}

export function addChurch(b: MeshBuilder): void {
  const white = rgb('#f1eee6');
  const roof = rgb('#3d3a3d');
  b.surf = SURF.stone;
  b.box([-4.4, -2.5, -9.2], [4.4, 1.0, 9.2], STONE, STONE, 0.7);
  b.box([-2.7, -2.5, 7.8], [2.7, 1.0, 13.2], STONE, STONE, 0.7);
  b.surf = SURF.plaster;
  b.box([-4.2, 1.0, -9], [4.2, 6.5, 9], white);
  for (const s of [-1, 1]) b.tri([-4.2, 6.5, s * 9], [4.2, 6.5, s * 9], [0, 11.2, s * 9], white, white, white, [0, 0, s]);
  gableRoof(b, 8.4, 18, 6.5, 0.84, 0.7, 0.6, roof);
  for (let c = 0; c < 4; c++) {
    const z = (c - 1.5) * 3.8;
    windowAt(b, 4.2, 2.4, z, 1, 0, 0.9, 2.6, 0.8, null);
    windowAt(b, -4.2, 2.4, z, -1, 0, 0.9, 2.6, 0.8, null);
  }
  // tower, belfry openings and spire at the front
  b.surf = SURF.plaster;
  b.box([-2.5, 1.0, 8], [2.5, 16, 13], white);
  b.surf = SURF.plain;
  b.box([-2.62, 15.7, 7.88], [2.62, 16.05, 13.12], scaleRgb(white, 0.82));
  windowAt(b, 0, 11.6, 13, 0, 1, 1.0, 2.0, 0.5, null);
  windowAt(b, 2.5, 11.6, 10.5, 1, 0, 1.0, 2.0, 0.5, null);
  windowAt(b, -2.5, 11.6, 10.5, -1, 0, 1.0, 2.0, 0.5, null);
  // clock face
  b.surf = SURF.paint;
  b.wheel([0, 8.4, 13.1], [0, 0, 1], 1.05, 0.08, 12, rgb('#3d3a3d'));
  b.wheel([0, 8.4, 13.16], [0, 0, 1], 0.9, 0.04, 12, rgb('#f4efe0'));
  b.box([-0.04, 8.4, 13.2], [0.04, 9.05, 13.23], rgb('#2a2a2a'));
  b.box([-0.03, 8.37, 13.2], [0.5, 8.43, 13.23], rgb('#2a2a2a'));
  const top: [number, number, number] = [0, 26.5, 10.5];
  const c: [number, number, number][] = [
    [-2.9, 16, 7.6],
    [2.9, 16, 7.6],
    [2.9, 16, 13.4],
    [-2.9, 16, 13.4],
  ];
  b.surf = SURF.roof;
  for (let i = 0; i < 4; i++) {
    const p = c[i];
    const q = c[(i + 1) % 4];
    b.tri(p, q, top, roof, roof, scaleRgb(roof, 1.25), [p[0] + q[0], 1, p[2] + q[2] - 21], 0.55, 0.55, 1);
  }
  // gilded cross
  b.surf = SURF.paint;
  const gold = rgb('#d9b24a');
  b.box([-0.07, 26.3, 10.43], [0.07, 28.3, 10.57], gold);
  b.box([-0.5, 27.4, 10.43], [0.5, 27.55, 10.57], gold);
  b.surf = SURF.planks;
  b.box([-0.9, 1.0, 13.02], [0.9, 3.4, 13.1], rgb('#5a3b2b'));
  b.surf = SURF.plain;
}
