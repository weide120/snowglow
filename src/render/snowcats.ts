import * as THREE from 'three/webgpu';
import { World } from '../gen/terrain';
import { Grooming } from '../sim/grooming';
import { Resort, Run } from '../sim/resort';
import { MeshBuilder, SURF, rgb, scaleRgb } from './meshBuilder';
import { U } from './shared';

/** How many cats are drawn at most, which is also how many headlight pools the snow can show. */
export const CAT_LIGHTS = 6;
const CAT_SCALE = 1.5;
/** metres a second as seen, whatever pace the night is passing at */
const CAT_SPEED = 6.5;
/** the shift: out once the last skiers are down, back before the lifts open */
const OUT_FROM = 17.35;
const OUT_UNTIL = 5.6;

/** A piste machine: two wide tracks, a cab, a blade in front and a tiller behind. Faces +z. `lights` are lit only on the ones at work. */
export function addSnowcat(b: MeshBuilder, lights = true): void {
  const red = rgb('#c93a2b');
  const dark = rgb('#22262b');
  const steel = rgb('#9aa3aa');
  const glass = rgb('#27323d');
  // tracks
  b.surf = SURF.plain;
  for (const s of [-1, 1]) {
    b.box([s * 1.35 - 0.55, 0, -2.3], [s * 1.35 + 0.55, 0.62, 2.1], dark, scaleRgb(dark, 1.25));
    b.box([s * 1.35 - 0.55, 0.62, -1.9], [s * 1.35 + 0.55, 0.78, 1.7], scaleRgb(dark, 1.1));
  }
  // deck and engine cover
  b.surf = SURF.paint;
  b.box([-0.95, 0.5, -2.2], [0.95, 1.05, 2.0], red, scaleRgb(red, 1.08), 0.4);
  b.box([-0.9, 1.05, -2.1], [0.9, 1.55, -0.2], red, scaleRgb(red, 1.08), 0.5);
  // cab: glass all round under a red roof
  b.surf = SURF.glass;
  b.box([-0.88, 1.05, -0.1], [0.88, 2.2, 1.55], glass);
  b.surf = SURF.paint;
  b.box([-0.95, 2.2, -0.2], [0.95, 2.36, 1.65], red, scaleRgb(red, 1.08), 0.6);
  for (const [x, z] of [[-0.9, -0.12], [0.9, -0.12], [-0.9, 1.57], [0.9, 1.57]]) b.box([x - 0.06, 1.05, z - 0.06], [x + 0.06, 2.2, z + 0.06], red);
  // blade on its arms
  b.surf = SURF.steel;
  b.box([-0.5, 0.35, 2.0], [-0.3, 0.6, 3.0], steel);
  b.box([0.3, 0.35, 2.0], [0.5, 0.6, 3.0], steel);
  b.surf = SURF.paint;
  b.box([-2.5, 0.05, 2.95], [2.5, 1.0, 3.15], red, scaleRgb(red, 1.08), 0.3);
  b.box([-2.5, 0.05, 3.15], [-2.3, 1.0, 3.5], red);
  b.box([2.3, 0.05, 3.15], [2.5, 1.0, 3.5], red);
  // tiller and its flap, which leaves the corduroy
  b.surf = SURF.steel;
  b.box([-0.25, 0.4, -3.0], [0.25, 0.62, -2.2], steel);
  b.box([-2.6, 0.12, -3.5], [2.6, 0.6, -2.95], dark, scaleRgb(dark, 1.3));
  b.surf = SURF.plain;
  b.box([-2.6, 0.02, -4.15], [2.6, 0.1, -3.5], rgb('#d8a21c'));
  // lights: a bar on the roof, a pair low at the front, a beacon, and red at the back
  b.surf = SURF.plain;
  b.forceGlow = lights ? 1 : 0;
  for (const x of [-0.7, -0.25, 0.25, 0.7]) b.box([x - 0.13, 2.36, 1.5], [x + 0.13, 2.56, 1.68], rgb('#fff3d6'));
  for (const x of [-0.75, 0.75]) b.box([x - 0.13, 0.72, 1.98], [x + 0.13, 0.94, 2.06], rgb('#fff3d6'));
  b.box([-0.1, 2.36, 0.2], [0.1, 2.6, 0.4], rgb('#ff9a2e'));
  b.forceGlow = lights ? 0.35 : 0;
  for (const x of [-0.75, 0.75]) b.box([x - 0.1, 1.2, -2.24], [x + 0.1, 1.38, -2.2], rgb('#ff3a2a'));
  b.forceGlow = null;
}

function buildSnowcat(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  addSnowcat(b);
  return b.build();
}

interface Cat {
  mesh: THREE.Mesh;
  /** the runs this machine works through tonight, by id */
  runs: number[];
  at: number;
  /** distance along the run from its top, m */
  s: number;
  /** +1 going down the hill, -1 climbing */
  dir: number;
  pass: number;
}

export interface Snowcats {
  group: THREE.Group;
  /** `dt` in real seconds, `hour` on the game clock; `moving` is false while the game is paused */
  update(dt: number, hour: number, winter: boolean, moving: boolean): void;
  /** how many are out now */
  readonly out: number;
}

const LANES = [-0.3, 0.3, 0, -0.15, 0.15];

