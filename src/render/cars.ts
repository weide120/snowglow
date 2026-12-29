import * as THREE from 'three/webgpu';
import { attribute, instanceColor, max, mix, step } from 'three/tsl';
import { MeshBuilder, RGB, SURF, V3, mixRgb, rgb, scaleRgb } from './meshBuilder';
import { createPropMaterial } from './props';
import { N } from './shared';

/**
 * The cars, as models: a hatchback, an estate with a box on its roof, an off-roader with skis on
 * the roof and a van, each in two makes, one for near and one of a few boxes for far; and the ski
 * bus. Nose toward +z, wheels on the ground at y 0. Wheels are apart: they turn. What is painted
 * (SURF.paint) takes the instance's colour, everything else keeps its own.
 */
const GLASS = rgb('#1b2430');
const TYRE = rgb('#17191c');
const TRIM = rgb('#22252a');
const ALLOY = rgb('#a9afb6');
const WHITE: RGB = [1, 1, 1];
const LAMP = rgb('#fff3d6');
const TAIL = rgb('#a81d16');
export const CAR_PAINT = ['#b3382e', '#2f5d8a', '#d9d9d4', '#3a3d42', '#8a8f96', '#2f6b4f', '#c9a23a', '#f0efe9', '#5b2230', '#1f2a36'].map(rgb);

interface Shape {
  /** half the length and the width */
  long: number;
  half: number;
  /** from the ground to the sill, the belt line and the roof; and the height of the bonnet at the nose */
  sill: number;
  belt: number;
  roof: number;
  nose: number;
  /** along the car: the foot and the top of the windscreen, the top and the foot of the rear window */
  screen: [number, number];
  rear: [number, number];
  /** height of the tail's edge below the rear window */
  boot: number;
  axle: number;
  wheel: number;
}
const SHAPES: Shape[] = [
  { long: 1.98, half: 0.86, sill: 0.24, belt: 0.93, roof: 1.5, nose: 0.74, screen: [0.98, 0.32], rear: [-1.42, -1.86], boot: 0.9, axle: 1.22, wheel: 0.33 },
  { long: 2.2, half: 0.88, sill: 0.24, belt: 0.93, roof: 1.48, nose: 0.74, screen: [1.12, 0.42], rear: [-1.8, -2.08], boot: 0.92, axle: 1.36, wheel: 0.33 },
  { long: 2.12, half: 0.92, sill: 0.36, belt: 1.1, roof: 1.72, nose: 0.94, screen: [1.1, 0.56], rear: [-1.72, -2.0], boot: 1.08, axle: 1.32, wheel: 0.38 },
  { long: 2.28, half: 0.94, sill: 0.28, belt: 1.12, roof: 1.98, nose: 0.9, screen: [1.72, 1.02], rear: [-2.16, -2.24], boot: 1.1, axle: 1.42, wheel: 0.35 },
];
/** where snow lies on each: [middle z, half width, half length, height, slope] of the roof and the bonnet */
export const SNOW_ON: [number, number, number, number, number][][] = SHAPES.map((s) => [
  [(s.screen[1] + s.rear[0]) / 2, s.half * 0.72, (s.screen[1] - s.rear[0]) / 2 - 0.02, s.roof + 0.01, 0],
  [(s.screen[0] + s.long) / 2 - 0.04, s.half * 0.78, (s.long - s.screen[0]) / 2 - 0.12, (s.belt + s.nose) / 2 + 0.02, Math.atan2(s.belt - s.nose, s.long - s.screen[0])],
]);
/** where the lamps at the back are: [out from the middle, height, z] */
export const TAIL_LAMPS: V3[] = SHAPES.map((s) => [s.half * 0.76, s.belt * 0.86, -s.long + 0.02]);
const headOf = (s: Shape): number => s.nose * 0.8;
/** and at the front */
export const HEAD_LAMPS: V3[] = SHAPES.map((s) => [s.half * 0.72, headOf(s), s.long + 0.02]);
export const BUS_HEAD: V3 = [0.86, 0.85, 5.47];
export const BUS_TAIL: V3 = [0.92, 0.9, -5.43];

