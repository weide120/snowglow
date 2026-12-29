import * as THREE from 'three/webgpu';
import { MeshBuilder, RGB, V3, rgb } from './meshBuilder';

/**
 * The people, as models: every pose the game draws, in two makes. `fine` is rounded, with helmet and
 * goggles, for whoever is near; the plain one is the same person in a few boxes, for the middle
 * distance; and from far off a speck of a figure is enough.
 *
 * What moves (a walk, a push with the poles, a stride) is one model holding both ends of the
 * movement, and the graphics card swings it from one to the other (see createPersonMaterial).
 *
 * `aData.y` says whose colour a part takes: 0 its own, 1 the jacket's, 2 the trousers', 3 the
 * helmet's or hat's, 4 the bright one of scarf, stripe, goggles and skis. `aData.x`: 1 skis and
 * poles, 2 a snowboard, which only those have who use them. Three more in `aData.y` go by the
 * weather: 5 a glove, 6 a scarf, 7 a sleeve below the elbow, all bare skin when it is warm; 10 a
 * bobble, gone then. And 8 and 9, the frame and the glass of goggles, are for those with skis or a board.
 */
export type PersonPose =
  | 'seated' | 'seatedFar' | 'ski' | 'pole' | 'walk' | 'stand' | 'down' | 'bench' | 'hike' | 'rest' | 'bike' | 'far' | 'town' | 'townStand'
  // on a snowboard: riding, pushing along the flat with one foot out, carrying it, sat in the snow
  | 'board' | 'push' | 'carry' | 'boardSit'
  // on cross-country skis, in the tracks
  | 'stride';

const SKI = rgb('#1f2328');
const SKIN = rgb('#e8b391');
const WHITE = rgb('#ffffff');
const DARK = rgb('#16181c');
const POLE = rgb('#aeb6bd');
const BOOT = rgb('#2a2e35');
const GLOVE = rgb('#24272d');
const PACK = rgb('#56603f');
const BINDING = rgb('#23262c');

const OWN = 0;
const JACKET = 1;
const LEGS = 2;
const HAT = 3;
const BRIGHT = 4;
const HAND = 5;
const SCARF = 6;
const SLEEVE = 7;
const FRAME = 8;
const GLASS = 9;
const BOBBLE = 10;

const M = () => new THREE.Matrix4();
const add = (p: V3, x: number, y: number, z: number): V3 => [p[0] + x, p[1] + y, p[2] + z];
const mid = (p: V3, q: V3, f = 0.5): V3 => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2] + (q[2] - p[2]) * f];

/** What draws a person: a builder, and which make. */
class Pen {
  constructor(
    readonly b: MeshBuilder,
    readonly fine: boolean,
  ) {}

  as(whose: number): this {
    this.b.forceGlow = whose;
    return this;
  }

  /** The frame of a limb that runs from p to q in the fore-and-aft plane: across it, before it, along it. */
  private frame(p: V3, q: V3): { m: THREE.Matrix4; len: number } | null {
    const d = new THREE.Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    const len = d.length();
    if (len < 1e-5) return null;
    d.normalize();
    const v = new THREE.Vector3().crossVectors(d, new THREE.Vector3(1, 0, 0));
    if (v.lengthSq() < 1e-6) v.set(0, 0, 1);
    v.normalize();
    const u = new THREE.Vector3().crossVectors(v, d).normalize();
    return { m: M().makeBasis(u, v, d).setPosition(p[0], p[1], p[2]), len };
  }

  /** An arm or a leg from p to q, thicker at p: rounded, or a box. */
  limb(p: V3, q: V3, r0: number, r1: number, col: RGB, cap = true): void {
    const f = this.frame(p, q);
    if (!f) return;
    this.b.push(f.m);
    if (this.fine) this.rings([[0, r0, r0], [f.len, r1, r1]], 6, col, cap ? r0 * 0.55 : 0, cap ? r1 * 0.55 : 0);
    else this.b.box([-r0, -r0, 0], [r0, r0, f.len], col);
    this.b.pop();
  }

  /** A body along +z of the present frame: rings at a height, so far across and so far through. */
  rings(rs: [number, number, number][], sides: number, col: RGB, cap0 = 0, cap1 = 0): void {
    const at = (k: number, i: number): { p: V3; n: V3 } => {
      const [h, rx, ry] = rs[k];
      const a = ((i + 0.5) / sides) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      // (the way the side leans, from the rings either side of this one)
      const lo = rs[Math.max(0, k - 1)];
      const hi = rs[Math.min(rs.length - 1, k + 1)];
      const lean = (lo[1] - hi[1]) / Math.max(0.02, hi[0] - lo[0]);
      const n: V3 = [c / rx, s / ry, 0];
      const l = Math.hypot(n[0], n[1]);
      return { p: [c * rx, s * ry, h], n: [n[0] / l, n[1] / l, Math.max(-1, Math.min(1, lean))] };
    };
    for (let k = 0; k + 1 < rs.length; k++) {
      for (let i = 0; i < sides; i++) {
        const [a, d, e, f] = [at(k, i), at(k, i + 1), at(k + 1, i + 1), at(k + 1, i)];
        this.b.smooth(a.p, d.p, e.p, a.n, d.n, e.n, col, col, col);
        this.b.smooth(a.p, e.p, f.p, a.n, e.n, f.n, col, col, col);
      }
    }
    for (const [k, cap, z] of [[0, cap0, -1], [rs.length - 1, cap1, 1]]) {
      if (cap <= 0) continue;
      const tip: V3 = [0, 0, rs[k][0] + z * cap];
      for (let i = 0; i < sides; i++) {
        const a = at(k, i);
        const d = at(k, i + 1);
        const tilt = (n: V3): V3 => [n[0], n[1], z * 0.55];
        this.b.smooth(a.p, d.p, tip, tilt(a.n), tilt(d.n), [0, 0, z], col, col, col);
      }
    }
  }

