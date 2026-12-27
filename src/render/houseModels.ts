import * as THREE from 'three/webgpu';
import { mulberry32 } from '../core/rng';
import { House, HouseBlock, houseParts } from '../gen/houses';
import { BEAM, FRAME, ROOF, SNOW, STONE, TIMBER, gableRoof, windowAt } from './buildings';
import { MeshBuilder, RGB, SURF, V3, rgb, scaleRgb } from './meshBuilder';

/**
 * The village's old houses, each built from its own description (`House`): one block or two
 * (an L, a T), one to four storeys, a gable, a clipped gable or a hipped roof, plaster or
 * stone below and timber above, with or without a balcony, with or without a hay barn under
 * the same roof. Front toward +z, in the model's own metres.
 */

const PLASTER = [rgb('#ece6d8'), rgb('#e3d9c6'), rgb('#f1ede4'), rgb('#e8dcc2'), rgb('#dde0d8')];
const SHUTTER = [rgb('#3e7a4a'), rgb('#b23a2e'), rgb('#2f5f8a'), rgb('#c79a3a'), rgb('#5a3b2b')];
const BARN = [rgb('#4a3526'), rgb('#5b4230'), rgb('#3e2d22')];
const WEATHERED = rgb('#7b6c5d');
const DARK = rgb('#221a14');

const M = () => new THREE.Matrix4();

const H1 = 3.0;
const HF = 2.75;
const OV = 0.22;

/** A flat plate with some thickness under it: `pts` round its upper face, `n` the way that face looks. */
function slab(b: MeshBuilder, pts: V3[], n: V3, thick: number, top: RGB, side: RGB): void {
  const p = pts.filter((q, i) => {
    const o = pts[(i + pts.length - 1) % pts.length];
    return Math.hypot(q[0] - o[0], q[1] - o[1], q[2] - o[2]) > 0.02;
  });
  if (p.length < 3) return;
  const low = p.map((q): V3 => [q[0] - n[0] * thick, q[1] - n[1] * thick, q[2] - n[2] * thick]);
  const c: V3 = [0, 0, 0];
  for (const q of p) {
    c[0] += q[0] / p.length;
    c[1] += q[1] / p.length;
    c[2] += q[2] / p.length;
  }
  for (let i = 1; i + 1 < p.length; i++) {
    b.tri(p[0], p[i], p[i + 1], top, top, top, n);
    b.tri(low[0], low[i], low[i + 1], side, side, side, [-n[0], -n[1], -n[2]]);
  }
  for (let i = 0; i < p.length; i++) {
    const j = (i + 1) % p.length;
    b.quad(p[i], p[j], low[j], low[i], side, [(p[i][0] + p[j][0]) / 2 - c[0], (p[i][1] + p[j][1]) / 2 - c[1], (p[i][2] + p[j][2]) / 2 - c[2]]);
  }
}

/** The same plate's winter coat: a layer of snow lying on it, a little short of its edges. */
function snowOn(b: MeshBuilder, pts: V3[], n: V3): void {
  const c: V3 = [0, 0, 0];
  for (const q of pts) {
    c[0] += q[0] / pts.length;
    c[1] += q[1] / pts.length;
    c[2] += q[2] / pts.length;
  }
  const inset = pts.map((q): V3 => [c[0] + (q[0] - c[0]) * 0.975 + n[0] * 0.5, c[1] + (q[1] - c[1]) * 0.975 + n[1] * 0.5, c[2] + (q[2] - c[2]) * 0.975 + n[2] * 0.5]);
  b.forceSnow = 2;
  slab(b, inset, n, 0.5, SNOW, scaleRgb(SNOW, 0.86));
  b.forceSnow = null;
}

/**
 * A roof with its ridge along z whose ends are hipped: `hip` 1 all the way down to the eaves,
 * less for the clipped gable of a farmhouse. Returns the height of the ridge, and how high the
 * end wall may rise under the hip.
 */