/** The body from nose to tail: its section at places along it, each with a sill, a widest line and an upper edge. */
function hull(b: MeshBuilder, st: { z: number; half: number; y: [number, number, number]; top: number }[]): void {
  const ring = (s: (typeof st)[number]): V3[] => [
    [-s.half * 0.94, s.y[0], s.z], [-s.half, s.y[1], s.z], [-s.top, s.y[2], s.z], [s.top, s.y[2], s.z], [s.half, s.y[1], s.z], [s.half * 0.94, s.y[0], s.z],
  ];
  for (let i = 0; i + 1 < st.length; i++) {
    const p = ring(st[i]);
    const q = ring(st[i + 1]);
    const outs: V3[] = [[-1, -0.05, 0], [-1, 0.4, 0], [0, 1, 0], [1, 0.4, 0], [1, -0.05, 0]];
    for (let k = 0; k < 5; k++) b.quad(p[k], p[k + 1], q[k + 1], q[k], WHITE, outs[k]);
  }
  for (const [s, dir] of [[st[0], 1], [st[st.length - 1], -1]] as const) {
    const p = ring(s);
    for (let k = 1; k + 1 < 6; k++) b.tri(p[0], p[k], p[k + 1], WHITE, WHITE, WHITE, [0, 0, dir]);
  }
}

function skis(b: MeshBuilder, y: number, z0: number, z1: number, half: number): void {
  const cols = ['#d8402f', '#2f6fb5', '#f2f0e8', '#35a06a'].map(rgb);
  b.surf = SURF.plain;
  for (const z of [z0 + 0.35, z1 - 0.35]) b.box([-half, y, z - 0.03], [half, y + 0.05, z + 0.03], TRIM);
  cols.forEach((c, i) => {
    const x = -half * 0.7 + (i * half * 1.4) / 3;
    b.box([x - 0.06, y + 0.05, z0 - 0.1], [x + 0.06, y + 0.08, z1 + 0.1], c);
    b.tri([x - 0.06, y + 0.07, z1 + 0.1], [x + 0.06, y + 0.07, z1 + 0.1], [x, y + 0.17, z1 + 0.28], c, c, c, [0, 1, -0.4]);
    b.tri([x - 0.06, y + 0.06, z1 + 0.1], [x + 0.06, y + 0.06, z1 + 0.1], [x, y + 0.16, z1 + 0.28], c, c, c, [0, -1, 0.4]);
  });
}

function lamps(b: MeshBuilder, s: Shape): void {
  // (not lit: whoever drives has lights put on them, those who stand parked have none)
  b.surf = SURF.plain;
  const y = headOf(s);
  for (const x of [-1, 1]) {
    b.box([x * s.half * 0.72 - 0.17, y - 0.07, s.long - 0.1], [x * s.half * 0.72 + 0.17, y + 0.07, s.long + 0.015], LAMP);
    const [tx, ty, tz] = TAIL_LAMPS[SHAPES.indexOf(s)];
    b.box([x * tx - 0.1, ty - 0.12, tz - 0.035], [x * tx + 0.1, ty + 0.12, tz + 0.06], TAIL);
  }
}