  /** A ball, or the part of one between two heights (−1 the bottom .. 1 the top). */
  ball(c: V3, rx: number, ry: number, rz: number, col: RGB, seg = 8, bands = 5, from = -1, to = 1): void {
    const at = (k: number, i: number): { p: V3; n: V3 } => {
      const y = Math.sin(Math.asin(from) + ((Math.asin(to) - Math.asin(from)) * k) / bands);
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      const a = (i / seg) * Math.PI * 2;
      const n: V3 = [Math.sin(a) * r, y, Math.cos(a) * r];
      return { p: [c[0] + n[0] * rx, c[1] + n[1] * ry, c[2] + n[2] * rz], n };
    };
    for (let k = 0; k < bands; k++) {
      for (let i = 0; i < seg; i++) {
        const [a, d, e, f] = [at(k, i), at(k, i + 1), at(k + 1, i + 1), at(k + 1, i)];
        if (k > 0 || from > -0.99) this.b.smooth(a.p, d.p, e.p, a.n, d.n, e.n, col, col, col);
        if (k < bands - 1 || to < 0.99) this.b.smooth(a.p, e.p, f.p, a.n, e.n, f.n, col, col, col);
      }
    }
  }

  /** Skis and what goes with them, or a board: `kind` as in aData.x. */
  gear(kind: number, draw: () => void): void {
    this.b.forceSnow = kind;
    draw();
    this.b.forceSnow = 0;
  }

  /** A ski along z, its tip turned up. */
  ski(x: number, y: number, back: number, front: number, w = 0.058): void {
    this.gear(1, () => {
      this.as(BRIGHT).b.box([x - w, y, back], [x + w, y + 0.035, front], [0.55, 0.55, 0.55], [0.85, 0.85, 0.85]);
      if (this.fine) {
        const a: V3[] = [[x - w, y + 0.035, front], [x + w, y + 0.035, front], [x + w * 0.5, y + 0.16, front + 0.24], [x - w * 0.5, y + 0.16, front + 0.24]];
        const c: RGB = [0.95, 0.95, 0.95];
        this.b.quad(a[0], a[1], a[2], a[3], c, [0, 1, -0.4]);
        this.b.quad(add(a[0], 0, -0.02, 0), add(a[1], 0, -0.02, 0), add(a[2], 0, -0.02, 0), add(a[3], 0, -0.02, 0), [0.5, 0.5, 0.5], [0, -1, 0.4]);
        this.as(OWN).b.box([x - w, y + 0.035, -0.17], [x + w, y + 0.075, 0.17], BINDING);
      }
      this.as(OWN);
    });
  }

  /** A boot standing at x, z on the height y. */
  boot(x: number, y: number, z: number, high = 0.28): void {
    this.as(OWN);
    if (this.fine) {
      this.limb([x, y + 0.075, z - 0.1], [x, y + 0.065, z + 0.14], 0.085, 0.07, BOOT);
      this.limb([x, y + 0.09, z - 0.06], [x, y + high, z + 0.01], 0.09, 0.098, BOOT, false);
    } else this.b.box([x - 0.09, y, z - 0.15], [x + 0.09, y + high, z + 0.17], BOOT);
  }

  /** The trunk from the hips to the neck: hem, waist, chest with a stripe across it, shoulders. `yaw` turns the chest. */
  trunk(hip: V3, neck: V3, yaw = 0, coat = 0): void {
    const f = this.frame(hip, neck);
    if (!f) return;
    const L = f.len;
    this.b.push(f.m.multiply(M().makeRotationZ(yaw)));
    this.as(JACKET);
    if (this.fine) {
      const hem: [number, number, number][] = coat ? [[-coat, 0.285, 0.29], [0, 0.262, 0.222], [L * 0.24, 0.226, 0.168]] : [[-0.1, 0.252, 0.212], [L * 0.2, 0.226, 0.17]];
      this.rings([...hem, [L * 0.52, 0.25, 0.175]], 8, WHITE);
      this.as(BRIGHT).rings([[L * 0.52, 0.252, 0.177], [L * 0.62, 0.265, 0.182]], 8, WHITE);
      this.as(JACKET).rings([[L * 0.62, 0.264, 0.18], [L * 0.83, 0.25, 0.155], [L * 0.98, 0.115, 0.105]], 8, WHITE, 0, 0.04);
    } else this.b.box([-0.25, -0.165, -coat], [0.25, 0.165, L], WHITE);
    this.b.pop();
    this.as(OWN);
  }

