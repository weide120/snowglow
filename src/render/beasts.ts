import * as THREE from 'three/webgpu';
import { Fn, attribute, cos, float, floor, fract, max, mix, mod, positionGeometry, positionLocal, referenceAttribute, sin, smoothstep, step, time, varying, vec3, vec4 } from 'three/tsl';
import { applyWorldLighting } from './lighting';
import { MeshBuilder, RGB, V3, mixRgb, rgb } from './meshBuilder';
import { N, U } from './shared';

/**
 * The animals, as models. All face +z and stand on the ground. A part says by `aData.x` how it moves:
 * 0 not at all, 1..4 a leg (left hind, left fore, right hind, right fore), 5 the neck, 6 the head,
 * 7 the tail; `aLimb` holds its joints: for a leg the hip and the knee (height, then how far
 * forward), for the neck and tail the joint and how much of the turn a point takes. The graphics card
 * does the moving. `aData.y` 1: this part is of the coat's colour.
 */
const DARK = rgb('#1d1714');

class Body {
  b = new MeshBuilder();
  limb: number[] = [];
  private joint: (p: V3) => [number, number, number, number] = () => [0, 0, 0, 0];

  part(kind: number, coat: boolean | 2, joint: (p: V3) => [number, number, number, number], draw: () => void): void {
    this.b.forceSnow = kind;
    this.b.forceGlow = Number(coat);
    this.joint = joint;
    draw();
    this.settle();
  }

  private settle(): void {
    for (let i = this.limb.length / 4; i < this.b.pos.length / 3; i++) this.limb.push(...this.joint([this.b.pos[i * 3], this.b.pos[i * 3 + 1], this.b.pos[i * 3 + 2]]));
  }

  /**
   * A rounded tube through points [x, y, z, half its width, half its depth]; closed and rounded off
   * at both ends. `col` may depend on the height of the side that is painted (−1 below .. 1 above).
   */
  tube(ps: [number, number, number, number, number][], sides: number, col: RGB | ((up: number, k: number) => RGB), cap0 = 0.6, cap1 = 0.6): void {
    const n = ps.length;
    const paint = typeof col === 'function' ? col : () => col;
    const ways = ps.map((_, k) => {
      const a = ps[Math.max(0, k - 1)];
      const b = ps[Math.min(n - 1, k + 1)];
      return new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    });
    const at = (k: number, i: number): { p: V3; n: V3; c: RGB } => {
      const [x, y, z, w, d] = ps[k];
      const v = new THREE.Vector3().crossVectors(ways[k], new THREE.Vector3(1, 0, 0)).normalize();
      if (v.y < -0.01 || (Math.abs(v.y) <= 0.01 && v.z < 0)) v.negate();
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const m = new THREE.Vector3(c / w, 0, 0).addScaledVector(v, s / d).normalize();
      const lo = ps[Math.max(0, k - 1)];
      const hi = ps[Math.min(n - 1, k + 1)];
      const lean = (lo[3] - hi[3] + lo[4] - hi[4]) / 2 / Math.max(0.03, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]));
      m.addScaledVector(ways[k], Math.max(-1.2, Math.min(1.2, lean))).normalize();
      return { p: [x + c * w, y + v.y * s * d, z + v.z * s * d], n: [m.x, m.y, m.z], c: paint(s, k) };
    };
    for (let k = 0; k + 1 < n; k++) for (let i = 0; i < sides; i++) {
      const [a, d, e, f] = [at(k, i), at(k, i + 1), at(k + 1, i + 1), at(k + 1, i)];
      this.b.smooth(a.p, d.p, e.p, a.n, d.n, e.n, a.c, d.c, e.c);
      this.b.smooth(a.p, e.p, f.p, a.n, e.n, f.n, a.c, e.c, f.c);
    }
    for (const [k, cap, g] of [[0, cap0, -1], [n - 1, cap1, 1]]) {
      if (!cap) continue;
      const w = ways[k];
      const r = ((ps[k][3] + ps[k][4]) / 2) * cap * g;
      const tip: V3 = [ps[k][0] + w.x * r, ps[k][1] + w.y * r, ps[k][2] + w.z * r];
      for (let i = 0; i < sides; i++) {
        const a = at(k, i);
        const d = at(k, i + 1);
        const t = (q: V3): V3 => [q[0] + w.x * g * 0.6, q[1] + w.y * g * 0.6, q[2] + w.z * g * 0.6];
        this.b.smooth(a.p, d.p, tip, t(a.n), t(d.n), [w.x * g, w.y * g, w.z * g], a.c, d.c, paint(0, k));
      }
    }
  }

  build(): THREE.BufferGeometry {
    const g = this.b.build();
    g.deleteAttribute('aSurf');
    g.setAttribute('aLimb', new THREE.Float32BufferAttribute(this.limb, 4));
    return g;
  }
}

