import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  cameraPosition,
  color,
  cos,
  float,
  floor,
  fract,
  hash,
  ivec2,
  length,
  mix,
  normalize,
  positionGeometry,
  select,
  sin,
  smoothstep,
  step,
  texture,
  textureLoad,
  time,
  transformNormalToView,
  uint,
  vec2,
  vec3,
} from 'three/tsl';
import { World } from '../gen/terrain';
import { lakeMap } from './lake';
import { applyWorldLighting } from './lighting';
import { villageLight } from './villageLight';
import { noiseTexture } from './noiseTex';
import { N, U } from './shared';
import { TerrainTextures } from './terrain';
import { tune } from './tune';

export interface GrassOptions {
  /** tufts per side of the square patch that follows the camera */
  grid: number;
  /** metres between tufts */
  spacing: number;
  /** size multiplier for the tuft */
  scale: number;
  /** inner radius (m) inside which this layer is hidden, so a finer layer can take over */
  hole: number;
}

/** A ring of grass round the eye. */
export interface Grass {
  group: THREE.Group;
  /** keep each block's bounds where its tufts stand, so that a block out of the picture is not drawn */
  update(camera: THREE.Camera): void;
}

/** One tuft: four broad, bent blades fanning out, each of five corners. aH is the height fraction 0..1. */
function buildTuft(): THREE.BufferGeometry {
  const pos: number[] = [];
  const hs: number[] = [];
  const index: number[] = [];
  const blades = 4;
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + 0.4;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const px = -dz;
    const pz = dx;
    const w0 = 0.13;
    const w1 = 0.1;
    const v = (out: number, side: number, y: number, w: number): [number, number, number] => [dx * out + px * side * w, y, dz * out + pz * side * w];
    const bl = v(0.02, -1, 0, w0);
    const br = v(0.02, 1, 0, w0);
    const ml = v(0.1, -1, 0.5, w1);
    const mr = v(0.1, 1, 0.5, w1);
    const tip = v(0.3, 0, 1, 0);
    // (each corner is worked out once and shared by the triangles that meet at it)
    const first = pos.length / 3;
    for (const p of [bl, br, ml, mr, tip]) {
      pos.push(p[0], p[1], p[2]);
      hs.push(p[1]);
    }
    index.push(first, first + 1, first + 3, first, first + 3, first + 2, first + 2, first + 3, first + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aH', new THREE.Float32BufferAttribute(hs, 1));
  g.setIndex(index);
  return g;
}

/**
 * Summer grass. Tufts are not stored anywhere: each instance works out which world cell it
 * stands for from the camera position, then derives its place, size and colour from a hash
 * of that cell. Walking the camera across the map therefore costs nothing on the CPU.
 *
 * The patch is drawn as a few square blocks, each with its own bounds, so that the blocks behind
 * the eye and beside the picture are not drawn: the tufts that are seen are the very same ones.
 */
export function createGrass(world: World, tex: TerrainTextures, o: GrassOptions): Grass {
  const n = world.grid;
  const half = world.size / 2;
  const cell = world.cell;
  const grid = o.grid;
  const s = o.spacing;
  const R = (grid * s) / 2;

  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  const aH: N = attribute('aH', 'float');

  // which tuft of the patch this is: its column and row, the same for every corner of it
  const at: N = attribute('aCell', 'vec2');
  const camCell: N = floor(cameraPosition.xz.div(s));
  const wc: N = camCell.add(at).sub(grid / 2);
  const seed: N = uint(wc.x.add(30000)).mul(uint(40009)).add(uint(wc.y.add(30000)));
  const r1: N = hash(seed);
  const r2: N = hash(seed.add(uint(11)));
  const r3: N = hash(seed.add(uint(23)));
  const r4: N = hash(seed.add(uint(37)));
  const r5: N = hash(seed.add(uint(51)));
  const wxz: N = wc.add(vec2(r1, r2)).mul(s);

  // exact ground height: the same two triangles per cell as the terrain mesh
  const g: N = wxz.add(half).div(cell).clamp(0, n - 1.001);
  const i0: N = floor(g);
  const t: N = fract(g);
  const ii: N = ivec2(i0);
  const ha: N = textureLoad(tex.height, ii).r;
  const hb: N = textureLoad(tex.height, ii.add(ivec2(1, 0))).r;
  const hc: N = textureLoad(tex.height, ii.add(ivec2(0, 1))).r;
  const hd: N = textureLoad(tex.height, ii.add(ivec2(1, 1))).r;
  const odd: N = i0.x.add(i0.y).mod(2);
  const even0: N = ha.add(hb.sub(ha).mul(t.x)).add(hd.sub(hb).mul(t.y));
  const even1: N = ha.add(hc.sub(ha).mul(t.y)).add(hd.sub(hc).mul(t.x));
  const odd0: N = ha.add(hb.sub(ha).mul(t.x)).add(hc.sub(ha).mul(t.y));
  const odd1: N = hd.add(hc.sub(hd).mul(float(1).sub(t.x))).add(hb.sub(hd).mul(float(1).sub(t.y)));
  const hEven: N = select(t.x.greaterThan(t.y), even0, even1);
  const hOdd: N = select(t.x.add(t.y).lessThanEqual(1), odd0, odd1);
  const ground: N = select(odd.greaterThan(0.5), hOdd, hEven);

  const sx: N = hb.sub(ha).add(hd.sub(hc)).div(2 * cell);
  const sz: N = hc.sub(ha).add(hd.sub(hb)).div(2 * cell);
  const slope: N = length(vec2(sx, sz));

  const uvw: N = wxz.div(world.size).add(0.5);
  const mask: N = texture(tex.mask, uvw).level(float(0));
  const pisteS: N = texture(tex.piste, uvw).level(float(0));
  const pavedS: N = texture(tex.paved, uvw).level(float(0));
  const village = villageLight(world);
  const laneS: N = texture(village.tex, wxz.sub(vec2(village.x0, village.z0)).div(village.span)).level(float(0)).g;
  const patch: N = texture(noiseTexture, wxz.div(140)).level(float(0));

  const dist: N = length(wxz.sub(cameraPosition.xz));
  // (no grass above the scree line: 2,050 m on a generated mountain, a little over the treeline on a real place)
  const GRASS_TOP = world.shape === 'real' ? world.treeline + 120 : 2050;
  const lake = lakeMap(world);
  const inLake: N = step(0.05, texture(lake.tex, wxz.sub(vec2(lake.x0, lake.z0)).div(vec2(lake.sx, lake.sz))).level(float(0)).g);
  const inside: N = step(uvw.x.sub(0.5).abs(), 0.498).mul(step(uvw.y.sub(0.5).abs(), 0.498));
  const alive: N = inside
    .mul(smoothstep(0.45, 0.85, U.season))
    .mul(float(1).sub(smoothstep(0.5, 0.75, slope)))
    .mul(float(1).sub(smoothstep(GRASS_TOP, GRASS_TOP + 280, ground.add(r3.mul(260)))))
    .mul(step(mask.g.mul(0.8), r4))
    .mul(step(mask.r.mul(0.93), r5))
    // nothing grows through tarmac or a floor
    .mul(float(1).sub(step(0.8, pavedS.r)))
    // nor where the village walks
    .mul(float(1).sub(step(0.35, laneS)))
    // none under the lake or on its shingle: only by its own water, the valley floor elsewhere may well lie lower
    .mul(float(1).sub(inLake.mul(float(1).sub(step(world.lake.level + 0.75, ground)))))
    .mul(float(1).sub(smoothstep(R * 0.72, R * 0.98, dist)))
    .mul(o.hole > 0 ? smoothstep(o.hole * 0.8, o.hole, dist) : float(1));
  // meadows grow in drifts: taller in some patches, cropped on the runs
  const heightScale: N = alive
    .mul(float(0.55).add(r3.mul(0.75)))
    .mul(mix(float(0.7), float(1.35), patch.r))
    .mul(mix(float(1), float(0.62), pisteS.r))
    .mul(o.scale);

  mat.positionNode = Fn(() => {
    const ang = r4.mul(6.2832);
    const ca = cos(ang);
    const sa = sin(ang);
    const p: N = positionGeometry;
    const local = vec3(p.x.mul(ca).sub(p.z.mul(sa)), p.y, p.x.mul(sa).add(p.z.mul(ca))).mul(vec3(heightScale.mul(1.25), heightScale, heightScale.mul(1.25)));
    // wind: slow rolling waves plus a quick flutter, strongest at the tip
    const phase = wxz.x.mul(0.19).add(wxz.y.mul(0.13));
    const wave = sin(U.windPhase.mul(1.5).add(phase)).mul(0.6).add(sin(U.windPhase.mul(3.7).add(phase.mul(2.9)).add(r1.mul(6))).mul(0.25)).add(0.35);
    const bend = aH.mul(aH).mul(wave).mul(heightScale).mul(0.38).mul(U.windStrength.mul(3.2).add(0.35));
    const wdir: N = normalize(U.wind.add(vec2(1e-4, 0)));
    return vec3(wxz.x.add(local.x).add(wdir.x.mul(bend)), ground.add(local.y).sub(0.03), wxz.y.add(local.z).add(wdir.y.mul(bend)));
  })();

  // shade like the ground beneath, so blades never read as dark slivers
  mat.normalNode = transformNormalToView(vec3(0, 1, 0));

  const tint: N = vec3(r1, patch.g, r5).toVarying();
  mat.colorNode = Fn(() => {
    const base = mix(color('#2f6b27'), color('#4f8f30'), tint.y);
    const tip = mix(color('#86c23c'), color('#d6e25c'), tint.x.mul(0.55).add(tint.y.mul(0.45)));
    const c: N = mix(base, tip, aH.pow(1.3)).toVar();
    // a scatter of alpine flowers: coloured heads on a few tufts
    const isFlower = step(tint.z, 0.07);
    const petal = mix(mix(color('#fff6e0'), color('#ffd23f'), step(0.035, tint.z)), color('#b678e6'), step(0.055, tint.z));
    c.assign(mix(c, petal, isFlower.mul(smoothstep(0.72, 0.9, aH))));
    return c;
  })();

  applyWorldLighting(mat);

  const tuft = buildTuft();
  const per = [6, 5, 4, 3, 2].find((k) => grid % k === 0) ?? 1;
  const side = grid / per;
  const group = new THREE.Group();
  const blocks: { mesh: THREE.Mesh; ball: THREE.Sphere; bx: number; bz: number }[] = [];
  for (let bz = 0; bz < per; bz++) {
    for (let bx = 0; bx < per; bx++) {
      const cells = new Float32Array(side * side * 2);
      for (let k = 0; k < side * side; k++) {
        cells[k * 2] = bx * side + (k % side);
        cells[k * 2 + 1] = bz * side + Math.floor(k / side);
      }
      const geo = new THREE.InstancedBufferGeometry();
      geo.setIndex(tuft.index);
      geo.setAttribute('position', tuft.getAttribute('position'));
      geo.setAttribute('aH', tuft.getAttribute('aH'));
      geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));
      geo.instanceCount = side * side;
      const ball = new THREE.Sphere();
      geo.boundingSphere = ball;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      group.add(mesh);
      blocks.push({ mesh, ball, bx, bz });
    }
  }

  // the tallest a tuft stands and the furthest it leans, with a cell to spare for the step of the patch
  const reach = 1.76 * o.scale * 1.7 + s + 1;
  let lastX = NaN;
  let lastZ = NaN;
  let culled = true;
  const update = (camera: THREE.Camera) => {
    const cull = tune.grassCull;
    if (cull !== culled) {
      culled = cull;
      for (const b of blocks) b.mesh.frustumCulled = cull;
    }
    const cx = Math.floor(camera.position.x / s);
    const cz = Math.floor(camera.position.z / s);
    if (cx === lastX && cz === lastZ) return;
    lastX = cx;
    lastZ = cz;
    const w = side * s;
    for (const b of blocks) {
      const x0 = (cx + b.bx * side - grid / 2) * s;
      const z0 = (cz + b.bz * side - grid / 2) * s;
      // how high and how low the ground lies under the block
      let lo = Infinity;
      let hi = -Infinity;
      for (let j = 0; j <= 4; j++) {
        for (let i = 0; i <= 4; i++) {
          const h = world.heightAt(Math.max(-half, Math.min(half, x0 + (w * i) / 4)), Math.max(-half, Math.min(half, z0 + (w * j) / 4)));
          if (h < lo) lo = h;
          if (h > hi) hi = h;
        }
      }
      // (between the points looked at the ground may rise or fall a little further)
      const rise = (hi - lo) * 0.65 + 2;
      b.ball.center.set(x0 + w / 2, (hi + lo) / 2, z0 + w / 2);
      b.ball.radius = Math.hypot(w / 2, w / 2, rise) + reach;
    }
  };
  for (const b of blocks) b.ball.set(new THREE.Vector3(), Infinity);
  return { group, update };
}