  /** An arm from the shoulder to the hand, the elbow bent a little back and out, in a glove. */
  arm(sh: V3, hand: V3, bend: V3 = [0, -0.02, -0.06]): V3 {
    this.as(JACKET);
    if (this.fine) {
      const elbow = add(mid(sh, hand), Math.sign(sh[0]) * 0.03 + bend[0], bend[1], bend[2]);
      // (each half runs a little way into the other, so that the bend stays closed)
      const [e0, e1] = [mid(sh, elbow, 1.1), mid(elbow, hand, -0.14)];
      this.limb(add(sh, -Math.sign(sh[0]) * 0.035, 0.01, 0), e0, 0.098, 0.077, WHITE);
      this.as(SLEEVE).limb(e1, hand, 0.078, 0.064, WHITE);
      this.as(HAND).ball(hand, 0.072, 0.078, 0.078, GLOVE, 5, 3);
      this.as(OWN);
    } else {
      this.limb(sh, hand, 0.078, 0.078, WHITE);
      this.as(OWN);
    }
    return hand;
  }

  /** A leg from the hip by the knee to the ankle. */
  leg(hip: V3, knee: V3, ankle: V3): void {
    this.as(LEGS);
    if (this.fine) {
      this.limb(hip, mid(hip, knee, 1.09), 0.118, 0.103, WHITE);
      this.limb(mid(knee, ankle, -0.13), ankle, 0.106, 0.1, WHITE);
    } else {
      this.limb(hip, knee, 0.118, 0.1, WHITE);
      this.limb(knee, ankle, 0.1, 0.092, WHITE, false);
    }
    this.as(OWN);
  }

  /** The head on the neck, tipped by `tilt` and turned by `yaw`. */
  head(at: V3, tilt: number, wear: 'helmet' | 'hat' | 'bobble', yaw = 0): void {
    const b = this.b;
    b.push(M().makeTranslation(at[0], at[1], at[2]).multiply(M().makeRotationY(yaw)).multiply(M().makeRotationX(tilt)));
    if (!this.fine) {
      this.as(HAT).b.box([-0.155, 0.2, -0.17], [0.155, 0.4, 0.165], WHITE);
      this.as(OWN).b.box([-0.13, 0, -0.13], [0.13, 0.22, 0.14], SKIN);
      if (wear === 'helmet') this.as(GLASS).b.box([-0.14, 0.12, 0.11], [0.14, 0.22, 0.175], [0.5, 0.5, 0.5]);
      this.as(OWN);
      b.pop();
      return;
    }
    // a collar, or a scarf wound round; the face; what is worn over it
    this.as(wear === 'helmet' ? JACKET : SCARF).ball([0, 0.015, 0.005], 0.135, 0.075, 0.13, WHITE, 8, 3);
    this.as(OWN).ball([0, 0.175, 0.01], 0.142, 0.165, 0.15, SKIN, 8, 5, -0.98, 0.6);
    if (wear === 'helmet') {
      this.as(HAT).ball([0, 0.215, -0.012], 0.182, 0.195, 0.196, WHITE, 9, 4, -0.12, 1);
      // over the ears and the back of the head
      this.ball([0, 0.19, -0.03], 0.176, 0.17, 0.176, WHITE, 9, 2, -0.62, 0.1);
      // goggles: a dark frame round the front of the face and a bright glass in it
      const band = (y0: number, y1: number, r: number, from: number, to: number, n: number): void => {
        for (let i = 0; i < n; i++) {
          const a0 = from + ((to - from) * i) / n;
          const a1 = from + ((to - from) * (i + 1)) / n;
          const p = (a: number, y: number): V3 => [Math.sin(a) * r, y, Math.cos(a) * r * 1.08 - 0.01];
          const nn = (a: number): V3 => [Math.sin(a), 0.1, Math.cos(a)];
          b.smooth(p(a0, y0), p(a1, y0), p(a1, y1), nn(a0), nn(a1), nn(a1), this.lens, this.lens, this.lens);
          b.smooth(p(a0, y0), p(a1, y1), p(a0, y1), nn(a0), nn(a1), nn(a0), this.lens, this.lens, this.lens);
        }
      };
      this.lens = DARK;
      this.as(FRAME);
      band(0.125, 0.25, 0.178, -1.2, 1.2, 6);
      this.lens = [0.9, 0.9, 0.9];
      this.as(GLASS);
      band(0.143, 0.235, 0.187, -0.95, 0.95, 5);
    } else {
      // a knitted hat, its brim turned up in the bright colour, and on some a bobble
      this.as(HAT).ball([0, 0.225, 0], 0.166, 0.2, 0.175, WHITE, 8, 4, 0.05, 1);
      b.push(M().makeTranslation(0, 0.215, 0).multiply(M().makeRotationX(-Math.PI / 2)));
      this.as(BRIGHT).rings([[0, 0.172, 0.18], [0.07, 0.176, 0.184]], 8, WHITE);
      b.pop();
      if (wear === 'bobble') this.as(BOBBLE).ball([0, 0.46, 0], 0.062, 0.062, 0.062, WHITE, 5, 3);
    }
    this.as(OWN);
    b.pop();
  }
  private lens: RGB = DARK;