/** Everything of a car but its wheels. */
function body(b: MeshBuilder, kind: number): void {
  const s = SHAPES[kind];
  const { long: L, half: w, sill, belt, roof, nose } = s;
  const wide = (sill + belt) * 0.56;
  b.surf = SURF.paint;
  hull(b, [
    { z: L, half: w * 0.86, y: [sill + 0.1, nose * 0.72, nose - 0.1], top: w * 0.72 },
    { z: L - 0.14, half: w * 0.95, y: [sill, nose * 0.78, nose], top: w * 0.8 },
    { z: s.screen[0] + 0.02, half: w, y: [sill, wide, belt], top: w * 0.9 },
    { z: s.rear[1] + 0.02, half: w, y: [sill, wide, belt], top: w * 0.9 },
    { z: -L + 0.1, half: w * 0.96, y: [sill, wide, s.boot - 0.03], top: w * 0.86 },
    { z: -L, half: w * 0.9, y: [sill + 0.1, wide, s.boot - 0.12], top: w * 0.8 },
  ]);
  // the cabin: painted pillars and roof, with the panes set a finger's breadth proud of it
  const wb = w * 0.88;
  const wt = w * 0.72;
  const [f0, f1] = s.screen;
  const [r1, r0] = s.rear;
  const y0 = belt - 0.01;
  const y1 = roof - 0.06;
  const P = (x: number, y: number, z: number): V3 => [x, y, z];
  for (const x of [-1, 1]) b.quad(P(x * wb, y0, f0), P(x * wb, y0, r0), P(x * wt, y1, r1), P(x * wt, y1, f1), WHITE, [x, 0.3, 0]);
  b.quad(P(-wb, y0, f0), P(wb, y0, f0), P(wt, y1, f1), P(-wt, y1, f1), WHITE, [0, 0.5, 1]);
  b.quad(P(-wb, y0, r0), P(wb, y0, r0), P(wt, y1, r1), P(-wt, y1, r1), WHITE, [0, 0.3, -1]);
  // the roof, a little arched
  const wr = wt * 0.86;
  b.quad(P(-wr, roof, f1 - 0.12), P(wr, roof, f1 - 0.12), P(wr, roof, r1 + 0.1), P(-wr, roof, r1 + 0.1), WHITE, [0, 1, 0]);
  for (const x of [-1, 1]) b.quad(P(x * wt, y1, f1), P(x * wt, y1, r1), P(x * wr, roof, r1 + 0.1), P(x * wr, roof, f1 - 0.12), WHITE, [x, 1, 0]);
  b.quad(P(-wt, y1, f1), P(wt, y1, f1), P(wr, roof, f1 - 0.12), P(-wr, roof, f1 - 0.12), WHITE, [0, 1, 0.5]);
  b.quad(P(-wt, y1, r1), P(wt, y1, r1), P(wr, roof, r1 + 0.1), P(-wr, roof, r1 + 0.1), WHITE, [0, 1, -0.5]);
  // glass
  b.surf = SURF.glass;
  const at = (z0: number, z1: number, t: number): number => z0 + (z1 - z0) * t;
  const pane = (q: V3[], out: V3, off: number): void => {
    const l = Math.hypot(...out);
    const m = q.map((p) => [p[0] + (out[0] / l) * off, p[1] + (out[1] / l) * off, p[2] + (out[2] / l) * off] as V3);
    b.quad(m[0], m[1], m[2], m[3], GLASS, out);
  };
  const lo = 0.1;
  const hi = 0.92;
  const y = (t: number): number => y0 + (y1 - y0) * t;
  const wx = (t: number): number => wb + (wt - wb) * t;
  pane([P(-wx(lo) + 0.08, y(lo), at(f0, f1, lo)), P(wx(lo) - 0.08, y(lo), at(f0, f1, lo)), P(wx(hi) - 0.07, y(hi), at(f0, f1, hi)), P(-wx(hi) + 0.07, y(hi), at(f0, f1, hi))], [0, f0 - f1, y1 - y0], 0.012);
  pane([P(-wx(0.25) + 0.12, y(0.25), at(r0, r1, 0.25)), P(wx(0.25) - 0.12, y(0.25), at(r0, r1, 0.25)), P(wx(hi) - 0.1, y(hi), at(r0, r1, hi)), P(-wx(hi) + 0.1, y(hi), at(r0, r1, hi))], [0, r1 - r0, -(y1 - y0)], 0.012);
  const panes = kind === 1 || kind === 3 ? [0, 0.4, 0.74, 1] : [0, 0.5, 1];
  for (const x of [-1, 1]) {
    for (let i = 0; i + 1 < panes.length; i++) {
      // (a van carries its load behind blind sides)
      if (kind === 3 && i === 2) continue;
      const z = (t: number, u: number): number => at(at(f0, f1, t) - 0.12, at(r0, r1, t) + 0.12, u);
      const [u0, u1] = [panes[i] + (i ? 0.018 : 0), panes[i + 1] - (i + 2 < panes.length ? 0.018 : 0)];
      pane([P(x * wx(lo), y(lo), z(lo, u0)), P(x * wx(lo), y(lo), z(lo, u1)), P(x * wx(hi), y(hi), z(hi, u1)), P(x * wx(hi), y(hi), z(hi, u0))], [x * (y1 - y0), wb - wt, 0], 0.012);
    }
  }
  // the dark of the wheel arches, sills and bumpers, a grille and a number plate
  b.surf = SURF.plain;
  for (const x of [-1, 1]) {
    for (const z of [-s.axle, s.axle]) {
      const R = s.wheel * 1.2;
      const c: V3 = [x * (w + 0.006), s.wheel, z];
      for (let i = 0; i < 7; i++) {
        const a0 = -0.35 + (i / 7) * (Math.PI + 0.7);
        const a1 = -0.35 + ((i + 1) / 7) * (Math.PI + 0.7);
        b.tri(c, [c[0], c[1] + Math.sin(a0) * R, z + Math.cos(a0) * R], [c[0], c[1] + Math.sin(a1) * R, z + Math.cos(a1) * R], TRIM, TRIM, TRIM, [x, 0, 0]);
      }
    }
    b.box([x * w * 0.96 - 0.03, sill - 0.05, -s.axle + s.wheel * 1.1], [x * w * 0.96 + 0.03, sill + 0.08, s.axle - s.wheel * 1.1], TRIM);
    b.box([x * (w + 0.09) - 0.09, belt + 0.02, f0 - 0.3], [x * (w + 0.09) + 0.09, belt + 0.16, f0 - 0.18], TRIM);
  }
  b.box([-w * 0.84, sill + 0.02, L - 0.05], [w * 0.84, sill + 0.2, L + 0.04], TRIM);
  b.box([-w * 0.42, nose * 0.68, L - 0.03], [w * 0.42, nose * 0.68 + 0.13, L + 0.012], TRIM);
  b.box([-w * 0.86, sill + 0.02, -L - 0.04], [w * 0.86, sill + 0.22, -L + 0.05], TRIM);
  for (const z of [L + 0.045, -L - 0.045]) b.box([-0.24, sill + 0.07, z - 0.008], [0.24, sill + 0.17, z + 0.008], rgb('#e9e8e2'));
  // the floor, so that nothing is seen through from the side
  b.box([-w * 0.8, sill - 0.04, -L + 0.3], [w * 0.8, sill + 0.04, L - 0.3], TRIM);
  if (kind === 1) {
    b.surf = SURF.steel;
    for (const z of [-0.9, 0.05]) b.box([-w * 0.68, roof - 0.02, z - 0.03], [w * 0.68, roof + 0.07, z + 0.03], TRIM);
    b.surf = SURF.glass;
    const box = rgb('#2b3037');
    b.box([-0.46, roof + 0.07, -1.45], [0.46, roof + 0.22, 0.42], box, mixRgb(box, WHITE, 0.08));
    b.box([-0.38, roof + 0.22, -1.36], [0.38, roof + 0.34, 0.24], box, mixRgb(box, WHITE, 0.08));
  } else if (kind === 2) skis(b, roof, -1.4, 0.5, w * 0.62);
  lamps(b, s);
}