function hippedRoof(b: MeshBuilder, w: number, d: number, wallTop: number, pitch: number, eave: number, over: number, col: RGB, hip: number): { ridge: number; wall: number } {
  const ridge = wallTop + (w / 2) * Math.tan(pitch) + 0.14;
  const xe = w / 2 + eave;
  const ye = ridge - xe * Math.tan(pitch);
  const full = hip > 0.99;
  const ze = d / 2 + (full ? eave : over);
  const xh = hip * xe;
  const yh = ridge - xh * Math.tan(pitch);
  // (the hips a little steeper than the roof, as carpenters make them)
  const zr = Math.max(0.3, ze - (ridge - yh) / Math.tan(Math.min(1.15, pitch * 1.25)));
  const dark = scaleRgb(col, 0.8);
  for (const s of [-1, 1]) {
    const pts: V3[] = [
      [s * xe, ye, -ze],
      [s * xe, ye, ze],
      [s * xh, yh, ze],
      [0, ridge, zr],
      [0, ridge, -zr],
      [s * xh, yh, -ze],
    ];
    const n: V3 = [s * Math.sin(pitch), Math.cos(pitch), 0];
    b.surf = SURF.roof;
    slab(b, pts, n, 0.42, col, dark);
    snowOn(b, pts, n);
    b.surf = SURF.plain;
    // fascia along the eave, and boards up the slope of the clipped gable
    b.beam([s * xe, ye - 0.24, -ze], [s * xe, ye - 0.24, ze], 0.1, BEAM);
    if (!full) for (const e of [-1, 1]) b.beam([s * xe, ye - 0.2, e * ze], [s * xh, yh - 0.2, e * ze], 0.08, BEAM);
    for (const e of [-1, 1]) b.beam([s * xh, yh + 0.04, e * ze], [0, ridge + 0.04, e * zr], 0.11, scaleRgb(col, 0.7));
  }
  for (const e of [-1, 1]) {
    const pts: V3[] = [
      [-xh, yh, e * ze],
      [xh, yh, e * ze],
      [0, ridge, e * zr],
    ];
    const l = Math.hypot(ze - zr, ridge - yh) || 1;
    const n: V3 = [0, (ze - zr) / l, (e * (ridge - yh)) / l];
    b.surf = SURF.roof;
    slab(b, pts, n, 0.42, col, dark);
    snowOn(b, pts, n);
    b.surf = SURF.plain;
    b.beam([-xh, yh - 0.24, e * ze], [xh, yh - 0.24, e * ze], 0.1, BEAM);
  }
  b.box([-0.16, ridge - 0.06, -zr], [0.16, ridge + 0.12, zr], scaleRgb(col, 0.7));
  // where the hip's underside crosses the plane of the end wall
  const wall = full ? wallTop : yh + ((ze - d / 2) * (ridge - yh)) / Math.max(0.3, ze - zr) - 0.1;
  return { ridge, wall };
}

interface Look {
  plaster: RGB;
  timber: RGB;
  roof: RGB;
  barn: RGB;
  shutter: RGB | null;
  pitch: number;
  /** storeys above the ground floor that are still plastered (tall town houses) */
  plasterUp: number;
  lit: () => number;
  rnd: () => number;
}

const wallTopOf = (k: HouseBlock): number => H1 + HF * k.floors;