  pole(hand: V3, tip: V3): void {
    this.gear(1, () => {
      this.as(OWN).b.beam(hand, tip, 0.017, POLE);
      if (this.fine) this.b.beam(add(mid(tip, hand, 0.08), -0.055, 0, 0), add(mid(tip, hand, 0.08), 0.055, 0, 0), 0.03, DARK);
    });
  }

  pack(hip: V3, neck: V3, back: number): void {
    const p: V3 = [0, hip[1] + (neck[1] - hip[1]) * 0.18, hip[2] + (neck[2] - hip[2]) * 0.18 - back];
    const q: V3 = [0, hip[1] + (neck[1] - hip[1]) * 0.92, hip[2] + (neck[2] - hip[2]) * 0.92 - back];
    const f = this.frame(p, q)!;
    this.as(OWN).b.push(f.m);
    if (this.fine) {
      this.rings([[0, 0.17, 0.11], [f.len * 0.75, 0.185, 0.125], [f.len, 0.13, 0.09]], 7, PACK, 0.04, 0.05);
      this.as(BRIGHT);
      this.b.push(M().makeRotationY(Math.PI / 2).setPosition(-0.17, 0, f.len + 0.05));
      this.rings([[0, 0.06, 0.06], [0.34, 0.06, 0.06]], 6, [0.8, 0.8, 0.8], 0.02, 0.02);
      this.b.pop();
    } else this.b.box([-0.18, -0.1, 0], [0.18, 0.1, f.len], PACK);
    this.b.pop();
    this.as(OWN);
  }
}

interface Stance {
  skis: 'on' | 'carried' | 'none';
  /** forward tilt of each shin and backward tilt of each thigh, radians */
  shin: number;
  thigh: number;
  /** how far each foot is ahead of the body, and how far it is off the ground (walking) */
  feet: [number, number];
  up?: [number, number];
  /** forward lean of the body */
  torso: number;
  /** each arm: swing forward from hanging straight down, and how far it is held out */
  arms: [[number, number], [number, number]];
  /** how far the pole tips trail behind the hands, radians from straight down; null for no poles in hand */
  poles: number | null;
  /** someone who lives here: hat, scarf and a longer coat */
  town?: boolean;
  /** on foot, and nothing on the back either */
  bare?: boolean;
}

/** A standing figure put together from a stance. Faces +z, origin on the snow between the feet. */
function figure(p: Pen, st: Stance): void {
  let hipY = 0;
  let hipZ = 0;
  const walking = st.skis !== 'on';
  [-1, 1].forEach((s, leg) => {
    const x = s * (walking ? 0.12 : 0.17);
    const fz = st.feet[leg];
    if (walking) {
      const lift = st.up?.[leg] ?? 0;
      const top: V3 = [x, 0.97, 0];
      const ankle: V3 = [x, 0.2 + lift, fz - 0.02];
      // (the knee goes before the leg, and more so when the foot is off the ground)
      p.leg(top, add(mid(top, ankle, 0.5), 0, 0.02, 0.05 + lift * 0.9), ankle);
      p.boot(x, lift, fz, 0.26);
      hipY += 0.97 / 2;
      return;
    }
    p.ski(x, 0, fz - 0.85, fz + 0.9);
    p.boot(x, 0.05, fz, 0.29);
    const knee: V3 = [x, 0.3 + 0.5 * Math.cos(st.shin), fz + 0.5 * Math.sin(st.shin)];
    const hip: V3 = [x * 0.85, knee[1] + 0.46 * Math.cos(st.thigh), knee[2] - 0.46 * Math.sin(st.thigh)];
    p.leg(hip, knee, [x, 0.3, fz]);
    hipY += hip[1] / 2;
    hipZ += hip[2] / 2;
  });
  const up: V3 = [0, Math.cos(st.torso), Math.sin(st.torso)];
  const hip: V3 = [0, hipY - 0.06, hipZ];
  const neck: V3 = [0, hip[1] + up[1] * 0.66, hip[2] + up[2] * 0.66];
  p.trunk(hip, neck, 0, st.town ? 0.26 : 0);
  const hands: V3[] = [];
  [-1, 1].forEach((s, arm) => {
    const [swing, out] = st.arms[arm];
    const sh: V3 = [s * 0.27, neck[1] - up[1] * 0.12, neck[2] - up[2] * 0.12];
    const hand: V3 = [sh[0] + s * (0.05 + Math.sin(out) * 0.54), sh[1] - Math.cos(swing) * Math.cos(out) * 0.54, sh[2] + Math.sin(swing) * Math.cos(out) * 0.54];
    hands.push(p.arm(sh, hand));
  });
  const hu = st.torso * 0.5;
  p.head([0, neck[1] + Math.cos(hu) * 0.03, neck[2] + Math.sin(hu) * 0.03], hu * 0.5, st.town ? 'bobble' : walking && st.skis === 'none' && !st.bare ? 'hat' : 'helmet');
  // (the poles go with the skis: someone with a board, or on foot, has none in hand)
  if (st.poles !== null) for (const h of hands) p.pole(h, [h[0] + Math.sign(h[0]) * 0.05, h[1] - Math.cos(st.poles) * 1.15, h[2] - Math.sin(st.poles) * 1.15]);
  if (st.skis === 'none' && !st.town && !st.bare) p.pack(hip, neck, 0.23);
  if (st.skis === 'carried') {
    // skis over the right shoulder, poles in the other hand
    const sx = 0.33;
    const h = hands[0];
    p.gear(1, () => {
      p.as(BRIGHT);
      // (sole to sole, on edge on the shoulder, the bindings to either side and the tips behind)
      p.b.push(M().makeTranslation(sx, neck[1] + 0.05, neck[2] - 0.05).multiply(M().makeRotationX(0.72)));
      for (const o of [-1, 1]) {
        p.as(BRIGHT).b.box([Math.min(0, o * 0.026), -0.05, -0.98], [Math.max(0, o * 0.026), 0.05, 0.78], o < 0 ? [0.85, 0.85, 0.85] : [0.6, 0.6, 0.6]);
        if (p.fine) p.as(OWN).b.box([o < 0 ? -0.06 : 0.026, -0.035, -0.02], [o < 0 ? -0.026 : 0.06, 0.035, 0.24], BINDING);
      }
      p.b.pop();
      p.as(OWN).b.beam([h[0], h[1], h[2] + 0.55], [h[0], h[1] + 0.12, h[2] - 0.6], 0.018, POLE);
    });
  }
}

