import * as THREE from 'three/webgpu';
import {
  Fn,
  attribute,
  color,
  distance,
  dot,
  float,
  instanceColor,
  max,
  mix,
  normalWorld,
  normalize,
  positionGeometry,
  positionLocal,
  positionWorld,
  select,
  sin,
  smoothstep,
  step,
  texture,
  time,
  uniform,
  vec3,
} from 'three/tsl';
import { hash2, mulberry32 } from '../core/rng';
import { RING_WIDTH, Scatter, TREE_STRIDE, TREE_VARIANTS } from '../gen/scatter';
import { World } from '../gen/terrain';
import { beyondShadowMap, forestShadow } from './lighting';
import { MeshBuilder, RGB, mixRgb, rgb, scaleRgb } from './meshBuilder';
import { noiseTexture } from './noiseTex';
import { N, U, floodLight, viewDirWorld } from './shared';
import { tune } from './tune';

interface Palette {
  tip: RGB;
  mid: RGB;
  dark: RGB;
  under: RGB;
}

const TRUNK = rgb('#5a4132');

const PALETTES: Palette[] = [
  { tip: rgb('#8ec24a'), mid: rgb('#347c41'), dark: rgb('#1c5038'), under: rgb('#12352a') }, // spruce
  { tip: rgb('#a9d24c'), mid: rgb('#40903c'), dark: rgb('#215a3a'), under: rgb('#153b2c') }, // fir
  { tip: rgb('#c2d258'), mid: rgb('#5d8f3d'), dark: rgb('#305f38'), under: rgb('#1d3e2b') }, // pine
];

interface ConiferSpec {
  height: number;
  radius: number;
  tiers: number;
  trunk: number;
  droop: number;
  taper: number;
  palette: Palette;
}

const CONIFERS: ConiferSpec[] = [
  { height: 19, radius: 3.5, tiers: 6, trunk: 2.2, droop: 0.34, taper: 0.9, palette: PALETTES[0] },
  { height: 15, radius: 4.3, tiers: 5, trunk: 1.6, droop: 0.22, taper: 0.8, palette: PALETTES[1] },
  { height: 13, radius: 4.6, tiers: 4, trunk: 2.6, droop: 0.12, taper: 0.62, palette: PALETTES[2] },
];

/**
 * @param level 0: full model for close up, 1: simplified, 2: two stacked cones for the far distance
 */