/** Where a kind of animal bends, and how far. */
export interface Joints {
  /** the shoulder end of the neck, and the poll: [height, forward] */
  neck: [number, number];
  poll: [number, number];
  /** how far the neck goes down to graze, and how much of it the head takes back, radians */
  down: number;
  back: number;
  /** how far the legs swing in a walk and in a run */
  swing: [number, number];
  cow: boolean;
}

export const COW_JOINTS: Joints = { neck: [1.14, 0.58], poll: [1.5, 1.08], down: 1.36, back: 0.62, swing: [0.34, 0.6], cow: true };
export const CHAMOIS_JOINTS: Joints = { neck: [0.93, 0.4], poll: [1.36, 0.68], down: 2.02, back: 1.0, swing: [0.4, 0.85], cow: false };

const still = (): [number, number, number, number] => [0, 0, 0, 0];
const WHITE = rgb('#ffffff');

/** One leg: from the hip over the knee to the hoof. */
function leg(o: Body, k: number, x: number, hip: [number, number], knee: [number, number], foot: number, r: [number, number, number, number], coat: boolean, upper: RGB, lower: RGB, hoof: RGB): void {
  o.part(k, coat, () => [hip[0], hip[1], knee[0], knee[1]], () => {
    o.tube([[x * 0.86, hip[0] + r[0] * 0.5, hip[1], r[0] * 0.7, r[0] * 1.25], [x, (hip[0] + knee[0]) / 2 + 0.05, (hip[1] * 0.6 + knee[1] * 0.4), r[1] * 1.1, r[1] * 1.5], [x, knee[0], knee[1], r[2] * 1.1, r[2] * 1.2]], 6, upper, 0.3, 0);
  });
  o.part(k, false, () => [hip[0], hip[1], knee[0], knee[1]], () => {
    o.tube([[x, knee[0] + 0.005, knee[1], r[2] * 1.12, r[2] * 1.22], [x, knee[0] * 0.6, knee[1] * 0.5 + foot * 0.5, r[3], r[3]], [x, 0.1, foot, r[3], r[3]]], 6, lower, 0.2, 0);
    o.tube([[x, 0.11, foot, r[3] * 1.15, r[3] * 1.2], [x, 0.0, foot + 0.02, r[3] * 1.35, r[3] * 1.5]], 6, hoof, 0, 0.01);
  });
}

