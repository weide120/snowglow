import * as THREE from 'three/webgpu';
import { attribute, mix, vec3, vec4 } from 'three/tsl';
import { World } from '../gen/terrain';
import { Run } from '../sim/resort';
import { MeshBuilder, RGB } from './meshBuilder';
import { FLOOD_N, N, U, floodTexture } from './shared';

const rgb = (hex: string): RGB => {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
};

/** Metres between one mast and the next down a floodlit run; they stand on alternate sides. */
const MAST_EVERY = 54;
const MAST_HEIGHT = 13;
/** How far a mast's light reaches on the snow, m. */
const POOL = 52;

export interface Floodlights {
  group: THREE.Group;
  /** the floodlit runs changed: put up the masts, and say where their light falls */
  sync(runs: Run[]): void;
  /** where each mast stands and the point on the run it is aimed at */
  readonly masts: { x: number; y: number; z: number; ax: number; az: number }[];
}

/**
 * Floodlight masts along the runs that are lit for night skiing: a slim steel pole on the edge
 * of the piste every fifty metres or so, on alternate sides, with a pair of lamp heads on a
 * short arm leaning out over the snow. The heads glow only while the lights are on.
 */
export function createFloodlights(world: World, material: THREE.Material): Floodlights {
  const group = new THREE.Group();
  let poles: THREE.Mesh | null = null;
  let heads: THREE.Mesh | null = null;
  const masts: Floodlights['masts'] = [];

  // lamp glass: dull grey by day, a hard cool white while the lights are on (bright enough to bloom)
  const glass = new THREE.MeshBasicNodeMaterial();
  glass.colorNode = vec4(mix(vec3(0.42, 0.44, 0.46), vec3(1.0, 0.97, 0.9).mul(11), U.flood as N).mul(attribute('aColor', 'vec3') as N), 1);
  glass.fog = false;

  const api: Floodlights = {
    group,
    masts,
    sync(runs) {
      for (const m of [poles, heads]) {
        if (!m) continue;
        group.remove(m);
        m.geometry.dispose();
      }
      poles = heads = null;
      masts.length = 0;
      const lit = runs.filter((r) => r.lights);
      if (!lit.length) {
        fill();
        return;
      }
      const b = new MeshBuilder();
      const h = new MeshBuilder();
      const steel = rgb('#8d949c');
      const dark = rgb('#3a4048');
      const white: RGB = [1, 1, 1];
      for (const r of lit) {
        const step = Math.max(4, Math.round(MAST_EVERY / 6));
        let side = 1;
        for (let i = Math.min(3, r.count - 1); i < r.count; i += step) {
          const a = Math.max(0, i - 1);
          const c = Math.min(r.count - 1, i + 1);
          let tx = r.line[c * 3] - r.line[a * 3];
          let tz = r.line[c * 3 + 2] - r.line[a * 3 + 2];
          const tl = Math.hypot(tx, tz) || 1;
          tx /= tl;
          tz /= tl;
          // outside the edge poles, leaning in
          const off = r.width / 2 + 3.5;
          const x = r.line[i * 3] - tz * side * off;
          const z = r.line[i * 3 + 2] + tx * side * off;
          const y = world.heightAt(x, z);
          // the way from the mast toward the middle of the run
          const ix = tz * side;
          const iz = -tx * side;
          masts.push({ x, y: y + MAST_HEIGHT, z, ax: r.line[i * 3] + ix * r.width * 0.1, az: r.line[i * 3 + 2] + iz * r.width * 0.1 });
          // a concrete foot, the pole in two sections, and an arm at the top
          b.box([x - 0.45, y - 0.6, z - 0.45], [x + 0.45, y + 0.5, z + 0.45], rgb('#a9a69f'), rgb('#b9b6ae'), 0.8);
          b.cylinder(x, z, y + 0.4, y + MAST_HEIGHT * 0.55, 0.19, 0.15, 8, steel);
          b.cylinder(x, z, y + MAST_HEIGHT * 0.55, y + MAST_HEIGHT, 0.15, 0.11, 8, steel, true);
          const top = y + MAST_HEIGHT;
          b.beam([x - tx * 1.25, top - 0.15, z - tz * 1.25], [x + tx * 1.25, top - 0.15, z + tz * 1.25], 0.07, dark);
          for (const s of [-1, 1]) {
            // each head: a shallow box tipped toward the run, its glass face on the underside
            const hx = x + tx * s * 1.05 + ix * 0.35;
            const hz = z + tz * s * 1.05 + iz * 0.35;
            const m = new THREE.Matrix4().makeTranslation(hx, top - 0.2, hz).multiply(new THREE.Matrix4().makeRotationY(Math.atan2(ix, iz))).multiply(new THREE.Matrix4().makeRotationX(0.62));
            b.push(m);
            b.box([-0.42, -0.02, -0.3], [0.42, 0.16, 0.34], dark, dark, 0.6);
            b.pop();
            h.push(m);
            h.quad([-0.36, -0.035, -0.25], [0.36, -0.035, -0.25], [0.36, -0.035, 0.29], [-0.36, -0.035, 0.29], white, [0, -1, 0]);
            h.pop();
          }
          side = -side;
        }
      }
      poles = new THREE.Mesh(b.build(), material);
      poles.castShadow = true;
      poles.receiveShadow = true;
      poles.frustumCulled = false;
      group.add(poles);
      heads = new THREE.Mesh(h.build(), glass);
      heads.frustumCulled = false;
      group.add(heads);
      fill();
    },
  };

  /**
   * Draw the light the masts throw on the ground into the shared floodlight map (one point every
   * 16 m): 255 right under a lamp, fading out to nothing at the edge of its pool.
   */
  function fill(): void {
    const out = floodTexture.image.data as Uint8Array;
    const n = FLOOD_N;
    out.fill(0);
    const cell = world.size / (n - 1);
    const half = world.size / 2;
    const acc = new Float32Array(n * n);
    const reach = Math.ceil(POOL / cell) + 1;
    for (const m of masts) {
      // the pool lies between the mast and the middle of the run
      const cx = m.x * 0.35 + m.ax * 0.65;
      const cz = m.z * 0.35 + m.az * 0.65;
      const ci = Math.round((cx + half) / cell);
      const cj = Math.round((cz + half) / cell);
      for (let j = Math.max(0, cj - reach); j <= Math.min(n - 1, cj + reach); j++) {
        for (let i = Math.max(0, ci - reach); i <= Math.min(n - 1, ci + reach); i++) {
          const d = Math.hypot(i * cell - half - cx, j * cell - half - cz);
          if (d >= POOL) continue;
          const f = 1 - d / POOL;
          acc[j * n + i] += f * f * (3 - 2 * f);
        }
      }
    }
    // pools overlap between masts: the snow between them is lit, but not as brightly as under a lamp
    for (let k = 0; k < n * n; k++) out[k] = Math.round(Math.min(1, acc[k] * 0.62) * 255);
    floodTexture.needsUpdate = true;
  }
  return api;
}