function buildConifer(spec: ConiferSpec, level: 0 | 1 | 2, seed: number): THREE.BufferGeometry {
  const rnd = mulberry32(seed);
  const b = new MeshBuilder();
  const detailed = level === 0;
  const H = spec.height;
  const T = detailed ? spec.tiers : level === 1 ? Math.max(3, spec.tiers - 2) : 2;
  const S = detailed ? 6 : level === 1 ? 5 : 4;
  b.puffCentre = [0, H * 0.42, 0];
  b.puff = 0.38;
  const crown = H - spec.trunk;
  const pal = spec.palette;
  // the far model has no undersides or self-shadowing, so its colours carry that darkness
  const lodShade = detailed ? 1 : 0.62;

  for (let t = 0; t < T; t++) {
    const f = t / T;
    const yBase = spec.trunk + crown * f * 0.94;
    const tierH = (crown / T) * 1.8;
    const yApex = t === T - 1 ? H : Math.min(H, yBase + tierH);
    const r = spec.radius * (Math.pow(1 - f, spec.taper) * 0.92 + 0.1) * (0.92 + rnd() * 0.16);
    const rot = rnd() * Math.PI * 2;
    const bright = (0.8 + 0.3 * f) * lodShade;
    const cApex = scaleRgb(mixRgb(pal.dark, pal.mid, 0.35), bright);
    const cInner = scaleRgb(pal.mid, bright);
    // from far away the bright branch tips would turn the forest into pale speckle
    const cTip = scaleRgb(detailed ? pal.tip : mixRgb(pal.tip, pal.mid, 0.6), bright);
    // the rim band is shaded but still green: pure dark reads as stripes
    const cBand = scaleRgb(mixRgb(pal.dark, pal.mid, 0.34), bright);
    const cUnder = scaleRgb(mixRgb(pal.under, pal.dark, 0.5), bright);
    const apex: [number, number, number] = [(rnd() - 0.5) * 0.25, yApex, (rnd() - 0.5) * 0.25];

    // each tier is a thick pad: a snow-catching top, a dark band under the rim
    const rim: [number, number, number][] = [];
    const low: [number, number, number][] = [];
    const tipFlag: boolean[] = [];
    const count = detailed ? S * 2 : S;
    const thick = tierH * 0.2;
    for (let k = 0; k < count; k++) {
      const a = rot + (k / count) * Math.PI * 2;
      const outer = !detailed || k % 2 === 0;
      const rr = outer ? r * (0.92 + rnd() * 0.2) : r * 0.8;
      const y = outer ? yBase - spec.droop * tierH * (0.5 + rnd() * 0.5) : yBase + tierH * 0.06;
      rim.push([Math.cos(a) * rr, y, Math.sin(a) * rr]);
      low.push([Math.cos(a) * rr * 0.86, y - thick, Math.sin(a) * rr * 0.86]);
      tipFlag.push(outer);
    }
    for (let k = 0; k < count; k++) {
      const k2 = (k + 1) % count;
      const p = rim[k];
      const q = rim[k2];
      const cp = tipFlag[k] ? cTip : cInner;
      const cq = tipFlag[k2] ? cTip : cInner;
      const sp = tipFlag[k] ? 0.08 : 0.42;
      const sq = tipFlag[k2] ? 0.08 : 0.42;
      const out: [number, number, number] = [p[0] + q[0], 2, p[2] + q[2]];
      // the two-cone model has long faces: full snow at the apex would whiten the whole tree
      const rimSnow = level === 2 ? 0 : 0.12;
      b.tri(apex, p, q, cApex, cp, cq, out, level === 2 ? 0.62 : 1, detailed ? sp : rimSnow, detailed ? sq : rimSnow);
      if (detailed) {
        const side: [number, number, number] = [p[0] + q[0], -0.6, p[2] + q[2]];
        b.tri(p, q, low[k2], cBand, cBand, cUnder, side);
        b.tri(p, low[k2], low[k], cBand, cUnder, cUnder, side);
      }
    }
    if (detailed && t === 0) {
      const centre: [number, number, number] = [0, yBase + tierH * 0.1, 0];
      for (let k = 0; k < count; k++) b.tri(centre, low[k], low[(k + 1) % count], cUnder, cUnder, cUnder, [0, -1, 0]);
    }
  }
  if (detailed) {
    b.puff = 0;
    b.cylinder(0, 0, -1.6, spec.trunk + crown * 0.3, 0.42, 0.2, 5, TRUNK);
  }
  return b.build();
}

/** Round-crowned valley tree: a few lumpy blobs on a trunk. */
function buildBroadleaf(detailed: boolean, seed: number): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const top = rgb('#a9d455');
  const mid = rgb('#6db040');
  const low = rgb('#2f7038');
  const blobs: [number, number, number, number][] = detailed
    ? [
        [0, 6.4, 0, 3.3],
        [2.0, 5.3, 0.7, 2.3],
        [-1.7, 5.5, -1.1, 2.4],
        [0.3, 8.3, -0.3, 2.1],
        [-0.4, 5.0, 1.9, 1.9],
      ]
    : [[0, 6.3, 0, 3.7]];
  b.puff = 0.5;
  for (const [cx, cy, cz, r] of blobs) {
    const ico = new THREE.IcosahedronGeometry(1, detailed ? 1 : 0);
    const p = ico.getAttribute('position');
    b.puffCentre = [cx, cy - r * 0.3, cz];
    const vert = (i: number): [number, number, number] => {
      const x = p.getX(i);
      const y = p.getY(i);
      const z = p.getZ(i);
      const j = 0.86 + 0.28 * hash2(Math.round(x * 97 + z * 31), Math.round(y * 89 + z * 57), seed);
      return [cx + x * r * j, cy + y * r * j * 0.86, cz + z * r * j];
    };
    const colAt = (v: [number, number, number]): RGB => {
      const t = (v[1] - (cy - r)) / (2 * r);
      return t > 0.55 ? mixRgb(mid, top, (t - 0.55) / 0.45) : mixRgb(low, mid, t / 0.55);
    };
    const snowAt = (v: [number, number, number]) => Math.min(1, Math.max(0, (v[1] - cy) / r + 0.35));
    for (let i = 0; i < p.count; i += 3) {
      const a = vert(i);
      const c = vert(i + 1);
      const d = vert(i + 2);
      const out: [number, number, number] = [a[0] + c[0] + d[0] - 3 * cx, a[1] + c[1] + d[1] - 3 * cy, a[2] + c[2] + d[2] - 3 * cz];
      b.tri(a, c, d, colAt(a), colAt(c), colAt(d), out, snowAt(a), snowAt(c), snowAt(d));
    }
    ico.dispose();
  }
  if (detailed) {
    b.puff = 0;
    b.cylinder(0, 0, -1.4, 4.6, 0.46, 0.26, 5, TRUNK);
  }
  return b.build();
}