/** A snowboard along z, its middle at the origin. `mark`: on a figure drawn for skiers too, so that it shows only for riders. */
function board(p: Pen, mark = false): void {
  p.gear(mark ? 2 : 0, () => {
    const deck: RGB = [0.8, 0.8, 0.8];
    const b = p.as(BRIGHT).b;
    b.box([-0.15, 0, -0.62], [0.15, 0.04, 0.62], deck);
    // (the nose and the tail, narrower and turned up)
    for (const s of [-1, 1]) {
      b.quad([-0.15, 0.04, s * 0.62], [0.15, 0.04, s * 0.62], [0.09, 0.11, s * 0.83], [-0.09, 0.11, s * 0.83], deck, [0, 1, -s * 0.3]);
      b.quad([-0.15, 0, s * 0.62], [0.15, 0, s * 0.62], [0.09, 0.08, s * 0.83], [-0.09, 0.08, s * 0.83], [0.5, 0.5, 0.5], [0, -1, s * 0.3]);
    }
    p.as(OWN);
    for (const z of [-0.27, 0.27]) b.box([-0.16, 0.04, z - 0.07], [0.16, 0.07, z + 0.07], BINDING);
  });
}

/** On cross-country skis: one ski and the arm of the other side forward, thin skis, long poles, a woolly hat. */
function strider(p: Pen, lead: 1 | -1): void {
  const hip: V3 = [0, 0.9, 0.02];
  for (const s of [-1, 1]) {
    const x = s * 0.12;
    const fz = s * lead * 0.34;
    p.ski(x, 0, fz - 0.95, fz + 1.0, 0.036);
    p.boot(x, 0.04, fz, 0.2);
    p.leg([x * 0.9, hip[1], hip[2]], [x, 0.54, fz * 0.55 + 0.12], [x, 0.2, fz]);
  }
  const lean = 0.34;
  const up: V3 = [0, Math.cos(lean), Math.sin(lean)];
  const neck: V3 = [0, hip[1] - 0.06 + up[1] * 0.66, hip[2] + up[2] * 0.66];
  p.trunk([0, hip[1] - 0.06, hip[2]], neck);
  for (const s of [-1, 1]) {
    // each arm swings against the leg of its own side
    const swing = -s * lead * 0.95 + 0.25;
    const sh: V3 = [s * 0.27, neck[1] - up[1] * 0.12, neck[2] - up[2] * 0.12];
    const hand = p.arm(sh, [sh[0] + s * 0.07, sh[1] - Math.cos(swing) * 0.54, sh[2] + Math.sin(swing) * 0.54]);
    p.pole(hand, [hand[0], 0.02, hand[2] - 0.6]);
  }
  p.head([0, neck[1] + 0.02, neck[2] + 0.01], 0.1, 'hat');
}