export function buildCow(): THREE.BufferGeometry {
  const o = new Body();
  const belly = rgb('#efe8da');
  const pink = rgb('#dba396');
  const horn = rgb('#d8cdb4');
  const hoof = rgb('#3b3029');
  // the coat itself is white here: the material paints it, patch by patch
  o.part(0, true, still, () => {
    o.tube([
      [0, 1.18, -0.93, 0.15, 0.17],
      [0, 1.15, -0.84, 0.27, 0.27],
      [0, 1.09, -0.55, 0.33, 0.33],
      [0, 1.03, -0.12, 0.38, 0.4],
      [0, 1.02, 0.22, 0.36, 0.41],
      [0, 1.06, 0.52, 0.28, 0.37],
      [0, 1.13, 0.72, 0.18, 0.26],
    ], 10, WHITE, 0.5, 0.5);
  });
  // the udder
  o.part(0, false, still, () => {
    o.tube([[0, 0.78, -0.52, 0.12, 0.1], [0, 0.68, -0.42, 0.18, 0.13], [0, 0.7, -0.25, 0.14, 0.1]], 7, pink);
    for (const s of [-1, 1]) for (const z of [-0.45, -0.32]) o.tube([[s * 0.08, 0.6, z, 0.025, 0.025], [s * 0.08, 0.52, z, 0.02, 0.02]], 4, pink, 0, 0.5);
  });
  for (const s of [-1, 1]) {
    leg(o, s < 0 ? 1 : 3, s * 0.2, [0.98, -0.68], [0.5, -0.8], -0.74, [0.2, 0.13, 0.068, 0.05], true, WHITE, belly, hoof);
    leg(o, s < 0 ? 2 : 4, s * 0.19, [0.9, 0.48], [0.45, 0.5], 0.49, [0.17, 0.1, 0.066, 0.05], true, WHITE, belly, hoof);
  }
  const [ny, nz] = COW_JOINTS.neck;
  o.part(5, true, (p) => [ny, nz, Math.max(0, Math.min(1, (Math.hypot(p[1] - ny, p[2] - nz) - 0.08) / 0.3)), 0], () => {
    o.tube([[0, 1.1, 0.5, 0.16, 0.2], [0, 1.17, 0.64, 0.18, 0.265], [0, 1.24, 0.76, 0.16, 0.24], [0, 1.4, 0.98, 0.12, 0.17], [0, 1.48, 1.1, 0.12, 0.13]], 8, WHITE, 0.2, 0.5);
  });
  // a strap, and the bell on it
  o.part(5, false, () => [ny, nz, 1, 0], () => {
    o.tube([[0, 1.34, 0.86, 0.155, 0.215], [0, 1.37, 0.91, 0.15, 0.208]], 8, rgb('#6e3d22'), 0, 0);
    o.tube([[0, 1.14, 0.99, 0.045, 0.045], [0, 1.08, 1.01, 0.075, 0.06], [0, 0.98, 1.03, 0.095, 0.08]], 6, rgb('#c79a34'), 0.3, 0.2);
  });
  const face = (up: number, k: number): RGB => (k > 2 ? pink : up > 0.4 || k < 1 ? WHITE : belly);
  // (aData.y 2: white on a patched cow, the coat's own on a brown one)
  o.part(6, 2, () => [ny, nz, 1, 0], () => {
    o.tube([[0, 1.52, 1.04, 0.13, 0.12], [0, 1.47, 1.18, 0.15, 0.14], [0, 1.35, 1.36, 0.11, 0.115], [0, 1.24, 1.52, 0.095, 0.095], [0, 1.2, 1.57, 0.085, 0.08]], 8, face, 0.6, 0.35);
  });
  o.part(6, false, () => [ny, nz, 1, 0], () => {
    for (const s of [-1, 1]) {
      // eyes, nostrils and horns
      o.tube([[s * 0.13, 1.475, 1.23, 0.012, 0.02], [s * 0.138, 1.465, 1.255, 0.012, 0.018]], 6, DARK, 0.7, 0.7);
      o.tube([[s * 0.045, 1.225, 1.585, 0.018, 0.02], [s * 0.045, 1.215, 1.605, 0.014, 0.016]], 4, rgb('#7d4a44'), 0.3, 0.3);
      o.tube([[s * 0.09, 1.6, 1.05, 0.032, 0.032], [s * 0.2, 1.66, 1.06, 0.026, 0.026], [s * 0.25, 1.78, 1.1, 0.012, 0.012]], 5, horn, 0, 0.8);
    }
  });
  o.part(6, true, () => [ny, nz, 1, 0], () => {
    for (const s of [-1, 1]) o.tube([[s * 0.13, 1.55, 1.08, 0.03, 0.03], [s * 0.24, 1.53, 1.06, 0.05, 0.065], [s * 0.34, 1.48, 1.05, 0.02, 0.025]], 5, WHITE, 0, 0.5);
    // the coat comes down over the cheeks
    o.tube([[0, 1.53, 1.035, 0.138, 0.13], [0, 1.485, 1.17, 0.157, 0.146]], 8, WHITE, 0.6, 0);
  });
  o.part(7, true, (p) => [1.28, -0.95, Math.max(0, Math.min(1, (1.28 - p[1]) / 0.75)), 0], () => {
    o.tube([[0, 1.3, -0.93, 0.035, 0.035], [0, 1.15, -1.02, 0.028, 0.028], [0, 0.7, -1.02, 0.02, 0.02]], 5, WHITE, 0.4, 0);
    o.tube([[0, 0.72, -1.02, 0.025, 0.025], [0, 0.6, -1.03, 0.055, 0.05], [0, 0.44, -1.03, 0.02, 0.02]], 5, rgb('#e6dcc8'), 0.4, 0.6);
  });
  return o.build();
}

