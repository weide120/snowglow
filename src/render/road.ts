import * as THREE from 'three/webgpu';
import { World } from '../gen/terrain';
import { LOT, LotEntry, lotEntry } from '../gen/carPark';
import { HOUSE_SCALE } from '../gen/houses';
import { ROAD_HALF, Roadway, roadwayOf } from '../gen/roadway';
import { MeshBuilder, SURF, V3, rgb } from './meshBuilder';
import { createTarmac } from './tarmac';

/**
 * The valley road: a strip of ploughed tarmac laid on the ground. In winter the plough leaves a
 * bank of snow either side of it; in summer there is a gravel shoulder and nothing more.
 */
export interface Road {
  group: THREE.Group;
  /** the roads in from the valley road: one to each car park, along its line where it has one */
  setSpurs(list: { x: number; y: number; z: number; rot: number; r: number; line?: number[] }[], stamp?: number): void;
  /** the way each of them runs, from the valley road to the lot, in the order they were given; none where there is no road to it */
  readonly lines: (number[] | null)[];
  /** banks of ploughed snow, or the summer's shoulder */
  setSummer(on: boolean): void;
}

interface Strip {
  tarmac: THREE.Mesh;
  banks: THREE.Mesh;
  verge: THREE.Mesh;
  /** the mouths of its underpasses, or none */
  mouths: THREE.Mesh | null;
}

/** Does a piste lie over this spot? (A road goes under a piste: cars and skiers do not meet.) */
function underPiste(world: World, x: number, z: number): boolean {
  const i = Math.round((x + world.size / 2) / world.cell);
  const j = Math.round((z + world.size / 2) / world.cell);
  if (i < 0 || j < 0 || i >= world.grid || j >= world.grid) return false;
  return world.pisteCover[j * world.grid + i] > 0.5;
}

/**
 * A strip of road along a line of x,z points, laid on the ground. With `dive` it goes under any
 * piste in its way: nothing is drawn there, and a concrete mouth stands where it goes in and out.
 */