/** Riding a snowboard: across it, knees bent, the chest half turned to the way ahead, arms out for balance. */
function rider(p: Pen): void {
  board(p);
  const hip: V3 = [0.02, 0.84, 0];
  for (const z of [-0.27, 0.27]) {
    p.as(OWN);
    if (p.fine) {
      p.limb([-0.04, 0.14, z], [0.14, 0.13, z], 0.085, 0.07, BOOT);
      p.limb([0.0, 0.15, z], [0.03, 0.36, z], 0.09, 0.098, BOOT, false);
    } else p.b.box([-0.12, 0.07, z - 0.09], [0.16, 0.33, z + 0.09], BOOT);
    p.leg([hip[0], hip[1], z * 0.45], [0.15, 0.58, z * 0.92], [0.03, 0.32, z]);
  }
  p.b.push(M().makeTranslation(hip[0], hip[1] - 0.06, 0).multiply(M().makeRotationY(0.95)));
  const neck: V3 = [0, 0.64, 0.14];
  p.trunk([0, 0, 0], neck);
  p.arm([0.27, 0.53, 0.11], [0.63, 0.3, 0.27], [0, -0.05, 0]);
  p.arm([-0.27, 0.53, 0.11], [-0.63, 0.34, -0.02], [0, -0.05, 0]);
  p.head([0, neck[1] + 0.03, neck[2] + 0.01], 0.05, 'helmet', -0.55);
  p.b.pop();
}