/** Walls and roof of one block. */
function block(b: MeshBuilder, h: House, k: HouseBlock, look: Look): void {
  const { x0, x1, z0, z1 } = k;
  const top = wallTopOf(k);
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const up = Math.min(k.floors, look.plasterUp);
  // (timber storeys stand out over the masonry; a house plastered to the eaves has no such step)
  const ov = k.floors > up || k.barn ? OV : 0.06;
  // plinth, sunk into the ground so that a slope never shows a gap
  b.surf = SURF.stone;
  b.box([x0 - 0.12, -2.5, z0 - 0.12], [x1 + 0.12, 0.75, z1 + 0.12], STONE, STONE, 0.7);
  if (k.barn) {
    b.surf = SURF.planks;
    b.box([x0 - ov, 0.75, z0 - ov], [x1 + ov, top, z1 + ov], look.barn, scaleRgb(look.barn, 0.8));
  } else {
    const base = H1 + HF * up;
    b.surf = h.stone ? SURF.stone : SURF.plaster;
    b.box([x0, 0.75, z0], [x1, base, z1], look.plaster);
    if (h.stone && up > 0) {
      // (stone below, plaster over it)
      b.surf = SURF.plaster;
      b.box([x0 - 0.02, H1, z0 - 0.02], [x1 + 0.02, base, z1 + 0.02], PLASTER[h.seed % PLASTER.length]);
    }
    if (k.floors > up) {
      // timber storeys, with corner posts standing proud
      b.surf = SURF.boards;
      b.box([x0 - ov, base, z0 - ov], [x1 + ov, top, z1 + ov], look.timber, scaleRgb(look.timber, 0.8));
      b.surf = SURF.planks;
      for (const x of [x0 - ov, x1 + ov]) for (const z of [z0 - ov, z1 + ov]) b.box([x - 0.17, base - 0.1, z - 0.17], [x + 0.17, top, z + 0.17], scaleRgb(look.timber, 0.72));
      // a beam marks the change from plaster to timber
      b.surf = SURF.plain;
      b.box([x0 - ov - 0.05, base - 0.14, z0 - ov - 0.05], [x1 + ov + 0.05, base + 0.1, z1 + ov + 0.05], BEAM);
    }
    if (k.barnBehind !== null) {
      // the barn end: boards from the ground to the eaves, standing a little proud of the house's own walls
      b.surf = SURF.planks;
      b.box([x0 - ov - 0.05, 0.75, z0 - ov - 0.05], [x1 + ov + 0.05, top, k.barnBehind], look.barn, scaleRgb(look.barn, 0.8));
      b.surf = SURF.plain;
      b.box([x0 - ov - 0.09, 0.75, k.barnBehind - 0.09], [x1 + ov + 0.09, top, k.barnBehind + 0.09], BEAM);
    }
  }

  // the roof, in a frame of its own with the ridge along z
  const turned = k.ridge === 'x';
  const w = (turned ? z1 - z0 : x1 - x0) + ov * 2;
  const d = (turned ? x1 - x0 : z1 - z0) + ov * 2;
  b.push(M().makeTranslation(cx, 0, cz).multiply(M().makeRotationY(turned ? Math.PI / 2 : 0)));
  const pitch = look.pitch;
  const apex = top + (w / 2) * Math.tan(pitch);
  const eave = h.role === 'lodge' ? 1.35 : 1.05 + (h.seed % 5) * 0.08;
  const over = h.role === 'lodge' ? 1.5 : 1.0 + (h.seed % 3) * 0.2;
  let wall = apex;
  if (k.hip > 0) wall = hippedRoof(b, w, d, top, pitch, eave, k.hip > 0.99 ? eave : over * 0.55, look.roof, k.hip).wall;
  else {
    gableRoof(b, w, d, top, pitch, eave, over, look.roof);
    // purlins carry the roof out over the gables
    b.surf = SURF.plain;
    for (const fx of [-1, -0.5, 0, 0.5, 1]) {
      const x = fx * (w / 2);
      const y = top + (w / 2 - Math.abs(x)) * Math.tan(pitch) - 0.16;
      b.box([x - 0.14, y - 0.3, -(d / 2 + over - 0.12)], [x + 0.14, y, d / 2 + over - 0.12], BEAM);
    }
    if (h.stones) {
      // boards held down by poles and stones against the wind
      const L = (w / 2 + eave) / Math.cos(pitch);
      for (const side of [0, 1]) {
        const m = M().makeTranslation(0, apex + 0.14, 0);
        if (side) m.multiply(M().makeRotationY(Math.PI));
        m.multiply(M().makeRotationZ(-pitch));
        b.push(m);
        for (const f of [0.28, 0.6, 0.9]) {
          b.surf = SURF.plain;
          b.box([L * f - 0.06, 0, -(d / 2 + over - 0.3)], [L * f + 0.06, 0.09, d / 2 + over - 0.3], scaleRgb(BEAM, 1.2), scaleRgb(BEAM, 1.2), 0.9);
          b.surf = SURF.stone;
          for (let z = -(d / 2 + over - 0.8); z < d / 2 + over - 0.6; z += 1.25) {
            if (look.rnd() < 0.2) continue;
            const q = 0.13 + look.rnd() * 0.07;
            b.box([L * f - 0.06 - q, 0.02, z - q], [L * f - 0.06 + q, 0.02 + q * 1.3, z + q], scaleRgb(STONE, 0.8 + look.rnd() * 0.3), STONE, 0.9);
          }
        }
        b.pop();
      }
    }
  }
  // the end walls up under the roof, in upright boards
  if (wall > top + 0.25) {
    b.surf = SURF.planks;
    const col = k.barn ? look.barn : look.timber;
    const xt = Math.max(0, (apex - wall) / Math.tan(pitch));
    for (const s of [-1, 1]) {
      const z = s * (d / 2);
      if (xt < 0.05) b.tri([-w / 2, top, z], [w / 2, top, z], [0, apex, z], col, col, scaleRgb(col, 0.9), [0, 0, s]);
      else b.quad([-w / 2, top, z], [w / 2, top, z], [xt, wall, z], [-xt, wall, z], col, [0, 0, s]);
      // a window under the ridge, or the hay door of a barn
      const room = Math.min(wall, apex) - top;
      const barnEnd = k.barn || (k.barnBehind !== null && !turned && s < 0);
      if (barnEnd && room > 1.9) {
        b.surf = SURF.plain;
        b.quad([-0.75, top + 0.2, z + s * 0.05], [0.75, top + 0.2, z + s * 0.05], [0.75, top + 1.7, z + s * 0.05], [-0.75, top + 1.7, z + s * 0.05], DARK, [0, 0, s]);
        b.box([-0.85, top + 0.1, z + (s > 0 ? 0.02 : -0.12)], [0.85, top + 0.2, z + (s > 0 ? 0.12 : -0.02)], BEAM);
        b.surf = SURF.planks;
      } else if (!barnEnd && room > 1.7) windowAt(b, 0, top + 0.5, z, 0, s, 0.9, 1.0, look.lit(), null);
      b.surf = SURF.planks;
    }
  }
  b.pop();
  b.surf = SURF.plain;
}