/** The night shift as something to see: machines working up and down the runs, lights on. */
export function createSnowcats(world: World, resort: Resort, grooming: Grooming, material: THREE.Material): Snowcats {
  const group = new THREE.Group();
  const geo = buildSnowcat();
  const cats: Cat[] = [];
  for (let i = 0; i < CAT_LIGHTS; i++) {
    const mesh = new THREE.Mesh(geo, material);
    mesh.scale.setScalar(CAT_SCALE);
    mesh.rotation.order = 'YXZ';
    mesh.castShadow = true;
    mesh.visible = false;
    group.add(mesh);
    cats.push({ mesh, runs: [], at: 0, s: 0, dir: 1, pass: 0 });
  }
  let active = 0;
  let planned = false;

  // cumulative length along each run's line, made when first wanted
  const lengths = new Map<number, Float32Array>();
  resort.on((e) => {
    if (e.kind === 'runs') {
      lengths.clear();
      planned = false;
    }
  });
  const along = (r: Run): Float32Array => {
    let acc = lengths.get(r.id);
    if (!acc) {
      acc = new Float32Array(r.count);
      for (let i = 1; i < r.count; i++) acc[i] = acc[i - 1] + Math.hypot(r.line[i * 3] - r.line[i * 3 - 3], r.line[i * 3 + 2] - r.line[i * 3 - 1]);
      lengths.set(r.id, acc);
    }
    return acc;
  };

  const plan = () => {
    planned = true;
    const p = grooming.plan();
    const list = p.runs.filter((x) => x.share > 0.05 && x.run.count > 2).map((x) => x.run.id);
    active = list.length ? Math.min(CAT_LIGHTS, Math.max(1, p.machines), list.length * 2) : 0;
    cats.forEach((c, i) => {
      c.runs = [];
      if (i >= active) return;
      // each machine takes every n-th run on the list, so they spread over the mountain
      for (let k = i % list.length; k < list.length; k += Math.min(active, list.length)) c.runs.push(list[k]);
      c.at = 0;
      c.pass = i >= list.length ? 2 : 0;
      c.dir = i % 2 ? 1 : -1;
      const r = resort.runs.find((x) => x.id === c.runs[0]);
      const len = r ? along(r)[r.count - 1] : 0;
      c.s = c.dir > 0 ? len * 0.1 * (i % 3) : len * (1 - 0.1 * (i % 3));
    });
  };

  const off = () => {
    for (let i = 0; i < CAT_LIGHTS; i++) {
      cats[i].mesh.visible = false;
      U.cats[i].value.set(0, 0, 0, 0);
    }
  };

  return {
    group,
    get out() {
      return group.visible ? active : 0;
    },
    update(dt, hour, winter, moving) {
      const on = winter && (hour >= OUT_FROM || hour < OUT_UNTIL);
      if (!on) {
        if (group.visible) off();
        group.visible = false;
        planned = false;
        return;
      }
      if (!planned) plan();
      group.visible = active > 0;
      if (!active) {
        off();
        return;
      }
      const step = moving ? Math.min(dt, 0.1) * CAT_SPEED : 0;
      for (let i = 0; i < CAT_LIGHTS; i++) {
        const c = cats[i];
        let r = i < active ? resort.runs.find((x) => x.id === c.runs[c.at]) : undefined;
        if (!r) {
          c.mesh.visible = false;
          U.cats[i].value.set(0, 0, 0, 0);
          continue;
        }
        let acc = along(r);
        let len = acc[r.count - 1];
        c.s += step * c.dir;
        if (c.s > len || c.s < 0) {
          // the end of a pass: turn round on the next lane, and after two passes move to the next run
          c.dir = -c.dir;
          c.pass++;
          if (c.pass % 2 === 0 && c.runs.length > 1) {
            c.at = (c.at + 1) % c.runs.length;
            r = resort.runs.find((x) => x.id === c.runs[c.at]) ?? r;
            acc = along(r);
            len = acc[r.count - 1];
            c.s = c.dir > 0 ? 0 : len;
          } else c.s = Math.max(0, Math.min(len, c.s));
        }
        // where on the line, and which way it runs there
        let k = 1;
        while (k < r.count - 1 && acc[k] < c.s) k++;
        const f = acc[k] > acc[k - 1] ? (c.s - acc[k - 1]) / (acc[k] - acc[k - 1]) : 0;
        const ax = r.line[k * 3 - 3];
        const az = r.line[k * 3 - 1];
        const bx = r.line[k * 3];
        const bz = r.line[k * 3 + 2];
        let dx = bx - ax;
        let dz = bz - az;
        const dl = Math.hypot(dx, dz) || 1;
        dx = (dx / dl) * c.dir;
        dz = (dz / dl) * c.dir;
        const lane = LANES[c.pass % LANES.length] * r.width;
        const x = ax + (bx - ax) * f - dz * lane * c.dir;
        const z = az + (bz - az) * f + dx * lane * c.dir;
        const y = world.heightAt(x, z);
        const ahead = world.heightAt(x + dx * 4, z + dz * 4);
        const behind = world.heightAt(x - dx * 4, z - dz * 4);
        c.mesh.visible = true;
        c.mesh.position.set(x, y + 0.05, z);
        c.mesh.rotation.set(-Math.atan2(ahead - behind, 8), Math.atan2(dx, dz), 0);
        U.cats[i].value.set(x, z, dx, dz);
      }
    },
  };
}