/** One end of a pose's movement: `k` 0 or 1 (a pose that keeps still is the same at both). */
function draw(p: Pen, pose: PersonPose, k: 0 | 1): void {
  const b = p.b;
  const fwd = k ? -1 : 1;
  if (pose === 'seated') {
    // thighs forward, shins hanging and swinging a little, skis on them
    for (const s of [-1, 1]) {
      const swing = 0.06 * fwd * s;
      const knee: V3 = [s * 0.15, 0.1, 0.44];
      const foot: V3 = [s * 0.16, -0.42, 0.46 + swing];
      p.leg([s * 0.14, 0.1, -0.04], knee, foot);
      p.boot(foot[0], foot[1] - 0.17, foot[2] + 0.02, 0.24);
      b.push(M().makeTranslation(foot[0], foot[1] - 0.21, foot[2]).multiply(M().makeRotationX(0.2 - swing * 1.5)));
      p.ski(0, 0, -0.75, 0.85);
      b.pop();
    }
    // (or a board, hanging from the front foot)
    b.push(M().makeTranslation(-0.05, -0.62, 0.5).multiply(M().makeRotationY(0.75)).multiply(M().makeRotationX(0.2)));
    board(p, true);
    b.pop();
    p.trunk([0, 0.16, -0.06], [0, 0.8, -0.02]);
    for (const s of [-1, 1]) p.arm([s * 0.27, 0.68, -0.02], [s * 0.2, 0.28, 0.3], [s * 0.05, -0.08, -0.06]);
    p.head([0, 0.83, -0.01], 0.05, 'helmet');
  } else if (pose === 'seatedFar') {
    // on a chair across the valley: legs, skis, a jacket and a head
    p.as(LEGS).b.box([-0.26, -0.5, -0.1], [0.26, 0.2, 0.54], WHITE);
    p.gear(1, () => p.as(OWN).b.box([-0.23, -0.62, -0.25], [0.23, -0.57, 1.4], SKI));
    p.as(JACKET).b.box([-0.42, 0.15, -0.2], [0.42, 0.8, 0.3], WHITE);
    p.as(HAT).b.box([-0.15, 0.8, -0.17], [0.15, 1.16, 0.15], WHITE);
  } else if (pose === 'far') {
    // from across the valley a person is a dark pair of legs, a jacket and a head
    p.gear(1, () => p.as(OWN).b.box([-0.2, 0, -0.5], [0.2, 0.05, 0.6], SKI));
    p.as(LEGS).b.box([-0.19, 0.05, -0.12], [0.19, 0.78, 0.14], WHITE);
    p.as(JACKET).b.box([-0.3, 0.74, -0.16], [0.3, 1.36, 0.22], WHITE);
    p.as(HAT).b.box([-0.15, 1.36, -0.1], [0.15, 1.66, 0.2], WHITE);
  } else if (pose === 'bench') {
    // on a bench at a hut: skis off, feet on the deck, a mug lifted now and then
    for (const s of [-1, 1]) {
      p.leg([s * 0.14, 0.62, -0.05], [s * 0.16, 0.6, 0.38], [s * 0.16, 0.24, 0.4]);
      p.boot(s * 0.16, 0, 0.41, 0.25);
    }
    const neck: V3 = [0, 1.26, 0.09];
    p.trunk([0, 0.62, -0.02], neck);
    p.arm([-0.27, 1.13, 0.07], [-0.2, 0.92, 0.5], [-0.07, -0.12, -0.02]);
    const mug: V3 = k ? [0.1, 1.24, 0.4] : [0.2, 0.94, 0.52];
    p.arm([0.27, 1.13, 0.07], mug, [0.09, -0.12, -0.02]);
    if (p.fine) {
      b.push(M().makeTranslation(mug[0] - 0.02, mug[1] + 0.03, mug[2] + 0.05).multiply(M().makeRotationX(-Math.PI / 2)));
      p.as(BRIGHT).rings([[0, 0.045, 0.045], [0.12, 0.05, 0.05]], 6, WHITE, 0.01, 0.005);
      b.pop();
    }
    p.head([0, 1.29, 0.1], 0.08, 'hat');
  } else if (pose === 'down') {
    // sat in the snow, legs out in front, propped on the hands
    for (const s of [-1, 1]) {
      p.leg([s * 0.15, 0.2, 0], [s * 0.17, 0.42, 0.42], [s * 0.17, 0.22, 0.82]);
      p.as(OWN).b.box([s * 0.17 - 0.085, 0.08, 0.8], [s * 0.17 + 0.085, 0.36, 1.04], BOOT);
      b.push(M().makeTranslation(s * 0.2, 0.3, 0.98).multiply(M().makeRotationX(-0.9 - s * 0.12)).multiply(M().makeRotationY(s * 0.3)));
      p.ski(0, -0.02, -0.7, 0.95);
      b.pop();
    }
    p.trunk([0, 0.16, 0], [0, 0.79, -0.19]);
    for (const s of [-1, 1]) p.arm([s * 0.27, 0.67, -0.16], [s * 0.42, 0.09, -0.46], [0, 0, -0.04]);
    p.head([0, 0.82, -0.19], 0.02, 'helmet');
    p.pole([0.6, 0.06, -0.3], [0.75, 0.04, 0.85]);
  } else if (pose === 'ski') {
    figure(p, { skis: 'on', shin: 0.42, thigh: 0.75, feet: [0.03, -0.03], torso: 0.5, arms: [[0.95, 0.4], [0.95, 0.4]], poles: 1.05 });
  } else if (pose === 'pole') {
    // reaching forward to plant the poles; then the push: folded over, arms driven back past the hips
    if (k) figure(p, { skis: 'on', shin: 0.3, thigh: 0.52, feet: [0, 0], torso: 0.82, arms: [[-0.55, 0.2], [-0.55, 0.2]], poles: 1.15 });
    else figure(p, { skis: 'on', shin: 0.2, thigh: 0.3, feet: [0, 0], torso: 0.42, arms: [[1.3, 0.14], [1.3, 0.14]], poles: -0.22 });
  } else if (pose === 'stand') {
    // (they shift about a little while they wait)
    figure(p, { skis: 'on', shin: 0.1 + k * 0.04, thigh: 0.12 + k * 0.04, feet: [0, 0], torso: 0.05 + k * 0.05, arms: [[0.22 + k * 0.1, 0.3], [0.26 - k * 0.04, 0.3]], poles: 0.02 });
    b.push(M().makeRotationY(0.55));
    board(p, true);
    b.pop();
  } else if (pose === 'stride') {
    strider(p, k ? -1 : 1);
  } else if (pose === 'board') {
    rider(p);
  } else if (pose === 'push') {
    // along the flat: the front foot on the board, the other pushing
    const back = k ? 0.24 : -0.36;
    figure(p, { skis: 'none', bare: true, shin: 0, thigh: 0, feet: [0.08, back], torso: 0.16, arms: [[k ? 0.3 : -0.3, 0.16], [k ? -0.3 : 0.3, 0.16]], poles: null });
    b.push(M().makeTranslation(-0.13, 0, 0.02).multiply(M().makeRotationY(0.12)));
    board(p);
    b.pop();
  } else if (pose === 'carry') {
    // on foot, the board under one arm
    figure(p, { skis: 'none', bare: true, shin: 0, thigh: 0, feet: [0.29 * fwd, -0.29 * fwd], torso: 0.06, arms: [[-0.42 * fwd, 0.12], [0.15, 0.2]], poles: null });
    b.push(M().makeTranslation(0.45, 0.86, 0.06).multiply(M().makeRotationX(-0.28)).multiply(M().makeRotationZ(Math.PI / 2)));
    board(p);
    b.pop();
  } else if (pose === 'boardSit') {
    // sat in the snow facing down the hill, knees up, the board on its edge at the feet: how they wait, and how they get up after a fall
    for (const s of [-1, 1]) {
      p.leg([s * 0.15, 0.2, 0], [s * 0.2, 0.52, 0.4], [s * 0.27, 0.22, 0.7]);
      p.as(OWN).b.box([s * 0.27 - 0.085, 0.06, 0.66], [s * 0.27 + 0.085, 0.34, 0.9], BOOT);
    }
    b.push(M().makeTranslation(0, 0.1, 0.84).multiply(M().makeRotationX(-0.55)).multiply(M().makeRotationY(Math.PI / 2)));
    board(p);
    b.pop();
    p.trunk([0, 0.16, 0], [0, 0.8, -0.13]);
    for (const s of [-1, 1]) p.arm([s * 0.27, 0.68, -0.1], [s * 0.33, 0.52, 0.34], [s * 0.06, -0.1, 0]);
    p.head([0, 0.83, -0.12], 0.02, 'helmet');
  } else if (pose === 'hike') {
    // summer: on foot with a rucksack, arms swinging against the legs
    figure(p, { skis: 'none', shin: 0, thigh: 0, feet: [0.29 * fwd, -0.29 * fwd], torso: 0.08, arms: [[-0.45 * fwd, 0.1], [0.45 * fwd, 0.1]], poles: null });
  } else if (pose === 'rest') {
    // the same walker standing: at a view, in a queue
    figure(p, { skis: 'none', shin: 0, thigh: 0, feet: [0.05, -0.03], torso: 0.05 + k * 0.03, arms: [[0.1 + k * 0.1, 0.1], [0.14, 0.12]], poles: null });
  } else if (pose === 'town' || pose === 'townStand') {
    // a villager about the lanes, walking or standing
    const f = pose === 'town' ? fwd : 0;
    figure(p, { skis: 'none', town: true, shin: 0, thigh: 0, feet: [0.27 * f, -0.27 * f], torso: 0.05 + (f ? 0 : k * 0.03), arms: [[-0.4 * f + (f ? 0 : 0.15 + k * 0.12), 0.08], [0.4 * f + (f ? 0 : 0.15), 0.08]], poles: null });
  } else if (pose === 'walk') {
    figure(p, { skis: 'carried', shin: 0, thigh: 0, feet: [0.29 * fwd, -0.29 * fwd], torso: 0.06, arms: [[-0.42 * fwd, 0.12], [1.5, 0.05]], poles: null });
  } else if (pose === 'bike') {
    // summer: on a mountain bike, up on the pedals, weight back, elbows out
    const frame = rgb('#c9ced3');
    p.as(OWN);
    for (const z of [-0.56, 0.6]) b.wheel([0, 0.35, z], [1, 0, 0], 0.35, 0.045, p.fine ? 14 : 8, SKI, rgb('#8f979e'));
    const seat: V3 = [0, 0.86, -0.24];
    const bar: V3 = [0, 0.93, 0.4];
    const crank: V3 = [0, 0.33, 0.0];
    p.as(BRIGHT);
    for (const [q, r] of [[[0, 0.35, -0.56], seat], [[0, 0.35, -0.56], crank], [seat, crank], [seat, bar], [crank, bar]] as [V3, V3][]) b.beam(q, r, 0.038, frame);
    p.as(OWN);
    b.beam(bar, [0, 0.35, 0.6], 0.04, DARK);
    b.box([-0.07, 0.86, -0.4], [0.07, 0.91, -0.14], DARK);
    b.box([-0.32, 0.98, 0.36], [0.32, 1.02, 0.42], DARK);
    const hip: V3 = [0, 1.08, -0.2];
    [-1, 1].forEach((s, leg) => {
      const foot: V3 = [s * 0.13, 0.34 + (leg ? 0.1 : -0.06), leg ? 0.16 : -0.16];
      p.leg([s * 0.12, hip[1], hip[2]], [s * 0.15, 0.78, foot[2] + 0.18], foot);
      p.boot(foot[0], foot[1] - 0.12, foot[2], 0.16);
    });
    const neck: V3 = [0, 1.52, 0.2];
    p.trunk(hip, neck);
    for (const s of [-1, 1]) p.arm([s * 0.27, 1.43, 0.15], [s * 0.28, 1.03, 0.39], [s * 0.12, 0, -0.02]);
    p.head([0, neck[1] + 0.03, neck[2] + 0.02], 0.1, 'helmet');
    p.pack(hip, neck, 0.2);
  }
}

