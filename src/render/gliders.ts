import * as THREE from 'three/webgpu';
import { World } from '../gen/terrain';
import { Building } from '../sim/resort';
import { MeshBuilder, RGB, SURF, rgb, scaleRgb } from './meshBuilder';

/**
 * Paragliders over the valley: from each launch that is open a few wings take off, work their
 * way out from the mountain in wide turns and come down toward the village. They fly on days
 * fit for it; on others the sky stays empty and the wings lie rolled up by the pilots' hut.
 */
export interface Gliders {
  group: THREE.Group;
  /** the launches that stand open */
  sync(launches: Building[]): void;
  /** `flying`: the day is fit for it. `dt` in game seconds as they are shown. */
  update(dt: number, flying: boolean): void;
  /** wings in the air now */
  readonly aloft: number;
}

const WINGS: [string, string][] = [
  ['#e2622a', '#f2c531'],
  ['#2f8fbf', '#f2f0e8'],
  ['#c8402f', '#f2f0e8'],
  ['#3aa06a', '#e8b92e'],
  ['#8a4fb0', '#f2c531'],
];

/** A wing with its lines and the pilot hanging under it. Flies toward +z; origin at the pilot's seat. Lengths in metres, drawn large to be seen. */
function buildWing(a: RGB, b2: RGB): THREE.BufferGeometry {
  const b = new MeshBuilder();
  b.surf = SURF.paint;
  const cells = 11;
  const span = 11;
  const rise = 7.2;
  const pts: [number, number][] = [];
  for (let k = 0; k <= cells; k++) {
    const u = (k / cells) * 2 - 1;
    // an arc: highest in the middle, the tips drooping
    pts.push([u * span * 0.5, rise - u * u * 1.9]);
  }
  for (let k = 0; k < cells; k++) {
    const [x0, y0] = pts[k];
    const [x1, y1] = pts[k + 1];
    const col = k % 2 ? b2 : a;
    const chord = 2.6 * (1 - 0.35 * Math.abs(((k + 0.5) / cells) * 2 - 1));
    // top skin and under skin, the leading edge thicker than the trailing
    b.quad([x0, y0 + 0.22, chord * 0.5], [x1, y1 + 0.22, chord * 0.5], [x1, y1 + 0.05, -chord * 0.5], [x0, y0 + 0.05, -chord * 0.5], col, [0, 1, 0]);
    b.quad([x0, y0 - 0.08, -chord * 0.5], [x1, y1 - 0.08, -chord * 0.5], [x1, y1 - 0.1, chord * 0.5], [x0, y0 - 0.1, chord * 0.5], scaleRgb(col, 0.7), [0, -1, 0]);
    b.quad([x0, y0 - 0.1, chord * 0.5], [x1, y1 - 0.1, chord * 0.5], [x1, y1 + 0.22, chord * 0.5], [x0, y0 + 0.22, chord * 0.5], scaleRgb(col, 0.85), [0, 0, 1]);
  }
  // lines from the risers up to the wing
  b.surf = SURF.plain;
  const line = rgb('#d8d2c2');
  for (const s of [-1, 1]) {
    for (const k of [0, 2, 4]) {
      const [x, y] = pts[s < 0 ? k : cells - k];
      b.beam([s * 0.32, 0.9, 0], [x, y - 0.1, 0.5], 0.022, line);
      b.beam([s * 0.32, 0.9, 0], [x, y - 0.1, -0.7], 0.022, line);
    }
    b.beam([s * 0.32, 0.9, 0], [0, rise - 0.1, 0.3], 0.022, line);
  }
  // the pilot in a harness, and a passenger in front
  const dark = rgb('#2b3036');
  b.box([-0.34, -0.1, -0.55], [0.34, 0.95, 0.25], dark, a);
  b.box([-0.2, 0.95, -0.3], [0.2, 1.3, 0.05], rgb('#f2f0e8'));
  b.box([-0.3, -0.25, 0.25], [0.3, 0.75, 0.9], b2, b2);
  b.box([-0.18, 0.75, 0.4], [0.18, 1.08, 0.72], rgb('#e8b92e'));
  for (const s of [-1, 1]) b.box([s * 0.16 - 0.09, -0.5, 0.8], [s * 0.16 + 0.09, -0.1, 1.5], dark);
  b.surf = SURF.plain;
  return b.build();
}