/** From across the valley: a painted box, a dark cabin, and what stands for wheels. */
function plain(b: MeshBuilder, kind: number): void {
  const s = SHAPES[kind];
  b.surf = SURF.paint;
  b.box([-s.half, s.sill, -s.long], [s.half, s.belt, s.long], WHITE);
  b.surf = SURF.glass;
  const [z0, z1] = [(s.rear[0] + s.rear[1]) / 2, (s.screen[0] + s.screen[1]) / 2];
  b.box([-s.half * 0.82, s.belt, z0], [s.half * 0.82, s.roof - 0.05, z1], GLASS);
  b.surf = SURF.paint;
  b.quad([-s.half * 0.8, s.roof, z0], [s.half * 0.8, s.roof, z0], [s.half * 0.8, s.roof, z1], [-s.half * 0.8, s.roof, z1], WHITE, [0, 1, 0]);
  b.surf = SURF.plain;
  for (const z of [-s.axle, s.axle]) b.box([-s.half - 0.02, 0, z - s.wheel], [s.half + 0.02, s.wheel * 1.7, z + s.wheel], TYRE);
  lamps(b, s);
}

/** The ski bus: a long yellow coach with a white roof, tall windows and a rack of skis on its tail. */
function bus(b: MeshBuilder): void {
  const L = 5.4;
  const w = 1.22;
  const yellow = rgb('#e0a81c');
  const roof = rgb('#f2f0e8');
  b.surf = SURF.glass;
  // (not the instance's paint: a bus keeps its own colours, with the same shine as its panes)
  const side = (y0: number, y1: number, x0: number, x1: number, z0: number, z1: number, col: RGB): void => {
    for (const x of [-1, 1]) b.quad([x * x0, y0, z0], [x * x0, y0, z1], [x * x1, y1, z1], [x * x1, y1, z0], col, [x, 0.1, 0]);
  };
  b.surf = SURF.plain;
  side(0.42, 0.95, w * 0.96, w, -L, L, yellow);
  side(0.95, 1.5, w, w * 0.99, -L, L, scaleRgb(yellow, 1.05));
  side(2.55, 2.82, w * 0.95, w * 0.88, -L + 0.05, L - 0.2, roof);
  side(2.82, 2.96, w * 0.88, w * 0.66, -L + 0.05, L - 0.2, roof);
  b.quad([-w * 0.66, 2.96, -L + 0.12], [w * 0.66, 2.96, -L + 0.12], [w * 0.66, 2.96, L - 0.4], [-w * 0.66, 2.96, L - 0.4], roof, [0, 1, 0]);
  // front: lower panel, a screen that leans back, the brow with the line's board
  const face = (z: number, dir: number, y0: number, y1: number, x0: number, x1: number, z1: number, col: RGB): void => b.quad([-x0, y0, z], [x0, y0, z], [x1, y1, z1], [-x1, y1, z1], col, [0, 0.1, dir]);
  face(L, 1, 0.42, 1.3, w * 0.94, w * 0.98, L + 0.04, yellow);
  face(L - 0.02, 1, 2.5, 2.96, w * 0.94, w * 0.66, L - 0.4, roof);
  face(-L, -1, 0.42, 1.5, w * 0.94, w * 0.98, -L, yellow);
  face(-L, -1, 2.5, 2.96, w * 0.94, w * 0.66, -L + 0.12, roof);
  b.surf = SURF.glass;
  face(L + 0.04, 1, 1.3, 2.52, w * 0.97, w * 0.93, L - 0.04, GLASS);
  face(-L, -1, 1.5, 2.52, w * 0.97, w * 0.93, -L, GLASS);
  side(1.5, 2.55, w * 0.985, w * 0.945, -L, L - 0.02, GLASS);
  b.surf = SURF.plain;
  for (let z = -L * 0.76; z < L * 0.92; z += L * 0.31) for (const x of [-1, 1]) b.quad([x * (w * 0.985 + 0.012), 1.5, z - 0.07], [x * (w * 0.985 + 0.012), 1.5, z + 0.07], [x * (w * 0.945 + 0.012), 2.55, z + 0.07], [x * (w * 0.945 + 0.012), 2.55, z - 0.07], yellow, [x, 0, 0]);
  // two doors on the kerb side (its right: -x), a dark belt, bumpers
  for (const z of [L * 0.7, -L * 0.12]) {
    b.box([-w - 0.015, 0.5, z - 0.62], [-w + 0.02, 2.42, z + 0.62], rgb('#20303f'));
    b.box([-w - 0.03, 0.5, z - 0.03], [-w - 0.01, 2.42, z + 0.03], yellow);
  }
  b.box([-w * 1.005, 0.38, -L * 0.98], [w * 1.005, 0.5, L * 0.98], TRIM);
  b.box([-w * 0.9, 0.36, L - 0.02], [w * 0.9, 0.62, L + 0.1], TRIM);
  b.box([-w * 0.9, 0.36, -L - 0.08], [w * 0.9, 0.62, -L + 0.02], TRIM);
  b.forceGlow = 0.8;
  b.box([-w * 0.62, 2.56, L - 0.12], [w * 0.62, 2.8, L + 0.01], rgb('#e8a83a'));
  b.forceGlow = null;
  for (const x of [-1, 1]) {
    for (const z of [-3.2, 3.2]) {
      const R = 0.56;
      for (let i = 0; i < 8; i++) {
        const a0 = -0.3 + (i / 8) * (Math.PI + 0.6);
        const a1 = -0.3 + ((i + 1) / 8) * (Math.PI + 0.6);
        const q = x * (w + 0.018);
        b.tri([q, 0.46, z], [q, 0.46 + Math.sin(a0) * R, z + Math.cos(a0) * R], [q, 0.46 + Math.sin(a1) * R, z + Math.cos(a1) * R], TRIM, TRIM, TRIM, [x, 0, 0]);
      }
    }
    // mirrors on their arms
    b.box([x * (w + 0.12) - 0.05, 1.9, L + 0.06], [x * (w + 0.12) + 0.05, 2.3, L + 0.16], TRIM);
    b.box([Math.min(x * w, x * (w + 0.12)), 2.3, L + 0.02], [Math.max(x * w, x * (w + 0.12)), 2.34, L + 0.12], TRIM);
  }
  const cols = ['#d8402f', '#2f6fb5', '#f2f0e8', '#35a06a', '#e0a81c', '#8a4fb0'].map(rgb);
  for (let k = 0; k < 6; k++) b.box([-w * 0.62 + k * 0.28, 0.85, -L - 0.24], [-w * 0.62 + k * 0.28 + 0.1, 2.5, -L - 0.12], cols[k]);
  for (const y of [1.05, 2.0]) b.box([-w * 0.74, y, -L - 0.28], [w * 0.74, y + 0.08, -L - 0.02], TRIM);
  b.box([-w * 0.92, 0.36, -L + 0.2], [w * 0.92, 0.5, L - 0.2], TRIM);
  for (const x of [-1, 1]) {
    b.box([x * 0.86 - 0.2, 0.74, L + 0.0], [x * 0.86 + 0.2, 0.96, L + 0.065], LAMP);
    b.box([x * BUS_TAIL[0] - 0.14, 0.76, -L - 0.05], [x * BUS_TAIL[0] + 0.14, 1.04, -L + 0.02], TAIL);
  }
}