export function buildChamois(): THREE.BufferGeometry {
  const o = new Body();
  const pale = rgb('#d8c7a8');
  const coat = (up: number): RGB => (up < -0.75 ? mixRgb(WHITE, pale, 0.4) : up > 0.85 ? rgb('#c4bcb4') : WHITE);
  o.part(0, true, still, () => {
    o.tube([
      [0, 0.88, -0.56, 0.1, 0.12],
      [0, 0.87, -0.48, 0.17, 0.19],
      [0, 0.84, -0.22, 0.2, 0.215],
      [0, 0.82, 0.1, 0.2, 0.235],
      [0, 0.84, 0.34, 0.17, 0.235],
      [0, 0.9, 0.48, 0.11, 0.16],
    ], 9, coat, 0.5, 0.5);
  });
  o.part(0, false, still, () => {
    // the pale rump
    o.tube([[0, 0.9, -0.6, 0.085, 0.1], [0, 0.885, -0.555, 0.112, 0.13]], 7, pale, 0.4, 0);
  });
  for (const s of [-1, 1]) {
    leg(o, s < 0 ? 1 : 3, s * 0.12, [0.82, -0.4], [0.42, -0.5], -0.46, [0.13, 0.078, 0.038, 0.027], true, WHITE, rgb('#241b16'), DARK);
    leg(o, s < 0 ? 2 : 4, s * 0.11, [0.74, 0.32], [0.37, 0.34], 0.335, [0.11, 0.06, 0.037, 0.027], true, WHITE, rgb('#241b16'), DARK);
  }
  const [ny, nz] = CHAMOIS_JOINTS.neck;
  o.part(5, true, (p) => [ny, nz, Math.max(0, Math.min(1, (Math.hypot(p[1] - ny, p[2] - nz) - 0.05) / 0.22)), 0], () => {
    o.tube([[0, 0.89, 0.34, 0.1, 0.12], [0, 0.99, 0.44, 0.112, 0.16], [0, 1.08, 0.5, 0.1, 0.14], [0, 1.26, 0.6, 0.082, 0.105], [0, 1.36, 0.66, 0.078, 0.085]], 8, WHITE, 0.2, 0.5);
  });
  o.part(6, false, () => [ny, nz, 1, 0], () => {
    // a pale face with the dark band through the eye
    const face = (up: number, k: number): RGB => (k >= 4 ? DARK : up < 0.2 ? pale : k < 1 ? rgb('#5a4638') : rgb('#e2d3b8'));
    o.tube([[0, 1.385, 0.63, 0.078, 0.08], [0, 1.37, 0.72, 0.082, 0.086], [0, 1.31, 0.84, 0.058, 0.062], [0, 1.255, 0.94, 0.044, 0.046], [0, 1.235, 0.975, 0.034, 0.034]], 8, face, 0.5, 0.5);
    for (const s of [-1, 1]) {
      o.tube([[s * 0.068, 1.4, 0.68, 0.016, 0.026], [s * 0.074, 1.375, 0.755, 0.016, 0.03], [s * 0.05, 1.29, 0.89, 0.012, 0.018]], 5, rgb('#2a1f19'), 0.4, 0.4);
      // up, and hooked back at the tip
      o.tube([[s * 0.035, 1.44, 0.7, 0.02, 0.02], [s * 0.045, 1.58, 0.735, 0.016, 0.016], [s * 0.055, 1.68, 0.725, 0.013, 0.013], [s * 0.06, 1.7, 0.68, 0.01, 0.01], [s * 0.062, 1.655, 0.645, 0.006, 0.006]], 5, DARK, 0, 0.8);
      o.tube([[s * 0.06, 1.43, 0.63, 0.02, 0.022], [s * 0.105, 1.5, 0.6, 0.03, 0.026], [s * 0.125, 1.565, 0.58, 0.01, 0.01]], 5, rgb('#4b3a2e'), 0, 0.6);
    }
  });
  o.part(7, false, (p) => [0.96, -0.58, Math.max(0, (0.96 - p[1]) / 0.16), 0], () => {
    o.tube([[0, 0.97, -0.57, 0.03, 0.03], [0, 0.9, -0.66, 0.035, 0.03], [0, 0.82, -0.67, 0.012, 0.012]], 5, DARK, 0.4, 0.6);
  });
  return o.build();
}