/** Mark every corner of a tree model with which of the three models it is: 0 the full one, 1 the middle one, 2 the simplest. */
function ofLevel(geo: THREE.BufferGeometry, level: 0 | 1 | 2): THREE.BufferGeometry {
  geo.setAttribute('aLevel', new THREE.Float32BufferAttribute(new Float32Array(geo.getAttribute('position').count).fill(level), 1));
  // A tree has no patterned surfaces. Leaving that out keeps a tree to eight streams of data with its two per
  // tree, which is as many as one shader can take: with more, every batch of trees would have a shader built for
  // it alone the first time it is seen (a freeze of seconds on coming to a new part of the forest).
  geo.deleteAttribute('aSurf');
  geo.computeBoundingSphere();
  return geo;
}

/** A tree model for one batch of trees: the model's own corners, shared, with where each tree of the batch stands. */
function withTrees(model: THREE.BufferGeometry, trees: THREE.InstancedBufferAttribute): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  for (const name of Object.keys(model.attributes)) g.setAttribute(name, model.getAttribute(name));
  g.setIndex(model.index);
  g.setAttribute('aTree', trees);
  g.boundingSphere = model.boundingSphere;
  return g;
}

// Where the eye is (the same for the picture and for the shadows), and the two bands of distance across which
// the trees go from the full model to the middle one and from the middle one to the simplest.
const uEye = uniform(new THREE.Vector3());
const uNearBand = uniform(new THREE.Vector2(1e9, 1e9));
const uFarBand = uniform(new THREE.Vector2(1e9, 1e9));
// (a tree's shadow goes over to the middle model a little nearer than the tree itself: from there the two shadows are the same few texels)
const uShadeBand = uniform(new THREE.Vector2(1e9, 1e9));
const uTreeBlend = uniform(1);
/**
 * The bands, as multiples of the two distances a quality level sets (a measuring page may move them: they are
 * read every frame). They are centred on where the models used to change when a whole chunk changed at once
 * (on the high setting about 865 m and 1,750 m from the eye, give or take a chunk), so the forest carries as
 * much detail as it did: nearer than the band every tree has the fuller model, which a chunk at a time did not give.
 */
const BANDS = { near: [1.45, 1.9], shade: [0.85, 1.05], far: [1.1, 1.4] };