/** How fast a pose swings from end to end and back, radians a second; 0 for one that keeps still. */
const RATE: Partial<Record<PersonPose, number>> = { walk: 7.6, hike: 7.2, carry: 7.6, town: 7.0, pole: 6.2, push: 6.4, stride: 6.6, stand: 0.9, rest: 0.8, townStand: 0.7, seated: 1.3, bench: 0.55 };
/** Those on foot rise and sink with each step. */
const STEPS: PersonPose[] = ['walk', 'hike', 'carry', 'town'];

/** A person in one of the poses the game draws. Faces +z; origin on the snow (for `seated`: the bench top). */
export function buildPerson(pose: PersonPose, fine = true): THREE.BufferGeometry {
  const make = (k: 0 | 1): THREE.BufferGeometry => {
    const b = new MeshBuilder();
    b.forceSnow = 0;
    b.forceGlow = OWN;
    draw(new Pen(b, fine), pose, k);
    b.forceGlow = null;
    b.forceSnow = null;
    return b.build();
  };
  const g = make(0);
  g.deleteAttribute('aSurf');
  const p = g.getAttribute('position').array;
  const swing = new Float32Array((p.length / 3) * 4);
  const rate = RATE[pose] ?? 0;
  if (rate) {
    const to = make(1);
    const q = to.getAttribute('position').array;
    if (q.length !== p.length) throw new Error(`the two ends of "${pose}" do not match`);
    for (let i = 0; i < p.length / 3; i++) {
      for (let c = 0; c < 3; c++) swing[i * 4 + c] = q[i * 3 + c] - p[i * 3 + c];
      // (a rate below nought: with a step's rise and fall)
      swing[i * 4 + 3] = STEPS.includes(pose) ? -rate : rate;
    }
    to.dispose();
  }
  g.setAttribute('aSwing', new THREE.BufferAttribute(swing, 4));
  return g;
}