/** Balconies across a wall that faces +z: deck on brackets, plank balustrade, posts up to the eave. */
function balconies(b: MeshBuilder, x0: number, x1: number, z0: number, from: number, floors: number, base: number, wallTop: number, timber: RGB, posts: boolean): void {
  const depth = 1.4;
  for (let f = from; f <= floors; f++) {
    const y = base + HF * (f - 1) + 0.12;
    b.surf = SURF.boards;
    b.box([x0, y - 0.16, z0], [x1, y, z0 + depth], scaleRgb(timber, 0.8), timber, 0.9);
    b.surf = SURF.planks;
    b.box([x0, y + 0.12, z0 + depth - 0.1], [x1, y + 0.92, z0 + depth - 0.02], scaleRgb(timber, 1.08));
    for (const x of [x0, x1]) b.box([x - 0.04, y + 0.12, z0], [x + 0.04, y + 0.92, z0 + depth], scaleRgb(timber, 1.08));
    b.surf = SURF.plain;
    b.box([x0 - 0.06, y + 0.92, z0 + depth - 0.16], [x1 + 0.06, y + 1.04, z0 + depth + 0.06], BEAM, BEAM, 0.85);
    const n = Math.max(2, Math.round((x1 - x0) / 3.4));
    for (let q = 0; q <= n; q++) {
      const x = Math.min(x1 - 0.1, Math.max(x0 + 0.1, x0 + ((x1 - x0) * q) / n));
      b.beam([x, y - 0.16, z0 + depth - 0.12], [x, y - 1.05, z0 + 0.02], 0.085, BEAM);
      if (posts && f === floors) b.box([x - 0.09, y, z0 + depth - 0.18], [x + 0.09, wallTop + 0.25, z0 + depth], BEAM);
    }
  }
}