/** How many of a list of shares, sorted largest first, are above a mark. */
function above(shares: Float32Array, mark: number): number {
  let lo = 0;
  let hi = shares.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (shares[mid] > mark) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** How far a point is from the furthest corner of a box. */
function furthestFrom(b: THREE.Box3, p: THREE.Vector3): number {
  return Math.hypot(Math.max(p.x - b.min.x, b.max.x - p.x), Math.max(p.y - b.min.y, b.max.y - p.y), Math.max(p.z - b.min.z, b.max.z - p.z));
}

/**
 * @param sway whether the tree bends in the wind. Only the close-up model does: on distant
 * trees the movement is smaller than a pixel and only makes the forest shimmer.
 * @param outer the trees outside the square, which cast no shadow: their shade is always the reckoned one.
 */
function createTreeMaterial(deciduous: boolean, sway: boolean, outer = false): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial();
  const aColor: N = attribute('aColor', 'vec3');
  const aData: N = attribute('aData', 'vec2');

  // Which of its three models a tree is drawn with goes by the tree's own distance from the eye, and the distance
  // at which it changes is a little different for every tree: the forest changes model tree by tree across a band,
  // never a block of it at a time along a line. A model that is not the one for its tree is drawn as nothing.
  const aTree: N = attribute('aTree', 'vec4');
  const aLevel: N = attribute('aLevel', 'float');
  const shownBy = (band: N): N =>
    Fn(() => {
      const d = distance(uEye, aTree.xyz);
      const toMiddle = mix(band.x, band.y, aTree.w);
      const toSimple = mix(uFarBand.x, uFarBand.y, aTree.w);
      const from = select(aLevel.lessThan(0.5), float(-1), select(aLevel.lessThan(1.5), toMiddle, toSimple));
      const to = select(aLevel.lessThan(0.5), toMiddle, select(aLevel.lessThan(1.5), toSimple, float(1e9)));
      return max(step(from, d).mul(step(d, to)), float(1).sub(uTreeBlend));
    })();
  const shown: N = shownBy(uNearBand);
  const shade: N = shownBy(uShadeBand);
  const inst: N = instanceColor;
  const winter: N = float(1).sub(U.season);

  // Map views show the bare ground: the trees sink out of sight (and are then not drawn at all).
  // Moving them costs nothing; cutting holes in them would switch off the GPU's hidden-surface removal.
  const sink: N = vec3(0, U.mapFade.mul(46), 0);

  // Sway: slow travelling gusts, crowns move most. Calm air barely stirs them; a strong wind
  // makes them swing wider and faster.
  if (sway) {
    const swayed: N = Fn(() => {
      const h = positionGeometry.y.div(18).clamp(0, 1);
      const phase = positionLocal.x.mul(0.031).add(positionLocal.z.mul(0.043));
      const gust = sin(U.windPhase.mul(1.1).add(phase)).mul(0.6).add(sin(U.windPhase.mul(2.7).add(phase.mul(2.3))).mul(0.25));
      const amp = h.mul(h).mul(U.windStrength.mul(1.5).add(0.06));
      const dir = normalize(vec3(U.wind.x, 0, U.wind.y).add(vec3(1e-4, 0, 0)));
      // a steady lean downwind as well as the swing
      return positionLocal.add(dir.mul(gust.add(U.windStrength.mul(0.8)).mul(amp))).sub(sink);
    })();
    mat.positionNode = swayed.mul(shown);
    mat.castShadowPositionNode = swayed.mul(shade);
  } else {
    mat.positionNode = positionLocal.sub(sink).mul(shown);
    mat.castShadowPositionNode = positionLocal.sub(sink).mul(shade);
  }

  const snowMask: N = Fn(() => {
    const n = texture(noiseTexture, positionWorld.xz.mul(0.11).add(positionWorld.y.mul(0.07))).b;
    const load = winter.mul(U.snowLoad).mul(mix(float(0.75), float(1.0), inst.b));
    const th = float(1).sub(load.mul(0.74));
    return smoothstep(th.sub(0.09), th.add(0.09), aData.x.add(n.sub(0.5).mul(0.3))).mul(smoothstep(0.02, 0.2, load));
  })();

  mat.colorNode = Fn(() => {
    // per-tree tint: brightness plus a cool-to-warm shift
    const tint = mix(vec3(0.92, 1.0, 1.08), vec3(1.1, 1.03, 0.84), inst.g).mul(inst.r);
    const base: N = aColor.mul(tint).toVar();
    if (deciduous) {
      // bare frosted twigs in winter
      base.assign(mix(base, color('#9a8a82').mul(inst.r), winter.mul(0.9)));
    } else {
      base.assign(mix(base, base.mul(vec3(0.42, 0.66, 0.8)), winter));
    }
    base.assign(mix(base, color('#f3f7fd'), snowMask));
    // the renderer multiplies by the instance colour; cancel it, since we used it as data
    return base.div(inst);
  })();

  // Light glowing through the crown when the sun is behind it.
  mat.emissiveNode = Fn(() => {
    const back = max(dot(viewDirWorld(), U.lightDir), 0).pow(4);
    const rim = float(1).sub(max(dot(normalWorld, viewDirWorld().negate()), 0)).pow(2);
    const leaf = aColor.mul(vec3(1.15, 1.2, 0.55));
    // trees beside a floodlit run catch its light, most on the faces turned up toward the lamps
    const lit = mix(aColor.mul(mix(vec3(0.8, 0.8, 0.8), vec3(0.45, 0.66, 0.78), winter)), vec3(0.95, 0.97, 1.0), snowMask).mul(floodLight()).mul(normalWorld.y.mul(0.35).add(0.6));
    return leaf.mul(U.sunColor).mul(back.mul(rim).mul(0.16)).mul(float(1).sub(snowMask)).add(lit);
  })();

  // The shade a forest gives itself. Within reach of the sun's shadow map the trees shade one another for real;
  // beyond it, and on the trees outside the square (which cast no shadow), they take the shade reckoned for
  // the place (FOREST_SHADE in lighting.ts). The mountain's shadow and the clouds' lie over both.
  mat.receivedShadowNode = Fn(([shadow]: N[]) => {
    const f: N = forestShadow(positionWorld);
    if (outer) return f.y.mul(f.x);
    return mix(shadow, f.y, beyondShadowMap(positionWorld)).mul(f.x);
  }) as N;
  return mat;
}