const built = (draw: (b: MeshBuilder) => void): THREE.BufferGeometry => {
  const b = new MeshBuilder();
  draw(b);
  return b.build();
};
export const buildCar = (kind: number, fine: boolean): THREE.BufferGeometry => built((b) => (fine ? body(b, kind) : plain(b, kind)));
export const buildBus = (): THREE.BufferGeometry => built(bus);

/** A wheel of radius 1, its axle along x: a tyre, a rim with spokes on both sides. */
export const buildWheel = (): THREE.BufferGeometry =>
  built((b) => {
    const n = 12;
    const T = 0.34;
    const at = (a: number, r: number, x: number): V3 => [x, Math.sin(a) * r, Math.cos(a) * r];
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2;
      const a1 = ((i + 1) / n) * Math.PI * 2;
      const am = (a0 + a1) / 2;
      b.quad(at(a0, 1, -T), at(a1, 1, -T), at(a1, 1, T), at(a0, 1, T), TYRE, [0, Math.sin(am), Math.cos(am)]);
      for (const s of [-1, 1]) {
        b.quad(at(a0, 1, s * T), at(a1, 1, s * T), at(a1, 0.66, s * (T + 0.03)), at(a0, 0.66, s * (T + 0.03)), scaleRgb(TYRE, 1.3), [s, 0, 0]);
        // (light and dark by turns: it is seen to go round)
        b.tri(at(a0, 0.66, s * (T + 0.03)), at(a1, 0.66, s * (T + 0.03)), [s * (T + 0.01), 0, 0], i % 2 ? ALLOY : TRIM, i % 2 ? ALLOY : TRIM, ALLOY, [s, 0, 0]);
      }
    }
  });