export function addHouse(b: MeshBuilder, h: House): void {
  const rnd = mulberry32(h.seed + 17);
  const parts = houseParts(h);
  const blocks = parts.blocks;
  const tall = h.floors >= 3;
  const look: Look = {
    plaster: h.stone ? scaleRgb(STONE, 0.94 + rnd() * 0.12) : PLASTER[Math.floor(rnd() * PLASTER.length)],
    timber: TIMBER[Math.floor(rnd() * TIMBER.length)],
    roof: h.stones ? WEATHERED : ROOF[Math.floor(rnd() * ROOF.length)],
    barn: BARN[Math.floor(rnd() * BARN.length)],
    shutter: rnd() < 0.7 ? SHUTTER[Math.floor(rnd() * SHUTTER.length)] : null,
    pitch: h.stones ? 0.35 + rnd() * 0.04 : h.role === 'lodge' ? 0.46 : 0.44 + rnd() * 0.1 + (tall ? 0.08 : 0),
    plasterUp: tall ? 1 + (h.seed % 2) : h.floors === 2 && h.seed % 4 === 0 ? 1 : 0,
    lit: () => (rnd() < 0.62 ? 0.55 + rnd() * 0.45 : 0),
    rnd,
  };
  for (const k of blocks) block(b, h, k, look);

  // windows, wall by wall; none where another block of the house stands in front
  const roofAt = (o: HouseBlock, x: number, z: number): number => {
    const span = o.ridge === 'x' ? o.z1 - o.z0 : o.x1 - o.x0;
    const from = o.ridge === 'x' ? Math.abs(z - (o.z0 + o.z1) / 2) : Math.abs(x - (o.x0 + o.x1) / 2);
    return wallTopOf(o) + Math.max(0, span / 2 + OV - from) * Math.tan(look.pitch) + 0.14;
  };
  const hidden = (i: number, x: number, z: number, y: number): boolean => blocks.some((o, j) => j !== i && x > o.x0 - 0.3 && x < o.x1 + 0.3 && z > o.z0 - 0.3 && z < o.z1 + 0.3 && y < roofAt(o, x, z) + 0.3);
  blocks.forEach((k, i) => {
    if (k.barn) return;
    const up = Math.min(k.floors, look.plasterUp);
    const doorWall = Math.abs(k.z1 - parts.doorZ) < 0.01 && parts.doorX > k.x0 && parts.doorX < k.x1;
    for (let f = 0; f <= k.floors; f++) {
      const y = f === 0 ? 1.15 : H1 + HF * (f - 1) + 0.85;
      const off = f > up ? OV : f > 0 && h.stone ? 0.02 : 0;
      const shutter = f > 0 ? look.shutter : null;
      const tallWin = f > 0 && f <= up ? 1.4 : 1.25;
      const put = (x: number, z: number, nx: number, nz: number): void => {
        if (hidden(i, x + nx * 0.5, z + nz * 0.5, y - 0.15)) return;
        if (k.barnBehind !== null && z < k.barnBehind + 0.9) return;
        windowAt(b, x, y, z, nx, nz, 1.05, tallWin, look.lit(), shutter);
      };
      // front and back
      const cols = Math.max(1, Math.round((k.x1 - k.x0) / 3.2));
      for (let c = 0; c < cols; c++) {
        const x = (k.x0 + k.x1) / 2 + ((c + 0.5) / cols - 0.5) * (k.x1 - k.x0 - 1.2);
        if (!(f === 0 && doorWall)) put(x, k.z1 + off, 0, 1);
        put(x, k.z0 - off, 0, -1);
      }
      if (f === 0 && doorWall) {
        // beside the door: one window where a shop's would be, and one on the short side if there is room
        put(parts.shopX, k.z1, 0, 1);
        const side = Math.sign(parts.doorX - parts.shopX);
        const end = parts.signX + side * 0.9;
        const room = Math.abs(end - (parts.doorX + side * 0.95));
        if (room > 2.0) put((end + parts.doorX + side * 0.95) / 2, k.z1, 0, 1);
      }
      // the sides
      const rows = Math.max(1, Math.round((k.z1 - k.z0) / 3.6));
      for (let c = 0; c < rows; c++) {
        const z = (k.z0 + k.z1) / 2 + ((c + 0.5) / rows - 0.5) * (k.z1 - k.z0 - 1.6);
        put(k.x1 + off, z, 1, 0);
        put(k.x0 - off, z, -1, 0);
      }
    }
    if (k.barnBehind !== null) {
      // the barn's doors on one side, wide enough for a cart, and slits to air the hay
      const s = h.side;
      const x = s > 0 ? k.x1 + OV + 0.06 : k.x0 - OV - 0.06;
      const zc = (k.z0 + k.barnBehind) / 2;
      const top = Math.min(3.3, wallTopOf(k) - 0.4);
      b.surf = SURF.planks;
      b.quad([x, 0.75, zc - 1.5], [x, 0.75, zc + 1.5], [x, top, zc + 1.5], [x, top, zc - 1.5], scaleRgb(look.barn, 0.72), [s, 0, 0]);
      b.surf = SURF.plain;
      b.box([Math.min(x, x + s * 0.06), top, zc - 1.65], [Math.max(x, x + s * 0.06), top + 0.16, zc + 1.65], BEAM);
      b.box([Math.min(x, x + s * 0.05), 0.75, zc - 0.04], [Math.max(x, x + s * 0.05), top, zc + 0.04], BEAM);
      for (const o of [-1, 1]) {
        const xs = o > 0 ? k.x1 + OV + 0.06 : k.x0 - OV - 0.06;
        for (let q = 0; q < 3; q++) b.quad([xs, wallTopOf(k) - 1.5, k.z0 + 0.8 + q * 0.9], [xs, wallTopOf(k) - 1.5, k.z0 + 0.95 + q * 0.9], [xs, wallTopOf(k) - 0.6, k.z0 + 0.95 + q * 0.9], [xs, wallTopOf(k) - 0.6, k.z0 + 0.8 + q * 0.9], DARK, [o, 0, 0]);
      }
    }
  });
  // a barn across the back has its doors in the long wall behind
  for (const k of blocks) {
    if (!k.barn) continue;
    const z = k.z0 - OV - 0.01;
    const top = Math.min(3.3, wallTopOf(k) - 0.4);
    b.surf = SURF.planks;
    b.quad([-1.5, 0.75, z], [1.5, 0.75, z], [1.5, top, z], [-1.5, top, z], scaleRgb(look.barn, 0.72), [0, 0, -1]);
    b.surf = SURF.plain;
    b.box([-1.65, top, z - 0.06], [1.65, top + 0.16, z], BEAM);
    b.box([-0.04, 0.75, z - 0.05], [0.04, top, z], BEAM);
  }

  // chimney with a cap and a snow hat, on the block the rooms are in
  {
    const k = blocks[0];
    const turned = k.ridge === 'x';
    const span = turned ? k.z1 - k.z0 : k.x1 - k.x0;
    const len = turned ? k.x1 - k.x0 : k.z1 - k.z0;
    const across = span * 0.22;
    const along = k.barnBehind !== null ? len * 0.2 : -len * 0.15;
    const cx = (k.x0 + k.x1) / 2 + (turned ? along : across);
    const cz = (k.z0 + k.z1) / 2 + (turned ? across : along);
    const top = wallTopOf(k);
    const ridge = top + (span / 2 + OV) * Math.tan(look.pitch);
    // (on a hipped roof the ridge is short: keep the stack where the roof is high)
    const cTop = ridge + (k.hip > 0.99 ? 0.3 : 0.9);
    b.surf = SURF.stone;
    b.box([cx - 0.45, top, cz - 0.45], [cx + 0.45, cTop, cz + 0.45], STONE);
    b.surf = SURF.plain;
    b.box([cx - 0.58, cTop, cz - 0.58], [cx + 0.58, cTop + 0.14, cz + 0.58], scaleRgb(STONE, 0.7));
    b.forceSnow = 2;
    b.box([cx - 0.55, cTop + 0.14, cz - 0.55], [cx + 0.55, cTop + 0.42, cz + 0.55], SNOW);
    b.forceSnow = null;
  }

  // front door: frame, planked leaf, stone steps, a lamp that glows after dusk
  {
    const dx = parts.doorX;
    const fz = parts.doorZ;
    b.surf = SURF.plain;
    b.quad([dx - 0.78, 0.75, fz + 0.05], [dx + 0.78, 0.75, fz + 0.05], [dx + 0.78, 2.95, fz + 0.05], [dx - 0.78, 2.95, fz + 0.05], FRAME, [0, 0, 1]);
    b.surf = SURF.planks;
    b.quad([dx - 0.62, 0.75, fz + 0.1], [dx + 0.62, 0.75, fz + 0.1], [dx + 0.62, 2.8, fz + 0.1], [dx - 0.62, 2.8, fz + 0.1], scaleRgb(look.timber, 0.75), [0, 0, 1]);
    b.surf = SURF.stone;
    b.box([dx - 1.1, -1.5, fz], [dx + 1.1, 0.72, fz + 1.0], scaleRgb(STONE, 0.92), STONE, 0.8);
    b.box([dx - 1.4, -1.5, fz + 1.0], [dx + 1.4, 0.36, fz + 1.6], scaleRgb(STONE, 0.92), STONE, 0.8);
    b.surf = SURF.plain;
    b.box([dx + 0.98, 2.2, fz + 0.04], [dx + 1.2, 2.56, fz + 0.26], rgb('#f3e2b4'), rgb('#3a3a3a'), 0, 1);
  }

  // balconies on the wall that looks to the street
  if (h.balcony) {
    // (the block whose front is furthest forward)
    const k = blocks.reduce((a, o) => (o.z1 > a.z1 ? o : a), blocks[0]);
    const up = Math.min(k.floors, look.plasterUp);
    if (k.floors > up && !k.barn) {
      const gableFront = k.ridge === 'z';
      const base = H1 + HF * up;
      // under a gable a balcony to every storey; under the eaves one long one below the roof
      balconies(b, k.x0 - OV, k.x1 + OV, k.z1 + OV, gableFront ? 1 : k.floors - up, k.floors - up, base, wallTopOf(k), look.timber, gableFront && k.hip < 0.99);
    }
  }

  // a woodpile under the eaves on one side
  if (rnd() < 0.6) {
    const k = blocks[0];
    const side = h.plan === 'L' ? -h.side : rnd() < 0.5 ? -1 : 1;
    const x0 = side > 0 ? k.x1 + 0.05 : k.x0 - 0.75;
    const len = Math.min(3.6, (k.z1 - k.z0) * 0.4);
    const zc = (k.z0 + k.z1) / 2 + (k.barnBehind !== null ? (k.z1 - k.z0) * 0.22 : -(k.z1 - k.z0) * 0.1);
    b.surf = SURF.boards;
    b.box([x0, -1, zc - len / 2], [x0 + 0.7, 1.7, zc + len / 2], rgb('#9a7650'), rgb('#b08a60'), 0.9);
  }
  // a bench by the door
  if (rnd() < 0.5 && Math.abs(parts.signX - parts.doorX) > 2.1) {
    const x = parts.doorX + Math.sign(parts.doorX - parts.shopX || 1) * 1.9;
    const z = parts.doorZ + 0.35;
    b.surf = SURF.planks;
    b.box([x - 0.75, 1.15, z - 0.2], [x + 0.75, 1.23, z + 0.22], scaleRgb(look.timber, 1.1), scaleRgb(look.timber, 1.1), 0.8);
    for (const s of [-0.6, 0.6]) b.box([x + s - 0.05, 0.6, z - 0.16], [x + s + 0.05, 1.15, z + 0.18], BEAM);
  }
  b.surf = SURF.plain;
}