export interface Forest {
  group: THREE.Group;
  update(camera: THREE.Camera): void;
  /** inside this distance trees use the full model */
  nearDistance: number;
  /** beyond this distance trees drop to the simplest model */
  farDistance: number;
  stats: { trees: number; outerTrees: number; chunks: number; nearTris: number; farTris: number };
  /** the bands of distance across which the trees change model, as multiples of the two distances above */
  bands: { near: number[]; shade: number[]; far: number[] };
  /** trees were felled (or put back) inside this block of grid cells: show or hide them */
  refresh(rect: { i0: number; j0: number; i1: number; j1: number }): void;
}

const CHUNK = 480;

export function createForest(world: World, scatter: Scatter): Forest {
  const group = new THREE.Group();
  const nearGeo: THREE.BufferGeometry[] = [];
  const farGeo: THREE.BufferGeometry[] = [];
  const ultraGeo: THREE.BufferGeometry[] = [];
  for (let v = 0; v < 3; v++) {
    nearGeo.push(ofLevel(buildConifer(CONIFERS[v], 0, 100 + v), 0));
    farGeo.push(ofLevel(buildConifer(CONIFERS[v], 1, 200 + v), 1));
    ultraGeo.push(ofLevel(buildConifer(CONIFERS[v], 2, 300 + v), 2));
  }
  nearGeo.push(ofLevel(buildBroadleaf(true, 7), 0));
  farGeo.push(ofLevel(buildBroadleaf(false, 7), 1));
  // (the same plain crown from the middle distance on, built a second time to be marked as the simplest)
  ultraGeo.push(ofLevel(buildBroadleaf(false, 7), 2));
  const matConifer = createTreeMaterial(false, true);
  const matBroad = createTreeMaterial(true, true);
  const matConiferStill = createTreeMaterial(false, false);
  const matBroadStill = createTreeMaterial(true, false);
  const matConiferOuter = createTreeMaterial(false, false, true);
  const matBroadOuter = createTreeMaterial(true, false, true);

  const half = world.size / 2;
  const side = Math.ceil(world.size / CHUNK);
  const buckets: number[][] = [];
  for (let k = 0; k < side * side * TREE_VARIANTS; k++) buckets.push([]);
  const t = scatter.trees;
  for (let i = 0; i < scatter.treeCount; i++) {
    const o = i * TREE_STRIDE;
    const cx = Math.min(side - 1, Math.floor((t[o] + half) / CHUNK));
    const cz = Math.min(side - 1, Math.floor((t[o + 2] + half) / CHUNK));
    buckets[(cz * side + cx) * TREE_VARIANTS + t[o + 5]].push(i);
  }

  interface Chunk {
    /** the three detail levels, sharing one set of instance data */
    lods: THREE.InstancedMesh[];
    centre: THREE.Vector3;
    radius: number;
    /** the box its trees stand in */
    box: THREE.Box3;
    lod: number;
    /** which tree each instance is, and whether it is currently felled */
    list: number[];
    gone: Uint8Array;
    /** each tree's share of the bands, in the order of the list: the tree that keeps the full model furthest comes first */
    share: Float32Array;
    cx: number;
    cz: number;
  }
  const chunks: Chunk[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();

  /** Where one tree stands, how big it is and which way it leans. */
  const treeMatrix = (index: number): THREE.Matrix4 => {
    const o = index * TREE_STRIDE;
    const sc = t[o + 3];
    p.set(t[o], t[o + 1], t[o + 2]);
    // slight lean and width variation keep the forest from looking stamped
    e.set((hash2(index, 1, 9) - 0.5) * 0.09, t[o + 4], (hash2(index, 2, 9) - 0.5) * 0.09);
    q.setFromEuler(e);
    const wide = 0.9 + hash2(index, 3, 9) * 0.25;
    s.set(sc * wide, sc, sc * wide);
    return m.compose(p, q, s);
  };
  const felled = new THREE.Matrix4().makeScale(0, 0, 0);
  /** One batch of trees for the drawing: where each stands with its own share of the bands, and its tint. */
  const batchData = (list: number[]): { trees: THREE.InstancedBufferAttribute; colors: Float32Array } => {
    const trees = new Float32Array(list.length * 4);
    const colors = new Float32Array(list.length * 3);
    for (let n = 0; n < list.length; n++) {
      const o = list[n] * TREE_STRIDE;
      trees[n * 4] = t[o];
      trees[n * 4 + 1] = t[o + 1];
      trees[n * 4 + 2] = t[o + 2];
      trees[n * 4 + 3] = hash2(list[n], 6, 9);
      colors[n * 3] = 0.84 + t[o + 6] * 0.3;
      colors[n * 3 + 1] = 0.06 + hash2(list[n], 4, 9) * 0.94;
      colors[n * 3 + 2] = 0.06 + hash2(list[n], 5, 9) * 0.94;
    }
    return { trees: new THREE.InstancedBufferAttribute(trees, 4), colors };
  };
  const boxOf = (list: number[]): THREE.Box3 => {
    const box = new THREE.Box3();
    for (const i of list) box.expandByPoint(p.set(t[i * TREE_STRIDE], t[i * TREE_STRIDE + 1], t[i * TREE_STRIDE + 2]));
    return box;
  };

  for (let k = 0; k < buckets.length; k++) {
    const list = buckets[k];
    if (list.length === 0) continue;
    // In the order the trees give up the full model, the last to do so first: from a distance only the head of
    // the list still has it, and only that head is sent to be drawn with it.
    list.sort((a, b) => hash2(b, 6, 9) - hash2(a, 6, 9));
    const variant = k % TREE_VARIANTS;
    const mat = variant === 3 ? matBroad : matConifer;
    const { trees, colors } = batchData(list);
    const near = new THREE.InstancedMesh(withTrees(nearGeo[variant], trees), mat, list.length);
    for (let n = 0; n < list.length; n++) near.setMatrixAt(n, treeMatrix(list[n]));
    near.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
    near.instanceMatrix.needsUpdate = true;
    near.castShadow = true;
    near.receiveShadow = true;
    near.computeBoundingSphere();

    const still = variant === 3 ? matBroadStill : matConiferStill;
    const far = new THREE.InstancedMesh(withTrees(farGeo[variant], trees), still, list.length);
    far.instanceMatrix = near.instanceMatrix;
    far.instanceColor = near.instanceColor;
    far.castShadow = true;
    far.receiveShadow = true;
    far.boundingSphere = near.boundingSphere!.clone();

    const ultra = new THREE.InstancedMesh(withTrees(ultraGeo[variant], trees), still, list.length);
    ultra.instanceMatrix = near.instanceMatrix;
    ultra.instanceColor = near.instanceColor;
    ultra.castShadow = true;
    ultra.receiveShadow = true;
    ultra.boundingSphere = near.boundingSphere!.clone();

    near.visible = false;
    far.visible = false;
    group.add(near, far, ultra);
    const slot = Math.floor(k / TREE_VARIANTS);
    chunks.push({ lods: [near, far, ultra], centre: near.boundingSphere!.center.clone(), radius: near.boundingSphere!.radius, box: boxOf(list), lod: 2, list, gone: new Uint8Array(list.length), share: Float32Array.from(list, (i) => hash2(i, 6, 9)), cx: slot % side, cz: Math.floor(slot / side) });
  }

  // From far off the trees are drawn in bigger batches: the simplest model, four chunks' worth at a time.
  const BATCH = CHUNK * 2;
  const bside = Math.ceil(world.size / BATCH);
  const bbuckets: number[][] = [];
  for (let k = 0; k < bside * bside * TREE_VARIANTS; k++) bbuckets.push([]);
  for (let i = 0; i < scatter.treeCount; i++) {
    const o = i * TREE_STRIDE;
    const cx = Math.min(bside - 1, Math.floor((t[o] + half) / BATCH));
    const cz = Math.min(bside - 1, Math.floor((t[o + 2] + half) / BATCH));
    bbuckets[(cz * bside + cx) * TREE_VARIANTS + t[o + 5]].push(i);
  }
  const batches: { mesh: THREE.InstancedMesh; box: THREE.Box3; share: Float32Array }[] = [];
  /** which batch each tree is drawn in from far off, and where in it */
  const batchOf = new Int32Array(scatter.treeCount).fill(-1);
  const slotOf = new Int32Array(scatter.treeCount);
  for (let k = 0; k < bbuckets.length; k++) {
    const list = bbuckets[k];
    if (list.length === 0) continue;
    // (the first to go over to the simplest model first: from nearer by only the head of the list is drawn with it)
    list.sort((a, b) => hash2(a, 6, 9) - hash2(b, 6, 9));
    const variant = k % TREE_VARIANTS;
    const { trees, colors } = batchData(list);
    const mesh = new THREE.InstancedMesh(withTrees(ultraGeo[variant], trees), variant === 3 ? matBroadStill : matConiferStill, list.length);
    for (let n = 0; n < list.length; n++) {
      mesh.setMatrixAt(n, treeMatrix(list[n]));
      batchOf[list[n]] = batches.length;
      slotOf[list[n]] = n;
    }
    mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    mesh.visible = false;
    group.add(mesh);
    batches.push({ mesh, box: boxOf(list), share: Float32Array.from(list, (i) => -hash2(i, 6, 9)) });
  }

  // Distant trees in the band outside the playable square: always the simple model, casting no shadows.
  const OUTER_CHUNK = 1280;
  const ot = scatter.outerTrees;
  const reach = half + RING_WIDTH;
  const oside = Math.ceil((reach * 2) / OUTER_CHUNK);
  const obuckets: number[][] = [];
  for (let k = 0; k < oside * oside * TREE_VARIANTS; k++) obuckets.push([]);
  for (let i = 0; i < scatter.outerTreeCount; i++) {
    const o = i * TREE_STRIDE;
    const cx = Math.min(oside - 1, Math.floor((ot[o] + reach) / OUTER_CHUNK));
    const cz = Math.min(oside - 1, Math.floor((ot[o + 2] + reach) / OUTER_CHUNK));
    obuckets[(cz * oside + cx) * TREE_VARIANTS + ot[o + 5]].push(i);
  }
  for (let k = 0; k < obuckets.length; k++) {
    const list = obuckets[k];
    if (list.length === 0) continue;
    const variant = k % TREE_VARIANTS;
    // (these are the simplest model at any distance: their share of the band puts the change far behind the eye)
    const always = new Float32Array(list.length * 4);
    const mesh = new THREE.InstancedMesh(withTrees(ultraGeo[variant], new THREE.InstancedBufferAttribute(always, 4)), variant === 3 ? matBroadOuter : matConiferOuter, list.length);
    const colors = new Float32Array(list.length * 3);
    for (let n = 0; n < list.length; n++) {
      const o = list[n] * TREE_STRIDE;
      const sc = ot[o + 3];
      always[n * 4] = ot[o];
      always[n * 4 + 1] = ot[o + 1];
      always[n * 4 + 2] = ot[o + 2];
      always[n * 4 + 3] = -1e6;
      p.set(ot[o], ot[o + 1], ot[o + 2]);
      e.set(0, ot[o + 4], 0);
      q.setFromEuler(e);
      const wide = 0.95 + hash2(list[n], 3, 19) * 0.3;
      s.set(sc * wide, sc, sc * wide);
      m.compose(p, q, s);
      mesh.setMatrixAt(n, m);
      colors[n * 3] = 0.84 + ot[o + 6] * 0.3;
      colors[n * 3 + 1] = 0.06 + hash2(list[n], 4, 19) * 0.94;
      colors[n * 3 + 2] = 0.06 + hash2(list[n], 5, 19) * 0.94;
    }
    mesh.instanceColor = new THREE.InstancedBufferAttribute(colors, 3);
    mesh.instanceMatrix.needsUpdate = true;
    // (they cast no shadow; they take the mountain's and the clouds', and the forest's own as reckoned)
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }

  const forest: Forest = {
    group,
    nearDistance: 520,
    farDistance: 1400,
    bands: BANDS,
    stats: { trees: scatter.treeCount, outerTrees: scatter.outerTreeCount, chunks: chunks.length, nearTris: 0, farTris: 0 },
    refresh(rect) {
      const cell = world.cell;
      const n = world.grid;
      const x0 = rect.i0 * cell - half - cell;
      const x1 = rect.i1 * cell - half + cell;
      const z0 = rect.j0 * cell - half - cell;
      const z1 = rect.j1 * cell - half + cell;
      const touched = new Set<number>();
      for (const c of chunks) {
        if ((c.cx + 1) * CHUNK - half < x0 || c.cx * CHUNK - half > x1 || (c.cz + 1) * CHUNK - half < z0 || c.cz * CHUNK - half > z1) continue;
        let dirty = false;
        for (let i = 0; i < c.list.length; i++) {
          const o = c.list[i] * TREE_STRIDE;
          const x = t[o];
          const z = t[o + 2];
          if (x < x0 || x > x1 || z < z0 || z > z1) continue;
          const gone = world.cleared[Math.round((z + half) / cell) * n + Math.round((x + half) / cell)];
          if (gone === c.gone[i]) continue;
          c.gone[i] = gone;
          const at = gone ? felled : treeMatrix(c.list[i]);
          c.lods[0].setMatrixAt(i, at);
          // (and in the batch it is drawn in from far off)
          batches[batchOf[c.list[i]]].mesh.setMatrixAt(slotOf[c.list[i]], at);
          touched.add(batchOf[c.list[i]]);
          dirty = true;
        }
        // the three detail levels share one set of instance data
        if (dirty) c.lods[0].instanceMatrix.needsUpdate = true;
      }
      for (const k of touched) batches[k].mesh.instanceMatrix.needsUpdate = true;
    },
    update(camera: THREE.Camera) {
      let nearTris = 0;
      let farTris = 0;
      const blend = tune.treeBlend;
      const heads = tune.treeHeads;
      const n0 = forest.nearDistance * BANDS.near[0];
      const n1 = forest.nearDistance * BANDS.near[1];
      const f0 = forest.farDistance * BANDS.far[0];
      const f1 = forest.farDistance * BANDS.far[1];
      (uEye.value as THREE.Vector3).copy(camera.position);
      (uNearBand.value as THREE.Vector2).set(n0, n1);
      (uFarBand.value as THREE.Vector2).set(f0, f1);
      const s0 = forest.nearDistance * BANDS.shade[0];
      const s1 = forest.nearDistance * BANDS.shade[1];
      (uShadeBand.value as THREE.Vector2).set(s0, s1);
      uTreeBlend.value = blend ? 1 : 0;
      const trisOf = (mesh: THREE.InstancedMesh) => (mesh.geometry.getAttribute('position').count / 3) * mesh.count;
      for (const c of chunks) {
        if (blend) {
          // A chunk draws each model that some tree of it may need, for the picture or for its shadow: every tree
          // then picks its own.
          const nearest = c.box.distanceToPoint(camera.position);
          const furthest = furthestFrom(c.box, camera.position);
          // (of the full model only the trees that still have it at the chunk's nearest point, and of the middle
          // one only those that have not yet gone over to the simplest there: the head of its list, both times)
          const full = heads ? above(c.share, (nearest - n0) / (n1 - n0)) : nearest < n1 ? c.list.length : 0;
          const middle = heads ? above(c.share, (nearest - f0) / (f1 - f0)) : nearest < f1 ? c.list.length : 0;
          c.lods[0].count = full;
          c.lods[0].visible = full > 0;
          c.lods[0].castShadow = nearest < s1;
          c.lods[1].count = middle;
          c.lods[1].visible = furthest > s0 && middle > 0;
          c.lods[2].visible = false;
        } else {
          c.lods[0].castShadow = true;
          c.lods[0].count = c.list.length;
          c.lods[1].count = c.list.length;
          const d = camera.position.distanceTo(c.centre) - c.radius;
          // hysteresis so chunks do not flicker at a boundary
          const nearLimit = c.lod === 0 ? forest.nearDistance * 1.15 : forest.nearDistance;
          const farLimit = c.lod <= 1 ? forest.farDistance * 1.1 : forest.farDistance;
          c.lod = d < nearLimit ? 0 : d < farLimit ? 1 : 2;
          for (let l = 0; l < 3; l++) c.lods[l].visible = l === c.lod;
        }
        if (c.lods[0].visible) nearTris += trisOf(c.lods[0]);
        if (c.lods[1].visible) farTris += trisOf(c.lods[1]);
        if (c.lods[2].visible) farTris += trisOf(c.lods[2]);
      }
      for (const b of batches) {
        // (the trees whose share of the band is under the mark at the batch's furthest point; the shares are kept negative, largest first)
        const beyond = furthestFrom(b.box, camera.position) - f0;
        const simplest = !blend ? 0 : heads ? above(b.share, -beyond / (f1 - f0)) : beyond > 0 ? b.share.length : 0;
        b.mesh.count = simplest;
        b.mesh.visible = simplest > 0;
        if (b.mesh.visible) farTris += trisOf(b.mesh);
      }
      forest.stats.nearTris = nearTris;
      forest.stats.farTris = farTris;
    },
  };
  return forest;
}
