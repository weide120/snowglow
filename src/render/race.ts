import * as THREE from 'three/webgpu';
import { mulberry32 } from '../core/rng';
import { World } from '../gen/terrain';
import { Race, courseSpot, racingLine } from '../sim/race';
import { BUILDING_SCALE } from './buildings';
import { PERSON_SCALE, buildPerson, jacketOf } from './guests';
import { MeshBuilder, SURF, rgb } from './meshBuilder';

/**
 * A race day as it is seen: the racers on the course, round every gate; those waiting by the
 * start hut and those who are down, in the finish; a crowd along the lower course and round
 * the finish that hops when somebody comes past; flags down the run-out; and at the end the
 * podium with three on it.
 */
export interface RaceView {
  group: THREE.Group;
  /** `run`: the run the race is on, as it lies; `hour`: the clock; `dt`: real seconds, for the crowd's hopping */
  update(race: Race | null, run: { line: ArrayLike<number>; count: number; width: number } | null, hour: number, dt: number): void;
  /** how many are drawn: racers and the crowd */
  stats: { racers: number; crowd: number };
}

interface Spot {
  x: number;
  y: number;
  z: number;
  face: number;
  /** metres down the run, for knowing when a racer comes past; −1 for those round the finish */
  s: number;
  look: number;
}

const CROWD = 320;
const S = BUILDING_SCALE;
const FLAGS = ['#c8402f', '#2f8fbf', '#e8b92e', '#f4f1ea', '#3aa06a'].map(rgb);

