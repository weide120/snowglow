import * as THREE from 'three/webgpu';
import { sendInstances } from './tune';
import { instanceColor, mix, normalView, vec3, vec4 } from 'three/tsl';
import { World } from '../gen/terrain';
import { RUN_STEP, Run } from '../sim/resort';
import { MeshBuilder, RGB, rgb } from './meshBuilder';
import { N, U } from './shared';

/** Metres between one snow gun and the next down the stretch they cover; they stand on alternate sides. */
const GUN_EVERY = 66;
/** How high the fan sits on its tower, m. */
const TOWER = 3.6;
/** Puffs of spray in the air from one gun at a time, and how long each lives, s. */
const PUFFS_PER_GUN = 16;
const LIFE = 5.2;
const MAX_PUFFS = 2700;

interface Gun {
  run: number;
  /** the mouth of the fan */
  x: number;
  y: number;
  z: number;
  /** the way it blows: across the run and a little up */
  ax: number;
  ay: number;
  az: number;
  ground: number;
  seed: number;
}

export interface Snowguns {
  group: THREE.Group;
  /** the runs or their cannons changed: stand the guns along the stretches they cover */
  sync(runs: Run[]): void;
  /** every frame: `dt` in real seconds, the wind near the ground in m/s. Guns blow on the runs that are `making` snow. */
  update(dt: number, runs: Run[], windX: number, windZ: number): void;
  /** guns standing, and guns blowing now */
  readonly count: number;
  readonly working: number;
}

/**
 * Snow guns along the runs that have them: a fan on a short steel tower at the edge of the
 * piste every sixty-odd metres, on alternate sides, turned to blow across the run. While a
 * run's cannons are making snow each gun throws a plume that hangs in its work lamp, drifts
 * with the wind and sinks onto the piste. Nothing here decides when they run.
 */