interface Flight {
  mesh: THREE.Mesh;
  from: { x: number; y: number; z: number; rot: number };
  /** seconds into the flight; negative while waiting on the ramp */
  t: number;
  /** how long it lasts */
  span: number;
  /** which way it circles, and how wide */
  turn: number;
  r: number;
  phase: number;
}

export function createGliders(world: World, material: THREE.Material): Gliders {
  const group = new THREE.Group();
  const geos = WINGS.map(([a, b]) => buildWing(rgb(a), rgb(b)));
  let flights: Flight[] = [];
  let key = '';
  let n = 0;
  let aloft = 0;
  const v = world.village;
  // they come down on the meadows by the village, on the side away from the houses
  const land = { x: v.x - world.uphill.x * (v.r + 150), z: v.z - world.uphill.z * (v.r + 150) };

  return {
    group,
    get aloft() {
      return aloft;
    },
    sync(launches) {
      const k = launches.map((b) => `${b.id}:${Math.round(b.x)},${Math.round(b.z)},${Math.round(b.rot * 10)}`).join(';');
      if (k === key) return;
      key = k;
      for (const f of flights) group.remove(f.mesh);
      flights = [];
      for (const b of launches) {
        for (let i = 0; i < 3; i++) {
          const mesh = new THREE.Mesh(geos[n++ % geos.length], material);
          mesh.castShadow = true;
          mesh.frustumCulled = false;
          mesh.visible = false;
          group.add(mesh);
          flights.push({ mesh, from: { x: b.x, y: b.y, z: b.z, rot: b.rot }, t: -(20 + i * 130 + ((b.id * 37 + i * 61) % 90)), span: 420 + ((b.id * 53 + i * 97) % 160), turn: i % 2 ? 1 : -1, r: 70 + ((b.id * 29 + i * 43) % 60), phase: i * 2.1 });
        }
      }
    },
    update(dt, flying) {
      aloft = 0;
      for (const f of flights) {
        // nobody takes off into bad air; those up come down as they were going to
        if (f.t < 0 && !flying) {
          f.mesh.visible = false;
          continue;
        }
        f.t += dt;
        if (f.t < 0) {
          f.mesh.visible = false;
          continue;
        }
        if (f.t > f.span) {
          f.t = -(60 + ((f.span * 7) % 140));
          f.mesh.visible = false;
          continue;
        }
        const u = f.t / f.span;
        // out from the ramp the way it faces, then bending toward the landing meadow, in wide circles all the way
        const out = Math.min(1, f.t / 40);
        const fx = Math.sin(f.from.rot);
        const fz = Math.cos(f.from.rot);
        const sx = f.from.x + fx * (10 + 150 * out);
        const sz = f.from.z + fz * (10 + 150 * out);
        const e = u * u * (3 - 2 * u);
        const cx = sx + (land.x - sx) * e;
        const cz = sz + (land.z - sz) * e;
        const ang = f.phase + f.turn * f.t * 0.09;
        const rr = f.r * Math.sin(Math.min(1, u * 5) * Math.PI * 0.5) * (1 - 0.75 * Math.max(0, (u - 0.8) / 0.2));
        const x = cx + Math.cos(ang) * rr;
        const z = cz + Math.sin(ang) * rr;
        const ground = world.heightAt(x, z);
        const landY = world.heightAt(land.x, land.z);
        // a steady sink from the ramp to the meadow, lifted a little in the first third where the thermals are, never into the hill
        const y = Math.max(ground + 28 * (1 - Math.max(0, (u - 0.9) / 0.1)) + 2, f.from.y + 6 + (landY + 4 - f.from.y - 6) * u + Math.sin(Math.min(1, u * 3) * Math.PI) * 55);
        f.mesh.visible = true;
        f.mesh.position.set(x, y, z);
        // heading: along the circle, banked into it
        const hx = -Math.sin(ang) * f.turn * rr * 0.09 + (land.x - sx) * (6 * u * (1 - u)) / f.span + fx * (out < 1 ? 3.75 : 0);
        const hz = Math.cos(ang) * f.turn * rr * 0.09 + (land.z - sz) * (6 * u * (1 - u)) / f.span + fz * (out < 1 ? 3.75 : 0);
        f.mesh.rotation.set(0, Math.atan2(hx, hz), -0.28 * f.turn * Math.min(1, rr / 60), 'YXZ');
        aloft++;
      }
    },
  };
}