export function createRaceView(world: World, personMaterial: THREE.Material, propMaterial: THREE.Material): RaceView {
  const group = new THREE.Group();
  const make = (pose: 'ski' | 'stand', cap: number) => {
    const mesh = new THREE.InstancedMesh(buildPerson(pose), personMaterial, cap);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    mesh.count = 0;
    group.add(mesh);
    return mesh;
  };
  const skiing = make('ski', 16);
  const standing = make('stand', CROWD + 40);
  let props: THREE.Mesh | null = null;
  let podium: THREE.Mesh | null = null;
  let staged: Race | null = null;
  let spots: Spot[] = [];
  let steps: { x: number; y: number; z: number; face: number }[] = [];
  let time = 0;
  const stats = { racers: 0, crowd: 0 };

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(PERSON_SCALE, PERSON_SCALE, PERSON_SCALE);
  const put = (mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, heading: number, look: number, pitch = 0, roll = 0): void => {
    pos.set(x, y + 0.04, z);
    e.set(pitch, heading, roll, 'YXZ');
    q.setFromEuler(e);
    m.compose(pos, q, scl);
    mesh.setMatrixAt(i, m);
    const c = jacketOf(look);
    mesh.instanceColor!.setXYZ(i, c[0], c[1], c[2]);
  };
  const clear = (): void => {
    for (const p of [props, podium]) {
      if (!p) continue;
      group.remove(p);
      p.geometry.dispose();
    }
    props = null;
    podium = null;
    spots = [];
    steps = [];
    skiing.count = 0;
    standing.count = 0;
    stats.racers = 0;
    stats.crowd = 0;
  };

  /** Lay out the day: where everybody in the crowd will stand, the flags, the podium. */
  const stage = (race: Race, run: { line: ArrayLike<number>; count: number; width: number }): void => {
    clear();
    const c = race.course;
    const rnd = mulberry32((race.runId * 7717 + race.entries.length * 31) >>> 0);
    const edge = run.width / 2 - 0.6;
    const len = (run.count - 1) * 6;
    const at = (s: number, off: number) => {
      const p = courseSpot(run, Math.min(len - 0.5, Math.max(0.5, s)), off);
      return { ...p, y: world.heightAt(p.x, p.z) };
    };
    const facing = (x: number, z: number, s: number): number => {
      const t = courseSpot(run, Math.max(0.5, s), c.mid);
      return Math.atan2(t.x - x, t.z - z);
    };
    const want = Math.min(CROWD, Math.round(race.watched * 0.6));
    // round the finish: down both nets of the run-out, and across the bottom of it
    // (a crowd is deep in one place and thin in the next: nobody stands in ranks)
    const round: Spot[] = [];
    const wave = [0, 1, 2, 3, 4, 5].map(() => rnd() * 6.28);
    const deep = (v: number, k: number) => Math.max(1, Math.min(5, Math.round(2.6 + 1.3 * Math.sin(v * 0.5 + wave[k]) + 0.9 * Math.sin(v * 1.27 + wave[k + 1]))));
    for (const side of [-1, 1]) {
      for (let s = c.finish + 3; s <= c.finish + 22; s += 1.0) {
        const rows = deep(s, side > 0 ? 0 : 2);
        for (let row = 0; row < rows; row++) {
          const off = c.mid + side * (6.5 + row * 1.1 + rnd() * 0.4);
          if (Math.abs(off) > edge || rnd() < 0.07 + row * 0.05) continue;
          const p = at(s + (rnd() - 0.5) * 0.6, off);
          round.push({ x: p.x, y: p.y, z: p.z, face: facing(p.x, p.z, c.finish - 14), s: -1, look: Math.floor(rnd() * 11) });
        }
      }
    }
    for (let off = c.mid - 5.8; off <= c.mid + 5.8; off += 1.0) {
      const rows = deep(off, 4);
      for (let row = 0; row < rows; row++) {
        if (Math.abs(off) > edge || rnd() < 0.07 + row * 0.05) continue;
        const p = at(c.finish + 23.2 + row * 1.1 + rnd() * 0.4, off + (rnd() - 0.5) * 0.6);
        round.push({ x: p.x, y: p.y, z: p.z, face: facing(p.x, p.z, c.finish - 14), s: -1, look: Math.floor(rnd() * 11) });
      }
    }
    // along the course: behind the nets beyond the outer poles, in knots of people with gaps between,
    // thicker towards the bottom
    const along: Spot[] = [];
    const metres = c.finish - c.top;
    const fence = c.swing + 3.4 + 2.2;
    for (let s = c.finish - 7; s > c.top + 24; ) {
      const low = 1 - (c.finish - s) / metres;
      const side = rnd() < 0.5 ? -1 : 1;
      const knot = 2 + Math.floor(rnd() * (3 + 9 * low * low));
      const long = 2 + rnd() * 5;
      for (let k = 0; k < knot; k++) {
        const off = c.mid + side * (fence + 0.6 + rnd() * rnd() * 4.5);
        const q = s - rnd() * long;
        if (Math.abs(off) > edge) continue;
        const p = at(q, off);
        // (nobody stands in somebody else)
        if (along.some((o) => (o.x - p.x) ** 2 + (o.z - p.z) ** 2 < 0.55)) continue;
        along.push({ x: p.x, y: p.y, z: p.z, face: facing(p.x, p.z, q - 12), s: q, look: Math.floor(rnd() * 11) });
      }
      s -= long * (0.5 + rnd() * (1.2 + 3 * (1 - low)));
    }
    // the finish fills first; those along the course come as the crowd grows
    const mix: Spot[] = [];
    const a = round.sort(() => rnd() - 0.5);
    const b = along;
    while ((a.length || b.length) && mix.length < want) {
      if (a.length && (!b.length || rnd() < 0.62)) mix.push(a.pop()!);
      else if (b.length) mix.push(b.shift()!);
    }
    spots = mix;

    // flags down both sides of the run-out
    const pb = new MeshBuilder();
    let k = 0;
    for (const side of [-1, 1]) {
      for (let s = c.finish - 4; s <= c.finish + 22; s += 6.5, k++) {
        const off = c.mid + side * 5.9;
        if (Math.abs(off) > edge + 0.4) continue;
        const p = at(s, off);
        pb.push(new THREE.Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new THREE.Matrix4().makeRotationY(Math.atan2(p.dx, p.dz))).multiply(new THREE.Matrix4().makeScale(S, S, S)));
        pb.surf = SURF.steel;
        pb.box([-0.03, -0.6, -0.03], [0.03, 4.3, 0.03], rgb('#8f979e'));
        pb.surf = SURF.paint;
        pb.box([0.03, 3.72, -0.012], [0.03 + 0.62, 4.24, 0.012], FLAGS[k % FLAGS.length]);
        pb.pop();
      }
    }
    // nets down both sides of the lower course for the crowd to stand behind, drawn in to the finish
    const NET = rgb('#d4472c');
    const netTop = Math.max(c.top + 30, c.finish - Math.min(260, metres * 0.4));
    for (const side of [-1, 1]) {
      const line: { x: number; y: number; z: number }[] = [];
      for (let s = netTop; s < c.finish - 7; s += 5) if (Math.abs(c.mid + side * fence) <= edge + 0.4) line.push(at(s, c.mid + side * fence));
      if (Math.abs(c.mid + side * fence) <= edge + 0.4) line.push(at(c.finish - 7, c.mid + side * fence));
      line.push(at(c.finish - 2, c.mid + side * Math.min(fence, 7.4)), at(c.finish + 3, c.mid + side * 5.2));
      pb.surf = SURF.paint;
      for (let k = 0; k + 1 < line.length; k++) {
        const a = line[k];
        const b = line[k + 1];
        pb.box([a.x - 0.045, a.y - 0.5, a.z - 0.045], [a.x + 0.045, a.y + 1.3, a.z + 0.045], NET);
        for (const f of [0.4, 0.8, 1.2]) pb.beam([a.x, a.y + f, a.z], [b.x, b.y + f, b.z], 0.03, NET);
      }
    }
    props = new THREE.Mesh(pb.build(), propMaterial);
    props.castShadow = true;
    props.frustumCulled = false;
    group.add(props);

    // the podium, in the run-out once nobody is coming down any more
    const pd = new MeshBuilder();
    const base = at(c.finish + 12, c.mid);
    const heading = Math.atan2(base.dx, base.dz);
    pd.push(new THREE.Matrix4().makeTranslation(base.x, base.y, base.z).multiply(new THREE.Matrix4().makeRotationY(heading)).multiply(new THREE.Matrix4().makeScale(S, S, S)));
    pd.surf = SURF.paint;
    const white = rgb('#f4f1ea');
    pd.box([-0.55, -0.5, -0.5], [0.55, 0.62, 0.5], white, white);
    pd.box([0.55, -0.5, -0.5], [1.65, 0.42, 0.5], white, white);
    pd.box([-1.65, -0.5, -0.5], [-0.55, 0.3, 0.5], white, white);
    pd.box([-0.2, 0.1, 0.5], [0.2, 0.5, 0.52], FLAGS[0]);
    pd.box([0.9, 0.05, 0.5], [1.3, 0.35, 0.52], FLAGS[1]);
    pd.box([-1.3, 0.0, 0.5], [-0.9, 0.25, 0.52], FLAGS[2]);
    // a backdrop behind them
    pd.surf = SURF.steel;
    for (const x of [-2.1, 2.1]) pd.box([x - 0.04, -0.5, -0.9], [x + 0.04, 2.6, -0.82], rgb('#8f979e'));
    pd.surf = SURF.paint;
    pd.box([-2.1, 0.9, -0.87], [2.1, 2.55, -0.85], FLAGS[1]);
    pd.box([-2.1, 2.25, -0.84], [2.1, 2.55, -0.83], FLAGS[2]);
    pd.pop();
    podium = new THREE.Mesh(pd.build(), propMaterial);
    podium.castShadow = true;
    podium.frustumCulled = false;
    podium.visible = false;
    group.add(podium);
    // where the three stand: the winner in the middle, the second to the winner's right, the third to the left
    const right = { x: Math.cos(heading), z: -Math.sin(heading) };
    steps = [
      [0, 0.62],
      [1.1, 0.42],
      [-1.1, 0.3],
    ].map(([dx, h]) => ({ x: base.x + right.x * dx * S, y: base.y + h * S, z: base.z + right.z * dx * S, face: heading }));
    staged = race;
  };

  return {
    group,
    stats,
    update(race, run, hour, dt) {
      if (!race || !run || run.count < 4) {
        if (staged) {
          clear();
          staged = null;
        }
        return;
      }
      if (race !== staged) stage(race, run);
      time += dt;
      const c = race.course;
      const metres = c.finish - c.top;
      const phase = race.phase(hour);
      const at = (s: number, off: number) => {
        const p = courseSpot(run, s, off);
        return { ...p, y: world.heightAt(p.x, p.z) };
      };
      // ── the racers on the course ──
      let ns = 0;
      let nt = 0;
      const live = race.onCourse(hour);
      const near: number[] = [];
      let finishing = false;
      for (const r of live) {
        const p = at(r.s, r.off);
        if (r.state === 'out') {
          if (nt < 40) put(standing, nt++, p.x, p.y, p.z, Math.atan2(p.dx, p.dz), r.entry.racer.look);
          continue;
        }
        near.push(r.s);
        if (r.s > c.finish - 70) finishing = true;
        // the way the racer is going: along the line, a little way ahead
        const s2 = Math.min(r.s + 1.5, c.finish + 15.4);
        const off2 = r.state === 'racing' ? racingLine(c, s2) : r.off + 0.4;
        const p2 = at(s2, off2);
        const heading = Math.atan2(p2.x - p.x, p2.z - p.z) + (r.state === 'braking' ? r.turn * 0.9 : 0);
        const ahead = world.heightAt(p.x + Math.sin(heading) * 1.6, p.z + Math.cos(heading) * 1.6);
        // (leant into the turn: hardest at the gate, upright in the change between two)
        if (ns < 16) put(skiing, ns++, p.x, p.y, p.z, heading, r.entry.racer.look, Math.atan((p.y - ahead) / 1.6) * 0.85, r.state === 'racing' ? -r.turn * 0.52 : -0.35);
      }
      // course inspection: the field slides down beside the gates
      if (phase === 'inspection') {
        const u0 = (hour - 9.25) / 0.6;
        for (let k = 0; k < Math.min(10, race.entries.length) && ns < 16; k++) {
          const u = u0 - k * 0.07;
          if (u <= 0 || u >= 1) continue;
          const s = c.top + metres * u;
          const p = at(s, racingLine(c, s) + (k % 2 ? 2.6 : -2.6));
          put(skiing, ns++, p.x, p.y, p.z, Math.atan2(p.dx, p.dz) + (k % 2 ? 0.9 : -0.9), race.entries[k].racer.look, 0, 0);
        }
      }
      // ── by the start hut: those still to go ──
      const wait = Math.min(5, race.waiting(hour));
      for (let k = 0; k < wait && nt < 40; k++) {
        const p = at(Math.max(0.5, c.top - 2 - (k % 2) * 1.5), c.mid - 3.4 - Math.floor(k / 2) * 1.4);
        put(standing, nt++, p.x, p.y, p.z, Math.atan2(p.dx, p.dz) + 0.5, (k * 3 + 1) % 11);
      }
      // ── in the finish: those who are down ──
      const pod = race.podium;
      const prizes = phase === 'ceremony';
      const down = race.finished(hour).slice(-8);
      let aside = 0;
      down.forEach((en, k) => {
        if (nt >= 40 || (prizes && pod.includes(en))) return;
        if (prizes) {
          // (the others to the two sides of the podium, turned to it)
          const side = aside % 2 ? 1 : -1;
          const p = at(c.finish + 13.5 + Math.floor(aside / 2) * 1.5, c.mid + side * 4.3);
          aside++;
          put(standing, nt++, p.x, p.y, p.z, Math.atan2(-p.dx, -p.dz) - side * 1.25, en.racer.look);
          return;
        }
        const p = at(c.finish + 17.5 + Math.floor(k / 4) * 1.7, c.mid - 3.6 + (k % 4) * 2.3);
        put(standing, nt++, p.x, p.y, p.z, Math.atan2(-p.dx, -p.dz), en.racer.look);
      });
      if (podium) podium.visible = prizes;
      if (prizes) pod.forEach((en, k) => steps[k] && nt < 40 && put(standing, nt++, steps[k].x, steps[k].y, steps[k].z, steps[k].face, en.racer.look));
      const racers = ns + nt;
      // ── the crowd ──
      const n = Math.min(spots.length, Math.round(spots.length * race.crowd(hour)));
      for (let k = 0; k < n; k++) {
        const sp = spots[k];
        // a hop and a cheer when a racer comes past, or comes into the finish; all of them for the podium
        let loud = prizes && (k + Math.floor(time * 0.7)) % 3 === 0;
        if (!loud && sp.s < 0) loud = finishing && k % 2 === 0;
        else if (!loud) for (const s of near) if (Math.abs(s - sp.s) < 30) loud = true;
        const hop = loud ? Math.max(0, Math.sin(time * 9 + k * 1.7)) * 0.3 : 0;
        put(standing, nt++, sp.x, sp.y + hop, sp.z, sp.face, sp.look);
      }
      skiing.count = ns;
      standing.count = nt;
      skiing.instanceMatrix.needsUpdate = true;
      skiing.instanceColor!.needsUpdate = true;
      standing.instanceMatrix.needsUpdate = true;
      standing.instanceColor!.needsUpdate = true;
      stats.racers = racers;
      stats.crowd = n;
    },
  };
}