/** `aMove` per animal: how far through its stride (radians), how much it strides (below nought: how far it lies), head down 0..1, and running 0..1 (a cow's: its breed × 10 and its own number). */
export function createBeastMaterial(j: Joints): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial();
  const aColor: N = attribute('aColor', 'vec3');
  const aData: N = attribute('aData', 'vec2');
  const aLimb: N = attribute('aLimb', 'vec4');
  const aMove: N = attribute('aMove', 'vec4');
  const breed: N = varying(floor(aMove.w.div(10).add(0.001)));
  const seed: N = varying(mod(aMove.w, 10));
  const coat: N = varying(aData.y);
  const own: N = varying(aColor);
  const at: N = varying(positionGeometry);
  mat.colorNode = Fn(() => {
    if (!j.cow) {
      // nearly black in the winter, fawn in the summer
      const c: N = mix(vec3(...rgb('#58402f')), vec3(...rgb('#a87648')), U.season);
      return own.mul(mix(vec3(1), c, coat));
    }
    // red and white, brown all over, black and white: no two with the same patches
    const p: N = at.mul(vec3(2.6, 3, 3.1)).add(vec3(seed.mul(3.7), seed.mul(1.9), seed.mul(5.3)));
    const n: N = sin(p.x.add(sin(p.z.mul(1.3)).mul(1.4))).add(sin(p.y.mul(1.1).add(sin(p.x.mul(0.9).add(p.z)).mul(1.2)))).add(sin(p.z.mul(1.5).add(p.y.mul(0.7))));
    const patch: N = smoothstep(-0.62, -0.44, n.add(fract(seed.mul(1.7)).sub(0.5).mul(0.9)));
    const is1: N = step(0.5, breed).mul(step(breed, 1.5));
    const is2: N = step(1.5, breed);
    const red: N = mix(vec3(...rgb('#8f4726')), vec3(...rgb('#a8623a')), fract(seed.mul(2.3)));
    const grey: N = mix(vec3(...rgb('#7a6450')), vec3(...rgb('#9b836b')), smoothstep(1.35, 0.7, at.y));
    const main: N = mix(mix(red, grey, is1), vec3(...rgb('#26221f')), is2);
    const c: N = mix(vec3(...rgb('#eee6d8')), main, max(patch, is1));
    const face: N = step(1.5, coat);
    return own.mul(mix(vec3(1), mix(c, mix(vec3(1), grey.mul(0.85), is1), face), coat.min(1)));
  })();
  mat.positionNode = Fn(() => {
    const p: N = positionGeometry.toVar();
    const kind: N = aData.x;
    const is = (k: number): N => step(k - 0.5, kind).mul(step(kind, k + 0.5));
    const run: N = j.cow ? float(0) : aMove.w;
    const legs: N = step(0.5, kind).mul(step(kind, 4.5));
    const lie: N = max(0, aMove.y.negate());
    const go: N = max(0, aMove.y);
    // which foot when: one after the other in a walk, the hind pair and then the fore pair in a run
    const walkAt: N = is(2).mul(0.25).add(is(3).mul(0.5)).add(is(4).mul(0.75));
    const runAt: N = is(2).mul(0.5).add(is(3).mul(0.09)).add(is(4).mul(0.6));
    const phase: N = aMove.x.sub(mix(walkAt, runAt, run).mul(6.2832));
    const fore: N = is(2).add(is(4));
    const swing: N = sin(phase).mul(go).mul(mix(float(j.swing[0]), float(j.swing[1]), run));
    const bend: N = max(0, cos(phase)).mul(go).mul(mix(float(0.75), float(1.15), run));
    // (lying: the legs folded under it)
    const hip: N = swing.negate().sub(lie.mul(mix(float(1.25), float(1.05), fore)));
    const knee: N = bend.add(lie.mul(2.55));
    const about = (q: N, y: N, z: N, a: N): N => {
      const c = cos(a);
      const s = sin(a);
      const dy = q.y.sub(y);
      const dz = q.z.sub(z);
      return vec3(q.x, y.add(dy.mul(c)).sub(dz.mul(s)), z.add(dy.mul(s)).add(dz.mul(c)));
    };
    const below: N = smoothstep(0.03, -0.03, p.y.sub(aLimb.z));
    const shin: N = about(p, aLimb.z, aLimb.w, knee.mul(below));
    const asLeg: N = about(shin, aLimb.x, aLimb.y, hip);
    // the head first about the poll, and with the neck about the shoulder
    const down: N = aMove.z.mul(j.down).add(sin(aMove.x.mul(2)).mul(go).mul(0.05));
    // (tearing at the grass)
    const nod: N = sin(time.mul(3.1).add(aMove.w.mul(7)).add(aMove.x)).mul(0.07).mul(smoothstep(0.85, 1, aMove.z));
    const headTurn: N = is(6).mul(aMove.z.mul(-j.back).add(nod));
    const asHead: N = about(about(p, float(j.poll[0]), float(j.poll[1]), headTurn), float(j.neck[0]), float(j.neck[1]), down.mul(aLimb.z));
    const flick: N = sin(time.mul(0.31).add(aMove.w.mul(11)));
    const lash: N = sin((time as N).mul(2.3).add(aMove.w.mul(3))).mul(smoothstep(-0.2, 0.7, flick)).mul(0.3);
    const asTail: N = p.add(vec3(lash.mul(aLimb.z), lash.mul(lash).mul(aLimb.z).mul(0.6), 0));
    p.assign(mix(p, asLeg, legs));
    p.assign(mix(p, asHead, is(5).add(is(6))));
    p.assign(mix(p, asTail, is(7)));
    // the back rocks in a run
    const rock: N = sin(aMove.x.add(0.6)).mul(run).mul(go).mul(0.13);
    p.assign(about(p, float(0.8), float(0), rock));
    const place: N = referenceAttribute('instanceMatrix', 'mat4');
    return positionLocal.add(place.mul(vec4(p.sub(positionGeometry), 0)).xyz);
  })();
  applyWorldLighting(mat);
  return mat;
}