/** A slab of snow on the unit square, a unit high, its edges rounded down: put on roofs and bonnets. */
export const buildCap = (): THREE.BufferGeometry =>
  built((b) => {
    const snow = rgb('#eef3fa');
    const ring = (r: number, y: number): V3[] => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
      const [x, z] = [[-1, -0.8], [-0.8, -1], [0.8, -1], [1, -0.8], [1, 0.8], [0.8, 1], [-0.8, 1], [-1, 0.8]][i];
      return [x * r, y, z * r] as V3;
    });
    const rs = [ring(1, 0), ring(0.97, 0.6), ring(0.84, 1)];
    for (let k = 0; k < 2; k++) for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      const m = rs[0][i][0] + rs[0][j][0];
      const q = rs[0][i][2] + rs[0][j][2];
      b.quad(rs[k][i], rs[k][j], rs[k + 1][j], rs[k + 1][i], snow, [m, k ? 2 : 0.4, q]);
    }
    for (let i = 1; i + 1 < 8; i++) b.tri(rs[2][0], rs[2][i], rs[2][i + 1], snow, snow, snow, [0, 1, 0]);
  });

/** The props' material, with the instance's colour on what is painted and nowhere else. */
export function createCarMaterial(): THREE.MeshStandardNodeMaterial {
  const mat = createPropMaterial();
  const kind: N = (attribute('aSurf', 'vec3') as N).z;
  const painted: N = step(SURF.paint - 0.5, kind).mul(step(kind, SURF.paint + 0.5));
  // (three.js multiplies by the instance's colour: for the rest it is divided out again)
  mat.colorNode = (mat.colorNode as N).mul(mix((max(instanceColor as N, 0.004) as N).reciprocal(), 1, painted));
  return mat;
}