export function createSnowguns(world: World, material: THREE.Material): Snowguns {
  const group = new THREE.Group();
  let towers: THREE.Mesh | null = null;
  let lamps: THREE.Mesh | null = null;
  const guns: Gun[] = [];
  /** the runs whose guns are blowing, as last seen: the lamps are rebuilt when it changes */
  let onSig = '';
  let on = new Set<number>();
  let clock = 0;

  // work lamps: bright enough to bloom, as the floodlights are
  const lampMat = new THREE.MeshBasicNodeMaterial();
  lampMat.colorNode = vec4(vec3(1.0, 0.93, 0.78).mul(7), 1);
  lampMat.fog = false;

  // spray: soft round puffs, many overlapping ones reading as one plume. Each carries two figures in
  // its instance colour: how much of the work lamp's light it is in, and how thick it still is.
  const sprayMat = new THREE.MeshBasicNodeMaterial();
  const inst: N = instanceColor;
  // out of the lamp it is a pale cloud against the night's snow (or the day's, should a gun run by day)
  const drifting: N = mix(vec3(0.93, 0.96, 1.0), vec3(0.56, 0.65, 0.84), U.night);
  // (the renderer multiplies by the instance colour: divide it out again)
  sprayMat.colorNode = vec4(mix(drifting, vec3(1.25, 1.16, 0.98), inst.r).div(inst), 1);
  sprayMat.opacityNode = (normalView as N).z.abs().pow(2.6).mul(inst.g);
  sprayMat.transparent = true;
  sprayMat.depthWrite = false;
  sprayMat.fog = false;
  const spray = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 9, 6), sprayMat, MAX_PUFFS);
  spray.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PUFFS * 3).fill(1), 3);
  spray.frustumCulled = false;
  spray.castShadow = false;
  spray.receiveShadow = false;
  spray.count = 0;
  spray.visible = false;
  spray.renderOrder = 4;
  group.add(spray);

  const m = new THREE.Matrix4();
  const hash = (a: number, b: number) => {
    const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };

  const buildLamps = (): void => {
    if (lamps) {
      group.remove(lamps);
      lamps.geometry.dispose();
      lamps = null;
    }
    const lit = guns.filter((g) => on.has(g.run));
    if (!lit.length) return;
    const b = new MeshBuilder();
    const white: RGB = [1, 1, 1];
    for (const g of lit) b.box([g.x - g.ax * 0.9 - 0.14, g.y - 0.75, g.z - g.az * 0.9 - 0.14], [g.x - g.ax * 0.9 + 0.14, g.y - 0.55, g.z - g.az * 0.9 + 0.14], white);
    lamps = new THREE.Mesh(b.build(), lampMat);
    lamps.frustumCulled = false;
    group.add(lamps);
  };

  const api: Snowguns = {
    group,
    get count() {
      return guns.length;
    },
    get working() {
      return guns.reduce((a, g) => a + (on.has(g.run) ? 1 : 0), 0);
    },
    sync(runs) {
      if (towers) {
        group.remove(towers);
        towers.geometry.dispose();
        towers = null;
      }
      guns.length = 0;
      const fitted = runs.filter((r) => r.cannons && r.gunTo - r.gunFrom > 12);
      if (fitted.length) {
        const b = new MeshBuilder();
        const steel = rgb('#8d949c');
        const dark = rgb('#2f353c');
        const yellow = rgb('#e9b21d');
        const amber = rgb('#d39a12');
        const concrete = rgb('#a9a69f');
        const blue = rgb('#2f6fb3');
        for (const r of fitted) {
          const first = Math.max(1, Math.round(r.gunFrom / RUN_STEP));
          const last = Math.min(r.count - 2, Math.round(r.gunTo / RUN_STEP));
          const step = Math.max(3, Math.round(GUN_EVERY / RUN_STEP));
          let side = r.id % 2 ? 1 : -1;
          // start half a spacing in, so a short stretch gets its gun in the middle
          for (let i = first + Math.min(Math.floor(step / 2), Math.max(0, Math.floor((last - first) / 2))); i <= last; i += step) {
            const a = Math.max(0, i - 1);
            const c = Math.min(r.count - 1, i + 1);
            let tx = r.line[c * 3] - r.line[a * 3];
            let tz = r.line[c * 3 + 2] - r.line[a * 3 + 2];
            const tl = Math.hypot(tx, tz) || 1;
            tx /= tl;
            tz /= tl;
            const off = r.width / 2 + 2.6;
            const x = r.line[i * 3] - tz * side * off;
            const z = r.line[i * 3 + 2] + tx * side * off;
            const y = world.heightAt(x, z);
            // toward the middle of the run, turned a little downhill, and up
            let ix = tz * side + tx * 0.35;
            let iz = -tx * side + tz * 0.35;
            const il = Math.hypot(ix, iz) || 1;
            ix /= il;
            iz /= il;
            const up = 0.36;
            const ax = ix * Math.cos(up);
            const az = iz * Math.cos(up);
            const ay = Math.sin(up);
            // a concrete foot with the hydrant beside it, the tower, a platform, and the fan in its yoke
            b.box([x - 0.5, y - 0.6, z - 0.5], [x + 0.5, y + 0.35, z + 0.5], concrete, rgb('#b9b6ae'), 0.8);
            b.box([x - ix * 0.9 - 0.22, y - 0.2, z - iz * 0.9 - 0.22], [x - ix * 0.9 + 0.22, y + 0.75, z - iz * 0.9 + 0.22], blue, blue, 0.7);
            b.cylinder(x, z, y + 0.3, y + TOWER - 0.5, 0.2, 0.15, 8, steel);
            b.box([x - 0.62, y + TOWER - 0.5, z - 0.62], [x + 0.62, y + TOWER - 0.42, z + 0.62], dark, dark, 0.5);
            b.cylinder(x, z, y + TOWER - 0.42, y + TOWER + 0.1, 0.13, 0.13, 6, dark);
            const cy = y + TOWER + 0.55;
            b.wheel([x + ax * 0.15, cy + ay * 0.15, z + az * 0.15], [ax, ay, az], 0.56, 0.75, 12, yellow, amber);
            // the ring of nozzles at its mouth, and the motor housing behind
            b.wheel([x + ax * 0.93, cy + ay * 0.93, z + az * 0.93], [ax, ay, az], 0.62, 0.05, 12, dark, dark);
            b.wheel([x - ax * 0.72, cy - ay * 0.72, z - az * 0.72], [ax, ay, az], 0.4, 0.15, 10, dark, dark);
            guns.push({ run: r.id, x: x + ax * 1.0, y: cy + ay * 1.0, z: z + az * 1.0, ax, ay, az, ground: world.heightAt(x + ix * 14, z + iz * 14), seed: hash(x, z) });
            side = -side;
          }
        }
        if (guns.length) {
          towers = new THREE.Mesh(b.build(), material);
          towers.castShadow = true;
          towers.receiveShadow = true;
          towers.frustumCulled = false;
          group.add(towers);
        }
      }
      onSig = '?';
    },
    update(dt, runs, windX, windZ) {
      let sig = '';
      for (const r of runs) if (r.making && r.cannons) sig += `${r.id},`;
      if (sig !== onSig) {
        onSig = sig;
        on = new Set(runs.filter((r) => r.making && r.cannons).map((r) => r.id));
        buildLamps();
      }
      if (!on.size || !guns.length) {
        spray.visible = false;
        spray.count = 0;
        return;
      }
      clock += dt;
      // near the ground the wind is a fraction of what the masts measure
      const wx = windX * 0.45;
      const wz = windZ * 0.45;
      const col = spray.instanceColor!;
      let n = 0;
      for (const g of guns) {
        if (!on.has(g.run)) continue;
        for (let k = 0; k < PUFFS_PER_GUN && n < MAX_PUFFS; k++) {
          const phase = (clock / LIFE + k / PUFFS_PER_GUN + g.seed) % 1;
          const t = phase * LIFE;
          // thrown out fast, slowed by the air within a few metres, then carried and sinking
          const reach = (15 * (1 - Math.exp(-t * 1.1))) / 1.1;
          const j1 = hash(g.seed * 91 + k, 1) - 0.5;
          const j2 = hash(g.seed * 57 + k, 2) - 0.5;
          const spread = 0.3 + phase * 4.2;
          const x = g.x + g.ax * reach + wx * t + j1 * spread;
          const z = g.z + g.az * reach + wz * t + j2 * spread;
          const size = 0.35 + 3.3 * Math.sqrt(phase);
          const y = Math.max(g.ground + size * 0.35, g.y + g.ay * reach - 0.42 * t * t + j1 * j2 * spread);
          m.makeScale(size, size * 0.8, size);
          m.setPosition(x, y, z);
          spray.setMatrixAt(n, m);
          // in the lamp at the mouth, then out of it; thick at first, thinning as it spreads and settles
          const lit = Math.max(0.02, Math.exp(-phase * 7));
          const thick = Math.max(0.02, Math.min(1, phase / 0.05) * Math.pow(1 - phase, 1.4) * 0.4);
          col.setXYZ(n, lit, thick, 1);
          n++;
        }
      }
      spray.count = n;
      spray.visible = n > 0;
      sendInstances(spray);
      col.needsUpdate = true;
    },
  };
  return api;
}