/** Eagle with spread wings, fingered at the tips; aData.x: how far along the wing a point is. Faces +z. */
export function buildEagle(): THREE.BufferGeometry {
  const o = new Body();
  const brown = rgb('#6a4c34');
  const under = rgb('#86684a');
  const tip = rgb('#33271f');
  const gold = rgb('#b98e4c');
  o.part(0, false, still, () => {
    o.tube([[0, 0, -0.5, 0.07, 0.05], [0, 0, -0.2, 0.12, 0.1], [0, 0.01, 0.15, 0.13, 0.12], [0, 0.03, 0.38, 0.08, 0.08]], 7, brown);
    o.tube([[0, 0.03, 0.36, 0.075, 0.075], [0, 0.04, 0.5, 0.07, 0.07], [0, 0.03, 0.58, 0.045, 0.045]], 7, gold);
    o.tube([[0, 0.03, 0.59, 0.03, 0.03], [0, 0.0, 0.67, 0.012, 0.02]], 5, rgb('#d9b64a'), 0.2, 0.6);
  });
  const b = o.b;
  b.forceSnow = null;
  b.forceGlow = 0;
  const fan = (a: V3, c: V3, d: V3, cs: [RGB, RGB, RGB], w: [number, number, number]): void => b.tri(a, c, d, cs[0], cs[1], cs[2], [0, 1, 0], w[0], w[1], w[2]);
  // the tail, spread
  for (let i = -2; i < 2; i++) {
    const p = (k: number): V3 => [Math.sin(k * 0.17) * 0.5, 0, -0.42 - Math.cos(k * 0.17) * 0.5];
    fan([0, 0.01, -0.36], p(i), p(i + 1), [under, tip, tip], [0, 0, 0]);
  }
  for (const s of [-1, 1]) {
    const row = (x: number): [V3, V3, number] => {
      const f = x / 1.5;
      return [[s * (0.08 + x), 0.05, 0.27 + 0.13 * Math.sin(f * 2.6)], [s * (0.08 + x), 0.03, -0.26 - 0.1 * Math.sin(f * 2.2)], x / 2.1];
    };
    for (let i = 0; i < 5; i++) {
      const [a, c, w] = row(i * 0.3);
      const [d, e, v] = row(i * 0.3 + 0.3);
      fan(a, c, d, [brown, under, brown], [w, w, v]);
      fan(c, e, d, [under, under, brown], [w, v, v]);
    }
    // the fingers
    const [a, c, w] = row(1.5);
    for (let i = 0; i < 6; i++) {
      const f = i / 6;
      const g = (i + 1) / 6;
      const p = (k: number): V3 => [a[0] + (c[0] - a[0]) * k, 0.04, a[2] + (c[2] - a[2]) * k];
      const out = 0.62 - Math.abs(f - 0.25) * 0.42;
      const end: V3 = [a[0] + s * out, 0.05, a[2] - 0.05 - f * 0.62];
      fan(p(f), p(g), end, [brown, brown, tip], [w, w, 1]);
    }
  }
  const g = b.build();
  g.deleteAttribute('aSurf');
  return g;
}

export const EAGLE_WING = 2.1;