function strip(world: World, r: number[], half: number, material: THREE.Material, tarmac: THREE.Material, dive = false, way: Roadway | null = null): Strip {
  const n = r.length / 2;
  const tb = new MeshBuilder();
  const bb = new MeshBuilder();
  const vb = new MeshBuilder();
  // the carriageway: its corners, and where each lies on the road
  const pos: number[] = [];
  const nor: number[] = [];
  const road: number[] = [];
  const run = new Float32Array(n);
  for (let i = 1; i < n; i++) run[i] = run[i - 1] + Math.hypot(r[i * 2] - r[i * 2 - 2], r[i * 2 + 1] - r[i * 2 - 1]);
  /** how far the tarmac reaches at point i on the side of o */
  const reach = (i: number, o: number): number => half + (way ? way.wide[o >= 0 ? 0 : 1][i] : 0);
  const bank = rgb('#8d8778');
  const gravel = rgb('#8f8873');
  const up: V3 = [0, 1, 0];
  /** a point of the cross-section: `o` metres to the left of the middle line, lifted off the ground */
  const at = (i: number, o: number, lift: number): V3 => {
    const a = Math.max(0, i - 1);
    const c = Math.min(n - 1, i + 1);
    let tx = r[c * 2] - r[a * 2];
    let tz = r[c * 2 + 1] - r[a * 2 + 1];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    const x = r[i * 2] - tz * o;
    const z = r[i * 2 + 1] + tx * o;
    // the carriageway is level across: it takes its height from the middle line
    const edge = way ? way.height(i, o) - 0.32 : world.heightAt(r[i * 2], r[i * 2 + 1]);
    return [x, (Math.abs(o) <= reach(i, o) + 0.01 ? edge : Math.max(world.heightAt(x, z), edge - 0.3)) + lift, z];
  };
  const concrete = rgb('#9a978f');
  const dark = rgb('#1b1d21');
  /** the mouth of the underpass at point i, facing back along the road (`dir` -1) or on along it (+1) */
  const mouth = (i: number, dir: number): void => {
    const a = Math.max(0, i - 1);
    const c = Math.min(n - 1, i + 1);
    let tx = r[c * 2] - r[a * 2];
    let tz = r[c * 2 + 1] - r[a * 2 + 1];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l;
    tz /= l;
    const x = r[i * 2];
    const z = r[i * 2 + 1];
    const y = world.heightAt(x, z);
    const w = half + 1.4;
    const p = (o: number, h: number, back: number): V3 => [x - tz * o + tx * back, y + h, z + tx * o + tz * back];
    const out: V3 = [-tx * dir, 0, -tz * dir];
    // two piers, a lintel, and the dark of the tunnel between them
    const wall = (o0: number, o1: number, h0: number, h1: number, col: typeof dark, back: number) => {
      const q: [V3, V3, V3, V3] = [p(o0, h0, back), p(o1, h0, back), p(o1, h1, back), p(o0, h1, back)];
      if (dir > 0) tb.quad(q[1], q[0], q[3], q[2], col, out, 0);
      else tb.quad(q[0], q[1], q[2], q[3], col, out, 0);
    };
    wall(-w, -w + 1.1, 0, 5.2, concrete, 0);
    wall(w - 1.1, w, 0, 5.2, concrete, 0);
    wall(-w, w, 4.3, 5.2, concrete, 0);
    wall(-w + 1.1, w - 1.1, 0.3, 4.3, dark, dir * 0.4);
    // (a lid of earth behind it, so that the mouth does not stand as a bare wall on level ground)
    tb.quad(p(-w, 5.2, 0), p(w, 5.2, 0), p(w, 0.4, dir * 9), p(-w, 0.4, dir * 9), concrete, up, 1);
  };
  const hidden = (i: number): boolean => dive && underPiste(world, (r[i * 2] + r[i * 2 + 2]) / 2, (r[i * 2 + 1] + r[i * 2 + 3]) / 2);
  for (let i = 0; i + 1 < n; i++) {
    if (hidden(i)) {
      if (i > 0 && !hidden(i - 1)) mouth(i, 1);
      if (i + 2 < n && !hidden(i + 1)) mouth(i + 1, -1);
      continue;
    }
    const across = (k: number): number[] => [-reach(k, -1), -half, 0, half, reach(k, 1)];
    const a0 = across(i);
    const a1 = across(i + 1);
    for (let k = 0; k < 4; k++) {
      if (a0[k + 1] - a0[k] < 0.01 && a1[k + 1] - a1[k] < 0.01) continue;
      const q: [number, number][] = [[i, a0[k]], [i + 1, a1[k]], [i + 1, a1[k + 1]], [i, a0[k + 1]]];
      for (const c of [0, 2, 1, 0, 3, 2]) {
        const [w, o] = q[c];
        const p = at(w, o, 0.32);
        pos.push(p[0], p[1], p[2]);
        nor.push(0, 1, 0);
        // (at the very middle the side is the one the quad is on)
        road.push(o, run[w], reach(w, k < 2 ? -1 : 1), dive || !way ? 1 : 0);
      }
    }
    for (const s of [-1, 1]) {
      // the banks the plough leaves (wound so that both face the sky)
      const wind = (a: V3, b: V3, c: V3, d: V3, col: typeof bank, into: MeshBuilder, snow: number) => (s < 0 ? into.quad(b, a, d, c, col, up, snow) : into.quad(a, b, c, d, col, up, snow));
      const [h0, h1] = [reach(i, s), reach(i + 1, s)];
      wind(at(i, s * h0, 0.32), at(i + 1, s * h1, 0.32), at(i + 1, s * (h1 + 1.3), 0.95), at(i, s * (h0 + 1.3), 0.95), bank, bb, 1);
      wind(at(i, s * (h0 + 1.3), 0.95), at(i + 1, s * (h1 + 1.3), 0.95), at(i + 1, s * (h1 + 3.4), 0.05), at(i, s * (h0 + 3.4), 0.05), bank, bb, 1);
      // summer: a shoulder of gravel that falls to the grass
      wind(at(i, s * h0, 0.32), at(i + 1, s * h1, 0.32), at(i + 1, s * (h1 + 1.5), 0.06), at(i, s * (h0 + 1.5), 0.06), gravel, vb, 0);
    }
  }
  const mesh = (b: MeshBuilder): THREE.Mesh => {
    const m = new THREE.Mesh(b.build(), material);
    m.castShadow = false;
    m.receiveShadow = true;
    m.frustumCulled = false;
    return m;
  };
  if (way) {
    // poles to find the road by when it snows: every 26 m by turns, orange and black; in summer white posts
    const orange = rgb('#e2701f');
    const black = rgb('#1d1f23');
    const white = rgb('#ecebe6');
    let k = 0;
    for (let i = 4; i + 4 < n; i++) {
      if (Math.floor(run[i] / 13) === Math.floor(run[i - 1] / 13)) continue;
      const s = k++ % 2 ? 1 : -1;
      const p = at(i, s * (reach(i, s) + 0.75), 0);
      const y = world.heightAt(p[0], p[2]);
      for (let q = 0; q < 5; q++) bb.box([p[0] - 0.05, y + q * 0.6, p[2] - 0.05], [p[0] + 0.05, y + (q + 1) * 0.6, p[2] + 0.05], q % 2 ? orange : black);
      vb.box([p[0] - 0.09, y, p[2] - 0.09], [p[0] + 0.09, y + 1.15, p[2] + 0.09], white);
      vb.box([p[0] - 0.1, y + 0.82, p[2] - 0.1], [p[0] + 0.1, y + 0.98, p[2] + 0.1], black);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aRoad', new THREE.Float32BufferAttribute(road, 4));
  const top = new THREE.Mesh(g, tarmac);
  top.receiveShadow = true;
  top.frustumCulled = false;
  return { tarmac: top, banks: mesh(bb), verge: mesh(vb), mouths: tb.triangles ? mesh(tb) : null };
}

const smooth = (t: number): number => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

export function createRoad(world: World, material: THREE.Material): Road | null {
  const r = world.road;
  if (r.length < 8) return null;
  const group = new THREE.Group();
  const way = roadwayOf(world);
  const tarmac = createTarmac();
  const main = strip(world, r, ROAD_HALF, material, tarmac, false, way);
  group.add(main.tarmac, main.banks, main.verge);
  // a blue P where the places at the roadside begin, for those who come from either end
  const sb = new MeshBuilder();
  const sign = (x: number, y: number, z: number, yaw: number): void => {
    const blue = rgb('#1f5fae');
    const white = rgb('#f4f4f0');
    sb.push(new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z));
    sb.surf = SURF.steel;
    sb.box([-0.07, -0.5, -0.07], [0.07, 4.1, 0.07], rgb('#8a8f96'));
    sb.surf = SURF.paint;
    sb.box([-0.86, 2.5, 0.07], [0.86, 4.22, 0.12], white);
    sb.box([-0.79, 2.57, 0.1], [0.79, 4.15, 0.14], blue);
    sb.surf = SURF.plain;
    for (const [x0, y0, x1, y1] of [[-0.4, 2.8, -0.16, 3.92], [-0.4, 3.7, 0.3, 3.92], [-0.4, 3.2, 0.3, 3.42], [0.16, 3.26, 0.42, 3.86]]) sb.box([x0, y0, 0.13], [x1, y1, 0.16], white);
    sb.pop();
  };
  const at = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
  for (const side of [1, -1] as const) {
    const row = way ? way.slots.filter((b) => b.side === side).map((b) => b.s * side) : [];
    if (!way || !row.length) continue;
    way.point((Math.min(...row) - 12) * side, side * (ROAD_HALF + 1.7), at);
    sign(at.x, world.heightAt(at.x, at.z), at.z, Math.atan2(-at.tx * side, -at.tz * side));
  }
  let spurs: Strip[] = [];
  const own = sb.triangles ? new THREE.Mesh(sb.build(), material) : null;
  if (own) {
    own.castShadow = true;
    group.add(own);
  }
  let key = '';
  let lines: (number[] | null)[] = [];
  /** the snow the plough has pushed up round the car parks, but for a gap where the road comes in */
  let heaps: THREE.Mesh | null = null;
  const heap = (b: MeshBuilder, to: { x: number; y: number; z: number; rot: number }, gap: LotEntry | null): void => {
    // one ridge round three sides, or its parts either side of the gap; it lies on the ground as it is
    const snow = rgb('#eef3fa');
    const { hx, hz } = LOT;
    const c = Math.cos(to.rot);
    const s = Math.sin(to.rot);
    const path: [number, number, number, number][] = [];
    const bend = 2.2;
    const line = (x0: number, z0: number, x1: number, z1: number, nx: number, nz: number): void => {
      const n = Math.round(Math.hypot(x1 - x0, z1 - z0) / 1.1);
      for (let i = 0; i <= n; i++) path.push([x0 + ((x1 - x0) * i) / n, z0 + ((z1 - z0) * i) / n, nx, nz]);
    };
    const turn = (x: number, z: number, a0: number): void => {
      for (let i = 1; i < 4; i++) {
        const a = a0 + (i / 4) * (Math.PI / 2);
        path.push([x + Math.cos(a) * bend, z + Math.sin(a) * bend, Math.cos(a), Math.sin(a)]);
      }
    };
    line(-hx, hz - 0.5, -hx, -hz + bend, -1, 0);
    turn(-hx + bend, -hz + bend, Math.PI);
    line(-hx + bend, -hz, hx - bend, -hz, 0, -1);
    turn(hx - bend, -hz + bend, Math.PI * 1.5);
    line(hx, -hz + bend, hx, hz - 0.5, 1, 0);
    // across: from the tarmac up over the crest and down the outside
    const ACROSS = [-0.15, 0.45, 0.95, 1.6, 2.5];
    const RISE = [0, 0.74, 1, 0.66, 0];
    b.forceSnow = 2;
    let last: V3[] | null = null;
    let lastN: V3[] | null = null;
    path.forEach(([x, z, nx, nz], k) => {
      const open = gap ? smooth((Math.hypot(x - gap.x, z - gap.z) - 3.6) / 2.6) : 1;
      const end = Math.min(1, (k + 0.4) / 3, (path.length - 0.6 - k) / 3);
      const full = open * end;
      if (full < 0.02) {
        last = null;
        return;
      }
      const h = full * (0.85 + 0.2 * Math.sin(k * 0.9 + to.x) + 0.14 * Math.sin(k * 2.3));
      const w = 0.85 + 0.2 * Math.sin(k * 1.3 + to.z);
      const now: V3[] = ACROSS.map((o, i) => {
        const lx = (x + nx * o * w) * HOUSE_SCALE;
        const lz = (z + nz * o * w) * HOUSE_SCALE;
        const wx = to.x + c * lx + s * lz;
        const wz = to.z + c * lz - s * lx;
        const ground = i < 2 ? to.y : world.heightAt(wx, wz);
        return [wx, (i === 0 || i === 4 ? ground - 0.35 : Math.max(ground, i === 2 ? to.y : ground) + RISE[i] * h), wz];
      });
      const out: V3 = [c * nx + s * nz, 0, c * nz - s * nx];
      const nn: V3[] = [-1, -0.7, 0, 0.6, 0.8].map((t) => [out[0] * t, 1, out[2] * t]);
      if (last && lastN) for (let i = 0; i < 4; i++) {
        const m: V3 = [nn[i][0] + nn[i + 1][0], 2, nn[i][2] + nn[i + 1][2]];
        b.quad(last[i], now[i], now[i + 1], last[i + 1], snow, m);
      }
      last = now;
      lastN = nn;
    });
    b.forceSnow = null;
  };
  let summer = false;
  const show = (s: Strip) => {
    s.banks.visible = !summer;
    s.verge.visible = summer;
    if (heaps) heaps.visible = !summer;
  };
  show(main);
  return {
    group,
    get lines() {
      return lines;
    },
    setSummer(on) {
      if (on === summer) return;
      summer = on;
      show(main);
      for (const s of spurs) show(s);
    },
    setSpurs(list, stamp = 0) {
      const k = `${stamp};` + list.map((to) => `${Math.round(to.x)},${Math.round(to.z)}${to.line ? `:${to.line.length}:${Math.round(to.line[0])},${Math.round(to.line[1])},${Math.round(to.line[to.line.length >> 2 << 1])}` : ''}`).join(';');
      if (k === key) return;
      key = k;
      for (const spur of spurs) {
        for (const m of [spur.tarmac, spur.banks, spur.verge, spur.mouths]) {
          if (!m) continue;
          group.remove(m);
          m.geometry.dispose();
        }
      }
      spurs = [];
      lines = list.map(() => null);
      if (heaps) {
        group.remove(heaps);
        heaps.geometry.dispose();
        heaps = null;
      }
      const hb = new MeshBuilder();
      for (const [q0, to] of list.entries()) {
        if (to.line && to.line.length >= 4) {
          // along the way it was laid, to the edge of the lot
          const entry = lotEntry(to, to.line);
          const line = entry.line;
          heap(hb, to, entry);
          lines[q0] = to.line.slice();
          const spur = strip(world, line, 3.2, material, tarmac, true);
          show(spur);
          group.add(spur.tarmac, spur.banks, spur.verge, ...(spur.mouths ? [spur.mouths] : []));
          spurs.push(spur);
          continue;
        }
        // from the nearest point of the road straight to the edge of the lot
        let bx = r[0];
        let bz = r[1];
        let bd = Infinity;
        for (let q = 0; q < r.length; q += 2) {
          const d = Math.hypot(r[q] - to.x, r[q + 1] - to.z);
          if (d < bd) {
            bd = d;
            bx = r[q];
            bz = r[q + 1];
          }
        }
        const len = bd - to.r * 0.2;
        if (len < 8 || bd > 400) {
          heap(hb, to, null);
          continue;
        }
        const line: number[] = [];
        const steps = Math.max(2, Math.ceil(len / 6));
        for (let q = 0; q <= steps; q++) line.push(bx + ((to.x - bx) / bd) * len * (q / steps), bz + ((to.z - bz) / bd) * len * (q / steps));
        lines[q0] = line.slice();
        const entry = lotEntry(to, line);
        heap(hb, to, entry);
        const spur = strip(world, entry.line, 3.2, material, tarmac);
        show(spur);
        group.add(spur.tarmac, spur.banks, spur.verge, ...(spur.mouths ? [spur.mouths] : []));
        spurs.push(spur);
      }
      if (hb.triangles) {
        heaps = new THREE.Mesh(hb.build(), material);
        heaps.receiveShadow = true;
        heaps.castShadow = true;
        heaps.frustumCulled = false;
        heaps.visible = !summer;
        group.add(heaps);
      }
    },
  };
}
